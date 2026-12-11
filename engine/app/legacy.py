"""Normalize the actual built-in studio formats before normative output validation."""

from pydantic import ValidationError

from .deck_models import DeckDocument
from .sandbox import script_fault
from .wire import Gallery


def _rename(data: dict[str, object], alias: str, canonical: str) -> None:
    if alias in data:
        if canonical in data:
            raise script_fault(f"Ambiguous built-in studio fields: {alias} and {canonical}.")
        data[canonical] = data.pop(alias)


def normalize_builtin(source: object, gallery: Gallery) -> DeckDocument:
    if not isinstance(source, dict):
        raise script_fault("A studio source did not produce a deck object.")
    source.setdefault("schemaVersion", "ppt-deck.1")
    theme = source.get("theme")
    if isinstance(theme, dict):
        theme.setdefault("style", theme.get("family"))
        theme.setdefault("family", theme.get("style"))
        palette = next((item for item in gallery.styles if item.id == theme.get("style")), None)
        if palette is not None:
            theme.setdefault("paper", palette.paper)
            theme.setdefault("accent", palette.defaultAccent)
    slides = source.get("slides")
    if isinstance(slides, list):
        for slide in slides:
            if not isinstance(slide, dict):
                continue
            notes = slide.get("speakerNotes")
            if isinstance(notes, dict) and isinstance(notes.get("talk"), str):
                notes["talk"] = [notes["talk"]]
            if slide.get("layout") == "cards-grid" and isinstance(slide.get("cards"), list):
                for card in slide["cards"]:
                    if isinstance(card, dict):
                        _rename(card, "focus", "highlight")
            if slide.get("layout") == "funnel":
                _rename(slide, "stagesFunnel", "stages")
            for field in ("blocks", "rightBlocks"):
                blocks = slide.get(field)
                if not isinstance(blocks, list):
                    continue
                for block in blocks:
                    if not isinstance(block, dict) or block.get("type") != "chart":
                        continue
                    if "values" in block:
                        if "series" in block:
                            raise script_fault("Ambiguous built-in chart series.")
                        name = block.pop("seriesName", None)
                        block["series"] = [
                            {
                                "name": (name.strip() if isinstance(name, str) else "") or "数值",
                                "data": block.pop("values"),
                            }
                        ]
                    series = block.get("series")
                    if isinstance(series, list):
                        for entry in series:
                            if isinstance(entry, dict):
                                _rename(entry, "values", "data")
    try:
        return DeckDocument.model_validate(source)
    except ValidationError as exc:
        raise script_fault("The studio output failed the normative deck schema.") from exc
