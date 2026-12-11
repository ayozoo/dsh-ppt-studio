"""Errors that may safely cross the engine boundary."""

from typing import Literal

Code = Literal[
    "UNAUTHORIZED",
    "DECK_NOT_FOUND",
    "INVALID_PAYLOAD",
    "FILE_TOO_LARGE",
    "UNSUPPORTED_FILE_TYPE",
    "INVALID_ARCHIVE_ZIPBOMB",
    "STUDIO_SCRIPT_FAILED",
    "VALIDATION_GATE_BLOCKED",
    "PPTX_MASTER_UNBOUND",
    "ENGINE_SIDECAR_UNAVAILABLE",
    "INTERNAL_ERROR",
]


class EngineFault(Exception):
    def __init__(
        self,
        status: int,
        code: Code,
        message: str,
        *,
        retryable: bool = False,
        details: dict[str, object] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.retryable = retryable
        self.details = details


def invalid(message: str) -> EngineFault:
    return EngineFault(400, "INVALID_PAYLOAD", message)


def too_large(message: str) -> EngineFault:
    return EngineFault(413, "FILE_TOO_LARGE", message)
