(function () {
  "use strict";
  // Kanboard dashboard plugin — read-only board rendered as a Hermes tab.
  // Four internal views (no routes added): overview, projects, swimlane board,
  // task detail. Deep-linkable via the URL hash (#/board/3, #/task/38).
  var SDK = window.__HERMES_PLUGIN_SDK__;
  if (!SDK || !window.__HERMES_PLUGINS__) return;

  var React = SDK.React, h = React.createElement, C = SDK.components;
  var useState = SDK.hooks.useState, useEffect = SDK.hooks.useEffect, useRef = SDK.hooks.useRef;
  var BASE = "/api/plugins/kanboard";

  var PRIORITY = ["P0", "P1", "P2", "P3"];

  // Kanboard colour ids -> theme variables (never raw colours; kb-c-* in style.css).
  var COLOR_IDS = ["grey", "blue", "green", "yellow", "orange", "red", "purple", "pink", "brown", "teal", "sky", "lime"];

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

  function daysLabel(n) {
    return n === null || n === undefined ? "" : n + "天";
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
    if (!columns.length) return null;
    return h("div", { className: "kb-bar-wrap" },
      h("div", { className: "kb-bar" + (total > 0 ? "" : " kb-bar-empty") },
        columns.map(function (c, i) {
          var pct = total > 0 ? (c.count / total) * 100 : 0;
          return h("div", {
            key: (c.id || "x") + "-" + i,
            className: "kb-seg kb-seg-" + (i % 6),
            style: { width: pct + "%" },
            title: c.title + "：" + c.count + " 张"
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
    var t = props.task;
    var prog = subtaskProgress(t);
    var hours = hoursLabel(t.time_estimated, t.time_spent);
    var bits = [];
    if (t.category_name) bits.push(h("span", { key: "cat", className: "kb-tag" }, t.category_name));
    bits.push(h("span", { key: "owner", className: "kb-meta-owner" }, t.owner_name || "未分配"));
    bits.push(h("span", { key: "prio", className: "kb-prio" }, prioLabel(t)));
    if (hours) bits.push(h("span", { key: "hours", title: "已花/估计（小时）" }, "⏱ " + hours));
    if (prog) bits.push(h("span", { key: "sub", title: "子任务进度" }, "☑ " + prog.done + "/" + prog.total + " (" + prog.pct + "%)"));
    if (t.age_days !== null && t.age_days !== undefined) bits.push(h("span", { key: "age", title: "存在天数" }, "存在 " + daysLabel(t.age_days)));
    if (t.column_age_days !== null && t.column_age_days !== undefined) bits.push(h("span", { key: "colage", title: "在此栏天数" }, "此栏 " + daysLabel(t.column_age_days)));
    if (t.nb_comments) bits.push(h("span", { key: "comments", title: "评论数" }, "💬 " + t.nb_comments));
    return h("div", { className: "kb-task-meta" }, bits);
  }

  function TaskRow(props) {
    var t = props.task;
    var path = [t.project_name || props.projectName, t.swimlane_name, t.column_name].filter(Boolean);
    return h("button", {
      type: "button",
      className: "kb-task kb-task-btn" + (t.is_overdue ? " kb-task-overdue" : ""),
      onClick: function () { props.onOpen(t); }
    },
      h("span", { className: "kb-task-dot" + colorClass(t.color_id) }),
      h("div", { className: "kb-task-main" },
        h("div", { className: "kb-task-head" },
          h("span", { className: "kb-task-id" }, "#" + t.id),
          h("span", { className: "kb-task-title" }, t.title),
          t.is_active === false ? h("span", { className: "kb-badge kb-badge-closed" }, "已关闭") : null,
          t.is_overdue ? h("span", { className: "kb-badge kb-badge-overdue" }, "逾期") : null
        ),
        path.length ? h("div", { className: "kb-task-path" }, path.join(" > ")) : null,
        h(TaskMeta, { task: t })
      )
    );
  }

  // ── V1 — overview ───────────────────────────────────────────────────────────

  function ProjectRow(props) {
    var p = props.project;
    return h("button", {
      type: "button",
      className: "kb-proj",
      onClick: function () { props.onOpenBoard(p); }
    },
      h("div", { className: "kb-proj-top" },
        h("span", { className: "kb-proj-id" }, "#" + p.id),
        h("span", { className: "kb-proj-name" }, p.name),
        p.overdue_count > 0
          ? h("span", { className: "kb-badge kb-badge-overdue" }, p.overdue_count + " 逾期")
          : null,
        h("span", { className: "kb-proj-owner" }, p.owner_name || "未分配"),
        h("span", { className: "kb-proj-go" }, "▸")
      ),
      h(ColumnCounters, { columns: p.columns }),
      h(ColumnBar, { columns: p.columns, total: p.task_count || 0 })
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
        h(StatCard, { label: "项目", value: summary.projects || 0, hint: "全部 Kanboard 项目" }),
        h(StatCard, { label: "开放任务", value: summary.open_tasks || 0, hint: "未关闭的任务" }),
        h(StatCard, { label: "进行中", value: summary.in_progress || 0, hint: "「进行中」列" }),
        h(StatCard, {
          label: "逾期", value: summary.overdue || 0,
          hint: (summary.overdue || 0) > 0 ? "需要尽快处理" : "暂无逾期",
          danger: (summary.overdue || 0) > 0
        })
      ),

      h("div", { className: "kb-section" },
        h("div", { className: "kb-section-head" },
          h("h2", { className: "kb-section-title" }, "我的项目（" + projects.length + "）"),
          h("button", { type: "button", className: "kb-link", onClick: function () { props.onOpenProjects(); } },
            "项目列表页 →")
        ),
        projects.length
          ? h("div", { className: "kb-list-col" }, projects.map(function (p) {
              return h(ProjectRow, { key: p.id, project: p, onOpenBoard: props.onOpenBoard });
            }))
          : h("div", { className: "kb-list-empty" }, "Kanboard 里还没有项目")
      ),

      h("div", { className: "kb-section" },
        h("div", { className: "kb-section-head" },
          h("h2", { className: "kb-section-title" },
            "我的任务" + (me ? "（" + me.name + "）" : "")),
          h("div", { className: "kb-segctl" },
            h("button", {
              type: "button",
              className: "kb-segctl-btn" + (scope === "mine" ? " kb-segctl-on" : ""),
              onClick: function () { setScope("mine"); }
            }, "指派给我 " + mineCount),
            h("button", {
              type: "button",
              className: "kb-segctl-btn" + (scope === "all" ? " kb-segctl-on" : ""),
              onClick: function () { setScope("all"); }
            }, "全部开放 " + tasks.length)
          )
        ),
        groups.length
          ? groups.map(function (g) {
              return h("div", { key: g.id, className: "kb-group" },
                h("div", { className: "kb-group-head" },
                  h("span", { className: "kb-group-name" }, g.name),
                  h("span", { className: "kb-group-count" }, g.rows.length + " 项"),
                  h("button", { type: "button", className: "kb-link", onClick: function () { props.onOpenBoard({ id: g.id, name: g.name }); } },
                    "看板 →")
                ),
                g.rows.map(function (row) {
                  return h(TaskRow, { key: row.id, task: row, projectName: g.name, onOpen: props.onOpenTask });
                })
              );
            })
          : h("div", { className: "kb-list-empty" },
              scope === "mine" ? "没有指派给你的开放任务，点「全部开放」看所有任务。" : "暂无开放任务")
      )
    );
  }

  // ── V3 — project list ───────────────────────────────────────────────────────

  function ProjectsView(props) {
    var projects = props.projects || [];
    return h("div", { className: "kb-section" },
      h("div", { className: "kb-section-head" },
        h("h2", { className: "kb-board-title" }, "项目列表（" + projects.length + "）")
      ),
      h("div", { className: "kb-table" },
        h("div", { className: "kb-table-head" },
          h("span", { className: "kb-th kb-th-id" }, "ID"),
          h("span", { className: "kb-th" }, "项目"),
          h("span", { className: "kb-th kb-th-num" }, "开放"),
          h("span", { className: "kb-th kb-th-num" }, "关闭"),
          h("span", { className: "kb-th kb-th-owner" }, "负责人"),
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
                h("span", { className: "kb-td kb-td-owner" }, p.owner_name || "未分配"),
                h("span", { className: "kb-td kb-td-go" }, "▸")
              );
            })
          : h("div", { className: "kb-list-empty" }, "Kanboard 里还没有项目")
      )
    );
  }

  // ── V2 — swimlane x column board ────────────────────────────────────────────

  function BoardCard(props) {
    var card = props.card;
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
        card.is_active === false ? h("span", { className: "kb-badge kb-badge-closed" }, "已关闭") : null,
        card.is_overdue ? h("span", { className: "kb-badge kb-badge-overdue" }, "逾期") : null
      ),
      h("div", { className: "kb-card-title" }, card.title),
      h("div", { className: "kb-card-tags" },
        card.category_name ? h("span", { className: "kb-tag" }, card.category_name) : null,
        card.owner_name && card.owner_name !== "未分配"
          ? h("span", { className: "kb-card-owner" }, card.owner_name) : null
      ),
      h("div", { className: "kb-card-meta" },
        card.age_days !== null && card.age_days !== undefined
          ? h("span", { title: "存在天数" }, daysLabel(card.age_days)) : null,
        card.column_age_days !== null && card.column_age_days !== undefined
          ? h("span", { title: "在此栏天数" }, "⇥ " + daysLabel(card.column_age_days)) : null,
        prog ? h("span", { title: "子任务进度" }, "☑ " + prog.done + "/" + prog.total) : null,
        hours ? h("span", { title: "已花/估计（小时）" }, "⏱ " + hours) : null,
        card.nb_comments ? h("span", { title: "评论数" }, "💬 " + card.nb_comments) : null
      )
    );
  }

  function BoardView(props) {
    var board = props.board;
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
    cells.push(h("div", { key: "corner", className: "kb-bg-corner" }, "泳道 / 列"));
    columnTitles.forEach(function (col) {
      var across = acrossMap[col.id];
      cells.push(h("div", { key: "head-" + col.id, className: "kb-bg-colhead" },
        h("span", { className: "kb-bg-colname" }, col.title),
        h("span", { className: "kb-bg-count", title: "跨泳道任务数" }, String(across === undefined ? 0 : across))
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
          h("span", { className: "kb-bg-lanecount" }, (lane.task_count || 0) + " 张")
        ));
        return;
      }
      cells.push(h("button", {
        key: "lane-" + lane.id, type: "button", className: "kb-bg-lane",
        onClick: function () { toggle(lane.id); }
      },
        h("span", { className: "kb-bg-lanename" }, "▾ " + lane.name),
        h("span", { className: "kb-bg-lanecount" }, (lane.task_count || 0) + " 张")
      ));
      columnTitles.forEach(function (colMeta) {
        var col = null;
        (lane.columns || []).forEach(function (c) { if (c.id === colMeta.id) col = c; });
        var list = (col && col.tasks) || [];
        cells.push(h("div", { key: "cell-" + lane.id + "-" + colMeta.id, className: "kb-bg-cell" },
          list.length
            ? list.map(function (card) {
                return h(BoardCard, { key: card.id, card: card, onOpen: props.onOpenTask });
              })
            : null
        ));
      });
    });

    return h("div", { className: "kb-section" },
      h("div", { className: "kb-section-head" },
        h("h2", { className: "kb-board-title" }, "#" + board.id + " " + board.name),
        h("span", { className: "kb-board-owner" }, "负责人 " + (board.owner_name || "未分配")),
        h("span", { className: "kb-board-total" },
          lanes.reduce(function (n, lane) { return n + (lane.task_count || 0); }, 0) + " 张卡片")
      ),
      board.description ? h("p", { className: "kb-board-desc" }, board.description) : null,
      lanes.length
        ? h("div", { className: "kb-bg", style: gridStyle }, cells)
        : h("div", { className: "kb-list-empty" }, "这个项目还没有泳道或任务")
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
    if (task.ok === false) {
      return h("div", { className: "kb-section" },
        h("div", { className: "kb-section-head" },
          h("h2", { className: "kb-board-title" }, "任务详情")
        ),
        h("div", { className: "kb-detail-error" }, task.error || "任务读取失败")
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
        task.is_active === false ? h("span", { className: "kb-badge kb-badge-closed" }, "已关闭") : null,
        task.is_overdue ? h("span", { className: "kb-badge kb-badge-overdue" }, "逾期") : null,
        task.owner_name ? h("span", { className: "kb-meta-owner" }, "负责人 " + task.owner_name) : null,
        h("a", {
          className: "kb-extlink",
          href: task.url,
          target: "_blank",
          rel: "noopener noreferrer"
        }, "在 Kanboard 中打开 ↗")
      ),

      h("div", { className: "kb-fields" },
        h(Field, { label: "创建", value: fmtDate(task.date_creation) ? fmtDate(task.date_creation) + "（" + daysLabel(task.age_days) + "前）" : "—" }),
        h(Field, { label: "移动", value: fmtDate(task.date_moved) ? fmtDate(task.date_moved) + "（" + daysLabel(task.column_age_days) + "前）" : "—" }),
        h(Field, { label: "开始", value: fmtDate(task.date_started) || "—" }),
        h(Field, { label: "截止", value: fmtDate(task.date_due) || "—" }),
        h(Field, { label: "估计耗时", value: task.time_estimated === null || task.time_estimated === undefined ? "—" : task.time_estimated + "h" }),
        h(Field, { label: "已花耗时", value: task.time_spent === null || task.time_spent === undefined ? "—" : task.time_spent + "h" }),
        h(Field, { label: "子任务", value: task.nb_subtasks ? task.nb_completed_subtasks + " / " + task.nb_subtasks + "（" + Math.round((task.nb_completed_subtasks / task.nb_subtasks) * 100) + "%）" : "无" }),
        h(Field, { label: "评论", value: String(comments.length) })
      ),

      prog
        ? h("div", { className: "kb-prog" },
            h("div", { className: "kb-prog-bar" },
              h("div", { className: "kb-prog-fill", style: { width: prog.pct + "%" } })),
            h("div", { className: "kb-prog-label" },
              "子任务进度 " + prog.pct + "%（" + prog.done + "/" + prog.total + "）· 明细需在 Kanboard 里查看")
          )
        : null,

      h("div", { className: "kb-block" },
        h("h3", { className: "kb-block-title" }, "描述"),
        task.description
          ? h("div", { className: "kb-desc" }, task.description)
          : h("div", { className: "kb-block-empty" }, "暂无描述")
      ),

      h("div", { className: "kb-block" },
        h("h3", { className: "kb-block-title" }, "评论（" + comments.length + "）"),
        comments.length
          ? comments.map(function (c) {
              return h("div", { key: c.id, className: "kb-comment" },
                h("div", { className: "kb-comment-head" },
                  h("span", { className: "kb-comment-author" }, c.user_name || "未分配"),
                  h("span", { className: "kb-comment-date" }, fmtDate(c.date_creation))
                ),
                h("div", { className: "kb-comment-text" }, c.text)
              );
            })
          : h("div", { className: "kb-block-empty" }, "暂无评论")
      )
    );
  }

  // ── error / empty ───────────────────────────────────────────────────────────

  function EmptyState(props) {
    var data = props.data || {};
    return h(C.Card, { className: "kb-empty" },
      h(C.CardContent, { className: "kb-empty-body" },
        h("h3", { className: "kb-empty-title" }, "Kanboard 未连接"),
        h("p", { className: "kb-empty-msg" },
          data.error || props.err || "无法读取 Kanboard 看板数据。"),
        h("p", { className: "kb-empty-hint" }, "请检查 Hermes 进程的环境变量："),
        h("pre", { className: "kb-code" },
          "KANBOARD_URL=http://your-kanboard:8080\nKANBOARD_API_TOKEN=your-api-token"),
        h("p", { className: "kb-empty-hint" },
          "配置后重启 Hermes，再点击右上角「刷新」。")
      )
    );
  }

  // ── shell ───────────────────────────────────────────────────────────────────

  function Page() {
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
      }, "概览"));
      parts.push(h("span", { key: "s1", className: "kb-crumb-sep" }, "›"));
      parts.push(h("button", {
        key: "pr", type: "button", className: "kb-crumb" + (route.view === "projects" ? " kb-crumb-cur" : ""),
        onClick: function () { if (route.view !== "projects") go({ view: "projects" }); }
      }, "项目列表"));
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
          ? h("button", { type: "button", className: "kb-back", onClick: back }, "← 返回")
          : null,
        parts
      );
    }

    if (loading && !data) {
      return h("div", { className: "kb-page" }, h("div", { className: "kb-loading" }, "正在读取 Kanboard…"));
    }

    var unreachable = !!err || (data && data.ok === false);
    var summary = (data && data.summary) || {};
    var projects = (data && data.projects) || [];

    var body;
    if (unreachable) {
      body = h(EmptyState, { data: data, err: err });
    } else if (route.view === "projects") {
      body = h(ProjectsView, { projects: projects, onOpenBoard: openBoard, onBack: back });
    } else if (route.view === "board") {
      if (boardErr) {
        body = h("div", { className: "kb-detail-error" }, boardErr);
      } else if (boardLoading || !board) {
        body = h("div", { className: "kb-loading" }, "正在读取项目看板…");
      } else if (board.ok === false) {
        body = h("div", { className: "kb-detail-error" }, board.error || "项目看板读取失败");
      } else {
        body = h(BoardView, { board: board, onOpenTask: openTask, onBack: back });
      }
    } else if (route.view === "task") {
      if (taskErr) {
        body = h("div", { className: "kb-detail-error" }, taskErr);
      } else if (taskLoading || !task) {
        body = h("div", { className: "kb-loading" }, "正在读取任务详情…");
      } else {
        body = h(TaskView, { task: task, onBack: back });
      }
    } else {
      body = h(OverviewView, {
        data: data,
        t: {},
        onOpenBoard: openBoard,
        onOpenTask: openTask,
        onOpenProjects: function () { go({ view: "projects" }); }
      });
    }

    var stamp = data && data.fetched_at
      ? "更新于 " + fmtTime(data.fetched_at) + (data.cached ? " · 缓存" : "")
      : "";

    return h("div", { className: "kb-page" },
      h("div", { className: "kb-head" },
        h("div", null,
          h("div", { className: "kb-kicker" }, "Kanboard · 只读"),
          h("h1", { className: "kb-title" }, "Kanboard"),
          h("p", { className: "kb-sub" },
            "直连 Kanboard JSON-RPC：概览 → 项目列表 → 泳道看板 → 任务详情，只读不改动任何数据。")
        ),
        h("div", { className: "kb-actions" },
          stamp ? h("span", { className: "kb-stamp" }, stamp) : null,
          h(C.Button, { onClick: function () { loadBoard(true); }, disabled: refreshing },
            refreshing ? "刷新中…" : "刷新")
        )
      ),
      unreachable ? null : breadcrumb(),
      body
    );
  }

  window.__HERMES_PLUGINS__.register("kanboard", Page);
})();
