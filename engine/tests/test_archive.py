import io
import stat
import zipfile
from pathlib import Path

import pytest

from app import archive
from app.faults import EngineFault

CONTENT = """<?xml version="1.0"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Override PartName="/ppt/presentation.xml"
    ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
</Types>"""
PARTS = {
    "[Content_Types].xml": CONTENT,
    "_rels/.rels": "<Relationships/>",
    "ppt/presentation.xml": "<presentation/>",
    "ppt/_rels/presentation.xml.rels": "<Relationships/>",
    "ppt/slideLayouts/slideLayout1.xml": "<layout/>",
}


def packed(parts: dict[str, str], compression: int = zipfile.ZIP_STORED) -> bytes:
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", compression=compression) as writer:
        for name, value in parts.items():
            writer.writestr(name, value)
    return data.getvalue()


@pytest.mark.parametrize("filename", ["company.pptx", "企业母版.POTX"])
def test_pptx_suffix(filename: str) -> None:
    assert archive.upload_suffix(filename) == Path(filename).suffix.lower()


@pytest.mark.parametrize("filename", ["", "note.pdf", "elsewhere/master.pptx", r"C:\master.pptx"])
def test_invalid_filename(filename: str) -> None:
    with pytest.raises(EngineFault) as caught:
        archive.upload_suffix(filename)
    assert (caught.value.status, caught.value.code) == (415, "UNSUPPORTED_FILE_TYPE")


@pytest.mark.parametrize(
    "name", ["../mock.xml", "/mock.xml", "ppt/../mock.xml", r"ppt\a.xml", "a//b.xml"]
)
def test_rejects_unsafe_member_metadata_without_extracting(name: str) -> None:
    with pytest.raises(EngineFault, match="unsafe part name"):
        archive._member_name(zipfile.ZipInfo(name))


def test_rejects_link_metadata_without_opening_a_link() -> None:
    info = zipfile.ZipInfo("plain.xml")
    info.external_attr = stat.S_IFLNK << 16
    with pytest.raises(EngineFault, match="link"):
        archive._member_name(info)


def test_archive_structural_bounds() -> None:
    archive.validate_pptx(packed(PARTS))
    malformed = {"[Content_Types].xml": CONTENT}
    with pytest.raises(EngineFault, match="missing required"):
        archive.validate_pptx(packed(malformed))
    with pytest.raises(EngineFault, match="Invalid PPTX"):
        archive.validate_pptx(b"not a zip file")
    with pytest.raises(EngineFault, match="duplicate"):
        archive.validate_pptx(packed({**PARTS, "PPT/PRESENTATION.XML": "<hello/>"}))


def test_exact_archive_entry_limit() -> None:
    at_limit = {
        **PARTS,
        **{f"customXml/data{i}.xml": "<test/>" for i in range(archive.ZIP_ENTRIES - len(PARTS))},
    }
    archive.validate_pptx(packed(at_limit))
    with pytest.raises(EngineFault, match="500 entries"):
        archive.validate_pptx(packed({**at_limit, "overflow.xml": "<test/>"}))


def test_byte_and_compression_limits_with_small_fixtures(monkeypatch: pytest.MonkeyPatch) -> None:
    data = packed(PARTS)
    monkeypatch.setattr(archive, "PPTX_BYTES", len(data))
    archive.validate_pptx(data)
    monkeypatch.setattr(archive, "PPTX_BYTES", len(data) - 1)
    with pytest.raises(EngineFault) as too_large:
        archive.validate_pptx(data)
    assert too_large.value.status == 413
    monkeypatch.setattr(archive, "PPTX_BYTES", 10000)
    size = sum(len(value.encode()) for value in PARTS.values())
    monkeypatch.setattr(archive, "ZIP_TOTAL_BYTES", size)
    archive.validate_pptx(data)
    monkeypatch.setattr(archive, "ZIP_TOTAL_BYTES", size - 1)
    with pytest.raises(EngineFault, match="expanded size"):
        archive.validate_pptx(data)
    monkeypatch.setattr(archive, "ZIP_TOTAL_BYTES", 10000)
    monkeypatch.setattr(archive, "ZIP_RATIO", 1)
    with pytest.raises(EngineFault, match="compression-ratio"):
        archive.validate_pptx(packed(PARTS, zipfile.ZIP_DEFLATED))


def test_parser_blocks_doctype_at_declaration() -> None:
    # A benign declaration is sufficient to assert fail-closed parsing.
    invalid_xml = "<!DOCTYPE presentation><presentation/>"
    with pytest.raises(EngineFault, match="DTD"):
        archive.validate_pptx(packed({**PARTS, "ppt/presentation.xml": invalid_xml}))


def test_relationship_boundary_applies_to_package_relative_parts_only() -> None:
    archive._relationship_target(
        "ppt/slides/_rels/slide1.xml.rels", "../slideLayouts/slideLayout1.xml"
    )
    archive._relationship_target(
        "ppt/slides/_rels/slide1.xml.rels", "/ppt/slideLayouts/slideLayout1.xml"
    )
    with pytest.raises(EngineFault, match="leaves the package"):
        archive._relationship_target("ppt/slides/_rels/slide1.xml.rels", "../../../outside.xml")


@pytest.mark.integration
def test_accepts_unmodified_known_powerpoint_masters(base: Path) -> None:
    for rel in [
        "demo/test-template/enterprise-master.pptx",
        "tests/scenarios/s02_reference_pptx/ref-low-contrast.pptx",
    ]:
        archive.validate_pptx((base / rel).read_bytes())
