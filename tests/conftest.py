"""Shared fixtures for the Kanboard dashboard plugin tests.

The tests never touch the network: every upstream call is mocked and the
configured URL points at the reserved ``.invalid`` TLD.
"""
from __future__ import annotations

import importlib.util
import sys
import types
from pathlib import Path
from types import ModuleType

import pytest

# When running unit tests outside a Hermes runtime venv, provide a minimal
# hermes_sdk shim so pytest can load package __init__.py cleanly.
if "hermes_sdk" not in sys.modules:
    try:
        import hermes_sdk  # noqa: F401
    except ImportError:
        _sdk_mod = types.ModuleType("hermes_sdk")

        class _FakeTool:
            def __init__(self, fn, *, available=None, toolset=None, emoji="", requires_env=(), summary=""):
                self.name = fn.__name__
                self.fn = fn
                self.available = available
                self.toolset = toolset
                self.emoji = emoji
                self.requires_env = requires_env
                self.summary = summary

        class _FakePlugin:
            def __init__(self):
                self._tools = {}

            @property
            def tools(self):
                return tuple(self._tools.values())

            def include(self, other):
                self._tools.update(other._tools)

            def tool(self, fn=None, **kwargs):
                def _dec(callback):
                    self._tools[callback.__name__] = _FakeTool(callback, **kwargs)
                    return callback

                return _dec if fn is None else _dec(fn)

        _sdk_mod.Plugin = _FakePlugin  # type: ignore[attr-defined]
        _sdk_mod.Services = object  # type: ignore[attr-defined]
        _sdk_mod.ToolCall = object  # type: ignore[attr-defined]
        sys.modules["hermes_sdk"] = _sdk_mod

ROOT = Path(__file__).resolve().parent.parent
API_PATH = ROOT / "dashboard" / "plugin_api.py"

FAKE_URL = "http://kanboard.invalid:8080/"
FAKE_TOKEN = "unit-test-token"


def _load_module() -> ModuleType:
    spec = importlib.util.spec_from_file_location("kanboard_plugin_api", API_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["kanboard_plugin_api"] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def api(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    module = _load_module()
    monkeypatch.setenv("KANBOARD_URL", FAKE_URL)
    monkeypatch.setenv("KANBOARD_API_TOKEN", FAKE_TOKEN)
    module._reset_cache()
    return module


class FakeResponse:
    """Minimal stand-in for the object returned by ``urllib.request.urlopen``."""

    def __init__(self, body: bytes, status: int = 200) -> None:
        self._body = body
        self.status = status

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *_exc: object) -> bool:
        return False
