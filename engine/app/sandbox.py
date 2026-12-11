"""Run the eight allowlisted scripts with private inputs and bounded lifetimes."""

import asyncio
import json
import os
import subprocess
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from time import monotonic
from typing import Literal, TypeVar

from .faults import EngineFault
from .limits import EXPORT_CONCURRENCY, ZIP_TOTAL_BYTES

ScriptName = Literal[
    "parse_markdown_to_outline",
    "analyze_reference_html",
    "analyze_reference_pptx",
    "inspect_pptx_layouts",
    "patch_slide",
    "build_deck",
    "validate_deck",
    "fill_pptx_from_layouts",
]
SCRIPTS: tuple[ScriptName, ...] = (
    "parse_markdown_to_outline",
    "analyze_reference_html",
    "analyze_reference_pptx",
    "inspect_pptx_layouts",
    "patch_slide",
    "build_deck",
    "validate_deck",
    "fill_pptx_from_layouts",
)
T = TypeVar("T")


def script_fault(message: str, script: ScriptName | None = None) -> EngineFault:
    return EngineFault(
        422, "STUDIO_SCRIPT_FAILED", message, details={"script": script} if script else None
    )


def timeout_fault() -> EngineFault:
    return EngineFault(
        503, "ENGINE_SIDECAR_UNAVAILABLE", "Engine operation timed out.", retryable=True
    )


def wire_json(value: object) -> str:
    # build_deck.py inserts this JSON into an HTML script-data element verbatim.
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).replace(
        "<", r"\u003c"
    )


@dataclass(frozen=True)
class Job:
    root: Path
    scripts: dict[ScriptName, Path]
    deadline: float

    def check_time(self) -> None:
        if monotonic() >= self.deadline:
            raise timeout_fault()

    def path(self, name: str) -> Path:
        path = self.root / name
        if Path(name).name != name or path.resolve().parent != self.root:
            raise script_fault("Invalid sandbox file path.")
        return path

    def write(self, name: str, data: bytes) -> Path:
        path = self.path(name)
        path.write_bytes(data)
        return path

    def write_json(self, name: str, data: object) -> Path:
        return self.write(name, wire_json(data).encode("utf-8"))

    def read(self, name: str) -> bytes:
        path = self.path(name)
        if path.is_symlink() or not path.is_file() or path.stat().st_size > ZIP_TOTAL_BYTES:
            raise script_fault("The expected engine artifact was unavailable or too large.")
        return path.read_bytes()

    def run(self, script: ScriptName, *args: str, accepted: tuple[int, ...] = (0,)) -> str:
        remaining = self.deadline - monotonic()
        if remaining <= 0:
            raise timeout_fault()
        try:
            result = subprocess.run(
                [sys.executable, "-I", "-S", "-B", "-X", "utf8", str(self.scripts[script]), *args],
                cwd=self.root,
                env={"TMPDIR": str(self.root)},
                stdin=subprocess.DEVNULL,
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                timeout=remaining,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise timeout_fault() from exc
        if result.returncode not in accepted:
            raise script_fault("The studio script did not complete successfully.", script)
        return result.stdout


class ScriptRunner:
    def __init__(self, base_dir: Path, temp_dir: Path | None = None) -> None:
        self.base_dir = base_dir.resolve(strict=True)
        self.temp_dir = temp_dir
        self.scripts: dict[ScriptName, Path] = {
            script: self.trusted("scripts", f"{script}.py") for script in SCRIPTS
        }
        self._exports = BoundedSemaphore(EXPORT_CONCURRENCY)

    def trusted(self, directory: str, filename: str) -> Path:
        path = self.base_dir / directory / filename
        real = path.resolve(strict=True)
        if not real.is_file() or not real.is_relative_to(self.base_dir):
            raise ValueError(f"Missing or unsafe studio asset: {directory}/{filename}")
        return real

    async def execute(
        self,
        operation: Callable[[Job], T],
        seconds: int,
        *,
        export: bool = False,
    ) -> T:
        return await asyncio.to_thread(self._execute, operation, monotonic() + seconds, export)

    def _execute(self, operation: Callable[[Job], T], deadline: float, export: bool) -> T:
        if export and not self._exports.acquire(timeout=max(0, deadline - monotonic())):
            raise timeout_fault()
        try:
            with TemporaryDirectory(prefix="dsh-ppt-", dir=self.temp_dir) as directory:
                root = Path(directory).resolve()
                if monotonic() >= deadline:
                    raise timeout_fault()
                return operation(Job(root, self.scripts, deadline))
        except OSError as exc:
            raise script_fault("An engine sandbox artifact could not be read or written.") from exc
        finally:
            if export:
                self._exports.release()


def load_base_path() -> Path:
    configured = os.environ.get("HTML_PPT_STUDIO_DIR")
    if not configured or not Path(configured).is_absolute():
        raise ValueError("HTML_PPT_STUDIO_DIR must be an absolute directory.")
    return Path(configured)
