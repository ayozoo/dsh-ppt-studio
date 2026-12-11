from copy import deepcopy
from typing import Any

import pytest
from pydantic import ValidationError

from app.deck_models import DeckDocument, DraftDeckDocument
from app.faults import EngineFault
from app.limits import TEXT_BYTES
from app.source_adapters import text_bytes


def parse_draft(canonical: dict[str, Any], slide: dict[str, object]) -> DraftDeckDocument:
    return DraftDeckDocument.model_validate({**canonical, "slides": [slide]})


@pytest.mark.parametrize(
    "name,value",
    [
        ("options", [{"name": "Option"}] * 13),
        ("rows", [{"metric": "Price", "values": ["$2"]}] * 21),
    ],
)
def test_relaxed_scorecard_bounds_remain_hard(
    canonical: dict[str, Any],
    name: str,
    value: object,
) -> None:
    slide = {
        "id": "scorecard",
        "layout": "scorecard",
        "title": "Choices",
        "options": [{"name": "Option"}],
        "rows": [{"metric": "Price", "values": ["$2"]}],
    }
    with pytest.raises(ValidationError):
        parse_draft(canonical, {**slide, name: value})


def test_draft_still_rejects_duplicate_ids_and_invalid_returns(canonical: dict[str, Any]) -> None:
    block = {
        "id": "b1",
        "type": "swimlane",
        "title": "Work",
        "lanes": [
            {"role": "A", "task": "Prepare"},
            {"role": "B", "task": "Check"},
        ],
        "return": {"from": 1, "to": 0, "label": "Revise"},
    }
    slide = {"id": "s1", "layout": "compose", "title": "Demo", "blocks": [block]}
    assert parse_draft(canonical, slide).slides[0].speakerNotes.model_dump() == {
        "purpose": "",
        "talk": [],
        "transition": "",
    }
    with pytest.raises(ValidationError):
        parse_draft(canonical, {**slide, "blocks": [block, block]})
    with pytest.raises(ValidationError):
        parse_draft(
            canonical,
            {**slide, "blocks": [{**block, "return": {"from": 2, "to": 0, "label": "Revise"}}]},
        )
    with pytest.raises(ValidationError):
        DraftDeckDocument.model_validate({**canonical, "slides": [slide, slide]})
    with pytest.raises(ValidationError):
        DeckDocument.model_validate({**canonical, "slides": [slide]})


def test_explicit_null_and_coercion_are_rejected(canonical: dict[str, Any]) -> None:
    draft = deepcopy(canonical)
    draft["slides"][0]["speakerNotes"]["talk"] = [None]
    with pytest.raises(ValidationError):
        DraftDeckDocument.model_validate(draft)
    with pytest.raises(ValidationError):
        DeckDocument.model_validate({**canonical, "margin": "42"})


def test_text_upload_limit_is_utf8_byte_based() -> None:
    original = "b" * (TEXT_BYTES - 3) + "界"
    assert len(text_bytes(original)) == TEXT_BYTES
    with pytest.raises(EngineFault) as fault:
        text_bytes(original + "b")
    assert fault.value.status == 413
