"""Security, profile isolation, read-only Web vs Desktop writes, and English defaults tests."""
from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any, Dict, List

import pytest
from fastapi.testclient import TestClient

from conftest import FakeDashboardServices, make_test_app

PREFIX = "/api/plugins/kanboard"
ROOT = Path(__file__).resolve().parent.parent


def test_exports_dashboard_backend_not_legacy_router(api):
    """Hermes's dashboard_router() rejects modules exporting both dashboard_backend and router."""
    assert hasattr(api, "dashboard_backend")
    assert callable(getattr(api.dashboard_backend, "build_router", None))
    assert not hasattr(api, "router")


def test_http_routes_isolate_profiles_and_never_fallback_to_os_environ(monkeypatch, api):
    """HTTP handlers read secrets strictly from services.services.secrets per request."""
    # Poison process-wide os.environ to prove HTTP routes never read it.
    monkeypatch.setenv("KANBOARD_URL", "http://poison.invalid:9999")
    monkeypatch.setenv("KANBOARD_API_TOKEN", "poison-env-token")

    seen: List[tuple[str, str, str]] = []

    def fake_call(method: str, params: Dict[str, Any] | None = None, timeout: float = 8.0) -> Any:
        url = api._url()
        token = api._token()
        seen.append((method, url, token))
        if method == "getVersion":
            return f"ver:{token}"
        if method == "getAllProjects":
            return [{"id": 1, "name": f"Proj-{token}", "owner_id": 1}]
        if method == "getAllUsers":
            return [{"id": 1, "username": "u", "name": f"User-{token}"}]
        if method in ("getOverdueTasks", "getBoard"):
            return []
        return True

    monkeypatch.setattr(api, "_call", fake_call)

    services = FakeDashboardServices(
        {"KANBOARD_URL": "http://profile-a.invalid:8080", "KANBOARD_API_TOKEN": "tok-A"}
    )
    app = make_test_app(
        api,
        services,
        prefix=PREFIX,
        desktop_principal={"purpose": "native-http", "profile_id": "a"},
    )
    client = TestClient(app)

    # Profile A health + overview (worker threads in ThreadPoolExecutor must see Profile A)
    ha = client.get(PREFIX + "/health").json()
    assert ha == {"ok": True, "kanboard_version": "ver:tok-A", "url": "http://profile-a.invalid:8080"}
    ba = client.get(PREFIX + "/board").json()
    assert ba["projects"][0]["name"] == "Proj-tok-A"
    assert ba["url"] == "http://profile-a.invalid:8080"

    # Switch active profile to Profile B (same URL, different token -> cache must NOT collide!)
    services.active = {
        "KANBOARD_URL": "http://profile-a.invalid:8080",
        "KANBOARD_API_TOKEN": "tok-B",
    }
    hb = client.get(PREFIX + "/health").json()
    assert hb == {"ok": True, "kanboard_version": "ver:tok-B", "url": "http://profile-a.invalid:8080"}
    bb = client.get(PREFIX + "/board").json()
    assert bb["cached"] is False
    assert bb["projects"][0]["name"] == "Proj-tok-B"

    # Switch active profile to unconfigured Profile C -> must fail closed despite poisoned os.environ
    services.active = {}
    hc = client.get(PREFIX + "/health").json()
    assert hc["ok"] is False
    assert "not configured" in hc["error"].lower()
    assert hc["missing_env"] == ["KANBOARD_URL", "KANBOARD_API_TOKEN"]

    # Confirm poison env was never seen in any main-thread or worker-thread RPC call
    assert all(url != "http://poison.invalid:9999" and tok != "poison-env-token" for _, url, tok in seen)


def test_desktop_writes_work_over_remote_token_or_non_native_gateway(monkeypatch, api):
    """Mutating routes must allow Desktop edits through remote token/sign-in gateways (no native_http_principal required)."""
    rpc_calls: List[str] = []

    def fake_call(method: str, params: Dict[str, Any] | None = None, timeout: float = 8.0) -> Any:
        rpc_calls.append(method)
        if method in ("createTask", "createProject"):
            return 101
        return True

    monkeypatch.setattr(api, "_call", fake_call)
    services = FakeDashboardServices()

    # Remote gateway (bearer/session token or sign-in) has neither native_http_principal
    # nor local-only socket peer; writes must still succeed once Hermes's route auth passes.
    remote_client = TestClient(make_test_app(api, services, prefix=PREFIX))

    assert remote_client.post(
        PREFIX + "/tasks",
        json={"project_id": 1, "title": "Remote task"},
        headers={"Authorization": "Bearer test-token"},
    ).json() == {"ok": True, "id": 101}

    assert remote_client.patch(
        PREFIX + "/task/101",
        json={"title": "Updated over remote gateway"},
        headers={"Origin": "https://hermes.remote.invalid", "Cookie": "hermes_session=remote"},
    ).json() == {"ok": True, "id": 101}

    assert remote_client.delete(PREFIX + "/task/101").json() == {"ok": True, "id": 101}
    assert remote_client.post(PREFIX + "/projects", json={"name": "Remote Proj"}).json() == {"ok": True, "id": 101}
    assert remote_client.put(
        PREFIX + "/task/101/tags",
        json={"project_id": 1, "tags": ["remote"]},
    ).json() == {"ok": True, "id": 101, "tags": ["remote"]}

    assert rpc_calls == ["createTask", "updateTask", "removeTask", "createProject", "setTaskTags"]


def test_web_dashboard_ui_is_strictly_read_only():
    """dashboard/dist/index.js must keep the Web Dashboard UI read-only (GET-only, no mutation methods)."""
    source = (ROOT / "dashboard" / "dist" / "index.js").read_text(encoding="utf-8")
    assert not re.search(r"""method\s*:\s*["'](POST|PATCH|PUT|DELETE)["']""", source, re.IGNORECASE)
    assert "Read-only" in source


def test_subtask_delete_hook_requests_scoped_approval():
    """Deleting a subtask via kanboard_manage_subtask must return a subtask-scoped RequestApproval."""
    import importlib
    import types
    from hermes_sdk.hooks import RequestApproval

    kt = importlib.import_module("kanboard_tools")
    root_pkg = importlib.import_module("__init__")

    # Root plugin includes the pre_tool_call hook from kanboard_tools
    subs = getattr(root_pkg.plugin, "subscriptions", None) or getattr(root_pkg.plugin, "_subscriptions", ())
    assert any(getattr(s.hook, "name", "") == "pre_tool_call" for s in subs)

    hook_fn = kt._require_approval_for_subtask_delete

    # 1. Deleting subtask #42 on task #7 -> RequestApproval with clear English message & subtask-scoped rule_key
    ev_del = types.SimpleNamespace(
        tool_name="kanboard_manage_subtask",
        args={"action": "delete", "task_id": 7, "subtask_id": 42},
    )
    decision = hook_fn(None, ev_del)
    assert isinstance(decision, RequestApproval)
    assert decision.message and "#42" in decision.message and "#7" in decision.message
    assert not re.search(r"[\u4e00-\u9fff]", decision.message)
    assert decision.rule_key == "kanboard_manage_subtask:delete:7:42"

    # 2. A different subtask produces a distinct rule_key so an "always" grant on #42 never covers #43
    ev_del_other = types.SimpleNamespace(
        tool_name="kanboard_manage_subtask",
        args={"action": "delete", "task_id": 7, "subtask_id": 43},
    )
    decision_other = hook_fn(None, ev_del_other)
    assert isinstance(decision_other, RequestApproval)
    assert decision_other.rule_key == "kanboard_manage_subtask:delete:7:43"
    assert decision_other.rule_key != decision.rule_key

    # 3. Delete with only subtask_id (task_id omitted) still requires scoped approval
    ev_del_only_sid = types.SimpleNamespace(
        tool_name="kanboard_manage_subtask",
        args={"action": "delete", "subtask_id": 99},
    )
    decision_sid = hook_fn(None, ev_del_only_sid)
    assert isinstance(decision_sid, RequestApproval)
    assert "#99" in (decision_sid.message or "")
    assert decision_sid.rule_key == "kanboard_manage_subtask:delete:99"

    # 4. Non-delete actions and other Kanboard tools return None (no approval prompt)
    for tool_name, args in (
        ("kanboard_manage_subtask", {"action": "create", "task_id": 7, "title": "New"}),
        ("kanboard_manage_subtask", {"action": "update", "task_id": 7, "subtask_id": 42, "status": 2}),
        ("kanboard_create_task", {"project_id": 1, "title": "Task"}),
        ("kanboard_overview", {}),
    ):
        ev = types.SimpleNamespace(tool_name=tool_name, args=args)
        assert hook_fn(None, ev) is None


def test_denied_approval_prevents_delete_subtask_rpc(monkeypatch, api):
    """When the approval gate denies the RequestApproval returned by pre_tool_call, removeSubtask RPC must never fire."""
    import importlib
    import types
    from hermes_sdk.hooks import RequestApproval

    kt = importlib.import_module("kanboard_tools")
    rpc_calls: List[tuple[str, Any]] = []

    def spy_call(method: str, params=None, timeout=8.0):
        rpc_calls.append((method, params))
        return True

    monkeypatch.setattr(kt.api, "_call", spy_call)

    class _FakeSecrets:
        def get(self, name: str):
            return {"KANBOARD_URL": "http://kanboard.invalid:8080", "KANBOARD_API_TOKEN": "tok"}.get(name)

    fake_ctx = types.SimpleNamespace(services=types.SimpleNamespace(secrets=_FakeSecrets()))

    def invoke_with_host_approval_gate(tool_name: str, args: Dict[str, Any], *, approved: bool):
        event = types.SimpleNamespace(tool_name=tool_name, args=args)
        decision = kt._require_approval_for_subtask_delete(fake_ctx, event)
        if isinstance(decision, RequestApproval) and not approved:
            return f"BLOCKED: {decision.message}"
        return kt.kanboard_manage_subtask(fake_ctx, **args)

    # Denied -> blocked before tool runs; zero RPC calls
    denied_out = invoke_with_host_approval_gate(
        "kanboard_manage_subtask",
        {"action": "delete", "task_id": 7, "subtask_id": 42},
        approved=False,
    )
    assert denied_out.startswith("BLOCKED:")
    assert rpc_calls == []

    # Approved -> proceeds to removeSubtask RPC
    approved_out = invoke_with_host_approval_gate(
        "kanboard_manage_subtask",
        {"action": "delete", "task_id": 7, "subtask_id": 42},
        approved=True,
    )
    assert '"ok": true' in approved_out
    assert rpc_calls == [("removeSubtask", {"subtask_id": 42})]


def test_backend_errors_default_to_english(monkeypatch, api):
    """Backend error strings must be English by default (zero CJK characters)."""
    services = FakeDashboardServices({})
    client = TestClient(make_test_app(api, services, prefix=PREFIX))
    cjk = re.compile(r"[\u4e00-\u9fff]")

    for resp in (
        client.get(PREFIX + "/health"),
        client.get(PREFIX + "/board"),
        client.post(PREFIX + "/tasks", json={"project_id": 1, "title": ""}),
        client.post(PREFIX + "/projects", json={"name": ""}),
    ):
        payload = resp.json()
        assert payload["ok"] is False
        assert not cjk.search(payload.get("error", "")), f"Non-English error: {payload}"


def test_web_dashboard_bundle_defaults_to_english_and_switches_on_zh():
    """dashboard/dist/index.js must default to English when locale is unset/en and switch on zh."""
    script = """
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync(process.argv[1], 'utf8');

function runWithLocale(locale) {
  let registered = null;
  const elements = [];
  const React = {
    Fragment: 'Fragment',
    createElement(type, props, ...children) {
      elements.push({ type, props, children });
      return { type, props, children };
    }
  };
  const stateVals = [];
  const ctx = {
    window: {
      location: { hash: '' },
      addEventListener() {},
      removeEventListener() {},
      __HERMES_PLUGIN_SDK__: {
        locale,
        React,
        components: { Card: 'Card', CardContent: 'CardContent', Button: 'Button' },
        hooks: {
          useState(init) {
            const v = typeof init === 'function' ? init() : init;
            stateVals.push(v);
            return [v, () => {}];
          },
          useEffect() {},
          useRef(v) { return { current: v }; }
        },
        fetchJSON() { return new Promise(() => {}); }
      },
      __HERMES_PLUGINS__: { register(id, comp) { registered = comp; } }
    },
    document: { documentElement: { lang: '' } },
    Date, Math, Object, Array, String, Number, parseInt, RegExp
  };
  vm.runInNewContext(code, ctx);
  const tree = registered();
  return JSON.stringify(tree);
}

const enDefault = runWithLocale('');
const enExplicit = runWithLocale('en-US');
const frFallback = runWithLocale('fr-FR');
const zhExplicit = runWithLocale('zh-CN');

if (!enDefault.includes('Loading Kanboard')) process.exit(10);
if (!enExplicit.includes('Loading Kanboard')) process.exit(11);
if (!frFallback.includes('Loading Kanboard')) process.exit(12);
if (/[\\u4e00-\\u9fff]/.test(enDefault)) process.exit(13);
if (!zhExplicit.includes('正在读取 Kanboard')) process.exit(14);
console.log('OK');
"""
    proc = subprocess.run(
        ["node", "-e", script, str(ROOT / "dashboard" / "dist" / "index.js")],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"node i18n check failed ({proc.returncode}): {proc.stderr}"
    assert "OK" in proc.stdout
