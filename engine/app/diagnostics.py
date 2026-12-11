"""Structure upstream diagnostics without changing the authority of the base validator."""

import re
from typing import Literal

from .deck_models import DraftDeckDocument
from .faults import EngineFault
from .wire import Diagnostic, Rule, ValidationSummary

SOFT_RULES = frozenset({"contrast", "charBudget", "tableBudget", "speakerNotes"})
LOCATED_SLIDE = re.compile(r"^Slide (\d+)")
REGION = re.compile(r"\.styleOverrides\.(title|kicker|subtitle|body)\b")
BLOCK = re.compile(r"\.(?:blocks|rightBlocks)\[\d+\]\(([^)]+)\)")


def _rule(message: str) -> Rule:
    if message.startswith("Contrast fail") or "fails contrast" in message:
        return "contrast"
    if " visible text " in message:
        return "charBudget"
    if "table exceeds 5x5 budget" in message:
        return "tableBudget"
    if "is missing speakerNotes." in message:
        return "speakerNotes"
    return "structure"


def summarize(deck: DraftDeckDocument, stdout: str, job_path: str) -> ValidationSummary:
    lines = stdout.replace(f"{job_path}/", "").splitlines()
    issues: list[Diagnostic] = []
    for line in lines:
        text = line.strip()
        if not text.startswith(("[WARN] ", "[FAIL] ")):
            continue
        mark, message = text.split(" ", 1)
        slide = LOCATED_SLIDE.match(message)
        ordinal = int(slide.group(1)) if slide else 0
        target = REGION.search(message) or BLOCK.search(message)
        issues.append(
            Diagnostic(
                ruleId=_rule(message),
                severity="error" if mark == "[FAIL]" else "warning",
                source="validate_deck.py",
                message=message,
                slideIndex=ordinal - 1 if 0 < ordinal <= len(deck.slides) else None,
                slideId=deck.slides[ordinal - 1].id if 0 < ordinal <= len(deck.slides) else None,
                targetKey=target.group(1) if target else None,
            )
        )

    for index, slide_model in enumerate(deck.slides):
        notes = slide_model.speakerNotes
        fields: list[str] = []
        existing = any(
            issue.slideIndex == index and issue.ruleId == "speakerNotes" for issue in issues
        )
        if not existing:
            if not notes.purpose.strip():
                fields.append("purpose")
            if not notes.talk or any(not entry.strip() for entry in notes.talk):
                fields.append("talk")
        if not notes.transition.strip():
            fields.append("transition")
        for field in fields:
            message = f"Slide {index + 1} ({slide_model.id}) is missing speakerNotes.{field}."
            lines.append(f"[ENGINE-RULE] {message}")
            issues.append(
                Diagnostic(
                    ruleId="speakerNotes",
                    severity="error",
                    source="engine",
                    message=message,
                    slideIndex=index,
                    slideId=slide_model.id,
                    targetKey=f"speakerNotes.{field}",
                )
            )
    errors = sum(issue.severity == "error" for issue in issues)
    warnings = len(issues) - errors
    status: Literal["PASS", "WARN", "FAIL"] = "FAIL" if errors else "WARN" if warnings else "PASS"
    return ValidationSummary(
        status=status,
        errorCount=errors,
        warningCount=warnings,
        issues=issues,
        rawLogs=lines,
    )


def enforce_gate(summary: ValidationSummary, acknowledged: bool) -> None:
    errors = [issue for issue in summary.issues if issue.severity == "error"]
    if any(issue.ruleId not in SOFT_RULES for issue in errors):
        raise EngineFault(
            422,
            "STUDIO_SCRIPT_FAILED",
            "The rendered deck failed structural validation.",
            details={"validationSummary": summary.model_dump(exclude_none=True)},
        )
    if errors and not acknowledged:
        raise EngineFault(
            422,
            "VALIDATION_GATE_BLOCKED",
            "The deck has unacknowledged quality errors.",
            details={"validationSummary": summary.model_dump(exclude_none=True)},
        )
