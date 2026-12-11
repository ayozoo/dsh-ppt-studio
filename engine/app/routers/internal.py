"""Wire the internal JSON, bounded multipart inputs and mixed artifact responses."""

from collections.abc import Callable, Coroutine
from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, File, Form, Path, Request, Security, UploadFile
from fastapi.routing import APIRoute
from fastapi.security import APIKeyHeader
from pydantic import Json
from starlette.responses import Response

from ..archive import upload_suffix
from ..deck_models import DeckDocument, ResourceId
from ..faults import EngineFault, invalid, too_large
from ..limits import PPTX_BYTES, TEXT_BYTES
from ..studio_adapter import StudioAdapter
from ..transport import MULTIPART, SECRET_NAME, ArtifactResponse
from ..wire import (
    AnalyzeHtmlRequest,
    AnalyzePptxResult,
    ApiErrorEnvelope,
    ArtifactMetadata,
    AutofixRequest,
    AutofixResult,
    BuildRequest,
    Gallery,
    Health,
    HtmlAnalysis,
    MarkdownRequest,
    MarkdownResult,
    PatchRequest,
    PatchResult,
    PptxFillRequest,
    ValidateRequest,
    ValidationSummary,
)

ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    status: {"model": ApiErrorEnvelope, "description": description}
    for status, description in {
        400: "Invalid payload or archive",
        401: "Engine authentication failed",
        404: "Resource unavailable",
        413: "Payload too large",
        415: "File format unsupported",
        422: "Quality gate, missing master, or studio script failure",
        500: "Internal engine error",
        503: "Engine timed out",
    }.items()
}

MIXED_RESPONSE: dict[int | str, dict[str, Any]] = {
    200: {
        "model": ArtifactMetadata,
        "description": "Validation metadata followed by the original artifact bytes",
        "content": {
            MULTIPART: {
                "encoding": {
                    "metadata": {"contentType": "application/json; charset=utf-8"},
                    "artifact": {
                        "contentType": "text/html; charset=utf-8, application/vnd.openxmlformats-officedocument.presentationml.presentation"
                    },
                },
            },
        },
    }
}


class UploadRoute(APIRoute):
    """Set multipart bounds before FastAPI resolves the typed form parameters."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def bounded(request: Request) -> Response:
            content = request.headers.get("content-type", "").partition(";")[0].lower()
            if content in {"multipart/form-data", "application/x-www-form-urlencoded"}:
                form = await request.form(max_files=1, max_fields=1, max_part_size=TEXT_BYTES + 1)
                try:
                    fields = [key for key, _ in form.multi_items()]
                    allowed = {"master", "options"} if self.path.endswith("/fill") else {"master"}
                    if set(fields) - allowed or len(set(fields)) != len(fields):
                        raise invalid("Unknown or duplicate multipart form fields.")
                    if request.url.path.endswith("/fill") and "master" not in fields:
                        raise EngineFault(
                            422, "PPTX_MASTER_UNBOUND", "A PPTX or POTX master is required."
                        )
                    return await handler(request)
                finally:
                    await form.close()
            if self.path.endswith("/fill"):
                raise EngineFault(422, "PPTX_MASTER_UNBOUND", "A PPTX or POTX master is required.")
            raise invalid("Expected a multipart PowerPoint upload.")

        return bounded


scheme = APIKeyHeader(name=SECRET_NAME, scheme_name="EngineSecret")
router = APIRouter(
    prefix="/internal/v1", dependencies=[Security(scheme)], responses=ERROR_RESPONSES
)
uploads = APIRouter(route_class=UploadRoute)


def studio(request: Request) -> StudioAdapter:
    return cast(StudioAdapter, request.app.state.studio)


Studio = Annotated[StudioAdapter, Depends(studio)]


async def read_master(file: UploadFile) -> tuple[str, str, bytes]:
    filename = file.filename or ""
    suffix = upload_suffix(filename)
    data = await file.read(PPTX_BYTES + 1)
    if len(data) > PPTX_BYTES:
        raise too_large("PPTX or POTX exceeds 25 MiB.")
    return filename, suffix, data


@router.get("/health")
async def health() -> Health:
    return Health()


@router.get("/gallery")
async def gallery(adapter: Studio) -> Gallery:
    return await adapter.gallery()


@router.get("/gallery/{templateId}", response_model_exclude_none=True)
async def gallery_deck(templateId: Annotated[ResourceId, Path()], adapter: Studio) -> DeckDocument:
    return await adapter.gallery_deck(templateId)


@router.post("/validate", response_model_exclude_none=True)
async def validate(payload: ValidateRequest, adapter: Studio) -> ValidationSummary:
    return await adapter.validate(payload)


@router.post("/patch-and-validate", response_model_exclude_none=True)
async def patch(payload: PatchRequest, adapter: Studio) -> PatchResult:
    return await adapter.patch(payload)


@router.post("/parse-markdown", response_model_exclude_none=True)
async def parse_markdown(payload: MarkdownRequest, adapter: Studio) -> MarkdownResult:
    return await adapter.parse_markdown(payload)


@router.post("/analyze-html")
async def analyze_html(payload: AnalyzeHtmlRequest, adapter: Studio) -> HtmlAnalysis:
    return await adapter.analyze_html(payload)


@router.post("/build", response_class=ArtifactResponse, responses=MIXED_RESPONSE)
async def build(payload: BuildRequest, adapter: Studio) -> ArtifactResponse:
    return ArtifactResponse(await adapter.build(payload))


@uploads.post("/pptx/analyze")
async def analyze_pptx(master: Annotated[UploadFile, File()], adapter: Studio) -> AnalyzePptxResult:
    filename, suffix, data = await read_master(master)
    return await adapter.analyze_pptx(filename, suffix, data)


@uploads.post("/pptx/fill", response_class=ArtifactResponse, responses=MIXED_RESPONSE)
async def fill_pptx(
    master: Annotated[UploadFile, File()],
    options: Annotated[Json[PptxFillRequest], Form()],
    adapter: Studio,
) -> ArtifactResponse:
    _, suffix, data = await read_master(master)
    return ArtifactResponse(await adapter.fill_pptx(options, suffix, data))


@router.post("/autofix", response_model_exclude_none=True)
async def autofix(payload: AutofixRequest, adapter: Studio) -> AutofixResult:
    return await adapter.autofix(payload)


router.include_router(uploads)
