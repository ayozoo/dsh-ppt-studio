import os
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest

from app.main import create_app

ROOT = Path(__file__).resolve().parents[2]
SECRET = "cd" * 32
AUTH = {"X-DSH-Internal-Secret": SECRET}
PREFIX = "/internal/v1"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(scope="session")
def base() -> Path:
    value = os.environ.get("HTML_PPT_STUDIO_DIR")
    if not value:
        pytest.fail("Set HTML_PPT_STUDIO_DIR to the read-only html-ppt-studio checkout.")
    root = Path(value)
    if not (root / "scripts" / "build_deck.py").is_file():
        pytest.fail("HTML_PPT_STUDIO_DIR does not contain the real studio scripts.")
    return root


@pytest.fixture
async def client(base: Path, tmp_path: Path) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(
        app=create_app(base, SECRET, tmp_path),
        client=("127.0.0.1", 60201),
        raise_app_exceptions=False,
    )
    async with httpx.AsyncClient(
        transport=transport, base_url="http://127.0.0.1", headers=AUTH
    ) as c:
        yield c
    assert not list(tmp_path.iterdir())


@pytest.fixture
def canonical() -> dict[str, object]:
    return {
        "schemaVersion": "ppt-deck.1",
        "deckTitle": "Engine verification",
        "theme": {
            "style": "swiss",
            "family": "swiss",
            "accent": "#1d4ed8",
            "paper": "#fafaf8",
        },
        "slides": [
            {
                "id": "cover",
                "layout": "cover",
                "title": "Delivery review",
                "speakerNotes": {
                    "purpose": "Introduce results",
                    "talk": ["Opening"],
                    "transition": "End",
                },
            }
        ],
    }
