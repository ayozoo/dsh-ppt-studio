"""Adapt bounded source formats to the unchanged studio script inputs."""

import re
from dataclasses import dataclass
from typing import Literal

from .deck_models import DeckDocument
from .faults import invalid, too_large
from .limits import TEXT_BYTES

HEADING = re.compile(r"^\s{0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$")
FENCE = re.compile(r"^\s{0,3}(\x60{3,}|~{3,})(.*)$")
DIVIDER = re.compile(r"^\s*---\s*$")
TABLE_RULE = re.compile(r"^:?-{2,}:?$")


def text_bytes(value: str) -> bytes:
    try:
        data = value.encode("utf-8")
    except UnicodeEncodeError as exc:
        raise invalid("Source text must be valid UTF-8.") from exc
    if len(data) > TEXT_BYTES:
        raise too_large("The text or JSON input exceeds 2 MiB.")
    return data


@dataclass
class Section:
    title: str
    lines: list[str]

    @property
    def body(self) -> str:
        return "\n".join(self.lines).strip("\n")


@dataclass
class MarkdownPlan:
    script_source: str
    title: str
    introduction: str
    sections: list[Section]
    protection: str


def _lines(source: str) -> list[tuple[str, bool]]:
    results: list[tuple[str, bool]] = []
    opened: tuple[str, int] | None = None
    for line in source.splitlines():
        marker = FENCE.match(line)
        in_fence = opened is not None or marker is not None
        results.append((line, in_fence))
        if marker is None:
            continue
        marks, tail = marker.groups()
        if opened is None:
            opened = (marks[0], len(marks))
        elif marks[0] == opened[0] and len(marks) >= opened[1] and not tail.strip():
            opened = None
    return results


def prepare_markdown(source: str, mode: Literal["h2", "hr"]) -> MarkdownPlan:
    text_bytes(source)
    lines = _lines(source)
    unshield = "\u200b"
    while unshield in source:
        unshield += "\u200b"
    first = next((index for index, (line, _) in enumerate(lines) if line.strip()), None)
    title = "未命名演示文稿"
    if first is not None:
        line, fenced = lines[first]
        first_title = None if fenced else HEADING.match(line)
        if first_title is not None and len(first_title.group(1)) == 1:
            title = first_title.group(2)
            del lines[first]

    intro: list[str] = []
    sections: list[Section] = []
    script_lines = [f"# {title}"]
    if mode == "h2":
        current = intro
        for line, fenced in lines:
            heading = None if fenced else HEADING.match(line)
            if heading is not None and len(heading.group(1)) == 2:
                section = Section(heading.group(2), [])
                sections.append(section)
                current = section.lines
                script_lines.append(line)
            else:
                current.append(line)
                script_lines.append(unshield + line if HEADING.match(line) else line)
    else:
        parts: list[list[tuple[str, bool]]] = [[]]
        for line, fenced in lines:
            if not fenced and DIVIDER.fullmatch(line):
                parts.append([])
            else:
                parts[-1].append((line, fenced))
        for part in parts:
            if not any(line.strip() for line, _ in part):
                continue
            heading_index = next(index for index, (line, _) in enumerate(part) if line.strip())
            heading_line, fenced = part[heading_index]
            heading = None if fenced else HEADING.match(heading_line)
            name = heading.group(2) if heading else f"第 {len(sections) + 1} 节"
            if heading is not None:
                del part[heading_index]
            sections.append(Section(name, [line for line, _ in part]))
            script_lines.append(f"## {name}")
            script_lines.extend(
                unshield + line if HEADING.match(line) else line for line, _ in part
            )
    if len(sections) > 59:
        raise invalid("A Markdown draft can contain at most 59 sections plus its cover.")
    return MarkdownPlan(
        "\n".join(script_lines) + "\n",
        title,
        "\n".join(intro).strip("\n"),
        sections,
        unshield,
    )


def _table(body: str) -> tuple[list[str], list[list[str]]] | None:
    lines = [line.strip() for line in body.splitlines() if line.strip()]
    if not 3 <= len(lines) <= 7 or not all(
        line.startswith("|") and line.endswith("|") and "\\|" not in line for line in lines
    ):
        return None
    parsed = [[cell.strip() for cell in line[1:-1].split("|")] for line in lines]
    columns = len(parsed[0])
    if not 2 <= columns <= 5 or any(len(row) != columns for row in parsed):
        return None
    if not all(TABLE_RULE.fullmatch(cell) for cell in parsed[1]):
        return None
    return parsed[0], parsed[2:]


def restore_visible_source(deck: DeckDocument, plan: MarkdownPlan) -> DeckDocument:
    """Keep each original body on the slide when notes downshift is disabled."""
    output = deck.model_dump(exclude_none=True)
    slides = output["slides"]
    slides[0]["title"] = plan.title
    if plan.introduction.strip():
        slides[0]["subtitle"] = plan.introduction
    if len(slides) != len(plan.sections) + 1:
        raise invalid("The bottom script returned a different Markdown section count.")
    for index, section in enumerate(plan.sections, 1):
        before = slides[index]
        fields = {key: before[key] for key in ("id", "kicker", "motion") if key in before}
        fields.update(
            {
                "title": section.title,
                "speakerNotes": {
                    "purpose": before["speakerNotes"]["purpose"],
                    "talk": [f"介绍「{section.title}」的内容。"],
                    "transition": before["speakerNotes"]["transition"],
                },
            }
        )
        table = _table(section.body)
        if table:
            header, rows = table
            fields.update(
                {
                    "layout": "scorecard",
                    "options": [{"name": value} for value in header[1:]],
                    "rows": [{"metric": row[0], "values": row[1:]} for row in rows],
                }
            )
        else:
            fields.update(
                {
                    "layout": "compose",
                    "blocks": [
                        {
                            "type": "text",
                            "id": "body",
                            "title": "正文",
                            "text": section.body if section.body.strip() else section.title,
                        }
                    ],
                }
            )
        slides[index] = fields
    return DeckDocument.model_validate(output)
