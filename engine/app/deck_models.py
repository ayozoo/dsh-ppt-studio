"""Python DTOs for the ppt-deck.1 normative and bounded draft documents."""

from collections.abc import Mapping, Sequence
from typing import Annotated, Generic, Literal, Protocol, Self, TypeVar

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    GetJsonSchemaHandler,
    model_validator,
)
from pydantic.json_schema import JsonSchemaValue, SkipJsonSchema
from pydantic_core import CoreSchema

Omitted = Annotated[None, SkipJsonSchema()]


class StrictModel(BaseModel):
    model_config = ConfigDict(
        strict=True, extra="forbid", allow_inf_nan=False, serialize_by_alias=True
    )


class DeckNode(StrictModel):
    @classmethod
    def __get_pydantic_json_schema__(
        cls,
        core_schema: CoreSchema,
        handler: GetJsonSchemaHandler,
    ) -> JsonSchemaValue:
        schema = super().__get_pydantic_json_schema__(core_schema, handler)
        for field in handler.resolve_ref_schema(schema).get("properties", {}).values():
            if field.get("default", False) is None:
                del field["default"]
        return schema

    @model_validator(mode="before")
    @classmethod
    def reject_nulls(cls, value: object) -> object:
        if isinstance(value, Mapping) and any(field is None for field in value.values()):
            raise ValueError("Deck fields must be omitted rather than null")
        return value


def nonblank(value: str) -> str:
    if not value.strip():
        raise ValueError("Expected nonblank text")
    return value


def safe_id(value: str) -> str:
    if ".." in value:
        raise ValueError("ID cannot contain '..'")
    return value


Text = Annotated[str, Field(min_length=1)]
Nonblank = Annotated[Text, AfterValidator(nonblank)]
ContentId = Annotated[
    str, Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._:-]+$"), AfterValidator(safe_id)
]
ResourceId = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{8,64}$")]
HexColor = Annotated[str, Field(pattern=r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")]
Raster = Annotated[str, Field(pattern=r"^data:image/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$")]
NonNegative = Annotated[int, Field(ge=0)]
BuiltinStyle = Literal["swiss", "magazine", "minimal", "pitch-dark", "academic", "bento-warm"]
ThemeStyle = BuiltinStyle | Literal["custom"]
Region = Literal["title", "subtitle", "kicker", "body"]
Layout = Literal[
    "cover",
    "cards-grid",
    "process-flow",
    "kpi-stepper",
    "layered-arch",
    "contrast-split",
    "cycle-ring",
    "matrix-2x2",
    "funnel",
    "scorecard",
    "timeline-action",
    "compose",
]
MotionPreset = Literal["none", "fade-up", "stagger", "zoom-in", "slide-left", "pop-kpi"]


class MotionConfig(DeckNode):
    preset: MotionPreset
    durationMs: Annotated[int, Field(ge=120, le=2000)] | Omitted = None
    staggerMs: Annotated[int, Field(ge=0, le=400)] | Omitted = None
    engine: Literal["css", "animejs"] = "css"


Motion = MotionPreset | MotionConfig


class StyleOverrides(DeckNode):
    fontFamily: Literal["sans", "serif", "mono"] | Omitted = None
    fontSize: Annotated[float, Field(ge=10, le=96)] | Omitted = None
    bold: bool | Omitted = None
    italic: bool | Omitted = None
    color: HexColor | Omitted = None
    lineHeight: Annotated[float, Field(ge=1, le=2.5)] | Omitted = None
    letterSpacing: Annotated[float, Field(ge=-4, le=20)] | Omitted = None
    padding: Annotated[float, Field(ge=0, le=64)] | Omitted = None
    align: Literal["left", "center", "right"] | Omitted = None
    offsetX: Annotated[float, Field(ge=-480, le=480)] | Omitted = None
    offsetY: Annotated[float, Field(ge=-480, le=480)] | Omitted = None
    zIndex: Annotated[int, Field(ge=0, le=50)] | Omitted = None


class SpeakerNotes(DeckNode):
    purpose: Nonblank
    talk: Annotated[list[Nonblank], Field(min_length=1)]
    transition: str = ""


class DraftSpeakerNotes(DeckNode):
    purpose: str = ""
    talk: list[str] = Field(default_factory=list)
    transition: str = ""


class ChartSeries(DeckNode):
    name: Text
    data: Annotated[list[float], Field(min_length=1)]


class Block(DeckNode):
    id: ContentId
    span: Annotated[int, Field(ge=1, le=2)] = 1
    title: Nonblank
    motion: Motion | Omitted = None
    styleOverrides: StyleOverrides | Omitted = None


class TextBlock(Block):
    type: Literal["text"]
    text: Nonblank


class ChartBlock(Block):
    type: Literal["chart"]
    chartType: Literal["bar", "horizontal-bar", "line", "donut"]
    engine: Literal["svg", "chartjs"] = "svg"
    unit: str = ""
    showValues: bool = True
    labels: Annotated[list[Text], Field(min_length=1)]
    series: Annotated[list[ChartSeries], Field(min_length=1)]


class RasterImage(DeckNode):
    src: Raster
    alt: str


class ImageBlock(Block, RasterImage):
    type: Literal["image"]
    caption: str | Omitted = None


class Swimlane(DeckNode):
    role: Nonblank
    task: Nonblank


class SwimlaneReturn(DeckNode):
    from_: NonNegative = Field(alias="from")
    to: NonNegative
    label: Nonblank


class SwimlaneBlock(Block):
    type: Literal["swimlane"]
    lanes: Annotated[list[Swimlane], Field(min_length=1)]
    return_: SwimlaneReturn | Omitted = Field(default=None, alias="return")

    @model_validator(mode="after")
    def validate_return(self) -> Self:
        edge = self.return_
        if edge is not None and not edge.to < edge.from_ < len(self.lanes):
            raise ValueError("Expected 0 <= return.to < return.from < lanes.length")
        return self


ComposeBlock = Annotated[
    TextBlock | ChartBlock | ImageBlock | SwimlaneBlock, Field(discriminator="type")
]


class HasId(Protocol):
    id: str


def unique_ids(items: Sequence[HasId]) -> None:
    ids = [item.id for item in items]
    if len(set(ids)) != len(ids):
        raise ValueError("IDs must be unique within their list")


N = TypeVar("N", bound=SpeakerNotes | DraftSpeakerNotes)


class SlideBase(DeckNode, Generic[N]):
    id: ContentId
    motion: Motion | Omitted = None
    kicker: str = ""
    title: Text
    subtitle: str | Omitted = None
    styleOverrides: dict[Region, StyleOverrides] | Omitted = None
    speakerNotes: N


class Pillar(DeckNode):
    code: str
    label: str


class Card(DeckNode):
    badge: str
    icon: str | Omitted = None
    title: str
    desc: str
    highlight: bool | Omitted = None


class Step(DeckNode):
    icon: str | Omitted = None
    code: str
    desc: str
    highlight: bool | Omitted = None
    tip: str | Omitted = None


class Badge(DeckNode):
    text: str
    primary: bool | Omitted = None


class KPI(DeckNode):
    icon: str | Omitted = None
    value: str
    label: str


class Stepper(DeckNode):
    step: str
    title: str
    status: str
    highlight: bool | Omitted = None


class Layer(DeckNode):
    badge: str
    icon: str | Omitted = None
    title: str
    desc: str
    tags: list[str]
    highlight: bool | Omitted = None


class LeftPanel(DeckNode):
    title: str
    colALabel: str
    colBLabel: str
    colA: list[str]
    colB: list[str]


class RightItem(DeckNode):
    rank: str
    title: str
    desc: str
    highlight: bool | Omitted = None


class CycleStage(DeckNode):
    n: str
    icon: str | Omitted = None
    title: str
    scope: str
    active: bool | Omitted = None
    tip: str | Omitted = None


class Quadrant(DeckNode):
    tag: str
    title: str
    items: list[str]
    highlight: bool | Omitted = None
    tip: str | Omitted = None


class FunnelStage(DeckNode):
    label: str
    value: str
    rate: str
    pct: Annotated[float, Field(ge=10, le=100)]
    highlight: bool | Omitted = None


class Insight(DeckNode):
    title: str
    desc: str


class Option(DeckNode):
    name: str
    recommended: bool | Omitted = None


class Row(DeckNode):
    metric: str
    values: list[str]


class Phase(DeckNode):
    num: str
    name: str
    tags: list[str]
    current: bool | Omitted = None


class Ask(DeckNode):
    num: str
    label: str
    detail: str


class Cover(SlideBase[N]):
    layout: Literal["cover"]
    pillars: Annotated[list[Pillar], Field(max_length=4)] | Omitted = None
    footerLeft: str | Omitted = None
    footerRight: str | Omitted = None


class Cards(SlideBase[N]):
    layout: Literal["cards-grid"]
    cards: Annotated[list[Card], Field(min_length=1, max_length=6)]


class Process(SlideBase[N]):
    layout: Literal["process-flow"]
    steps: Annotated[list[Step], Field(min_length=2, max_length=6)]
    badges: list[Badge] | Omitted = None
    hoverTips: bool | Omitted = None


class KpiStepper(SlideBase[N]):
    layout: Literal["kpi-stepper"]
    leftTitle: str | Omitted = None
    rightTitle: str | Omitted = None
    kpis: Annotated[list[KPI], Field(min_length=1, max_length=4)]
    boundaryNote: str | Omitted = None
    stepper: Annotated[list[Stepper], Field(min_length=1, max_length=6)]


class Layered(SlideBase[N]):
    layout: Literal["layered-arch"]
    layers: Annotated[list[Layer], Field(min_length=2, max_length=5)]
    flowBar: list[str] | Omitted = None


class ContrastSplit(SlideBase[N]):
    layout: Literal["contrast-split"]
    leftPanel: LeftPanel
    rightItems: list[RightItem] | Omitted = None
    rightBlocks: list[ComposeBlock] | Omitted = None

    @model_validator(mode="after")
    def validate_blocks(self) -> Self:
        if self.rightBlocks:
            unique_ids(self.rightBlocks)
        return self


class Cycle(SlideBase[N]):
    layout: Literal["cycle-ring"]
    centerDiagram: Literal["four-step", "three-arrow"] | Omitted = None
    centerImage: RasterImage | Omitted = None
    centerMotion: Literal["float-in"] | Omitted = None
    centerHoverTips: bool | Omitted = None
    roles: list[str] | Omitted = None
    coreTitle: str | Omitted = None
    coreSubtitle: str | Omitted = None
    stages: Annotated[list[CycleStage], Field(min_length=2, max_length=8)]
    banner: str | Omitted = None

    @model_validator(mode="after")
    def validate_stages(self) -> Self:
        if self.centerDiagram == "four-step":
            if self.centerImage is not None or not {"01", "02", "03", "04"}.issubset(
                {stage.n for stage in self.stages}
            ):
                raise ValueError("Four-step rings require stages 01–04 and no center image")
        return self


class Matrix(SlideBase[N]):
    layout: Literal["matrix-2x2"]
    xAxis: str | Omitted = None
    yAxis: str | Omitted = None
    hoverTips: bool | Omitted = None
    quadrants: Annotated[list[Quadrant], Field(min_length=4, max_length=4)]
    takeaway: str | Omitted = None


class Funnel(SlideBase[N]):
    layout: Literal["funnel"]
    stages: Annotated[list[FunnelStage], Field(min_length=2, max_length=6)]
    insightsTitle: str | Omitted = None
    insights: list[Insight] | Omitted = None


class Scorecard(SlideBase[N]):
    layout: Literal["scorecard"]
    options: Annotated[list[Option], Field(min_length=1, max_length=4)]
    rows: Annotated[list[Row], Field(min_length=1, max_length=5)]
    verdict: str | Omitted = None


class Timeline(SlideBase[N]):
    layout: Literal["timeline-action"]
    phases: Annotated[list[Phase], Field(min_length=2, max_length=5)]
    askTitle: str | Omitted = None
    asks: list[Ask] | Omitted = None


class Compose(SlideBase[N]):
    layout: Literal["compose"]
    blocks: Annotated[list[ComposeBlock], Field(min_length=1)]

    @model_validator(mode="after")
    def validate_blocks(self) -> Self:
        unique_ids(self.blocks)
        return self


class DraftCover(Cover[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftCards(Cards[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftProcess(Process[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftKpiStepper(KpiStepper[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftLayered(Layered[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftContrastSplit(ContrastSplit[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftCycle(Cycle[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftMatrix(Matrix[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftFunnel(Funnel[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftScorecard(Scorecard[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)
    options: Annotated[list[Option], Field(min_length=1, max_length=12)]
    rows: Annotated[list[Row], Field(min_length=1, max_length=20)]


class DraftTimeline(Timeline[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


class DraftCompose(Compose[DraftSpeakerNotes]):
    speakerNotes: DraftSpeakerNotes = Field(default_factory=DraftSpeakerNotes)


Slide = Annotated[
    Cover[SpeakerNotes]
    | Cards[SpeakerNotes]
    | Process[SpeakerNotes]
    | KpiStepper[SpeakerNotes]
    | Layered[SpeakerNotes]
    | ContrastSplit[SpeakerNotes]
    | Cycle[SpeakerNotes]
    | Matrix[SpeakerNotes]
    | Funnel[SpeakerNotes]
    | Scorecard[SpeakerNotes]
    | Timeline[SpeakerNotes]
    | Compose[SpeakerNotes],
    Field(discriminator="layout"),
]


DraftSlide = Annotated[
    DraftCover
    | DraftCards
    | DraftProcess
    | DraftKpiStepper
    | DraftLayered
    | DraftContrastSplit
    | DraftCycle
    | DraftMatrix
    | DraftFunnel
    | DraftScorecard
    | DraftTimeline
    | DraftCompose,
    Field(discriminator="layout"),
]


class CustomThemeTokens(DeckNode):
    name: str
    paper: HexColor
    grey1: HexColor
    line: HexColor
    lineSubtle: HexColor
    textPrimary: HexColor
    textSecondary: HexColor
    textHelper: HexColor
    accent: HexColor
    accentInk: HexColor
    fontDisplay: Literal["sans", "serif"]
    radiusCard: Annotated[float, Field(ge=0, le=24)]
    isDark: bool


class Theme(DeckNode):
    style: ThemeStyle
    family: ThemeStyle
    accent: HexColor
    paper: HexColor
    aspectRatio: Literal["16:9"] = "16:9"
    customTokens: CustomThemeTokens | Omitted = None

    @model_validator(mode="after")
    def validate_family(self) -> Self:
        if self.family != self.style:
            raise ValueError("Theme style and family must match")
        return self


class CharBudget(DeckNode):
    targetVisibleCharsPerSlide: str = "60-110"
    policy: str = "屏幕仅保留核心结论与指标，明细下沉 speakerNotes。"


class Presenter(DeckNode):
    timerMode: Literal["off", "stopwatch", "countdown"] = "off"
    countdownMinutes: Annotated[int, Field(ge=1, le=180)] = 15
    rehearsal: bool = False
    showNextSlide: bool = True


class DeckBase(DeckNode):
    schemaVersion: Literal["ppt-deck.1"]
    sourceMaster: str | Omitted = None
    deckTitle: Annotated[str, Field(min_length=1, max_length=200)]
    headerTag: Annotated[str, Field(max_length=80)] = ""
    theme: Theme
    charBudget: CharBudget | Omitted = None
    presenter: Presenter = Field(default_factory=Presenter)
    margin: Annotated[float, Field(ge=28, le=64)] = 44
    globalScale: Annotated[float, Field(ge=88, le=115)] = 100
    motion: Motion | Omitted = None


class DeckDocument(DeckBase):
    slides: Annotated[list[Slide], Field(min_length=1, max_length=60)]

    @model_validator(mode="after")
    def validate_slides(self) -> Self:
        unique_ids(self.slides)
        return self


class DraftDeckDocument(DeckBase):
    """Retains all shape and safety checks while admitting two diagnostic quality gaps."""

    slides: Annotated[list[DraftSlide], Field(min_length=1, max_length=60)]

    @model_validator(mode="after")
    def validate_slides(self) -> Self:
        unique_ids(self.slides)
        return self
