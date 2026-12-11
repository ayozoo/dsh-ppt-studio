"""Loopback authentication, bounded request buffering and the export wire."""

import hmac
from collections.abc import AsyncIterator
from hashlib import sha256
from urllib.parse import quote
from uuid import uuid4

from starlette.responses import JSONResponse, StreamingResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .faults import EngineFault, invalid, too_large
from .limits import PPTX_BYTES, TEXT_BYTES
from .studio_adapter import Artifact
from .wire import ApiErrorEnvelope, ArtifactMetadata, ErrorDetail

SECRET_NAME = "X-DSH-Internal-Secret"
MULTIPART = "multipart/mixed"
JSON_BODY_LIMIT = 6 * TEXT_BYTES + 128 * 1024
MULTIPART_LIMIT = PPTX_BYTES + 2 * TEXT_BYTES + 128 * 1024


def error_response(fault: EngineFault, request_id: str) -> JSONResponse:
    envelope = ApiErrorEnvelope(
        error=ErrorDetail(
            code=fault.code,
            message=fault.message,
            retryable=fault.retryable,
            details=fault.details,
            requestId=request_id,
        )
    )
    return JSONResponse(
        envelope.model_dump(mode="json", exclude_none=True),
        status_code=fault.status,
        headers={"X-Request-Id": request_id},
    )


class InternalBoundary:
    def __init__(self, app: ASGIApp, secret: str) -> None:
        self.app = app
        self.secret = secret.encode("ascii")

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = scope["headers"]
        request_ids = [value for key, value in headers if key.lower() == b"x-request-id"]
        candidate = request_ids[0] if len(request_ids) == 1 else b""
        request_id = (
            candidate.decode("ascii")
            if 0 < len(candidate) <= 128 and all(33 <= byte <= 126 for byte in candidate)
            else str(uuid4())
        )
        scope.setdefault("state", {})["request_id"] = request_id

        async def correlated(message: Message) -> None:
            if message["type"] == "http.response.start":
                response_headers = list(message.get("headers", []))
                if not any(name.lower() == b"x-request-id" for name, _ in response_headers):
                    response_headers.append((b"x-request-id", request_id.encode()))
                message["headers"] = response_headers
            await send(message)

        provided = [value for key, value in headers if key.lower() == SECRET_NAME.lower().encode()]
        peer = scope.get("client")
        if not (
            peer
            and peer[0] == "127.0.0.1"
            and len(provided) == 1
            and hmac.compare_digest(provided[0], self.secret)
        ):
            fault = EngineFault(
                401, "UNAUTHORIZED", "Valid loopback engine credentials are required."
            )
            await error_response(fault, request_id)(scope, receive, correlated)
            return
        if scope["method"] == "POST":
            limit = (
                MULTIPART_LIMIT
                if scope["path"].startswith("/internal/v1/pptx/")
                else JSON_BODY_LIMIT
            )
            values = [value for key, value in headers if key.lower() == b"content-length"]
            body = bytearray()
            try:
                if values:
                    if len(values) != 1 or not values[0].isdigit() or len(values[0]) > 12:
                        raise invalid("Invalid Content-Length.")
                    if int(values[0]) > limit:
                        raise too_large("The request body exceeds the internal transport limit.")
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    chunk = message.get("body", b"")
                    if len(body) + len(chunk) > limit:
                        raise too_large("The request body exceeds the internal transport limit.")
                    body.extend(chunk)
                    if not message.get("more_body"):
                        break
            except EngineFault as fault:
                await error_response(fault, request_id)(scope, receive, correlated)
                return

            sent = False

            async def replay() -> Message:
                nonlocal sent
                if not sent:
                    sent = True
                    return {"type": "http.request", "body": bytes(body), "more_body": False}
                return await receive()

            await self.app(scope, replay, correlated)
            return

        await self.app(scope, receive, correlated)


class ArtifactResponse(StreamingResponse):
    media_type = MULTIPART

    def __init__(self, artifact: Artifact, status_code: int = 200) -> None:
        # The boundary is independent of inputs and cannot occur within either part.
        metadata = (
            ArtifactMetadata(
                filename=artifact.filename,
                contentType=artifact.content_type,
                sizeBytes=len(artifact.data),
                sha256=sha256(artifact.data).hexdigest(),
                acknowledgedWarnings=artifact.acknowledged,
                validationSummary=artifact.summary,
                ooxmlReport=artifact.ooxml,
            )
            .model_dump_json(exclude_none=True)
            .encode()
        )
        boundary = uuid4().hex
        while boundary.encode() in artifact.data or boundary.encode() in metadata:
            boundary = uuid4().hex
        encoded = quote(artifact.filename, safe="")
        if (
            artifact.filename.isascii()
            and artifact.filename.replace("-", "").replace(".", "").isalnum()
        ):
            fallback = artifact.filename
        else:
            fallback = (
                "presentation.pptx" if artifact.filename.endswith(".pptx") else "presentation.html"
            )

        async def parts() -> AsyncIterator[bytes]:
            yield (
                f"--{boundary}\r\nContent-Type: application/json; charset=utf-8\r\n"
                'Content-Disposition: inline; name="metadata"\r\n\r\n'
            ).encode()
            yield metadata
            yield (
                f"\r\n--{boundary}\r\nContent-Type: {artifact.content_type}\r\n"
                f'Content-Disposition: attachment; name="artifact"; filename="{fallback}"; '
                f"filename*=UTF-8''{encoded}\r\n\r\n"
            ).encode()
            for offset in range(0, len(artifact.data), 64 * 1024):
                yield artifact.data[offset : offset + 64 * 1024]
            yield f"\r\n--{boundary}--\r\n".encode()

        super().__init__(
            parts(), status_code=status_code, media_type=f'{MULTIPART}; boundary="{boundary}"'
        )
