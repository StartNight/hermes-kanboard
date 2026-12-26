"""Kanboard plugin backend — mounted at /api/plugins/kanboard/.

Interactive Kanboard backend for Hermes Desktop and Web Dashboard. Communicates
directly with the Kanboard JSON-RPC endpoint (``jsonrpc.php``).

Routes (all plain ``def`` so FastAPI runs blocking I/O in its worker threadpool):

Read routes:
* ``GET /health``               — connectivity probe (``getVersion``)
* ``GET /board``                — dashboard overview: summary, every project with
                                  its 5 column counters, flat open-task list
* ``GET /board/{project_id}``   — one project's swimlanes × columns × cards + metadata
* ``GET /task/{task_id}``       — one task with subtasks, comments, metadata & URL
* ``GET /project/{project_id}`` — deprecated alias of ``/board/{project_id}``

Write routes (all invalidate cache on success and fold errors to HTTP 200):
* ``POST   /tasks``                 — create task (``createTask``)
* ``PATCH  /task/{task_id}``        — update task fields (``updateTask``)
* ``POST   /task/{task_id}/move``   — move column/swimlane/position (``moveTaskPosition``)
* ``POST   /task/{task_id}/close``  — close task (``closeTask``)
* ``POST   /task/{task_id}/open``   — reopen task (``openTask``)
* ``DELETE /task/{task_id}``        — delete task (``removeTask``)
* ``POST   /task/{task_id}/comments``  — add comment (``createComment``)
* ``PATCH  /comment/{comment_id}``     — edit comment (``updateComment``)
* ``DELETE /comment/{comment_id}``     — delete comment (``removeComment``)
* ``POST   /task/{task_id}/subtasks``  — add subtask (``createSubtask``)
* ``PATCH  /subtask/{subtask_id}``     — update/toggle subtask (``updateSubtask``)
* ``DELETE /subtask/{subtask_id}``     — delete subtask (``removeSubtask``)

Design notes (verified against a live Kanboard 1.2.58 instance):

* ``getBoard(project_id)`` is the single source of truth for a project: its top
  level is the list of swimlanes, each with ``columns``, each with ``tasks``,
  ``nb_open_tasks`` (the cross-swimlane counter of open tasks) and
  ``nb_visible_tasks_across_swimlane`` (the same counter but including closed
  cards). It also returns already-closed cards (``is_active == 0``) that still
  sit in an open column — the web board hides those, so the plugin filters
  them out and counts via ``nb_open_tasks`` to stay in sync with the web UI.
* ``getSubtasks`` does not exist on Kanboard's JSON-RPC API (``Method not found``);
  subtask lists are fetched via ``getAllSubtasks``. ``getMe`` / ``getMyDashboard``
  answer 403 for API-token auth, so the "current user" is resolved from
  ``getAllUsers`` (or ``KANBOARD_USER_ID``).
* ``priority`` is 0..3 -> P0..P3. ``time_estimated`` / ``time_spent`` are hours.
  ``date_*`` fields are unix seconds, ``0`` meaning "not set".
* ``getTask`` returns a ``url`` built from Kanboard's own ``application_url``
  (often ``http://localhost/...``), so the real link is rebuilt from the
  configured ``KANBOARD_URL`` instead.

Constraints honoured here:

* Standard library only (``urllib.request``) — no third-party HTTP client.
* No hard-coded credentials: the URL and API token come from ``KANBOARD_URL`` /
  ``KANBOARD_API_TOKEN`` (and the optional ``KANBOARD_USER_ID``).
* Handlers never let an upstream failure escape: every error is folded into
  ``{"ok": false, "error": <human message>, "detail": <technical detail>}`` with
  HTTP 200, so the frontends render an empty state instead of a 500.
* 30 s TTL cache per payload (``?refresh=1`` bypasses it); error payloads are
  never cached.
"""
from __future__ import annotations

import base64
import contextlib
import contextvars
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

try:
    from fastapi import APIRouter, Body

    router: Any = APIRouter()
except ImportError:  # pragma: no cover - only when imported outside the dashboard

    def Body(default: Any = None, **_kwargs: Any) -> Any:  # type: ignore[misc]
        return default

    class _FallbackRouter:
        def _route(self, *_args: Any, **_kwargs: Any):
            def decorator(fn: Any) -> Any:
                return fn

            return decorator

        get = _route
        post = _route
        patch = _route
        put = _route
        delete = _route

    router = _FallbackRouter()

CACHE_TTL = 30.0
RPC_TIMEOUT = 8.0
MAX_WORKERS = 8

# Column titles that count as "in progress" for the board summary.
_IN_PROGRESS_TITLES = ("进行中", "in progress", "doing", "开发中")
# Column titles treated as the closed bucket of a project.
_CLOSED_TITLES = ("关闭", "closed", "close")
# The five counters every project row shows, in display order.
_CANONICAL_COLUMNS = ("待办", "预备", "进行中", "完成", "关闭")
_CLOSED_BUCKET = "关闭"

_PRIORITY_LABELS = {0: "P0", 1: "P1", 2: "P2", 3: "P3"}
_SUBTASK_STATUS_LABELS = {0: "待办", 1: "进行中", 2: "已完成"}
_TASK_COLORS = (
    "yellow",
    "blue",
    "green",
    "purple",
    "red",
    "orange",
    "grey",
    "brown",
    "deep_orange",
    "dark_grey",
    "pink",
    "teal",
    "cyan",
    "lime",
    "light_green",
    "amber",
)

_LOCK = threading.Lock()
_CACHE: Dict[str, Any] = {"at": 0.0, "payload": None, "url": ""}
_DETAIL_CACHE: Dict[str, Dict[str, Any]] = {}
_SCOPED_ENV: contextvars.ContextVar[Optional[Dict[str, str]]] = contextvars.ContextVar(
    "kanboard_scoped_env", default=None
)


class KanboardError(Exception):
    """Upstream Kanboard failure (missing config, HTTP/RPC error, bad payload)."""


@contextlib.contextmanager
def use_scoped_env(
    *,
    url: Optional[str] = None,
    token: Optional[str] = None,
    user_id: Optional[str] = None,
) -> Iterator[None]:
    """Bind per-agent Kanboard credentials for the duration of a tool call."""
    env: Dict[str, str] = {}
    if url is not None:
        env["KANBOARD_URL"] = str(url).strip()
    if token is not None:
        env["KANBOARD_API_TOKEN"] = str(token).strip()
    if user_id is not None:
        env["KANBOARD_USER_ID"] = str(user_id).strip()
    tok = _SCOPED_ENV.set(env)
    try:
        yield
    finally:
        _SCOPED_ENV.reset(tok)


def _get_env(name: str) -> str:
    scoped = _SCOPED_ENV.get()
    if scoped is not None and name in scoped:
        return scoped[name]
    return os.environ.get(name, "").strip()


def _submit(pool: ThreadPoolExecutor, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    """Submit *fn* to *pool* while propagating scoped credential contextvars."""
    ctx = contextvars.copy_context()
    return pool.submit(ctx.run, fn, *args, **kwargs)


def _url() -> str:
    return _get_env("KANBOARD_URL").rstrip("/")


def _token() -> str:
    return _get_env("KANBOARD_API_TOKEN")


def missing_config() -> List[str]:
    """Environment variables the plugin still needs."""
    missing: List[str] = []
    if not _url():
        missing.append("KANBOARD_URL")
    if not _token():
        missing.append("KANBOARD_API_TOKEN")
    return missing


def _as_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _hours(value: Any) -> Optional[Any]:
    """Kanboard time fields are hours (may be null/empty)."""
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return int(number) if number.is_integer() else round(number, 2)


# ---------------------------------------------------------------------------
# Kanboard JSON-RPC client
# ---------------------------------------------------------------------------


def _refresh_stale_opener() -> None:
    """Keep urllib's lazily cached global opener aligned with current proxy settings.

    ``urllib.request.urlopen`` builds ``urllib.request._opener`` on first use and keeps
    its ``ProxyHandler`` forever. In a long-lived host process (e.g. Hermes gateway or
    plugin host) that first called ``urlopen`` while a local proxy was up, later calls
    keep dialling that dead proxy port after the proxy exits or changes port, failing
    with ``Connection refused`` even though ``getproxies()`` no longer returns it.
    """
    opener = getattr(urllib.request, "_opener", None)
    if opener is None:
        return
    proxies = urllib.request.getproxies()
    for handler in getattr(opener, "handlers", ()):
        if isinstance(handler, urllib.request.ProxyHandler):
            if (getattr(handler, "proxies", None) or {}) != proxies:
                urllib.request.install_opener(urllib.request.build_opener())
            return


def _call(method: str, params: Optional[Dict[str, Any]] = None, timeout: float = RPC_TIMEOUT) -> Any:
    """Perform one Kanboard JSON-RPC request; raise :class:`KanboardError` on failure."""
    url = _url()
    token = _token()
    if not url or not token:
        need = " / ".join(missing_config()) or "KANBOARD_URL / KANBOARD_API_TOKEN"
        raise KanboardError(f"Kanboard 未配置：缺少环境变量 {need}")
    if not (url.startswith("http://") or url.startswith("https://")):
        raise KanboardError("KANBOARD_URL 必须以 http:// 或 https:// 开头")
    # Never leak a token through a crash report; the value is only used below.
    auth = base64.b64encode(f"jsonrpc:{token}".encode("utf-8")).decode("ascii")
    payload = {
        "jsonrpc": "2.0",
        "method": method,
        "id": 1,
        "params": params or {},
    }
    request = urllib.request.Request(
        url + "/jsonrpc.php",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Basic {auth}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        _refresh_stale_opener()
        with urllib.request.urlopen(request, timeout=timeout) as response:
            status = _as_int(getattr(response, "status", 200), 200)
            if status != 200:
                raise KanboardError(f"Kanboard HTTP {status}")
            raw = response.read()
    except KanboardError:
        raise
    except urllib.error.HTTPError as exc:
        raise KanboardError(f"Kanboard HTTP {exc.code}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise KanboardError(f"Kanboard 不可达：{exc}") from exc

    try:
        body = json.loads(raw.decode("utf-8", "replace"))
    except (ValueError, AttributeError) as exc:
        raise KanboardError("Kanboard 返回了非 JSON 响应") from exc
    if not isinstance(body, dict):
        raise KanboardError("Kanboard 返回了意外的响应结构")
    if body.get("error"):
        err = body["error"]
        message = err.get("message") if isinstance(err, dict) else str(err)
        raise KanboardError(f"Kanboard RPC 错误：{message}")
    if "result" not in body:
        raise KanboardError("Kanboard RPC 响应缺少 result")
    return body["result"]


def kanboard_rpc(
    method: str, params: Optional[Dict[str, Any]] = None, timeout: float = RPC_TIMEOUT
) -> Any:
    """JSON-RPC call that returns ``None`` on any failure instead of raising."""
    try:
        return _call(method, params, timeout)
    except KanboardError:
        return None


# ---------------------------------------------------------------------------
# Field normalisation
# ---------------------------------------------------------------------------


def _user_name(user_map: Dict[int, Dict[str, Any]], owner_id: Any) -> str:
    user = user_map.get(_as_int(owner_id))
    if isinstance(user, dict):
        name = str(user.get("name") or user.get("username") or "").strip()
        if name:
            return name
    return "未分配"


def _user_map(users: Any) -> Dict[int, Dict[str, Any]]:
    user_map: Dict[int, Dict[str, Any]] = {}
    if isinstance(users, list):
        for user in users:
            if isinstance(user, dict) and "id" in user:
                user_map[_as_int(user.get("id"))] = user
    return user_map


def _current_user(user_map: Dict[int, Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Resolve the "me" of this API token without ``getMe`` (403 in token mode).

    ``KANBOARD_USER_ID`` wins when set; otherwise the first user by id is used —
    on a normal Kanboard install that is the admin account the API token was
    minted from.
    """
    if not user_map:
        return None
    forced = _as_int(_get_env("KANBOARD_USER_ID") or 0)
    chosen: Optional[int] = forced if forced in user_map else None
    if chosen is None:
        chosen = sorted(user_map)[0]
    return {"id": chosen, "name": _user_name(user_map, chosen)}


def _priority_label(priority: Any) -> str:
    value = _as_int(priority)
    return _PRIORITY_LABELS.get(value, f"P{value}")


def _days_since(timestamp: Any, now: float) -> Optional[int]:
    seconds = _as_int(timestamp)
    if seconds <= 0:
        return None
    return max(0, int((now - seconds) // 86400))


def _is_in_progress(title: Any) -> bool:
    lowered = str(title or "").strip().lower()
    return any(key in lowered for key in _IN_PROGRESS_TITLES)


def _is_closed_title(title: Any) -> bool:
    lowered = str(title or "").strip().lower()
    return any(key in lowered for key in _CLOSED_TITLES)


def _owner_name(card: Dict[str, Any], user_map: Dict[int, Dict[str, Any]]) -> str:
    assignee = card.get("assignee_name")
    if isinstance(assignee, str) and assignee.strip():
        return assignee.strip()
    return _user_name(user_map, card.get("owner_id"))


def _card(task: Dict[str, Any], user_map: Dict[int, Dict[str, Any]], now: float) -> Dict[str, Any]:
    """One task card, normalised for the board matrix (V2)."""
    due = _as_int(task.get("date_due"))
    tags = task.get("tags")
    return {
        "id": _as_int(task.get("id")),
        "title": str(task.get("title") or ""),
        "description": str(task.get("description") or ""),
        "priority": _as_int(task.get("priority")),
        "priority_label": _priority_label(task.get("priority")),
        "color_id": str(task.get("color_id") or ""),
        "category_id": _as_int(task.get("category_id")) or None,
        "category_name": str(task.get("category_name") or ""),
        "owner_id": _as_int(task.get("owner_id")),
        "owner_name": _owner_name(task, user_map),
        "assignee_name": task.get("assignee_name"),
        "column_id": _as_int(task.get("column_id")),
        "column_name": str(task.get("column_name") or ""),
        "swimlane_id": _as_int(task.get("swimlane_id")),
        "swimlane_name": str(task.get("swimlane_name") or ""),
        "position": _as_int(task.get("position")),
        "date_creation": _as_int(task.get("date_creation")),
        "date_moved": _as_int(task.get("date_moved")),
        "date_due": due,
        "date_started": _as_int(task.get("date_started")),
        "date_completed": _as_int(task.get("date_completed")),
        "time_estimated": _hours(task.get("time_estimated")),
        "time_spent": _hours(task.get("time_spent")),
        "nb_subtasks": _as_int(task.get("nb_subtasks")),
        "nb_completed_subtasks": _as_int(task.get("nb_completed_subtasks")),
        "nb_comments": _as_int(task.get("nb_comments")),
        "nb_links": _as_int(task.get("nb_links")),
        "nb_files": _as_int(task.get("nb_files")),
        "tags": [str(tag) for tag in tags] if isinstance(tags, list) else [],
        "is_active": _as_int(task.get("is_active"), 1) == 1,
        "is_overdue": bool(due > 0 and due < now),
        "age_days": _days_since(task.get("date_creation"), now),
        "column_age_days": _days_since(task.get("date_moved"), now),
    }


def _task_row(
    card: Dict[str, Any], project_id: int, project_name: str, me_id: Optional[int]
) -> Dict[str, Any]:
    """Slim task row for the overview's task list (no description payload)."""
    return {
        "id": card["id"],
        "title": card["title"],
        "project_id": project_id,
        "project_name": project_name,
        "swimlane_name": card["swimlane_name"],
        "column_name": card["column_name"],
        "category_name": card["category_name"],
        "priority": card["priority"],
        "priority_label": card["priority_label"],
        "color_id": card["color_id"],
        "owner_id": card["owner_id"],
        "owner_name": card["owner_name"],
        "is_mine": bool(me_id is not None and card["owner_id"] == me_id),
        "time_estimated": card["time_estimated"],
        "time_spent": card["time_spent"],
        "nb_subtasks": card["nb_subtasks"],
        "nb_completed_subtasks": card["nb_completed_subtasks"],
        "nb_comments": card["nb_comments"],
        "date_creation": card["date_creation"],
        "date_moved": card["date_moved"],
        "date_due": card["date_due"],
        "is_overdue": card["is_overdue"],
        "age_days": card["age_days"],
        "column_age_days": card["column_age_days"],
        "is_active": card["is_active"],
    }


def _column_meta(swimlanes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Union of the columns of every swimlane, sorted by position (ids unique)."""
    seen: Dict[int, Dict[str, Any]] = {}
    for swimlane in swimlanes:
        for column in swimlane.get("columns") or []:
            if not isinstance(column, dict):
                continue
            cid = _as_int(column.get("id"))
            if cid not in seen:
                seen[cid] = {
                    "id": cid,
                    "title": str(column.get("title") or ""),
                    "position": _as_int(column.get("position")),
                }
    return sorted(seen.values(), key=lambda c: (c["position"], c["id"]))


def _counters(
    columns: List[Dict[str, Any]], cards: List[Tuple[int, Dict[str, Any]]]
) -> Tuple[List[Dict[str, Any]], int, int, int]:
    """Five (or more) column counters for one project.

    ``cards`` is the flattened ``(column_id, raw task)`` list of the board. Open
    cards count towards their own column; closed cards (``is_active == 0``) count
    towards the closed bucket — the project's own ``关闭`` column when it has one,
    a synthetic ``关闭`` bucket otherwise, so every project row can show the same
    five numbers.

    Returns ``(buckets, open_total, in_progress_open, closed_total)``.
    """
    open_by_column: Dict[int, int] = {}
    closed_total = 0
    in_progress_open = 0
    in_progress_columns = {c["id"] for c in columns if _is_in_progress(c["title"])}
    for column_id, task in cards:
        if _as_int(task.get("is_active"), 1) == 1:
            open_by_column[column_id] = open_by_column.get(column_id, 0) + 1
            if column_id in in_progress_columns:
                in_progress_open += 1
        else:
            closed_total += 1

    buckets: List[Dict[str, Any]] = []
    has_closed_bucket = False
    for column in columns:
        if _is_closed_title(column["title"]):
            has_closed_bucket = True
            count = closed_total
        else:
            count = open_by_column.get(column["id"], 0)
        buckets.append({"id": column["id"], "title": column["title"], "count": count})
    if not has_closed_bucket:
        buckets.append({"id": None, "title": _CLOSED_BUCKET, "count": closed_total})
    present = {bucket["title"] for bucket in buckets}
    for title in _CANONICAL_COLUMNS:
        if title not in present:
            buckets.append({"id": None, "title": title, "count": 0})
    order = {title: index for index, title in enumerate(_CANONICAL_COLUMNS)}
    if all(bucket["title"] in order for bucket in buckets):
        buckets.sort(key=lambda bucket: order[bucket["title"]])
    return buckets, sum(open_by_column.values()), in_progress_open, closed_total


# ---------------------------------------------------------------------------
# Overview (V1)
# ---------------------------------------------------------------------------


def _build_board() -> Dict[str, Any]:
    now = time.time()
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        projects_future = _submit(pool, _call, "getAllProjects")
        users_future = _submit(pool, _call, "getAllUsers")
        overdue_future = _submit(pool, _call, "getOverdueTasks")

        projects = projects_future.result()
        if projects is None:
            raise KanboardError("Kanboard 没有返回项目列表")
        users = users_future.result() or []
        overdue = overdue_future.result() or []

        user_map = _user_map(users)
        me = _current_user(user_map)
        me_id = me["id"] if me else None

        overdue_map: Dict[int, int] = {}
        if isinstance(overdue, list):
            for task in overdue:
                if isinstance(task, dict):
                    pid = _as_int(task.get("project_id"))
                    overdue_map[pid] = overdue_map.get(pid, 0) + 1

        boards_futures: Dict[int, Any] = {}
        for project in projects if isinstance(projects, list) else []:
            if not isinstance(project, dict):
                continue
            pid = _as_int(project.get("id"))
            # getBoard carries swimlanes, columns, cards and the cross-swimlane
            # column counters — one call per project instead of three.
            boards_futures[pid] = _submit(pool, kanboard_rpc, "getBoard", {"project_id": pid})

        rows: List[Dict[str, Any]] = []
        task_rows: List[Dict[str, Any]] = []
        total_open = 0
        total_closed = 0
        total_overdue = 0
        total_in_progress = 0

        for project in projects if isinstance(projects, list) else []:
            if not isinstance(project, dict):
                continue
            pid = _as_int(project.get("id"))
            name = str(project.get("name") or f"项目 #{pid}")
            raw_board = boards_futures[pid].result()
            swimlanes = [s for s in raw_board if isinstance(s, dict)] if isinstance(raw_board, list) else []
            columns = _column_meta(swimlanes)

            cards: List[Tuple[int, Dict[str, Any]]] = []
            for swimlane in swimlanes:
                for column in swimlane.get("columns") or []:
                    if not isinstance(column, dict):
                        continue
                    cid = _as_int(column.get("id"))
                    for task in column.get("tasks") or []:
                        if isinstance(task, dict):
                            cards.append((cid, task))

            buckets, open_total, in_progress, closed_total = _counters(columns, cards)
            overdue_count = overdue_map.get(pid, 0)

            rows.append(
                {
                    "id": pid,
                    "name": name,
                    "description": str(project.get("description") or ""),
                    "owner_id": _as_int(project.get("owner_id")),
                    "owner_name": _user_name(user_map, project.get("owner_id")),
                    "task_count": open_total,
                    "closed_count": closed_total,
                    "in_progress_count": in_progress,
                    "overdue_count": overdue_count,
                    "columns": buckets,
                    "url": f"{_url()}/board/{pid}",
                }
            )

            for _cid, task in cards:
                if _as_int(task.get("is_active"), 1) != 1:
                    continue
                task_rows.append(_task_row(_card(task, user_map, now), pid, name, me_id))

            total_open += open_total
            total_closed += closed_total
            total_overdue += overdue_count
            total_in_progress += in_progress

    rows.sort(key=lambda row: row["name"])
    task_rows.sort(key=lambda row: (row["project_name"], row["priority"], row["id"]))
    users_out = [
        {
            "id": uid,
            "name": _user_name(user_map, uid),
            "open_tasks": sum(1 for row in task_rows if row["owner_id"] == uid),
        }
        for uid in sorted(user_map)
    ]

    return {
        "fetched_at": int(now),
        "cached": False,
        "url": _url(),
        "me": me,
        "summary": {
            "projects": len(rows),
            "open_tasks": total_open,
            "in_progress": total_in_progress,
            "overdue": total_overdue,
            "closed": total_closed,
        },
        "projects": rows,
        "tasks": task_rows,
        "users": users_out,
    }


# ---------------------------------------------------------------------------
# Project board (V2): swimlanes x columns x cards
# ---------------------------------------------------------------------------


def _build_project_board(project_id: int) -> Dict[str, Any]:
    now = time.time()
    with ThreadPoolExecutor(max_workers=5) as pool:
        projects_future = _submit(pool, _call, "getAllProjects")
        users_future = _submit(pool, _call, "getAllUsers")
        board_future = _submit(pool, _call, "getBoard", {"project_id": project_id})
        categories_future = _submit(pool, kanboard_rpc, "getAllCategories", {"project_id": project_id})

        projects = projects_future.result()
        if projects is None:
            raise KanboardError("Kanboard 没有返回项目列表")
        users = users_future.result() or []
        raw_board = board_future.result() or []
        categories_raw = categories_future.result() or []

    project: Optional[Dict[str, Any]] = None
    if isinstance(projects, list):
        for item in projects:
            if isinstance(item, dict) and _as_int(item.get("id")) == project_id:
                project = item
                break
    if project is None:
        return {"ok": False, "error": f"项目 #{project_id} 不存在", "detail": "project not found"}

    user_map = _user_map(users)
    swimlanes_raw = [s for s in raw_board if isinstance(s, dict)] if isinstance(raw_board, list) else []
    swimlanes_raw.sort(key=lambda s: (_as_int(s.get("position")), _as_int(s.get("id"))))

    swimlanes_out: List[Dict[str, Any]] = []
    for swimlane in swimlanes_raw:
        columns_raw = [c for c in swimlane.get("columns") or [] if isinstance(c, dict)]
        columns_raw.sort(key=lambda c: (_as_int(c.get("position")), _as_int(c.get("id"))))
        columns_out: List[Dict[str, Any]] = []
        cards_in_swimlane = 0
        open_in_swimlane = 0
        for column in columns_raw:
            tasks_raw = [t for t in column.get("tasks") or [] if isinstance(t, dict)]
            tasks_raw.sort(key=lambda t: (_as_int(t.get("position")), _as_int(t.get("id"))))
            # The Kanboard web board only shows open tasks, but getBoard still
            # returns closed cards (is_active == 0) stranded in open columns.
            # Drop them so tasks / count / task_count match the web UI.
            cards = [
                _card(task, user_map, now)
                for task in tasks_raw
                if _as_int(task.get("is_active"), 1) == 1
            ]
            cards_in_swimlane += len(cards)
            open_in_swimlane += len(cards)
            columns_out.append(
                {
                    "id": _as_int(column.get("id")),
                    "title": str(column.get("title") or ""),
                    "position": _as_int(column.get("position")),
                    "count": len(cards),
                    # nb_open_tasks — open tasks in this column across every
                    # swimlane (matches the counter the web board displays).
                    "count_across_swimlanes": _as_int(column.get("nb_open_tasks")),
                    "task_limit": _as_int(column.get("task_limit")),
                    "tasks": cards,
                }
            )
        swimlanes_out.append(
            {
                "id": _as_int(swimlane.get("id")),
                "name": str(swimlane.get("name") or ""),
                "position": _as_int(swimlane.get("position")),
                "task_count": cards_in_swimlane,
                "open_task_count": open_in_swimlane,
                "task_limit": _as_int(swimlane.get("task_limit")),
                "columns": columns_out,
            }
        )

    categories_out = [
        {"id": _as_int(c.get("id")), "name": str(c.get("name") or "")}
        for c in (categories_raw if isinstance(categories_raw, list) else [])
        if isinstance(c, dict) and _as_int(c.get("id"))
    ]
    categories_out.sort(key=lambda item: (item["name"], item["id"]))
    users_out = [{"id": uid, "name": _user_name(user_map, uid)} for uid in sorted(user_map)]

    return {
        "fetched_at": int(now),
        "cached": False,
        "id": project_id,
        "name": str(project.get("name") or f"项目 #{project_id}"),
        "description": str(project.get("description") or ""),
        "owner_id": _as_int(project.get("owner_id")),
        "owner_name": _user_name(user_map, project.get("owner_id")),
        "url": f"{_url()}/board/{project_id}",
        "me": _current_user(user_map),
        "categories": categories_out,
        "users": users_out,
        "colors": list(_TASK_COLORS),
        "swimlanes": swimlanes_out,
    }


# ---------------------------------------------------------------------------
# Task detail (V4)
# ---------------------------------------------------------------------------


def _comments_payload(comments: Any, user_map: Dict[int, Dict[str, Any]]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for comment in comments if isinstance(comments, list) else []:
        if not isinstance(comment, dict):
            continue
        user_id = _as_int(comment.get("user_id"))
        text = comment.get("comment")
        if text is None:
            text = comment.get("text")
        author = str(comment.get("name") or comment.get("username") or "").strip()
        rows.append(
            {
                "id": _as_int(comment.get("id")),
                "text": str(text or ""),
                "date_creation": _as_int(comment.get("date_creation")),
                "user_id": user_id,
                "user_name": author or (_user_name(user_map, user_id) if user_id else "未分配"),
            }
        )
    rows.sort(key=lambda row: (row["date_creation"], row["id"]))
    return rows


def _subtasks_payload(subtasks: Any, user_map: Dict[int, Dict[str, Any]]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for item in subtasks if isinstance(subtasks, list) else []:
        if not isinstance(item, dict):
            continue
        user_id = _as_int(item.get("user_id"))
        status = _as_int(item.get("status"))
        author = str(item.get("name") or item.get("username") or "").strip()
        rows.append(
            {
                "id": _as_int(item.get("id")),
                "task_id": _as_int(item.get("task_id")),
                "title": str(item.get("title") or ""),
                "status": status,
                "status_label": _SUBTASK_STATUS_LABELS.get(status, str(item.get("status_name") or "")),
                "user_id": user_id,
                "user_name": author or (_user_name(user_map, user_id) if user_id else "未分配"),
                "time_estimated": _hours(item.get("time_estimated")),
                "time_spent": _hours(item.get("time_spent")),
                "position": _as_int(item.get("position")),
            }
        )
    rows.sort(key=lambda row: (row["position"], row["id"]))
    return rows


def _normalize_tags(raw: Any) -> List[str]:
    """Kanboard's getTaskTags returns ``{tag_id: tag_name}`` (dict) or a list."""
    out: List[str] = []
    if isinstance(raw, dict):
        for val in raw.values():
            name = str(val or "").strip()
            if name and name not in out:
                out.append(name)
    elif isinstance(raw, list):
        for item in raw:
            if isinstance(item, dict):
                name = str(item.get("name") or "").strip()
            else:
                name = str(item or "").strip()
            if name and name not in out:
                out.append(name)
    return out


def _files_payload(files: Any, user_map: Dict[int, Dict[str, Any]]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for item in files if isinstance(files, list) else []:
        if not isinstance(item, dict):
            continue
        fid = _as_int(item.get("id"))
        if not fid:
            continue
        uid = _as_int(item.get("user_id"))
        author = str(item.get("user_name") or item.get("username") or "").strip()
        rows.append(
            {
                "id": fid,
                "name": str(item.get("name") or f"file-{fid}"),
                "is_image": bool(_as_int(item.get("is_image"))),
                "size": _as_int(item.get("size")),
                "date": _as_int(item.get("date")),
                "user_id": uid,
                "user_name": author or (_user_name(user_map, uid) if uid else "未分配"),
            }
        )
    rows.sort(key=lambda r: (r["date"], r["id"]))
    return rows


def _task_links_payload(links: Any) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for item in links if isinstance(links, list) else []:
        if not isinstance(item, dict):
            continue
        lid = _as_int(item.get("id"))
        if not lid:
            continue
        rows.append(
            {
                "id": lid,
                "task_id": _as_int(item.get("task_id")),
                "opposite_task_id": _as_int(item.get("opposite_task_id") or item.get("task_id")),
                "link_id": _as_int(item.get("link_id")),
                "label": str(item.get("label") or ""),
                "title": str(item.get("title") or ""),
                "is_active": _as_int(item.get("is_active"), 1) == 1,
                "column_title": str(item.get("column_title") or ""),
                "project_id": _as_int(item.get("project_id")),
            }
        )
    return rows


def _external_links_payload(links: Any) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for item in links if isinstance(links, list) else []:
        if not isinstance(item, dict):
            continue
        lid = _as_int(item.get("id"))
        if not lid:
            continue
        rows.append(
            {
                "id": lid,
                "title": str(item.get("title") or item.get("url") or ""),
                "url": str(item.get("url") or ""),
                "link_type": str(item.get("link_type") or item.get("type") or "weblink"),
                "dependency": str(item.get("dependency") or "related"),
                "date_creation": _as_int(item.get("date_creation")),
            }
        )
    return rows


def _build_task(task_id: int) -> Dict[str, Any]:
    now = time.time()
    with ThreadPoolExecutor(max_workers=8) as pool:
        task_future = _submit(pool, _call, "getTask", {"task_id": task_id})
        comments_future = _submit(pool, kanboard_rpc, "getAllComments", {"task_id": task_id})
        subtasks_future = _submit(pool, kanboard_rpc, "getAllSubtasks", {"task_id": task_id})
        tags_future = _submit(pool, kanboard_rpc, "getTaskTags", {"task_id": task_id})
        files_future = _submit(pool, kanboard_rpc, "getAllTaskFiles", {"task_id": task_id})
        links_future = _submit(pool, kanboard_rpc, "getAllTaskLinks", {"task_id": task_id})
        ext_links_future = _submit(pool, kanboard_rpc, "getAllExternalTaskLinks", {"task_id": task_id})
        users_future = _submit(pool, _call, "getAllUsers")
        projects_future = _submit(pool, _call, "getAllProjects")

        task = task_future.result()
        comments = comments_future.result() or []
        subtasks = subtasks_future.result() or []
        raw_tags = tags_future.result()
        raw_files = files_future.result() or []
        raw_links = links_future.result() or []
        raw_ext_links = ext_links_future.result() or []
        users = users_future.result() or []
        projects = projects_future.result() or []

    if not isinstance(task, dict):
        return {"ok": False, "error": "任务不存在", "detail": f"task #{task_id} not found"}

    user_map = _user_map(users)
    project_id = _as_int(task.get("project_id"))

    project_name = ""
    projects_meta: List[Dict[str, Any]] = []
    if isinstance(projects, list):
        for project in projects:
            if not isinstance(project, dict):
                continue
            pid = _as_int(project.get("id"))
            pname = str(project.get("name") or f"项目 #{pid}")
            if pid == project_id:
                project_name = pname
            if pid:
                projects_meta.append({"id": pid, "name": pname})
    projects_meta.sort(key=lambda item: (item["name"], item["id"]))

    # Column / swimlane / category / tag / link-type metadata.
    with ThreadPoolExecutor(max_workers=8) as pool:
        board_future = _submit(pool, kanboard_rpc, "getBoard", {"project_id": project_id})
        columns_future = _submit(pool, kanboard_rpc, "getColumns", {"project_id": project_id})
        swimlanes_future = _submit(pool, kanboard_rpc, "getActiveSwimlanes", {"project_id": project_id})
        categories_future = _submit(pool, kanboard_rpc, "getAllCategories", {"project_id": project_id})
        proj_tags_future = _submit(pool, kanboard_rpc, "getTagsByProject", {"project_id": project_id})
        all_tags_future = _submit(pool, kanboard_rpc, "getAllTags")
        link_types_future = _submit(pool, kanboard_rpc, "getAllLinks")
        ext_types_future = _submit(pool, kanboard_rpc, "getExternalTaskLinkTypes")
        board = board_future.result() or []
        columns = columns_future.result() or []
        swimlanes = swimlanes_future.result() or []
        categories = categories_future.result() or []
        proj_tags_raw = proj_tags_future.result() or []
        all_tags_raw = all_tags_future.result() or []
        link_types_raw = link_types_future.result() or []
        ext_types_raw = ext_types_future.result() or {}

    board_card: Dict[str, Any] = {}
    if isinstance(board, list):
        for lane in board:
            if not isinstance(lane, dict):
                continue
            for column in lane.get("columns") or []:
                if not isinstance(column, dict):
                    continue
                for raw in column.get("tasks") or []:
                    if isinstance(raw, dict) and _as_int(raw.get("id")) == _as_int(task.get("id")):
                        board_card = raw
                        break
                if board_card:
                    break
            if board_card:
                break

    def _name_of(rows: Any, row_id: Any) -> str:
        wanted = _as_int(row_id)
        if not wanted or not isinstance(rows, list):
            return ""
        for row in rows:
            if isinstance(row, dict) and _as_int(row.get("id")) == wanted:
                return str(row.get("name") or row.get("title") or "")
        return ""

    card = _card(task, user_map, now)
    comment_rows = _comments_payload(comments, user_map)
    subtask_rows = _subtasks_payload(subtasks, user_map)
    tag_list = _normalize_tags(raw_tags) or card["tags"]
    file_rows = _files_payload(raw_files, user_map)
    link_rows = _task_links_payload(raw_links)
    ext_link_rows = _external_links_payload(raw_ext_links)
    available_tags = sorted(set(_normalize_tags(proj_tags_raw) + _normalize_tags(all_tags_raw) + tag_list))
    link_types_meta = [
        {
            "id": _as_int(lt.get("id")),
            "label": str(lt.get("label") or ""),
            "opposite_id": _as_int(lt.get("opposite_id")),
        }
        for lt in (link_types_raw if isinstance(link_types_raw, list) else [])
        if isinstance(lt, dict) and _as_int(lt.get("id"))
    ]
    ext_link_types_meta = (
        [{"id": str(k), "label": str(v)} for k, v in ext_types_raw.items()]
        if isinstance(ext_types_raw, dict)
        else []
    )

    # getTask omits nb_subtasks / nb_completed_subtasks / nb_comments and the
    # assignee name; the board card for the same task carries them.
    if board_card:
        card["nb_subtasks"] = _as_int(board_card.get("nb_subtasks"))
        card["nb_completed_subtasks"] = _as_int(board_card.get("nb_completed_subtasks"))
        card["nb_comments"] = max(card["nb_comments"], _as_int(board_card.get("nb_comments")))
        if not card["assignee_name"] and board_card.get("assignee_name"):
            card["assignee_name"] = board_card.get("assignee_name")
            card["owner_name"] = _owner_name(board_card, user_map)
        if board_card.get("category_name"):
            card["category_name"] = str(board_card.get("category_name"))
        if board_card.get("column_name"):
            card["column_name"] = str(board_card.get("column_name"))
        if board_card.get("swimlane_name"):
            card["swimlane_name"] = str(board_card.get("swimlane_name"))
    if subtask_rows:
        card["nb_subtasks"] = len(subtask_rows)
        card["nb_completed_subtasks"] = sum(1 for row in subtask_rows if row["status"] == 2)
    card["nb_comments"] = max(card["nb_comments"], len(comment_rows))
    card["nb_files"] = max(card["nb_files"], len(file_rows))
    card["nb_links"] = max(card["nb_links"], len(link_rows) + len(ext_link_rows))

    columns_meta = [
        {
            "id": _as_int(col.get("id")),
            "title": str(col.get("title") or ""),
            "position": _as_int(col.get("position")),
        }
        for col in (columns if isinstance(columns, list) else [])
        if isinstance(col, dict) and _as_int(col.get("id"))
    ]
    columns_meta.sort(key=lambda item: (item["position"], item["id"]))
    swimlanes_meta = [
        {
            "id": _as_int(lane.get("id")),
            "name": str(lane.get("name") or ""),
            "position": _as_int(lane.get("position")),
        }
        for lane in (swimlanes if isinstance(swimlanes, list) else [])
        if isinstance(lane, dict) and _as_int(lane.get("id"))
    ]
    swimlanes_meta.sort(key=lambda item: (item["position"], item["id"]))
    categories_meta = [
        {"id": _as_int(cat.get("id")), "name": str(cat.get("name") or "")}
        for cat in (categories if isinstance(categories, list) else [])
        if isinstance(cat, dict) and _as_int(cat.get("id"))
    ]
    categories_meta.sort(key=lambda item: (item["name"], item["id"]))
    users_meta = [{"id": uid, "name": _user_name(user_map, uid)} for uid in sorted(user_map)]

    return {
        "fetched_at": int(now),
        "cached": False,
        "id": card["id"],
        "title": card["title"],
        "description": card["description"],
        "priority": card["priority"],
        "priority_label": card["priority_label"],
        "color_id": card["color_id"],
        "category_id": card["category_id"],
        "category_name": card["category_name"] or _name_of(categories, task.get("category_id")),
        "project_id": project_id,
        "project_name": project_name,
        "column_id": card["column_id"],
        "column_name": card["column_name"] or _name_of(columns, task.get("column_id")),
        "swimlane_id": card["swimlane_id"],
        "swimlane_name": card["swimlane_name"] or _name_of(swimlanes, task.get("swimlane_id")),
        "owner_id": card["owner_id"],
        "owner_name": card["owner_name"],
        "assignee_name": card["assignee_name"],
        "creator_id": _as_int(task.get("creator_id")),
        "reference": str(task.get("reference") or ""),
        "is_active": card["is_active"],
        "is_overdue": card["is_overdue"],
        "date_creation": card["date_creation"],
        "date_moved": card["date_moved"],
        "date_started": card["date_started"],
        "date_due": card["date_due"],
        "date_completed": card["date_completed"],
        "date_modification": _as_int(task.get("date_modification")),
        "time_estimated": card["time_estimated"],
        "time_spent": card["time_spent"],
        "nb_subtasks": card["nb_subtasks"],
        "nb_completed_subtasks": card["nb_completed_subtasks"],
        "nb_comments": card["nb_comments"],
        "nb_files": card["nb_files"],
        "nb_links": card["nb_links"],
        "tags": tag_list,
        "available_tags": available_tags,
        "age_days": card["age_days"],
        "column_age_days": card["column_age_days"],
        "subtasks": subtask_rows,
        "comments": comment_rows,
        "files": file_rows,
        "links": link_rows,
        "link_types": link_types_meta,
        "external_links": ext_link_rows,
        "external_link_types": ext_link_types_meta,
        "columns": columns_meta,
        "swimlanes": swimlanes_meta,
        "categories": categories_meta,
        "users": users_meta,
        "projects": projects_meta,
        "colors": list(_TASK_COLORS),
        "me": _current_user(user_map),
        # getTask's own ``url`` is built from Kanboard's application_url (often
        # http://localhost/...), so the link is rebuilt from KANBOARD_URL.
        "url": f"{_url()}/task/{task_id}",
    }


# ---------------------------------------------------------------------------
# Cache
# ---------------------------------------------------------------------------


def _reset_cache() -> None:
    with _LOCK:
        _CACHE["at"] = 0.0
        _CACHE["payload"] = None
        _CACHE["url"] = ""
        _DETAIL_CACHE.clear()


def _cached_board(refresh: bool = False) -> Dict[str, Any]:
    now = time.time()
    cur_url = _url()
    with _LOCK:
        payload = _CACHE.get("payload")
        if (
            not refresh
            and payload is not None
            and _CACHE.get("url") == cur_url
            and (now - float(_CACHE.get("at") or 0.0)) < CACHE_TTL
        ):
            hit = dict(payload)
            hit["cached"] = True
            return hit
    fresh = _build_board()
    with _LOCK:
        _CACHE["at"] = time.time()
        _CACHE["payload"] = fresh
        _CACHE["url"] = cur_url
    return fresh


def _cached_detail(key: str, builder: Callable[[], Dict[str, Any]], refresh: bool = False) -> Dict[str, Any]:
    """30 s TTL cache for one /board/{id} or /task/{id} payload. Errors are never cached."""
    now = time.time()
    cur_url = _url()
    with _LOCK:
        entry = _DETAIL_CACHE.get(key)
        if (
            entry is not None
            and not refresh
            and entry.get("url") == cur_url
            and (now - float(entry.get("at") or 0.0)) < CACHE_TTL
        ):
            hit = dict(entry["payload"])
            hit["cached"] = True
            return hit
    fresh = builder()
    if fresh.get("ok") is not False:
        with _LOCK:
            _DETAIL_CACHE[key] = {"at": time.time(), "payload": fresh, "url": cur_url}
    return fresh


def _error_payload(error: str, detail: Any = "") -> Dict[str, Any]:
    return {"ok": False, "error": error, "detail": str(detail)}


def _fold(exc: Exception, fallback: str) -> Dict[str, Any]:
    message = str(exc)
    human = "Kanboard 未连接" if "未配置" not in message else message
    return _error_payload(human, message)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@router.get("/health")
def health() -> Dict[str, Any]:
    missing = missing_config()
    if missing:
        return {
            "ok": False,
            "error": (
                "Kanboard 未配置：缺少环境变量 "
                + ", ".join(missing)
                + "。请在 Hermes 环境里设置 KANBOARD_URL（如 http://your-kanboard:8080）"
                "与 KANBOARD_API_TOKEN（Kanboard 设置 → API 里创建）后重启。"
            ),
            "missing_env": missing,
        }
    try:
        version = _call("getVersion")
    except KanboardError as exc:
        return {"ok": False, "error": "Kanboard 不可达", "detail": str(exc)}
    return {"ok": True, "kanboard_version": str(version), "url": _url()}


@router.get("/board")
def board(refresh: bool = False) -> Dict[str, Any]:
    try:
        return _cached_board(refresh=refresh)
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:  # never bubble a 500 to the dashboard
        return _error_payload("Kanboard 看板读取失败", exc)


@router.get("/board/{project_id}")
def project_board(project_id: int, refresh: bool = False) -> Dict[str, Any]:
    try:
        return _cached_detail(
            f"board:{project_id}", lambda: _build_project_board(project_id), refresh=refresh
        )
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:  # never bubble a 500 to the dashboard
        return _error_payload("Kanboard 项目看板读取失败", exc)


@router.get("/project/{project_id}")
def project(project_id: int, refresh: bool = False) -> Dict[str, Any]:
    """Deprecated v1 alias of ``/board/{project_id}`` (kept for old bookmarks)."""
    return project_board(project_id, refresh=refresh)


@router.get("/task/{task_id}")
def task(task_id: int, refresh: bool = False) -> Dict[str, Any]:
    try:
        return _cached_detail(f"task:{task_id}", lambda: _build_task(task_id), refresh=refresh)
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:  # never bubble a 500 to the dashboard
        return _error_payload("Kanboard 任务详情读取失败", exc)


# ---------------------------------------------------------------------------
# Write helpers & routes (invalidate cache on success, fold errors to HTTP 200)
# ---------------------------------------------------------------------------


def _float_or_none(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _default_user_id() -> int:
    try:
        users = _call("getAllUsers") or []
    except KanboardError:
        return 1
    me = _current_user(_user_map(users))
    return _as_int(me.get("id") if me else 1, 1)


@router.post("/tasks")
def create_task(payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        title = str(payload.get("title") or "").strip()
        project_id = _as_int(payload.get("project_id"))
        if not title:
            return _error_payload("任务标题不能为空", "missing title")
        if project_id <= 0:
            return _error_payload("必须指定有效项目", "missing project_id")

        params: Dict[str, Any] = {"project_id": project_id, "title": title}
        if payload.get("description") is not None:
            params["description"] = str(payload.get("description") or "")
        if payload.get("color_id"):
            params["color_id"] = str(payload["color_id"])
        if payload.get("column_id"):
            params["column_id"] = _as_int(payload["column_id"])
        if payload.get("swimlane_id"):
            params["swimlane_id"] = _as_int(payload["swimlane_id"])
        if payload.get("owner_id") is not None and payload.get("owner_id") != "":
            params["owner_id"] = _as_int(payload["owner_id"])
        if payload.get("category_id") is not None and payload.get("category_id") != "":
            params["category_id"] = _as_int(payload["category_id"])
        if payload.get("priority") is not None and payload.get("priority") != "":
            params["priority"] = _as_int(payload["priority"])
        if payload.get("date_due") is not None:
            params["date_due"] = str(payload.get("date_due") or "")
        if payload.get("time_estimated") is not None and payload.get("time_estimated") != "":
            val = _float_or_none(payload["time_estimated"])
            if val is not None:
                params["time_estimated"] = val
        if payload.get("time_spent") is not None and payload.get("time_spent") != "":
            val = _float_or_none(payload["time_spent"])
            if val is not None:
                params["time_spent"] = val

        created = _call("createTask", params)
        if not created:
            return _error_payload("创建任务失败", "Kanboard createTask returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("创建任务失败", exc)


@router.patch("/task/{task_id}")
def update_task(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        params: Dict[str, Any] = {"id": task_id}
        if "title" in payload:
            title = str(payload.get("title") or "").strip()
            if not title:
                return _error_payload("任务标题不能为空", "empty title")
            params["title"] = title
        if "description" in payload:
            params["description"] = str(payload.get("description") or "")
        if "color_id" in payload and payload.get("color_id") is not None:
            params["color_id"] = str(payload["color_id"])
        if "owner_id" in payload:
            params["owner_id"] = _as_int(payload.get("owner_id"))
        if "category_id" in payload:
            params["category_id"] = _as_int(payload.get("category_id"))
        if "priority" in payload:
            params["priority"] = _as_int(payload.get("priority"))
        if "date_due" in payload:
            params["date_due"] = str(payload.get("date_due") or "")
        if "time_estimated" in payload:
            val = _float_or_none(payload.get("time_estimated"))
            params["time_estimated"] = 0 if val is None else val
        if "time_spent" in payload:
            val = _float_or_none(payload.get("time_spent"))
            params["time_spent"] = 0 if val is None else val

        ok = _call("updateTask", params)
        if not ok:
            return _error_payload("更新任务失败", "Kanboard updateTask returned false")
        _reset_cache()
        return {"ok": True, "id": task_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新任务失败", exc)


@router.post("/task/{task_id}/move")
def move_task(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        project_id = _as_int(payload.get("project_id"))
        column_id = _as_int(payload.get("column_id"))
        swimlane_id = _as_int(payload.get("swimlane_id"))
        position = max(1, _as_int(payload.get("position"), 1))
        if project_id <= 0 or column_id <= 0 or swimlane_id <= 0:
            return _error_payload("移动任务缺少项目/列/泳道参数", "missing move targets")

        ok = _call(
            "moveTaskPosition",
            {
                "project_id": project_id,
                "task_id": task_id,
                "column_id": column_id,
                "position": position,
                "swimlane_id": swimlane_id,
            },
        )
        if not ok:
            return _error_payload("移动任务失败", "Kanboard moveTaskPosition returned false")
        _reset_cache()
        return {"ok": True, "id": task_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("移动任务失败", exc)


@router.post("/task/{task_id}/close")
def close_task(task_id: int) -> Dict[str, Any]:
    try:
        ok = _call("closeTask", {"task_id": task_id})
        if not ok:
            return _error_payload("关闭任务失败", "Kanboard closeTask returned false")
        _reset_cache()
        return {"ok": True, "id": task_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("关闭任务失败", exc)


@router.post("/task/{task_id}/open")
def open_task(task_id: int) -> Dict[str, Any]:
    try:
        ok = _call("openTask", {"task_id": task_id})
        if not ok:
            return _error_payload("重新打开任务失败", "Kanboard openTask returned false")
        _reset_cache()
        return {"ok": True, "id": task_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("重新打开任务失败", exc)


@router.delete("/task/{task_id}")
def delete_task(task_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeTask", {"task_id": task_id})
        if not ok:
            return _error_payload("删除任务失败", "Kanboard removeTask returned false")
        _reset_cache()
        return {"ok": True, "id": task_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除任务失败", exc)


@router.post("/task/{task_id}/comments")
def create_comment(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        content = str(payload.get("content") or payload.get("text") or "").strip()
        if not content:
            return _error_payload("评论内容不能为空", "empty comment")
        user_id = _as_int(payload.get("user_id")) or _default_user_id()
        created = _call("createComment", {"task_id": task_id, "user_id": user_id, "content": content})
        if not created:
            return _error_payload("发表评论失败", "Kanboard createComment returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("发表评论失败", exc)


@router.patch("/comment/{comment_id}")
def update_comment(comment_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        content = str(payload.get("content") or payload.get("text") or "").strip()
        if not content:
            return _error_payload("评论内容不能为空", "empty comment")
        ok = _call("updateComment", {"id": comment_id, "content": content})
        if not ok:
            return _error_payload("更新评论失败", "Kanboard updateComment returned false")
        _reset_cache()
        return {"ok": True, "id": comment_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新评论失败", exc)


@router.delete("/comment/{comment_id}")
def delete_comment(comment_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeComment", {"comment_id": comment_id})
        if not ok:
            return _error_payload("删除评论失败", "Kanboard removeComment returned false")
        _reset_cache()
        return {"ok": True, "id": comment_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除评论失败", exc)


@router.post("/task/{task_id}/subtasks")
def create_subtask(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        title = str(payload.get("title") or "").strip()
        if not title:
            return _error_payload("子任务标题不能为空", "empty subtask title")
        params: Dict[str, Any] = {"task_id": task_id, "title": title}
        if payload.get("user_id") is not None and payload.get("user_id") != "":
            params["user_id"] = _as_int(payload["user_id"])
        if payload.get("time_estimated") is not None and payload.get("time_estimated") != "":
            val = _float_or_none(payload["time_estimated"])
            if val is not None:
                params["time_estimated"] = val
        created = _call("createSubtask", params)
        if not created:
            return _error_payload("添加子任务失败", "Kanboard createSubtask returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("添加子任务失败", exc)


@router.patch("/subtask/{subtask_id}")
def update_subtask(subtask_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        task_id = _as_int(payload.get("task_id"))
        if task_id <= 0:
            return _error_payload("更新子任务缺少 task_id", "missing task_id")
        params: Dict[str, Any] = {"id": subtask_id, "task_id": task_id}
        if "status" in payload:
            status = _as_int(payload.get("status"), -1)
            if status not in (0, 1, 2):
                return _error_payload("无效的子任务状态", f"invalid status {status}")
            params["status"] = status
        if "title" in payload:
            title = str(payload.get("title") or "").strip()
            if not title:
                return _error_payload("子任务标题不能为空", "empty subtask title")
            params["title"] = title
        if "user_id" in payload:
            params["user_id"] = _as_int(payload.get("user_id"))
        if "time_estimated" in payload:
            val = _float_or_none(payload.get("time_estimated"))
            if val is not None:
                params["time_estimated"] = val
        if "time_spent" in payload:
            val = _float_or_none(payload.get("time_spent"))
            if val is not None:
                params["time_spent"] = val

        ok = _call("updateSubtask", params)
        if not ok:
            return _error_payload("更新子任务失败", "Kanboard updateSubtask returned false")
        _reset_cache()
        return {"ok": True, "id": subtask_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新子任务失败", exc)


@router.delete("/subtask/{subtask_id}")
def delete_subtask(subtask_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeSubtask", {"subtask_id": subtask_id})
        if not ok:
            return _error_payload("删除子任务失败", "Kanboard removeSubtask returned false")
        _reset_cache()
        return {"ok": True, "id": subtask_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除子任务失败", exc)


# ---------------------------------------------------------------------------
# Project & Global Native Search
# ---------------------------------------------------------------------------

_ME_TOKEN_RE = re.compile(r"\b(assignee|creator):me\b", re.IGNORECASE)
_PROJECT_TOKEN_RE = re.compile(r'(?:^|\s)project:(?:"([^"]+)"|\'([^\']+)\'|(\S+))', re.IGNORECASE)


def _rewrite_me_tokens(query: str, user_map: Dict[int, Dict[str, Any]]) -> str:
    """Rewrite ``assignee:me`` / ``creator:me`` to the resolved current user's
    username. Under Kanboard API-token auth the session user id is 0, so
    Kanboard itself evaluates ``assignee:me`` as unassigned (``nobody``)."""
    if not query or not _ME_TOKEN_RE.search(query):
        return query
    me = _current_user(user_map)
    if not me:
        return query
    raw_user = user_map.get(me["id"]) or {}
    handle = str(raw_user.get("username") or me.get("name") or "").strip()
    if not handle:
        return query
    formatted = f'"{handle}"' if any(ch.isspace() for ch in handle) else handle
    return _ME_TOKEN_RE.sub(lambda m: f"{m.group(1)}:{formatted}", query)


def _extract_project_filter(query: str) -> Tuple[Optional[str], str]:
    """Extract an optional ``project:...`` filter token for cross-project search."""
    match = _PROJECT_TOKEN_RE.search(query)
    if not match:
        return None, query
    token = (match.group(1) or match.group(2) or match.group(3) or "").strip()
    remaining = (query[: match.start()] + " " + query[match.end() :]).strip()
    remaining = re.sub(r"\s{2,}", " ", remaining)
    return token or None, remaining


def _build_project_search(project_id: int, query: str) -> Dict[str, Any]:
    now = time.time()
    clean_query = str(query or "").strip() or "status:open"
    with ThreadPoolExecutor(max_workers=2) as pool:
        users_future = _submit(pool, _call, "getAllUsers")
        projects_future = _submit(pool, _call, "getAllProjects")
        users = users_future.result() or []
        projects = projects_future.result() or []

    project_name = ""
    found = False
    if isinstance(projects, list):
        for item in projects:
            if isinstance(item, dict) and _as_int(item.get("id")) == project_id:
                project_name = str(item.get("name") or f"项目 #{project_id}")
                found = True
                break
    if not found:
        return {"ok": False, "error": f"项目 #{project_id} 不存在", "detail": "project not found"}

    user_map = _user_map(users)
    me = _current_user(user_map)
    me_id = me["id"] if me else None
    rpc_query = _rewrite_me_tokens(clean_query, user_map)
    raw_tasks = _call("searchTasks", {"project_id": project_id, "query": rpc_query})

    cards = []
    for task in raw_tasks if isinstance(raw_tasks, list) else []:
        if not isinstance(task, dict):
            continue
        c = _card(task, user_map, now)
        c["project_id"] = project_id
        c["project_name"] = project_name
        c["is_mine"] = bool(me_id is not None and c["owner_id"] == me_id)
        cards.append(c)

    return {
        "ok": True,
        "fetched_at": int(now),
        "cached": False,
        "project_id": project_id,
        "project_name": project_name,
        "query": clean_query,
        "count": len(cards),
        "tasks": cards,
    }


def _build_global_search(query: str, project_id: int = 0) -> Dict[str, Any]:
    """Cross-project advanced search mirroring Kanboard's Dashboard search bar."""
    now = time.time()
    raw_query = str(query or "").strip() or "status:open"
    proj_token, stripped_query = _extract_project_filter(raw_query)
    effective_query = stripped_query or "status:open"

    with ThreadPoolExecutor(max_workers=2) as pool:
        projects_future = _submit(pool, _call, "getAllProjects")
        users_future = _submit(pool, _call, "getAllUsers")
        projects = projects_future.result()
        if projects is None:
            raise KanboardError("Kanboard 没有返回项目列表")
        users = users_future.result() or []

    user_map = _user_map(users)
    me = _current_user(user_map)
    me_id = me["id"] if me else None
    rpc_query = _rewrite_me_tokens(effective_query, user_map)

    target_projects: List[Tuple[int, str]] = []
    for item in projects if isinstance(projects, list) else []:
        if not isinstance(item, dict):
            continue
        pid = _as_int(item.get("id"))
        if pid <= 0:
            continue
        pname = str(item.get("name") or f"项目 #{pid}")
        if project_id > 0 and pid != project_id:
            continue
        if proj_token:
            tok_lower = proj_token.lstrip("#").lower()
            if tok_lower != str(pid) and tok_lower not in pname.lower():
                continue
        target_projects.append((pid, pname))

    cards: List[Dict[str, Any]] = []
    if target_projects:
        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
            futures = [
                (pid, pname, _submit(pool, kanboard_rpc, "searchTasks", {"project_id": pid, "query": rpc_query}))
                for pid, pname in target_projects
            ]
            for pid, pname, fut in futures:
                raw_tasks = fut.result() or []
                for task in raw_tasks if isinstance(raw_tasks, list) else []:
                    if not isinstance(task, dict):
                        continue
                    c = _card(task, user_map, now)
                    c["project_id"] = pid
                    c["project_name"] = pname
                    c["is_mine"] = bool(me_id is not None and c["owner_id"] == me_id)
                    cards.append(c)

    cards.sort(key=lambda c: (-c["id"], c["project_name"]))
    return {
        "ok": True,
        "fetched_at": int(now),
        "cached": False,
        "query": raw_query,
        "project_id": project_id or None,
        "projects_searched": len(target_projects),
        "count": len(cards),
        "tasks": cards,
    }


@router.get("/search")
def search_all_tasks(q: str = "status:open", project_id: int = 0, refresh: bool = False) -> Dict[str, Any]:
    try:
        clean_q = str(q or "").strip() or "status:open"
        pid = max(0, _as_int(project_id, 0))
        return _cached_detail(
            f"gsearch:{pid}:{clean_q}",
            lambda: _build_global_search(clean_q, project_id=pid),
            refresh=refresh,
        )
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("全局任务搜索失败", exc)


@router.get("/board/{project_id}/search")
def search_project_tasks(project_id: int, q: str = "status:open", refresh: bool = False) -> Dict[str, Any]:
    try:
        clean_q = str(q or "").strip() or "status:open"
        return _cached_detail(
            f"search:{project_id}:{clean_q}",
            lambda: _build_project_search(project_id, clean_q),
            refresh=refresh,
        )
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("任务搜索失败", exc)


# ---------------------------------------------------------------------------
# Task Tags, Files, Internal & External Links, Duplicate / Move Project
# ---------------------------------------------------------------------------

MAX_UPLOAD_BYTES = 8 * 1024 * 1024


@router.put("/task/{task_id}/tags")
def set_task_tags(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        project_id = _as_int(payload.get("project_id"))
        if project_id <= 0:
            return _error_payload("设置标签缺少 project_id", "missing project_id")
        raw_tags = payload.get("tags")
        if not isinstance(raw_tags, list):
            return _error_payload("tags 必须是数组", "invalid tags")
        tags = []
        for item in raw_tags:
            name = str(item or "").strip()
            if name and name not in tags:
                tags.append(name)
        ok = _call("setTaskTags", {"project_id": project_id, "task_id": task_id, "tags": tags})
        if not ok:
            return _error_payload("更新标签失败", "Kanboard setTaskTags returned false")
        _reset_cache()
        return {"ok": True, "id": task_id, "tags": tags}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新标签失败", exc)


@router.post("/task/{task_id}/files")
def upload_task_file(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        project_id = _as_int(payload.get("project_id"))
        filename = os.path.basename(str(payload.get("filename") or "").strip())
        blob = str(payload.get("blob") or "").strip()
        if project_id <= 0:
            return _error_payload("上传附件缺少 project_id", "missing project_id")
        if not filename:
            return _error_payload("文件名不能为空", "missing filename")
        if not blob:
            return _error_payload("文件内容不能为空", "missing blob")
        try:
            decoded = base64.b64decode(blob, validate=True)
        except Exception as exc:
            return _error_payload("附件内容不是合法的 Base64 数据", exc)
        if len(decoded) > MAX_UPLOAD_BYTES:
            return _error_payload("附件大小超过 8 MB 限制", f"size={len(decoded)}")

        created = _call(
            "createTaskFile",
            {"project_id": project_id, "task_id": task_id, "filename": filename, "blob": blob},
        )
        if not created:
            return _error_payload("上传附件失败", "Kanboard createTaskFile returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created), "filename": filename}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("上传附件失败", exc)


@router.get("/file/{file_id}")
def download_task_file(file_id: int) -> Dict[str, Any]:
    try:
        blob = _call("downloadTaskFile", {"file_id": file_id})
        if not isinstance(blob, str) or not blob:
            return _error_payload("附件不存在或无法下载", f"file #{file_id} empty")
        return {"ok": True, "id": file_id, "blob": blob}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("下载附件失败", exc)


@router.delete("/file/{file_id}")
def delete_task_file(file_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeTaskFile", {"file_id": file_id})
        if not ok:
            return _error_payload("删除附件失败", "Kanboard removeTaskFile returned false")
        _reset_cache()
        return {"ok": True, "id": file_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除附件失败", exc)


@router.post("/task/{task_id}/links")
def create_task_link(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        opposite_task_id = _as_int(payload.get("opposite_task_id"))
        link_id = _as_int(payload.get("link_id"))
        if opposite_task_id <= 0 or link_id <= 0:
            return _error_payload("关联任务缺少目标任务 ID 或关系类型", "missing opposite_task_id/link_id")
        if opposite_task_id == task_id:
            return _error_payload("不能关联任务自身", "self link")
        created = _call(
            "createTaskLink",
            {"task_id": task_id, "opposite_task_id": opposite_task_id, "link_id": link_id},
        )
        if not created:
            return _error_payload("添加关联任务失败", "Kanboard createTaskLink returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("添加关联任务失败", exc)


@router.delete("/task-link/{task_link_id}")
def delete_task_link(task_link_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeTaskLink", {"task_link_id": task_link_id})
        if not ok:
            return _error_payload("移除关联任务失败", "Kanboard removeTaskLink returned false")
        _reset_cache()
        return {"ok": True, "id": task_link_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("移除关联任务失败", exc)


@router.post("/task/{task_id}/external-links")
def create_external_link(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        url = str(payload.get("url") or "").strip()
        if not (url.startswith("http://") or url.startswith("https://")):
            return _error_payload("外部链接必须以 http:// 或 https:// 开头", "invalid url")
        title = str(payload.get("title") or "").strip() or url
        link_type = str(payload.get("type") or "weblink").strip() or "weblink"
        dependency = str(payload.get("dependency") or "related").strip() or "related"
        created = _call(
            "createExternalTaskLink",
            {
                "task_id": task_id,
                "url": url,
                "dependency": dependency,
                "type": link_type,
                "title": title,
            },
        )
        if not created:
            return _error_payload("添加外部链接失败", "Kanboard createExternalTaskLink returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("添加外部链接失败", exc)


@router.delete("/task/{task_id}/external-link/{link_id}")
def delete_external_link(task_id: int, link_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeExternalTaskLink", {"task_id": task_id, "link_id": link_id})
        if not ok:
            return _error_payload("删除外部链接失败", "Kanboard removeExternalTaskLink returned false")
        _reset_cache()
        return {"ok": True, "id": link_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除外部链接失败", exc)


@router.post("/task/{task_id}/duplicate")
def duplicate_task(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        project_id = _as_int(payload.get("project_id"))
        if project_id <= 0:
            current = _call("getTask", {"task_id": task_id})
            if not isinstance(current, dict):
                return _error_payload("任务不存在", f"task #{task_id} not found")
            project_id = _as_int(current.get("project_id"))
        if project_id <= 0:
            return _error_payload("复制任务缺少目标项目 ID", "missing project_id")
        params: Dict[str, Any] = {"task_id": task_id, "project_id": project_id}
        if payload.get("swimlane_id"):
            params["swimlane_id"] = _as_int(payload["swimlane_id"])
        if payload.get("column_id"):
            params["column_id"] = _as_int(payload["column_id"])
        if payload.get("category_id") is not None and payload.get("category_id") != "":
            params["category_id"] = _as_int(payload["category_id"])
        if payload.get("owner_id") is not None and payload.get("owner_id") != "":
            params["owner_id"] = _as_int(payload["owner_id"])
        created = _call("duplicateTaskToProject", params)
        if not created:
            return _error_payload("复制任务失败", "Kanboard duplicateTaskToProject returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("复制任务失败", exc)


@router.post("/task/{task_id}/move-project")
def move_task_to_project(task_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        project_id = _as_int(payload.get("project_id"))
        if project_id <= 0:
            return _error_payload("移动任务缺少目标项目 ID", "missing project_id")
        params: Dict[str, Any] = {"task_id": task_id, "project_id": project_id}
        if payload.get("swimlane_id"):
            params["swimlane_id"] = _as_int(payload["swimlane_id"])
        if payload.get("column_id"):
            params["column_id"] = _as_int(payload["column_id"])
        if payload.get("category_id") is not None and payload.get("category_id") != "":
            params["category_id"] = _as_int(payload["category_id"])
        if payload.get("owner_id") is not None and payload.get("owner_id") != "":
            params["owner_id"] = _as_int(payload["owner_id"])
        ok = _call("moveTaskToProject", params)
        if not ok:
            return _error_payload("跨项目移动任务失败", "Kanboard moveTaskToProject returned false")
        _reset_cache()
        return {"ok": True, "id": task_id, "project_id": project_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("跨项目移动任务失败", exc)


# ---------------------------------------------------------------------------
# Project Structure & Settings CRUD (Projects, Columns, Swimlanes, Categories)
# ---------------------------------------------------------------------------


def _build_project_settings(project_id: int) -> Dict[str, Any]:
    now = time.time()
    with ThreadPoolExecutor(max_workers=6) as pool:
        projects_future = _submit(pool, _call, "getAllProjects")
        columns_future = _submit(pool, kanboard_rpc, "getColumns", {"project_id": project_id})
        swimlanes_future = _submit(pool, kanboard_rpc, "getAllSwimlanes", {"project_id": project_id})
        categories_future = _submit(pool, kanboard_rpc, "getAllCategories", {"project_id": project_id})
        tags_future = _submit(pool, kanboard_rpc, "getTagsByProject", {"project_id": project_id})
        users_future = _submit(pool, _call, "getAllUsers")

        projects = projects_future.result() or []
        columns = columns_future.result() or []
        swimlanes = swimlanes_future.result() or []
        categories = categories_future.result() or []
        tags_raw = tags_future.result() or []
        users = users_future.result() or []

    project: Optional[Dict[str, Any]] = None
    if isinstance(projects, list):
        for item in projects:
            if isinstance(item, dict) and _as_int(item.get("id")) == project_id:
                project = item
                break
    if project is None:
        return {"ok": False, "error": f"项目 #{project_id} 不存在", "detail": "project not found"}

    user_map = _user_map(users)
    cols_out = [
        {
            "id": _as_int(c.get("id")),
            "title": str(c.get("title") or ""),
            "position": _as_int(c.get("position")),
            "task_limit": _as_int(c.get("task_limit")),
            "description": str(c.get("description") or ""),
        }
        for c in (columns if isinstance(columns, list) else [])
        if isinstance(c, dict) and _as_int(c.get("id"))
    ]
    cols_out.sort(key=lambda x: (x["position"], x["id"]))

    lanes_out = [
        {
            "id": _as_int(s.get("id")),
            "name": str(s.get("name") or ""),
            "position": _as_int(s.get("position")),
            "is_active": _as_int(s.get("is_active"), 1) == 1,
            "description": str(s.get("description") or ""),
        }
        for s in (swimlanes if isinstance(swimlanes, list) else [])
        if isinstance(s, dict) and _as_int(s.get("id"))
    ]
    lanes_out.sort(key=lambda x: (x["position"], x["id"]))

    cats_out = [
        {
            "id": _as_int(c.get("id")),
            "name": str(c.get("name") or ""),
            "description": str(c.get("description") or ""),
            "color_id": str(c.get("color_id") or ""),
        }
        for c in (categories if isinstance(categories, list) else [])
        if isinstance(c, dict) and _as_int(c.get("id"))
    ]
    cats_out.sort(key=lambda x: (x["name"], x["id"]))

    return {
        "ok": True,
        "fetched_at": int(now),
        "cached": False,
        "project": {
            "id": project_id,
            "name": str(project.get("name") or f"项目 #{project_id}"),
            "description": str(project.get("description") or ""),
            "identifier": str(project.get("identifier") or ""),
            "owner_id": _as_int(project.get("owner_id")),
            "owner_name": _user_name(user_map, project.get("owner_id")),
            "is_active": _as_int(project.get("is_active"), 1) == 1,
            "url": f"{_url()}/project/{project_id}",
        },
        "columns": cols_out,
        "swimlanes": lanes_out,
        "categories": cats_out,
        "tags": _normalize_tags(tags_raw),
        "users": [{"id": uid, "name": _user_name(user_map, uid)} for uid in sorted(user_map)],
    }


@router.get("/project/{project_id}/settings")
def project_settings(project_id: int, refresh: bool = False) -> Dict[str, Any]:
    try:
        return _cached_detail(
            f"settings:{project_id}",
            lambda: _build_project_settings(project_id),
            refresh=refresh,
        )
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("读取项目设置失败", exc)


@router.post("/projects")
def create_project(payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        name = str(payload.get("name") or "").strip()
        if not name:
            return _error_payload("项目名称不能为空", "missing name")
        params: Dict[str, Any] = {"name": name}
        if payload.get("description") is not None:
            params["description"] = str(payload.get("description") or "")
        if payload.get("owner_id"):
            params["owner_id"] = _as_int(payload["owner_id"])
        if payload.get("identifier"):
            params["identifier"] = str(payload["identifier"]).strip()
        created = _call("createProject", params)
        if not created:
            return _error_payload("创建项目失败", "Kanboard createProject returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("创建项目失败", exc)


@router.patch("/project/{project_id}")
def update_project(project_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        params: Dict[str, Any] = {"project_id": project_id}
        if "name" in payload:
            name = str(payload.get("name") or "").strip()
            if not name:
                return _error_payload("项目名称不能为空", "empty name")
            params["name"] = name
        if "description" in payload:
            params["description"] = str(payload.get("description") or "")
        if "owner_id" in payload:
            params["owner_id"] = _as_int(payload.get("owner_id"))
        if "identifier" in payload:
            params["identifier"] = str(payload.get("identifier") or "").strip()
        ok = _call("updateProject", params)
        if not ok:
            return _error_payload("更新项目失败", "Kanboard updateProject returned false")
        _reset_cache()
        return {"ok": True, "id": project_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新项目失败", exc)


@router.delete("/project/{project_id}")
def delete_project(project_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeProject", {"project_id": project_id})
        if not ok:
            return _error_payload("删除项目失败", "Kanboard removeProject returned false")
        _reset_cache()
        return {"ok": True, "id": project_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除项目失败", exc)


@router.post("/project/{project_id}/columns")
def create_column(project_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        title = str(payload.get("title") or "").strip()
        if not title:
            return _error_payload("列名称不能为空", "missing title")
        params: Dict[str, Any] = {
            "project_id": project_id,
            "title": title,
            "task_limit": max(0, _as_int(payload.get("task_limit"), 0)),
            "description": str(payload.get("description") or ""),
        }
        created = _call("addColumn", params)
        if not created:
            return _error_payload("新增列失败", "Kanboard addColumn returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("新增列失败", exc)


@router.patch("/column/{column_id}")
def update_column(column_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        title = str(payload.get("title") or "").strip()
        if not title:
            return _error_payload("列名称不能为空", "missing title")
        params: Dict[str, Any] = {
            "column_id": column_id,
            "title": title,
            "task_limit": max(0, _as_int(payload.get("task_limit"), 0)),
            "description": str(payload.get("description") or ""),
        }
        ok = _call("updateColumn", params)
        if not ok:
            return _error_payload("更新列失败", "Kanboard updateColumn returned false")
        _reset_cache()
        return {"ok": True, "id": column_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新列失败", exc)


@router.post("/project/{project_id}/columns/position")
def move_column_position(project_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        column_id = _as_int(payload.get("column_id"))
        position = max(1, _as_int(payload.get("position"), 1))
        if column_id <= 0:
            return _error_payload("调整列顺序缺少 column_id", "missing column_id")
        ok = _call(
            "changeColumnPosition",
            {"project_id": project_id, "column_id": column_id, "position": position},
        )
        if not ok:
            return _error_payload("调整列顺序失败", "Kanboard changeColumnPosition returned false")
        _reset_cache()
        return {"ok": True, "id": column_id, "position": position}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("调整列顺序失败", exc)


@router.delete("/column/{column_id}")
def delete_column(column_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeColumn", {"column_id": column_id})
        if not ok:
            return _error_payload("删除列失败（请先清空该列任务）", "Kanboard removeColumn returned false")
        _reset_cache()
        return {"ok": True, "id": column_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除列失败", exc)


@router.post("/project/{project_id}/swimlanes")
def create_swimlane(project_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        name = str(payload.get("name") or "").strip()
        if not name:
            return _error_payload("泳道名称不能为空", "missing name")
        params: Dict[str, Any] = {
            "project_id": project_id,
            "name": name,
            "description": str(payload.get("description") or ""),
        }
        created = _call("addSwimlane", params)
        if not created:
            return _error_payload("新增泳道失败", "Kanboard addSwimlane returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("新增泳道失败", exc)


@router.patch("/swimlane/{swimlane_id}")
def update_swimlane(swimlane_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        project_id = _as_int(payload.get("project_id"))
        name = str(payload.get("name") or "").strip()
        if project_id <= 0 or not name:
            return _error_payload("更新泳道缺少 project_id 或名称", "missing project_id/name")
        params: Dict[str, Any] = {
            "project_id": project_id,
            "swimlane_id": swimlane_id,
            "name": name,
            "description": str(payload.get("description") or ""),
        }
        ok = _call("updateSwimlane", params)
        if not ok:
            return _error_payload("更新泳道失败", "Kanboard updateSwimlane returned false")
        _reset_cache()
        return {"ok": True, "id": swimlane_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新泳道失败", exc)


@router.post("/project/{project_id}/swimlanes/position")
def move_swimlane_position(project_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        swimlane_id = _as_int(payload.get("swimlane_id"))
        position = max(1, _as_int(payload.get("position"), 1))
        if swimlane_id <= 0:
            return _error_payload("调整泳道顺序缺少 swimlane_id", "missing swimlane_id")
        ok = _call(
            "changeSwimlanePosition",
            {"project_id": project_id, "swimlane_id": swimlane_id, "position": position},
        )
        if not ok:
            return _error_payload("调整泳道顺序失败", "Kanboard changeSwimlanePosition returned false")
        _reset_cache()
        return {"ok": True, "id": swimlane_id, "position": position}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("调整泳道顺序失败", exc)


@router.post("/project/{project_id}/swimlane/{swimlane_id}/toggle")
def toggle_swimlane(project_id: int, swimlane_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        enabled = bool(payload.get("enabled"))
        method = "enableSwimlane" if enabled else "disableSwimlane"
        ok = _call(method, {"project_id": project_id, "swimlane_id": swimlane_id})
        if not ok:
            return _error_payload("切换泳道状态失败", f"Kanboard {method} returned false")
        _reset_cache()
        return {"ok": True, "id": swimlane_id, "is_active": enabled}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("切换泳道状态失败", exc)


@router.delete("/project/{project_id}/swimlane/{swimlane_id}")
def delete_swimlane(project_id: int, swimlane_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeSwimlane", {"project_id": project_id, "swimlane_id": swimlane_id})
        if not ok:
            return _error_payload("删除泳道失败（请先清空泳道内任务）", "Kanboard removeSwimlane returned false")
        _reset_cache()
        return {"ok": True, "id": swimlane_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除泳道失败", exc)


@router.post("/project/{project_id}/categories")
def create_category(project_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        name = str(payload.get("name") or "").strip()
        if not name:
            return _error_payload("分类名称不能为空", "missing name")
        params: Dict[str, Any] = {"project_id": project_id, "name": name}
        if payload.get("description") is not None:
            params["description"] = str(payload.get("description") or "")
        if payload.get("color_id"):
            params["color_id"] = str(payload["color_id"])
        created = _call("createCategory", params)
        if not created:
            return _error_payload("新增分类失败", "Kanboard createCategory returned false")
        _reset_cache()
        return {"ok": True, "id": _as_int(created)}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("新增分类失败", exc)


@router.patch("/category/{category_id}")
def update_category(category_id: int, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    try:
        name = str(payload.get("name") or "").strip()
        if not name:
            return _error_payload("分类名称不能为空", "missing name")
        params: Dict[str, Any] = {"id": category_id, "name": name}
        if payload.get("description") is not None:
            params["description"] = str(payload.get("description") or "")
        if payload.get("color_id") is not None:
            params["color_id"] = str(payload.get("color_id") or "")
        ok = _call("updateCategory", params)
        if not ok:
            return _error_payload("更新分类失败", "Kanboard updateCategory returned false")
        _reset_cache()
        return {"ok": True, "id": category_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("更新分类失败", exc)


@router.delete("/category/{category_id}")
def delete_category(category_id: int) -> Dict[str, Any]:
    try:
        ok = _call("removeCategory", {"category_id": category_id})
        if not ok:
            return _error_payload("删除分类失败", "Kanboard removeCategory returned false")
        _reset_cache()
        return {"ok": True, "id": category_id}
    except KanboardError as exc:
        return _fold(exc, "Kanboard 未连接")
    except Exception as exc:
        return _error_payload("删除分类失败", exc)
