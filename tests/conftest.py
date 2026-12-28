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
        _hooks_mod = types.ModuleType("hermes_sdk.hooks")

        class _FakeRequestApproval:
            def __init__(self, message=None, rule_key=None):
                self.message = message
                self.rule_key = rule_key

        class _FakeHookToken:
            def __init__(self, name):
                self.name = name

        class _FakeToolNamespace:
            before_call = _FakeHookToken("pre_tool_call")

        class _FakeSubscription:
            def __init__(self, hook, callback):
                self.hook = hook
                self.callback = callback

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
                self._subscriptions = []

            @property
            def tools(self):
                return tuple(self._tools.values())

            @property
            def subscriptions(self):
                return tuple(self._subscriptions)

            def include(self, other):
                self._tools.update(other._tools)
                self._subscriptions.extend(other._subscriptions)

            def tool(self, fn=None, **kwargs):
                def _dec(callback):
                    self._tools[callback.__name__] = _FakeTool(callback, **kwargs)
                    return callback

                return _dec if fn is None else _dec(fn)

            def on(self, hook, fn=None, **_kwargs):
                def _dec(callback):
                    self._subscriptions.append(_FakeSubscription(hook, callback))
                    return callback

                return _dec if fn is None else _dec(fn)

        _hooks_mod.RequestApproval = _FakeRequestApproval  # type: ignore[attr-defined]
        _hooks_mod.ToolProposed = object  # type: ignore[attr-defined]
        _sdk_mod.Plugin = _FakePlugin  # type: ignore[attr-defined]
        _sdk_mod.Services = object  # type: ignore[attr-defined]
        _sdk_mod.ToolCall = object  # type: ignore[attr-defined]
        _sdk_mod.HookContext = object  # type: ignore[attr-defined]
        _sdk_mod.tool = _FakeToolNamespace  # type: ignore[attr-defined]
        _sdk_mod.hooks = _hooks_mod  # type: ignore[attr-defined]
        sys.modules["hermes_sdk"] = _sdk_mod
        sys.modules["hermes_sdk.hooks"] = _hooks_mod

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


class FakeSecrets:
    def __init__(self, values: dict[str, str]) -> None:
        self.values = values

    def get(self, name: str) -> str | None:
        return self.values.get(name)


class FakeServices:
    def __init__(self, values: dict[str, str]) -> None:
        self.secrets = FakeSecrets(values)


class FakeDashboardServices:
    """Mutable per-request DashboardServices stub for testing profile isolation."""

    def __init__(self, initial: dict[str, str] | None = None) -> None:
        self.active: dict[str, str] = dict(
            {"KANBOARD_URL": FAKE_URL, "KANBOARD_API_TOKEN": FAKE_TOKEN}
            if initial is None
            else initial
        )

    @property
    def services(self) -> FakeServices:
        return FakeServices(self.active)


def make_test_app(
    api: ModuleType,
    dashboard_services: FakeDashboardServices,
    *,
    prefix: str = "/api/plugins/kanboard",
    desktop_principal: dict | None = None,
    hosted_authenticated: bool | None = None,
):
    from fastapi import FastAPI

    app = FastAPI()

    @app.middleware("http")
    async def _stamp_auth(request, call_next):
        if desktop_principal is not None:
            request.state.native_http_principal = desktop_principal
        if hosted_authenticated is not None:
            request.state.hosted_http_authenticated = hosted_authenticated
        return await call_next(request)

    app.include_router(api.dashboard_backend.build_router(dashboard_services), prefix=prefix)
    return app


@pytest.fixture()
def api(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    module = _load_module()
    monkeypatch.delenv("KANBOARD_URL", raising=False)
    monkeypatch.delenv("KANBOARD_API_TOKEN", raising=False)
    monkeypatch.delenv("KANBOARD_USER_ID", raising=False)
    module._reset_cache()
    with module._OPENER_LOCK:
        module._OPENER_STATE["proxies"] = None
        module._OPENER_STATE["opener"] = None
    return module


@pytest.fixture()
def dashboard_services() -> FakeDashboardServices:
    return FakeDashboardServices()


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
