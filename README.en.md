# Hermes Kanboard Plugin

[简体中文](README.md) | English

[![Version](https://img.shields.io/badge/version-0.1.0-blue.svg)](plugin.yaml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-%3E%3D3.9-blue.svg)](pyproject.toml)

An interactive **[Kanboard](https://kanboard.org/)** plugin for [Hermes Agent](https://hermes-agent.nousresearch.com/docs), providing an independent **Hermes Desktop panel**, a **Web Dashboard tab**, and **8 native Hermes Agent tools**.

Because Kanboard serves `X-Frame-Options: DENY` and cannot be embedded in a cross-origin `iframe`, this plugin communicates directly with the Kanboard JSON-RPC API (`jsonrpc.php`) and renders the workspace natively — full-fill 16-color task cards, opaque native dialogs, light/dark theme adaptation, zero frontend build step, and zero third-party Python dependencies.

---

## About Kanboard

[Kanboard](https://kanboard.org/) is a free, open-source (MIT-licensed), self-hosted project management tool focused on the Kanban methodology:

- **Source Repository:** [github.com/kanboard/kanboard](https://github.com/kanboard/kanboard)
- **Official Website:** [kanboard.org](https://kanboard.org/)
- **Documentation:** [docs.kanboard.org](https://docs.kanboard.org/)
- **Highlights:** Lightweight and easy to self-host (SQLite, PostgreSQL, MySQL, and Docker), swimlanes and customizable columns, WIP task limits, drag-and-drop workflow, subtasks, file attachments, tags, internal/external task links, rich query-based search syntax, and a complete JSON-RPC API.

This plugin connects to an existing Kanboard server that you host or have API access to.

---

## Features (v0.1.0)

### 1. Independent Interactive Panel (Hermes Desktop `/kanboard`)

| View | Capabilities |
|---|---|
| **Overview** | Includes Kanboard's Dashboard quick links (New project, Project management, Advanced search) and the **Search bar + Default filters** dropdown (all 11 official Kanboard filters; submitting jumps to the dedicated Search view), followed by four summary cards, per-project 5-column counters, and **My Tasks**. |
| **Search / Advanced Search** | Mirrors Kanboard's native `SearchController` flow: an empty query renders the **Advanced search** syntax guide with clickable query examples; submitting a query (e.g. `status:closed`, `assignee:me`, `project:"Name"`, `due:today`, `color:Blue`) searches across all projects and preserves search state when returning from a task detail page. |
| **Projects** | Tabular directory of all projects (ID, name, open count, closed count, owner) with an opaque modal for creating new projects. Click any row to open its board. |
| **Swimlane Board** | Mirrors the native Kanboard matrix layout: full-width collapsible swimlane banners across equal-width columns with sticky column headers, cross-swimlane open counters (`nb_open_tasks`), and per-column quick-create buttons. Empty swimlanes start collapsed and closed cards are filtered out to match Kanboard's web UI. Renders all 16 official Kanboard card colors (adapted for light and dark themes), drag-and-drop across columns and swimlanes, and quick left/right column moves. |
| **List & Search** | Powered by Kanboard's native `searchTasks` engine with full query syntax (`status:open`, `status:closed`, `assignee:me`, `priority:0`, `due:<=today`, `tag:...`), one-click filter presets, and multi-field sorting — ideal for searching closed task history. |
| **Project Settings** | Manage project metadata (rename, description, delete), **Columns** (add, rename, WIP `task_limit`, reorder, delete), **Swimlanes** (add, rename, reorder, enable/disable, delete), and **Categories** (add, rename, delete). |
| **Task Detail** | Two-column Kanboard layout with a color-matched header banner: inline editing, swimlane/column switcher, close/reopen/delete, duplicate or move to another project, interactive **Tags** editor with autocomplete, **File Attachments** (upload up to 8 MB, download, delete), **Internal Task Links** (click to jump) & **External Links**, interactive **Subtasks** checklist, **Comments** CRUD, and a direct link to open the task in Kanboard. |

### 2. Hermes Agent Tools (`kanboard` toolset)

Declared via `provides_tools` in `plugin.yaml`, allowing Hermes Agents to read and manage your Kanboard directly from chat:

| Tool | Purpose |
|---|---|
| `kanboard_overview` | Returns global overview metrics and projects, or pass `project_id` to inspect a single project's full swimlane × column board. |
| `kanboard_search_tasks` | Searches tasks within a project using native Kanboard query syntax (including closed tasks). |
| `kanboard_get_task` | Fetches complete task details including description, subtasks, comments, tags, internal/external links, attachments, and project columns/swimlanes. |
| `kanboard_create_task` | Creates a task with optional column, swimlane, priority, color, category, assignee, due date, estimated hours, and tags. |
| `kanboard_update_task` | Updates task fields, replaces tags, and/or closes or reopens the task. |
| `kanboard_move_task` | Moves a task across columns, swimlanes, or positions, or moves it to another project via `target_project_id`. |
| `kanboard_add_comment` | Posts a comment on a task. |
| `kanboard_manage_subtask` | Creates, updates/toggles status (`0` todo, `1` in progress, `2` done), or deletes a subtask (deleting requires explicit Hermes user approval via `pre_tool_call`). |

### 3. Architecture

```text
desktop/plugin.js         Hermes Desktop interactive panel (/kanboard, sidebar item + ⌘K command)
dashboard/dist/index.js   Hermes Web Dashboard read-only tab (/kanboard) + dist/style.css
dashboard/plugin_api.py   Shared FastAPI backend router mounted at /api/plugins/kanboard/
kanboard_tools.py         8 Hermes Agent tool definitions reusing plugin_api.py
__init__.py               Hermes plugin entry point registering Agent tools
```

---

## Requirements

- Hermes Agent `>= 1.1.0` (`hermes_sdk` & Desktop plugin support)
- A reachable Kanboard instance and API token (*Kanboard → Settings → API → Create API token*)
- Python `>= 3.9` (standard library only at runtime — no extra packages required)

---

## Installation & Setup

### 1. Clone into Hermes Plugins

```bash
git clone https://github.com/StartNight/hermes-kanboard ~/.hermes/plugins/kanboard
```

### 2. Enable the Plugin

Add `kanboard` to `plugins.enabled` in `~/.hermes/config.yaml` so Hermes mounts the backend router and Agent tools:

```yaml
plugins:
  enabled:
    - kanboard
```

### 3. Configure Environment Variables

Add your Kanboard connection details to `~/.hermes/.env` (never hardcode URLs or tokens in source files):

```bash
KANBOARD_URL=http://your-kanboard-host:8080
KANBOARD_API_TOKEN=your-api-token
# Optional: Kanboard user ID used for "Assigned to me" (defaults to the first user)
# KANBOARD_USER_ID=1
```

| Variable | Required | Description |
|---|---|---|
| `KANBOARD_URL` | Yes | Base Kanboard URL starting with `http://` or `https://` (without `/jsonrpc.php`) |
| `KANBOARD_API_TOKEN` | Yes | Kanboard API token sent via HTTP Basic auth with username `jsonrpc` |
| `KANBOARD_USER_ID` | No | Kanboard user ID treated as the current user; defaults to the first user from `getAllUsers` |

### 4. Enable the Desktop Surface

Unified-package desktop halves are opt-in in Hermes Desktop:

- **Portal Shell:** open **Hermes Market → Plugins → Installed → Kanboard** and toggle the **Desktop** switch on. Note that per-agent plugin settings only control the backend half, not the Desktop sidebar item.
- **Classic Shell:** open **Capabilities → Plugins** and toggle **Kanboard** on.
- If the sidebar row does not appear immediately, run **⌘K → Reload desktop plugins**.
- When using multiple Hermes profiles, link and enable `kanboard` and set `KANBOARD_URL` / `KANBOARD_API_TOKEN` in each profile's `.env`.

### 5. Restart Hermes Gateway

Restart the Hermes Gateway (and Desktop app / Web Dashboard if running). **Kanboard** will appear in the sidebar and all 8 `kanboard_*` tools will be available to Agents.

---

## HTTP API Reference

All endpoints are mounted under `/api/plugins/kanboard/` through Hermes's `dashboard_backend` (`DashboardBackend` protocol) as synchronous `def` handlers so FastAPI executes blocking `urllib.request` calls in its worker threadpool without blocking the event loop.

- **Per-request profile-scoped secrets:** Every HTTP handler resolves `services.services.secrets` inside the request for the active profile (`KANBOARD_URL`, `KANBOARD_API_TOKEN`, `KANBOARD_USER_ID`), propagates that scope to worker threads via `contextvars`, and never falls back to process-wide `os.environ`.
- **Read-only Web UI & remote Desktop support:** The Web Dashboard tab (`dashboard/dist/index.js`) is a read-only UI (issues `GET` requests only with no mutation controls). The Hermes Desktop panel (`desktop/plugin.js`) supports full read/write over both local gateways and token- or sign-in-authenticated remote gateways.
- **English defaults & caching:** Backend errors, labels, Web Dashboard UI, and Desktop UI all default to English (with Chinese following locale). Read routes use a **30-second profile-scoped TTL cache** (bypass with `?refresh=1`). Successful write routes invalidate the cache. Upstream failures fold into HTTP 200 `{"ok": false, "error": "...", "detail": "..."}`; error responses are never cached.

### Read Endpoints

| Route | Purpose |
|---|---|
| `GET /health` | Connectivity check via `getVersion` |
| `GET /board` | Global overview: summary counters, per-project 5-column breakdown, open tasks, and users |
| `GET /board/{project_id}` | Single-project swimlane × column matrix (open cards only) plus categories, users, and colors |
| `GET /search?q=...&project_id=...` | Cross-project global advanced search (rewrites `assignee:me` / `creator:me` and supports `project:` filtering) |
| `GET /board/{project_id}/search?q=...` | Single-project native Kanboard `searchTasks` query (supports open and closed tasks) |
| `GET /task/{task_id}` | Full task details including subtasks, comments, tags, files, internal/external links, and project metadata |
| `GET /project/{project_id}/settings` | Project info, all columns, all swimlanes (including disabled), categories, and tags |
| `GET /file/{file_id}` | Download task attachment as Base64 JSON payload |
| `GET /project/{project_id}` | Deprecated v1 alias of `/board/{project_id}` |

### Write Endpoints (Used by Hermes Desktop Over Local & Remote Gateways)

| Route | Purpose |
|---|---|
| `POST /tasks` | Create a task |
| `PATCH /task/{task_id}` | Update task fields |
| `POST /task/{task_id}/move` | Move a task across columns, swimlanes, or positions |
| `POST /task/{task_id}/close` · `POST /task/{task_id}/open` | Close or reopen a task |
| `DELETE /task/{task_id}` | Delete a task |
| `POST /task/{task_id}/duplicate` | Duplicate a task within the same project or into another project |
| `POST /task/{task_id}/move-project` | Move a task to another project |
| `PUT /task/{task_id}/tags` | Replace a task's tags |
| `POST /task/{task_id}/files` · `DELETE /file/{file_id}` | Upload (up to 8 MB Base64) or delete a file attachment |
| `POST /task/{task_id}/links` · `DELETE /task-link/{task_link_id}` | Add or remove an internal task link |
| `POST /task/{task_id}/external-links` · `DELETE /task/{task_id}/external-link/{link_id}` | Add or remove an external URL link |
| `POST /task/{task_id}/comments` · `PATCH /comment/{comment_id}` · `DELETE /comment/{comment_id}` | Create, edit, or delete comments |
| `POST /task/{task_id}/subtasks` · `PATCH /subtask/{subtask_id}` · `DELETE /subtask/{subtask_id}` | Create, update/toggle, or delete subtasks |
| `POST /projects` · `PATCH /project/{project_id}` · `DELETE /project/{project_id}` | Create, update, or delete projects |
| `POST /project/{project_id}/columns` · `PATCH /column/{column_id}` · `POST .../columns/position` · `DELETE /column/{column_id}` | Manage project columns, WIP limits, and ordering |
| `POST /project/{project_id}/swimlanes` · `PATCH /swimlane/{swimlane_id}` · `POST .../swimlanes/position` · `POST .../toggle` · `DELETE .../swimlane/{swimlane_id}` | Manage project swimlanes, ordering, and active state |
| `POST /project/{project_id}/categories` · `PATCH /category/{category_id}` · `DELETE /category/{category_id}` | Manage project categories |

---

## Kanboard 1.2.x Compatibility Notes

Verified against a live Kanboard `v1.2.58` instance:

- **Closed cards on boards:** `getBoard` returns closed tasks (`is_active == 0`) still located in open columns, while Kanboard's web board hides them. This plugin filters them out and reads `nb_open_tasks` for cross-swimlane column counters so totals match the web UI.
- **Subtasks API:** `getSubtasks` does not exist in Kanboard's JSON-RPC API (`Method not found`); subtasks are fetched via `getAllSubtasks`.
- **Task duplication & external link deletion:** `duplicateTask` returns `Method not found` on Kanboard 1.2.58, so both same-project and cross-project duplication use `duplicateTaskToProject`. `removeExternalTaskLink` requires both `task_id` and `link_id`.
- **Token-mode identity & `assignee:me` search:** Under API-token authentication, `getMe` / `getMyDashboard` return HTTP 403 and Kanboard evaluates `assignee:me` / `creator:me` as unassigned (`owner_id = 0`). The backend resolves the current user from `KANBOARD_USER_ID` or `getAllUsers` and rewrites `assignee:me` / `creator:me` before calling `searchTasks`.
- **Task URLs:** `getTask.url` uses Kanboard's internal `application_url` (often `http://localhost/...`), so external links are rebuilt from `KANBOARD_URL`.

---

## Testing & Validation

All unit tests mock upstream RPC calls and run completely offline:

```bash
uv run --no-project --with pytest --with fastapi --with httpx python -m pytest -v
```

Validate plugin manifest, tool declarations, security scan, and desktop SDK compliance:

```bash
hermes plugins validate .
```

Check frontend script syntax:

```bash
node --check desktop/plugin.js && node --check dashboard/dist/index.js
```

---

## Security Notes

- No credentials, internal IP addresses, or personal data are stored in this repository. Agent tools read `KANBOARD_URL`, `KANBOARD_API_TOKEN`, and `KANBOARD_USER_ID` through `ctx.services.secrets`, and HTTP routes resolve them per request via `dashboard_backend` (`services.services.secrets`) with no `os.environ` fallback and per-profile cache isolation.
- **Read-only Web UI & subtask delete approval:** The Web Dashboard (`dashboard/dist/index.js`) is a read-only UI; Hermes Desktop supports full read/write over both local and token/sign-in remote gateways. Before an agent can delete a subtask via `kanboard_manage_subtask(action="delete")`, a `pre_tool_call` hook returns `RequestApproval` scoped to that specific subtask so human approval is required and an "always" grant never silently approves unrelated deletions.
- **Redirect protection & isolated HTTP client:** JSON-RPC requests use a module-private `urllib.request` opener (never calling global `urllib.request.install_opener`) that refreshes automatically when proxy settings change and rejects all HTTP 3xx / off-origin redirects so HTTP Basic tokens cannot be forwarded to another host or port.
- **Behavior & permissions disclosure:** Network requests are sent exclusively to the user-configured `KANBOARD_URL/jsonrpc.php` using HTTP Basic authentication (`jsonrpc:<KANBOARD_API_TOKEN>`). The plugin supports reading, creating, updating, and deleting projects, columns, swimlanes, categories, tasks, subtasks, comments, tags, links, and file attachments on the target Kanboard instance. No telemetry, no third-party hosts, no shell execution, and no background daemons.
- **Disclaimer:** Unofficial community plugin for Kanboard and Hermes Agent. Not affiliated with or endorsed by the Kanboard project or Nous Research.
- Both `KANBOARD_URL` and external task links enforce `http://` or `https://` schemes, and file uploads validate Base64 encoding with an 8 MB size cap.
- `.gitignore` excludes `.env`, `.env.*`, `.venv/`, and Python build artifacts. Never commit real API tokens.

---

## License

MIT — see [LICENSE](LICENSE).
