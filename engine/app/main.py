"""Start the internal engine on an operating-system assigned loopback port."""

import json
import logging
import os
import re
import socket
import sys
from pathlib import Path
from typing import Any
from uuid import uuid4

import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

from .faults import EngineFault, too_large
from .routers.internal import router
from .sandbox import load_base_path, script_fault
from .studio_adapter import HTML_TYPE, PPTX_TYPE, StudioAdapter
from .transport import InternalBoundary, error_response

HOST = "127.0.0.1"
PROTOCOL = "dsh-ppt-engine.1"
LOG = logging.getLogger("uvicorn.error")
ARTIFACT_TYPES = {
    "/internal/v1/build": HTML_TYPE,
    "/internal/v1/pptx/fill": PPTX_TYPE,
}


def request_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", uuid4()))


class EngineApp(FastAPI):
    def openapi(self) -> dict[str, Any]:
        document = super().openapi()
        document["x-startup"] = {
            "transport": "stdout-json-line",
            "announcement": {
                "type": "object",
                "required": ["event", "host", "port", "pid", "protocol"],
                "properties": {
                    "event": {"const": "ready"},
                    "host": {"const": HOST},
                    "port": {"type": "integer", "minimum": 1, "maximum": 65535},
                    "pid": {"type": "integer", "minimum": 1},
                    "protocol": {"const": PROTOCOL},
                },
            },
            "healthCheck": {
                "method": "GET",
                "path": "/internal/v1/health",
                "securityScheme": "EngineSecret",
            },
        }
        for endpoint, artifact_type in ARTIFACT_TYPES.items():
            responses = document["paths"][endpoint]["post"]["responses"]
            success = responses["200"]["content"]["multipart/mixed"]
            success.pop("encoding", None)
            success["schema"] = {
                "type": "object",
                "required": ["metadata", "artifact"],
                "additionalProperties": False,
                "properties": {
                    "metadata": {"$ref": "#/components/schemas/ArtifactMetadata"},
                    "artifact": {
                        "type": "string",
                        "format": "binary",
                        "contentMediaType": artifact_type,
                    },
                },
            }
            success["x-parts"] = [
                {
                    "name": "metadata",
                    "contentType": "application/json; charset=utf-8",
                    "disposition": "inline",
                },
                {
                    "name": "artifact",
                    "contentType": artifact_type,
                    "disposition": "attachment",
                    "filenameEncoding": "RFC5987",
                },
            ]
            for code, response in responses.items():
                if code != "200":
                    response["content"] = {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/ApiErrorEnvelope"}
                        }
                    }
        return document


def create_app(base_dir: Path, secret: str, temp_dir: Path | None = None) -> FastAPI:
    if re.fullmatch(r"[a-f0-9]{64}", secret) is None:
        raise ValueError("DSH_INTERNAL_SECRET must contain 64 lowercase hexadecimal characters.")
    app = EngineApp(
        title="DSH PPT Workbench Internal Engine",
        version="1.0.0",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        redirect_slashes=False,
    )
    app.state.studio = StudioAdapter(base_dir, temp_dir)
    app.add_middleware(InternalBoundary, secret=secret)
    app.include_router(router)

    @app.exception_handler(EngineFault)
    async def handle_fault(request: Request, error: EngineFault) -> JSONResponse:
        return error_response(error, request_id(request))

    @app.exception_handler(RequestValidationError)
    async def handle_request(request: Request, error: RequestValidationError) -> JSONResponse:
        fields = [
            {"path": [str(part) for part in item["loc"]], "type": item["type"]}
            for item in error.errors()
        ]
        return error_response(
            EngineFault(
                400,
                "INVALID_PAYLOAD",
                "Request does not meet the internal engine schema.",
                details={"fields": fields},
            ),
            request_id(request),
        )

    @app.exception_handler(ValidationError)
    async def handle_script_output(request: Request, error: ValidationError) -> JSONResponse:
        return error_response(
            script_fault("A studio script returned data outside its output schema."),
            request_id(request),
        )

    @app.exception_handler(HTTPException)
    async def handle_http(request: Request, error: HTTPException) -> JSONResponse:
        if str(error.detail).startswith("Part exceeded maximum size"):
            fault = too_large("Multipart JSON exceeds 2 MiB.")
        else:
            fault = EngineFault(error.status_code, "INVALID_PAYLOAD", "Invalid engine request.")
        return error_response(fault, request_id(request))

    @app.exception_handler(Exception)
    async def handle_internal(request: Request, error: Exception) -> JSONResponse:
        LOG.error("Unhandled engine error (%s)", type(error).__name__)
        return error_response(
            EngineFault(500, "INTERNAL_ERROR", "Internal engine error."),
            request_id(request),
        )

    return app


class EngineServer(uvicorn.Server):
    async def startup(self, sockets: list[socket.socket] | None = None) -> None:
        await super().startup(sockets=sockets)
        if self.started and sockets:
            address = sockets[0].getsockname()
            print(
                json.dumps(
                    {
                        "event": "ready",
                        "host": HOST,
                        "port": address[1],
                        "pid": os.getpid(),
                        "protocol": PROTOCOL,
                    },
                    separators=(",", ":"),
                ),
                flush=True,
            )


def main() -> int:
    try:
        app = create_app(load_base_path(), os.environ.get("DSH_INTERNAL_SECRET", ""))
        log_config = uvicorn.config.LOGGING_CONFIG.copy()
        log_config["handlers"] = {
            name: {**handler, "stream": "ext://sys.stderr"}
            for name, handler in log_config["handlers"].items()
        }
        config = uvicorn.Config(
            app,
            host=HOST,
            port=0,
            proxy_headers=False,
            log_config=log_config,
            timeout_graceful_shutdown=2,
            ws="none",
        )
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            listener.bind((HOST, 0))
            server = EngineServer(config)
            server.run(sockets=[listener])
            return 0 if server.started else 1
    except (ValueError, OSError) as exc:
        print(f"Engine startup failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
