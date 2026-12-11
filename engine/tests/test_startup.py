import json
import os
import selectors
import subprocess
import sys
from pathlib import Path
from secrets import token_hex
from subprocess import PIPE
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest


def test_secret_format_is_validated_before_startup(base: Path) -> None:
    env = {**os.environ, "HTML_PPT_STUDIO_DIR": str(base), "DSH_INTERNAL_SECRET": "unset"}
    result = subprocess.run(
        [sys.executable, "-m", "app.main"],
        env=env,
        capture_output=True,
        timeout=5,
        check=False,
    )
    assert result.returncode == 1
    assert result.stdout == b""
    assert b"DSH_INTERNAL_SECRET must contain 64 lowercase" in result.stderr


@pytest.mark.integration
def test_real_sidecar_ready_loopback_and_secret(base: Path) -> None:
    secret = token_hex(32)
    env = {**os.environ, "HTML_PPT_STUDIO_DIR": str(base), "DSH_INTERNAL_SECRET": secret}
    with subprocess.Popen(
        [sys.executable, "-m", "app.main"],
        env=env,
        stdout=PIPE,
        stderr=PIPE,
    ) as server:
        assert server.stdout is not None
        try:
            with selectors.DefaultSelector() as events:
                events.register(server.stdout, selectors.EVENT_READ)
                assert events.select(10), "Engine did not announce readiness"
                ready = json.loads(server.stdout.readline())
            assert ready == {
                "event": "ready",
                "host": "127.0.0.1",
                "port": ready["port"],
                "pid": server.pid,
                "protocol": "dsh-ppt-engine.1",
            }
            assert 0 < ready["port"] < 65536
            url = f"http://127.0.0.1:{ready['port']}/internal/v1/health"
            with pytest.raises(HTTPError) as denied:
                urlopen(Request(url), timeout=3)
            assert denied.value.code == 401
            assert json.load(denied.value)["error"]["code"] == "UNAUTHORIZED"
            with urlopen(
                Request(url, headers={"X-DSH-Internal-Secret": secret}), timeout=3
            ) as probe:
                assert json.load(probe) == {
                    "status": "ok",
                    "protocol": "dsh-ppt-engine.1",
                    "pdfEngine": "client-print",
                }
        finally:
            server.terminate()
            try:
                remaining, logs = server.communicate(timeout=4)
            except subprocess.TimeoutExpired:
                server.kill()
                server.communicate()
                pytest.fail("Engine did not exit on SIGTERM")
        assert remaining == b""
        assert b"GET /internal/v1/health" in logs
        assert secret.encode() not in logs
