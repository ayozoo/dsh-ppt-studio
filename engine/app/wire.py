"""Pydantic models for the v1 internal engine wire."""

from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from .deck_models import (
    BuiltinStyle,
    ComposeBlock,
    ContentId,
    DeckDocument,
    DraftDeckDocument,
    DraftSlide,
    HexColor,
    Layout,
    Motion,
    Nonblank,
    NonNegative,
    Region,
    ResourceId,
    StrictModel,
    StyleOverrides,
)
from .faults import Code


class ErrorDetail(StrictModel):
    code: Code
    message: Nonblank
    retryable: bool
    requestId: Nonblank
    details: dict[str, object] | None = None


class ApiErrorEnvelope(StrictModel):
    error: ErrorDetail


class Health(StrictModel):
    status: Literal["ok"] = "ok"
    protocol: Literal["dsh-ppt-engine.1"] = "dsh-ppt-engine.1"
    pdfEngine: Literal["client-print", "chromium"] = "client-print"


Rule = Literal["contrast", "charBudget", "tableBudget", "speakerNotes", "structure"]


class Diagnostic(StrictModel):
    ruleId: Rule
    severity: Literal["warning", "error"]
    source: Literal["validate_deck.py", "engine"]
    message: Nonblank
    slideIndex: NonNegative | None = None
    slideId: ContentId | None = None
    targetKey: str | None = None


class ValidationSummary(StrictModel):
    status: Literal["PASS", "WARN", "FAIL"]
    errorCount: NonNegative
    warningCount: NonNegative
    issues: list[Diagnostic]
    rawLogs: list[str]


class DraftRequest(StrictModel):
    deck: DraftDeckDocument


class ValidateRequest(DraftRequest):
    mode: Literal["editor", "exported"] = "editor"
    enforceGate: bool = False
    acknowledgeWarnings: bool = False


class BuildRequest(DraftRequest):
    acknowledgeWarnings: bool = False
    format: Literal["html-final", "html-editable"] = "html-final"


class PatchSpec(StrictModel):
    blockId: ContentId | None = None
    region: Region | None = None
    setTitle: Nonblank | None = None
    setSubtitle: str | None = None
    setKicker: str | None = None
    setStyle: StyleOverrides | None = None
    clearStyle: bool = False
    setMotion: Motion | None = None
    addBlock: ComposeBlock | None = None
    blockList: Literal["blocks", "rightBlocks"] = "blocks"
    removeBlock: ContentId | None = None

    @model_validator(mode="after")
    def validate_patch(self) -> Self:
        if self.region is not None and self.blockId is not None:
            raise ValueError("A patch can target either a region or a block")
        if self.blockId is not None and any(
            value is not None for value in (self.setTitle, self.setSubtitle, self.setKicker)
        ):
            raise ValueError("Slide heading edits cannot target a block")
        if self.setStyle is not None and self.clearStyle:
            raise ValueError("Cannot set and clear a style in the same patch")
        if (self.setStyle is not None or self.clearStyle) and not (self.region or self.blockId):
            raise ValueError("A style change needs a patch target")
        if not (
            self.clearStyle
            or any(
                value is not None
                for value in (
                    self.setTitle,
                    self.setSubtitle,
                    self.setKicker,
                    self.setStyle,
                    self.setMotion,
                    self.addBlock,
                    self.removeBlock,
                )
            )
        ):
            raise ValueError("Patch has no operation")
        return self


class PatchRequest(DraftRequest):
    slideId: ContentId
    patch: PatchSpec


class PatchResult(StrictModel):
    afterSlide: DraftSlide
    validationSummary: ValidationSummary
    wcagReport: str


class AutofixRequest(DraftRequest):
    scopes: Annotated[list[Literal["contrast", "notes"]], Field(min_length=1, max_length=2)]

    @model_validator(mode="after")
    def unique_scopes(self) -> Self:
        if len(set(self.scopes)) != len(self.scopes):
            raise ValueError("Repair scopes must be unique")
        return self


class AutofixResult(StrictModel):
    deck: DraftDeckDocument
    fixedCount: NonNegative
    validationSummary: ValidationSummary


class MarkdownRequest(StrictModel):
    markdown: Nonblank
    splitBy: Literal["h2", "hr"] = "h2"
    sinkLongTextToNotes: bool = True
    style: BuiltinStyle = "swiss"
    accent: HexColor | None = None


class MarkdownResult(StrictModel):
    deck: DeckDocument
    outlineMarkdown: str


class AnalyzeHtmlRequest(StrictModel):
    source: Nonblank
    format: Literal["html", "css"] = "html"


class ContrastMetrics(StrictModel):
    wcag_on_paper: float
    apca_on_paper: float
    wcag_white_on_accent: float
    apca_white_on_accent: float


class HtmlTheme(StrictModel):
    detected_accent: HexColor
    detected_paper: HexColor
    detected_font: str
    recommended_style: BuiltinStyle
    recommended_accent: HexColor
    accent_contrast_ok: bool
    recommended_accent_safe: HexColor
    contrast_metrics: ContrastMetrics


class HtmlSlide(StrictModel):
    index: int
    title: str
    visible_chars: NonNegative
    has_table: bool
    has_svg: bool
    recommended_layout: Layout


class HtmlAnalysis(StrictModel):
    sourceType: Literal["html"]
    sourceFile: str
    theme: HtmlTheme
    slide_count: NonNegative
    slides: list[HtmlSlide]


class GalleryTheme(StrictModel):
    id: BuiltinStyle
    name: str
    defaultAccent: HexColor
    paper: HexColor
    bestFor: list[str]
    description: str


class GalleryTemplate(StrictModel):
    id: ResourceId
    title: str
    domain: str
    style: BuiltinStyle
    accent: HexColor
    path: str
    highlights: list[str]


class GalleryLink(StrictModel):
    name: str
    license: str
    url: str
    usage: str


class Gallery(StrictModel):
    version: str
    license: str
    description: str
    styles: list[GalleryTheme]
    starterTemplates: list[GalleryTemplate]
    externalMitEcosystems: list[GalleryLink]


class SlideSize(StrictModel):
    width_in: float | None = None
    height_in: float | None = None


class ReferenceSize(SlideSize):
    aspect_ratio: str | None = None


class ReferenceFonts(StrictModel):
    major_latin: str | None = None
    minor_latin: str | None = None
    major_ea: str | None = None
    minor_ea: str | None = None


class ReferenceTheme(StrictModel):
    colors: dict[str, HexColor]
    fonts: ReferenceFonts
    recommended_style: BuiltinStyle
    recommended_accent: HexColor
    recommended_accent_safe: HexColor
    accent_contrast_ok: bool
    accent_wcag_on_paper: float | None = None
    accent_apca_on_paper: float | None = None


class ReferenceTable(StrictModel):
    rows: NonNegative
    cols: NonNegative


class ReferenceSlide(StrictModel):
    index: int
    source_layout: str | None = None
    title: str
    visible_chars: NonNegative
    text_boxes: NonNegative
    bullet_count: NonNegative
    tables: list[ReferenceTable]
    images: NonNegative
    charts: NonNegative
    has_speaker_notes: bool
    speaker_notes_chars: NonNegative
    recommended_layout: Layout
    sample_points: list[str]


class PptxBlueprint(StrictModel):
    schemaVersion: Literal["reference-blueprint.1"]
    source_pptx: str
    slide_size: ReferenceSize
    slide_count: NonNegative
    avg_visible_chars: NonNegative
    theme: ReferenceTheme
    slides: list[ReferenceSlide]


class Slot(StrictModel):
    idx: NonNegative
    type: str
    name: str


class PositionedSlot(Slot):
    left_in: float | None
    top_in: float | None
    width_in: float | None
    height_in: float | None


class LayoutInfo(StrictModel):
    layout_index: NonNegative
    name: str
    file: str
    placeholders: list[PositionedSlot]


class PptxLayouts(StrictModel):
    template: str
    slide_size: SlideSize
    layout_count: NonNegative
    layouts: list[LayoutInfo]


class SlotLayout(StrictModel):
    layout_index: NonNegative
    title_idx: NonNegative
    body_idx: NonNegative | None = None
    subtitle_idx: NonNegative | None = None
    left_body_idx: NonNegative | None = None
    right_body_idx: NonNegative | None = None


class AvailableLayout(StrictModel):
    layout_index: NonNegative
    name: str
    file: str
    placeholders: list[Slot]


class SlotMapping(StrictModel):
    template: str | None = None
    slide_size: SlideSize | None = None
    default_layout: SlotLayout
    by_layout: dict[Layout, SlotLayout]
    available_layouts: list[AvailableLayout] = Field(default_factory=list)


class AnalyzePptxResult(StrictModel):
    filename: str
    blueprint: PptxBlueprint
    layouts: PptxLayouts
    slotMapping: SlotMapping


class PptxFillRequest(StrictModel):
    deck: DraftDeckDocument
    slotMapping: SlotMapping | None = None
    acknowledgeWarnings: bool = False


class OoxmlReport(StrictModel):
    engine: Literal["ooxml"] = "ooxml"
    slideCount: NonNegative
    notesSlideCount: NonNegative


ArtifactContentType = Literal[
    "text/html; charset=utf-8",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]


class ArtifactMetadata(StrictModel):
    filename: Nonblank
    contentType: ArtifactContentType
    sizeBytes: NonNegative
    sha256: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
    acknowledgedWarnings: bool
    validationSummary: ValidationSummary
    ooxmlReport: OoxmlReport | None = None
