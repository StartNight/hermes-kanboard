"""Route tests for the v2 API: overview, swimlane board, task detail, cache, folding.

Everything upstream is faked through ``plugin_api._call``; no test opens a
socket. The fake mirrors the shape a real Kanboard 1.2.58 returns:
``getBoard`` -> list of swimlanes -> ``columns`` -> ``tasks`` (closed cards kept,
``is_active == 0``), ``getTask`` without subtask counters, ``getAllComments``
possibly empty.
"""
from __future__ import annotations

import threading
import time

import pytest

PREFIX = "/api/plugins/kanboard"


def _column(cid, title, position, across, tasks, nb_open=0, limit=0):
    """A board column as Kanboard's getBoard returns it.

    ``across`` is ``nb_visible_tasks_across_swimlane`` (closed cards included),
    ``nb_open`` is ``nb_open_tasks`` (open cards only, across all swimlanes) —
    the two deliberately differ so tests can tell which one the API reads.
    """
    return {
        "id": cid,
        "title": title,
        "position": position,
        "nb_tasks": len(tasks),
        "nb_open_tasks": nb_open,
        "nb_visible_tasks_across_swimlane": across,
        "task_limit": limit,
        "tasks": tasks,
    }


def _task(
    tid,
    title,
    column_id,
    column_name,
    swimlane_id,
    swimlane_name,
    project_id=1,
    project_name="示例项目 A",
    position=1,
    priority=2,
    color_id="yellow",
    category_name="",
    owner_id=0,
    assignee_name=None,
    is_active=1,
    nb_subtasks=0,
    nb_completed=0,
    time_estimated=None,
    time_spent=None,
    nb_comments=0,
    date_creation=0,
    date_moved=0,
    date_due=0,
):
    return {
        "id": tid,
        "title": title,
        "description": f"{title} 的描述",
        "priority": priority,
        "color_id": color_id,
        "category_id": 3 if category_name else 0,
        "category_name": category_name or None,
        "owner_id": owner_id,
        "assignee_name": assignee_name,
        "column_id": column_id,
        "column_name": column_name,
        "column_position": 1,
        "swimlane_id": swimlane_id,
        "swimlane_name": swimlane_name,
        "project_id": project_id,
        "project_name": project_name,
        "position": position,
        "is_active": is_active,
        "date_creation": date_creation,
        "date_moved": date_moved,
        "date_due": date_due,
        "date_started": 0,
        "date_completed": None if is_active else 1790000000,
        "date_modification": date_creation,
        "time_estimated": time_estimated,
        "time_spent": time_spent,
        "nb_subtasks": nb_subtasks,
        "nb_completed_subtasks": nb_completed,
        "nb_comments": nb_comments,
        "nb_links": 0,
        "nb_files": 0,
        "tags": [],
    }


def _dataset(now):
    day = 86400
    # Project 1: two swimlanes, 5 columns (待办 / 预备 / 进行中 / 完成 / 关闭).
    # Open cards: 5 (68, 69, 70, 75, 77); closed cards: 2 (76 stranded in 进行中,
    # 90 in 关闭). Cross-swimlane counters mirror real Kanboard: nb_open_tasks
    # counts open cards only (待办 2 / 预备 1 / 进行中 1 / 完成 1 / 关闭 0) while
    # nb_visible_tasks_across_swimlane also counts the closed cards.
    p1_lane_default = {
        "id": 10,
        "name": "默认泳道",
        "position": 1,
        "nb_tasks": 0,
        "task_limit": 0,
        "columns": [
            _column(1, "待办", 1, 2, [], nb_open=2),
            _column(2, "预备", 2, 1, [], nb_open=1),
            _column(3, "进行中", 3, 2, [], nb_open=1),
            _column(4, "完成", 4, 1, [], nb_open=1),
            _column(29, "关闭", 5, 1, [], nb_open=0),
        ],
    }
    p1_lane_core = {
        "id": 11,
        "name": "核心功能",
        "position": 2,
        "nb_tasks": 7,
        "task_limit": 0,
        "columns": [
            _column(
                1,
                "待办",
                1,
                2,
                [
                    _task(68, "准备发布页面素材", 1, "待办", 11, "核心功能",
                          position=1, priority=0, color_id="yellow", owner_id=1,
                          assignee_name="Alice", date_creation=int(now) - 40 * day,
                          date_moved=int(now) - 10 * day),
                    _task(69, "第二个待办", 1, "待办", 11, "核心功能",
                          position=2, priority=3, color_id="grey",
                          date_creation=int(now) - 5 * day, date_moved=int(now) - 5 * day),
                ],
                nb_open=2,
            ),
            _column(
                2,
                "预备",
                2,
                1,
                [
                    _task(70, "预备任务", 2, "预备", 11, "核心功能",
                          priority=1, color_id="blue", date_creation=int(now) - 3 * day,
                          date_moved=int(now) - 3 * day),
                ],
                nb_open=1,
            ),
            _column(
                3,
                "进行中",
                3,
                2,
                [
                    _task(75, "实现核心模块", 3, "进行中", 11, "核心功能",
                          priority=0, color_id="yellow", category_name="程序",
                          owner_id=1, assignee_name="Alice", nb_subtasks=3, nb_completed=1,
                          time_estimated=4, time_spent=0, nb_comments=2,
                          date_creation=int(now) - 35 * day,
                          date_moved=int(now) - 35 * day, date_due=int(now) + 2 * day),
                    # closed card still parked in the 进行中 column (Kanboard quirk)
                    _task(76, "已关闭但仍在进行中列", 3, "进行中", 11, "核心功能",
                          is_active=0, color_id="red", date_creation=int(now) - 50 * day,
                          date_moved=int(now) - 50 * day, date_due=int(now) - 3 * day),
                ],
                nb_open=1,
            ),
            _column(
                4,
                "完成",
                4,
                1,
                [
                    _task(77, "完成的任务", 4, "完成", 11, "核心功能",
                          priority=2, color_id="green", date_creation=int(now) - 6 * day,
                          date_moved=int(now) - 1 * day),
                ],
                nb_open=1,
            ),
            _column(
                29,
                "关闭",
                5,
                1,
                [
                    _task(90, "已关闭的任务", 29, "关闭", 11, "核心功能",
                          is_active=0, color_id="grey", date_creation=int(now) - 90 * day,
                          date_moved=int(now) - 60 * day),
                ],
                nb_open=0,
            ),
        ],
    }
    # Project 3 mirrors the live 示例项目 B board: 5 swimlanes,
    # 4 open cards (38, 39, 40, 42) and 2 closed cards (41, 59) stranded in the
    # 💼 company lane. Cross-swimlane nb_open_tasks: 待办 0 / 预备 0 /
    # 进行中 2 / 完成 2; nb_visible_tasks_across_swimlane: 1 / 0 / 3 / 2.
    def _p3_columns(todo_tasks=(), prep_tasks=(), doing_tasks=(), done_tasks=()):
        return [
            _column(9, "待办", 1, 1, list(todo_tasks), nb_open=0),
            _column(10, "预备", 2, 0, list(prep_tasks), nb_open=0),
            _column(11, "进行中", 3, 3, list(doing_tasks), nb_open=2),
            _column(12, "完成", 4, 2, list(done_tasks), nb_open=2),
        ]

    p3_lane_empty = {
        "id": 12,
        "name": "默认泳道",
        "position": 1,
        "nb_tasks": 0,
        "task_limit": 0,
        "columns": _p3_columns(),
    }
    p3_lane_media = {
        "id": 13,
        "name": "内容运营",
        "position": 2,
        "nb_tasks": 1,
        "task_limit": 0,
        "columns": _p3_columns(
            doing_tasks=[
                _task(38, "撰写产品更新日志", 11, "进行中", 13, "内容运营",
                      project_id=3, project_name="示例项目 B",
                      priority=2, color_id="yellow", category_name="运营",
                      date_creation=int(now) - 12 * day, date_moved=int(now) - 12 * day),
            ],
        ),
    }
    p3_lane_admin = {
        "id": 14,
        "name": "运营与事务",
        "position": 3,
        "nb_tasks": 2,
        "task_limit": 0,
        "columns": _p3_columns(
            todo_tasks=[
                _task(41, "归档季度文档", 9, "待办", 14, "运营与事务",
                      project_id=3, project_name="示例项目 B",
                      is_active=0, priority=2, color_id="blue"),
            ],
            doing_tasks=[
                _task(59, "已关闭但仍在进行中列", 11, "进行中", 14, "运营与事务",
                      project_id=3, project_name="示例项目 B",
                      is_active=0, priority=2, color_id="red"),
            ],
        ),
    }
    p3_lane_tools = {
        "id": 15,
        "name": "工程效率",
        "position": 4,
        "nb_tasks": 2,
        "task_limit": 0,
        "columns": _p3_columns(
            done_tasks=[
                _task(39, "已完成的工具链任务", 12, "完成", 15, "工程效率",
                      project_id=3, project_name="示例项目 B",
                      position=1, priority=3, color_id="grey"),
                _task(40, "第二个完成的工具链任务", 12, "完成", 15, "工程效率",
                      project_id=3, project_name="示例项目 B",
                      position=2, priority=3, color_id="grey"),
            ],
        ),
    }
    p3_lane_habit = {
        "id": 16,
        "name": "团队复盘",
        "position": 5,
        "nb_tasks": 1,
        "task_limit": 0,
        "columns": _p3_columns(
            doing_tasks=[
                _task(42, "每周复盘", 11, "进行中", 16, "团队复盘",
                      project_id=3, project_name="示例项目 B",
                      priority=1, color_id="green"),
            ],
        ),
    }
    return {
        "version": "v1.2.58",
        "projects": [
            {"id": 1, "name": "示例项目 A", "owner_id": 1, "description": "示例核心产品"},
            {"id": 3, "name": "示例项目 B", "owner_id": 1, "description": "示例日常待办"},
            {"id": 99, "name": "【空】空项目", "owner_id": 0, "description": ""},
        ],
        "users": [{"id": 1, "username": "admin", "name": "Alice"}],
        "overdue": [{"id": 76, "project_id": 1}],
        # Deliberately out of position order to exercise swimlane sorting.
        "boards": {
            1: [p1_lane_default, p1_lane_core],
            3: [p3_lane_admin, p3_lane_tools, p3_lane_empty, p3_lane_habit, p3_lane_media],
            99: [],
        },
        "tasks": {
            75: {
                "id": 75,
                "title": "实现核心模块",
                "description": "完成接口设计、状态流转与单元测试",
                "priority": 0,
                "color_id": "yellow",
                "category_id": 3,
                "project_id": 1,
                "column_id": 3,
                "swimlane_id": 11,
                "owner_id": 1,
                "creator_id": 1,
                "is_active": 1,
                "position": 2,
                "date_creation": int(now) - 35 * 86400,
                "date_moved": int(now) - 35 * 86400,
                "date_started": 0,
                "date_due": 0,
                "date_completed": None,
                "date_modification": int(now) - 35 * 86400,
                "time_estimated": 4,
                "time_spent": 0,
                # getTask really does not carry these three:
                # nb_subtasks / nb_completed_subtasks / nb_comments
                "reference": "",
                "url": "http://localhost/task/75",
            },
            38: {
                "id": 38,
                "title": "撰写产品更新日志",
                "description": "整理版本变更与演示截图",
                "priority": 2,
                "color_id": "yellow",
                "category_id": 11,
                "project_id": 3,
                "column_id": 11,
                "swimlane_id": 13,
                "owner_id": 0,
                "creator_id": 0,
                "is_active": 1,
                "position": 1,
                "date_creation": int(now) - 12 * 86400,
                "date_moved": int(now) - 12 * 86400,
                "date_started": 0,
                "date_due": 0,
                "date_completed": None,
                "date_modification": int(now) - 12 * 86400,
                "time_estimated": None,
                "time_spent": None,
                "reference": "",
                "url": "http://localhost/task/38",
            },
        },
        "comments": {
            75: [
                {
                    "id": 2,
                    "comment": "第二条评论",
                    "task_id": 75,
                    "user_id": 1,
                    "date_creation": int(now) - 3600,
                },
                {
                    "id": 1,
                    "comment": "第一条评论",
                    "task_id": 75,
                    "user_id": 9,
                    "date_creation": int(now) - 7200,
                },
            ],
            38: [],
        },
        "columns": {
            1: [
                {"id": 1, "title": "待办", "position": 1},
                {"id": 2, "title": "预备", "position": 2},
                {"id": 3, "title": "进行中", "position": 3},
                {"id": 4, "title": "完成", "position": 4},
                {"id": 29, "title": "关闭", "position": 5},
            ],
            3: [
                {"id": 9, "title": "待办", "position": 1},
                {"id": 10, "title": "预备", "position": 2},
                {"id": 11, "title": "进行中", "position": 3},
                {"id": 12, "title": "完成", "position": 4},
            ],
        },
        "swimlanes": {
            1: [
                {"id": 10, "name": "默认泳道", "position": 1},
                {"id": 11, "name": "核心功能", "position": 2},
            ],
            3: [
                {"id": 12, "name": "默认泳道", "position": 1},
                {"id": 13, "name": "内容运营", "position": 2},
                {"id": 14, "name": "运营与事务", "position": 3},
                {"id": 15, "name": "工程效率", "position": 4},
                {"id": 16, "name": "团队复盘", "position": 5},
            ],
        },
        "categories": {
            1: [{"id": 3, "name": "程序", "project_id": 1}],
            3: [{"id": 11, "name": "运营", "project_id": 3}],
        },
    }


class FakeUpstream:
    def __init__(self, data, failing_methods=None):
        self.data = data
        self.failing_methods = set(failing_methods or [])
        self.calls = []
        self.lock = threading.Lock()

    def __call__(self, method, params=None, timeout=None):
        with self.lock:
            self.calls.append((method, dict(params or {})))
        if method in self.failing_methods:
            import kanboard_plugin_api as api_module  # loaded by the `api` fixture

            raise api_module.KanboardError("Kanboard 不可达：connection refused")
        if method == "getVersion":
            return self.data["version"]
        if method == "getAllProjects":
            return self.data["projects"]
        if method == "getAllUsers":
            return self.data["users"]
        if method == "getOverdueTasks":
            return self.data["overdue"]
        if method == "getBoard":
            return self.data["boards"].get(params["project_id"], [])
        if method == "getTask":
            return self.data["tasks"].get(params["task_id"])
        if method == "getAllComments":
            return self.data["comments"].get(params["task_id"], [])
        if method == "getColumns":
            return self.data["columns"].get(params["project_id"], [])
        if method == "getActiveSwimlanes":
            return self.data["swimlanes"].get(params["project_id"], [])
        if method == "getAllCategories":
            return self.data["categories"].get(params["project_id"], [])
        if method == "getAllSubtasks":
            return self.data.get("subtasks", {}).get(params["task_id"], [])
        if method in ("getTaskTags", "getExternalTaskLinkTypes"):
            return {}
        if method in (
            "getTagsByProject",
            "getAllTags",
            "getAllTaskFiles",
            "getAllTaskLinks",
            "getAllLinks",
            "getAllExternalTaskLinks",
        ):
            return []
        if method == "createTask":
            return 201
        if method == "createComment":
            return 301
        if method == "createSubtask":
            return 401
        if method in (
            "updateTask",
            "moveTaskPosition",
            "closeTask",
            "openTask",
            "removeTask",
            "updateComment",
            "removeComment",
            "updateSubtask",
            "removeSubtask",
        ):
            return True
        raise AssertionError(f"unexpected RPC method {method}")

    def method_count(self, method):
        with self.lock:
            return sum(1 for m, _p in self.calls if m == method)

    def methods(self):
        with self.lock:
            return [m for m, _p in self.calls]

    @property
    def total(self):
        with self.lock:
            return len(self.calls)


@pytest.fixture()
def now():
    return time.time()


@pytest.fixture()
def client(api, dashboard_services):
    from fastapi.testclient import TestClient
    from conftest import make_test_app

    app = make_test_app(
        api,
        dashboard_services,
        prefix=PREFIX,
        desktop_principal={"purpose": "native-http", "profile_id": "default"},
    )
    return TestClient(app)


@pytest.fixture()
def upstream(api, monkeypatch, now):
    fake = FakeUpstream(_dataset(now))
    monkeypatch.setattr(api, "_call", fake)
    return fake


# ---------------------------------------------------------------------------
# /health
# ---------------------------------------------------------------------------


def test_health_ok(client, upstream):
    resp = client.get(PREFIX + "/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert body["kanboard_version"] == "v1.2.58"
    assert body["url"] == "http://kanboard.invalid:8080"
    assert upstream.method_count("getVersion") == 1


def test_health_unreachable_is_200_ok_false(client, upstream):
    upstream.failing_methods.add("getVersion")
    resp = client.get(PREFIX + "/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert body["error"]


def test_health_missing_config_is_200_ok_false(client, dashboard_services):
    dashboard_services.active.clear()
    resp = client.get(PREFIX + "/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert "KANBOARD_URL" in body["error"]
    assert "KANBOARD_API_TOKEN" in body["error"]
    assert "not configured" in body["error"].lower()
    assert body["missing_env"] == ["KANBOARD_URL", "KANBOARD_API_TOKEN"]


# ---------------------------------------------------------------------------
# GET /board — overview
# ---------------------------------------------------------------------------


def test_overview_summary(client, upstream):
    body = client.get(PREFIX + "/board").json()
    assert body["cached"] is False
    assert isinstance(body["fetched_at"], int)
    # open cards: project 1 -> 5, project 3 -> 4 (closed 41/59 filtered), 99 -> 0
    # closed cards: project 1 -> 2, project 3 -> 2
    assert body["summary"] == {
        "projects": 3,
        "open_tasks": 9,
        "in_progress": 3,
        "overdue": 1,
        "closed": 4,
    }
    assert body["me"] == {"id": 1, "name": "Alice"}


def test_overview_projects_sorted_by_name(client, upstream):
    body = client.get(PREFIX + "/board").json()
    names = [row["name"] for row in body["projects"]]
    assert names == sorted(names)


def test_overview_project_rows_have_five_column_counters(client, upstream):
    rows = {row["id"]: row for row in client.get(PREFIX + "/board").json()["projects"]}

    p1 = rows[1]
    assert p1["name"] == "示例项目 A"
    assert p1["owner_name"] == "Alice"
    assert p1["description"] == "示例核心产品"
    assert p1["task_count"] == 5
    assert p1["closed_count"] == 2
    assert p1["in_progress_count"] == 1
    assert p1["overdue_count"] == 1
    # open cards per column + closed cards in the 关闭 bucket
    assert [(c["title"], c["count"]) for c in p1["columns"]] == [
        ("待办", 2),
        ("预备", 1),
        ("进行中", 1),
        ("完成", 1),
        ("关闭", 2),
    ]
    assert [c["id"] for c in p1["columns"]] == [1, 2, 3, 4, 29]

    p3 = rows[3]
    assert p3["owner_name"] == "Alice"
    # project 3 has no closed column: a synthetic English "Closed" bucket collects closed cards 41/59
    assert [(c["title"], c["count"]) for c in p3["columns"]] == [
        ("待办", 0),
        ("预备", 0),
        ("进行中", 2),
        ("完成", 2),
        ("Closed", 2),
    ]
    assert p3["columns"][4]["id"] is None
    assert p3["task_count"] == 4
    assert p3["closed_count"] == 2

    p99 = rows[99]
    assert p99["owner_name"] == "Unassigned"
    assert p99["task_count"] == 0
    # an empty board falls back to the default English Kanboard columns
    assert [c["title"] for c in p99["columns"]] == ["Backlog", "Ready", "Work in progress", "Done", "Closed"]


def test_overview_task_rows_carry_path_and_progress(client, upstream):
    body = client.get(PREFIX + "/board").json()
    rows = {row["id"]: row for row in body["tasks"]}
    assert set(rows) == {68, 69, 70, 75, 77, 38, 39, 40, 42}  # open cards only

    t75 = rows[75]
    assert t75["project_name"] == "示例项目 A"
    assert t75["swimlane_name"] == "核心功能"
    assert t75["column_name"] == "进行中"
    assert t75["category_name"] == "程序"
    assert t75["owner_name"] == "Alice"
    assert t75["is_mine"] is True
    assert t75["priority"] == 0 and t75["priority_label"] == "P0"
    assert t75["time_estimated"] == 4 and t75["time_spent"] == 0
    assert (t75["nb_subtasks"], t75["nb_completed_subtasks"]) == (3, 1)
    assert t75["age_days"] == 35
    assert t75["column_age_days"] == 35
    assert t75["is_overdue"] is False
    assert "description" not in t75  # overview rows stay slim

    t38 = rows[38]
    assert t38["project_name"] == "示例项目 B"
    assert t38["owner_name"] == "Unassigned"
    assert t38["is_mine"] is False
    assert t38["age_days"] == 12

    assert rows[68]["is_overdue"] is False
    assert rows[68]["age_days"] == 40
    assert rows[68]["column_age_days"] == 10
    # sorted by project name, then priority, then id
    keys = [(r["project_name"], r["priority"], r["id"]) for r in body["tasks"]]
    assert keys == sorted(keys)


def test_overview_uses_getboard_only_for_projects(client, upstream):
    client.get(PREFIX + "/board")
    methods = upstream.methods()
    assert methods.count("getAllProjects") == 1
    assert methods.count("getAllUsers") == 1
    assert methods.count("getOverdueTasks") == 1
    # one getBoard per project, no per-project getColumns/getAllTasks fan-out
    assert methods.count("getBoard") == 3
    assert "getColumns" not in methods
    assert "getAllTasks" not in methods
    assert upstream.total == 6


def test_overview_users_block(client, upstream):
    users = {u["id"]: u for u in client.get(PREFIX + "/board").json()["users"]}
    assert users[1]["name"] == "Alice"
    assert users[1]["open_tasks"] == 2  # cards 68 and 75


def test_overview_me_can_be_overridden(api, client, upstream, dashboard_services):
    dashboard_services.active["KANBOARD_USER_ID"] = "42"
    body = client.get(PREFIX + "/board").json()
    # unknown id falls back to the first user instead of returning nobody
    assert body["me"] == {"id": 1, "name": "Alice"}


def test_overview_cache_hit_skips_upstream(client, upstream):
    first = client.get(PREFIX + "/board").json()
    calls_after_first = upstream.total

    second = client.get(PREFIX + "/board").json()
    assert second["cached"] is True
    assert second["summary"] == first["summary"]
    assert upstream.total == calls_after_first


def test_overview_refresh_bypasses_cache(client, upstream):
    client.get(PREFIX + "/board")
    calls_after_first = upstream.total

    refreshed = client.get(PREFIX + "/board?refresh=1").json()
    assert refreshed["cached"] is False
    assert upstream.total == calls_after_first + 6
    assert upstream.method_count("getAllProjects") == 2


def test_overview_cache_expires_after_ttl(client, api, upstream):
    client.get(PREFIX + "/board")
    calls_after_first = upstream.total

    api._CACHE["at"] = time.time() - api.CACHE_TTL - 1
    again = client.get(PREFIX + "/board").json()
    assert again["cached"] is False
    assert upstream.total == calls_after_first + 6


def test_overview_upstream_failure_is_folded(client, upstream):
    upstream.failing_methods.add("getAllProjects")
    resp = client.get(PREFIX + "/board")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert body["error"]
    assert body["detail"]


def test_overview_failure_is_not_cached(client, upstream):
    upstream.failing_methods.add("getAllProjects")
    assert client.get(PREFIX + "/board").json()["ok"] is False

    upstream.failing_methods.clear()
    second = client.get(PREFIX + "/board").json()
    assert second.get("ok") is not False
    assert second["summary"]["projects"] == 3


def test_overview_unexpected_exception_is_folded(client, api, monkeypatch):
    def boom():
        raise RuntimeError("boom")

    monkeypatch.setattr(api, "_build_board", boom)
    resp = client.get(PREFIX + "/board")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert "boom" in body["detail"]


def test_overview_missing_config_is_folded(client, dashboard_services):
    dashboard_services.active.pop("KANBOARD_API_TOKEN", None)
    resp = client.get(PREFIX + "/board")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert "KANBOARD_API_TOKEN" in body["error"]


# ---------------------------------------------------------------------------
# GET /board/{project_id} — swimlane x column matrix
# ---------------------------------------------------------------------------


def test_project_board_swimlanes_and_columns(client, upstream):
    body = client.get(PREFIX + "/board/3").json()
    assert body["cached"] is False
    assert body["id"] == 3
    assert body["name"] == "示例项目 B"
    assert body["owner_name"] == "Alice"
    # swimlanes sorted by position, empty default lane kept
    assert [(s["id"], s["name"]) for s in body["swimlanes"]] == [
        (12, "默认泳道"),
        (13, "内容运营"),
        (14, "运营与事务"),
        (15, "工程效率"),
        (16, "团队复盘"),
    ]
    lanes = {s["id"]: s for s in body["swimlanes"]}

    empty_lane = lanes[12]
    assert empty_lane["task_count"] == 0
    assert all(c["count"] == 0 and c["tasks"] == [] for c in empty_lane["columns"])

    # closed-only swimlane: #41 / #59 are is_active=0 -> nothing appears or counts
    admin_lane = lanes[14]
    assert admin_lane["task_count"] == 0
    assert admin_lane["open_task_count"] == 0
    assert all(c["count"] == 0 and c["tasks"] == [] for c in admin_lane["columns"])

    media_lane = lanes[13]
    assert media_lane["task_count"] == 1
    assert media_lane["open_task_count"] == 1
    assert [(c["title"], c["count"], c["count_across_swimlanes"]) for c in media_lane["columns"]] == [
        ("待办", 0, 0),
        ("预备", 0, 0),
        ("进行中", 1, 2),
        ("完成", 0, 2),
    ]

    all_cards = [t for lane in body["swimlanes"] for c in lane["columns"] for t in c["tasks"]]
    assert {t["id"] for t in all_cards} == {38, 39, 40, 42}
    assert all(t["is_active"] for t in all_cards)


def test_project_board_count_across_swimlanes_uses_nb_open_tasks(client, upstream):
    """Column headers read nb_open_tasks, not nb_visible_tasks_across_swimlane.

    The raw fixture counters differ on purpose: visible 待办=1 / 进行中=3 (closed
    cards included) vs open 待办=0 / 进行中=2. The API must expose the open ones.
    """
    body = client.get(PREFIX + "/board/3").json()
    for lane in body["swimlanes"]:
        columns = {c["title"]: c for c in lane["columns"]}
        assert columns["待办"]["count_across_swimlanes"] == 0
        assert columns["预备"]["count_across_swimlanes"] == 0
        assert columns["进行中"]["count_across_swimlanes"] == 2
        assert columns["完成"]["count_across_swimlanes"] == 2


def test_project_board_card_fields(client, now, upstream):
    body = client.get(PREFIX + "/board/1").json()
    lane = [s for s in body["swimlanes"] if s["id"] == 11][0]
    cards = {t["id"]: t for c in lane["columns"] for t in c["tasks"]}

    t75 = cards[75]
    assert t75["title"] == "实现核心模块"
    assert t75["priority"] == 0 and t75["priority_label"] == "P0"
    assert t75["category_name"] == "程序"
    assert t75["color_id"] == "yellow"
    assert t75["owner_name"] == "Alice"
    assert t75["assignee_name"] == "Alice"
    assert t75["swimlane_name"] == "核心功能"
    assert t75["column_name"] == "进行中"
    assert (t75["nb_subtasks"], t75["nb_completed_subtasks"]) == (3, 1)
    assert t75["time_estimated"] == 4 and t75["time_spent"] == 0
    assert t75["nb_comments"] == 2
    assert t75["age_days"] == 35
    assert t75["column_age_days"] == 35
    assert t75["is_overdue"] is False
    assert t75["is_active"] is True

    # closed card #76 parked in the 进行中 column is filtered out entirely
    assert 76 not in cards

    # 待办 cards keep their board order (position asc)
    todo = [c for c in lane["columns"] if c["title"] == "待办"][0]
    assert [t["id"] for t in todo["tasks"]] == [68, 69]
    assert todo["tasks"][0]["owner_name"] == "Alice"
    assert todo["tasks"][1]["owner_name"] == "Unassigned"


def test_project_board_closed_cards_excluded_from_every_count(client, upstream):
    """is_active=0 tasks never show up in tasks / count / task_count."""
    body = client.get(PREFIX + "/board/1").json()
    lane = [s for s in body["swimlanes"] if s["id"] == 11][0]
    assert lane["task_count"] == 5
    assert lane["open_task_count"] == 5

    all_cards = [t for c in lane["columns"] for t in c["tasks"]]
    assert {t["id"] for t in all_cards} == {68, 69, 70, 75, 77}
    assert all(t["is_active"] for t in all_cards)
    assert {t["id"] for t in all_cards}.isdisjoint({76, 90})

    by_title = {c["title"]: c for c in lane["columns"]}
    # closed card #76 in the open 进行中 column does not inflate that column
    assert by_title["进行中"]["count"] == 1
    assert [t["id"] for t in by_title["进行中"]["tasks"]] == [75]
    # the 关闭 column stays, but lists no cards and its header counter is 0
    closed_col = by_title["关闭"]
    assert closed_col["count"] == 0
    assert closed_col["count_across_swimlanes"] == 0
    assert closed_col["tasks"] == []


def test_project_board_empty_project_returns_empty_swimlanes(client, upstream):
    body = client.get(PREFIX + "/board/99").json()
    assert body["id"] == 99
    assert body["name"] == "【空】空项目"
    assert body["owner_name"] == "Unassigned"
    assert body["swimlanes"] == []


def test_project_board_caches_per_project(client, upstream):
    first = client.get(PREFIX + "/board/3").json()
    calls_after_first = upstream.total

    second = client.get(PREFIX + "/board/3").json()
    assert second["cached"] is True
    assert second["name"] == first["name"]
    assert upstream.total == calls_after_first

    # a different project is its own cache entry
    client.get(PREFIX + "/board/1")
    assert upstream.total > calls_after_first

    refreshed = client.get(PREFIX + "/board/3?refresh=1").json()
    assert refreshed["cached"] is False


def test_project_board_cache_expires_after_ttl(client, api, upstream):
    client.get(PREFIX + "/board/3")
    calls_after_first = upstream.total
    api._DETAIL_CACHE["board:3"]["at"] = time.time() - api.CACHE_TTL - 1

    again = client.get(PREFIX + "/board/3").json()
    assert again["cached"] is False
    assert upstream.total > calls_after_first


def test_project_board_unknown_project_is_folded(client, api, upstream):
    resp = client.get(PREFIX + "/board/999")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert "999" in body["error"]
    assert "board:999" not in api._DETAIL_CACHE


def test_project_board_not_found_is_not_cached(client, upstream):
    first = client.get(PREFIX + "/board/999").json()
    assert first["ok"] is False
    # second call still goes upstream (there is nothing to cache but the miss)
    second = client.get(PREFIX + "/board/999").json()
    assert second["ok"] is False
    assert upstream.method_count("getAllProjects") == 2


def test_project_board_upstream_failure_is_folded(client, upstream):
    upstream.failing_methods.add("getAllProjects")
    resp = client.get(PREFIX + "/board/1")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert body["detail"]


def test_project_board_missing_config_is_folded(client, dashboard_services):
    dashboard_services.active.pop("KANBOARD_URL", None)
    resp = client.get(PREFIX + "/board/1")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert "KANBOARD_URL" in body["error"]


def test_project_board_unexpected_exception_is_folded(client, api, monkeypatch):
    def boom(project_id):
        raise RuntimeError("kaboom")

    monkeypatch.setattr(api, "_build_project_board", boom)
    body = client.get(PREFIX + "/board/1").json()
    assert body["ok"] is False
    assert "kaboom" in body["detail"]


# ---------------------------------------------------------------------------
# GET /project/{id} — deprecated v1 alias
# ---------------------------------------------------------------------------


def test_project_alias_matches_board_route(client, upstream):
    first = client.get(PREFIX + "/board/3").json()
    assert first["cached"] is False
    via_alias = client.get(PREFIX + "/project/3").json()
    assert via_alias["id"] == 3
    assert [s["id"] for s in via_alias["swimlanes"]] == [12, 13, 14, 15, 16]
    assert via_alias["cached"] is True  # served from the same board:3 entry


# ---------------------------------------------------------------------------
# GET /task/{task_id} — detail with comments
# ---------------------------------------------------------------------------


def test_task_detail(client, now, upstream):
    resp = client.get(PREFIX + "/task/75")
    assert resp.status_code == 200
    body = resp.json()
    assert body["cached"] is False
    assert body["id"] == 75
    assert body["title"] == "实现核心模块"
    assert body["description"] == "完成接口设计、状态流转与单元测试"
    assert body["priority"] == 0 and body["priority_label"] == "P0"
    assert body["color_id"] == "yellow"
    assert body["category_id"] == 3 and body["category_name"] == "程序"
    assert body["project_id"] == 1
    assert body["project_name"] == "示例项目 A"
    assert body["column_id"] == 3 and body["column_name"] == "进行中"
    assert body["swimlane_id"] == 11 and body["swimlane_name"] == "核心功能"
    assert body["owner_name"] == "Alice"
    assert body["assignee_name"] == "Alice"
    assert body["is_active"] is True
    assert body["date_creation"] == int(now) - 35 * 86400
    assert body["date_moved"] == int(now) - 35 * 86400
    assert body["date_started"] == 0
    assert body["date_due"] == 0
    assert body["time_estimated"] == 4 and body["time_spent"] == 0
    # counters getTask does not return, recovered from the board card
    assert (body["nb_subtasks"], body["nb_completed_subtasks"]) == (3, 1)
    assert body["nb_comments"] == 2
    assert body["age_days"] == 35
    assert body["is_overdue"] is False
    # link rebuilt from KANBOARD_URL, never getTask's http://localhost/ url
    assert body["url"] == "http://kanboard.invalid:8080/task/75"


def test_task_detail_comments_sorted_and_named(client, now, upstream):
    body = client.get(PREFIX + "/task/75").json()
    assert [c["id"] for c in body["comments"]] == [1, 2]
    first, second = body["comments"]
    assert first["text"] == "第一条评论"
    assert first["date_creation"] == int(now) - 7200
    # user 9 is not in getAllUsers -> falls back to Unassigned, user 1 -> Alice
    assert first["user_id"] == 9 and first["user_name"] == "Unassigned"
    assert second["user_name"] == "Alice"


def test_task_detail_without_comments_returns_empty_list(client, upstream):
    body = client.get(PREFIX + "/task/38").json()
    assert body["comments"] == []
    assert body["nb_comments"] == 0
    assert body["category_name"] == "运营"
    assert body["owner_name"] == "Unassigned"
    assert body["column_name"] == "进行中"
    assert body["swimlane_name"] == "内容运营"
    assert body["url"] == "http://kanboard.invalid:8080/task/38"


def test_task_detail_missing_task_is_folded(client, upstream):
    resp = client.get(PREFIX + "/task/999")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert body["error"] == "Task not found"


def test_task_detail_404_is_not_cached(client, upstream):
    client.get(PREFIX + "/task/999")
    client.get(PREFIX + "/task/999")
    assert upstream.method_count("getAllProjects") == 2


def test_task_detail_caches(client, upstream):
    first = client.get(PREFIX + "/task/38").json()
    calls_after_first = upstream.total
    second = client.get(PREFIX + "/task/38").json()
    assert second["cached"] is True
    assert second["title"] == first["title"]
    assert upstream.total == calls_after_first

    refreshed = client.get(PREFIX + "/task/38?refresh=1").json()
    assert refreshed["cached"] is False
    assert upstream.total > calls_after_first


def test_task_detail_upstream_failure_is_folded(client, upstream):
    upstream.failing_methods.add("getTask")
    resp = client.get(PREFIX + "/task/75")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False
    assert body["detail"]


def test_task_detail_missing_config_is_folded(client, dashboard_services):
    dashboard_services.active.pop("KANBOARD_API_TOKEN", None)
    body = client.get(PREFIX + "/task/75").json()
    assert body["ok"] is False
    assert "KANBOARD_API_TOKEN" in body["error"]


def test_task_detail_survives_missing_board_card(client, upstream):
    """A task that is not on the board still resolves its names from getColumns."""
    # drop the project board so the board-card enrichment cannot run
    upstream.data["boards"][1] = []
    body = client.get(PREFIX + "/task/75").json()
    assert body["id"] == 75
    assert body["column_name"] == "进行中"
    assert body["swimlane_name"] == "核心功能"
    assert body["category_name"] == "程序"
    assert body["nb_subtasks"] == 0
    assert len(body["comments"]) == 2


def test_board_and_project_board_include_kanboard_urls(client, upstream):
    overview = client.get(PREFIX + "/board").json()
    assert overview["url"] == "http://kanboard.invalid:8080"
    p1 = next(p for p in overview["projects"] if p["id"] == 1)
    assert p1["url"] == "http://kanboard.invalid:8080/board/1"

    detail = client.get(PREFIX + "/board/1").json()
    assert detail["url"] == "http://kanboard.invalid:8080/board/1"
    assert detail["categories"] == [{"id": 3, "name": "程序"}]
    assert detail["users"] == [{"id": 1, "name": "Alice"}]


def test_task_detail_includes_real_subtasks(client, upstream):
    upstream.data["subtasks"] = {
        75: [
            {"id": 1, "task_id": 75, "title": "拾取装备", "status": 2, "user_id": 1, "position": 1},
            {"id": 2, "task_id": 75, "title": "套装 UI", "status": 0, "user_id": 1, "position": 2},
        ]
    }
    body = client.get(PREFIX + "/task/75").json()
    assert len(body["subtasks"]) == 2
    assert body["subtasks"][0]["status"] == 2
    assert body["nb_subtasks"] == 2
    assert body["nb_completed_subtasks"] == 1


def test_write_task_lifecycle_and_cache_invalidation(client, upstream):
    # warm board cache
    first = client.get(PREFIX + "/board").json()
    assert first["cached"] is False
    assert client.get(PREFIX + "/board").json()["cached"] is True

    # create task
    created = client.post(
        PREFIX + "/tasks",
        json={"project_id": 1, "title": "新任务", "column_id": 1, "swimlane_id": 11, "priority": 2},
    )
    assert created.status_code == 200
    assert created.json() == {"ok": True, "id": 201}
    # cache was invalidated by create
    assert client.get(PREFIX + "/board").json()["cached"] is False

    # update task
    upd = client.patch(PREFIX + "/task/75", json={"title": "实现核心模块 v2", "priority": 1})
    assert upd.json() == {"ok": True, "id": 75}

    # move task
    mv = client.post(
        PREFIX + "/task/75/move",
        json={"project_id": 1, "column_id": 4, "swimlane_id": 11, "position": 1},
    )
    assert mv.json() == {"ok": True, "id": 75}

    # close / open / delete task
    assert client.post(PREFIX + "/task/75/close").json() == {"ok": True, "id": 75}
    assert client.post(PREFIX + "/task/75/open").json() == {"ok": True, "id": 75}
    assert client.delete(PREFIX + "/task/75").json() == {"ok": True, "id": 75}

    # validation & error folding (HTTP 200)
    bad = client.post(PREFIX + "/tasks", json={"project_id": 1, "title": "   "})
    assert bad.status_code == 200
    assert bad.json()["ok"] is False


def test_write_comments_and_subtasks(client, upstream):
    c_new = client.post(PREFIX + "/task/75/comments", json={"content": "新评论"})
    assert c_new.json() == {"ok": True, "id": 301}
    assert client.patch(PREFIX + "/comment/301", json={"content": "编辑后"}).json() == {"ok": True, "id": 301}
    assert client.delete(PREFIX + "/comment/301").json() == {"ok": True, "id": 301}

    s_new = client.post(PREFIX + "/task/75/subtasks", json={"title": "写测试"})
    assert s_new.json() == {"ok": True, "id": 401}
    assert client.patch(PREFIX + "/subtask/401", json={"task_id": 75, "status": 2}).json() == {"ok": True, "id": 401}
    assert client.delete(PREFIX + "/subtask/401").json() == {"ok": True, "id": 401}

    # invalid status folded cleanly
    bad_st = client.patch(PREFIX + "/subtask/401", json={"task_id": 75, "status": 9})
    assert bad_st.status_code == 200
    assert bad_st.json()["ok"] is False

    # upstream error folded cleanly
    upstream.failing_methods.add("moveTaskPosition")
    failed = client.post(
        PREFIX + "/task/75/move",
        json={"project_id": 1, "column_id": 4, "swimlane_id": 11},
    )
    assert failed.status_code == 200
    assert failed.json()["ok"] is False
