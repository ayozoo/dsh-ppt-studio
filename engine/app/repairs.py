"""Deterministic note repair and colors derived from the upstream validator."""

import runpy
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import cast

from pydantic import ValidationError

from .deck_models import DeckDocument, DraftDeckDocument, DraftSlide, StyleOverrides
from .sandbox import script_fault

Metric = Callable[[str, str], float]
CONTENT_FIELDS = frozenset(
    {
        "title",
        "subtitle",
        "desc",
        "detail",
        "text",
        "task",
        "scope",
        "label",
        "metric",
        "verdict",
        "value",
        "takeaway",
    }
)


def _texts(value: object, field: str = "") -> Iterator[str]:
    if isinstance(value, (list, tuple)):
        for item in value:
            yield from _texts(item, field)
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _texts(item, key)
    elif isinstance(value, str) and field in CONTENT_FIELDS and value.strip():
        yield value


def _note_points(slide: DraftSlide) -> list[str]:
    contents = slide.model_dump(exclude={"title", "speakerNotes"}, exclude_none=True)
    return list(dict.fromkeys(_texts(contents)))[:3] or [f"说明「{slide.title}」的核心内容。"]


def repair_notes(deck: DraftDeckDocument) -> int:
    fixed = 0
    for index, slide in enumerate(deck.slides):
        notes = slide.speakerNotes
        if not notes.purpose.strip():
            notes.purpose = f"介绍「{slide.title}」的重点。"
            fixed += 1
        if not notes.talk or any(not item.strip() for item in notes.talk):
            points = _note_points(slide)
            notes.talk = (
                [item if item.strip() else points[0] for item in notes.talk]
                if any(item.strip() for item in notes.talk)
                else points
            )
            fixed += 1
        if not notes.transition.strip():
            notes.transition = (
                f"接下来介绍「{deck.slides[index + 1].title}」。"
                if index + 1 < len(deck.slides)
                else "以上是本次汇报内容。"
            )
            fixed += 1
    return fixed


def require_repaired_schema(deck: DraftDeckDocument) -> None:
    try:
        DeckDocument.model_validate(deck.model_dump(exclude_none=True))
    except ValidationError as exc:
        issues = exc.errors(include_input=False, include_url=False)
        if not issues or not all(
            issue["type"] == "too_long"
            and len(issue["loc"]) >= 4
            and issue["loc"][-2] == "scorecard"
            and issue["loc"][-1] in {"options", "rows"}
            for issue in issues
        ):
            raise script_fault("The repaired deck failed normative validation.") from exc


def _overrides(slide: DraftSlide) -> Iterator[StyleOverrides]:
    if slide.styleOverrides:
        yield from slide.styleOverrides.values()
    if slide.layout == "compose":
        blocks = slide.blocks
    elif slide.layout == "contrast-split":
        blocks = slide.rightBlocks or []
    else:
        blocks = []
    for block in blocks:
        if block.styleOverrides:
            yield block.styleOverrides


def _blend_candidates(color: str) -> Iterator[str]:
    value = color.removeprefix("#")
    if len(value) == 3:
        value = "".join(character * 2 for character in value)
    components = tuple(int(value[index : index + 2], 16) for index in range(0, 6, 2))
    for step in range(1, 256):
        for end in (0, 255):
            yield "#" + "".join(
                f"{round(source + (end - source) * step / 255):02x}" for source in components
            )


def repair_contrast(deck: DraftDeckDocument, validator: Path) -> int:
    functions = runpy.run_path(str(validator), run_name="dsh_studio_metrics")
    wcag = cast(Metric, functions["wcag_contrast"])
    apca = cast(Metric, functions["apca_lc"])
    paper = deck.theme.paper
    ink = (
        deck.theme.customTokens.accentInk
        if deck.theme.style == "custom" and deck.theme.customTokens
        else "#0b1220"
        if deck.theme.style == "pitch-dark"
        else "#ffffff"
    )

    def safe(color: str, backgrounds: tuple[str, ...]) -> str:
        def passes(candidate: str) -> bool:
            return all(
                wcag(candidate, bg) >= 4.5 and apca(candidate, bg) >= 60 for bg in backgrounds
            )

        if passes(color):
            return color
        return next(
            (candidate for candidate in _blend_candidates(color) if passes(candidate)), color
        )

    fixed = 0
    accent = safe(deck.theme.accent, (paper, ink))
    if accent != deck.theme.accent:
        deck.theme.accent = accent
        fixed += 1
    for slide in deck.slides:
        for overrides in _overrides(slide):
            if overrides.color is not None:
                color = safe(overrides.color, (paper,))
                if color != overrides.color:
                    overrides.color = color
                    fixed += 1
    return fixed
