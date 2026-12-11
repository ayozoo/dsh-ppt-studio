import io
import json
import subprocess
import zipfile
from copy import deepcopy
from pathlib import Path
from typing import Any

import httpx
import pytest
from conftest import PREFIX, ROOT, SECRET
from pydantic import ValidationError
from test_internal import assert_error, unpack

from app.deck_models import DeckDocument, DraftDeckDocument
from app.main import create_app
from app.sandbox import SCRIPTS

pytestmark = pytest.mark.integration


def test_m1_normalized_originals_validate_in_the_python_canonical_schema(base: Path) -> None:
    files = [
        "templates/saas-growth-review.json",
        "templates/product-keynote-dark.json",
        "templates/climate-research-report.json",
        "examples/slides.json",
    ]
    program = """
      import {readFileSync} from 'node:fs';
      import {normalizeDeckInput} from '@dsh-ppt-studio/contracts';
      for (const file of process.argv.slice(1)) {
        console.log(JSON.stringify(normalizeDeckInput(JSON.parse(readFileSync(file,'utf8')))));
      }
    """
    output = subprocess.run(
        ["node", "--input-type=module", "-e", program, *(str(base / rel) for rel in files)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=10,
        check=True,
    )
    generated = [json.loads(line) for line in output.stdout.splitlines()]
    assert len(generated) == len(files)
    for baseline in generated:
        normative = DeckDocument.model_validate(baseline)
        assert normative.model_dump(exclude_none=True) == baseline
        assert DraftDeckDocument.model_validate(baseline).model_dump(exclude_none=True) == baseline


def test_openapi_references_real_routes_and_payloads(base: Path) -> None:
    app = create_app(base, SECRET)
    doc = app.openapi()
    assert doc == json.loads((ROOT / "engine/openapi-internal.json").read_text())
    assert set(doc["paths"]) == {
        f"{PREFIX}{path}"
        for path in (
            "/health",
            "/gallery",
            "/gallery/{templateId}",
            "/validate",
            "/patch-and-validate",
            "/parse-markdown",
            "/analyze-html",
            "/build",
            "/pptx/analyze",
            "/pptx/fill",
            "/autofix",
        )
    }
    assert doc["components"]["securitySchemes"]["EngineSecret"]["name"] == "X-DSH-Internal-Secret"
    for name, path in doc["paths"].items():
        assert all(route["security"] == [{"EngineSecret": []}] for route in path.values()), name
    for path in ("/build", "/pptx/fill"):
        response = doc["paths"][f"{PREFIX}{path}"]["post"]["responses"]
        assert set(response["200"]["content"]) == {"multipart/mixed"}
        assert response["200"]["content"]["multipart/mixed"]["schema"]["required"] == [
            "metadata",
            "artifact",
        ]
        assert all(
            set(value["content"]) == {"application/json"}
            for code, value in response.items()
            if code != "200"
        )
    deck_schema = doc["components"]["schemas"]["DraftDeckDocument"]
    assert "sourceMaster" not in deck_schema["required"]
    assert deck_schema["properties"]["sourceMaster"] == {
        "title": "Sourcemaster",
        "type": "string",
    }
    schemas = doc["components"]["schemas"]
    props = schemas["ValidateRequest"]["properties"]
    assert props["mode"]["default"] == "editor"
    assert props["mode"]["enum"] == ["editor", "exported"]
    assert props["enforceGate"]["default"] is False
    assert props["acknowledgeWarnings"]["default"] is False
    assert "enforceGate" not in schemas["BuildRequest"]["properties"]
    assert "mode" not in schemas["BuildRequest"]["properties"]
    assert schemas["PatchRequest"]["properties"]["deck"]["$ref"].endswith("/DraftDeckDocument")
    after_slide = schemas["PatchResult"]["properties"]["afterSlide"]
    assert after_slide["discriminator"]["propertyName"] == "layout"
    assert after_slide["discriminator"]["mapping"]["scorecard"].endswith("/DraftScorecard")
    assert doc["x-startup"]["announcement"]["properties"]["protocol"]["const"] == "dsh-ppt-engine.1"
    assert doc["x-startup"]["healthCheck"]["path"] == f"{PREFIX}/health"
    assert len(SCRIPTS) == 8


def excess_table() -> dict[str, object]:
    return {
        "id": "table",
        "layout": "scorecard",
        "title": "Compare",
        "options": [{"name": f"Column {i}"} for i in range(6)],
        "rows": [
            {"metric": f"Metric {i}", "values": ["A", "B", "C", "D", "E", "F"]} for i in range(6)
        ],
        "speakerNotes": {
            "purpose": " Keep original purpose. ",
            "talk": [" Keep this exact speaking note. ", " "],
            "transition": " Keep transition. ",
        },
    }


@pytest.mark.anyio
async def test_draft_notes_and_table_are_soft_only_below_their_hard_limits(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    canonical["slides"].append(excess_table())
    with pytest.raises(ValidationError):
        DeckDocument.model_validate(canonical)
    DraftDeckDocument.model_validate(canonical)

    validation = await client.post(f"{PREFIX}/validate", json={"deck": canonical})
    assert validation.status_code == 200, validation.text
    summary = validation.json()
    assert summary["status"] == "FAIL"
    assert summary["errorCount"] > 0
    assert {issue["ruleId"] for issue in summary["issues"]} >= {"tableBudget", "speakerNotes"}
    meta, _ = unpack(
        await client.post(
            f"{PREFIX}/build",
            json={
                "deck": canonical,
                "acknowledgeWarnings": True,
            },
        )
    )
    assert meta["validationSummary"]["errorCount"] >= 2

    canonical["slides"][1]["options"] = [{"name": str(index)} for index in range(13)]
    assert_error(
        await client.post(
            f"{PREFIX}/build",
            json={
                "deck": canonical,
                "acknowledgeWarnings": True,
            },
        ),
        400,
        "INVALID_PAYLOAD",
    )


@pytest.mark.anyio
async def test_notes_only_repairs_blanks_and_preserves_table_diagnostics(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    canonical["slides"].append(excess_table())
    del canonical["slides"][0]["speakerNotes"]
    repaired = await client.post(f"{PREFIX}/autofix", json={"deck": canonical, "scopes": ["notes"]})
    assert repaired.status_code == 200, repaired.text
    result = repaired.json()
    assert result["fixedCount"] == 4
    assert result["deck"]["slides"][0]["speakerNotes"]["transition"] == "接下来介绍「Compare」。"
    notes = result["deck"]["slides"][1]["speakerNotes"]
    assert notes["purpose"] == " Keep original purpose. "
    assert notes["talk"][0] == " Keep this exact speaking note. "
    assert notes["talk"][1].strip()
    assert notes["transition"] == " Keep transition. "
    rules = {issue["ruleId"] for issue in result["validationSummary"]["issues"]}
    assert "tableBudget" in rules and "speakerNotes" not in rules

    only_missing = deepcopy(canonical)
    only_missing["slides"].pop()
    response = await client.post(
        f"{PREFIX}/autofix", json={"deck": only_missing, "scopes": ["notes"]}
    )
    assert response.status_code == 200, response.text
    DeckDocument.model_validate(response.json()["deck"])


@pytest.mark.anyio
async def test_contrast_only_repairs_accessibility_without_touching_notes(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    canonical["theme"]["accent"] = "#fff"
    canonical["slides"][0]["speakerNotes"] = {
        "purpose": "",
        "talk": [" Preserve original text. "],
        "transition": "",
    }
    canonical["slides"][0]["styleOverrides"] = {"title": {"color": "#ffffff"}}
    result = await client.post(
        f"{PREFIX}/autofix", json={"deck": canonical, "scopes": ["contrast"]}
    )
    assert result.status_code == 200, result.text
    result_body = result.json()
    assert result_body["fixedCount"] == 2
    assert (
        result_body["deck"]["slides"][0]["speakerNotes"] == canonical["slides"][0]["speakerNotes"]
    )
    assert result_body["deck"]["theme"]["accent"] != "#fff"
    rules = {issue["ruleId"] for issue in result_body["validationSummary"]["issues"]}
    assert "speakerNotes" in rules and "contrast" not in rules


@pytest.mark.anyio
async def test_real_master_analyze_mapping_fill_and_soft_acknowledgement(
    client: httpx.AsyncClient,
    base: Path,
    canonical: dict[str, Any],
) -> None:
    filepath = base / "demo/test-template/enterprise-master.pptx"
    before = filepath.read_bytes()
    master = {"master": (filepath.name, before)}
    analyzed = await client.post(f"{PREFIX}/pptx/analyze", files=master)
    assert analyzed.status_code == 200, analyzed.text
    summary = analyzed.json()
    assert summary["blueprint"]["source_pptx"] == filepath.name
    assert summary["layouts"]["layout_count"] >= 1
    assert summary["slotMapping"]["available_layouts"][0]["placeholders"]

    options = {"deck": canonical, "slotMapping": summary["slotMapping"]}
    ok = await client.post(
        f"{PREFIX}/pptx/fill", files=master, data={"options": json.dumps(options)}
    )
    meta, artifact = unpack(ok)
    assert meta["ooxmlReport"] == {"engine": "ooxml", "slideCount": 1, "notesSlideCount": 1}
    assert not meta["acknowledgedWarnings"]
    with zipfile.ZipFile(io.BytesIO(artifact)) as output:
        assert output.testzip() is None
        assert b"Delivery review" in output.read("ppt/slides/slide1.xml")
        with zipfile.ZipFile(io.BytesIO(before)) as original:
            assert output.read("ppt/slideMasters/slideMaster1.xml") == original.read(
                "ppt/slideMasters/slideMaster1.xml"
            )
        assert b"Introduce results" in output.read("ppt/notesSlides/notesSlide1.xml")

    options["deck"]["slides"][0]["speakerNotes"]["transition"] = ""
    blocked = await client.post(
        f"{PREFIX}/pptx/fill", files=master, data={"options": json.dumps(options)}
    )
    assert_error(blocked, 422, "VALIDATION_GATE_BLOCKED")
    options["acknowledgeWarnings"] = True
    confirmed = await client.post(
        f"{PREFIX}/pptx/fill", files=master, data={"options": json.dumps(options)}
    )
    soft, filled = unpack(confirmed)
    assert soft["acknowledgedWarnings"] and soft["validationSummary"]["errorCount"] == 1
    assert filled.startswith(b"PK")
    assert filepath.read_bytes() == before
    assert_error(
        await client.post(
            f"{PREFIX}/pptx/fill",
            files={"master": ("invalid.pptx", b"text bytes")},
            data={"options": json.dumps(options)},
        ),
        400,
        "INVALID_ARCHIVE_ZIPBOMB",
    )


@pytest.mark.anyio
async def test_potx_master_yields_a_pptx_presentation(
    client: httpx.AsyncClient,
    base: Path,
    canonical: dict[str, Any],
) -> None:
    from app.studio_adapter import POTX_MAIN, PPTX_MAIN

    master = base / "demo/test-template/enterprise-master.pptx"
    potx = io.BytesIO()
    with zipfile.ZipFile(master) as source, zipfile.ZipFile(potx, "w") as target:
        for item in source.infolist():
            content = source.read(item)
            if item.filename == "[Content_Types].xml":
                content = content.replace(PPTX_MAIN.encode(), POTX_MAIN.encode(), 1)
            target.writestr(item, content)
    response = await client.post(
        f"{PREFIX}/pptx/fill",
        files={"master": ("known-master.potx", potx.getvalue())},
        data={"options": json.dumps({"deck": canonical})},
    )
    _, data = unpack(response)
    with zipfile.ZipFile(io.BytesIO(data)) as output:
        ct = output.read("[Content_Types].xml")
        assert PPTX_MAIN.encode() in ct
        assert POTX_MAIN.encode() not in ct


@pytest.mark.anyio
async def test_renderer_failure_is_hard_with_acknowledgement(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    # M1 permits an optional empty rightBlocks list; the base renderer rejects
    # its presence rather than replacing the left/right layout silently.
    slide = canonical["slides"][0]
    slide.update(
        {
            "layout": "contrast-split",
            "leftPanel": {
                "title": "Comparison",
                "colALabel": "A",
                "colBLabel": "B",
                "colA": [],
                "colB": [],
            },
            "rightBlocks": [],
        }
    )
    DraftDeckDocument.model_validate(canonical)
    error = await client.post(
        f"{PREFIX}/build",
        json={"deck": canonical, "acknowledgeWarnings": True},
    )
    assert_error(error, 422, "STUDIO_SCRIPT_FAILED")


@pytest.mark.anyio
async def test_patch_accepts_large_raster_without_putting_source_on_argv(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    import base64
    import struct
    import zlib

    def png_chunk(kind: bytes, content: bytes) -> bytes:
        return (
            struct.pack(">I", len(content))
            + kind
            + content
            + struct.pack(">I", zlib.crc32(kind + content))
        )

    png = (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
        + png_chunk(b"tEXt", b"Description\0" + b"p" * (200 * 1024))
        + png_chunk(b"IDAT", zlib.compress(b"\0\0\0\0"))
        + png_chunk(b"IEND", b"")
    )
    raster = "data:image/png;base64," + base64.b64encode(png).decode()
    canonical["slides"][0].update(
        {
            "layout": "compose",
            "blocks": [{"id": "original", "type": "text", "title": "A", "text": "B"}],
        }
    )
    response = await client.post(
        f"{PREFIX}/patch-and-validate",
        json={
            "deck": canonical,
            "slideId": "cover",
            "patch": {
                "addBlock": {
                    "id": "new-image",
                    "type": "image",
                    "title": "Reference",
                    "alt": "1 pixel",
                    "src": raster,
                },
            },
        },
    )
    assert response.status_code == 200, response.text[:500]
    assert response.json()["afterSlide"]["blocks"][1]["src"] == raster


@pytest.mark.anyio
async def test_custom_dark_theme_validates_its_actual_paper_and_ink(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    canonical["theme"] = {
        "style": "custom",
        "family": "custom",
        "paper": "#0b1220",
        "accent": "#38bdf8",
        "customTokens": {
            "name": "Dark custom",
            "paper": "#0b1220",
            "grey1": "#131c2e",
            "line": "#27344c",
            "lineSubtle": "#1e293b",
            "textPrimary": "#f8fafc",
            "textSecondary": "#cbd5e1",
            "textHelper": "#94a3b8",
            "accent": "#38bdf8",
            "accentInk": "#0b1220",
            "fontDisplay": "sans",
            "radiusCard": 16,
            "isDark": True,
        },
    }
    metadata, html = unpack(await client.post(f"{PREFIX}/build", json={"deck": canonical}))
    assert metadata["validationSummary"]["errorCount"] == 0
    assert b"--accent-ink: #0b1220;" in html
    assert any("ink(#0b1220)" in line for line in metadata["validationSummary"]["rawLogs"])


@pytest.mark.anyio
async def test_validate_gate_is_explicit_and_returns_the_same_summary(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    canonical["slides"][0]["speakerNotes"]["transition"] = ""
    payload = {"deck": canonical}
    diagnostics = await client.post(f"{PREFIX}/validate", json=payload)
    assert diagnostics.status_code == 200, diagnostics.text
    summary = diagnostics.json()
    assert summary["status"] == "FAIL"
    assert summary["errorCount"] == 1

    enforced = await client.post(f"{PREFIX}/validate", json={**payload, "enforceGate": True})
    error = assert_error(enforced, 422, "VALIDATION_GATE_BLOCKED")
    assert error["details"]["validationSummary"] == summary

    acknowledged = await client.post(
        f"{PREFIX}/validate",
        json={**payload, "enforceGate": True, "acknowledgeWarnings": True},
    )
    assert acknowledged.status_code == 200, acknowledged.text
    assert acknowledged.json() == summary


@pytest.mark.anyio
async def test_validate_exported_renders_and_runs_base_validator_in_exported_mode(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    for mode in ("editor", "exported"):
        response = await client.post(
            f"{PREFIX}/validate",
            json={"deck": canonical, "mode": mode, "enforceGate": True},
        )
        assert response.status_code == 200, response.text
        summary = response.json()
        assert summary["errorCount"] == 0
        assert any(
            line.startswith("Validated:") and f"mode={mode}" in line for line in summary["rawLogs"]
        )


@pytest.mark.anyio
async def test_patch_preserves_other_fields_when_target_has_no_notes(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    first = canonical["slides"][0]
    first["subtitle"] = "  Keep this subtitle verbatim.  "
    del first["speakerNotes"]
    other = deepcopy(first)
    other["id"] = "other"
    canonical["slides"].append(other)
    original = DraftDeckDocument.model_validate(canonical)
    result = await client.post(
        f"{PREFIX}/patch-and-validate",
        json={"deck": canonical, "slideId": first["id"], "patch": {"setTitle": "New title"}},
    )
    assert result.status_code == 200, result.text
    patch = result.json()
    assert patch["afterSlide"] == {
        **original.slides[0].model_dump(exclude_none=True),
        "title": "New title",
    }
    assert patch["validationSummary"]["status"] == "FAIL"
    assert {
        issue["slideId"]
        for issue in patch["validationSummary"]["issues"]
        if issue["ruleId"] == "speakerNotes"
    } == {"cover", "other"}


@pytest.mark.anyio
async def test_patch_preserves_all_six_scorecard_rows(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    table = excess_table()
    table["options"] = [{"name": "Left"}, {"name": "Right"}]
    table["rows"] = [{"metric": f"Metric {i}", "values": ["A", "B"]} for i in range(6)]
    table["speakerNotes"] = deepcopy(canonical["slides"][0]["speakerNotes"])
    canonical["slides"].append(table)
    original = DraftDeckDocument.model_validate(canonical)
    result = await client.post(
        f"{PREFIX}/patch-and-validate",
        json={"deck": canonical, "slideId": "table", "patch": {"setTitle": "New table title"}},
    )
    assert result.status_code == 200, result.text
    patch = result.json()
    assert patch["afterSlide"] == {
        **original.slides[1].model_dump(exclude_none=True),
        "title": "New table title",
    }
    assert patch["validationSummary"]["status"] == "FAIL"
    assert any(
        issue["ruleId"] == "tableBudget" and issue["slideId"] == "table"
        for issue in patch["validationSummary"]["issues"]
    )


@pytest.mark.anyio
async def test_patch_revalidates_structural_constraints_after_edit(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    canonical["slides"][0].update(
        {
            "layout": "compose",
            "blocks": [{"id": "only-block", "type": "text", "title": "Title", "text": "Body"}],
        }
    )
    result = await client.post(
        f"{PREFIX}/patch-and-validate",
        json={"deck": canonical, "slideId": "cover", "patch": {"removeBlock": "only-block"}},
    )
    assert_error(result, 400, "INVALID_PAYLOAD")
