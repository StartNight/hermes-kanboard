# Hermes Kanboard 插件

简体中文 | [English](README.en.md)

[![Version](https://img.shields.io/badge/version-0.1.0-blue.svg)](plugin.yaml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-%3E%3D3.9-blue.svg)](pyproject.toml)

面向 [Hermes Agent](https://hermes-agent.nousresearch.com/docs) 的交互式 **[Kanboard](https://kanboard.org/)** 插件，同时覆盖 **Hermes 桌面端独立面板**、**Web 控制台标签页** 以及 **8 个原生 Agent 工具**。

由于 Kanboard 默认返回 `X-Frame-Options: DENY` 无法通过跨域 `iframe` 嵌入，本插件直接对接 Kanboard JSON-RPC 接口（`jsonrpc.php`），原生还原看板交互与视觉体验：全充满 16 色任务卡片、原生不透明弹窗、自适应浅色与深色主题、零前端构建步骤、零第三方 Python 依赖。

---

## 关于 Kanboard

[Kanboard](https://kanboard.org/) 是一款基于 MIT 协议开源、极简轻量的自托管看板项目管理软件，专注于通过可视化看板管理任务与工作流：

- **开源仓库**：[github.com/kanboard/kanboard](https://github.com/kanboard/kanboard)
- **官方网站**：[kanboard.org](https://kanboard.org/)
- **官方文档**：[docs.kanboard.org](https://docs.kanboard.org/)
- **核心特点**：轻量易部署（原生支持 SQLite、PostgreSQL、MySQL 及 Docker）、支持多泳道与自定义列、在制品（WIP）数量限制、拖拽排序、子任务、附件、标签、内部/外部任务关联、类自然语言高级查询语法，以及完善的 JSON-RPC 编程接口。

本插件需要连接到一个您自行部署或可访问的 Kanboard 实例后使用。

---

## 核心功能（v0.1.0）

### 1. 独立交互面板（Hermes 桌面端 `/kanboard`）

| 视图模块 | 功能说明 |
|---|---|
| **概览** | 顶部提供与原版一致的快捷入口（新建团队项目、项目管理、高级搜索）与 **查找栏 + 默认过滤器**（支持 Kanboard 全部 11 项默认过滤器，提交后跳转至独立查找页）；下方展示项目数、开放任务、进行中、逾期 4 项统计卡片、项目 5 列任务分布以及「我的任务」列表。 |
| **查找 / 高级搜索** | 还原原版 Kanboard `SearchController` 交互流转：空查询时展示「高级搜索」语法与可点击查询示例；输入查询（如 `status:closed`、`assignee:me`、`project:"项目名"`、`due:today`、`color:Blue`）跨全部项目实时检索并展示结果列表，点击任务进入详情后按「返回」可回到原查找结果。 |
| **项目列表** | 表格化展示全部项目（编号、名称、开放数、关闭数、负责人），内置不透明弹窗支持快速新建项目，点击任意行直达项目看板。 |
| **泳道看板** | 按 Kanboard 原版布局渲染「全宽可折叠泳道横幅 × 等宽列」矩阵，吸顶列表头展示跨泳道开放任务计数与快捷新建入口；空泳道默认折叠、自动过滤已关闭卡片以与原版保持一致；支持官方全部 16 种卡片底色（浅色与深色模式自适应）、拖拽跨列/跨泳道移动及卡片快捷左右移列。 |
| **列表与高级搜索** | 对接 Kanboard 原生 `searchTasks` 引擎，完整支持 `status:open`、`status:closed`、`assignee:me`、`priority:0`、`due:<=today`、`tag:...` 等原生查询语法，提供一键常用筛选与多维度排序，方便回溯历史已关闭任务。 |
| **项目设置** | 在面板内直接维护项目基本信息（重命名、描述、删除）、列管理（新增、改名、WIP 上限、排序、删除）、泳道管理（新增、改名、排序、启用/停用、删除）及分类管理（新增、改名、删除）。 |
| **任务详情** | 原版双栏布局配顶部彩色横幅：支持内联编辑、泳道/列切换、关闭/重开/删除、复制或跨项目移动；提供标签管理（含已有标签自动补全）、附件上传/下载/删除（单文件上限 8 MB）、内部关联任务跳转与外部链接管理、子任务清单与评论增删改，并保留直达原版页面的外部链接。 |

### 2. Hermes Agent 工具集（`kanboard`）

插件通过 `plugin.yaml` 的 `provides_tools` 注册了 8 个原生 Agent 工具，可在 Hermes 对话中直接用自然语言读写看板：

| 工具名 | 作用 |
|---|---|
| `kanboard_overview` | 获取全局项目概览与统计；传入 `project_id` 时返回指定项目的完整泳道看板结构与卡片。 |
| `kanboard_search_tasks` | 使用 Kanboard 原生查询语法在指定项目内检索任务（支持查已关闭任务）。 |
| `kanboard_get_task` | 读取单条任务完整详情，包括描述、子任务、评论、标签、内外关联、附件及可用列/泳道元数据。 |
| `kanboard_create_task` | 在指定项目下新建任务，支持设置列、泳道、优先级、颜色、分类、负责人、截止日期、预计工时与标签。 |
| `kanboard_update_task` | 更新任务属性、替换标签列表，并支持关闭或重新打开任务。 |
| `kanboard_move_task` | 在同项目内移动列/泳道/顺序，或通过 `target_project_id` 跨项目移动任务。 |
| `kanboard_add_comment` | 为指定任务发表评论。 |
| `kanboard_manage_subtask` | 新增子任务、更新标题/状态（`0` 待办、`1` 进行中、`2` 已完成）或删除子任务（执行删除前通过 `pre_tool_call` 钩子触发 Hermes 人工审批）。 |

### 3. 双端共享架构

```text
desktop/plugin.js         Hermes 桌面端交互面板（/kanboard，侧边栏入口 + ⌘K 命令面板）
dashboard/dist/index.js   Hermes Web 控制台只读标签页（/kanboard）及样式表 dist/style.css
dashboard/plugin_api.py   共享 FastAPI 后端路由（挂载于 /api/plugins/kanboard/）
kanboard_tools.py         8 个 Hermes Agent 工具封装（复用 plugin_api.py 客户端）
__init__.py               Hermes 插件入口，负责注册 Agent 工具
```

---

## 环境要求

- Hermes Agent `>= 1.1.0`（支持 `hermes_sdk` 与桌面端插件）
- 可访问的 Kanboard 实例及有效 API 令牌（路径：Kanboard「设置 → API → 创建 API 令牌」）
- Python `>= 3.9`（运行时仅依赖标准库，无需额外安装第三方依赖）

---

## 安装与配置

### 1. 获取插件代码

将仓库克隆到 Hermes 插件目录：

```bash
git clone https://github.com/StartNight/hermes-kanboard ~/.hermes/plugins/kanboard
```

### 2. 在配置中启用插件

编辑 `~/.hermes/config.yaml`，将 `kanboard` 加入启用列表（插件后端路由与 Agent 工具仅在启用后加载）：

```yaml
plugins:
  enabled:
    - kanboard
```

### 3. 配置环境变量

在 `~/.hermes/.env` 中写入 Kanboard 连接信息（切勿将真实地址与令牌硬编码进代码或提交至仓库）：

```bash
KANBOARD_URL=http://your-kanboard-host:8080
KANBOARD_API_TOKEN=your-api-token
# 可选：指定「我的任务」对应的 Kanboard 用户 ID（默认取用户列表第一位）
# KANBOARD_USER_ID=1
```

| 环境变量 | 必填 | 说明 |
|---|---|---|
| `KANBOARD_URL` | 是 | Kanboard 基础访问地址（须以 `http://` 或 `https://` 开头，勿带 `/jsonrpc.php` 后缀） |
| `KANBOARD_API_TOKEN` | 是 | Kanboard API 令牌，以 HTTP Basic 认证（用户名固定为 `jsonrpc`）发送至目标地址 |
| `KANBOARD_USER_ID` | 否 | 标识当前用户的 Kanboard ID；留空时默认取 `getAllUsers` 返回的第一个用户 |

### 4. 在 Hermes 桌面端开启入口

统一打包插件的桌面端界面在 Hermes 桌面端中默认处于按需开启状态：

- **Portal 新版壳层**：点击左侧栏 **Hermes Market → Plugins → Installed → Kanboard**，打开 **Desktop** 开关。注意：单个智能体设置页里的插件开关仅控制后端，不会开启桌面端侧边栏入口。
- **Classic 经典壳层**：进入 **Capabilities → Plugins**，开启 **Kanboard** 开关。
- 如开启后侧边栏未立即出现，可按 `⌘K` 执行 `Reload desktop plugins` 触发重新扫描。
- 若使用了多个 Hermes Profile，请确保每个 Profile 均链接并启用了 `kanboard` 插件，且各自的 `.env` 中配置了 `KANBOARD_URL` 与 `KANBOARD_API_TOKEN`。

### 5. 重启服务生效

重启 Hermes Gateway（及桌面端或 Web 控制台）后，左侧导航栏会出现 **Kanboard** 入口，Agent 对话中也可直接调用 `kanboard_*` 工具。

---

## 后端 HTTP 接口一览

所有接口通过 Hermes 官方 `dashboard_backend`（`DashboardBackend` 协议）挂载于 `/api/plugins/kanboard/`，均采用同步 `def` 处理函数（由 FastAPI 调度至工作线程池执行阻塞式 `urllib.request` 调用，不阻塞事件循环）。

- **请求级 Profile 凭据隔离**：每个 HTTP 处理函数均在请求内从 `services.services.secrets` 读取当前 Profile 作用域内的 `KANBOARD_URL`、`KANBOARD_API_TOKEN` 与 `KANBOARD_USER_ID`，不再回退进程级 `os.environ`，并在工作线程池中显式透传作用域。
- **界面分工与远程网关支持**：Web 控制台标签页（`dashboard/dist/index.js`）自身为只读界面，仅发起 `GET` 查询且不提供写入入口；Hermes 桌面端面板（`desktop/plugin.js`）支持完整读写操作，同时兼容本地网关以及基于令牌或登录态认证的远程网关。
- **默认语言与缓存**：后端默认返回英文错误提示与标签，前端 Web 控制台及桌面端均默认英文并随界面语言切换中文。读取接口默认带 **30 秒按 Profile 隔离的缓存**（传入 `?refresh=1` 可强制刷新）；所有写接口执行成功后自动失效缓存；任何上游异常均折叠为 HTTP 200 及 `{"ok": false, "error": "...", "detail": "..."}`，不向前端抛出 500，且错误响应永不缓存。

### 读取接口

| 路由 | 说明 |
|---|---|
| `GET /health` | 连通性检测（调用 `getVersion`） |
| `GET /board` | 全局概览：汇总统计、项目 5 列计数、全部开放任务与用户列表 |
| `GET /board/{project_id}` | 单项目泳道 × 列矩阵（仅开放卡片）、跨泳道计数及分类/用户/颜色元数据 |
| `GET /search?q=...&project_id=...` | 跨项目全局高级查找（自动将 `assignee:me` / `creator:me` 改写为当前用户，支持 `project:` 过滤） |
| `GET /board/{project_id}/search?q=...` | 单项目原生 `searchTasks` 高级搜索（支持开放/已关闭全量检索） |
| `GET /task/{task_id}` | 单条任务完整详情（含子任务、评论、标签、附件、内外关联及项目结构元数据） |
| `GET /project/{project_id}/settings` | 项目信息、全部列、全部泳道（含已停用）、分类与标签元数据 |
| `GET /file/{file_id}` | 以 Base64 JSON 形式下载任务附件 |
| `GET /project/{project_id}` | 兼容 v1 的旧路由别名，等价于 `/board/{project_id}` |

### 写入接口（供 Hermes 桌面端读写使用，兼容本地与远程网关）

| 路由 | 说明 |
|---|---|
| `POST /tasks` | 新建任务 |
| `PATCH /task/{task_id}` | 更新任务字段 |
| `POST /task/{task_id}/move` | 移动任务的列、泳道或排序位置 |
| `POST /task/{task_id}/close` · `POST /task/{task_id}/open` | 关闭或重新打开任务 |
| `DELETE /task/{task_id}` | 删除任务 |
| `POST /task/{task_id}/duplicate` | 复制任务到当前项目或指定项目 |
| `POST /task/{task_id}/move-project` | 跨项目移动任务 |
| `PUT /task/{task_id}/tags` | 全量更新任务标签 |
| `POST /task/{task_id}/files` · `DELETE /file/{file_id}` | 上传附件（上限 8 MB）或删除附件 |
| `POST /task/{task_id}/links` · `DELETE /task-link/{task_link_id}` | 添加或移除内部关联任务 |
| `POST /task/{task_id}/external-links` · `DELETE /task/{task_id}/external-link/{link_id}` | 添加或移除外部链接 |
| `POST /task/{task_id}/comments` · `PATCH /comment/{comment_id}` · `DELETE /comment/{comment_id}` | 评论增删改 |
| `POST /task/{task_id}/subtasks` · `PATCH /subtask/{subtask_id}` · `DELETE /subtask/{subtask_id}` | 子任务增删改及状态切换 |
| `POST /projects` · `PATCH /project/{project_id}` · `DELETE /project/{project_id}` | 项目增删改 |
| `POST /project/{project_id}/columns` · `PATCH /column/{column_id}` · `POST .../columns/position` · `DELETE /column/{column_id}` | 列增删改、WIP 限制与排序 |
| `POST /project/{project_id}/swimlanes` · `PATCH /swimlane/{swimlane_id}` · `POST .../swimlanes/position` · `POST .../toggle` · `DELETE .../swimlane/{swimlane_id}` | 泳道增删改、排序与启停 |
| `POST /project/{project_id}/categories` · `PATCH /category/{category_id}` · `DELETE /category/{category_id}` | 分类增删改 |

---

## Kanboard 1.2.x 接口实测兼容说明

以下行为均已在 Kanboard `v1.2.58` 实机验证并在后端做了统一适配：

- **看板已关闭卡片过滤**：`getBoard` 会返回仍留在开放列中的已关闭卡片（`is_active == 0`），而原版网页看板会隐藏它们；本插件过滤掉这些卡片并以 `nb_open_tasks` 作为列表头跨泳道计数，确保看板数字与原版完全一致。
- **子任务接口名称**：Kanboard JSON-RPC 不存在 `getSubtasks`（返回 `Method not found`），子任务列表统一使用 `getAllSubtasks` 读取。
- **任务复制与外部链接删除参数**：`duplicateTask` 在 1.2.58 中不可用，统一使用 `duplicateTaskToProject` 同时兼容同项目与跨项目复制；`removeExternalTaskLink` 要求同时传入 `task_id` 与 `link_id`。
- **令牌模式当前用户与 `assignee:me` 检索**：API 令牌认证下 `getMe` / `getMyDashboard` 返回 403，且 Kanboard 原生 `searchTasks` 会将 `assignee:me` / `creator:me` 当作 `owner_id = 0`（未指派）处理；本插件通过 `KANBOARD_USER_ID` 或 `getAllUsers` 首位用户解析当前用户，并在搜索前自动改写 `assignee:me` / `creator:me`，确保筛选结果准确。
- **外部跳转链接重建**：`getTask` 返回的 `url` 依赖 Kanboard 自身 `application_url`（常见为 `http://localhost/...`），插件统一基于配置的 `KANBOARD_URL` 重新拼接。

---

## 测试与校验

测试套件对全部上游请求进行了 Mock，运行过程不会发起真实网络请求：

```bash
uv run --no-project --with pytest --with fastapi --with httpx python -m pytest -v
```

校验插件清单、Agent 工具注册一致性、安全扫描及桌面端 SDK 边界：

```bash
hermes plugins validate .
```

检查前端脚本语法：

```bash
node --check desktop/plugin.js && node --check dashboard/dist/index.js
```

---

## 安全说明

- 仓库中不包含任何真实服务器地址、凭据或个人业务数据；Agent 工具通过 `hermes_sdk` 的 `ctx.services.secrets` 读取当前 Profile 作用域内的 `KANBOARD_URL` 与 `KANBOARD_API_TOKEN`，HTTP 路由通过 `dashboard_backend` 在每个请求内读取 `services.services.secrets`，全程不回退 `os.environ`、不读取磁盘文件、不跨 Profile 共享密钥或缓存。
- **界面只读与审批保护**：Web 控制台（`dashboard/dist/index.js`）仅提供只读浏览界面；Hermes 桌面端支持本地及令牌/登录远程网关上的完整读写；智能体调用 `kanboard_manage_subtask` 执行 `delete` 删除子任务前，通过 `pre_tool_call` 钩子返回 `RequestApproval` 要求人工审批（按具体子任务作用域隔离，避免单次放行泛化到无关子任务）。
- **重定向防护与隔离客户端**：JSON-RPC 客户端使用模块私有 `urllib.request` Opener（绝不修改进程全局 `urllib.request.install_opener`），在系统代理变化时自动刷新并拒绝一切 3xx 及跨源重定向，避免 HTTP Basic 令牌被带往其他主机或端口。
- **网络与权限披露**：插件仅向用户配置的 `KANBOARD_URL/jsonrpc.php` 发起 HTTP Basic 认证（携带 `KANBOARD_API_TOKEN`）的 JSON-RPC 请求；支持对项目、列、泳道、分类、任务、子任务、评论、标签、关联与附件执行读取、创建、修改及删除操作；无遥测、无外部第三方服务调用、无后台常驻进程、无 Shell 命令执行。
- **非官方声明**：本项目为社区非官方插件，与 Kanboard 官方及 Nous Research 均无隶属或背书关系。
- 后端强制校验 `KANBOARD_URL` 与外部链接仅允许 `http://` / `https://` 协议，附件上传校验合法 Base64 并限制单文件不超过 8 MB。
- `.gitignore` 已排除 `.env`、`.env.*`、`.venv/`、`__pycache__/` 等本地文件，切勿将真实 API 令牌写入日志或提交记录。

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
