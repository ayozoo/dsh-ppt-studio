"""Render the versioned contract from the real FastAPI operations."""

import argparse
import json
from pathlib import Path

from .main import create_app
from .sandbox import load_base_path

CONTRACT_PATH = Path(__file__).resolve().parents[1] / "openapi-internal.json"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare without writing")
    args = parser.parse_args()
    app = create_app(load_base_path(), "0" * 64)
    rendered = (
        json.dumps(app.openapi(), ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    ).encode("utf-8")
    if args.check:
        if not CONTRACT_PATH.exists() or CONTRACT_PATH.read_bytes() != rendered:
            print("OpenAPI mismatch. Regenerate with python -m app.openapi.")
            return 1
        print("OpenAPI matches the live FastAPI app (11 routes).")
        return 0
    CONTRACT_PATH.write_bytes(rendered)
    print("Wrote engine/openapi-internal.json from the live FastAPI app.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
