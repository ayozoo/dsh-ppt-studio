"""Async boundary for the read-only html-ppt-studio tools."""

import io
import json
import re
import runpy
import zipfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import cast
from xml.etree import ElementTree

from pydantic import BaseModel, ValidationError

from .archive import validate_pptx
from .deck_models import DeckDocument, DraftDeckDocument, MotionConfig, Theme
from .diagnostics import enforce_gate, summarize
from .faults import EngineFault, invalid
from .legacy import normalize_builtin
from .limits import EXPORT_TIMEOUT_SECONDS, VALIDATE_TIMEOUT_SECONDS
from .repairs import repair_contrast, repair_notes, require_repaired_schema
from .sandbox import Job, ScriptRunner, script_fault
from .source_adapters import prepare_markdown, restore_visible_source, text_bytes
from .wire import (
    AnalyzeHtmlRequest,
    AnalyzePptxResult,
    ArtifactContentType,
    AutofixRequest,
    AutofixResult,
    BuildRequest,
    Gallery,
    HtmlAnalysis,
    MarkdownRequest,
    MarkdownResult,
    OoxmlReport,
    PatchRequest,
    PatchResult,
    PptxBlueprint,
    PptxFillRequest,
    PptxLayouts,
    SlotMapping,
    ValidateRequest,
    ValidationSummary,
)

HTML_TYPE: ArtifactContentType = "text/html; charset=utf-8"
PPTX_TYPE: ArtifactContentType = (
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
)
PPTX_MAIN = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"
POTX_MAIN = "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml"
PRINT_FONT_SERIF = 'Georgia, "Times New Roman", serif'
PRINT_FONT_SANS = "system-ui, sans-serif"


@dataclass(frozen=True)
class Artifact:
    filename: str
    content_type: ArtifactContentType
    data: bytes
    summary: ValidationSummary
    acknowledged: bool
    ooxml: OoxmlReport | None = None


def _parse_json(text: str | bytes) -> object:
    try:
        return json.loads(text)
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise script_fault("A studio script returned invalid JSON.") from exc


def _check_document_size(model: BaseModel) -> None:
    text_bytes(model.model_dump_json(exclude_unset=True, exclude_none=True))


def _render_style(theme: Theme) -> str:
    if theme.style != "custom":
        return theme.style
    # The base validator reads the selected style block for its paper and ink.
    return "pitch-dark" if theme.customTokens and theme.customTokens.isDark else "minimal"


def _theme_css(html: bytes, theme: Theme) -> bytes:
    """Apply normalized paper and custom tokens to the generated renderer CSS."""
    prefix, separator, tail = html.partition(b"</style>")
    if not separator:
        raise script_fault("The base renderer returned no theme stylesheet.", "build_deck")
    css = prefix.decode("utf-8")
    style = _render_style(theme)
    selector = r":root\s*\{" if style == "swiss" else rf'html\[data-style="{style}"\]\s*\{{'
    values = {"paper": theme.paper}
    if theme.style == "custom" and (tokens := theme.customTokens):
        values.update(
            {
                "grey-1": tokens.grey1,
                "line": tokens.line,
                "line-subtle": tokens.lineSubtle,
                "text-primary": tokens.textPrimary,
                "text-secondary": tokens.textSecondary,
                "text-helper": tokens.textHelper,
                "accent-ink": tokens.accentInk,
                "font-display": PRINT_FONT_SERIF
                if tokens.fontDisplay == "serif"
                else PRINT_FONT_SANS,
                "radius-card": f"{tokens.radiusCard:g}px",
            }
        )

    def replace_tokens(match: re.Match[str]) -> str:
        start, body = match.groups()
        for name, value in values.items():
            expression = rf"(?<![-\w])--{name}:\s*[^;{{}}]+;"
            body, count = re.subn(expression, f"--{name}: {value};", body, count=1)
            if count == 0:
                body += f"\n    --{name}: {value};"
        return start + body + "}"

    css, count = re.subn(rf"({selector})([^}}]*)\}}", replace_tokens, css, count=1)
    if not count:
        raise script_fault("The base renderer did not provide the selected theme.", "build_deck")
    return css.encode("utf-8") + separator + tail


def _quality(
    job: Job, deck: DraftDeckDocument, *, exported: bool
) -> tuple[bytes, ValidationSummary]:
    job.write_json("slides.json", deck.model_dump(exclude_none=True))
    mode = ["--exported"] if exported else []
    job.run(
        "build_deck",
        "--json",
        "slides.json",
        "--output",
        "deck.html",
        "--style",
        _render_style(deck.theme),
        *mode,
    )
    html = _theme_css(job.read("deck.html"), deck.theme)
    job.write("deck.html", html)
    logs = job.run("validate_deck", "deck.html", "--json", "slides.json", *mode, accepted=(0, 1))
    if "RESULT:" not in logs:
        raise script_fault("The base validator produced no verdict.", "validate_deck")
    report = summarize(deck, logs, str(job.root))
    return html, report


class StudioAdapter:
    def __init__(self, base_dir: Path, temp_dir: Path | None = None) -> None:
        self.runner = ScriptRunner(base_dir, temp_dir)
        self._gallery_path = self.runner.trusted("templates", "gallery.json")

    def _gallery(self) -> Gallery:
        return Gallery.model_validate(_parse_json(self._gallery_path.read_bytes()))

    async def gallery(self) -> Gallery:
        return await self.runner.execute(lambda _job: self._gallery(), VALIDATE_TIMEOUT_SECONDS)

    async def gallery_deck(self, template_id: str) -> DeckDocument:
        def read_gallery(_job: Job) -> DeckDocument:
            gallery = self._gallery()
            entry = next(
                (item for item in gallery.starterTemplates if item.id == template_id), None
            )
            if entry is None:
                raise EngineFault(404, "DECK_NOT_FOUND", "Gallery template was not found.")
            if entry.path != f"templates/{entry.id}.json":
                raise script_fault("Invalid gallery template path.")
            path = self.runner.trusted("templates", f"{entry.id}.json")
            return normalize_builtin(_parse_json(path.read_bytes()), gallery)

        return await self.runner.execute(read_gallery, VALIDATE_TIMEOUT_SECONDS)

    async def validate(self, request: ValidateRequest) -> ValidationSummary:
        _check_document_size(request.deck)

        def validate(job: Job) -> ValidationSummary:
            _, report = _quality(job, request.deck, exported=request.mode == "exported")
            if request.enforceGate:
                enforce_gate(report, request.acknowledgeWarnings)
            return report

        return await self.runner.execute(validate, VALIDATE_TIMEOUT_SECONDS)

    async def build(self, request: BuildRequest) -> Artifact:
        _check_document_size(request.deck)
        exported = request.format == "html-final"

        def build(job: Job) -> Artifact:
            html, report = _quality(job, request.deck, exported=exported)
            enforce_gate(report, request.acknowledgeWarnings)
            name = "presentation.html" if exported else "presentation-editable.html"
            return Artifact(name, HTML_TYPE, html, report, request.acknowledgeWarnings)

        return await self.runner.execute(build, EXPORT_TIMEOUT_SECONDS, export=True)

    async def parse_markdown(self, request: MarkdownRequest) -> MarkdownResult:
        def parse(job: Job) -> MarkdownResult:
            plan = prepare_markdown(request.markdown, request.splitBy)
            job.write("source.md", plan.script_source.encode("utf-8"))
            args = ["--accent", request.accent] if request.accent is not None else []
            job.run(
                "parse_markdown_to_outline",
                "source.md",
                "--style",
                request.style,
                "--output",
                "parsed.json",
                "--outline",
                "outline.md",
                *args,
            )
            raw = job.read("parsed.json").decode("utf-8").replace(plan.protection, "")
            deck = normalize_builtin(_parse_json(raw), self._gallery())
            if request.sinkLongTextToNotes:
                outline = job.read("outline.md").decode("utf-8").replace(plan.protection, "")
            else:
                deck = restore_visible_source(deck, plan)
                outline = (
                    "\n".join(
                        [f"# 结构化大纲确认：{deck.deckTitle}", ""]
                        + [
                            f"- **P{index:02d}（\x60{slide.layout}\x60）**：{slide.title}"
                            for index, slide in enumerate(deck.slides, 1)
                        ]
                    )
                    + "\n"
                )
            return MarkdownResult(deck=deck, outlineMarkdown=outline)

        return await self.runner.execute(parse, VALIDATE_TIMEOUT_SECONDS)

    async def analyze_html(self, request: AnalyzeHtmlRequest) -> HtmlAnalysis:
        contents = text_bytes(request.source)

        def analyze(job: Job) -> HtmlAnalysis:
            source = job.write(f"source.{request.format}", contents).name
            job.run("analyze_reference_html", source, "--output", "analysis.json")
            return HtmlAnalysis.model_validate_json(job.read("analysis.json"))

        return await self.runner.execute(analyze, VALIDATE_TIMEOUT_SECONDS)

    async def patch(self, request: PatchRequest) -> PatchResult:
        _check_document_size(request.deck)

        def patch(job: Job) -> PatchResult:
            ordinal = next(
                (
                    index
                    for index, slide in enumerate(request.deck.slides, 1)
                    if slide.id == request.slideId
                ),
                None,
            )
            if ordinal is None:
                raise invalid("The patch target slide was not found.")
            target = request.deck.slides[ordinal - 1]
            spec = request.patch
            if spec.addBlock is not None and (
                (target.layout, spec.blockList)
                not in {("compose", "blocks"), ("contrast-split", "rightBlocks")}
            ):
                raise invalid("The requested block list is not part of the target layout.")

            # The script CLI carries JSON patches in argv. Its library entry point
            # accepts the same data without the OS's per-argument size ceiling.
            original = request.deck.model_dump(exclude_none=True)
            changes = runpy.run_path(str(job.scripts["patch_slide"]), run_name="dsh_studio_patch")
            apply = cast(Callable[..., object], changes["apply_patch"])
            motion = spec.setMotion
            try:
                candidate = apply(
                    original,
                    slide_id=target.id,
                    block_id=spec.blockId,
                    region=spec.region,
                    set_title=spec.setTitle,
                    set_subtitle=spec.setSubtitle,
                    set_kicker=spec.setKicker,
                    set_style=spec.setStyle.model_dump(exclude_none=True)
                    if spec.setStyle
                    else None,
                    clear_style=spec.clearStyle,
                    set_motion=(
                        motion.model_dump(exclude_none=True)
                        if isinstance(motion, MotionConfig)
                        else {"preset": motion}
                        if motion is not None
                        else None
                    ),
                    add_block=spec.addBlock.model_dump(exclude_none=True)
                    if spec.addBlock
                    else None,
                    remove_block=spec.removeBlock,
                    block_list_key=spec.blockList,
                )
            except ValueError as exc:
                raise invalid(
                    "The patch could not be applied to the selected slide or block."
                ) from exc
            try:
                after = DraftDeckDocument.model_validate(candidate)
            except ValidationError as exc:
                raise invalid("The requested change does not produce a valid draft.") from exc
            index = ordinal - 1
            if (
                len(after.slides) != len(request.deck.slides)
                or after.slides[index].id != target.id
                or after.slides[:index] != request.deck.slides[:index]
                or after.slides[ordinal:] != request.deck.slides[ordinal:]
                or after.model_dump(exclude={"slides"})
                != request.deck.model_dump(exclude={"slides"})
            ):
                raise script_fault(
                    "The patch did not preserve the target identity or changed data outside it.",
                    "patch_slide",
                )
            _, summary = _quality(job, after, exported=False)
            wcag = next((line.strip() for line in summary.rawLogs if "Contrast:" in line), "")
            return PatchResult(
                afterSlide=after.slides[ordinal - 1], validationSummary=summary, wcagReport=wcag
            )

        return await self.runner.execute(patch, VALIDATE_TIMEOUT_SECONDS)

    async def autofix(self, request: AutofixRequest) -> AutofixResult:
        _check_document_size(request.deck)

        def repair(job: Job) -> AutofixResult:
            deck = request.deck.model_copy(deep=True)
            count = 0
            if "contrast" in request.scopes:
                count += repair_contrast(deck, job.scripts["validate_deck"])
            if "notes" in request.scopes:
                count += repair_notes(deck)
                require_repaired_schema(deck)
            deck = DraftDeckDocument.model_validate(deck.model_dump(exclude_none=True))
            _, report = _quality(job, deck, exported=False)
            return AutofixResult(deck=deck, fixedCount=count, validationSummary=report)

        return await self.runner.execute(repair, VALIDATE_TIMEOUT_SECONDS)

    async def analyze_pptx(self, filename: str, suffix: str, data: bytes) -> AnalyzePptxResult:
        def analyze(job: Job) -> AnalyzePptxResult:
            validate_pptx(data, job.check_time)
            source = job.write(f"master{suffix}", data).name
            blueprint = PptxBlueprint.model_validate_json(
                job.run("analyze_reference_pptx", source, "--json")
            )
            layouts = PptxLayouts.model_validate_json(
                job.run("inspect_pptx_layouts", source, "--json")
            )
            job.run(
                "fill_pptx_from_layouts", "--template", source, "--emit-mapping", "mapping.json"
            )
            mapping = SlotMapping.model_validate_json(job.read("mapping.json"))
            blueprint.source_pptx = filename
            layouts.template = filename
            mapping.template = filename
            return AnalyzePptxResult(
                filename=filename, blueprint=blueprint, layouts=layouts, slotMapping=mapping
            )

        return await self.runner.execute(analyze, VALIDATE_TIMEOUT_SECONDS)

    async def fill_pptx(self, request: PptxFillRequest, suffix: str, data: bytes) -> Artifact:
        _check_document_size(request.deck)
        if request.slotMapping is not None:
            _check_document_size(request.slotMapping)

        def fill(job: Job) -> Artifact:
            validate_pptx(data, job.check_time)
            source = job.write(f"master{suffix}", data).name
            _, report = _quality(job, request.deck, exported=True)
            enforce_gate(report, request.acknowledgeWarnings)
            args: list[str] = []
            if request.slotMapping is not None:
                mapped = request.slotMapping.model_dump(
                    exclude={"template", "slide_size", "available_layouts"}, exclude_none=True
                )
                job.write_json("mapping.json", mapped)
                args = ["--mapping", "mapping.json"]
            output = job.run(
                "fill_pptx_from_layouts",
                "--template",
                source,
                "--json",
                "slides.json",
                "--output",
                "presentation.pptx",
                *args,
            )
            if "zero-dependency OOXML engine" not in output:
                raise script_fault(
                    "The default OOXML exporter was not selected.", "fill_pptx_from_layouts"
                )
            artifact, ooxml = _pptx_artifact(
                job.read("presentation.pptx"), len(request.deck.slides)
            )
            return Artifact(
                "presentation.pptx",
                PPTX_TYPE,
                artifact,
                report,
                request.acknowledgeWarnings,
                ooxml,
            )

        return await self.runner.execute(fill, EXPORT_TIMEOUT_SECONDS, export=True)


def _pptx_artifact(data: bytes, expected_slides: int) -> tuple[bytes, OoxmlReport]:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = archive.namelist()
            slides = sum(bool(re.fullmatch(r"ppt/slides/slide\d+\.xml", name)) for name in names)
            notes = sum(
                bool(re.fullmatch(r"ppt/notesSlides/notesSlide\d+\.xml", name)) for name in names
            )
            content_types = archive.read("[Content_Types].xml")
            content_root = ElementTree.fromstring(content_types)
            master_type = next(
                (item for item in content_root if item.get("PartName") == "/ppt/presentation.xml"),
                None,
            )
            if slides != expected_slides or master_type is None:
                raise script_fault("PPTX output has invalid slides or presentation metadata.")
            if master_type.get("ContentType") == POTX_MAIN:
                # The fallback retains the input master content type. A filled deck is a .pptx.
                fixed = io.BytesIO()
                with zipfile.ZipFile(fixed, "w") as rewritten:
                    for entry in archive.infolist():
                        source = (
                            content_types.replace(POTX_MAIN.encode(), PPTX_MAIN.encode(), 1)
                            if entry.filename == "[Content_Types].xml"
                            else archive.read(entry)
                        )
                        rewritten.writestr(entry, source)
                data = fixed.getvalue()
            elif master_type.get("ContentType") != PPTX_MAIN:
                raise script_fault("PPTX output has an unsupported presentation content type.")
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError) as exc:
        raise script_fault("The base exporter produced invalid PPTX data.") from exc
    return data, OoxmlReport(slideCount=slides, notesSlideCount=notes)
