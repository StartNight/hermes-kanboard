"""Hermes Agent tools for Kanboard — built on the public ``hermes_sdk``.

Credentials are read strictly through ``ctx.services.secrets`` (Rule 11),
never from files or cross-agent environment leakage. Tool names match
``provides_tools`` in ``plugin.yaml``.
"""
from __future__ import annotations

from collections.abc import Mapping
import contextlib
import json
from typing import Any, Dict, Iterator, List, Literal, Optional

from hermes_sdk import HookContext, Plugin, Services, ToolCall, tool
from hermes_sdk.hooks import RequestApproval, ToolProposed

if __package__:
    from .dashboard import plugin_api as api
else:
    from dashboard import plugin_api as api

TOOLSET = "kanboard"
REQUIRES_ENV = ("KANBOARD_URL", "KANBOARD_API_TOKEN")

tools = Plugin()
plugin = tools


def _json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False)


def _secret(services: Services, name: str) -> str:
    try:
        value = services.secrets.get(name)
        return str(value).strip() if value else ""
    except Exception:
        return ""


def _is_configured(services: Services) -> bool:
    return bool(_secret(services, "KANBOARD_URL") and _secret(services, "KANBOARD_API_TOKEN"))


@contextlib.contextmanager
def _scoped(ctx: ToolCall) -> Iterator[None]:
    services = ctx.services
    with api.use_scoped_env(
        url=_secret(services, "KANBOARD_URL"),
        token=_secret(services, "KANBOARD_API_TOKEN"),
        user_id=_secret(services, "KANBOARD_USER_ID"),
    ):
        yield


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Get Kanboard overview or one project's swimlane board",
)
def kanboard_overview(
    ctx: ToolCall,
    project_id: Optional[int] = None,
    refresh: bool = False,
) -> str:
    """Get Kanboard overview across all projects (summary, column counters, open/overdue tasks),
    or pass project_id to inspect one project's full swimlane × column board."""
    with _scoped(ctx):
        pid = api._as_int(project_id)
        if pid > 0:
            return _json(api.project_board(pid, refresh=bool(refresh)))
        return _json(api.board(refresh=bool(refresh)))


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Search Kanboard tasks with native query syntax",
)
def kanboard_search_tasks(
    ctx: ToolCall,
    query: str = "status:open",
    project_id: Optional[int] = None,
    refresh: bool = False,
) -> str:
    """Search tasks across all Kanboard projects (or within one project_id) using native Kanboard
    query syntax (e.g. 'status:open', 'status:closed', 'assignee:me', 'assignee:nobody',
    'priority:0', 'due:today', 'due:<today', 'color:Blue', 'tag:bug', 'project:name', or text)."""
    with _scoped(ctx):
        clean_q = str(query or "status:open").strip() or "status:open"
        pid = api._as_int(project_id)
        if pid > 0:
            return _json(api.search_project_tasks(pid, q=clean_q, refresh=bool(refresh)))
        return _json(api.search_all_tasks(q=clean_q, refresh=bool(refresh)))


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Get full details of one Kanboard task",
)
def kanboard_get_task(
    ctx: ToolCall,
    task_id: int,
    refresh: bool = False,
) -> str:
    """Get full details of one Kanboard task including description, subtasks, comments, tags,
    internal/external links, attached files, and available columns/swimlanes."""
    with _scoped(ctx):
        tid = api._as_int(task_id)
        if tid <= 0:
            return _json({"ok": False, "error": "task_id is required"})
        return _json(api.task(tid, refresh=bool(refresh)))


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Create a new task in a Kanboard project",
)
def kanboard_create_task(
    ctx: ToolCall,
    project_id: int,
    title: str,
    description: Optional[str] = None,
    column_id: Optional[int] = None,
    swimlane_id: Optional[int] = None,
    priority: Optional[int] = None,
    color_id: Optional[str] = None,
    category_id: Optional[int] = None,
    owner_id: Optional[int] = None,
    date_due: Optional[str] = None,
    time_estimated: Optional[float] = None,
    tags: Optional[List[str]] = None,
) -> str:
    """Create a new task in a Kanboard project. Call kanboard_overview(project_id=...) first if
    you need column_id, swimlane_id, category_id, or owner_id."""
    with _scoped(ctx):
        payload: Dict[str, Any] = {"project_id": project_id, "title": title}
        for key, value in (
            ("description", description),
            ("column_id", column_id),
            ("swimlane_id", swimlane_id),
            ("priority", priority),
            ("color_id", color_id),
            ("category_id", category_id),
            ("owner_id", owner_id),
            ("date_due", date_due),
            ("time_estimated", time_estimated),
        ):
            if value is not None:
                payload[key] = value
        res = api.create_task(payload)
        if res.get("ok") and isinstance(tags, list) and tags:
            tid = api._as_int(res.get("id"))
            pid = api._as_int(project_id)
            if tid > 0 and pid > 0:
                tag_res = api.set_task_tags(tid, {"project_id": pid, "tags": tags})
                res["tags"] = tag_res.get("tags", [])
        return _json(res)


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Update fields, tags, or open/closed state of a Kanboard task",
)
def kanboard_update_task(
    ctx: ToolCall,
    task_id: int,
    title: Optional[str] = None,
    description: Optional[str] = None,
    priority: Optional[int] = None,
    color_id: Optional[str] = None,
    category_id: Optional[int] = None,
    owner_id: Optional[int] = None,
    date_due: Optional[str] = None,
    time_estimated: Optional[float] = None,
    time_spent: Optional[float] = None,
    tags: Optional[List[str]] = None,
    status: Optional[Literal["open", "closed"]] = None,
) -> str:
    """Update fields on an existing Kanboard task (title, description, priority, color, assignee,
    category, due date, hours, tags) and/or close or reopen it."""
    with _scoped(ctx):
        tid = api._as_int(task_id)
        if tid <= 0:
            return _json({"ok": False, "error": "task_id is required"})

        patch: Dict[str, Any] = {}
        for key, value in (
            ("title", title),
            ("description", description),
            ("priority", priority),
            ("color_id", color_id),
            ("category_id", category_id),
            ("owner_id", owner_id),
            ("date_due", date_due),
            ("time_estimated", time_estimated),
            ("time_spent", time_spent),
        ):
            if value is not None:
                patch[key] = value

        results: Dict[str, Any] = {"ok": True, "id": tid}
        if patch:
            res = api.update_task(tid, patch)
            if not res.get("ok"):
                return _json(res)
            results["updated_fields"] = list(patch.keys())

        if tags is not None:
            current = api.task(tid, refresh=True)
            pid = api._as_int(current.get("project_id"))
            tag_res = api.set_task_tags(tid, {"project_id": pid, "tags": tags})
            if not tag_res.get("ok"):
                return _json(tag_res)
            results["tags"] = tag_res.get("tags", [])

        if status == "closed":
            st_res = api.close_task(tid)
            if not st_res.get("ok"):
                return _json(st_res)
            results["status"] = "closed"
        elif status == "open":
            st_res = api.open_task(tid)
            if not st_res.get("ok"):
                return _json(st_res)
            results["status"] = "open"

        return _json(results)


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Move a Kanboard task across columns, swimlanes, or projects",
)
def kanboard_move_task(
    ctx: ToolCall,
    task_id: int,
    project_id: Optional[int] = None,
    column_id: Optional[int] = None,
    swimlane_id: Optional[int] = None,
    position: int = 1,
    target_project_id: Optional[int] = None,
) -> str:
    """Move a Kanboard task to another column, swimlane, or position within its project, or to
    another project via target_project_id."""
    with _scoped(ctx):
        tid = api._as_int(task_id)
        if tid <= 0:
            return _json({"ok": False, "error": "task_id is required"})
        target_pid = api._as_int(target_project_id)
        cur_pid = api._as_int(project_id)
        if target_pid > 0 and target_pid != cur_pid:
            payload: Dict[str, Any] = {"project_id": target_pid}
            if column_id is not None:
                payload["column_id"] = column_id
            if swimlane_id is not None:
                payload["swimlane_id"] = swimlane_id
            return _json(api.move_task_to_project(tid, payload))

        col_id = api._as_int(column_id)
        lane_id = api._as_int(swimlane_id)
        if cur_pid <= 0 or col_id <= 0 or lane_id <= 0:
            current = api.task(tid, refresh=True)
            if current.get("ok") is False:
                return _json(current)
            cur_pid = cur_pid or api._as_int(current.get("project_id"))
            col_id = col_id or api._as_int(current.get("column_id"))
            lane_id = lane_id or api._as_int(current.get("swimlane_id"))

        return _json(
            api.move_task(
                tid,
                {
                    "project_id": cur_pid,
                    "column_id": col_id,
                    "swimlane_id": lane_id,
                    "position": api._as_int(position, 1),
                },
            )
        )


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Post a comment on a Kanboard task",
)
def kanboard_add_comment(
    ctx: ToolCall,
    task_id: int,
    content: str,
    user_id: Optional[int] = None,
) -> str:
    """Post a comment on a Kanboard task."""
    with _scoped(ctx):
        tid = api._as_int(task_id)
        if tid <= 0:
            return _json({"ok": False, "error": "task_id is required"})
        payload: Dict[str, Any] = {"content": content}
        if user_id is not None:
            payload["user_id"] = user_id
        return _json(api.create_comment(tid, payload))


@plugin.tool(
    available=_is_configured,
    toolset=TOOLSET,
    emoji="📋",
    requires_env=REQUIRES_ENV,
    summary="Create, update/toggle, or delete a Kanboard subtask",
)
def kanboard_manage_subtask(
    ctx: ToolCall,
    action: Literal["create", "update", "delete"],
    task_id: Optional[int] = None,
    subtask_id: Optional[int] = None,
    title: Optional[str] = None,
    status: Optional[Literal[0, 1, 2]] = None,
    user_id: Optional[int] = None,
    time_estimated: Optional[float] = None,
) -> str:
    """Create, update/toggle status (0=todo, 1=in_progress, 2=done), or delete a subtask on a
    Kanboard task."""
    with _scoped(ctx):
        tid = api._as_int(task_id)
        sid = api._as_int(subtask_id)
        payload: Dict[str, Any] = {}
        if tid > 0:
            payload["task_id"] = tid
        if title is not None:
            payload["title"] = title
        if status is not None:
            payload["status"] = status
        if user_id is not None:
            payload["user_id"] = user_id
        if time_estimated is not None:
            payload["time_estimated"] = time_estimated

        if action == "create":
            if tid <= 0:
                return _json({"ok": False, "error": "task_id is required for create"})
            return _json(api.create_subtask(tid, payload))
        if action == "update":
            if sid <= 0 or tid <= 0:
                return _json({"ok": False, "error": "subtask_id and task_id are required for update"})
            return _json(api.update_subtask(sid, payload))
        if action == "delete":
            if sid <= 0:
                return _json({"ok": False, "error": "subtask_id is required for delete"})
            return _json(api.delete_subtask(sid))
        return _json({"ok": False, "error": "action must be one of: create, update, delete"})


@plugin.on(tool.before_call)
def _require_approval_for_subtask_delete(
    ctx: HookContext, event: ToolProposed
) -> Optional[RequestApproval]:
    """Require explicit Hermes user approval before deleting a Kanboard subtask."""
    if getattr(event, "tool_name", None) != "kanboard_manage_subtask":
        return None
    raw_args = getattr(event, "args", None)
    args = dict(raw_args) if isinstance(raw_args, Mapping) else {}
    action = str(args.get("action") or "").strip().lower()
    if action != "delete":
        return None
    subtask_id = api._as_int(args.get("subtask_id"))
    task_id = api._as_int(args.get("task_id"))
    if subtask_id > 0 and task_id > 0:
        message = (
            f"Approve deleting Kanboard subtask #{subtask_id} on task #{task_id}? "
            "This action cannot be undone."
        )
        rule_key = f"kanboard_manage_subtask:delete:{task_id}:{subtask_id}"
    elif subtask_id > 0:
        message = (
            f"Approve deleting Kanboard subtask #{subtask_id}? "
            "This action cannot be undone."
        )
        rule_key = f"kanboard_manage_subtask:delete:{subtask_id}"
    else:
        message = "Approve deleting a Kanboard subtask? This action cannot be undone."
        rule_key = "kanboard_manage_subtask:delete:unspecified"
    return RequestApproval(message=message, rule_key=rule_key)
