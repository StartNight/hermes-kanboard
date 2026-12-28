(function () {
  "use strict";
  // Kanboard dashboard plugin — strictly read-only board rendered as a Hermes Web tab.
  // Four internal views (no routes added): overview, projects, swimlane board,
  // task detail. Deep-linkable via the URL hash (#/board/3, #/task/38).
  // Defaults to English; switches to Chinese only when an explicit zh locale is active.
  var SDK = window.__HERMES_PLUGIN_SDK__;
  if (!SDK || !window.__HERMES_PLUGINS__) return;

  var React = SDK.React, h = React.createElement, C = SDK.components;
  var useState = SDK.hooks.useState, useEffect = SDK.hooks.useEffect, useRef = SDK.hooks.useRef;
  var BASE = "/api/plugins/kanboard";

  var PRIORITY = ["P0", "P1", "P2", "P3"];

  // Kanboard colour ids -> theme variables (never raw colours; kb-c-* in style.css).
  var COLOR_IDS = ["grey", "blue", "green", "yellow", "orange", "red", "purple", "pink", "brown", "teal", "sky", "lime"];

  // ── i18n (English default; Chinese only on explicit zh locale) ──────────────

  var I18N = {
    en: {
      kicker: "Kanboard · Read-only",
      title: "Kanboard",
      subtitle: "Read-only Web Dashboard view (overview → projects → swimlane board → task detail). Use Hermes Desktop to create or edit tasks.",
      refresh: "Refresh",
      refreshing: "Refreshing…",
      updatedAt: "Updated at ",
      cachedTag: " · cached",
      loadingBoard: "Loading Kanboard…",
      loadingProject: "Loading project board…",
      loadingTask: "Loading task details…",
      failedProject: "Failed to load project board",
      failedTask: "Failed to load task details",
      unassigned: "Unassigned",
      closed: "Closed",
      overdue: "Overdue",
      overdueCount: " overdue",
      statProjects: "Projects",
      statProjectsHint: "All Kanboard projects",
      statOpen: "Open tasks",
      statOpenHint: "Active tasks across projects",
      statInProgress: "In progress",
      statInProgressHint: "In progress columns",
      statOverdue: "Overdue",
      statOverdueSome: "Needs attention",
      statOverdueNone: "None overdue",
      myProjects: "My projects",
      projectListLink: "Project list →",
      noProjects: "No projects found in Kanboard",
      myTasks: "My tasks",
      assignedToMe: "Assigned to me",
      allOpen: "All open",
      itemsSuffix: " items",
      boardLink: "Board →",
      noMineTasks: "No open tasks assigned to you. Switch to \"All open\" to browse all tasks.",
      noOpenTasks: "No open tasks",
      projectListTitle: "Projects",
      colId: "ID",
      colProject: "Project",
      colOpen: "Open",
      colClosed: "Closed",
      colOwner: "Owner",
      swimlaneCorner: "Swimlane / Column",
      crossSwimlaneTitle: "Open tasks across swimlanes",
      cardsSuffix: " cards",
      ownerPrefix: "Owner: ",
      emptyBoard: "This project has no swimlanes or tasks yet",
      taskDetailTitle: "Task details",
      openInKanboard: "Open in Kanboard ↗",
      fieldCreated: "Created",
      fieldMoved: "Moved",
      fieldStarted: "Started",
      fieldDue: "Due date",
      fieldEstimated: "Estimated",
      fieldSpent: "Time spent",
      fieldSubtasks: "Subtasks",
      fieldComments: "Comments",
      none: "None",
      subtaskProgressLabel: "Subtask progress ",
      subtaskDetailHint: " · Edit subtasks in Hermes Desktop or Kanboard",
      descriptionTitle: "Description",
      noDescription: "No description",
      commentsTitle: "Comments",
      noComments: "No comments yet",
      notConnectedTitle: "Kanboard is not connected",
      notConnectedFallback: "Unable to load Kanboard board data.",
      envHint: "Configure Kanboard credentials in your Hermes profile secrets:",
      envFooter: "Restart Hermes after updating secrets, then click Refresh.",
      crumbOverview: "Overview",
      crumbProjects: "Projects",
      back: "← Back",
      titleHours: "Spent / Estimated (hours)",
      titleSubtasks: "Subtask progress",
      titleAge: "Task age",
      titleColAge: "Time in column",
      titleComments: "Comments",
      agePrefix: "Age ",
      colAgePrefix: "Column ",
      dayUnit: "d",
      agoSuffix: " ago",
      cardCountTitleSuffix: " cards"
    },
    zh: {
      kicker: "Kanboard · 只读",
      title: "Kanboard",
      subtitle: "Web 控制台只读视图（概览 → 项目列表 → 泳道看板 → 任务详情）；如需新建或修改任务，请使用 Hermes 桌面端。",
      refresh: "刷新",
      refreshing: "刷新中…",
      updatedAt: "更新于 ",
      cachedTag: " · 缓存",
      loadingBoard: "正在读取 Kanboard…",
      loadingProject: "正在读取项目看板…",
      loadingTask: "正在读取任务详情…",
      failedProject: "项目看板读取失败",
      failedTask: "任务读取失败",
      unassigned: "未分配",
      closed: "已关闭",
      overdue: "逾期",
      overdueCount: " 逾期",
      statProjects: "项目",
      statProjectsHint: "全部 Kanboard 项目",
      statOpen: "开放任务",
      statOpenHint: "未关闭的任务",
      statInProgress: "进行中",
      statInProgressHint: "「进行中」列",
      statOverdue: "逾期",
      statOverdueSome: "需要尽快处理",
      statOverdueNone: "暂无逾期",
      myProjects: "我的项目",
      projectListLink: "项目列表页 →",
      noProjects: "Kanboard 里还没有项目",
      myTasks: "我的任务",
      assignedToMe: "指派给我",
      allOpen: "全部开放",
      itemsSuffix: " 项",
      boardLink: "看板 →",
      noMineTasks: "没有指派给你的开放任务，点「全部开放」查看所有任务。",
      noOpenTasks: "暂无开放任务",
      projectListTitle: "项目列表",
      colId: "ID",
      colProject: "项目",
      colOpen: "开放",
      colClosed: "关闭",
      colOwner: "负责人",
      swimlaneCorner: "泳道 / 列",
      crossSwimlaneTitle: "跨泳道任务数",
      cardsSuffix: " 张",
      ownerPrefix: "负责人 ",
      emptyBoard: "这个项目还没有泳道或任务",
      taskDetailTitle: "任务详情",
      openInKanboard: "在 Kanboard 中打开 ↗",
      fieldCreated: "创建",
      fieldMoved: "移动",
      fieldStarted: "开始",
      fieldDue: "截止",
      fieldEstimated: "估计耗时",
      fieldSpent: "已花耗时",
      fieldSubtasks: "子任务",
      fieldComments: "评论",
      none: "无",
      subtaskProgressLabel: "子任务进度 ",
      subtaskDetailHint: " · 请在 Hermes 桌面端或 Kanboard 中编辑明细",
      descriptionTitle: "描述",
      noDescription: "暂无描述",
      commentsTitle: "评论",
      noComments: "暂无评论",
      notConnectedTitle: "Kanboard 未连接",
      notConnectedFallback: "无法读取 Kanboard 看板数据。",
      envHint: "请在当前 Hermes Profile 的凭据配置中设置：",
      envFooter: "配置完成后重启 Hermes，再点击右上角「刷新」。",
      crumbOverview: "概览",
      crumbProjects: "项目列表",
      back: "← 返回",
      titleHours: "已花/估计（小时）",
      titleSubtasks: "子任务进度",
      titleAge: "存在天数",
      titleColAge: "在此栏天数",
      titleComments: "评论数",
      agePrefix: "存在 ",
      colAgePrefix: "此栏 ",
      dayUnit: "天",
      agoSuffix: "前",
      cardCountTitleSuffix: " 张"
    }
  };

  function detectLocale() {
    try {
      var raw = "";
      if (SDK && typeof SDK.locale === "string" && SDK.locale) raw = SDK.locale;
      else if (typeof document !== "undefined" && document.documentElement && document.documentElement.lang) {
        raw = document.documentElement.lang;
      }
      if (raw && /^zh\b/i.test(String(raw).trim())) return "zh";
    } catch (e) { /* ignore */ }
    return "en";
  }

  function makeT() {
    var lang = detectLocale();
    var dict = I18N[lang] || I18N.en;
    return function (key) {
      return dict[key] !== undefined ? dict[key] : (I18N.en[key] !== undefined ? I18N.en[key] : key);
    };
  }

  function pad(n) { return n < 10 ? "0" + n : String(n); }

  function fmtTime(epochSec) {
    if (!epochSec) return "—";
    var d = new Date(epochSec * 1000);
    return pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function fmtDate(epochSec) {
    if (!epochSec) return "";
    var d = new Date(epochSec * 1000);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function prioLabel(task) {
    if (task && task.priority_label) return task.priority_label;
    var p = task && typeof task.priority === "number" ? task.priority : 0;
    return PRIORITY[p] || "P" + p;
  }

  function daysLabel(n, t) {
    return n === null || n === undefined ? "" : n + t("dayUnit");
  }

  function hoursLabel(estimated, spent) {
    var hasEst = estimated !== null && estimated !== undefined;
    var hasSpent = spent !== null && spent !== undefined;
    // Kanboard stores 0 for "no time tracking" — show nothing in that case.
    if (!(estimated > 0) && !(spent > 0)) return "";
    var est = hasEst ? estimated : "?";
    var used = hasSpent ? spent : 0;
    return used + "/" + est + "h";
  }

  function subtaskProgress(task) {
    var total = task.nb_subtasks || 0;
    var done = task.nb_completed_subtasks || 0;
    if (!total) return null;
    return { done: done, total: total, pct: Math.round((done / total) * 100) };
  }

  function colorClass(colorId) {
    return COLOR_IDS.indexOf(colorId) >= 0 ? " kb-c-" + colorId : " kb-c-none";
  }

  function isUnassigned(name) {
    return !name || name === "Unassigned" || name === "未分配";
  }

  // ── tiny data cache (mirrors the backend's 30 s TTL) ────────────────────────

  var CACHE_TTL = 30 * 1000;
  var cache = {};

  function fetchCached(path, force, onDone, onFail) {
    var hit = cache[path];
    var now = Date.now();
    if (!force && hit && now - hit.at < CACHE_TTL) {
      onDone(hit.data, true);
      return;
    }
    var url = BASE + path + (force ? (path.indexOf("?") >= 0 ? "&" : "?") + "refresh=1" : "");
    SDK.fetchJSON(url)
      .then(function (res) {
        cache[path] = { at: Date.now(), data: res };
        onDone(res, false);
      })
      .catch(function (err) {
        onFail(String(err && err.message ? err.message : err));
      });
  }

  // ── hash deep links ─────────────────────────────────────────────────────────

  function parseHash() {
    try {
      var raw = (window.location.hash || "").replace(/^#/, "");
      var parts = raw.split("/").filter(Boolean);
      if (parts[0] === "projects") return { view: "projects" };
      if (parts[0] === "board" && parts[1]) return { view: "board", projectId: parseInt(parts[1], 10) };
      if (parts[0] === "task" && parts[1]) return { view: "task", taskId: parseInt(parts[1], 10) };
    } catch (e) { /* ignore */ }
    return null;
  }

  function hashFor(route) {
    if (route.view === "projects") return "#/projects";
    if (route.view === "board") return "#/board/" + route.projectId;
    if (route.view === "task") return "#/task/" + route.taskId;
    return "#/overview";
  }

  function syncHash(route) {
    try {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, "", hashFor(route));
      }
    } catch (e) { /* ignore */ }
  }

  // ── shared bits ─────────────────────────────────────────────────────────────

  function StatCard(props) {
    return h(C.Card, { className: "kb-stat" + (props.danger ? " kb-stat-danger" : "") },
      h(C.CardContent, { className: "kb-stat-body" },
        h("div", { className: "kb-stat-label" }, props.label),
        h("div", { className: "kb-stat-value" }, String(props.value)),
        props.hint ? h("div", { className: "kb-stat-hint" }, props.hint) : null
      )
    );
  }

  function ColumnBar(props) {
    var columns = props.columns || [];
    var total = props.total || 0;
    var t = props.t;
    if (!columns.length) return null;
    return h("div", { className: "kb-bar-wrap" },
      h("div", { className: "kb-bar" + (total > 0 ? "" : " kb-bar-empty") },
        columns.map(function (c, i) {
          var pct = total > 0 ? (c.count / total) * 100 : 0;
          return h("div", {
            key: (c.id || "x") + "-" + i,
            className: "kb-seg kb-seg-" + (i % 6),
            style: { width: pct + "%" },
            title: c.title + ": " + c.count + t("cardCountTitleSuffix")
          });
        })
      )
    );
  }

  function ColumnCounters(props) {
    var columns = props.columns || [];
    if (!columns.length) return null;
    return h("div", { className: "kb-counters" },
      columns.map(function (c, i) {
        return h("span", { key: (c.id || "x") + "-" + i, className: "kb-counter" + (c.count ? " kb-counter-on" : "") },
          h("span", { className: "kb-counter-dot kb-seg-dot-" + (i % 6) }),
          c.title + " " + c.count
        );
      })
    );
  }

  function TaskMeta(props) {
    var task = props.task;
    var t = props.t;
    var prog = subtaskProgress(task);
    var hours = hoursLabel(task.time_estimated, task.time_spent);
    var bits = [];
    if (task.category_name) bits.push(h("span", { key: "cat", className: "kb-tag" }, task.category_name));
    bits.push(h("span", { key: "owner", className: "kb-meta-owner" }, isUnassigned(task.owner_name) ? t("unassigned") : task.owner_name));
    bits.push(h("span", { key: "prio", className: "kb-prio" }, prioLabel(task)));
    if (hours) bits.push(h("span", { key: "hours", title: t("titleHours") }, "⏱ " + hours));
    if (prog) bits.push(h("span", { key: "sub", title: t("titleSubtasks") }, "☑ " + prog.done + "/" + prog.total + " (" + prog.pct + "%)"));
    if (task.age_days !== null && task.age_days !== undefined) bits.push(h("span", { key: "age", title: t("titleAge") }, t("agePrefix") + daysLabel(task.age_days, t)));
    if (task.column_age_days !== null && task.column_age_days !== undefined) bits.push(h("span", { key: "colage", title: t("titleColAge") }, t("colAgePrefix") + daysLabel(task.column_age_days, t)));
    if (task.nb_comments) bits.push(h("span", { key: "comments", title: t("titleComments") }, "💬 " + task.nb_comments));
    return h("div", { className: "kb-task-meta" }, bits);
  }

  function TaskRow(props) {
    var task = props.task;
    var t = props.t;
    var path = [task.project_name || props.projectName, task.swimlane_name, task.column_name].filter(Boolean);
    return h("button", {
      type: "button",
      className: "kb-task kb-task-btn" + (task.is_overdue ? " kb-task-overdue" : ""),
      onClick: function () { props.onOpen(task); }
    },
      h("span", { className: "kb-task-dot" + colorClass(task.color_id) }),
      h("div", { className: "kb-task-main" },
        h("div", { className: "kb-task-head" },
          h("span", { className: "kb-task-id" }, "#" + task.id),
          h("span", { className: "kb-task-title" }, task.title),
          task.is_active === false ? h("span", { className: "kb-badge kb-badge-closed" }, t("closed")) : null,
          task.is_overdue ? h("span", { className: "kb-badge kb-badge-overdue" }, t("overdue")) : null
        ),
        path.length ? h("div", { className: "kb-task-path" }, path.join(" > ")) : null,
        h(TaskMeta, { task: task, t: t })
      )
    );
  }

  // ── V1 — overview ───────────────────────────────────────────────────────────

  function ProjectRow(props) {
    var p = props.project;
    var t = props.t;
    return h("button", {
      type: "button",
      className: "kb-proj",
      onClick: function () { props.onOpenBoard(p); }
    },
      h("div", { className: "kb-proj-top" },
        h("span", { className: "kb-proj-id" }, "#" + p.id),
        h("span", { className: "kb-proj-name" }, p.name),
        p.overdue_count > 0
          ? h("span", { className: "kb-badge kb-badge-overdue" }, p.overdue_count + t("overdueCount"))
          : null,
        h("span", { className: "kb-proj-owner" }, isUnassigned(p.owner_name) ? t("unassigned") : p.owner_name),
        h("span", { className: "kb-proj-go" }, "▸")
      ),
      h(ColumnCounters, { columns: p.columns }),
      h(ColumnBar, { columns: p.columns, total: p.task_count || 0, t: t })
    );
  }

  function OverviewView(props) {
    var data = props.data;
    var summary = data.summary || {};
    var projects = data.projects || [];
    var tasks = data.tasks || [];
    var me = data.me || null;
    var t = props.t;
    var scopeState = useState("mine");            // "mine" | "all"
    var scope = scopeState[0], setScope = scopeState[1];

    var mineCount = 0;
    tasks.forEach(function (row) { if (row.is_mine) mineCount += 1; });
    var shown = scope === "mine" ? tasks.filter(function (row) { return row.is_mine; }) : tasks;

    var groups = [];
    var byProject = {};
    shown.forEach(function (row) {
      var key = row.project_id;
      if (!byProject[key]) {
        byProject[key] = { id: key, name: row.project_name, rows: [] };
        groups.push(byProject[key]);
      }
      byProject[key].rows.push(row);
    });

    return h(React.Fragment, null,
      h("div", { className: "kb-stats" },
        h(StatCard, { label: t("statProjects"), value: summary.projects || 0, hint: t("statProjectsHint") }),
        h(StatCard, { label: t("statOpen"), value: summary.open_tasks || 0, hint: t("statOpenHint") }),
        h(StatCard, { label: t("statInProgress"), value: summary.in_progress || 0, hint: t("statInProgressHint") }),
        h(StatCard, {
          label: t("statOverdue"), value: summary.overdue || 0,
          hint: (summary.overdue || 0) > 0 ? t("statOverdueSome") : t("statOverdueNone"),
          danger: (summary.overdue || 0) > 0
        })
      ),

      h("div", { className: "kb-section" },
        h("div", { className: "kb-section-head" },
          h("h2", { className: "kb-section-title" }, t("myProjects") + " (" + projects.length + ")"),
          h("button", { type: "button", className: "kb-link", onClick: function () { props.onOpenProjects(); } },
            t("projectListLink"))
        ),
        projects.length
          ? h("div", { className: "kb-list-col" }, projects.map(function (p) {
              return h(ProjectRow, { key: p.id, project: p, t: t, onOpenBoard: props.onOpenBoard });
            }))
          : h("div", { className: "kb-list-empty" }, t("noProjects"))
      ),

      h("div", { className: "kb-section" },
        h("div", { className: "kb-section-head" },
          h("h2", { className: "kb-section-title" },
            t("myTasks") + (me ? " (" + me.name + ")" : "")),
          h("div", { className: "kb-segctl" },
            h("button", {
              type: "button",
              className: "kb-segctl-btn" + (scope === "mine" ? " kb-segctl-on" : ""),
              onClick: function () { setScope("mine"); }
            }, t("assignedToMe") + " " + mineCount),
            h("button", {
              type: "button",
              className: "kb-segctl-btn" + (scope === "all" ? " kb-segctl-on" : ""),
              onClick: function () { setScope("all"); }
            }, t("allOpen") + " " + tasks.length)
          )
        ),
        groups.length
          ? groups.map(function (g) {
              return h("div", { key: g.id, className: "kb-group" },
                h("div", { className: "kb-group-head" },
                  h("span", { className: "kb-group-name" }, g.name),
                  h("span", { className: "kb-group-count" }, g.rows.length + t("itemsSuffix")),
                  h("button", { type: "button", className: "kb-link", onClick: function () { props.onOpenBoard({ id: g.id, name: g.name }); } },
                    t("boardLink"))
                ),
                g.rows.map(function (row) {
                  return h(TaskRow, { key: row.id, task: row, projectName: g.name, t: t, onOpen: props.onOpenTask });
                })
              );
            })
          : h("div", { className: "kb-list-empty" },
              scope === "mine" ? t("noMineTasks") : t("noOpenTasks"))
      )
    );
  }

  // ── V3 — project list ───────────────────────────────────────────────────────

  function ProjectsView(props) {
    var projects = props.projects || [];
    var t = props.t;
    return h("div", { className: "kb-section" },
      h("div", { className: "kb-section-head" },
        h("h2", { className: "kb-board-title" }, t("projectListTitle") + " (" + projects.length + ")")
      ),
      h("div", { className: "kb-table" },
        h("div", { className: "kb-table-head" },
          h("span", { className: "kb-th kb-th-id" }, t("colId")),
          h("span", { className: "kb-th" }, t("colProject")),
          h("span", { className: "kb-th kb-th-num" }, t("colOpen")),
          h("span", { className: "kb-th kb-th-num" }, t("colClosed")),
          h("span", { className: "kb-th kb-th-owner" }, t("colOwner")),
          h("span", { className: "kb-th kb-th-go" }, "")
        ),
        projects.length
          ? projects.map(function (p) {
              return h("button", {
                key: p.id, type: "button", className: "kb-tr",
                onClick: function () { props.onOpenBoard(p); }
              },
                h("span", { className: "kb-td kb-td-id" }, "#" + p.id),
                h("span", { className: "kb-td kb-td-name" }, p.name),
                h("span", { className: "kb-td kb-td-num" }, String(p.task_count || 0)),
                h("span", { className: "kb-td kb-td-num" }, String(p.closed_count || 0)),
                h("span", { className: "kb-td kb-td-owner" }, isUnassigned(p.owner_name) ? t("unassigned") : p.owner_name),
                h("span", { className: "kb-td kb-td-go" }, "▸")
              );
            })
          : h("div", { className: "kb-list-empty" }, t("noProjects"))
      )
    );
  }

  // ── V2 — swimlane x column board ────────────────────────────────────────────

  function BoardCard(props) {
    var card = props.card;
    var t = props.t;
    var prog = subtaskProgress(card);
    var hours = hoursLabel(card.time_estimated, card.time_spent);
    return h("button", {
      type: "button",
      className: "kb-card" + colorClass(card.color_id) + (card.is_overdue ? " kb-card-overdue" : "") + (card.is_active === false ? " kb-card-closed" : ""),
      onClick: function () { props.onOpen(card); }
    },
      h("div", { className: "kb-card-top" },
        h("span", { className: "kb-card-id" }, "#" + card.id),
        h("span", { className: "kb-card-prio" }, prioLabel(card)),
        card.is_active === false ? h("span", { className: "kb-badge kb-badge-closed" }, t("closed")) : null,
        card.is_overdue ? h("span", { className: "kb-badge kb-badge-overdue" }, t("overdue")) : null
      ),
      h("div", { className: "kb-card-title" }, card.title),
      h("div", { className: "kb-card-tags" },
        card.category_name ? h("span", { className: "kb-tag" }, card.category_name) : null,
        !isUnassigned(card.owner_name)
          ? h("span", { className: "kb-card-owner" }, card.owner_name) : null
      ),
      h("div", { className: "kb-card-meta" },
        card.age_days !== null && card.age_days !== undefined
          ? h("span", { title: t("titleAge") }, daysLabel(card.age_days, t)) : null,
        card.column_age_days !== null && card.column_age_days !== undefined
          ? h("span", { title: t("titleColAge") }, "⇥ " + daysLabel(card.column_age_days, t)) : null,
        prog ? h("span", { title: t("titleSubtasks") }, "☑ " + prog.done + "/" + prog.total) : null,
        hours ? h("span", { title: t("titleHours") }, "⏱ " + hours) : null,
        card.nb_comments ? h("span", { title: t("titleComments") }, "💬 " + card.nb_comments) : null
      )
    );
  }

  function BoardView(props) {
    var board = props.board;
    var t = props.t;
    // Empty swimlanes (usually the default one) start folded so the real lanes
    // are visible without scrolling — they stay one click away.
    var collapsedState = useState(function () {
      var init = {};
      var lanes = board.swimlanes || [];
      var hasCards = lanes.some(function (lane) { return (lane.task_count || 0) > 0; });
      if (hasCards) {
        lanes.forEach(function (lane) {
          if ((lane.task_count || 0) === 0) init[lane.id] = true;
        });
      }
      return init;
    });
    var collapsed = collapsedState[0], setCollapsed = collapsedState[1];

    var lanes = board.swimlanes || [];
    var columnTitles = [];
    var seen = {};
    lanes.forEach(function (lane) {
      (lane.columns || []).forEach(function (col) {
        if (!seen[col.id]) { seen[col.id] = true; columnTitles.push({ id: col.id, title: col.title }); }
      });
    });
    // cross-swimlane counter: read from the first lane that carries the column
    var acrossMap = {};
    lanes.forEach(function (lane) {
      (lane.columns || []).forEach(function (col) {
        if (acrossMap[col.id] === undefined) acrossMap[col.id] = col.count_across_swimlanes;
      });
    });

    function toggle(laneId) {
      var next = {};
      Object.keys(collapsed).forEach(function (k) { next[k] = collapsed[k]; });
      next[laneId] = !next[laneId];
      setCollapsed(next);
    }

    var gridStyle = { gridTemplateColumns: "168px repeat(" + Math.max(columnTitles.length, 1) + ", minmax(184px, 1fr))" };
    var cells = [];
    cells.push(h("div", { key: "corner", className: "kb-bg-corner" }, t("swimlaneCorner")));
    columnTitles.forEach(function (col) {
      var across = acrossMap[col.id];
      cells.push(h("div", { key: "head-" + col.id, className: "kb-bg-colhead" },
        h("span", { className: "kb-bg-colname" }, col.title),
        h("span", { className: "kb-bg-count", title: t("crossSwimlaneTitle") }, String(across === undefined ? 0 : across))
      ));
    });

    lanes.forEach(function (lane) {
      var isCollapsed = !!collapsed[lane.id];
      if (isCollapsed) {
        cells.push(h("button", {
          key: "lane-" + lane.id, type: "button", className: "kb-bg-lane kb-bg-lane-folded",
          style: { gridColumn: "1 / -1" },
          onClick: function () { toggle(lane.id); }
        },
          h("span", { className: "kb-bg-lanename" }, "▸ " + lane.name),
          h("span", { className: "kb-bg-lanecount" }, (lane.task_count || 0) + t("cardsSuffix"))
        ));
        return;
      }
      cells.push(h("button", {
        key: "lane-" + lane.id, type: "button", className: "kb-bg-lane",
        onClick: function () { toggle(lane.id); }
      },
        h("span", { className: "kb-bg-lanename" }, "▾ " + lane.name),
        h("span", { className: "kb-bg-lanecount" }, (lane.task_count || 0) + t("cardsSuffix"))
      ));
      columnTitles.forEach(function (colMeta) {
        var col = null;
        (lane.columns || []).forEach(function (c) { if (c.id === colMeta.id) col = c; });
        var list = (col && col.tasks) || [];
        cells.push(h("div", { key: "cell-" + lane.id + "-" + colMeta.id, className: "kb-bg-cell" },
          list.length
            ? list.map(function (card) {
                return h(BoardCard, { key: card.id, card: card, t: t, onOpen: props.onOpenTask });
              })
            : null
        ));
      });
    });

    return h("div", { className: "kb-section" },
      h("div", { className: "kb-section-head" },
        h("h2", { className: "kb-board-title" }, "#" + board.id + " " + board.name),
        h("span", { className: "kb-board-owner" }, t("ownerPrefix") + (isUnassigned(board.owner_name) ? t("unassigned") : board.owner_name)),
        h("span", { className: "kb-board-total" },
          lanes.reduce(function (n, lane) { return n + (lane.task_count || 0); }, 0) + t("cardsSuffix"))
      ),
      board.description ? h("p", { className: "kb-board-desc" }, board.description) : null,
      lanes.length
        ? h("div", { className: "kb-bg", style: gridStyle }, cells)
        : h("div", { className: "kb-list-empty" }, t("emptyBoard"))
    );
  }

  // ── V4 — task detail ────────────────────────────────────────────────────────

  function Field(props) {
    return h("div", { className: "kb-field" },
      h("span", { className: "kb-field-label" }, props.label),
      h("span", { className: "kb-field-value" }, props.children || props.value || "—")
    );
  }

  function TaskView(props) {
    var task = props.task;
    var t = props.t;
    if (task.ok === false) {
      return h("div", { className: "kb-section" },
        h("div", { className: "kb-section-head" },
          h("h2", { className: "kb-board-title" }, t("taskDetailTitle"))
        ),
        h("div", { className: "kb-detail-error" }, task.error || t("failedTask"))
      );
    }
    var prog = subtaskProgress(task);
    var path = [task.project_name, task.swimlane_name, task.column_name].filter(Boolean);
    var comments = task.comments || [];

    return h("div", { className: "kb-section" },
      h("div", { className: "kb-section-head" },
        h("h2", { className: "kb-board-title kb-task-detail-title" },
          h("span", { className: "kb-task-detail-id" }, "#" + task.id),
          task.title)
      ),
      path.length ? h("div", { className: "kb-task-path kb-task-detail-path" }, path.join(" > ")) : null,

      h("div", { className: "kb-task-detail-top" },
        h("span", { className: "kb-task-dot" + colorClass(task.color_id) }),
        h("span", { className: "kb-prio" }, prioLabel(task)),
        task.category_name ? h("span", { className: "kb-tag" }, task.category_name) : null,
        task.is_active === false ? h("span", { className: "kb-badge kb-badge-closed" }, t("closed")) : null,
        task.is_overdue ? h("span", { className: "kb-badge kb-badge-overdue" }, t("overdue")) : null,
        task.owner_name ? h("span", { className: "kb-meta-owner" }, t("ownerPrefix") + (isUnassigned(task.owner_name) ? t("unassigned") : task.owner_name)) : null,
        h("a", {
          className: "kb-extlink",
          href: task.url,
          target: "_blank",
          rel: "noopener noreferrer"
        }, t("openInKanboard"))
      ),

      h("div", { className: "kb-fields" },
        h(Field, { label: t("fieldCreated"), value: fmtDate(task.date_creation) ? fmtDate(task.date_creation) + " (" + daysLabel(task.age_days, t) + t("agoSuffix") + ")" : "—" }),
        h(Field, { label: t("fieldMoved"), value: fmtDate(task.date_moved) ? fmtDate(task.date_moved) + " (" + daysLabel(task.column_age_days, t) + t("agoSuffix") + ")" : "—" }),
        h(Field, { label: t("fieldStarted"), value: fmtDate(task.date_started) || "—" }),
        h(Field, { label: t("fieldDue"), value: fmtDate(task.date_due) || "—" }),
        h(Field, { label: t("fieldEstimated"), value: task.time_estimated === null || task.time_estimated === undefined ? "—" : task.time_estimated + "h" }),
        h(Field, { label: t("fieldSpent"), value: task.time_spent === null || task.time_spent === undefined ? "—" : task.time_spent + "h" }),
        h(Field, { label: t("fieldSubtasks"), value: task.nb_subtasks ? task.nb_completed_subtasks + " / " + task.nb_subtasks + " (" + Math.round((task.nb_completed_subtasks / task.nb_subtasks) * 100) + "%)" : t("none") }),
        h(Field, { label: t("fieldComments"), value: String(comments.length) })
      ),

      prog
        ? h("div", { className: "kb-prog" },
            h("div", { className: "kb-prog-bar" },
              h("div", { className: "kb-prog-fill", style: { width: prog.pct + "%" } })),
            h("div", { className: "kb-prog-label" },
              t("subtaskProgressLabel") + prog.pct + "% (" + prog.done + "/" + prog.total + ")" + t("subtaskDetailHint"))
          )
        : null,

      h("div", { className: "kb-block" },
        h("h3", { className: "kb-block-title" }, t("descriptionTitle")),
        task.description
          ? h("div", { className: "kb-desc" }, task.description)
          : h("div", { className: "kb-block-empty" }, t("noDescription"))
      ),

      h("div", { className: "kb-block" },
        h("h3", { className: "kb-block-title" }, t("commentsTitle") + " (" + comments.length + ")"),
        comments.length
          ? comments.map(function (c) {
              return h("div", { key: c.id, className: "kb-comment" },
                h("div", { className: "kb-comment-head" },
                  h("span", { className: "kb-comment-author" }, isUnassigned(c.user_name) ? t("unassigned") : c.user_name),
                  h("span", { className: "kb-comment-date" }, fmtDate(c.date_creation))
                ),
                h("div", { className: "kb-comment-text" }, c.text)
              );
            })
          : h("div", { className: "kb-block-empty" }, t("noComments"))
      )
    );
  }

  // ── error / empty ───────────────────────────────────────────────────────────

  function EmptyState(props) {
    var data = props.data || {};
    var t = props.t;
    return h(C.Card, { className: "kb-empty" },
      h(C.CardContent, { className: "kb-empty-body" },
        h("h3", { className: "kb-empty-title" }, t("notConnectedTitle")),
        h("p", { className: "kb-empty-msg" },
          data.error || props.err || t("notConnectedFallback")),
        h("p", { className: "kb-empty-hint" }, t("envHint")),
        h("pre", { className: "kb-code" },
          "KANBOARD_URL=https://your-kanboard.example.com\nKANBOARD_API_TOKEN=your-api-token"),
        h("p", { className: "kb-empty-hint" }, t("envFooter"))
      )
    );
  }

  // ── shell ───────────────────────────────────────────────────────────────────

  function Page() {
    var t = makeT();
    var initial = parseHash() || { view: "overview" };
    var routeState = useState(initial);
    var route = routeState[0], setRoute = routeState[1];
    var histRef = useRef([]);

    var boardState = useState(null), board = boardState[0], setBoard = boardState[1];
    var boardErrState = useState(null), boardErr = boardErrState[0], setBoardErr = boardErrState[1];
    var boardLoadingState = useState(false), boardLoading = boardLoadingState[0], setBoardLoading = boardLoadingState[1];

    var taskState = useState(null), task = taskState[0], setTask = taskState[1];
    var taskErrState = useState(null), taskErr = taskErrState[0], setTaskErr = taskErrState[1];
    var taskLoadingState = useState(false), taskLoading = taskLoadingState[0], setTaskLoading = taskLoadingState[1];

    var dataState = useState(null), data = dataState[0], setData = dataState[1];
    var errState = useState(null), err = errState[0], setErr = errState[1];
    var loadState = useState(true), loading = loadState[0], setLoading = loadState[1];
    var refState = useState(false), refreshing = refState[0], setRefreshing = refState[1];
    var seqRef = useRef(0);

    function loadBoard(force) {
      if (force) setRefreshing(true); else setLoading(true);
      setErr(null);
      var mySeq = seqRef.current + 1;
      seqRef.current = mySeq;
      fetchCached("/board", force,
        function (res) { if (seqRef.current === mySeq) { setData(res); setLoading(false); setRefreshing(false); } },
        function (msg) { if (seqRef.current === mySeq) { setErr(msg); setLoading(false); setRefreshing(false); } });
    }

    useEffect(function () {
      loadBoard(false);
      function onHash() {
        var r = parseHash();
        if (r) setRoute(r);
      }
      window.addEventListener("hashchange", onHash);
      return function () { window.removeEventListener("hashchange", onHash); };
    }, []);

    // load detail payloads whenever the route asks for one
    useEffect(function () {
      if (route.view === "board" && route.projectId) {
        var pid = route.projectId;
        var mySeq = seqRef.current + 1;
        seqRef.current = mySeq;
        setBoard(null); setBoardErr(null); setBoardLoading(true);
        fetchCached("/board/" + pid, false,
          function (res) { if (seqRef.current === mySeq) { setBoard(res); setBoardLoading(false); } },
          function (msg) { if (seqRef.current === mySeq) { setBoardErr(msg); setBoardLoading(false); } });
      } else if (route.view === "task" && route.taskId) {
        var tid = route.taskId;
        var myTaskSeq = seqRef.current + 1;
        seqRef.current = myTaskSeq;
        setTask(null); setTaskErr(null); setTaskLoading(true);
        fetchCached("/task/" + tid, false,
          function (res) { if (seqRef.current === myTaskSeq) { setTask(res); setTaskLoading(false); } },
          function (msg) { if (seqRef.current === myTaskSeq) { setTaskErr(msg); setTaskLoading(false); } });
      }
    }, [route.view, route.projectId, route.taskId]);

    function go(next) {
      if (route.view !== next.view || route.projectId !== next.projectId || route.taskId !== next.taskId) {
        histRef.current.push({ view: route.view, projectId: route.projectId, taskId: route.taskId });
      }
      syncHash(next);
      setRoute(next);
    }

    function back() {
      var prev = histRef.current.pop() || { view: "overview" };
      syncHash(prev);
      setRoute(prev);
    }

    function openBoard(project) { go({ view: "board", projectId: project.id }); }
    function openTask(row) { go({ view: "task", taskId: row.id }); }

    function breadcrumb() {
      var parts = [];
      parts.push(h("button", {
        key: "ov", type: "button", className: "kb-crumb" + (route.view === "overview" ? " kb-crumb-cur" : ""),
        onClick: function () { if (route.view !== "overview") go({ view: "overview" }); }
      }, t("crumbOverview")));
      parts.push(h("span", { key: "s1", className: "kb-crumb-sep" }, "›"));
      parts.push(h("button", {
        key: "pr", type: "button", className: "kb-crumb" + (route.view === "projects" ? " kb-crumb-cur" : ""),
        onClick: function () { if (route.view !== "projects") go({ view: "projects" }); }
      }, t("crumbProjects")));
      if (route.view === "board" || route.view === "task") {
        parts.push(h("span", { key: "s2", className: "kb-crumb-sep" }, "›"));
        var boardName = board && board.id === route.projectId ? board.name : (task && task.project_name) || "";
        if (route.view === "board") {
          parts.push(h("span", { key: "bd", className: "kb-crumb kb-crumb-cur" }, boardName || ("#" + route.projectId)));
        } else {
          var targetProject = (task && task.project_id) || (board && board.id);
          parts.push(h("button", {
            key: "bd", type: "button", className: "kb-crumb",
            onClick: function () { if (targetProject) go({ view: "board", projectId: targetProject }); }
          }, boardName || ("#" + targetProject)));
        }
      }
      if (route.view === "task") {
        parts.push(h("span", { key: "s3", className: "kb-crumb-sep" }, "›"));
        parts.push(h("span", { key: "tk", className: "kb-crumb kb-crumb-cur" }, "#" + route.taskId));
      }
      return h("div", { className: "kb-crumbs" },
        route.view !== "overview"
          ? h("button", { type: "button", className: "kb-back", onClick: back }, t("back"))
          : null,
        parts
      );
    }

    if (loading && !data) {
      return h("div", { className: "kb-page" }, h("div", { className: "kb-loading" }, t("loadingBoard")));
    }

    var unreachable = !!err || (data && data.ok === false);
    var projects = (data && data.projects) || [];

    var body;
    if (unreachable) {
      body = h(EmptyState, { data: data, err: err, t: t });
    } else if (route.view === "projects") {
      body = h(ProjectsView, { projects: projects, t: t, onOpenBoard: openBoard, onBack: back });
    } else if (route.view === "board") {
      if (boardErr) {
        body = h("div", { className: "kb-detail-error" }, boardErr);
      } else if (boardLoading || !board) {
        body = h("div", { className: "kb-loading" }, t("loadingProject"));
      } else if (board.ok === false) {
        body = h("div", { className: "kb-detail-error" }, board.error || t("failedProject"));
      } else {
        body = h(BoardView, { board: board, t: t, onOpenTask: openTask, onBack: back });
      }
    } else if (route.view === "task") {
      if (taskErr) {
        body = h("div", { className: "kb-detail-error" }, taskErr);
      } else if (taskLoading || !task) {
        body = h("div", { className: "kb-loading" }, t("loadingTask"));
      } else {
        body = h(TaskView, { task: task, t: t, onBack: back });
      }
    } else {
      body = h(OverviewView, {
        data: data,
        t: t,
        onOpenBoard: openBoard,
        onOpenTask: openTask,
        onOpenProjects: function () { go({ view: "projects" }); }
      });
    }

    var stamp = data && data.fetched_at
      ? t("updatedAt") + fmtTime(data.fetched_at) + (data.cached ? t("cachedTag") : "")
      : "";

    return h("div", { className: "kb-page" },
      h("div", { className: "kb-head" },
        h("div", null,
          h("div", { className: "kb-kicker" }, t("kicker")),
          h("h1", { className: "kb-title" }, t("title")),
          h("p", { className: "kb-sub" }, t("subtitle"))
        ),
        h("div", { className: "kb-actions" },
          stamp ? h("span", { className: "kb-stamp" }, stamp) : null,
          h(C.Button, { onClick: function () { loadBoard(true); }, disabled: refreshing },
            refreshing ? t("refreshing") : t("refresh"))
        )
      ),
      unreachable ? null : breadcrumb(),
      body
    );
  }

  window.__HERMES_PLUGINS__.register("kanboard", Page);
})();
