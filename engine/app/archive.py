"""Bounded OOXML preflight before the upstream scripts read any archive."""

import io
import posixpath
import re
import stat
import zipfile
import zlib
from collections.abc import Callable
from pathlib import PurePosixPath
from urllib.parse import unquote, urlsplit
from xml.parsers import expat

from .faults import EngineFault, too_large
from .limits import PPTX_BYTES, ZIP_ENTRIES, ZIP_RATIO, ZIP_TOTAL_BYTES

REQUIRED_PARTS = {
    "[Content_Types].xml",
    "_rels/.rels",
    "ppt/presentation.xml",
    "ppt/_rels/presentation.xml.rels",
}
PRESENTATION_CONTENT_TYPES = {
    "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
    "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml",
}
CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
RELATIONSHIPS_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
CHUNK = 64 * 1024


def archive_fault(message: str) -> EngineFault:
    return EngineFault(400, "INVALID_ARCHIVE_ZIPBOMB", message)


def upload_suffix(filename: str) -> str:
    if not filename or filename in {".", ".."} or re.search(r"[/\\:\x00-\x1f]", filename):
        raise EngineFault(415, "UNSUPPORTED_FILE_TYPE", "Expected a PPTX or POTX filename.")
    suffix = PurePosixPath(filename).suffix.lower()
    if suffix not in {".pptx", ".potx"}:
        raise EngineFault(415, "UNSUPPORTED_FILE_TYPE", "Expected a PPTX or POTX filename.")
    return suffix


def _member_name(entry: zipfile.ZipInfo) -> str:
    name = entry.orig_filename
    if (
        name != entry.filename
        or re.search(r"[/\\:\x00-\x1f]", name[0:1])
        or re.search(r"[\\:\x00-\x1f]", name)
        or any(part in {"", ".", ".."} for part in name.removesuffix("/").split("/"))
    ):
        raise archive_fault("Archive contains an unsafe part name.")
    kind = stat.S_IFMT(entry.external_attr >> 16)
    if kind not in {0, stat.S_IFREG, stat.S_IFDIR}:
        raise archive_fault("Archive contains a link or unsupported filesystem entry.")
    if entry.flag_bits & 1 or entry.compress_type not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}:
        raise archive_fault("Archive contains an encrypted or unsupported part.")
    return name


def _relationship_target(part: str, target: str) -> None:
    try:
        parsed = urlsplit(target)
    except ValueError as exc:
        raise archive_fault("Invalid internal OOXML relationship target.") from exc
    path = unquote(parsed.path)
    if not path or parsed.scheme or parsed.netloc or re.search(r"[:\\\x00-\x1f]", path):
        raise archive_fault("Invalid internal OOXML relationship target.")
    source_dir = part.rsplit("/_rels/", 1)[0] if "/_rels/" in part else ""
    package_path = (
        path.removeprefix("/") if path.startswith("/") else posixpath.join(source_dir, path)
    )
    relative = posixpath.normpath(package_path)
    if relative == ".." or relative.startswith(("../", "/")):
        raise archive_fault("An OOXML relationship leaves the package.")


def validate_pptx(data: bytes, check_time: Callable[[], None] | None = None) -> None:
    if len(data) > PPTX_BYTES:
        raise too_large("PPTX or POTX exceeds 25 MiB.")
    try:
        if check_time is not None:
            check_time()
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > ZIP_ENTRIES:
                raise archive_fault("Archive exceeds 500 entries.")
            names: set[str] = set()
            folded_names: set[str] = set()
            total = 0
            for entry in entries:
                name = _member_name(entry)
                folded = name.removesuffix("/").casefold()
                if folded in folded_names:
                    raise archive_fault("Archive has duplicate part names.")
                folded_names.add(folded)
                if not entry.is_dir():
                    names.add(name)
                total += entry.file_size
                if total > ZIP_TOTAL_BYTES or entry.file_size > entry.compress_size * ZIP_RATIO:
                    raise archive_fault(
                        "Archive exceeds expanded size or compression-ratio limits."
                    )
            if not REQUIRED_PARTS.issubset(names) or not any(
                re.fullmatch(r"ppt/slideLayouts/slideLayout[0-9]+\.xml", name) for name in names
            ):
                raise archive_fault("Archive is missing required PowerPoint parts or layouts.")

            presentation_type: str | None = None
            for entry in entries:
                name = entry.filename
                if entry.is_dir():
                    continue
                parser = None
                if name.lower().endswith((".xml", ".rels", ".vml")):
                    parser = expat.ParserCreate(namespace_separator=" ")
                    parser.StartDoctypeDeclHandler = _reject_declaration
                    parser.EntityDeclHandler = _reject_declaration
                    parser.ExternalEntityRefHandler = _reject_external

                    def inspect(tag: str, attrs: dict[str, str], *, part: str = name) -> None:
                        nonlocal presentation_type
                        if part == "[Content_Types].xml" and tag == f"{CONTENT_TYPES_NS} Override":
                            if attrs.get("PartName") == "/ppt/presentation.xml":
                                presentation_type = attrs.get("ContentType")
                        elif tag == f"{RELATIONSHIPS_NS} Relationship":
                            if attrs.get("TargetMode") != "External":
                                _relationship_target(part, attrs.get("Target", ""))

                    parser.StartElementHandler = inspect
                with archive.open(entry) as stream:
                    actual = 0
                    for chunk in iter(lambda: stream.read(CHUNK), b""):
                        if check_time is not None:
                            check_time()
                        actual += len(chunk)
                        if actual > entry.file_size:
                            raise archive_fault("Archive part exceeds its declared size.")
                        if parser is not None:
                            parser.Parse(chunk, False)
                    if actual != entry.file_size:
                        raise archive_fault("Archive part size does not match its declaration.")
                    if parser is not None:
                        parser.Parse(b"", True)

            if presentation_type not in PRESENTATION_CONTENT_TYPES:
                raise archive_fault("Archive is not a standard PPTX or POTX package.")
    except (
        zipfile.BadZipFile,
        expat.ExpatError,
        RuntimeError,
        OSError,
        EOFError,
        zlib.error,
    ) as exc:
        raise archive_fault("Invalid PPTX archive or unsafe XML.") from exc


def _reject_declaration(*_args: object) -> None:
    raise archive_fault("DTD and entity declarations are prohibited in PowerPoint XML.")


def _reject_external(*_args: object) -> int:
    raise archive_fault("External XML entities are prohibited.")
