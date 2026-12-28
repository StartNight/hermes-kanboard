"""Tests for extended backend routes (search, tags, files, links, project settings)
and Hermes Agent Kanboard tools."""
from __future__ import annotations

import base64
import importlib
import json
import sys
from pathlib import Path
from typing import Any, Dict, List

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from conftest import FAKE_TOKEN, FAKE_URL, make_test_app

PREFIX = "/api/plugins/kanboard"
ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture()
def kanboard_env(monkeypatch, api, dashboard_services):
    calls: List[tuple[str, Dict[str, Any]]] = []

    def fake_call(method: str, params: Dict[str, Any] | None = None, timeout: float = 8.0) -> Any:
        p = dict(params or {})
        calls.append((method, p))
        if method == "getAllProjects":
            return [
                {"id": 1, "name": "Demo A", "description": "desc", "owner_id": 1, "is_active": 1},
                {"id": 2, "name": "Demo B", "description": "", "owner_id": 1, "is_active": 1},
            ]
        if method == "getAllUsers":
            return [{"id": 1, "username": "admin", "name": "Alice"}]
        if method == "getOverdueTasks":
            return []
        if method == "getBoard":
            return []
        if method == "searchTasks":
            return [
                {
                    "id": 10,
                    "title": "Closed item",
                    "is_active": 0,
                    "priority": 1,
                    "color_id": "blue",
                    "column_id": 3,
                    "column_name": "完成",
                    "swimlane_id": 1,
                    "swimlane_name": "默认泳道",
                    "owner_id": 1,
                    "nb_files": 1,
                    "nb_comments": 2,
                }
            ]
        if method == "getTask":
            return {
                "id": p.get("task_id", 10),
                "project_id": 1,
                "title": "Task Ten",
                "description": "Body",
                "priority": 1,
                "color_id": "green",
                "column_id": 2,
                "swimlane_id": 1,
                "owner_id": 1,
                "is_active": 1,
            }
        if method == "getTaskTags":
            return {"1": "backend", "2": "urgent"}
        if method == "getTagsByProject":
            return [{"id": 1, "name": "backend"}, {"id": 3, "name": "ui"}]
        if method == "getAllTags":
            return [{"id": 2, "name": "urgent"}]
        if method == "getAllTaskFiles":
            return [{"id": 5, "name": "shot.png", "is_image": 1, "size": 2048, "date": 1700000000, "user_id": 1}]
        if method == "getAllTaskLinks":
            return [{"id": 9, "task_id": 10, "opposite_task_id": 11, "link_id": 2, "label": "blocks", "title": "Other", "is_active": 1}]
        if method == "getAllLinks":
            return [{"id": 1, "label": "relates to", "opposite_id": 1}, {"id": 2, "label": "blocks", "opposite_id": 3}]
        if method == "getAllExternalTaskLinks":
            return [{"id": 7, "title": "Spec", "url": "https://example.invalid/spec", "link_type": "weblink", "dependency": "related"}]
        if method == "getExternalTaskLinkTypes":
            return {"weblink": "Web Link"}
        if method == "getColumns":
            return [
                {"id": 1, "title": "待办", "position": 1, "task_limit": 0, "description": ""},
                {"id": 2, "title": "进行中", "position": 2, "task_limit": 3, "description": ""},
            ]
        if method == "getActiveSwimlanes":
            return [{"id": 1, "name": "默认泳道", "position": 1, "is_active": 1}]
        if method == "getAllSwimlanes":
            return [
                {"id": 1, "name": "默认泳道", "position": 1, "is_active": 1},
                {"id": 2, "name": "归档泳道", "position": 2, "is_active": 0},
            ]
        if method == "getAllCategories":
            return [{"id": 4, "name": "前端", "description": "", "color_id": "blue"}]
        if method in ("getAllComments", "getAllSubtasks"):
            return []
        if method == "downloadTaskFile":
            return base64.b64encode(b"hello-file").decode()
        if method in (
            "createTask",
            "createTaskFile",
            "createTaskLink",
            "createExternalTaskLink",
            "duplicateTask",
            "duplicateTaskToProject",
            "createProject",
            "addColumn",
            "addSwimlane",
            "createCategory",
            "createComment",
            "createSubtask",
        ):
            return 99
        return True

    monkeypatch.setattr(api, "_call", fake_call)
    app = make_test_app(
        api,
        dashboard_services,
        prefix=PREFIX,
        desktop_principal={"purpose": "native-http", "profile_id": "default"},
    )
    return api, TestClient(app), calls


def test_project_search_endpoint(kanboard_env):
    _api, client, calls = kanboard_env
    res = client.get(PREFIX + "/board/1/search?q=status:closed").json()
    assert res["ok"] is True
    assert res["query"] == "status:closed"
    assert res["count"] == 1
    assert res["tasks"][0]["id"] == 10
    assert res["tasks"][0]["is_active"] is False
    assert ("searchTasks", {"project_id": 1, "query": "status:closed"}) in calls


def test_project_search_unknown_project(kanboard_env):
    _api, client, _calls = kanboard_env
    res = client.get(PREFIX + "/board/999/search?q=status:open").json()
    assert res["ok"] is False


def test_task_detail_includes_tags_files_links_projects(kanboard_env):
    _api, client, _calls = kanboard_env
    res = client.get(PREFIX + "/task/10").json()
    assert res["tags"] == ["backend", "urgent"]
    assert set(res["available_tags"]) == {"backend", "urgent", "ui"}
    assert res["files"][0]["name"] == "shot.png"
    assert res["files"][0]["is_image"] is True
    assert res["links"][0]["opposite_task_id"] == 11
    assert len(res["link_types"]) == 2
    assert res["external_links"][0]["url"] == "https://example.invalid/spec"
    assert len(res["projects"]) == 2


def test_tags_files_links_and_duplicate_routes(kanboard_env):
    _api, client, calls = kanboard_env

    assert client.put(PREFIX + "/task/10/tags", json={"project_id": 1, "tags": ["bug", "ui", "bug"]}).json() == {
        "ok": True,
        "id": 10,
        "tags": ["bug", "ui"],
    }

    b64 = base64.b64encode(b"sample bytes").decode()
    up = client.post(PREFIX + "/task/10/files", json={"project_id": 1, "filename": "a/b/note.txt", "blob": b64}).json()
    assert up == {"ok": True, "id": 99, "filename": "note.txt"}
    assert ("createTaskFile", {"project_id": 1, "task_id": 10, "filename": "note.txt", "blob": b64}) in calls

    # Bad base64 rejected cleanly
    assert client.post(PREFIX + "/task/10/files", json={"project_id": 1, "filename": "x.txt", "blob": "%%%"}).json()["ok"] is False
    # Download & delete
    dl = client.get(PREFIX + "/file/5").json()
    assert dl["ok"] is True and base64.b64decode(dl["blob"]) == b"hello-file"
    assert client.delete(PREFIX + "/file/5").json() == {"ok": True, "id": 5}

    # Internal links (self-link rejected)
    assert client.post(PREFIX + "/task/10/links", json={"opposite_task_id": 10, "link_id": 2}).json()["ok"] is False
    assert client.post(PREFIX + "/task/10/links", json={"opposite_task_id": 11, "link_id": 2}).json() == {"ok": True, "id": 99}
    assert client.delete(PREFIX + "/task-link/9").json() == {"ok": True, "id": 9}

    # External links (non-http rejected)
    assert client.post(PREFIX + "/task/10/external-links", json={"url": "javascript:alert(1)"}).json()["ok"] is False
    assert client.post(PREFIX + "/task/10/external-links", json={"url": "https://example.invalid/pr/1", "title": "PR #1"}).json() == {
        "ok": True,
        "id": 99,
    }
    assert client.delete(PREFIX + "/task/10/external-link/7").json() == {"ok": True, "id": 7}

    # Duplicate & move to project
    assert client.post(PREFIX + "/task/10/duplicate", json={}).json() == {"ok": True, "id": 99}
    assert client.post(PREFIX + "/task/10/duplicate", json={"project_id": 2}).json() == {"ok": True, "id": 99}
    assert client.post(PREFIX + "/task/10/move-project", json={"project_id": 2}).json() == {
        "ok": True,
        "id": 10,
        "project_id": 2,
    }


def test_project_settings_and_structure_crud(kanboard_env):
    _api, client, calls = kanboard_env

    st = client.get(PREFIX + "/project/1/settings").json()
    assert st["ok"] is True
    assert st["project"]["name"] == "Demo A"
    assert len(st["columns"]) == 2
    assert len(st["swimlanes"]) == 2 and st["swimlanes"][1]["is_active"] is False
    assert len(st["categories"]) == 1

    # Project CRUD
    assert client.post(PREFIX + "/projects", json={"name": "New Proj"}).json() == {"ok": True, "id": 99}
    assert client.patch(PREFIX + "/project/1", json={"name": "Renamed"}).json() == {"ok": True, "id": 1}
    assert client.delete(PREFIX + "/project/1").json() == {"ok": True, "id": 1}

    # Column CRUD + reorder
    assert client.post(PREFIX + "/project/1/columns", json={"title": "Review", "task_limit": 2}).json() == {"ok": True, "id": 99}
    assert client.patch(PREFIX + "/column/2", json={"title": "Doing", "task_limit": 4}).json() == {"ok": True, "id": 2}
    assert client.post(PREFIX + "/project/1/columns/position", json={"column_id": 2, "position": 1}).json() == {
        "ok": True,
        "id": 2,
        "position": 1,
    }
    assert client.delete(PREFIX + "/column/2").json() == {"ok": True, "id": 2}

    # Swimlane CRUD + reorder + toggle
    assert client.post(PREFIX + "/project/1/swimlanes", json={"name": "Urgent"}).json() == {"ok": True, "id": 99}
    assert client.patch(PREFIX + "/swimlane/2", json={"project_id": 1, "name": "Archive"}).json() == {"ok": True, "id": 2}
    assert client.post(PREFIX + "/project/1/swimlanes/position", json={"swimlane_id": 2, "position": 1}).json() == {
        "ok": True,
        "id": 2,
        "position": 1,
    }
    assert client.post(PREFIX + "/project/1/swimlane/2/toggle", json={"enabled": True}).json() == {
        "ok": True,
        "id": 2,
        "is_active": True,
    }
    assert ("enableSwimlane", {"project_id": 1, "swimlane_id": 2}) in calls
    assert client.delete(PREFIX + "/project/1/swimlane/2").json() == {"ok": True, "id": 2}

    # Category CRUD
    assert client.post(PREFIX + "/project/1/categories", json={"name": "Backend"}).json() == {"ok": True, "id": 99}
    assert client.patch(PREFIX + "/category/4", json={"name": "Frontend"}).json() == {"ok": True, "id": 4}
    assert client.delete(PREFIX + "/category/4").json() == {"ok": True, "id": 4}


def test_hermes_agent_tools_registration_and_handlers(monkeypatch):
    import types

    # Provide a minimal hermes_sdk shim when running unit tests outside a Hermes venv
    if "hermes_sdk" not in sys.modules:
        sdk_mod = types.ModuleType("hermes_sdk")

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

            def tool(self, fn=None, **kwargs):
                def _dec(callback):
                    self._tools[callback.__name__] = _FakeTool(callback, **kwargs)
                    return callback

                return _dec if fn is None else _dec(fn)

        sdk_mod.Plugin = _FakePlugin  # type: ignore[attr-defined]
        sdk_mod.Services = object  # type: ignore[attr-defined]
        sdk_mod.ToolCall = object  # type: ignore[attr-defined]
        monkeypatch.setitem(sys.modules, "hermes_sdk", sdk_mod)

    pkg_name = ROOT.name.replace("-", "_")
    for stale in [k for k in list(sys.modules) if k == pkg_name or k.startswith(pkg_name + ".")]:
        monkeypatch.delitem(sys.modules, stale, raising=False)

    spec = importlib.util.spec_from_file_location(
        pkg_name,
        ROOT / "__init__.py",
        submodule_search_locations=[str(ROOT)],
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[pkg_name] = mod
    spec.loader.exec_module(mod)

    assert hasattr(mod, "plugin")
    assert not hasattr(mod, "register")
    registered = {t.name: t for t in mod.plugin.tools}

    expected_tools = {
        "kanboard_overview",
        "kanboard_search_tasks",
        "kanboard_get_task",
        "kanboard_create_task",
        "kanboard_update_task",
        "kanboard_move_task",
        "kanboard_add_comment",
        "kanboard_manage_subtask",
    }
    assert set(registered.keys()) == expected_tools

    # Verify plugin.yaml provides_tools matches registered names 1:1
    yaml_text = (ROOT / "plugin.yaml").read_text(encoding="utf-8")
    for name in expected_tools:
        assert f"- {name}" in yaml_text
        assert registered[name].toolset == "kanboard"

    # Verify availability check reads services.secrets (Rule 11)
    class _Secrets:
        def __init__(self, mapping):
            self._m = mapping

        def get(self, key):
            return self._m.get(key)

    fake_services = types.SimpleNamespace(
        secrets=_Secrets({"KANBOARD_URL": FAKE_URL, "KANBOARD_API_TOKEN": FAKE_TOKEN})
    )
    empty_services = types.SimpleNamespace(secrets=_Secrets({}))
    fake_ctx = types.SimpleNamespace(services=fake_services, session_id="test")

    kt_mod = sys.modules[f"{pkg_name}.kanboard_tools"]
    assert kt_mod._is_configured(fake_services) is True
    assert kt_mod._is_configured(empty_services) is False

    # Patch the package's plugin_api._call to test each handler end-to-end with scoped secrets
    pkg_api = sys.modules[f"{pkg_name}.dashboard.plugin_api"]
    pkg_api._reset_cache()

    def fake_call(method: str, params: Dict[str, Any] | None = None, timeout: float = 8.0) -> Any:
        assert pkg_api._url() == FAKE_URL.rstrip("/")
        assert pkg_api._token() == FAKE_TOKEN
        if method == "getAllProjects":
            return [{"id": 1, "name": "Demo", "owner_id": 1}]
        if method == "getAllUsers":
            return [{"id": 1, "username": "admin", "name": "Alice"}]
        if method in ("getOverdueTasks", "getBoard", "getAllComments", "getAllSubtasks", "getAllTaskFiles", "getAllTaskLinks", "getAllExternalTaskLinks", "getAllLinks", "getAllCategories", "getTagsByProject", "getAllTags"):
            return []
        if method in ("getTaskTags", "getExternalTaskLinkTypes"):
            return {}
        if method == "getColumns":
            return [{"id": 1, "title": "待办", "position": 1}]
        if method == "getActiveSwimlanes":
            return [{"id": 1, "name": "默认泳道", "position": 1}]
        if method == "searchTasks":
            return [{"id": 5, "title": "Found", "is_active": 1}]
        if method == "getTask":
            return {"id": 5, "project_id": 1, "title": "Found", "column_id": 1, "swimlane_id": 1, "is_active": 1}
        if method in ("createTask", "createComment", "createSubtask"):
            return 77
        return True

    monkeypatch.setattr(pkg_api, "_call", fake_call)

    assert json.loads(kt_mod.kanboard_overview(fake_ctx))["summary"]["projects"] == 1
    assert json.loads(kt_mod.kanboard_overview(fake_ctx, project_id=1))["id"] == 1
    assert json.loads(kt_mod.kanboard_search_tasks(fake_ctx, project_id=1, query="status:open"))["count"] == 1
    assert json.loads(kt_mod.kanboard_search_tasks(fake_ctx, query="status:open"))["count"] == 1
    assert json.loads(kt_mod.kanboard_get_task(fake_ctx, task_id=5))["id"] == 5

    created = json.loads(kt_mod.kanboard_create_task(fake_ctx, project_id=1, title="New", tags=["v2"]))
    assert created["ok"] is True and created["id"] == 77 and created["tags"] == ["v2"]

    updated = json.loads(kt_mod.kanboard_update_task(fake_ctx, task_id=5, title="Upd", tags=["done"], status="closed"))
    assert updated["ok"] is True and updated["status"] == "closed" and updated["tags"] == ["done"]

    moved = json.loads(kt_mod.kanboard_move_task(fake_ctx, task_id=5, column_id=2))
    assert moved["ok"] is True

    commented = json.loads(kt_mod.kanboard_add_comment(fake_ctx, task_id=5, content="Hi"))
    assert commented["ok"] is True and commented["id"] == 77

    st_create = json.loads(kt_mod.kanboard_manage_subtask(fake_ctx, action="create", task_id=5, title="Sub"))
    assert st_create["ok"] is True and st_create["id"] == 77
    st_upd = json.loads(kt_mod.kanboard_manage_subtask(fake_ctx, action="update", task_id=5, subtask_id=77, status=2))
    assert st_upd["ok"] is True
    st_del = json.loads(kt_mod.kanboard_manage_subtask(fake_ctx, action="delete", subtask_id=77))
    assert st_del["ok"] is True


def test_global_search_across_projects_and_me_rewrite(kanboard_env):
    _api, client, calls = kanboard_env

    # Cross-project search with assignee:me rewrites to resolved username ("admin")
    res = client.get(PREFIX + "/search?q=status:open+assignee:me").json()
    assert res["ok"] is True
    assert res["projects_searched"] == 2
    assert res["count"] == 2
    assert {t["project_name"] for t in res["tasks"]} == {"Demo A", "Demo B"}
    search_calls = [p for m, p in calls if m == "searchTasks"]
    assert {"project_id": 1, "query": "status:open assignee:admin"} in search_calls
    assert {"project_id": 2, "query": "status:open assignee:admin"} in search_calls

    # project: filter token narrows target projects and strips token before Kanboard RPC
    calls.clear()
    res_proj = client.get(PREFIX + '/search?q=project:"Demo+B"+status:closed').json()
    assert res_proj["ok"] is True
    assert res_proj["projects_searched"] == 1
    assert res_proj["count"] == 1
    assert res_proj["tasks"][0]["project_id"] == 2
    assert ("searchTasks", {"project_id": 2, "query": "status:closed"}) in calls

    # project_id query param narrows to one project
    calls.clear()
    res_pid = client.get(PREFIX + "/search?q=status:open&project_id=1").json()
    assert res_pid["ok"] is True
    assert res_pid["projects_searched"] == 1
    assert res_pid["tasks"][0]["project_id"] == 1


def test_scoped_secrets_isolate_profiles_and_worker_threads(monkeypatch, api):
    """Rule 11: scoped credentials must propagate into ThreadPoolExecutor workers
    and isolate caches across profiles pointing at different Kanboard URLs."""
    monkeypatch.delenv("KANBOARD_URL", raising=False)
    monkeypatch.delenv("KANBOARD_API_TOKEN", raising=False)
    seen = []

    def fake_call(method, params=None, timeout=8.0):
        cur_url = api._url()
        cur_tok = api._token()
        seen.append((method, cur_url, cur_tok))
        if method == "getAllProjects":
            return [{"id": 1, "name": f"Proj-{cur_tok}", "owner_id": 1}]
        if method == "getAllUsers":
            return [{"id": 1, "username": "u", "name": "User"}]
        return []

    monkeypatch.setattr(api, "_call", fake_call)
    api._reset_cache()

    with api.use_scoped_env(url="http://profile-a.invalid:8080", token="tok-a"):
        res_a = api.board(refresh=False)
    with api.use_scoped_env(url="http://profile-b.invalid:8080", token="tok-b"):
        res_b = api.board(refresh=False)

    assert res_a["projects"][0]["name"] == "Proj-tok-a"
    assert res_b["projects"][0]["name"] == "Proj-tok-b"
    assert ("getAllProjects", "http://profile-a.invalid:8080", "tok-a") in seen
    assert ("getAllProjects", "http://profile-b.invalid:8080", "tok-b") in seen
    # Outside the context manager, no credentials leak back into the process env.
    assert api._url() == ""
    assert api._token() == ""
