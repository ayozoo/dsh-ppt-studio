from collections.abc import AsyncIterator
from copy import deepcopy
from email import policy
from email.parser import BytesParser
from hashlib import sha256
from pathlib import Path
from typing import Any

import httpx
import pytest
from conftest import AUTH, PREFIX, SECRET

from app import transport
from app.deck_models import DeckDocument
from app.main import create_app
from app.studio_adapter import Artifact
from app.transport import ArtifactResponse
from app.wire import ValidationSummary

pytestmark = pytest.mark.anyio


def assert_error(response: httpx.Response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    assert response.headers["content-type"] == "application/json"
    result = response.json()["error"]
    assert result["code"] == code
    assert result["requestId"] == response.headers["x-request-id"]
    return result


def unpack(response: httpx.Response) -> tuple[dict[str, Any], bytes]:
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith('multipart/mixed; boundary="')
    assert not any("validation" in key.lower() for key in response.headers)
    raw = (
        f"Content-Type: {response.headers['content-type']}\r\nMIME-Version: 1.0\r\n\r\n".encode()
        + response.content
    )
    message = BytesParser(policy=policy.default).parsebytes(raw)
    assert message.is_multipart()
    metadata, artifact = list(message.iter_parts())
    assert metadata.get_content_type() == "application/json"
    assert metadata.get_content_charset() == "utf-8"
    assert metadata.get_content_disposition() == "inline"
    assert metadata.get_param("name", header="content-disposition") == "metadata"
    assert artifact.get_content_disposition() == "attachment"
    assert artifact.get_param("name", header="content-disposition") == "artifact"
    assert 'filename="' in response.headers.get("content-disposition", "") or b'filename="' in raw
    assert b"filename*=UTF-8''" in raw
    parsed = metadata.get_content()
    import json

    report = json.loads(parsed)
    data = artifact.get_payload(decode=True)
    assert isinstance(data, bytes)
    assert report["sizeBytes"] == len(data)
    assert report["sha256"] == sha256(data).hexdigest()
    assert artifact.get_content_type() == report["contentType"].split(";", 1)[0]
    return report, data


async def test_auth_no_alias_header_and_no_forwarded_override(base: Path) -> None:
    app = create_app(base, SECRET)
    for peer, headers in [
        ("127.0.0.1", {}),
        ("127.0.0.1", {"X-Internal-Secret": SECRET}),
        ("127.0.0.1", {"X-DSH-Internal-Secret": "nonmatching"}),
        ("203.0.113.1", {**AUTH, "X-Forwarded-For": "127.0.0.1"}),
    ]:
        transport_config = httpx.ASGITransport(app=app, client=(peer, 53000))
        async with httpx.AsyncClient(transport=transport_config, base_url="http://engine") as http:
            denied = await http.get(f"{PREFIX}/health", headers=headers)
            assert_error(denied, 401, "UNAUTHORIZED")


async def test_health_and_request_correlation(client: httpx.AsyncClient) -> None:
    sender = await client.get(f"{PREFIX}/health", headers={"X-Request-Id": "m2-correlation"})
    assert sender.status_code == 200
    assert sender.json()["pdfEngine"] == "client-print"
    assert sender.headers["x-request-id"] == "m2-correlation"
    hidden = await client.get("/openapi.json")
    assert_error(hidden, 404, "INVALID_PAYLOAD")


async def test_transport_rejects_oversized_chunked_body(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(transport, "JSON_BODY_LIMIT", 32)

    async def body() -> AsyncIterator[bytes]:
        yield b" " * 20
        yield b" " * 20

    response = await client.post(f"{PREFIX}/analyze-html", content=body())
    assert_error(response, 413, "FILE_TOO_LARGE")


@pytest.mark.parametrize(
    "form",
    [
        {"path": "/unneeded/source/file"},
        {"source": True},
        {"source": "sample", "format": "xml"},
    ],
)
async def test_payloads_reject_path_unknown_and_wrong_types(
    client: httpx.AsyncClient,
    form: dict[str, object],
) -> None:
    assert_error(await client.post(f"{PREFIX}/analyze-html", json=form), 400, "INVALID_PAYLOAD")


@pytest.mark.parametrize(
    "field,value",
    [
        ("schemaVersion", "ppt-deck.2"),
        ("theme", {"style": "swiss", "family": "minimal", "accent": "#123", "paper": "#fff"}),
        ("slides", [{"id": "invalid/id", "layout": "cover", "title": "Deck"}]),
        (
            "slides",
            [
                {
                    "id": "s1",
                    "layout": "cover",
                    "title": "Deck",
                    "styleOverrides": {"title": {"fontSize": 97}},
                }
            ],
        ),
        (
            "slides",
            [
                {
                    "id": "s1",
                    "layout": "compose",
                    "title": "Deck",
                    "blocks": [
                        {
                            "id": "b1",
                            "type": "image",
                            "title": "Image",
                            "alt": "demo",
                            "src": "not-raster",
                        },
                    ],
                }
            ],
        ),
    ],
)
async def test_acknowledgment_never_waives_hard_schema(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
    field: str,
    value: object,
) -> None:
    request = {"deck": {**canonical, field: value}, "acknowledgeWarnings": True}
    assert_error(await client.post(f"{PREFIX}/build", json=request), 400, "INVALID_PAYLOAD")


async def test_upload_validation_and_unbound_master(client: httpx.AsyncClient) -> None:
    assert_error(
        await client.post(f"{PREFIX}/pptx/analyze", files={"master": ("deck.txt", b"notes")}),
        415,
        "UNSUPPORTED_FILE_TYPE",
    )
    assert_error(
        await client.post(f"{PREFIX}/pptx/analyze", files={"master": ("deck.pptx", b"notes")}),
        400,
        "INVALID_ARCHIVE_ZIPBOMB",
    )
    assert_error(
        await client.post(f"{PREFIX}/pptx/fill", data={"options": "{}"}),
        422,
        "PPTX_MASTER_UNBOUND",
    )


@pytest.mark.integration
async def test_gallery_and_real_html_analysis(client: httpx.AsyncClient, base: Path) -> None:
    gallery = await client.get(f"{PREFIX}/gallery")
    assert gallery.status_code == 200
    assert len(gallery.json()["styles"]) == 6
    assert len(gallery.json()["starterTemplates"]) == 3
    for item in gallery.json()["starterTemplates"]:
        deck = await client.get(f"{PREFIX}/gallery/{item['id']}")
        assert deck.status_code == 200
        parsed = DeckDocument.model_validate(deck.json())
        assert parsed.theme.paper and len(parsed.slides) == 4
    assert_error(await client.get(f"{PREFIX}/gallery/no-template"), 404, "DECK_NOT_FOUND")

    source = (base / "tests/scenarios/s08_styles_and_exported/deck-magazine.html").read_text()
    analysis = await client.post(f"{PREFIX}/analyze-html", json={"source": source})
    assert analysis.status_code == 200, analysis.text
    assert analysis.json()["sourceFile"] == "source.html"
    assert analysis.json()["theme"]["recommended_style"] == "magazine"
    assert analysis.json()["slide_count"] >= 1


@pytest.mark.integration
@pytest.mark.parametrize("mode", ["h2", "hr"])
@pytest.mark.parametrize("sink", [True, False])
async def test_markdown_modes_fences_and_full_text(
    client: httpx.AsyncClient,
    mode: str,
    sink: bool,
) -> None:
    long = "This sentence stays on the slide when requested. " * 6 + "DISTINCT-END"
    fenced = "\x60\x60\x60md\n---\n## Not a page\n\x60\x60\x60"
    separator = "\n---\n" if mode == "hr" else "\n\n"
    markdown = f"# Report\n\n## First\n{long}\n{fenced}{separator}## Second\n- A fact"
    result = await client.post(
        f"{PREFIX}/parse-markdown",
        json={
            "markdown": markdown,
            "splitBy": mode,
            "sinkLongTextToNotes": sink,
        },
    )
    assert result.status_code == 200, result.text
    deck = DeckDocument.model_validate(result.json()["deck"])
    assert len(deck.slides) == 3
    assert [item.title for item in deck.slides] == ["Report", "First", "Second"]
    first = deck.slides[1]
    if sink:
        assert any("DISTINCT-END" in note for note in first.speakerNotes.talk)
        assert first.layout != "compose"
    else:
        assert first.layout == "compose"
        assert first.blocks[0].type == "text"
        assert first.blocks[0].text == f"{long}\n{fenced}"
        assert all("DISTINCT-END" not in note for note in first.speakerNotes.talk)
        gate = await client.post(
            f"{PREFIX}/validate",
            json={
                "deck": result.json()["deck"],
                "acknowledgeWarnings": True,
            },
        )
        assert gate.status_code == 200
        assert any(
            issue["ruleId"] == "charBudget" and issue["severity"] == "error"
            for issue in gate.json()["issues"]
        )


@pytest.mark.integration
async def test_patch_targets_exact_id_and_checks_output(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    second = deepcopy(canonical["slides"][0])
    second.update({"id": "1", "title": "Second slide"})
    canonical["slides"].append(second)
    result = await client.post(
        f"{PREFIX}/patch-and-validate",
        json={
            "deck": canonical,
            "slideId": "1",
            "patch": {"setTitle": "--new exact title"},
        },
    )
    assert result.status_code == 200, result.text
    after = result.json()
    assert after["afterSlide"]["id"] == "1"
    assert after["afterSlide"]["title"] == "--new exact title"
    assert "WCAG" in after["wcagReport"]
    assert canonical["slides"][0]["title"] == "Delivery review"
    assert canonical["slides"][1]["title"] == "Second slide"


@pytest.mark.integration
async def test_html_build_pass_and_soft_gate_use_identical_mixed_wire(
    client: httpx.AsyncClient,
    canonical: dict[str, Any],
) -> None:
    okay, final_html = unpack(await client.post(f"{PREFIX}/build", json={"deck": canonical}))
    assert not okay["acknowledgedWarnings"]
    assert okay["validationSummary"]["errorCount"] == 0
    assert b'data-exported="final"' in final_html and b"@media print" in final_html
    assert b'<header class="edit-bar" id="editBar">' not in final_html

    canonical["slides"][0]["speakerNotes"]["transition"] = "  "
    blocked = await client.post(f"{PREFIX}/build", json={"deck": canonical})
    issue = assert_error(blocked, 422, "VALIDATION_GATE_BLOCKED")["details"]["validationSummary"][
        "issues"
    ]
    assert any(
        row["ruleId"] == "speakerNotes"
        and row["targetKey"] == "speakerNotes.transition"
        and row["slideId"] == "cover"
        and row["slideIndex"] == 0
        and row["source"] == "engine"
        for row in issue
    )
    soft, soft_html = unpack(
        await client.post(
            f"{PREFIX}/build",
            json={
                "deck": canonical,
                "acknowledgeWarnings": True,
                "format": "html-editable",
            },
        )
    )
    assert soft["acknowledgedWarnings"]
    assert any(line.startswith("[ENGINE-RULE]") for line in soft["validationSummary"]["rawLogs"])
    assert b'<header class="edit-bar" id="editBar">' in soft_html


@pytest.mark.integration
async def test_html_embeds_text_as_data(
    client: httpx.AsyncClient, canonical: dict[str, Any]
) -> None:
    canonical["slides"][0]["speakerNotes"]["talk"] = ["Use literal </script> notation."]
    _, data = unpack(await client.post(f"{PREFIX}/build", json={"deck": canonical}))
    assert b"Use literal \\u003c/script> notation." in data
    assert b"Use literal </script> notation." not in data


async def test_large_report_keeps_binary_intact_in_parts() -> None:
    data = bytes(range(256)) * 500
    details = "local validator log " * 12000
    summary = ValidationSummary(
        status="PASS", errorCount=0, warningCount=0, issues=[], rawLogs=[details]
    )
    artifact = Artifact(
        "报告.pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        data,
        summary,
        True,
    )
    response = ArtifactResponse(artifact)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=response),
        base_url="http://engine",
    ) as isolated:
        meta, received = unpack(await isolated.get("/"))
    assert meta["filename"] == "报告.pptx"
    assert meta["validationSummary"]["rawLogs"] == [details]
    assert received == data
