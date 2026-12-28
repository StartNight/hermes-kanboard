/**
 * Hermes desktop plugin — Interactive Kanboard Panel.
 *
 * Independent full-workspace panel at `/kanboard` + sidebar nav row + ⌘K
 * command. Never jumps away to chat or mutates `window.location.hash`.
 *
 * Visual fidelity to original Kanboard 1.2.x + native Hermes Desktop surfaces:
 * - Opaque Hermes `Dialog` / `DialogContent` for task creation (never transparent)
 * - Real Hermes CSS tokens (`--ui-bg-elevated`, `--ui-chat-bubble-background`,
 *   `--ui-stroke-tertiary`, `--ui-stroke-secondary`)
 * - Full-fill Kanboard card colors (all 16 official Kanboard colors, adapted for
 *   both light and dark mode with crisp contrast)
 * - Full-width collapsible swimlane banners above equal-width columns (matching
 *   original Kanboard `/board/{id}`), sticky column headers, and Kanboard card
 *   footer anatomy (age/subtasks/comments on left, category + priority on right)
 * - 2-column Kanboard Task Detail (main content + right summary sidebar)
 *
 * Loaded uncompiled: only `@hermes/plugin-sdk`, `react`, `react/jsx-runtime`
 * resolve. No JSX syntax — jsx()/jsxs() calls only.
 */

import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  GlyphSpinner,
  Input,
  PALETTE_AREA,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  Textarea,
  cn,
  host,
  openExternalLink,
  usePluginI18n,
  useQuery,
  useQueryClient
} from '@hermes/plugin-sdk'
import { useEffect, useMemo, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'kanboard'
const LAST_PROJECT_KEY = 'lastProjectId'

let rest = null
let storage = null

// ── i18n ─────────────────────────────────────────────────────────────────────

const EN = {
  nav: 'Kanboard',
  openKanboard: 'Kanboard: Open board',
  title: 'Kanboard',
  subtitle: 'Interactive project board: drag & drop, create/edit tasks, subtasks & comments',
  refresh: 'Refresh',
  newTask: '+ New task',
  projects: 'Projects',
  openTasks: 'Open tasks',
  inProgress: 'In progress',
  overdue: 'Overdue',
  loading: 'Loading board…',
  noProjects: 'No projects found',
  notConfiguredTitle: 'Kanboard is not reachable',
  notConfiguredBody:
    'Configure KANBOARD_URL and KANBOARD_API_TOKEN in your active Hermes profile secrets (~/.hermes/.env), then refresh.',
  retry: 'Try again',
  overview: 'Overview',
  projectList: 'Project management',
  back: 'Back',
  switchView: 'Jump to…',
  myProjects: 'My projects',
  myTasks: 'My tasks',
  assignedToMe: 'Assigned to me',
  allOpen: 'Open tasks',
  openProjectList: 'Project management →',
  openBoard: 'Board →',
  owner: 'Owner',
  unassigned: 'Not assigned',
  assignee: 'Assignee',
  closed: 'Closed',
  open: 'Open',
  closedTag: 'Closed',
  overdueTag: 'Overdue',
  cards: 'cards',
  items: 'items',
  days: 'd',
  ageDays: 'Age',
  columnDays: 'In column',
  noTasksAssigned: 'There is nothing assigned to you.',
  noOpenTasks: 'No open tasks',
  noSwimlanes: 'This project has no swimlanes or tasks yet',
  acrossSwimlanes: 'Open tasks in this column across all swimlanes',
  projectListTitle: 'Project management',
  idCol: 'ID',
  openCol: 'Open',
  closedCol: 'Closed',
  ownerCol: 'Owner',
  noDescription: 'No description',
  description: 'Description',
  comments: 'Comments',
  noComments: 'No comments',
  subtasks: 'Sub-Tasks',
  none: 'None',
  summary: 'Summary',
  created: 'Created',
  moved: 'Moved',
  started: 'Started',
  due: 'Due date',
  estimated: 'Estimated (h)',
  spent: 'Spent (h)',
  subtaskProgress: 'Sub-task progress',
  openInKanboard: 'Open in Browser ↗',
  taskDetail: 'Task detail',
  taskMissing: 'Task not found',
  loadingBoard: 'Loading project board…',
  loadingTask: 'Loading task…',
  projectMissing: 'Project not found',
  searchPlaceholder: 'Filter tasks by title, #id, category…',
  allCategories: 'All categories',
  allPriorities: 'All priorities',
  allAssignees: 'All assignees',
  clearFilter: 'Reset filters',
  addInColumn: 'Add a new task in this column',
  dragHint: 'Drag cards across columns or swimlanes',
  moveLeft: 'Move to previous column',
  moveRight: 'Move to next column',
  column: 'Column',
  swimlane: 'Swimlane',
  category: 'Category',
  noCategory: 'No category',
  priority: 'Priority',
  color: 'Color',
  project: 'Project',
  taskTitle: 'Title',
  taskTitlePlaceholder: 'What needs to be done?',
  descPlaceholder: 'Optional Markdown description…',
  create: 'Save',
  creating: 'Saving…',
  cancel: 'Cancel',
  edit: 'Edit the task',
  save: 'Save',
  saving: 'Saving…',
  closeTask: 'Close this task',
  reopenTask: 'Open this task',
  deleteTask: 'Remove',
  confirmDelete: 'Confirm removal?',
  addSubtaskPlaceholder: 'Add a sub-task and press Enter…',
  addSubtask: 'Add a sub-task',
  subtaskTodo: 'Todo',
  subtaskDoing: 'In progress',
  subtaskDone: 'Done',
  addCommentPlaceholder: 'Write a comment… (⌘/Ctrl + Enter to post)',
  postComment: 'Add a comment',
  posting: 'Saving…',
  savedToast: 'Saved',
  createdToast: 'Task created',
  movedToast: 'Task moved',
  closedToast: 'Task closed',
  reopenedToast: 'Task reopened',
  deletedToast: 'Task removed',
  actionFailed: 'Action failed',
  boardTab: 'Board',
  listTab: 'List',
  settingsTab: 'Configure this project',
  newProject: '+ New project',
  projectName: 'Project name',
  projectNamePlaceholder: 'Enter project name…',
  projectCreatedToast: 'Project created',
  projectDeletedToast: 'Project removed',
  searchQueryPlaceholder: 'Search',
  searchBtn: 'Search',
  defaultFilters: 'Default filters',
  resetFilters: 'Reset filters',
  filterMyTasks: 'My tasks',
  filterMyTasksDueTomorrow: 'My tasks due tomorrow',
  filterDueToday: 'Tasks due today',
  filterDueTomorrow: 'Tasks due tomorrow',
  filterDueYesterday: 'Tasks due yesterday',
  filterClosed: 'Closed tasks',
  filterOpen: 'Open tasks',
  filterNotAssigned: 'Not assigned',
  filterAssigned: 'Assigned',
  filterNoCategory: 'No category',
  viewSearchSyntax: 'View advanced search syntax',
  advancedSearch: 'Advanced search',
  searchExamplePrefix: 'Example of query: ',
  searchByProject: 'Search by project: ',
  searchByColumn: 'Search by column: ',
  searchByAssignee: 'Search by assignee: ',
  searchByColor: 'Search by color: ',
  searchByCategory: 'Search by category: ',
  searchByDescription: 'Search by description: ',
  searchByDueDate: 'Search by due date: ',
  noSearchResults: 'Nothing found.',
  statusCol: 'Status',
  tags: 'Tags',
  addTagPlaceholder: 'Add tag and press Enter…',
  addShort: 'Add',
  attachments: 'Attachments',
  uploadFile: '+ Attach a document',
  uploading: 'Uploading…',
  noAttachments: 'No attachments',
  download: 'Download',
  fileTooLarge: 'File exceeds 8 MB limit',
  uploadedToast: 'Document attached',
  internalLinks: 'Internal links',
  externalLinks: 'External links',
  addLink: 'Add a link',
  addExtLink: 'Add external link',
  targetTaskIdPlaceholder: 'Task #ID',
  urlPlaceholder: 'https://…',
  linkTitlePlaceholder: 'Title',
  noLinks: 'No links',
  duplicateTask: 'Duplicate',
  duplicateToProject: 'Duplicate to project',
  moveToProject: 'Move to project',
  targetProject: 'Duplicate / Move to project',
  duplicatedToast: 'Task duplicated',
  projectSettings: 'Configure this project',
  columnsManage: 'Columns',
  swimlanesManage: 'Swimlanes',
  categoriesManage: 'Categories',
  addColumnPlaceholder: 'Column title…',
  wipLimit: 'Task limit',
  addSwimlanePlaceholder: 'Swimlane name…',
  addCategoryPlaceholder: 'Category name…',
  enable: 'Enable',
  disable: 'Disable',
  disabled: 'Inactive',
  moveUp: 'Move up',
  moveDown: 'Move down',
  deleteProject: 'Remove',
  loadingList: 'Searching…',
  loadingSettings: 'Loading project settings…',
  globalSearchPlaceholder: 'Search',
  allProjectsScope: 'All projects',
  syntaxHelp: 'Syntax',
  syntaxHelpHint: 'Click any query token or example to insert into Search:',
  searchResultsTitle: 'Search',
  searchedProjects: 'projects',
  backToOverview: 'Back to dashboard',
  sortByProject: 'Project ↑',
  searchByColumnQuery: 'column:"Work in progress"',
  agoSuffix: ' ago'
}

const ZH = {
  nav: 'Kanboard',
  openKanboard: 'Kanboard：打开看板',
  title: 'Kanboard',
  subtitle: '独立交互看板：拖拽换列/泳道、新建与编辑任务、子任务清单与评论',
  refresh: '刷新',
  newTask: '+ 新建任务',
  projects: '项目',
  openTasks: '开放任务',
  inProgress: '进行中',
  overdue: '逾期',
  loading: '正在加载看板…',
  noProjects: '暂无项目',
  notConfiguredTitle: 'Kanboard 未连接',
  notConfiguredBody:
    '在 ~/.hermes/.env 中设置 KANBOARD_URL 与 KANBOARD_API_TOKEN，然后刷新。插件会从环境变量读取。',
  retry: '重试',
  overview: '概览',
  projectList: '项目管理',
  back: '返回',
  switchView: '快速切换…',
  myProjects: '我的项目',
  myTasks: '我的任务',
  assignedToMe: '指派给我',
  allOpen: '打开的任务',
  openProjectList: '项目管理 →',
  openBoard: '看板 →',
  owner: '负责人',
  unassigned: '未指派',
  assignee: '指派给',
  closed: '关闭',
  open: '开放',
  closedTag: '已关闭',
  overdueTag: '逾期',
  cards: '张',
  items: '项',
  days: '天',
  ageDays: '存在',
  columnDays: '此栏',
  noTasksAssigned: '没有指派给你的任务。',
  noOpenTasks: '暂无打开的任务',
  noSwimlanes: '这个项目还没有泳道或任务',
  acrossSwimlanes: '该栏跨泳道打开的任务数',
  projectListTitle: '项目管理',
  idCol: 'ID',
  openCol: '开放',
  closedCol: '关闭',
  ownerCol: '负责人',
  noDescription: '暂无描述',
  description: '描述',
  comments: '评论',
  noComments: '暂无评论',
  subtasks: '子任务',
  none: '无',
  summary: '概要',
  created: '创建',
  moved: '移动',
  started: '开始',
  due: '到期时间',
  estimated: '估计耗时(h)',
  spent: '已花耗时(h)',
  subtaskProgress: '子任务进度',
  openInKanboard: '在浏览器打开 ↗',
  taskDetail: '任务详情',
  taskMissing: '任务不存在',
  loadingBoard: '正在读取项目看板…',
  loadingTask: '正在读取任务详情…',
  projectMissing: '项目不存在',
  searchPlaceholder: '快速过滤标题、#ID、分类…',
  allCategories: '全部分类',
  allPriorities: '全部优先级',
  allAssignees: '全部受理人',
  clearFilter: '重置过滤器',
  addInColumn: '在此栏目新建任务',
  dragHint: '支持拖拽卡片跨栏/跨泳道移动，或用卡片 ←/→ 按钮快速换栏',
  moveLeft: '移至上一栏',
  moveRight: '移至下一栏',
  column: '栏目',
  swimlane: '泳道',
  category: '分类',
  noCategory: '无分类',
  priority: '优先级',
  color: '颜色',
  project: '项目',
  taskTitle: '标题',
  taskTitlePlaceholder: '输入任务标题…',
  descPlaceholder: '可选描述（支持原样文本 / Markdown）…',
  create: '保存',
  creating: '保存中…',
  cancel: '取消',
  edit: '修改任务',
  save: '保存',
  saving: '保存中…',
  closeTask: '关闭该任务',
  reopenTask: '开启该任务',
  deleteTask: '移除',
  confirmDelete: '确认移除？',
  addSubtaskPlaceholder: '输入子任务标题，回车添加…',
  addSubtask: '添加子任务',
  subtaskTodo: '待办',
  subtaskDoing: '进行中',
  subtaskDone: '已完成',
  addCommentPlaceholder: '写一条评论…（⌘/Ctrl + Enter 提交）',
  postComment: '添加评论',
  posting: '提交中…',
  savedToast: '已保存',
  createdToast: '任务已创建',
  movedToast: '任务已移动',
  closedToast: '任务已关闭',
  reopenedToast: '任务已重新开启',
  deletedToast: '任务已移除',
  actionFailed: '操作失败',
  boardTab: '看板',
  listTab: '列表',
  settingsTab: '项目配置',
  newProject: '+ 新建团队项目',
  projectName: '项目名称',
  projectNamePlaceholder: '输入项目名称…',
  projectCreatedToast: '项目已创建',
  projectDeletedToast: '项目已移除',
  searchQueryPlaceholder: '查找',
  searchBtn: '查找',
  defaultFilters: '默认过滤器',
  resetFilters: '重置过滤器',
  filterMyTasks: '我的任务',
  filterMyTasksDueTomorrow: '我的明天到期的任务',
  filterDueToday: '今天到期的任务',
  filterDueTomorrow: '明天到期的任务',
  filterDueYesterday: '昨天到期的任务',
  filterClosed: '已关闭任务',
  filterOpen: '打开的任务',
  filterNotAssigned: '未指派',
  filterAssigned: '已分配',
  filterNoCategory: '无分类',
  viewSearchSyntax: '查看高级搜索语法',
  advancedSearch: '高级搜索',
  searchExamplePrefix: '查询示例：',
  searchByProject: '按项目：',
  searchByColumn: '按任务栏：',
  searchByAssignee: '按受理人：',
  searchByColor: '按颜色：',
  searchByCategory: '按分类：',
  searchByDescription: '按描述：',
  searchByDueDate: '按超期时间：',
  noSearchResults: '没找到。',
  statusCol: '状态',
  tags: '标签',
  addTagPlaceholder: '输入标签按回车添加…',
  addShort: '添加',
  attachments: '附件',
  uploadFile: '+ 附加文档',
  uploading: '上传中…',
  noAttachments: '暂无附件',
  download: '下载',
  fileTooLarge: '文件超过 8 MB 限制',
  uploadedToast: '文档已附加',
  internalLinks: '内部关联',
  externalLinks: '外部关联',
  addLink: '添加关联',
  addExtLink: '添加外部关联',
  targetTaskIdPlaceholder: '目标任务 #ID',
  urlPlaceholder: 'https://…',
  linkTitlePlaceholder: '标题',
  noLinks: '暂无关联',
  duplicateTask: '复制',
  duplicateToProject: '复制到另一项目',
  moveToProject: '移动到其它项目',
  targetProject: '复制 / 移动到其它项目',
  duplicatedToast: '任务已复制',
  projectSettings: '项目配置',
  columnsManage: '栏目',
  swimlanesManage: '泳道',
  categoriesManage: '分类',
  addColumnPlaceholder: '输入新栏目名称…',
  wipLimit: '任务上限',
  addSwimlanePlaceholder: '输入新泳道名称…',
  addCategoryPlaceholder: '输入新分类名称…',
  enable: '启用',
  disable: '停用',
  disabled: '已停用',
  moveUp: '上移',
  moveDown: '下移',
  deleteProject: '移除项目',
  loadingList: '正在查找…',
  loadingSettings: '正在读取项目配置…',
  globalSearchPlaceholder: '查找',
  allProjectsScope: '全部项目',
  syntaxHelp: '高级搜索语法',
  syntaxHelpHint: '点击任意示例或语法标签可直接填入查找框（支持空格组合）：',
  searchResultsTitle: '查找',
  searchedProjects: '个项目',
  backToOverview: '返回概览',
  sortByProject: '按项目 ↑',
  searchByColumnQuery: 'column:"进行中"',
  agoSuffix: '前'
}

// ── Official Kanboard 1.2.x task color palette (1:1 from getDefaultTaskColors) ─

const PRIORITY = { 0: 'P0', 1: 'P1', 2: 'P2', 3: 'P3' }

const KANBOARD_COLORS = {
  yellow: { label: 'Yellow', bg: 'rgb(245, 247, 196)', border: 'rgb(223, 227, 45)' },
  blue: { label: 'Blue', bg: 'rgb(219, 235, 255)', border: 'rgb(168, 207, 255)' },
  green: { label: 'Green', bg: 'rgb(189, 244, 203)', border: 'rgb(74, 227, 113)' },
  purple: { label: 'Purple', bg: 'rgb(223, 176, 255)', border: 'rgb(205, 133, 254)' },
  red: { label: 'Red', bg: 'rgb(255, 187, 187)', border: 'rgb(255, 151, 151)' },
  orange: { label: 'Orange', bg: 'rgb(255, 215, 179)', border: 'rgb(255, 172, 98)' },
  grey: { label: 'Grey', bg: 'rgb(238, 238, 238)', border: 'rgb(204, 204, 204)' },
  brown: { label: 'Brown', bg: 'rgb(215, 204, 200)', border: 'rgb(141, 110, 99)' },
  deep_orange: { label: 'Deep Orange', bg: 'rgb(255, 171, 145)', border: 'rgb(230, 74, 25)' },
  dark_grey: { label: 'Dark Grey', bg: 'rgb(207, 216, 220)', border: 'rgb(120, 144, 156)' },
  pink: { label: 'Pink', bg: 'rgb(244, 143, 177)', border: 'rgb(216, 27, 96)' },
  teal: { label: 'Teal', bg: 'rgb(128, 203, 196)', border: 'rgb(0, 137, 123)' },
  cyan: { label: 'Cyan', bg: 'rgb(178, 235, 242)', border: 'rgb(0, 188, 212)' },
  lime: { label: 'Lime', bg: 'rgb(230, 238, 156)', border: 'rgb(175, 180, 43)' },
  light_green: { label: 'Light Green', bg: 'rgb(220, 237, 200)', border: 'rgb(104, 159, 56)' },
  amber: { label: 'Amber', bg: 'rgb(255, 224, 130)', border: 'rgb(255, 160, 0)' }
}

const COLOR_OPTIONS = Object.keys(KANBOARD_COLORS)

// Real opaque Hermes Desktop surface & stroke tokens
const SURFACE_PANEL = 'var(--ui-bg-elevated, var(--ui-chat-bubble-background))'
const SURFACE_MODAL = 'var(--ui-chat-bubble-background, var(--ui-bg-elevated))'
const SURFACE_WELL = 'var(--ui-surface-background, var(--ui-bg-chrome))'
const BORDER_SUBTLE = 'var(--ui-stroke-tertiary)'
const BORDER_STRONG = 'var(--ui-stroke-secondary)'

function detectDarkMode() {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      if (document.documentElement.classList.contains('dark')) return true
      const scheme = document.documentElement.style && document.documentElement.style.colorScheme
      if (scheme === 'dark') return true
      if (scheme === 'light') return false
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches
    }
  } catch {
    /* ignore */
  }
  return true
}

function useIsDarkMode() {
  const [dark, setDark] = useState(detectDarkMode)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
    const root = document.documentElement
    const sync = () => setDark(detectDarkMode())
    const obs = new MutationObserver(sync)
    obs.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    return () => obs.disconnect()
  }, [])
  return dark
}

function kbColorEntry(colorId) {
  return KANBOARD_COLORS[colorId] || KANBOARD_COLORS.yellow
}

/**
 * Full-fill card surface matching original Kanboard:
 * - Light mode: exact Kanboard pastel background + matching colored border + dark ink
 * - Dark mode: rich full-card tinted fill (mixed onto Hermes's opaque elevated surface)
 *   with crisp colored border so every card is unmistakably filled edge-to-edge while
 *   keeping high-contrast readable text in Hermes dark theme.
 */
function cardColorStyles(colorId, isDark) {
  const c = kbColorEntry(colorId)
  if (!isDark) {
    return {
      background: c.bg,
      borderColor: c.border,
      accent: c.border,
      textPrimary: 'rgb(28, 30, 33)',
      textSecondary: 'rgb(66, 72, 82)',
      textMuted: 'rgb(96, 103, 112)',
      chipBg: 'rgba(255, 255, 255, 0.72)',
      chipBorder: c.border
    }
  }
  return {
    background: `color-mix(in srgb, ${c.border} 26%, ${SURFACE_PANEL})`,
    borderColor: `color-mix(in srgb, ${c.border} 62%, ${BORDER_STRONG})`,
    accent: c.border,
    textPrimary: 'var(--ui-text-primary)',
    textSecondary: 'var(--ui-text-secondary)',
    textMuted: 'var(--ui-text-tertiary)',
    chipBg: `color-mix(in srgb, ${SURFACE_WELL} 55%, transparent)`,
    chipBorder: `color-mix(in srgb, ${c.border} 52%, ${BORDER_STRONG})`
  }
}

function swatchColor(colorId) {
  return kbColorEntry(colorId).border
}

function prioLabel(task) {
  if (task && task.priority_label) return task.priority_label
  const p = task && typeof task.priority === 'number' ? task.priority : 0
  return PRIORITY[p] || 'P' + p
}

function pad(n) {
  return n < 10 ? '0' + n : String(n)
}

function fmtDate(epochSec) {
  if (!epochSec) return ''
  const d = new Date(epochSec * 1000)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function fmtTime(epochSec) {
  if (!epochSec) return ''
  const d = new Date(epochSec * 1000)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function daysText(days, t) {
  if (days === null || days === undefined) return ''
  return `${days}${t('days')}`
}

function hoursText(estimated, spent) {
  if (!(estimated > 0) && !(spent > 0)) return ''
  const est = estimated === null || estimated === undefined ? '?' : estimated
  const used = spent === null || spent === undefined ? 0 : spent
  return `⏱ ${used}/${est}h`
}

function subtaskProgress(task) {
  const total = task.nb_subtasks || 0
  const done = task.nb_completed_subtasks || 0
  if (!total) return null
  return { done, total, pct: Math.round((done / total) * 100) }
}

function openExternalUrl(url) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
  if (typeof openExternalLink === 'function') openExternalLink(url)
  else if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener,noreferrer')
}

function notifySuccess(message) {
  try {
    if (host && typeof host.notify === 'function') host.notify({ kind: 'success', message })
  } catch {
    /* ignore */
  }
}

function notifyErr(err, fallback) {
  const msg = (err && (err.message || err.error)) || String(err || fallback)
  try {
    if (host && typeof host.notifyError === 'function') host.notifyError(msg, fallback)
    else if (host && typeof host.notify === 'function') host.notify({ kind: 'error', message: msg })
  } catch {
    /* ignore */
  }
}

async function mutate(path, opts, qc, successMsg, t) {
  const res = await rest(path, opts)
  if (!res || res.ok === false) {
    const err = (res && res.error) || t('actionFailed')
    notifyErr(err, t('actionFailed'))
    throw new Error(err)
  }
  await qc.invalidateQueries({ queryKey: ['kanboard'] })
  if (successMsg) notifySuccess(successMsg)
  return res
}

function saveLastProject(pid) {
  try {
    if (storage && pid) storage.set(LAST_PROJECT_KEY, pid)
  } catch {
    /* ignore */
  }
}

const SELECT_CLASS = 'h-7 rounded-md border px-2 text-[0.75rem] outline-none transition-colors'

function selectStyle() {
  return {
    borderColor: BORDER_STRONG,
    background: SURFACE_PANEL,
    color: 'var(--ui-text-primary)'
  }
}

// ── small building blocks ────────────────────────────────────────────────────

function StatCard({ label, value, danger }) {
  return jsxs('div', {
    className: 'flex min-w-[96px] flex-1 flex-col gap-0.5 rounded-lg border px-3 py-2',
    style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
    children: [
      jsx('div', {
        className: 'text-[0.6875rem] uppercase tracking-wide',
        style: { color: 'var(--ui-text-tertiary)' },
        children: label
      }),
      jsx('div', {
        className: 'text-xl font-semibold tabular-nums',
        style: { color: danger ? 'var(--ui-danger)' : 'var(--ui-text-primary)' },
        children: value
      })
    ]
  })
}

const SEG_COLORS = [
  'rgb(168, 207, 255)',
  'rgb(205, 133, 254)',
  'rgb(74, 227, 113)',
  'rgb(223, 227, 45)',
  'rgb(255, 172, 98)',
  'rgb(255, 151, 151)'
]

function ColumnBar({ columns, total }) {
  const sum = total || 0
  if (!columns || !columns.length) return null
  return jsx('div', {
    className: 'flex h-1.5 w-full overflow-hidden rounded-full',
    style: { background: 'var(--ui-bg-quaternary)' },
    children: columns.map((c, i) =>
      jsx(
        'span',
        {
          title: `${c.title}: ${c.count}`,
          style: {
            width: `${sum > 0 ? (c.count / sum) * 100 : 0}%`,
            background: SEG_COLORS[i % SEG_COLORS.length]
          }
        },
        `seg-${c.id || 'x'}-${i}`
      )
    )
  })
}

function ColumnCounters({ columns }) {
  if (!columns || !columns.length) return null
  return jsx('div', {
    className: 'mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.6875rem] tabular-nums',
    children: columns.map((c, i) =>
      jsxs(
        'span',
        {
          className: 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap',
          style: { color: c.count ? 'var(--ui-text-secondary)' : 'var(--ui-text-tertiary)' },
          children: [
            jsx('span', {
              className: 'inline-block h-1.5 w-1.5 rounded-full',
              style: { background: SEG_COLORS[i % SEG_COLORS.length], opacity: 0.9 }
            }),
            `${c.title} ${c.count}`
          ]
        },
        `counter-${c.id || 'x'}-${i}`
      )
    )
  })
}

function Tag({ children, style }) {
  return jsx('span', {
    className: 'inline-block shrink-0 whitespace-nowrap rounded border px-1.5 py-px text-[0.625rem] font-medium',
    style: Object.assign(
      { borderColor: BORDER_STRONG, color: 'var(--ui-text-secondary)', background: SURFACE_WELL },
      style || {}
    ),
    children
  })
}

function Prio({ task, style }) {
  return jsx('span', {
    className: 'shrink-0 rounded px-1 py-px text-[0.625rem] font-bold tabular-nums',
    style: Object.assign(
      { background: 'var(--ui-bg-quaternary)', color: 'var(--ui-text-primary)' },
      style || {}
    ),
    children: prioLabel(task)
  })
}

function OverdueChip({ t }) {
  return jsx(Badge, { children: t('overdueTag') })
}

function ColorPicker({ value, onChange, colors }) {
  const list = colors && colors.length ? colors : COLOR_OPTIONS
  return jsx('div', {
    className: 'flex flex-wrap items-center gap-2',
    children: list.map(cid => {
      const c = kbColorEntry(cid)
      const selected = value === cid
      return jsx(
        'button',
        {
          type: 'button',
          title: c.label,
          'aria-label': c.label,
          className: 'h-6 w-6 rounded-md transition-transform',
          style: {
            background: c.bg,
            border: `2px solid ${c.border}`,
            outline: selected ? '2px solid var(--ui-text-primary)' : 'none',
            outlineOffset: '2px',
            transform: selected ? 'scale(1.1)' : 'scale(1)'
          },
          onClick: () => onChange(cid)
        },
        cid
      )
    })
  })
}

function TaskMetaLine({ task, t }) {
  const prog = subtaskProgress(task)
  const hours = hoursText(task.time_estimated, task.time_spent)
  const bits = []
  if (task.category_name) bits.push(jsx(Tag, { children: task.category_name }, 'cat'))
  bits.push(jsx('span', { children: task.owner_name || t('unassigned') }, 'owner'))
  bits.push(jsx(Prio, { task }, 'prio'))
  if (hours) bits.push(jsx('span', { children: hours, title: t('estimated') }, 'hours'))
  if (prog) {
    bits.push(
      jsx(
        'span',
        { title: t('subtasks'), children: `☑ ${prog.done}/${prog.total} (${prog.pct}%)` },
        'subtasks'
      )
    )
  }
  if (task.age_days !== null && task.age_days !== undefined) {
    bits.push(jsx('span', { children: `${t('ageDays')} ${daysText(task.age_days, t)}` }, 'age'))
  }
  if (task.column_age_days !== null && task.column_age_days !== undefined) {
    bits.push(jsx('span', { children: `${t('columnDays')} ${daysText(task.column_age_days, t)}` }, 'colage'))
  }
  if (task.nb_comments) bits.push(jsx('span', { children: `💬 ${task.nb_comments}` }, 'comments'))
  return jsx('div', {
    className: 'mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.625rem] tabular-nums',
    style: { color: 'var(--ui-text-tertiary)' },
    children: bits
  })
}

// ── Create Task Dialog (native opaque Hermes Dialog) ─────────────────────────

function CreateTaskModal({
  open,
  onClose,
  projects,
  initialProjectId,
  initialColumnId,
  initialSwimlaneId,
  boardMeta,
  users,
  me,
  qc,
  t,
  onCreated
}) {
  const [projectId, setProjectId] = useState(
    initialProjectId || (projects[0] && projects[0].id) || 0
  )
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [columnId, setColumnId] = useState(initialColumnId || 0)
  const [swimlaneId, setSwimlaneId] = useState(initialSwimlaneId || 0)
  const [categoryId, setCategoryId] = useState(0)
  const [ownerId, setOwnerId] = useState((me && me.id) || 0)
  const [priority, setPriority] = useState(1)
  const [colorId, setColorId] = useState('yellow')
  const [dateDue, setDateDue] = useState('')
  const [timeEstimated, setTimeEstimated] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const metaQuery = useQuery({
    queryKey: ['kanboard', 'board', projectId],
    queryFn: () => rest(`/board/${projectId}`),
    enabled: Boolean(open && projectId && (!boardMeta || boardMeta.id !== projectId)),
    staleTime: 30_000
  })

  const activeBoard = boardMeta && boardMeta.id === projectId ? boardMeta : metaQuery.data
  const lanes = (activeBoard && activeBoard.swimlanes) || []
  const cols = (lanes[0] && lanes[0].columns) || []
  const cats = (activeBoard && activeBoard.categories) || []
  const userList = (activeBoard && activeBoard.users) || users || []

  useEffect(() => {
    if (!open) return
    setProjectId(initialProjectId || (projects[0] && projects[0].id) || 0)
    setColumnId(initialColumnId || 0)
    setSwimlaneId(initialSwimlaneId || 0)
    setTitle('')
    setDescription('')
    setCategoryId(0)
    setOwnerId((me && me.id) || 0)
    setPriority(1)
    setColorId('yellow')
    setDateDue('')
    setTimeEstimated('')
    setError('')
  }, [open, initialProjectId, initialColumnId, initialSwimlaneId])

  useEffect(() => {
    if (!open || !lanes.length) return
    if (!swimlaneId || !lanes.some(l => l.id === swimlaneId)) {
      setSwimlaneId(lanes[0].id)
    }
    if (cols.length && (!columnId || !cols.some(c => c.id === columnId))) {
      setColumnId(cols[0].id)
    }
  }, [open, activeBoard && activeBoard.id, lanes.length, cols.length])

  const submit = async e => {
    if (e && e.preventDefault) e.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setError(t('taskTitlePlaceholder'))
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const payload = {
        project_id: Number(projectId),
        title: cleanTitle,
        description,
        color_id: colorId,
        priority: Number(priority),
        owner_id: Number(ownerId) || 0,
        category_id: Number(categoryId) || 0
      }
      if (columnId) payload.column_id = Number(columnId)
      if (swimlaneId) payload.swimlane_id = Number(swimlaneId)
      if (dateDue) payload.date_due = dateDue
      if (timeEstimated !== '') payload.time_estimated = Number(timeEstimated)

      const res = await mutate('/tasks', { method: 'POST', body: payload }, qc, t('createdToast'), t)
      onClose()
      if (onCreated && res && res.id) onCreated(res.id, Number(projectId))
    } catch (err) {
      setError(err.message || t('actionFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const formBody = jsxs('form', {
    onSubmit: submit,
    className: 'flex flex-col gap-3',
    children: [
      jsxs('div', {
        className: 'flex flex-col gap-1',
        children: [
          jsx('label', {
            className: 'text-[0.6875rem] font-medium',
            style: { color: 'var(--ui-text-secondary)' },
            children: t('project')
          }),
          jsx('select', {
            className: SELECT_CLASS,
            style: selectStyle(),
            value: projectId,
            onChange: e => {
              setProjectId(Number(e.target.value))
              setColumnId(0)
              setSwimlaneId(0)
              setCategoryId(0)
            },
            children: projects.map(p =>
              jsx('option', { value: p.id, children: `#${p.id} ${p.name}` }, p.id)
            )
          })
        ]
      }),
      jsxs('div', {
        className: 'flex flex-col gap-1',
        children: [
          jsx('label', {
            className: 'text-[0.6875rem] font-medium',
            style: { color: 'var(--ui-text-secondary)' },
            children: t('taskTitle')
          }),
          jsx(Input, {
            autoFocus: true,
            value: title,
            placeholder: t('taskTitlePlaceholder'),
            onChange: e => setTitle(e.target.value)
          })
        ]
      }),
      jsxs('div', {
        className: 'grid grid-cols-2 gap-2.5',
        children: [
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem] font-medium',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('swimlane')
              }),
              jsx('select', {
                className: SELECT_CLASS,
                style: selectStyle(),
                value: swimlaneId,
                onChange: e => setSwimlaneId(Number(e.target.value)),
                children: lanes.map(l => jsx('option', { value: l.id, children: l.name }, l.id))
              })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem] font-medium',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('column')
              }),
              jsx('select', {
                className: SELECT_CLASS,
                style: selectStyle(),
                value: columnId,
                onChange: e => setColumnId(Number(e.target.value)),
                children: cols.map(c => jsx('option', { value: c.id, children: c.title }, c.id))
              })
            ]
          })
        ]
      }),
      jsxs('div', {
        className: 'grid grid-cols-3 gap-2.5',
        children: [
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem] font-medium',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('priority')
              }),
              jsx('select', {
                className: SELECT_CLASS,
                style: selectStyle(),
                value: priority,
                onChange: e => setPriority(Number(e.target.value)),
                children: [0, 1, 2, 3].map(p => jsx('option', { value: p, children: PRIORITY[p] }, p))
              })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem] font-medium',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('category')
              }),
              jsx('select', {
                className: SELECT_CLASS,
                style: selectStyle(),
                value: categoryId,
                onChange: e => setCategoryId(Number(e.target.value)),
                children: [jsx('option', { value: 0, children: t('noCategory') }, 'none')].concat(
                  cats.map(c => jsx('option', { value: c.id, children: c.name }, c.id))
                )
              })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem] font-medium',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('assignee')
              }),
              jsx('select', {
                className: SELECT_CLASS,
                style: selectStyle(),
                value: ownerId,
                onChange: e => setOwnerId(Number(e.target.value)),
                children: [jsx('option', { value: 0, children: t('unassigned') }, 'none')].concat(
                  userList.map(u => jsx('option', { value: u.id, children: u.name }, u.id))
                )
              })
            ]
          })
        ]
      }),
      jsxs('div', {
        className: 'grid grid-cols-2 gap-2.5',
        children: [
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem] font-medium',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('due')
              }),
              jsx(Input, { type: 'date', value: dateDue, onChange: e => setDateDue(e.target.value) })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem] font-medium',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('estimated')
              }),
              jsx(Input, {
                type: 'number',
                step: '0.5',
                min: '0',
                placeholder: '0',
                value: timeEstimated,
                onChange: e => setTimeEstimated(e.target.value)
              })
            ]
          })
        ]
      }),
      jsxs('div', {
        className: 'flex flex-col gap-1.5',
        children: [
          jsx('label', {
            className: 'text-[0.6875rem] font-medium',
            style: { color: 'var(--ui-text-secondary)' },
            children: t('color')
          }),
          jsx(ColorPicker, { value: colorId, onChange: setColorId })
        ]
      }),
      jsxs('div', {
        className: 'flex flex-col gap-1',
        children: [
          jsx('label', {
            className: 'text-[0.6875rem] font-medium',
            style: { color: 'var(--ui-text-secondary)' },
            children: t('description')
          }),
          jsx(Textarea, {
            rows: 4,
            value: description,
            placeholder: t('descPlaceholder'),
            onChange: e => setDescription(e.target.value)
          })
        ]
      }),
      error
        ? jsx('div', {
            className: 'text-[0.75rem]',
            style: { color: 'var(--ui-danger)' },
            children: error
          })
        : null,
      jsxs(DialogFooter, {
        className: 'pt-1',
        children: [
          jsx(Button, {
            type: 'button',
            variant: 'secondary',
            size: 'sm',
            disabled: submitting,
            onClick: onClose,
            children: t('cancel')
          }),
          jsx(Button, {
            type: 'submit',
            variant: 'default',
            size: 'sm',
            disabled: submitting,
            children: submitting ? t('creating') : t('create')
          })
        ]
      })
    ]
  })

  if (typeof Dialog === 'function' && typeof DialogContent === 'function') {
    return jsx(Dialog, {
      open: Boolean(open),
      onOpenChange: next => {
        if (!next && !submitting) onClose()
      },
      children: jsxs(DialogContent, {
        className: 'w-[min(34rem,calc(100vw-2rem))]',
        style: { background: SURFACE_MODAL, borderColor: BORDER_STRONG },
        children: [
          jsx(DialogHeader, {
            children: jsx(DialogTitle, { children: t('newTask') })
          }),
          formBody
        ]
      })
    })
  }

  // Fallback opaque modal (if Dialog is unavailable in an older host)
  if (!open) return null
  return jsx('div', {
    className: 'fixed inset-0 z-50 flex items-center justify-center p-4',
    style: { background: 'rgba(0, 0, 0, 0.55)' },
    onClick: e => {
      if (e.target === e.currentTarget && !submitting) onClose()
    },
    children: jsxs('div', {
      className: 'flex max-h-[88vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-xl border p-5 shadow-2xl',
      style: { borderColor: BORDER_STRONG, background: SURFACE_MODAL },
      children: [
        jsx('h2', {
          className: 'text-sm font-semibold',
          style: { color: 'var(--ui-text-primary)' },
          children: t('newTask')
        }),
        formBody
      ]
    })
  })
}

// ── task row (overview list) ─────────────────────────────────────────────────

function TaskRow({ task, isDark, t, onOpen }) {
  const path = [task.project_name, task.swimlane_name, task.column_name].filter(Boolean)
  const cs = cardColorStyles(task.color_id, isDark)
  return jsxs('button', {
    type: 'button',
    className: cn(
      'flex w-full items-start gap-2 rounded-md border-l-[3px] px-2.5 py-1.5 text-left',
      'transition-colors hover:bg-(--ui-control-hover-background)'
    ),
    style: { borderLeftColor: cs.accent },
    onClick: () => onOpen(task),
    children: [
      jsxs('div', {
        className: 'min-w-0 flex-1',
        children: [
          jsxs('div', {
            className: 'flex flex-wrap items-baseline gap-1.5',
            children: [
              jsx('span', {
                className: 'shrink-0 text-[0.6875rem] font-semibold tabular-nums',
                style: { color: 'var(--ui-text-tertiary)' },
                children: `#${task.id}`
              }),
              jsx('span', {
                className: 'break-words text-[0.8125rem]',
                style: {
                  color: task.is_overdue ? 'var(--ui-danger)' : 'var(--ui-text-primary)'
                },
                children: task.title
              }),
              task.is_active === false ? jsx(Badge, { children: t('closedTag') }) : null,
              task.is_overdue ? jsx(OverdueChip, { t }) : null
            ]
          }),
          path.length
            ? jsx('div', {
                className: 'mt-0.5 text-[0.625rem]',
                style: { color: 'var(--ui-text-quaternary)' },
                children: path.join(' > ')
              })
            : null,
          jsx(TaskMetaLine, { task, t })
        ]
      })
    ]
  })
}

// ── V1: overview ─────────────────────────────────────────────────────────────

function ProjectRow({ project, t, onOpenBoard }) {
  return jsxs('button', {
    type: 'button',
    className: cn(
      'flex w-full flex-col gap-1 rounded-lg border px-3 py-2 text-left',
      'transition-colors hover:bg-(--ui-control-hover-background)'
    ),
    style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
    onClick: () => onOpenBoard(project),
    children: [
      jsxs('div', {
        className: 'flex items-baseline gap-2',
        children: [
          jsx('span', {
            className: 'shrink-0 text-[0.6875rem] tabular-nums',
            style: { color: 'var(--ui-text-quaternary)' },
            children: `#${project.id}`
          }),
          jsx('span', {
            className: 'min-w-0 flex-1 truncate text-[0.8125rem] font-medium',
            style: { color: 'var(--ui-text-primary)' },
            children: project.name
          }),
          project.overdue_count > 0
            ? jsx(Badge, { children: `${t('overdue')} ${project.overdue_count}` })
            : null,
          jsx('span', {
            className: 'shrink-0 text-[0.6875rem]',
            style: { color: 'var(--ui-text-tertiary)' },
            children: project.owner_name || t('unassigned')
          }),
          jsx('span', {
            className: 'shrink-0 text-[0.625rem]',
            style: { color: 'var(--ui-text-quaternary)' },
            children: '▸'
          })
        ]
      }),
      jsx(ColumnCounters, { columns: project.columns || [] }),
      jsx(ColumnBar, { columns: project.columns || [], total: project.task_count || 0 })
    ]
  })
}

function kanboardDefaultFilters(t, resetValue) {
  return [
    { key: 'reset', label: t('resetFilters'), q: resetValue },
    { key: 'my_tasks', label: t('filterMyTasks'), q: 'status:open assignee:me' },
    { key: 'my_tomorrow', label: t('filterMyTasksDueTomorrow'), q: 'status:open assignee:me due:tomorrow' },
    { key: 'due_today', label: t('filterDueToday'), q: 'status:open due:today' },
    { key: 'due_tomorrow', label: t('filterDueTomorrow'), q: 'status:open due:tomorrow' },
    { key: 'due_yesterday', label: t('filterDueYesterday'), q: 'status:open due:yesterday' },
    { key: 'closed', label: t('filterClosed'), q: 'status:closed' },
    { key: 'open', label: t('filterOpen'), q: 'status:open' },
    { key: 'not_assigned', label: t('filterNotAssigned'), q: 'status:open assignee:nobody' },
    { key: 'assigned', label: t('filterAssigned'), q: 'status:open assignee:anybody' },
    { key: 'no_category', label: t('filterNoCategory'), q: 'status:open category:none' }
  ]
}

const SEARCH_SYNTAX_TOKENS = [
  'status:open',
  'status:closed',
  'assignee:me',
  'assignee:nobody',
  'assignee:anybody',
  'creator:me',
  'priority:0',
  'priority:1',
  'due:today',
  'due:tomorrow',
  'due:yesterday',
  'due:<today',
  'created:today',
  'color:Blue',
  'color:Yellow',
  'category:none',
  'column:',
  'swimlane:',
  'description:',
  'tag:',
  'project:'
]

/**
 * Mirrors Kanboard's `filter-box` + `app/Template/app/filters_helper.php`:
 * Search input + Default filters dropdown (exact 11 Kanboard filters + View advanced search syntax).
 */
function KanboardFilterBar({
  value,
  onChange,
  onSubmit,
  onSelectFilter,
  onShowSyntax,
  resetValue = '',
  projects = [],
  projectId = 0,
  onProjectChange,
  extraRight = null,
  t
}) {
  const filters = kanboardDefaultFilters(t, resetValue)
  return jsxs('form', {
    onSubmit: e => {
      e.preventDefault()
      onSubmit(value)
    },
    className: 'flex flex-wrap items-center gap-2 rounded-lg border p-2.5',
    style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
    children: [
      jsx(Input, {
        className: 'h-7 min-w-[220px] flex-1 text-[0.75rem]',
        value,
        placeholder: t('searchQueryPlaceholder'),
        'aria-label': t('searchQueryPlaceholder'),
        onChange: e => onChange(e.target.value)
      }),
      jsx('select', {
        'aria-label': t('defaultFilters'),
        title: t('defaultFilters'),
        className: SELECT_CLASS + ' max-w-[175px]',
        style: selectStyle(),
        value: '',
        onChange: e => {
          const picked = e.target.value
          if (!picked) return
          if (picked === '__syntax__') {
            if (onShowSyntax) onShowSyntax()
            return
          }
          const found = filters.find(f => f.key === picked)
          if (found) onSelectFilter(found.q)
        },
        children: [jsx('option', { value: '', children: `▾ ${t('defaultFilters')}` }, 'ph')]
          .concat(filters.map(f => jsx('option', { value: f.key, children: f.label }, f.key)))
          .concat(
            onShowSyntax ? [jsx('option', { value: '__syntax__', children: t('viewSearchSyntax') }, '__syntax__')] : []
          )
      }),
      projects.length > 1 && onProjectChange
        ? jsx('select', {
            'aria-label': t('project'),
            className: SELECT_CLASS + ' max-w-[170px]',
            style: selectStyle(),
            value: projectId,
            onChange: e => onProjectChange(Number(e.target.value)),
            children: [jsx('option', { value: 0, children: t('allProjectsScope') }, 'all')].concat(
              projects.map(p => jsx('option', { value: p.id, children: `#${p.id} ${p.name}` }, p.id))
            )
          })
        : null,
      jsx(Button, { type: 'submit', variant: 'default', size: 'sm', children: t('searchBtn') }),
      extraRight
    ]
  })
}

/**
 * Mirrors Kanboard's `app/Template/search/index.php` + `results.php`:
 * - Empty query renders Kanboard's exact "Advanced search" guide with clickable examples
 * - Non-empty query searches across all projects (or chosen project) and shows results or "Nothing found."
 */
function SearchView({
  query,
  projectId,
  projects,
  isDark,
  t,
  onChangeSearch,
  onOpenTask,
  onOpenBoard,
  onBackOverview
}) {
  const [draft, setDraft] = useState(query || '')
  const [sortBy, setSortBy] = useState('id_desc')

  useEffect(() => {
    setDraft(query || '')
  }, [query])

  const trimmedQuery = String(query || '').trim()
  const searchQuery = useQuery({
    queryKey: ['kanboard', 'global-search', projectId || 0, trimmedQuery],
    queryFn: () =>
      rest(
        `/search?q=${encodeURIComponent(trimmedQuery)}${
          projectId ? `&project_id=${encodeURIComponent(projectId)}` : ''
        }`
      ),
    enabled: Boolean(trimmedQuery),
    staleTime: 30_000
  })

  const data = searchQuery.data
  const rawTasks = (data && Array.isArray(data.tasks) && data.tasks) || []
  const sortedTasks = useMemo(() => {
    const arr = rawTasks.slice()
    arr.sort((a, b) => {
      if (sortBy === 'priority') return (a.priority ?? 9) - (b.priority ?? 9) || b.id - a.id
      if (sortBy === 'due') return (a.date_due || 9e12) - (b.date_due || 9e12)
      if (sortBy === 'project') {
        return String(a.project_name || '').localeCompare(String(b.project_name || '')) || b.id - a.id
      }
      if (sortBy === 'id_asc') return a.id - b.id
      return b.id - a.id
    })
    return arr
  }, [rawTasks, sortBy])

  const sampleProjName = (projects[0] && projects[0].name) || 'My project'
  const examples = [
    { label: t('searchByProject'), query: `project:"${sampleProjName}"` },
    { label: t('searchByColumn'), query: t('searchByColumnQuery') },
    { label: t('searchByAssignee'), query: 'assignee:nobody' },
    { label: t('searchByColor'), query: 'color:Blue' },
    { label: t('searchByCategory'), query: 'category:none' },
    { label: t('searchByDescription'), query: 'description:""' },
    { label: t('searchByDueDate'), query: 'due:today' }
  ]

  const appendToken = tok => {
    setDraft(prev => {
      const clean = prev.trim()
      if (!clean) return tok
      if (clean.split(/\s+/).includes(tok)) return clean
      return `${clean} ${tok}`
    })
  }

  const gridCols = '66px minmax(0,2.2fr) minmax(0,1.2fr) 68px 84px 56px 86px'

  return jsxs('div', {
    className: 'flex flex-col gap-3',
    children: [
      jsx(KanboardFilterBar, {
        value: draft,
        onChange: setDraft,
        onSubmit: val => onChangeSearch(String(val || '').trim(), projectId),
        onSelectFilter: q => {
          setDraft(q)
          onChangeSearch(q, projectId)
        },
        onShowSyntax: () => {
          setDraft('')
          onChangeSearch('', projectId)
        },
        resetValue: '',
        projects,
        projectId,
        onProjectChange: nextPid => onChangeSearch(draft.trim(), nextPid),
        extraRight: trimmedQuery
          ? jsx(Button, {
              type: 'button',
              variant: 'secondary',
              size: 'sm',
              onClick: () => {
                setDraft('')
                onChangeSearch('', 0)
              },
              children: t('resetFilters')
            })
          : null,
        t
      }),

      !trimmedQuery
        ? jsxs('div', {
            className: 'flex flex-col gap-3 rounded-lg border p-4',
            style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
            children: [
              jsx('h2', {
                className: 'text-sm font-semibold',
                style: { color: 'var(--ui-text-primary)' },
                children: t('advancedSearch')
              }),
              jsxs('div', {
                className: 'text-[0.75rem]',
                style: { color: 'var(--ui-text-secondary)' },
                children: [
                  t('searchExamplePrefix'),
                  jsx('button', {
                    type: 'button',
                    className: 'font-mono font-semibold underline-offset-2 hover:underline',
                    style: { color: 'var(--ui-accent)' },
                    onClick: () => {
                      const ex = `project:"${sampleProjName}" assignee:me status:open`
                      setDraft(ex)
                      onChangeSearch(ex, 0)
                    },
                    children: `project:"${sampleProjName}" assignee:me due:tomorrow`
                  })
                ]
              }),
              jsx('ul', {
                className: 'flex flex-col gap-1.5 pl-4 text-[0.75rem]',
                style: { color: 'var(--ui-text-secondary)', listStyleType: 'disc' },
                children: examples.map(ex =>
                  jsxs(
                    'li',
                    {
                      children: [
                        ex.label,
                        jsx('button', {
                          type: 'button',
                          className: 'font-mono font-semibold underline-offset-2 hover:underline',
                          style: { color: 'var(--ui-text-primary)' },
                          onClick: () => {
                            if (ex.query.endsWith('""')) {
                              setDraft(ex.query)
                            } else {
                              setDraft(ex.query)
                              onChangeSearch(ex.query, projectId)
                            }
                          },
                          children: ex.query
                        })
                      ]
                    },
                    ex.query
                  )
                )
              }),
              jsxs('div', {
                className: 'flex flex-col gap-1.5 border-t pt-3',
                style: { borderColor: BORDER_SUBTLE },
                children: [
                  jsx('div', {
                    className: 'text-[0.6875rem]',
                    style: { color: 'var(--ui-text-tertiary)' },
                    children: t('syntaxHelpHint')
                  }),
                  jsx('div', {
                    className: 'flex flex-wrap gap-1',
                    children: SEARCH_SYNTAX_TOKENS.map(tok =>
                      jsx(
                        'button',
                        {
                          type: 'button',
                          className:
                            'rounded border px-1.5 py-0.5 font-mono text-[0.6875rem] transition-colors hover:bg-(--ui-control-hover-background)',
                          style: {
                            borderColor: BORDER_STRONG,
                            background: SURFACE_WELL,
                            color: 'var(--ui-text-primary)'
                          },
                          onClick: () => appendToken(tok),
                          children: tok
                        },
                        tok
                      )
                    )
                  })
                ]
              })
            ]
          })
        : searchQuery.isLoading && !data
          ? jsxs('div', {
              className: 'flex items-center gap-2 rounded-lg border p-4 text-[0.75rem]',
              style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL, color: 'var(--ui-text-tertiary)' },
              children: [jsx(GlyphSpinner, {}), t('loadingList')]
            })
          : data && data.ok === false
            ? jsx('div', {
                className: 'rounded-lg border p-3 text-[0.8125rem]',
                style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL, color: 'var(--ui-danger)' },
                children: data.error || t('actionFailed')
              })
            : jsxs('div', {
                className: 'flex flex-col gap-2',
                children: [
                  jsxs('div', {
                    className: 'flex flex-wrap items-center gap-2',
                    children: [
                      jsx('div', {
                        className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: `${t('searchResultsTitle')} (${sortedTasks.length})${
                          data && data.projects_searched ? ` · ${data.projects_searched} ${t('searchedProjects')}` : ''
                        }`
                      }),
                      jsxs('div', {
                        className: 'ml-auto flex items-center gap-1.5',
                        children: [
                          jsx('select', {
                            className: SELECT_CLASS,
                            style: selectStyle(),
                            value: sortBy,
                            onChange: e => setSortBy(e.target.value),
                            children: [
                              jsx('option', { value: 'id_desc', children: '#ID ↓' }, 'id_desc'),
                              jsx('option', { value: 'id_asc', children: '#ID ↑' }, 'id_asc'),
                              jsx('option', { value: 'priority', children: `${t('priority')} ↑` }, 'priority'),
                              jsx('option', { value: 'due', children: `${t('due')} ↑` }, 'due'),
                              jsx('option', { value: 'project', children: t('sortByProject') }, 'project')
                            ]
                          }),
                          jsx(Button, {
                            type: 'button',
                            variant: 'secondary',
                            size: 'sm',
                            onClick: onBackOverview,
                            children: t('backToOverview')
                          })
                        ]
                      })
                    ]
                  }),
                  sortedTasks.length
                    ? jsxs('div', {
                        className: 'overflow-x-auto rounded-lg border',
                        style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                        children: [
                          jsxs('div', {
                            className:
                              'grid min-w-[740px] items-center gap-2 border-b px-3 py-1.5 text-[0.625rem] uppercase tracking-wide',
                            style: {
                              gridTemplateColumns: gridCols,
                              borderColor: BORDER_SUBTLE,
                              color: 'var(--ui-text-tertiary)'
                            },
                            children: [
                              jsx('span', { children: t('idCol') }),
                              jsx('span', { children: t('taskTitle') }),
                              jsx('span', { children: `${t('project')} / ${t('column')}` }),
                              jsx('span', { children: t('statusCol') }),
                              jsx('span', { children: t('assignee') }),
                              jsx('span', { children: t('priority') }),
                              jsx('span', { className: 'text-right', children: t('due') })
                            ]
                          }),
                          sortedTasks.map(row => {
                            const cs = cardColorStyles(row.color_id, isDark)
                            return jsxs(
                              'div',
                              {
                                role: 'button',
                                tabIndex: 0,
                                className: cn(
                                  'grid min-w-[740px] w-full cursor-pointer items-center gap-2 border-b px-3 py-2 text-left text-[0.75rem] last:border-b-0',
                                  'transition-colors hover:bg-(--ui-control-hover-background)'
                                ),
                                style: { gridTemplateColumns: gridCols, borderColor: BORDER_SUBTLE },
                                onClick: () => onOpenTask(row),
                                onKeyDown: e => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    onOpenTask(row)
                                  }
                                },
                                children: [
                                  jsxs('span', {
                                    className: 'inline-flex items-center gap-1.5 font-semibold tabular-nums',
                                    style: { color: 'var(--ui-text-secondary)' },
                                    children: [
                                      jsx('span', {
                                        className: 'inline-block size-2.5 shrink-0 rounded-sm border',
                                        style: { background: cs.background, borderColor: cs.borderColor }
                                      }),
                                      `#${row.id}`
                                    ]
                                  }),
                                  jsxs('div', {
                                    className: 'min-w-0',
                                    children: [
                                      jsx('div', {
                                        className: 'truncate font-medium',
                                        style: {
                                          color: 'var(--ui-text-primary)',
                                          textDecoration: row.is_active === false ? 'line-through' : 'none',
                                          opacity: row.is_active === false ? 0.72 : 1
                                        },
                                        children: row.title
                                      }),
                                      jsxs('div', {
                                        className: 'mt-0.5 flex flex-wrap items-center gap-1 text-[0.625rem]',
                                        style: { color: 'var(--ui-text-tertiary)' },
                                        children: [
                                          row.category_name ? jsx(Tag, { label: row.category_name }) : null,
                                          row.nb_subtasks > 0
                                            ? jsx('span', {
                                                children: `☑ ${row.nb_completed_subtasks}/${row.nb_subtasks}`
                                              })
                                            : null,
                                          row.nb_comments > 0
                                            ? jsx('span', { children: `💬 ${row.nb_comments}` })
                                            : null,
                                          row.nb_files > 0 ? jsx('span', { children: `📎 ${row.nb_files}` }) : null
                                        ]
                                      })
                                    ]
                                  }),
                                  jsxs('div', {
                                    className: 'min-w-0',
                                    children: [
                                      jsx('button', {
                                        type: 'button',
                                        className:
                                          'block max-w-full truncate text-left text-[0.6875rem] font-medium hover:underline',
                                        style: { color: 'var(--ui-accent)' },
                                        onClick: e => {
                                          e.stopPropagation()
                                          if (row.project_id) {
                                            onOpenBoard({ id: row.project_id, name: row.project_name })
                                          }
                                        },
                                        children: row.project_name || `#${row.project_id}`
                                      }),
                                      jsx('div', {
                                        className: 'truncate text-[0.625rem]',
                                        style: { color: 'var(--ui-text-tertiary)' },
                                        children: [row.swimlane_name, row.column_name].filter(Boolean).join(' › ') || '—'
                                      })
                                    ]
                                  }),
                                  jsx('span', {
                                    className: 'text-[0.6875rem]',
                                    style: {
                                      color: row.is_active === false ? 'var(--ui-text-tertiary)' : 'var(--ui-accent)'
                                    },
                                    children: row.is_active === false ? t('closedTag') : t('open')
                                  }),
                                  jsx('span', {
                                    className: 'truncate text-[0.6875rem]',
                                    style: { color: 'var(--ui-text-secondary)' },
                                    children: row.owner_name || t('unassigned')
                                  }),
                                  jsx('span', {
                                    className: 'text-[0.6875rem] font-semibold',
                                    style: { color: 'var(--ui-text-primary)' },
                                    children: prioLabel(row)
                                  }),
                                  jsx('span', {
                                    className: 'text-right text-[0.6875rem] tabular-nums',
                                    style: {
                                      color: row.is_overdue ? 'var(--ui-danger)' : 'var(--ui-text-tertiary)'
                                    },
                                    children: fmtDate(row.date_due) || '—'
                                  })
                                ]
                              },
                              row.id
                            )
                          })
                        ]
                      })
                    : jsx('div', {
                        className: 'rounded-lg border p-4 text-center text-[0.75rem]',
                        style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL, color: 'var(--ui-text-tertiary)' },
                        children: t('noSearchResults')
                      })
                ]
              })
    ]
  })
}

function OverviewView({
  data,
  isDark,
  t,
  onOpenBoard,
  onOpenTask,
  onOpenProjects,
  onOpenSearch,
  onOpenCreateProject
}) {
  const [scope, setScope] = useState('mine')
  const [search, setSearch] = useState('')
  const [searchDraft, setSearchDraft] = useState('')

  const summary = data.summary || {}
  const projects = data.projects || []
  const tasks = data.tasks || []
  const me = data.me || null
  const mineCount = tasks.filter(row => row.is_mine).length

  const q = search.trim().toLowerCase()
  const shown = (scope === 'mine' ? tasks.filter(row => row.is_mine) : tasks).filter(row => {
    if (!q) return true
    return (
      String(row.id).includes(q.replace(/^#/, '')) ||
      (row.title || '').toLowerCase().includes(q) ||
      (row.project_name || '').toLowerCase().includes(q) ||
      (row.category_name || '').toLowerCase().includes(q)
    )
  })

  const groups = []
  const index = {}
  shown.forEach(row => {
    if (!index[row.project_id]) {
      index[row.project_id] = { id: row.project_id, name: row.project_name, rows: [] }
      groups.push(index[row.project_id])
    }
    index[row.project_id].rows.push(row)
  })

  return jsxs('div', {
    className: 'flex flex-col gap-3',
    children: [
      // Kanboard Dashboard quick action bar (mirrors dashboard/layout.php)
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-3 text-[0.75rem]',
        children: [
          onOpenCreateProject
            ? jsx('button', {
                type: 'button',
                className: 'font-medium underline-offset-2 hover:underline',
                style: { color: 'var(--ui-accent)' },
                onClick: onOpenCreateProject,
                children: t('newProject')
              })
            : null,
          jsx('button', {
            type: 'button',
            className: 'font-medium underline-offset-2 hover:underline',
            style: { color: 'var(--ui-text-secondary)' },
            onClick: onOpenProjects,
            children: t('projectList')
          }),
          onOpenSearch
            ? jsx('button', {
                type: 'button',
                className: 'font-medium underline-offset-2 hover:underline',
                style: { color: 'var(--ui-text-secondary)' },
                onClick: () => onOpenSearch(''),
                children: t('advancedSearch')
              })
            : null
        ]
      }),

      // Kanboard Dashboard filter-box (submitting jumps to SearchView just like Kanboard)
      jsx(KanboardFilterBar, {
        value: searchDraft,
        onChange: setSearchDraft,
        onSubmit: val => onOpenSearch && onOpenSearch(String(val || '').trim()),
        onSelectFilter: filterQ => {
          if (filterQ === '') {
            setSearchDraft('')
          } else if (onOpenSearch) {
            onOpenSearch(filterQ)
          }
        },
        onShowSyntax: () => onOpenSearch && onOpenSearch(''),
        resetValue: '',
        t
      }),

      jsxs('div', {
        className: 'flex flex-wrap gap-2',
        children: [
          jsx(StatCard, { label: t('projects'), value: summary.projects ?? projects.length }),
          jsx(StatCard, { label: t('openTasks'), value: summary.open_tasks ?? 0 }),
          jsx(StatCard, { label: t('inProgress'), value: summary.in_progress ?? 0 }),
          jsx(StatCard, {
            label: t('overdue'),
            value: summary.overdue ?? 0,
            danger: (summary.overdue ?? 0) > 0
          })
        ]
      }),

      jsxs('div', {
        className: 'flex flex-col gap-2',
        children: [
          jsxs('div', {
            className: 'flex items-center gap-2',
            children: [
              jsx('div', {
                className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                style: { color: 'var(--ui-text-tertiary)' },
                children: `${t('myProjects')} (${projects.length})`
              }),
              jsx('button', {
                type: 'button',
                className: 'ml-auto text-[0.6875rem] underline-offset-2 hover:underline',
                style: { color: 'var(--ui-accent)' },
                onClick: onOpenProjects,
                children: t('openProjectList')
              })
            ]
          }),
          projects.length
            ? jsx('div', {
                className: 'grid gap-2 md:grid-cols-2',
                children: projects.map(p => jsx(ProjectRow, { project: p, t, onOpenBoard }, p.id))
              })
            : jsx('div', {
                className: 'text-[0.75rem]',
                style: { color: 'var(--ui-text-tertiary)' },
                children: t('noProjects')
              })
        ]
      }),

      jsxs('div', {
        className: 'flex flex-col gap-2',
        children: [
          jsxs('div', {
            className: 'flex flex-wrap items-center gap-2',
            children: [
              jsx('div', {
                className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                style: { color: 'var(--ui-text-tertiary)' },
                children: me ? `${t('myTasks')} · ${me.name}` : t('myTasks')
              }),
              jsx(Input, {
                className: 'h-7 max-w-[240px] text-[0.75rem]',
                value: search,
                placeholder: t('searchPlaceholder'),
                onChange: e => setSearch(e.target.value)
              }),
              jsxs('div', {
                className: 'ml-auto flex overflow-hidden rounded-md border',
                style: { borderColor: BORDER_STRONG, background: SURFACE_PANEL },
                children: [
                  jsx('button', {
                    type: 'button',
                    className: 'px-2.5 py-0.5 text-[0.6875rem]',
                    style:
                      scope === 'mine'
                        ? {
                            background: 'var(--ui-bg-quaternary)',
                            color: 'var(--ui-text-primary)',
                            fontWeight: 600
                          }
                        : { color: 'var(--ui-text-tertiary)' },
                    onClick: () => setScope('mine'),
                    children: `${t('assignedToMe')} ${mineCount}`
                  }),
                  jsx('button', {
                    type: 'button',
                    className: 'px-2.5 py-0.5 text-[0.6875rem]',
                    style:
                      scope === 'all'
                        ? {
                            background: 'var(--ui-bg-quaternary)',
                            color: 'var(--ui-text-primary)',
                            fontWeight: 600
                          }
                        : { color: 'var(--ui-text-tertiary)' },
                    onClick: () => setScope('all'),
                    children: `${t('allOpen')} ${tasks.length}`
                  })
                ]
              })
            ]
          }),
          groups.length
            ? groups.map(group =>
                jsxs(
                  'div',
                  {
                    className: 'flex flex-col gap-1 rounded-lg border px-3 py-2',
                    style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                    children: [
                      jsxs('div', {
                        className: 'flex items-baseline gap-2 border-b pb-1.5',
                        style: { borderColor: BORDER_SUBTLE },
                        children: [
                          jsx('span', {
                            className: 'min-w-0 flex-1 truncate text-[0.8125rem] font-medium',
                            style: { color: 'var(--ui-text-primary)' },
                            children: group.name
                          }),
                          jsx('span', {
                            className: 'shrink-0 text-[0.6875rem]',
                            style: { color: 'var(--ui-text-tertiary)' },
                            children: `${group.rows.length} ${t('items')}`
                          }),
                          jsx('button', {
                            type: 'button',
                            className: 'shrink-0 text-[0.6875rem] underline-offset-2 hover:underline',
                            style: { color: 'var(--ui-accent)' },
                            onClick: () => onOpenBoard({ id: group.id, name: group.name }),
                            children: t('openBoard')
                          })
                        ]
                      }),
                      group.rows.map(row => jsx(TaskRow, { task: row, isDark, t, onOpen: onOpenTask }, row.id))
                    ]
                  },
                  group.id
                )
              )
            : jsx('div', {
                className: 'text-[0.75rem]',
                style: { color: 'var(--ui-text-tertiary)' },
                children: scope === 'mine' ? t('noTasksAssigned') : t('noOpenTasks')
              })
        ]
      })
    ]
  })
}

// ── Create Project Modal (opaque Hermes Dialog) ──────────────────────────────

function CreateProjectModal({ open, onClose, qc, t, onCreated }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setName('')
    setDescription('')
    setError('')
    setSubmitting(false)
  }, [open])

  const submit = async e => {
    if (e && e.preventDefault) e.preventDefault()
    if (!name.trim()) {
      setError(t('projectNamePlaceholder'))
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await mutate(
        '/projects',
        { method: 'POST', body: { name: name.trim(), description: description.trim() } },
        qc,
        t('projectCreatedToast'),
        t
      )
      onClose()
      if (onCreated && res && res.id) onCreated(res.id)
    } catch (err) {
      setError(err && err.message ? err.message : t('actionFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const formBody = jsxs('form', {
    onSubmit: submit,
    className: 'flex flex-col gap-3',
    children: [
      jsxs('div', {
        className: 'flex flex-col gap-1',
        children: [
          jsx('label', {
            className: 'text-[0.6875rem] font-medium',
            style: { color: 'var(--ui-text-secondary)' },
            children: `${t('projectName')} *`
          }),
          jsx(Input, {
            autoFocus: true,
            value: name,
            placeholder: t('projectNamePlaceholder'),
            onChange: e => setName(e.target.value)
          })
        ]
      }),
      jsxs('div', {
        className: 'flex flex-col gap-1',
        children: [
          jsx('label', {
            className: 'text-[0.6875rem] font-medium',
            style: { color: 'var(--ui-text-secondary)' },
            children: t('description')
          }),
          jsx(Textarea, {
            rows: 3,
            value: description,
            placeholder: t('descPlaceholder'),
            onChange: e => setDescription(e.target.value)
          })
        ]
      }),
      error
        ? jsx('div', { className: 'text-[0.75rem]', style: { color: 'var(--ui-danger)' }, children: error })
        : null,
      jsxs(DialogFooter, {
        className: 'pt-1',
        children: [
          jsx(Button, {
            type: 'button',
            variant: 'secondary',
            size: 'sm',
            disabled: submitting,
            onClick: onClose,
            children: t('cancel')
          }),
          jsx(Button, {
            type: 'submit',
            variant: 'default',
            size: 'sm',
            disabled: submitting,
            children: submitting ? t('creating') : t('create')
          })
        ]
      })
    ]
  })

  if (typeof Dialog === 'function' && typeof DialogContent === 'function') {
    return jsx(Dialog, {
      open: Boolean(open),
      onOpenChange: next => {
        if (!next && !submitting) onClose()
      },
      children: jsxs(DialogContent, {
        className: 'w-[min(30rem,calc(100vw-2rem))]',
        style: { background: SURFACE_MODAL, borderColor: BORDER_STRONG },
        children: [
          jsx(DialogHeader, { children: jsx(DialogTitle, { children: t('newProject') }) }),
          formBody
        ]
      })
    })
  }
  if (!open) return null
  return jsx('div', {
    className: 'fixed inset-0 z-50 flex items-center justify-center p-4',
    style: { background: 'rgba(0, 0, 0, 0.55)' },
    onClick: e => {
      if (e.target === e.currentTarget && !submitting) onClose()
    },
    children: jsxs('div', {
      className: 'flex w-full max-w-md flex-col gap-3 rounded-xl border p-5 shadow-2xl',
      style: { borderColor: BORDER_STRONG, background: SURFACE_MODAL },
      children: [
        jsx('h2', { className: 'text-sm font-semibold', style: { color: 'var(--ui-text-primary)' }, children: t('newProject') }),
        formBody
      ]
    })
  })
}

// ── V3: project list ─────────────────────────────────────────────────────────

function ProjectsView({ projects, t, onOpenBoard, onOpenCreateProject }) {
  const cols = '56px minmax(0,1fr) 56px 56px 88px 18px'
  return jsxs('div', {
    className: 'flex flex-col gap-2',
    children: [
      jsxs('div', {
        className: 'flex items-center justify-between gap-2',
        children: [
          jsx('div', {
            className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
            style: { color: 'var(--ui-text-tertiary)' },
            children: `${t('projectListTitle')} (${projects.length})`
          }),
          onOpenCreateProject
            ? jsx(Button, {
                variant: 'secondary',
                size: 'sm',
                onClick: onOpenCreateProject,
                children: t('newProject')
              })
            : null
        ]
      }),
      jsxs('div', {
        className: 'overflow-hidden rounded-lg border',
        style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
        children: [
          jsxs('div', {
            className: 'grid items-center gap-2 border-b px-3 py-1.5 text-[0.625rem] uppercase tracking-wide',
            style: { gridTemplateColumns: cols, borderColor: BORDER_SUBTLE, color: 'var(--ui-text-tertiary)' },
            children: [
              jsx('span', { children: t('idCol') }),
              jsx('span', { children: t('projectListTitle') }),
              jsx('span', { className: 'text-right', children: t('openCol') }),
              jsx('span', { className: 'text-right', children: t('closedCol') }),
              jsx('span', { children: t('ownerCol') }),
              jsx('span', {})
            ]
          }),
          projects.length
            ? projects.map(p =>
                jsxs(
                  'button',
                  {
                    type: 'button',
                    className: cn(
                      'grid w-full items-center gap-2 border-b px-3 py-2 text-left text-[0.75rem] last:border-b-0',
                      'transition-colors hover:bg-(--ui-control-hover-background)'
                    ),
                    style: { gridTemplateColumns: cols, borderColor: BORDER_SUBTLE },
                    onClick: () => onOpenBoard(p),
                    children: [
                      jsx('span', {
                        className: 'tabular-nums',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: `#${p.id}`
                      }),
                      jsx('span', {
                        className: 'truncate font-medium',
                        style: { color: 'var(--ui-text-primary)' },
                        children: p.name
                      }),
                      jsx('span', {
                        className: 'text-right tabular-nums',
                        style: { color: 'var(--ui-text-secondary)' },
                        children: String(p.task_count || 0)
                      }),
                      jsx('span', {
                        className: 'text-right tabular-nums',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: String(p.closed_count || 0)
                      }),
                      jsx('span', {
                        className: 'truncate text-[0.6875rem]',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: p.owner_name || t('unassigned')
                      }),
                      jsx('span', {
                        className: 'text-right text-[0.625rem]',
                        style: { color: 'var(--ui-text-quaternary)' },
                        children: '▸'
                      })
                    ]
                  },
                  p.id
                )
              )
            : jsx('div', {
                className: 'px-3 py-2 text-[0.75rem]',
                style: { color: 'var(--ui-text-tertiary)' },
                children: t('noProjects')
              })
        ]
      })
    ]
  })
}

// ── V2: Original-Kanboard style Swimlane × Column Board ──────────────────────

function BoardCard({ card, laneId, colIndex, columnIds, busy, isDark, t, onOpen, onDragStart, onDragEnd, onQuickMove }) {
  const cs = cardColorStyles(card.color_id, isDark)
  const prog = subtaskProgress(card)
  const hours = hoursText(card.time_estimated, card.time_spent)
  const leftMeta = []
  if (card.age_days !== null && card.age_days !== undefined) {
    leftMeta.push(jsx('span', { title: t('ageDays'), children: daysText(card.age_days, t) }, 'age'))
  }
  if (card.column_age_days !== null && card.column_age_days !== undefined) {
    leftMeta.push(
      jsx('span', { title: t('columnDays'), children: `⇥ ${daysText(card.column_age_days, t)}` }, 'colage')
    )
  }
  if (prog) {
    leftMeta.push(jsx('span', { title: t('subtasks'), children: `☑ ${prog.done}/${prog.total}` }, 'sub'))
  }
  if (hours) leftMeta.push(jsx('span', { title: t('estimated'), children: hours }, 'hours'))
  if (card.nb_comments) leftMeta.push(jsx('span', { children: `💬 ${card.nb_comments}` }, 'comments'))

  const canLeft = colIndex > 0
  const canRight = colIndex < columnIds.length - 1

  return jsxs('div', {
    draggable: !busy,
    onDragStart: e => onDragStart(e, card, laneId, columnIds[colIndex]),
    onDragEnd,
    className:
      'group flex w-full cursor-grab flex-col gap-1.5 rounded-[5px] border px-2.5 py-2 text-left shadow-xs transition-all hover:brightness-105 active:cursor-grabbing',
    style: {
      background: cs.background,
      borderColor: cs.borderColor,
      borderLeft: `3px solid ${cs.accent}`,
      opacity: busy ? 0.5 : card.is_active === false ? 0.65 : 1
    },
    onClick: () => onOpen(card),
    children: [
      // Top row: #id + assignee (left) + hover quick-move arrows (right)
      jsxs('div', {
        className: 'flex items-center gap-1.5',
        children: [
          jsx('span', {
            className: 'text-[0.75rem] font-bold tabular-nums',
            style: { color: cs.textPrimary },
            children: `#${card.id}`
          }),
          card.owner_name && card.owner_name !== t('unassigned')
            ? jsx('span', {
                className: 'truncate text-[0.6875rem]',
                style: { color: cs.textSecondary },
                children: card.owner_name
              })
            : null,
          card.is_active === false
            ? jsx('span', {
                className: 'rounded border px-1 text-[0.625rem]',
                style: { borderColor: cs.chipBorder, background: cs.chipBg, color: cs.textSecondary },
                children: t('closedTag')
              })
            : null,
          card.is_overdue ? jsx(OverdueChip, { t }) : null,
          jsxs('span', {
            className: 'ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100',
            onClick: e => e.stopPropagation(),
            children: [
              canLeft
                ? jsx('button', {
                    type: 'button',
                    title: t('moveLeft'),
                    disabled: busy,
                    className: 'rounded px-1 text-[0.6875rem] font-semibold',
                    style: { background: cs.chipBg, color: cs.textPrimary },
                    onClick: () => onQuickMove(card.id, laneId, columnIds[colIndex - 1]),
                    children: '←'
                  })
                : null,
              canRight
                ? jsx('button', {
                    type: 'button',
                    title: t('moveRight'),
                    disabled: busy,
                    className: 'rounded px-1 text-[0.6875rem] font-semibold',
                    style: { background: cs.chipBg, color: cs.textPrimary },
                    onClick: () => onQuickMove(card.id, laneId, columnIds[colIndex + 1]),
                    children: '→'
                  })
                : null
            ]
          })
        ]
      }),
      // Middle: Title
      jsx('div', {
        className: 'break-words text-[0.8125rem] font-medium leading-snug',
        style: { color: card.is_overdue ? 'var(--ui-danger)' : cs.textPrimary },
        children: card.title
      }),
      // Bottom footer (Kanboard-style: age/subtasks/comments on left, category + P0-P3 on right)
      jsxs('div', {
        className: 'mt-0.5 flex flex-wrap items-center justify-between gap-1.5 text-[0.625rem] tabular-nums',
        children: [
          jsx('div', {
            className: 'flex flex-wrap items-center gap-x-2 gap-y-0.5',
            style: { color: cs.textMuted },
            children: leftMeta
          }),
          jsxs('div', {
            className: 'ml-auto flex items-center gap-1',
            children: [
              card.category_name
                ? jsx(Tag, {
                    style: {
                      background: cs.chipBg,
                      borderColor: cs.chipBorder,
                      color: cs.textPrimary
                    },
                    children: card.category_name
                  })
                : null,
              jsx(Prio, {
                task: card,
                style: {
                  background: cs.chipBg,
                  border: `1px solid ${cs.chipBorder}`,
                  color: cs.textPrimary
                }
              })
            ]
          })
        ]
      })
    ]
  })
}

function BoardView({ board, isDark, qc, t, onOpenTask, onOpenCreate }) {
  const lanes = board.swimlanes || []
  const [collapsed, setCollapsed] = useState(() => {
    const init = {}
    const hasCards = lanes.some(lane => (lane.task_count || 0) > 0)
    if (hasCards) {
      lanes.forEach(lane => {
        if ((lane.task_count || 0) === 0) init[lane.id] = true
      })
    }
    return init
  })
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [prioFilter, setPrioFilter] = useState('')
  const [ownerFilter, setOwnerFilter] = useState('')
  const [dragging, setDragging] = useState(null)
  const [dropTarget, setDropTarget] = useState(null)
  const [movingId, setMovingId] = useState(null)

  const columnTitles = useMemo(() => {
    const list = []
    const seen = {}
    lanes.forEach(lane => {
      ;(lane.columns || []).forEach(col => {
        if (!seen[col.id]) {
          seen[col.id] = true
          list.push({ id: col.id, title: col.title })
        }
      })
    })
    return list
  }, [lanes])

  const across = useMemo(() => {
    const map = {}
    lanes.forEach(lane => {
      ;(lane.columns || []).forEach(col => {
        if (map[col.id] === undefined) map[col.id] = col.count_across_swimlanes
      })
    })
    return map
  }, [lanes])

  const columnIds = columnTitles.map(c => c.id)
  const categories = board.categories || []
  const users = board.users || []

  const q = search.trim().toLowerCase()
  const filterActive = Boolean(q || catFilter || prioFilter !== '' || ownerFilter)

  const matchesCard = card => {
    if (q) {
      const hit =
        String(card.id).includes(q.replace(/^#/, '')) ||
        (card.title || '').toLowerCase().includes(q) ||
        (card.category_name || '').toLowerCase().includes(q) ||
        (card.owner_name || '').toLowerCase().includes(q)
      if (!hit) return false
    }
    if (catFilter && String(card.category_id || '') !== catFilter) return false
    if (prioFilter !== '' && String(card.priority) !== prioFilter) return false
    if (ownerFilter && String(card.owner_id || 0) !== ownerFilter) return false
    return true
  }

  const moveCard = async (taskId, targetLaneId, targetColId) => {
    setMovingId(taskId)
    try {
      await mutate(
        `/task/${taskId}/move`,
        {
          method: 'POST',
          body: {
            project_id: board.id,
            column_id: targetColId,
            swimlane_id: targetLaneId,
            position: 1
          }
        },
        qc,
        t('movedToast'),
        t
      )
    } catch {
      /* toast shown by mutate */
    } finally {
      setMovingId(null)
    }
  }

  const onDragStart = (e, card, laneId, colId) => {
    setDragging({ taskId: card.id, laneId, colId })
    try {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', String(card.id))
    } catch {
      /* ignore */
    }
  }

  const onDragEnd = () => {
    setDragging(null)
    setDropTarget(null)
  }

  const onDropCell = (e, laneId, colId) => {
    e.preventDefault()
    const payload = dragging
    setDragging(null)
    setDropTarget(null)
    if (!payload) return
    if (payload.laneId === laneId && payload.colId === colId) return
    void moveCard(payload.taskId, laneId, colId)
  }

  const toggle = laneId => {
    setCollapsed(prev => Object.assign({}, prev, { [laneId]: !prev[laneId] }))
  }

  const colCount = Math.max(columnTitles.length, 1)
  const gridStyle = {
    gridTemplateColumns: `repeat(${colCount}, minmax(220px, 1fr))`
  }
  const defaultLaneId = (lanes.find(l => !collapsed[l.id]) || lanes[0] || {}).id || 0

  // Sticky column header row (full width, equal columns — just like original Kanboard!)
  const colHeaders = columnTitles.map((col, idx) =>
    jsxs(
      'div',
      {
        className: 'sticky top-0 z-10 flex items-center justify-between gap-1.5 px-3 py-2',
        style: {
          background: SURFACE_PANEL,
          borderBottom: `1px solid ${BORDER_STRONG}`,
          borderRight: idx < colCount - 1 ? `1px solid ${BORDER_SUBTLE}` : 'none'
        },
        children: [
          jsxs('div', {
            className: 'flex min-w-0 items-center gap-1.5',
            children: [
              jsx('span', {
                className: 'truncate text-[0.8125rem] font-semibold',
                style: { color: 'var(--ui-text-primary)' },
                children: col.title
              }),
              jsx('span', {
                className: 'shrink-0 rounded-full px-1.5 py-px text-[0.6875rem] font-medium tabular-nums',
                title: t('acrossSwimlanes'),
                style: { background: 'var(--ui-bg-quaternary)', color: 'var(--ui-text-secondary)' },
                children: String(across[col.id] ?? 0)
              })
            ]
          }),
          jsx('button', {
            type: 'button',
            title: t('addInColumn'),
            className:
              'shrink-0 rounded px-1.5 py-0.5 text-sm font-semibold leading-none transition-colors hover:bg-(--ui-control-hover-background)',
            style: { color: 'var(--ui-text-secondary)' },
            onClick: () =>
              onOpenCreate({
                projectId: board.id,
                columnId: col.id,
                swimlaneId: defaultLaneId
              }),
            children: '+'
          })
        ]
      },
      `head-${col.id}`
    )
  )

  // Swimlanes as full-width collapsible banner rows above each lane's column cells
  const laneSections = []
  lanes.forEach(lane => {
    const folded = Boolean(collapsed[lane.id]) && !dragging
    laneSections.push(
      jsxs(
        'button',
        {
          type: 'button',
          className:
            'col-span-full flex items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-(--ui-control-hover-background)',
          style: {
            background: SURFACE_PANEL,
            borderBottom: `1px solid ${BORDER_SUBTLE}`,
            borderTop: `1px solid ${BORDER_SUBTLE}`
          },
          onClick: () => toggle(lane.id),
          children: [
            jsx('span', {
              className: 'text-[0.75rem] font-semibold',
              style: { color: 'var(--ui-text-primary)' },
              children: `${folded ? '▸' : '▾'} ${lane.name}`
            }),
            jsx('span', {
              className: 'rounded-full px-1.5 py-px text-[0.625rem] tabular-nums',
              style: { background: 'var(--ui-bg-quaternary)', color: 'var(--ui-text-tertiary)' },
              children: `${lane.task_count || 0} ${t('cards')}`
            })
          ]
        },
        `lane-${lane.id}`
      )
    )
    if (folded) return

    columnTitles.forEach((colMeta, colIndex) => {
      let col = null
      ;(lane.columns || []).forEach(c => {
        if (c.id === colMeta.id) col = c
      })
      const list = ((col && col.tasks) || []).filter(matchesCard)
      const isOver = dropTarget && dropTarget.laneId === lane.id && dropTarget.colId === colMeta.id
      laneSections.push(
        jsx(
          'div',
          {
            className: 'flex min-h-[4.5rem] flex-col gap-2 p-2 transition-colors',
            style: {
              background: isOver ? 'var(--ui-control-hover-background)' : SURFACE_WELL,
              borderRight: colIndex < colCount - 1 ? `1px solid ${BORDER_SUBTLE}` : 'none',
              borderBottom: `1px solid ${BORDER_SUBTLE}`,
              outline: isOver ? '2px dashed var(--ui-accent)' : 'none',
              outlineOffset: '-2px'
            },
            onDragOver: e => {
              e.preventDefault()
              if (!dropTarget || dropTarget.laneId !== lane.id || dropTarget.colId !== colMeta.id) {
                setDropTarget({ laneId: lane.id, colId: colMeta.id })
              }
            },
            onDragLeave: e => {
              if (e.currentTarget === e.target && isOver) setDropTarget(null)
            },
            onDrop: e => onDropCell(e, lane.id, colMeta.id),
            children: list.map(card =>
              jsx(
                BoardCard,
                {
                  card,
                  laneId: lane.id,
                  colIndex,
                  columnIds,
                  busy: movingId === card.id,
                  isDark,
                  t,
                  onOpen: onOpenTask,
                  onDragStart,
                  onDragEnd,
                  onQuickMove: moveCard
                },
                card.id
              )
            )
          },
          `cell-${lane.id}-${colMeta.id}`
        )
      )
    })
  })

  const totalCards = lanes.reduce((n, lane) => n + (lane.task_count || 0), 0)

  return jsxs('div', {
    className: 'flex flex-col gap-2.5',
    children: [
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-2',
        children: [
          jsx('div', {
            className: 'min-w-0 truncate text-[0.9375rem] font-semibold',
            style: { color: 'var(--ui-text-primary)' },
            children: `#${board.id} ${board.name}`
          }),
          jsx('span', {
            className: 'shrink-0 text-[0.6875rem]',
            style: { color: 'var(--ui-text-tertiary)' },
            children: `${t('owner')} ${board.owner_name || t('unassigned')}`
          }),
          jsx('span', {
            className: 'shrink-0 text-[0.6875rem] tabular-nums',
            style: { color: 'var(--ui-text-tertiary)' },
            children: `${totalCards} ${t('cards')}`
          }),
          jsx('span', {
            className: 'ml-auto hidden text-[0.6875rem] lg:inline',
            style: { color: 'var(--ui-text-quaternary)' },
            children: t('dragHint')
          })
        ]
      }),
      board.description
        ? jsx('div', {
            className: 'text-[0.75rem]',
            style: { color: 'var(--ui-text-tertiary)' },
            children: board.description
          })
        : null,
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-2',
        children: [
          jsx(Input, {
            className: 'h-7 max-w-[240px] text-[0.75rem]',
            value: search,
            placeholder: t('searchPlaceholder'),
            onChange: e => setSearch(e.target.value)
          }),
          categories.length
            ? jsx('select', {
                className: SELECT_CLASS,
                style: selectStyle(),
                value: catFilter,
                onChange: e => setCatFilter(e.target.value),
                children: [jsx('option', { value: '', children: t('allCategories') }, 'all')].concat(
                  categories.map(c => jsx('option', { value: String(c.id), children: c.name }, c.id))
                )
              })
            : null,
          jsx('select', {
            className: SELECT_CLASS,
            style: selectStyle(),
            value: prioFilter,
            onChange: e => setPrioFilter(e.target.value),
            children: [jsx('option', { value: '', children: t('allPriorities') }, 'all')].concat(
              [0, 1, 2, 3].map(p => jsx('option', { value: String(p), children: PRIORITY[p] }, p))
            )
          }),
          users.length > 1
            ? jsx('select', {
                className: SELECT_CLASS,
                style: selectStyle(),
                value: ownerFilter,
                onChange: e => setOwnerFilter(e.target.value),
                children: [jsx('option', { value: '', children: t('allAssignees') }, 'all')].concat(
                  users.map(u => jsx('option', { value: String(u.id), children: u.name }, u.id))
                )
              })
            : null,
          filterActive
            ? jsx(Button, {
                variant: 'secondary',
                size: 'sm',
                onClick: () => {
                  setSearch('')
                  setCatFilter('')
                  setPrioFilter('')
                  setOwnerFilter('')
                },
                children: t('clearFilter')
              })
            : null
        ]
      }),
      lanes.length
        ? jsx('div', {
            className: 'grid overflow-x-auto rounded-lg border',
            style: Object.assign({ borderColor: BORDER_STRONG, background: SURFACE_WELL }, gridStyle),
            children: colHeaders.concat(laneSections)
          })
        : jsx('div', {
            className: 'text-[0.75rem]',
            style: { color: 'var(--ui-text-tertiary)' },
            children: t('noSwimlanes')
          })
    ]
  })
}

// ── V2b: Project List View + Kanboard Native Advanced Search ─────────────────

function ProjectListView({ projectId, isDark, t, onOpenTask, onOpenGlobalSyntax }) {
  const [draftQuery, setDraftQuery] = useState('status:open')
  const [activeQuery, setActiveQuery] = useState('status:open')
  const [sortBy, setSortBy] = useState('id_desc')

  useEffect(() => {
    setDraftQuery('status:open')
    setActiveQuery('status:open')
  }, [projectId])

  const searchQuery = useQuery({
    queryKey: ['kanboard', 'search', projectId, activeQuery],
    queryFn: () => rest(`/board/${projectId}/search?q=${encodeURIComponent(activeQuery)}`),
    enabled: Boolean(projectId),
    staleTime: 30_000
  })

  const runSearch = q => {
    const clean = String(q || '').trim() || 'status:open'
    setDraftQuery(clean)
    setActiveQuery(clean)
  }

  const data = searchQuery.data
  const rawTasks = (data && Array.isArray(data.tasks) && data.tasks) || []
  const sortedTasks = useMemo(() => {
    const arr = rawTasks.slice()
    arr.sort((a, b) => {
      if (sortBy === 'priority') return (a.priority ?? 9) - (b.priority ?? 9) || b.id - a.id
      if (sortBy === 'due') return (a.date_due || 9e12) - (b.date_due || 9e12)
      if (sortBy === 'id_asc') return a.id - b.id
      return b.id - a.id
    })
    return arr
  }, [rawTasks, sortBy])

  const gridCols = '66px minmax(0,2fr) minmax(0,1fr) 74px 86px 64px 88px'

  return jsxs('div', {
    className: 'flex flex-col gap-3',
    children: [
      jsx(KanboardFilterBar, {
        value: draftQuery,
        onChange: setDraftQuery,
        onSubmit: runSearch,
        onSelectFilter: runSearch,
        onShowSyntax: onOpenGlobalSyntax,
        resetValue: 'status:open',
        extraRight: jsx('select', {
          className: SELECT_CLASS,
          style: selectStyle(),
          value: sortBy,
          onChange: e => setSortBy(e.target.value),
          children: [
            jsx('option', { value: 'id_desc', children: '#ID ↓' }, 'id_desc'),
            jsx('option', { value: 'id_asc', children: '#ID ↑' }, 'id_asc'),
            jsx('option', { value: 'priority', children: `${t('priority')} ↑` }, 'priority'),
            jsx('option', { value: 'due', children: `${t('due')} ↑` }, 'due')
          ]
        }),
        t
      }),
      searchQuery.isLoading && !data
        ? jsxs('div', {
            className: 'flex items-center gap-2 text-[0.75rem]',
            style: { color: 'var(--ui-text-tertiary)' },
            children: [jsx(GlyphSpinner, {}), t('loadingList')]
          })
        : data && data.ok === false
          ? jsx('div', {
              className: 'text-[0.8125rem]',
              style: { color: 'var(--ui-danger)' },
              children: data.error || t('actionFailed')
            })
          : jsxs('div', {
              className: 'overflow-x-auto rounded-lg border',
              style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
              children: [
                jsxs('div', {
                  className: 'grid min-w-[680px] items-center gap-2 border-b px-3 py-1.5 text-[0.625rem] uppercase tracking-wide',
                  style: {
                    gridTemplateColumns: gridCols,
                    borderColor: BORDER_SUBTLE,
                    color: 'var(--ui-text-tertiary)'
                  },
                  children: [
                    jsx('span', { children: t('idCol') }),
                    jsx('span', { children: `${t('taskTitle')} (${sortedTasks.length})` }),
                    jsx('span', { children: `${t('swimlane')} / ${t('column')}` }),
                    jsx('span', { children: t('statusCol') }),
                    jsx('span', { children: t('assignee') }),
                    jsx('span', { children: t('priority') }),
                    jsx('span', { className: 'text-right', children: t('due') })
                  ]
                }),
                sortedTasks.length
                  ? sortedTasks.map(row => {
                      const cs = cardColorStyles(row.color_id, isDark)
                      return jsxs(
                        'button',
                        {
                          type: 'button',
                          className: cn(
                            'grid min-w-[680px] w-full items-center gap-2 border-b px-3 py-2 text-left text-[0.75rem] last:border-b-0',
                            'transition-colors hover:bg-(--ui-control-hover-background)'
                          ),
                          style: { gridTemplateColumns: gridCols, borderColor: BORDER_SUBTLE },
                          onClick: () => onOpenTask(row),
                          children: [
                            jsxs('span', {
                              className: 'inline-flex items-center gap-1.5 font-semibold tabular-nums',
                              style: { color: 'var(--ui-text-secondary)' },
                              children: [
                                jsx('span', {
                                  className: 'inline-block size-2.5 shrink-0 rounded-sm border',
                                  style: { background: cs.background, borderColor: cs.borderColor }
                                }),
                                `#${row.id}`
                              ]
                            }),
                            jsxs('div', {
                              className: 'min-w-0',
                              children: [
                                jsx('div', {
                                  className: 'truncate font-medium',
                                  style: {
                                    color: 'var(--ui-text-primary)',
                                    textDecoration: row.is_active === false ? 'line-through' : 'none',
                                    opacity: row.is_active === false ? 0.72 : 1
                                  },
                                  children: row.title
                                }),
                                jsxs('div', {
                                  className: 'mt-0.5 flex flex-wrap items-center gap-1 text-[0.625rem]',
                                  style: { color: 'var(--ui-text-tertiary)' },
                                  children: [
                                    row.category_name
                                      ? jsx(Tag, { label: row.category_name })
                                      : null,
                                    row.nb_subtasks > 0
                                      ? jsx('span', { children: `☑ ${row.nb_completed_subtasks}/${row.nb_subtasks}` })
                                      : null,
                                    row.nb_comments > 0
                                      ? jsx('span', { children: `💬 ${row.nb_comments}` })
                                      : null,
                                    row.nb_files > 0
                                      ? jsx('span', { children: `📎 ${row.nb_files}` })
                                      : null
                                  ]
                                })
                              ]
                            }),
                            jsx('span', {
                              className: 'truncate text-[0.6875rem]',
                              style: { color: 'var(--ui-text-secondary)' },
                              children: [row.swimlane_name, row.column_name].filter(Boolean).join(' › ') || '—'
                            }),
                            jsx('span', {
                              className: 'text-[0.6875rem]',
                              style: {
                                color: row.is_active === false ? 'var(--ui-text-tertiary)' : 'var(--ui-accent)'
                              },
                              children: row.is_active === false ? t('closedTag') : t('open')
                            }),
                            jsx('span', {
                              className: 'truncate text-[0.6875rem]',
                              style: { color: 'var(--ui-text-secondary)' },
                              children: row.owner_name || t('unassigned')
                            }),
                            jsx('span', {
                              className: 'text-[0.6875rem] font-semibold',
                              style: { color: 'var(--ui-text-primary)' },
                              children: prioLabel(row)
                            }),
                            jsx('span', {
                              className: 'text-right text-[0.6875rem] tabular-nums',
                              style: {
                                color: row.is_overdue ? 'var(--ui-danger)' : 'var(--ui-text-tertiary)'
                              },
                              children: fmtDate(row.date_due) || '—'
                            })
                          ]
                        },
                        row.id
                      )
                    })
                  : jsx('div', {
                      className: 'px-3 py-4 text-center text-[0.75rem]',
                      style: { color: 'var(--ui-text-tertiary)' },
                      children: t('noSearchResults')
                    })
              ]
            })
    ]
  })
}

// ── V2c: Project Settings (Project Info, Columns, Swimlanes, Categories) ─────

function ProjectSettingsView({ projectId, qc, t, onProjectDeleted }) {
  const settingsQuery = useQuery({
    queryKey: ['kanboard', 'settings', projectId],
    queryFn: () => rest(`/project/${projectId}/settings`),
    enabled: Boolean(projectId),
    staleTime: 30_000
  })

  const data = settingsQuery.data
  const project = data && data.project
  const columns = (data && data.columns) || []
  const swimlanes = (data && data.swimlanes) || []
  const categories = (data && data.categories) || []

  const [projName, setProjName] = useState('')
  const [projDesc, setProjDesc] = useState('')
  const [confirmDelProj, setConfirmDelProj] = useState(false)
  const [busy, setBusy] = useState(false)

  const [newColTitle, setNewColTitle] = useState('')
  const [newColLimit, setNewColLimit] = useState('0')
  const [editingCol, setEditingCol] = useState(null)

  const [newLaneName, setNewLaneName] = useState('')
  const [editingLane, setEditingLane] = useState(null)

  const [newCatName, setNewCatName] = useState('')
  const [editingCat, setEditingCat] = useState(null)

  useEffect(() => {
    if (!project) return
    setProjName(project.name || '')
    setProjDesc(project.description || '')
    setConfirmDelProj(false)
    setEditingCol(null)
    setEditingLane(null)
    setEditingCat(null)
  }, [project && project.id, data && data.fetched_at])

  if (settingsQuery.isLoading && !data) {
    return jsxs('div', {
      className: 'flex items-center gap-2 text-[0.75rem]',
      style: { color: 'var(--ui-text-tertiary)' },
      children: [jsx(GlyphSpinner, {}), t('loadingSettings')]
    })
  }
  if (settingsQuery.isError || !data || data.ok === false || !project) {
    return jsx('div', {
      className: 'text-[0.8125rem]',
      style: { color: 'var(--ui-danger)' },
      children: (data && data.error) || t('projectMissing')
    })
  }

  const run = async (path, opts, msg) => {
    setBusy(true)
    try {
      await mutate(path, opts, qc, msg || '', t)
    } catch {
      /* toast shown */
    } finally {
      setBusy(false)
    }
  }

  return jsxs('div', {
    className: 'grid grid-cols-1 gap-4 lg:grid-cols-2',
    children: [
      // 1. Project info
      jsxs('div', {
        className: 'flex flex-col gap-3 rounded-lg border p-3.5',
        style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
        children: [
          jsx('div', {
            className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
            style: { color: 'var(--ui-text-tertiary)' },
            children: t('projectSettings')
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem]',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('projectName')
              }),
              jsx(Input, { value: projName, onChange: e => setProjName(e.target.value) })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1',
            children: [
              jsx('label', {
                className: 'text-[0.6875rem]',
                style: { color: 'var(--ui-text-secondary)' },
                children: t('description')
              }),
              jsx(Textarea, { rows: 3, value: projDesc, onChange: e => setProjDesc(e.target.value) })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-wrap items-center justify-between gap-2 pt-1',
            children: [
              confirmDelProj
                ? jsxs('div', {
                    className: 'flex items-center gap-1.5',
                    children: [
                      jsx(Button, {
                        variant: 'destructive',
                        size: 'sm',
                        disabled: busy,
                        onClick: async () => {
                          setBusy(true)
                          try {
                            await mutate(`/project/${projectId}`, { method: 'DELETE' }, qc, t('projectDeletedToast'), t)
                            if (onProjectDeleted) onProjectDeleted()
                          } catch {
                            /* toast */
                          } finally {
                            setBusy(false)
                          }
                        },
                        children: t('confirmDelete')
                      }),
                      jsx(Button, {
                        variant: 'secondary',
                        size: 'sm',
                        onClick: () => setConfirmDelProj(false),
                        children: t('cancel')
                      })
                    ]
                  })
                : jsx(Button, {
                    variant: 'secondary',
                    size: 'sm',
                    disabled: busy,
                    onClick: () => setConfirmDelProj(true),
                    children: t('deleteProject')
                  }),
              jsx(Button, {
                variant: 'default',
                size: 'sm',
                disabled: busy || !projName.trim(),
                onClick: () =>
                  run(
                    `/project/${projectId}`,
                    { method: 'PATCH', body: { name: projName.trim(), description: projDesc } },
                    t('savedToast')
                  ),
                children: t('save')
              })
            ]
          })
        ]
      }),

      // 2. Columns management
      jsxs('div', {
        className: 'flex flex-col gap-2.5 rounded-lg border p-3.5',
        style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
        children: [
          jsx('div', {
            className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
            style: { color: 'var(--ui-text-tertiary)' },
            children: `${t('columnsManage')} (${columns.length})`
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1.5',
            children: columns.map((col, idx) =>
              editingCol && editingCol.id === col.id
                ? jsxs(
                    'div',
                    {
                      className: 'flex flex-wrap items-center gap-1.5 rounded-md border p-2',
                      style: { borderColor: BORDER_STRONG, background: SURFACE_WELL },
                      children: [
                        jsx(Input, {
                          className: 'h-7 flex-1 text-[0.75rem]',
                          value: editingCol.title,
                          onChange: e => setEditingCol({ ...editingCol, title: e.target.value })
                        }),
                        jsx(Input, {
                          type: 'number',
                          min: '0',
                          className: 'h-7 w-16 text-[0.75rem]',
                          title: t('wipLimit'),
                          value: editingCol.task_limit,
                          onChange: e => setEditingCol({ ...editingCol, task_limit: e.target.value })
                        }),
                        jsx(Button, {
                          size: 'sm',
                          variant: 'default',
                          disabled: busy,
                          onClick: async () => {
                            await run(
                              `/column/${col.id}`,
                              {
                                method: 'PATCH',
                                body: {
                                  title: editingCol.title.trim(),
                                  task_limit: Number(editingCol.task_limit) || 0,
                                  description: col.description || ''
                                }
                              },
                              t('savedToast')
                            )
                            setEditingCol(null)
                          },
                          children: t('save')
                        }),
                        jsx(Button, {
                          size: 'sm',
                          variant: 'secondary',
                          onClick: () => setEditingCol(null),
                          children: t('cancel')
                        })
                      ]
                    },
                    col.id
                  )
                : jsxs(
                    'div',
                    {
                      className: 'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[0.75rem]',
                      style: { borderColor: BORDER_SUBTLE, background: SURFACE_WELL },
                      children: [
                        jsx('span', {
                          className: 'min-w-0 flex-1 truncate font-medium',
                          style: { color: 'var(--ui-text-primary)' },
                          children: col.title
                        }),
                        col.task_limit > 0
                          ? jsx('span', {
                              className: 'rounded border px-1 text-[0.625rem] tabular-nums',
                              style: { borderColor: BORDER_SUBTLE, color: 'var(--ui-text-tertiary)' },
                              children: `WIP ${col.task_limit}`
                            })
                          : null,
                        jsx('button', {
                          type: 'button',
                          title: t('moveUp'),
                          disabled: busy || idx === 0,
                          className: 'px-1 text-[0.75rem] disabled:opacity-30',
                          style: { color: 'var(--ui-text-secondary)' },
                          onClick: () =>
                            run(`/project/${projectId}/columns/position`, {
                              method: 'POST',
                              body: { column_id: col.id, position: idx }
                            }),
                          children: '↑'
                        }),
                        jsx('button', {
                          type: 'button',
                          title: t('moveDown'),
                          disabled: busy || idx === columns.length - 1,
                          className: 'px-1 text-[0.75rem] disabled:opacity-30',
                          style: { color: 'var(--ui-text-secondary)' },
                          onClick: () =>
                            run(`/project/${projectId}/columns/position`, {
                              method: 'POST',
                              body: { column_id: col.id, position: idx + 2 }
                            }),
                          children: '↓'
                        }),
                        jsx('button', {
                          type: 'button',
                          className: 'text-[0.6875rem] hover:underline',
                          style: { color: 'var(--ui-text-secondary)' },
                          onClick: () =>
                            setEditingCol({ id: col.id, title: col.title, task_limit: String(col.task_limit || 0) }),
                          children: t('edit')
                        }),
                        jsx('button', {
                          type: 'button',
                          disabled: busy,
                          className: 'text-[0.6875rem] hover:underline',
                          style: { color: 'var(--ui-text-tertiary)' },
                          onClick: () => run(`/column/${col.id}`, { method: 'DELETE' }),
                          children: t('deleteTask')
                        })
                      ]
                    },
                    col.id
                  )
            )
          }),
          jsxs('form', {
            onSubmit: async e => {
              e.preventDefault()
              if (!newColTitle.trim()) return
              await run(`/project/${projectId}/columns`, {
                method: 'POST',
                body: { title: newColTitle.trim(), task_limit: Number(newColLimit) || 0 }
              })
              setNewColTitle('')
              setNewColLimit('0')
            },
            className: 'flex items-center gap-1.5 pt-1',
            children: [
              jsx(Input, {
                className: 'h-7 flex-1 text-[0.75rem]',
                value: newColTitle,
                placeholder: t('addColumnPlaceholder'),
                onChange: e => setNewColTitle(e.target.value)
              }),
              jsx(Input, {
                type: 'number',
                min: '0',
                className: 'h-7 w-16 text-[0.75rem]',
                title: t('wipLimit'),
                placeholder: '0',
                value: newColLimit,
                onChange: e => setNewColLimit(e.target.value)
              }),
              jsx(Button, {
                type: 'submit',
                variant: 'secondary',
                size: 'sm',
                disabled: busy || !newColTitle.trim(),
                children: t('addShort')
              })
            ]
          })
        ]
      }),

      // 3. Swimlanes management
      jsxs('div', {
        className: 'flex flex-col gap-2.5 rounded-lg border p-3.5',
        style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
        children: [
          jsx('div', {
            className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
            style: { color: 'var(--ui-text-tertiary)' },
            children: `${t('swimlanesManage')} (${swimlanes.length})`
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1.5',
            children: swimlanes.map((lane, idx) =>
              editingLane && editingLane.id === lane.id
                ? jsxs(
                    'div',
                    {
                      className: 'flex items-center gap-1.5 rounded-md border p-2',
                      style: { borderColor: BORDER_STRONG, background: SURFACE_WELL },
                      children: [
                        jsx(Input, {
                          className: 'h-7 flex-1 text-[0.75rem]',
                          value: editingLane.name,
                          onChange: e => setEditingLane({ ...editingLane, name: e.target.value })
                        }),
                        jsx(Button, {
                          size: 'sm',
                          variant: 'default',
                          disabled: busy,
                          onClick: async () => {
                            await run(
                              `/swimlane/${lane.id}`,
                              {
                                method: 'PATCH',
                                body: {
                                  project_id: projectId,
                                  name: editingLane.name.trim(),
                                  description: lane.description || ''
                                }
                              },
                              t('savedToast')
                            )
                            setEditingLane(null)
                          },
                          children: t('save')
                        }),
                        jsx(Button, {
                          size: 'sm',
                          variant: 'secondary',
                          onClick: () => setEditingLane(null),
                          children: t('cancel')
                        })
                      ]
                    },
                    lane.id
                  )
                : jsxs(
                    'div',
                    {
                      className: 'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[0.75rem]',
                      style: {
                        borderColor: BORDER_SUBTLE,
                        background: SURFACE_WELL,
                        opacity: lane.is_active === false ? 0.6 : 1
                      },
                      children: [
                        jsx('span', {
                          className: 'min-w-0 flex-1 truncate font-medium',
                          style: { color: 'var(--ui-text-primary)' },
                          children: lane.name
                        }),
                        lane.is_active === false
                          ? jsx('span', {
                              className: 'text-[0.625rem]',
                              style: { color: 'var(--ui-text-tertiary)' },
                              children: t('disabled')
                            })
                          : null,
                        jsx('button', {
                          type: 'button',
                          title: t('moveUp'),
                          disabled: busy || idx === 0,
                          className: 'px-1 text-[0.75rem] disabled:opacity-30',
                          style: { color: 'var(--ui-text-secondary)' },
                          onClick: () =>
                            run(`/project/${projectId}/swimlanes/position`, {
                              method: 'POST',
                              body: { swimlane_id: lane.id, position: idx }
                            }),
                          children: '↑'
                        }),
                        jsx('button', {
                          type: 'button',
                          title: t('moveDown'),
                          disabled: busy || idx === swimlanes.length - 1,
                          className: 'px-1 text-[0.75rem] disabled:opacity-30',
                          style: { color: 'var(--ui-text-secondary)' },
                          onClick: () =>
                            run(`/project/${projectId}/swimlanes/position`, {
                              method: 'POST',
                              body: { swimlane_id: lane.id, position: idx + 2 }
                            }),
                          children: '↓'
                        }),
                        jsx('button', {
                          type: 'button',
                          disabled: busy,
                          className: 'text-[0.6875rem] hover:underline',
                          style: { color: 'var(--ui-text-secondary)' },
                          onClick: () =>
                            run(`/project/${projectId}/swimlane/${lane.id}/toggle`, {
                              method: 'POST',
                              body: { enabled: lane.is_active === false }
                            }),
                          children: lane.is_active === false ? t('enable') : t('disable')
                        }),
                        jsx('button', {
                          type: 'button',
                          className: 'text-[0.6875rem] hover:underline',
                          style: { color: 'var(--ui-text-secondary)' },
                          onClick: () => setEditingLane({ id: lane.id, name: lane.name }),
                          children: t('edit')
                        }),
                        jsx('button', {
                          type: 'button',
                          disabled: busy,
                          className: 'text-[0.6875rem] hover:underline',
                          style: { color: 'var(--ui-text-tertiary)' },
                          onClick: () => run(`/project/${projectId}/swimlane/${lane.id}`, { method: 'DELETE' }),
                          children: t('deleteTask')
                        })
                      ]
                    },
                    lane.id
                  )
            )
          }),
          jsxs('form', {
            onSubmit: async e => {
              e.preventDefault()
              if (!newLaneName.trim()) return
              await run(`/project/${projectId}/swimlanes`, {
                method: 'POST',
                body: { name: newLaneName.trim() }
              })
              setNewLaneName('')
            },
            className: 'flex items-center gap-1.5 pt-1',
            children: [
              jsx(Input, {
                className: 'h-7 flex-1 text-[0.75rem]',
                value: newLaneName,
                placeholder: t('addSwimlanePlaceholder'),
                onChange: e => setNewLaneName(e.target.value)
              }),
              jsx(Button, {
                type: 'submit',
                variant: 'secondary',
                size: 'sm',
                disabled: busy || !newLaneName.trim(),
                children: t('addShort')
              })
            ]
          })
        ]
      }),

      // 4. Categories management
      jsxs('div', {
        className: 'flex flex-col gap-2.5 rounded-lg border p-3.5',
        style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
        children: [
          jsx('div', {
            className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
            style: { color: 'var(--ui-text-tertiary)' },
            children: `${t('categoriesManage')} (${categories.length})`
          }),
          jsxs('div', {
            className: 'flex flex-col gap-1.5',
            children: categories.length
              ? categories.map(cat =>
                  editingCat && editingCat.id === cat.id
                    ? jsxs(
                        'div',
                        {
                          className: 'flex items-center gap-1.5 rounded-md border p-2',
                          style: { borderColor: BORDER_STRONG, background: SURFACE_WELL },
                          children: [
                            jsx(Input, {
                              className: 'h-7 flex-1 text-[0.75rem]',
                              value: editingCat.name,
                              onChange: e => setEditingCat({ ...editingCat, name: e.target.value })
                            }),
                            jsx(Button, {
                              size: 'sm',
                              variant: 'default',
                              disabled: busy,
                              onClick: async () => {
                                await run(
                                  `/category/${cat.id}`,
                                  { method: 'PATCH', body: { name: editingCat.name.trim() } },
                                  t('savedToast')
                                )
                                setEditingCat(null)
                              },
                              children: t('save')
                            }),
                            jsx(Button, {
                              size: 'sm',
                              variant: 'secondary',
                              onClick: () => setEditingCat(null),
                              children: t('cancel')
                            })
                          ]
                        },
                        cat.id
                      )
                    : jsxs(
                        'div',
                        {
                          className: 'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[0.75rem]',
                          style: { borderColor: BORDER_SUBTLE, background: SURFACE_WELL },
                          children: [
                            jsx('span', {
                              className: 'min-w-0 flex-1 truncate font-medium',
                              style: { color: 'var(--ui-text-primary)' },
                              children: cat.name
                            }),
                            jsx('button', {
                              type: 'button',
                              className: 'text-[0.6875rem] hover:underline',
                              style: { color: 'var(--ui-text-secondary)' },
                              onClick: () => setEditingCat({ id: cat.id, name: cat.name }),
                              children: t('edit')
                            }),
                            jsx('button', {
                              type: 'button',
                              disabled: busy,
                              className: 'text-[0.6875rem] hover:underline',
                              style: { color: 'var(--ui-text-tertiary)' },
                              onClick: () => run(`/category/${cat.id}`, { method: 'DELETE' }),
                              children: t('deleteTask')
                            })
                          ]
                        },
                        cat.id
                      )
                )
              : jsx('div', {
                  className: 'text-[0.75rem]',
                  style: { color: 'var(--ui-text-tertiary)' },
                  children: t('none')
                })
          }),
          jsxs('form', {
            onSubmit: async e => {
              e.preventDefault()
              if (!newCatName.trim()) return
              await run(`/project/${projectId}/categories`, {
                method: 'POST',
                body: { name: newCatName.trim() }
              })
              setNewCatName('')
            },
            className: 'flex items-center gap-1.5 pt-1',
            children: [
              jsx(Input, {
                className: 'h-7 flex-1 text-[0.75rem]',
                value: newCatName,
                placeholder: t('addCategoryPlaceholder'),
                onChange: e => setNewCatName(e.target.value)
              }),
              jsx(Button, {
                type: 'submit',
                variant: 'secondary',
                size: 'sm',
                disabled: busy || !newCatName.trim(),
                children: t('addShort')
              })
            ]
          })
        ]
      })
    ]
  })
}

// ── V4: interactive Kanboard-style 2-column task detail ──────────────────────

function Field({ label, value }) {
  return jsxs('div', {
    className: 'flex items-baseline justify-between gap-2 border-b py-1.5 text-[0.75rem] last:border-b-0',
    style: { borderColor: BORDER_SUBTLE },
    children: [
      jsx('span', {
        className: 'shrink-0 text-[0.6875rem]',
        style: { color: 'var(--ui-text-tertiary)' },
        children: label
      }),
      jsx('span', {
        className: 'min-w-0 truncate text-right font-medium tabular-nums',
        style: { color: 'var(--ui-text-primary)' },
        children: value || '—'
      })
    ]
  })
}

function TaskView({ task, isDark, qc, t, onDeleted, onOpenTask }) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  const [busyAction, setBusyAction] = useState(false)

  const [title, setTitle] = useState(task.title || '')
  const [description, setDescription] = useState(task.description || '')
  const [priority, setPriority] = useState(task.priority ?? 0)
  const [categoryId, setCategoryId] = useState(task.category_id || 0)
  const [ownerId, setOwnerId] = useState(task.owner_id || 0)
  const [colorId, setColorId] = useState(task.color_id || 'yellow')
  const [dateDue, setDateDue] = useState(fmtDate(task.date_due))
  const [timeEstimated, setTimeEstimated] = useState(
    task.time_estimated === null || task.time_estimated === undefined ? '' : String(task.time_estimated)
  )
  const [timeSpent, setTimeSpent] = useState(
    task.time_spent === null || task.time_spent === undefined ? '' : String(task.time_spent)
  )

  const [newSubtask, setNewSubtask] = useState('')
  const [subtaskBusy, setSubtaskBusy] = useState(false)
  const [newComment, setNewComment] = useState('')
  const [commentBusy, setCommentBusy] = useState(false)
  const [editingCommentId, setEditingCommentId] = useState(null)
  const [editingCommentText, setEditingCommentText] = useState('')

  const [newTag, setNewTag] = useState('')
  const [tagBusy, setTagBusy] = useState(false)
  const [fileBusy, setFileBusy] = useState(false)
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkTypeId, setLinkTypeId] = useState(
    (task.link_types && task.link_types[0] && task.link_types[0].id) || 1
  )
  const [oppositeTaskId, setOppositeTaskId] = useState('')
  const [extUrl, setExtUrl] = useState('')
  const [extTitle, setExtTitle] = useState('')
  const [targetProjectId, setTargetProjectId] = useState(task.project_id || 0)

  useEffect(() => {
    setTitle(task.title || '')
    setDescription(task.description || '')
    setPriority(task.priority ?? 0)
    setCategoryId(task.category_id || 0)
    setOwnerId(task.owner_id || 0)
    setColorId(task.color_id || 'yellow')
    setDateDue(fmtDate(task.date_due))
    setTimeEstimated(
      task.time_estimated === null || task.time_estimated === undefined ? '' : String(task.time_estimated)
    )
    setTimeSpent(task.time_spent === null || task.time_spent === undefined ? '' : String(task.time_spent))
    setTargetProjectId(task.project_id || 0)
    if (task.link_types && task.link_types.length) {
      setLinkTypeId(task.link_types[0].id)
    }
    setEditing(false)
    setConfirmDel(false)
  }, [task.id, task.fetched_at])

  if (task.ok === false) {
    return jsx('div', {
      className: 'text-[0.8125rem]',
      style: { color: 'var(--ui-danger)' },
      children: task.error || t('taskMissing')
    })
  }

  const cs = cardColorStyles(task.color_id, isDark)
  const subtasks = task.subtasks || []
  const comments = task.comments || []
  const tags = task.tags || []
  const availableTags = task.available_tags || []
  const files = task.files || []
  const links = task.links || []
  const linkTypes = task.link_types || []
  const externalLinks = task.external_links || []
  const projectsList = task.projects || []
  const columns = task.columns || []
  const swimlanes = task.swimlanes || []
  const categories = task.categories || []
  const users = task.users || []
  const prog = subtaskProgress(task)
  const path = [task.project_name, task.swimlane_name, task.column_name].filter(Boolean)
  const dateText = (value, days) =>
    fmtDate(value) ? `${fmtDate(value)}${days === null || days === undefined ? '' : ` (${days}${t('days')}${t('agoSuffix')})`}` : ''

  const fmtBytes = n => {
    const num = Number(n) || 0
    if (num >= 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(1)} MB`
    if (num >= 1024) return `${Math.round(num / 1024)} KB`
    return `${num} B`
  }

  const handleSaveTags = async nextTags => {
    setTagBusy(true)
    try {
      await mutate(
        `/task/${task.id}/tags`,
        { method: 'PUT', body: { project_id: task.project_id, tags: nextTags } },
        qc,
        '',
        t
      )
    } catch {
      /* toast shown */
    } finally {
      setTagBusy(false)
    }
  }

  const handleAddTag = async e => {
    if (e && e.preventDefault) e.preventDefault()
    const clean = newTag.trim()
    if (!clean) return
    if (tags.includes(clean)) {
      setNewTag('')
      return
    }
    await handleSaveTags(tags.concat([clean]))
    setNewTag('')
  }

  const handleUploadFile = async e => {
    const file = e && e.target && e.target.files && e.target.files[0]
    if (e && e.target) e.target.value = ''
    if (!file) return
    if (file.size > 8 * 1024 * 1024) {
      notifyErr(t('fileTooLarge'), t('actionFailed'))
      return
    }
    setFileBusy(true)
    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const res = String(reader.result || '')
          const idx = res.indexOf(',')
          resolve(idx >= 0 ? res.slice(idx + 1) : res)
        }
        reader.onerror = () => reject(new Error(t('actionFailed')))
        reader.readAsDataURL(file)
      })
      await mutate(
        `/task/${task.id}/files`,
        { method: 'POST', body: { project_id: task.project_id, filename: file.name, blob: b64 } },
        qc,
        t('uploadedToast'),
        t
      )
    } catch {
      /* toast shown */
    } finally {
      setFileBusy(false)
    }
  }

  const handleDownloadFile = async f => {
    setFileBusy(true)
    try {
      const res = await rest(`/file/${f.id}`)
      if (!res || res.ok === false || !res.blob) {
        notifyErr((res && res.error) || t('actionFailed'), t('actionFailed'))
        return
      }
      const bin = atob(res.blob)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
      const blob = new Blob([bytes])
      const objUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objUrl
      a.download = f.name || `file-${f.id}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000)
    } catch (err) {
      notifyErr(err, t('actionFailed'))
    } finally {
      setFileBusy(false)
    }
  }

  const handleDeleteFile = async fileId => {
    setFileBusy(true)
    try {
      await mutate(`/file/${fileId}`, { method: 'DELETE' }, qc, '', t)
    } catch {
      /* toast */
    } finally {
      setFileBusy(false)
    }
  }

  const handleAddInternalLink = async e => {
    if (e && e.preventDefault) e.preventDefault()
    const opp = Number(String(oppositeTaskId).replace(/^#/, '').trim())
    if (!opp || !linkTypeId) return
    setLinkBusy(true)
    try {
      await mutate(
        `/task/${task.id}/links`,
        { method: 'POST', body: { opposite_task_id: opp, link_id: Number(linkTypeId) } },
        qc,
        '',
        t
      )
      setOppositeTaskId('')
    } catch {
      /* toast */
    } finally {
      setLinkBusy(false)
    }
  }

  const handleAddExternalLink = async e => {
    if (e && e.preventDefault) e.preventDefault()
    const cleanUrl = extUrl.trim()
    if (!cleanUrl) return
    setLinkBusy(true)
    try {
      await mutate(
        `/task/${task.id}/external-links`,
        { method: 'POST', body: { url: cleanUrl, title: extTitle.trim() || cleanUrl } },
        qc,
        '',
        t
      )
      setExtUrl('')
      setExtTitle('')
    } catch {
      /* toast */
    } finally {
      setLinkBusy(false)
    }
  }

  const handleDuplicate = async () => {
    setBusyAction(true)
    try {
      const pid = Number(targetProjectId) || task.project_id
      const res = await mutate(
        `/task/${task.id}/duplicate`,
        { method: 'POST', body: { project_id: pid } },
        qc,
        t('duplicatedToast'),
        t
      )
      if (onOpenTask && res && res.id) onOpenTask({ id: res.id })
    } catch {
      /* toast */
    } finally {
      setBusyAction(false)
    }
  }

  const handleMoveProject = async () => {
    const pid = Number(targetProjectId)
    if (!pid || pid === task.project_id) return
    setBusyAction(true)
    try {
      await mutate(
        `/task/${task.id}/move-project`,
        { method: 'POST', body: { project_id: pid } },
        qc,
        t('movedToast'),
        t
      )
    } catch {
      /* toast */
    } finally {
      setBusyAction(false)
    }
  }

  const handleSave = async e => {
    if (e && e.preventDefault) e.preventDefault()
    if (!title.trim()) return
    setSaving(true)
    try {
      await mutate(
        `/task/${task.id}`,
        {
          method: 'PATCH',
          body: {
            title: title.trim(),
            description,
            priority: Number(priority),
            category_id: Number(categoryId) || 0,
            owner_id: Number(ownerId) || 0,
            color_id: colorId,
            date_due: dateDue,
            time_estimated: timeEstimated === '' ? 0 : Number(timeEstimated),
            time_spent: timeSpent === '' ? 0 : Number(timeSpent)
          }
        },
        qc,
        t('savedToast'),
        t
      )
      setEditing(false)
    } catch {
      /* toast shown */
    } finally {
      setSaving(false)
    }
  }

  const handleMove = async (nextColId, nextLaneId) => {
    setBusyAction(true)
    try {
      await mutate(
        `/task/${task.id}/move`,
        {
          method: 'POST',
          body: {
            project_id: task.project_id,
            column_id: Number(nextColId),
            swimlane_id: Number(nextLaneId),
            position: 1
          }
        },
        qc,
        t('movedToast'),
        t
      )
    } catch {
      /* toast shown */
    } finally {
      setBusyAction(false)
    }
  }

  const handleToggleActive = async () => {
    setBusyAction(true)
    try {
      const endpoint = task.is_active === false ? `/task/${task.id}/open` : `/task/${task.id}/close`
      const msg = task.is_active === false ? t('reopenedToast') : t('closedToast')
      await mutate(endpoint, { method: 'POST', body: {} }, qc, msg, t)
    } catch {
      /* toast shown */
    } finally {
      setBusyAction(false)
    }
  }

  const handleDelete = async () => {
    setBusyAction(true)
    try {
      await mutate(`/task/${task.id}`, { method: 'DELETE' }, qc, t('deletedToast'), t)
      if (onDeleted) onDeleted(task.project_id)
    } catch {
      /* toast shown */
    } finally {
      setBusyAction(false)
    }
  }

  const handleAddSubtask = async e => {
    if (e && e.preventDefault) e.preventDefault()
    const clean = newSubtask.trim()
    if (!clean) return
    setSubtaskBusy(true)
    try {
      await mutate(
        `/task/${task.id}/subtasks`,
        { method: 'POST', body: { title: clean, user_id: (task.me && task.me.id) || task.owner_id || 0 } },
        qc,
        '',
        t
      )
      setNewSubtask('')
    } catch {
      /* toast shown */
    } finally {
      setSubtaskBusy(false)
    }
  }

  const handleSubtaskStatus = async (st, nextStatus) => {
    setSubtaskBusy(true)
    try {
      await mutate(
        `/subtask/${st.id}`,
        { method: 'PATCH', body: { task_id: task.id, status: nextStatus } },
        qc,
        '',
        t
      )
    } catch {
      /* toast shown */
    } finally {
      setSubtaskBusy(false)
    }
  }

  const handleDeleteSubtask = async stId => {
    setSubtaskBusy(true)
    try {
      await mutate(`/subtask/${stId}`, { method: 'DELETE' }, qc, '', t)
    } catch {
      /* toast shown */
    } finally {
      setSubtaskBusy(false)
    }
  }

  const handleAddComment = async e => {
    if (e && e.preventDefault) e.preventDefault()
    const clean = newComment.trim()
    if (!clean) return
    setCommentBusy(true)
    try {
      await mutate(
        `/task/${task.id}/comments`,
        { method: 'POST', body: { content: clean, user_id: (task.me && task.me.id) || 0 } },
        qc,
        '',
        t
      )
      setNewComment('')
    } catch {
      /* toast shown */
    } finally {
      setCommentBusy(false)
    }
  }

  const handleUpdateComment = async cid => {
    const clean = editingCommentText.trim()
    if (!clean) return
    setCommentBusy(true)
    try {
      await mutate(`/comment/${cid}`, { method: 'PATCH', body: { content: clean } }, qc, t('savedToast'), t)
      setEditingCommentId(null)
      setEditingCommentText('')
    } catch {
      /* toast shown */
    } finally {
      setCommentBusy(false)
    }
  }

  const handleDeleteComment = async cid => {
    setCommentBusy(true)
    try {
      await mutate(`/comment/${cid}`, { method: 'DELETE' }, qc, '', t)
    } catch {
      /* toast shown */
    } finally {
      setCommentBusy(false)
    }
  }

  const statusLabel = status =>
    status === 2 ? t('subtaskDone') : status === 1 ? t('subtaskDoing') : t('subtaskTodo')

  return jsxs('div', {
    className: 'flex flex-col gap-3',
    children: [
      // Colored Kanboard task banner header
      jsxs('div', {
        className: 'flex flex-wrap items-start gap-2 rounded-lg border px-4 py-3',
        style: {
          background: cs.background,
          borderColor: cs.borderColor,
          borderLeft: `4px solid ${cs.accent}`
        },
        children: [
          jsxs('div', {
            className: 'flex min-w-0 flex-1 flex-col gap-1',
            children: [
              jsxs('div', {
                className: 'flex flex-wrap items-baseline gap-2',
                children: [
                  jsx('span', {
                    className: 'shrink-0 text-sm font-bold tabular-nums',
                    style: { color: cs.textSecondary },
                    children: `#${task.id}`
                  }),
                  jsx('span', {
                    className: 'min-w-0 break-words text-base font-semibold',
                    style: { color: cs.textPrimary },
                    children: task.title
                  }),
                  task.is_active === false ? jsx(Badge, { children: t('closedTag') }) : null,
                  task.is_overdue ? jsx(OverdueChip, { t }) : null
                ]
              }),
              path.length
                ? jsx('div', {
                    className: 'text-[0.6875rem]',
                    style: { color: cs.textMuted },
                    children: path.join(' > ')
                  })
                : null
            ]
          }),
          jsxs('div', {
            className: 'flex flex-wrap items-center gap-1.5',
            children: [
              jsx(Button, {
                variant: editing ? 'default' : 'secondary',
                size: 'sm',
                disabled: busyAction,
                onClick: () => setEditing(v => !v),
                children: editing ? t('cancel') : t('edit')
              }),
              jsx(Button, {
                variant: 'secondary',
                size: 'sm',
                disabled: busyAction,
                onClick: handleToggleActive,
                children: task.is_active === false ? t('reopenTask') : t('closeTask')
              }),
              confirmDel
                ? jsxs('span', {
                    className: 'inline-flex items-center gap-1',
                    children: [
                      jsx(Button, {
                        variant: 'secondary',
                        size: 'sm',
                        disabled: busyAction,
                        style: { color: 'var(--ui-danger)' },
                        onClick: handleDelete,
                        children: t('confirmDelete')
                      }),
                      jsx(Button, {
                        variant: 'secondary',
                        size: 'sm',
                        disabled: busyAction,
                        onClick: () => setConfirmDel(false),
                        children: t('cancel')
                      })
                    ]
                  })
                : jsx(Button, {
                    variant: 'secondary',
                    size: 'sm',
                    disabled: busyAction,
                    onClick: () => setConfirmDel(true),
                    children: t('deleteTask')
                  }),
              jsx(Button, {
                variant: 'secondary',
                size: 'sm',
                onClick: () => openExternalUrl(task.url),
                children: t('openInKanboard')
              })
            ]
          })
        ]
      }),

      // 2-column Kanboard layout: Left main (edit/description/subtasks/comments) + Right summary panel
      jsxs('div', {
        className: 'grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(240px,1fr)]',
        children: [
          // Left column
          jsxs('div', {
            className: 'flex min-w-0 flex-col gap-3',
            children: [
              editing
                ? jsxs('form', {
                    onSubmit: handleSave,
                    className: 'flex flex-col gap-3 rounded-lg border p-3.5',
                    style: { borderColor: BORDER_STRONG, background: SURFACE_PANEL },
                    children: [
                      jsxs('div', {
                        className: 'flex flex-col gap-1',
                        children: [
                          jsx('label', {
                            className: 'text-[0.6875rem] font-medium',
                            style: { color: 'var(--ui-text-secondary)' },
                            children: t('taskTitle')
                          }),
                          jsx(Input, { value: title, onChange: e => setTitle(e.target.value) })
                        ]
                      }),
                      jsxs('div', {
                        className: 'grid grid-cols-2 gap-2.5 md:grid-cols-3',
                        children: [
                          jsxs('div', {
                            className: 'flex flex-col gap-1',
                            children: [
                              jsx('label', {
                                className: 'text-[0.6875rem] font-medium',
                                style: { color: 'var(--ui-text-secondary)' },
                                children: t('priority')
                              }),
                              jsx('select', {
                                className: SELECT_CLASS,
                                style: selectStyle(),
                                value: priority,
                                onChange: e => setPriority(Number(e.target.value)),
                                children: [0, 1, 2, 3].map(p =>
                                  jsx('option', { value: p, children: PRIORITY[p] }, p)
                                )
                              })
                            ]
                          }),
                          jsxs('div', {
                            className: 'flex flex-col gap-1',
                            children: [
                              jsx('label', {
                                className: 'text-[0.6875rem] font-medium',
                                style: { color: 'var(--ui-text-secondary)' },
                                children: t('category')
                              }),
                              jsx('select', {
                                className: SELECT_CLASS,
                                style: selectStyle(),
                                value: categoryId,
                                onChange: e => setCategoryId(Number(e.target.value)),
                                children: [jsx('option', { value: 0, children: t('noCategory') }, 'none')].concat(
                                  categories.map(c => jsx('option', { value: c.id, children: c.name }, c.id))
                                )
                              })
                            ]
                          }),
                          jsxs('div', {
                            className: 'flex flex-col gap-1',
                            children: [
                              jsx('label', {
                                className: 'text-[0.6875rem] font-medium',
                                style: { color: 'var(--ui-text-secondary)' },
                                children: t('assignee')
                              }),
                              jsx('select', {
                                className: SELECT_CLASS,
                                style: selectStyle(),
                                value: ownerId,
                                onChange: e => setOwnerId(Number(e.target.value)),
                                children: [jsx('option', { value: 0, children: t('unassigned') }, 'none')].concat(
                                  users.map(u => jsx('option', { value: u.id, children: u.name }, u.id))
                                )
                              })
                            ]
                          }),
                          jsxs('div', {
                            className: 'flex flex-col gap-1',
                            children: [
                              jsx('label', {
                                className: 'text-[0.6875rem] font-medium',
                                style: { color: 'var(--ui-text-secondary)' },
                                children: t('due')
                              }),
                              jsx(Input, { type: 'date', value: dateDue, onChange: e => setDateDue(e.target.value) })
                            ]
                          }),
                          jsxs('div', {
                            className: 'flex flex-col gap-1',
                            children: [
                              jsx('label', {
                                className: 'text-[0.6875rem] font-medium',
                                style: { color: 'var(--ui-text-secondary)' },
                                children: t('estimated')
                              }),
                              jsx(Input, {
                                type: 'number',
                                step: '0.5',
                                min: '0',
                                value: timeEstimated,
                                onChange: e => setTimeEstimated(e.target.value)
                              })
                            ]
                          }),
                          jsxs('div', {
                            className: 'flex flex-col gap-1',
                            children: [
                              jsx('label', {
                                className: 'text-[0.6875rem] font-medium',
                                style: { color: 'var(--ui-text-secondary)' },
                                children: t('spent')
                              }),
                              jsx(Input, {
                                type: 'number',
                                step: '0.5',
                                min: '0',
                                value: timeSpent,
                                onChange: e => setTimeSpent(e.target.value)
                              })
                            ]
                          })
                        ]
                      }),
                      jsxs('div', {
                        className: 'flex flex-col gap-1.5',
                        children: [
                          jsx('label', {
                            className: 'text-[0.6875rem] font-medium',
                            style: { color: 'var(--ui-text-secondary)' },
                            children: t('color')
                          }),
                          jsx(ColorPicker, { value: colorId, onChange: setColorId })
                        ]
                      }),
                      jsxs('div', {
                        className: 'flex flex-col gap-1',
                        children: [
                          jsx('label', {
                            className: 'text-[0.6875rem] font-medium',
                            style: { color: 'var(--ui-text-secondary)' },
                            children: t('description')
                          }),
                          jsx(Textarea, {
                            rows: 6,
                            value: description,
                            placeholder: t('descPlaceholder'),
                            onChange: e => setDescription(e.target.value)
                          })
                        ]
                      }),
                      jsxs('div', {
                        className: 'flex justify-end gap-2',
                        children: [
                          jsx(Button, {
                            type: 'button',
                            variant: 'secondary',
                            size: 'sm',
                            disabled: saving,
                            onClick: () => setEditing(false),
                            children: t('cancel')
                          }),
                          jsx(Button, {
                            type: 'submit',
                            variant: 'default',
                            size: 'sm',
                            disabled: saving,
                            children: saving ? t('saving') : t('save')
                          })
                        ]
                      })
                    ]
                  })
                : jsxs('div', {
                    className: 'flex flex-col gap-1.5 rounded-lg border p-3.5',
                    style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                    children: [
                      jsx('div', {
                        className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: t('description')
                      }),
                      task.description
                        ? jsx('div', {
                            className:
                              'whitespace-pre-wrap break-words rounded-md px-3 py-2.5 text-[0.8125rem] leading-relaxed',
                            style: { background: SURFACE_WELL, color: 'var(--ui-text-primary)' },
                            children: task.description
                          })
                        : jsx('div', {
                            className: 'text-[0.75rem]',
                            style: { color: 'var(--ui-text-tertiary)' },
                            children: t('noDescription')
                          })
                    ]
                  }),

              // Interactive Subtasks
              jsxs('div', {
                className: 'flex flex-col gap-2 rounded-lg border p-3.5',
                style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                children: [
                  jsxs('div', {
                    className: 'flex items-center justify-between gap-2',
                    children: [
                      jsx('div', {
                        className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: `${t('subtasks')} (${task.nb_completed_subtasks || 0}/${task.nb_subtasks || subtasks.length})`
                      }),
                      prog
                        ? jsx('span', {
                            className: 'text-[0.6875rem] tabular-nums',
                            style: { color: 'var(--ui-text-tertiary)' },
                            children: `${prog.pct}%`
                          })
                        : null
                    ]
                  }),
                  prog
                    ? jsx('div', {
                        className: 'h-1.5 w-full overflow-hidden rounded-full',
                        style: { background: 'var(--ui-bg-quaternary)' },
                        children: jsx('div', {
                          className: 'h-full transition-all',
                          style: { width: `${prog.pct}%`, background: 'rgb(74, 227, 113)' }
                        })
                      })
                    : null,
                  subtasks.length
                    ? jsx('div', {
                        className: 'flex flex-col gap-1',
                        children: subtasks.map(st =>
                          jsxs(
                            'div',
                            {
                              className:
                                'flex items-center gap-2 rounded-md px-2 py-1 text-[0.75rem] hover:bg-(--ui-control-hover-background)',
                              children: [
                                jsx('input', {
                                  type: 'checkbox',
                                  checked: st.status === 2,
                                  disabled: subtaskBusy,
                                  onChange: () => handleSubtaskStatus(st, st.status === 2 ? 0 : 2)
                                }),
                                jsx('span', {
                                  className: 'min-w-0 flex-1 break-words',
                                  style: {
                                    color: st.status === 2 ? 'var(--ui-text-tertiary)' : 'var(--ui-text-primary)',
                                    textDecoration: st.status === 2 ? 'line-through' : 'none'
                                  },
                                  children: st.title
                                }),
                                jsx('button', {
                                  type: 'button',
                                  disabled: subtaskBusy,
                                  className: 'shrink-0 rounded border px-1.5 py-0.5 text-[0.625rem]',
                                  style: {
                                    borderColor: BORDER_STRONG,
                                    color:
                                      st.status === 2
                                        ? 'var(--ui-green)'
                                        : st.status === 1
                                          ? 'rgb(168, 207, 255)'
                                          : 'var(--ui-text-tertiary)'
                                  },
                                  onClick: () => handleSubtaskStatus(st, (st.status + 1) % 3),
                                  children: statusLabel(st.status)
                                }),
                                jsx('button', {
                                  type: 'button',
                                  title: t('deleteTask'),
                                  disabled: subtaskBusy,
                                  className: 'shrink-0 rounded px-1 text-[0.6875rem] hover:bg-(--ui-bg-quaternary)',
                                  style: { color: 'var(--ui-text-quaternary)' },
                                  onClick: () => handleDeleteSubtask(st.id),
                                  children: '✕'
                                })
                              ]
                            },
                            st.id
                          )
                        )
                      })
                    : null,
                  jsxs('form', {
                    onSubmit: handleAddSubtask,
                    className: 'flex items-center gap-2 pt-1',
                    children: [
                      jsx(Input, {
                        className: 'h-7 flex-1 text-[0.75rem]',
                        value: newSubtask,
                        disabled: subtaskBusy,
                        placeholder: t('addSubtaskPlaceholder'),
                        onChange: e => setNewSubtask(e.target.value)
                      }),
                      jsx(Button, {
                        type: 'submit',
                        variant: 'secondary',
                        size: 'sm',
                        disabled: subtaskBusy || !newSubtask.trim(),
                        children: t('addSubtask')
                      })
                    ]
                  })
                ]
              }),

              // Attachments / Files
              jsxs('div', {
                className: 'flex flex-col gap-2 rounded-lg border p-3.5',
                style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                children: [
                  jsxs('div', {
                    className: 'flex items-center justify-between gap-2',
                    children: [
                      jsx('div', {
                        className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: `${t('attachments')} (${files.length})`
                      }),
                      jsxs('label', {
                        className: cn(
                          'cursor-pointer rounded-md border px-2 py-0.5 text-[0.6875rem] transition-colors',
                          'hover:bg-(--ui-control-hover-background)'
                        ),
                        style: {
                          borderColor: BORDER_STRONG,
                          background: SURFACE_WELL,
                          color: 'var(--ui-text-primary)',
                          opacity: fileBusy ? 0.5 : 1
                        },
                        children: [
                          fileBusy ? t('uploading') : t('uploadFile'),
                          jsx('input', {
                            type: 'file',
                            className: 'hidden',
                            disabled: fileBusy,
                            onChange: handleUploadFile
                          })
                        ]
                      })
                    ]
                  }),
                  files.length
                    ? jsxs('div', {
                        className: 'flex flex-col gap-1',
                        children: files.map(f =>
                          jsxs(
                            'div',
                            {
                              className: 'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[0.75rem]',
                              style: { borderColor: BORDER_SUBTLE, background: SURFACE_WELL },
                              children: [
                                jsx('span', { children: f.is_image ? '🖼️' : '📎' }),
                                jsx('span', {
                                  className: 'min-w-0 flex-1 truncate font-medium',
                                  style: { color: 'var(--ui-text-primary)' },
                                  children: f.name
                                }),
                                jsx('span', {
                                  className: 'text-[0.625rem] tabular-nums',
                                  style: { color: 'var(--ui-text-tertiary)' },
                                  children: fmtBytes(f.size)
                                }),
                                jsx('button', {
                                  type: 'button',
                                  disabled: fileBusy,
                                  className: 'text-[0.6875rem] hover:underline',
                                  style: { color: 'var(--ui-accent)' },
                                  onClick: () => handleDownloadFile(f),
                                  children: t('download')
                                }),
                                jsx('button', {
                                  type: 'button',
                                  disabled: fileBusy,
                                  className: 'text-[0.6875rem] hover:underline',
                                  style: { color: 'var(--ui-text-tertiary)' },
                                  onClick: () => handleDeleteFile(f.id),
                                  children: t('deleteTask')
                                })
                              ]
                            },
                            f.id
                          )
                        )
                      })
                    : jsx('div', {
                        className: 'text-[0.75rem]',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: t('noAttachments')
                      })
                ]
              }),

              // Internal & External Links
              jsxs('div', {
                className: 'flex flex-col gap-3 rounded-lg border p-3.5',
                style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                children: [
                  // Internal links
                  jsxs('div', {
                    className: 'flex flex-col gap-1.5',
                    children: [
                      jsx('div', {
                        className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: `${t('internalLinks')} (${links.length})`
                      }),
                      links.length
                        ? links.map(l =>
                            jsxs(
                              'div',
                              {
                                className: 'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[0.75rem]',
                                style: { borderColor: BORDER_SUBTLE, background: SURFACE_WELL },
                                children: [
                                  jsx('span', {
                                    className: 'shrink-0 rounded border px-1.5 py-0.5 text-[0.625rem]',
                                    style: { borderColor: BORDER_SUBTLE, color: 'var(--ui-text-secondary)' },
                                    children: l.label
                                  }),
                                  jsx('button', {
                                    type: 'button',
                                    className: 'min-w-0 flex-1 truncate text-left font-medium hover:underline',
                                    style: {
                                      color: 'var(--ui-text-primary)',
                                      textDecoration: l.is_active === false ? 'line-through' : 'none'
                                    },
                                    onClick: () => onOpenTask && onOpenTask({ id: l.opposite_task_id }),
                                    children: `#${l.opposite_task_id} ${l.title}`
                                  }),
                                  jsx('button', {
                                    type: 'button',
                                    disabled: linkBusy,
                                    className: 'text-[0.6875rem] hover:underline',
                                    style: { color: 'var(--ui-text-tertiary)' },
                                    onClick: async () => {
                                      setLinkBusy(true)
                                      try {
                                        await mutate(`/task-link/${l.id}`, { method: 'DELETE' }, qc, '', t)
                                      } catch {
                                        /* toast */
                                      } finally {
                                        setLinkBusy(false)
                                      }
                                    },
                                    children: t('deleteTask')
                                  })
                                ]
                              },
                              l.id
                            )
                          )
                        : jsx('div', {
                            className: 'text-[0.75rem]',
                            style: { color: 'var(--ui-text-tertiary)' },
                            children: t('noLinks')
                          }),
                      linkTypes.length
                        ? jsxs('form', {
                            onSubmit: handleAddInternalLink,
                            className: 'flex flex-wrap items-center gap-1.5 pt-0.5',
                            children: [
                              jsx('select', {
                                className: SELECT_CLASS,
                                style: selectStyle(),
                                value: linkTypeId,
                                onChange: e => setLinkTypeId(Number(e.target.value)),
                                children: linkTypes.map(lt =>
                                  jsx('option', { value: lt.id, children: lt.label }, lt.id)
                                )
                              }),
                              jsx(Input, {
                                className: 'h-7 w-28 text-[0.75rem]',
                                value: oppositeTaskId,
                                placeholder: t('targetTaskIdPlaceholder'),
                                onChange: e => setOppositeTaskId(e.target.value)
                              }),
                              jsx(Button, {
                                type: 'submit',
                                variant: 'secondary',
                                size: 'sm',
                                disabled: linkBusy || !oppositeTaskId.trim(),
                                children: t('addLink')
                              })
                            ]
                          })
                        : null
                    ]
                  }),

                  // External links
                  jsxs('div', {
                    className: 'flex flex-col gap-1.5 border-t pt-2.5',
                    style: { borderColor: BORDER_SUBTLE },
                    children: [
                      jsx('div', {
                        className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: `${t('externalLinks')} (${externalLinks.length})`
                      }),
                      externalLinks.length
                        ? externalLinks.map(el =>
                            jsxs(
                              'div',
                              {
                                className: 'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[0.75rem]',
                                style: { borderColor: BORDER_SUBTLE, background: SURFACE_WELL },
                                children: [
                                  jsx('span', { children: '🔗' }),
                                  jsx('button', {
                                    type: 'button',
                                    className: 'min-w-0 flex-1 truncate text-left font-medium hover:underline',
                                    style: { color: 'var(--ui-accent)' },
                                    onClick: () => openExternalUrl(el.url),
                                    children: el.title || el.url
                                  }),
                                  jsx('button', {
                                    type: 'button',
                                    disabled: linkBusy,
                                    className: 'text-[0.6875rem] hover:underline',
                                    style: { color: 'var(--ui-text-tertiary)' },
                                    onClick: async () => {
                                      setLinkBusy(true)
                                      try {
                                        await mutate(`/task/${task.id}/external-link/${el.id}`, { method: 'DELETE' }, qc, '', t)
                                      } catch {
                                        /* toast */
                                      } finally {
                                        setLinkBusy(false)
                                      }
                                    },
                                    children: t('deleteTask')
                                  })
                                ]
                              },
                              el.id
                            )
                          )
                        : null,
                      jsxs('form', {
                        onSubmit: handleAddExternalLink,
                        className: 'flex flex-wrap items-center gap-1.5 pt-0.5',
                        children: [
                          jsx(Input, {
                            className: 'h-7 min-w-[160px] flex-1 text-[0.75rem]',
                            value: extUrl,
                            placeholder: t('urlPlaceholder'),
                            onChange: e => setExtUrl(e.target.value)
                          }),
                          jsx(Input, {
                            className: 'h-7 w-36 text-[0.75rem]',
                            value: extTitle,
                            placeholder: t('linkTitlePlaceholder'),
                            onChange: e => setExtTitle(e.target.value)
                          }),
                          jsx(Button, {
                            type: 'submit',
                            variant: 'secondary',
                            size: 'sm',
                            disabled: linkBusy || !extUrl.trim(),
                            children: t('addExtLink')
                          })
                        ]
                      })
                    ]
                  })
                ]
              }),

              // Interactive Comments
              jsxs('div', {
                className: 'flex flex-col gap-2 rounded-lg border p-3.5',
                style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                children: [
                  jsx('div', {
                    className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                    style: { color: 'var(--ui-text-tertiary)' },
                    children: `${t('comments')} (${comments.length})`
                  }),
                  comments.length
                    ? comments.map(c =>
                        jsxs(
                          'div',
                          {
                            className: 'rounded-md border px-3 py-2',
                            style: { borderColor: BORDER_SUBTLE, background: SURFACE_WELL },
                            children: [
                              jsxs('div', {
                                className: 'flex items-center gap-2 text-[0.625rem]',
                                style: { color: 'var(--ui-text-tertiary)' },
                                children: [
                                  jsx('span', {
                                    className: 'font-semibold',
                                    style: { color: 'var(--ui-text-secondary)' },
                                    children: c.user_name || t('unassigned')
                                  }),
                                  jsx('span', { children: fmtDate(c.date_creation) }),
                                  jsxs('span', {
                                    className: 'ml-auto flex items-center gap-1.5',
                                    children: [
                                      jsx('button', {
                                        type: 'button',
                                        className: 'hover:underline',
                                        style: { color: 'var(--ui-text-tertiary)' },
                                        onClick: () => {
                                          setEditingCommentId(c.id)
                                          setEditingCommentText(c.text || '')
                                        },
                                        children: t('edit')
                                      }),
                                      jsx('button', {
                                        type: 'button',
                                        disabled: commentBusy,
                                        className: 'hover:underline',
                                        style: { color: 'var(--ui-text-quaternary)' },
                                        onClick: () => handleDeleteComment(c.id),
                                        children: t('deleteTask')
                                      })
                                    ]
                                  })
                                ]
                              }),
                              editingCommentId === c.id
                                ? jsxs('div', {
                                    className: 'mt-1.5 flex flex-col gap-1.5',
                                    children: [
                                      jsx(Textarea, {
                                        rows: 3,
                                        value: editingCommentText,
                                        onChange: e => setEditingCommentText(e.target.value)
                                      }),
                                      jsxs('div', {
                                        className: 'flex justify-end gap-1.5',
                                        children: [
                                          jsx(Button, {
                                            type: 'button',
                                            variant: 'secondary',
                                            size: 'sm',
                                            onClick: () => setEditingCommentId(null),
                                            children: t('cancel')
                                          }),
                                          jsx(Button, {
                                            type: 'button',
                                            variant: 'default',
                                            size: 'sm',
                                            disabled: commentBusy,
                                            onClick: () => handleUpdateComment(c.id),
                                            children: t('save')
                                          })
                                        ]
                                      })
                                    ]
                                  })
                                : jsx('div', {
                                    className: 'mt-1 whitespace-pre-wrap break-words text-[0.75rem] leading-relaxed',
                                    style: { color: 'var(--ui-text-primary)' },
                                    children: c.text
                                  })
                            ]
                          },
                          c.id
                        )
                      )
                    : jsx('div', {
                        className: 'text-[0.75rem]',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: t('noComments')
                      }),
                  jsxs('form', {
                    onSubmit: handleAddComment,
                    className: 'flex flex-col gap-2 pt-1',
                    children: [
                      jsx(Textarea, {
                        rows: 2,
                        value: newComment,
                        disabled: commentBusy,
                        placeholder: t('addCommentPlaceholder'),
                        onChange: e => setNewComment(e.target.value),
                        onKeyDown: e => {
                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            void handleAddComment(e)
                          }
                        }
                      }),
                      jsx('div', {
                        className: 'flex justify-end',
                        children: jsx(Button, {
                          type: 'submit',
                          variant: 'secondary',
                          size: 'sm',
                          disabled: commentBusy || !newComment.trim(),
                          children: commentBusy ? t('posting') : t('postComment')
                        })
                      })
                    ]
                  })
                ]
              })
            ]
          }),

          // Right summary sidebar (Kanboard-style)
          jsxs('div', {
            className: 'flex flex-col gap-3',
            children: [
              jsxs('div', {
                className: 'flex flex-col gap-2.5 rounded-lg border p-3.5',
                style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                children: [
                  jsx('div', {
                    className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                    style: { color: 'var(--ui-text-tertiary)' },
                    children: t('summary')
                  }),
                  swimlanes.length
                    ? jsxs('label', {
                        className: 'flex flex-col gap-1 text-[0.6875rem]',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: [
                          jsx('span', { children: t('swimlane') }),
                          jsx('select', {
                            className: SELECT_CLASS + ' w-full',
                            style: selectStyle(),
                            disabled: busyAction,
                            value: task.swimlane_id || (swimlanes[0] && swimlanes[0].id) || 0,
                            onChange: e => handleMove(task.column_id, Number(e.target.value)),
                            children: swimlanes.map(l => jsx('option', { value: l.id, children: l.name }, l.id))
                          })
                        ]
                      })
                    : null,
                  columns.length
                    ? jsxs('label', {
                        className: 'flex flex-col gap-1 text-[0.6875rem]',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: [
                          jsx('span', { children: t('column') }),
                          jsx('select', {
                            className: SELECT_CLASS + ' w-full',
                            style: selectStyle(),
                            disabled: busyAction,
                            value: task.column_id || (columns[0] && columns[0].id) || 0,
                            onChange: e => handleMove(Number(e.target.value), task.swimlane_id),
                            children: columns.map(c => jsx('option', { value: c.id, children: c.title }, c.id))
                          })
                        ]
                      })
                    : null,
                  jsxs('div', {
                    className: 'mt-1 flex flex-col',
                    children: [
                      jsx(Field, { label: t('priority'), value: prioLabel(task) }),
                      jsx(Field, { label: t('category'), value: task.category_name || t('noCategory') }),
                      jsx(Field, { label: t('assignee'), value: task.owner_name || t('unassigned') }),
                      jsx(Field, { label: t('color'), value: kbColorEntry(task.color_id).label }),
                      jsx(Field, { label: t('created'), value: dateText(task.date_creation, task.age_days) }),
                      jsx(Field, { label: t('moved'), value: dateText(task.date_moved, task.column_age_days) }),
                      jsx(Field, { label: t('started'), value: fmtDate(task.date_started) }),
                      jsx(Field, { label: t('due'), value: fmtDate(task.date_due) }),
                      jsx(Field, {
                        label: t('estimated'),
                        value:
                          task.time_estimated === null || task.time_estimated === undefined
                            ? '—'
                            : `${task.time_estimated}h`
                      }),
                      jsx(Field, {
                        label: t('spent'),
                        value:
                          task.time_spent === null || task.time_spent === undefined ? '—' : `${task.time_spent}h`
                      })
                    ]
                  })
                ]
              }),

              // Tags editor
              jsxs('div', {
                className: 'flex flex-col gap-2 rounded-lg border p-3.5',
                style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                children: [
                  jsx('div', {
                    className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                    style: { color: 'var(--ui-text-tertiary)' },
                    children: `${t('tags')} (${tags.length})`
                  }),
                  tags.length
                    ? jsxs('div', {
                        className: 'flex flex-wrap gap-1.5',
                        children: tags.map(tg =>
                          jsxs(
                            'span',
                            {
                              className: 'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem]',
                              style: {
                                borderColor: BORDER_STRONG,
                                background: SURFACE_WELL,
                                color: 'var(--ui-text-primary)'
                              },
                              children: [
                                tg,
                                jsx('button', {
                                  type: 'button',
                                  disabled: tagBusy,
                                  className: 'ml-0.5 text-[0.75rem] leading-none hover:opacity-70',
                                  style: { color: 'var(--ui-text-tertiary)' },
                                  onClick: () => handleSaveTags(tags.filter(x => x !== tg)),
                                  children: '×'
                                })
                              ]
                            },
                            tg
                          )
                        )
                      })
                    : jsx('div', {
                        className: 'text-[0.75rem]',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: t('none')
                      }),
                  jsxs('form', {
                    onSubmit: handleAddTag,
                    className: 'flex items-center gap-1.5',
                    children: [
                      jsx(Input, {
                        className: 'h-7 flex-1 text-[0.75rem]',
                        list: `kb-tags-${task.id}`,
                        value: newTag,
                        disabled: tagBusy,
                        placeholder: t('addTagPlaceholder'),
                        onChange: e => setNewTag(e.target.value)
                      }),
                      jsx('datalist', {
                        id: `kb-tags-${task.id}`,
                        children: availableTags
                          .filter(x => !tags.includes(x))
                          .map(x => jsx('option', { value: x }, x))
                      }),
                      jsx(Button, {
                        type: 'submit',
                        variant: 'secondary',
                        size: 'sm',
                        disabled: tagBusy || !newTag.trim(),
                        children: t('addShort')
                      })
                    ]
                  })
                ]
              }),

              // Duplicate / Move to Project
              projectsList.length
                ? jsxs('div', {
                    className: 'flex flex-col gap-2 rounded-lg border p-3.5',
                    style: { borderColor: BORDER_SUBTLE, background: SURFACE_PANEL },
                    children: [
                      jsx('div', {
                        className: 'text-[0.6875rem] font-semibold uppercase tracking-wide',
                        style: { color: 'var(--ui-text-tertiary)' },
                        children: t('targetProject')
                      }),
                      jsx('select', {
                        className: SELECT_CLASS + ' w-full',
                        style: selectStyle(),
                        disabled: busyAction,
                        value: targetProjectId,
                        onChange: e => setTargetProjectId(Number(e.target.value)),
                        children: projectsList.map(p =>
                          jsx('option', { value: p.id, children: `#${p.id} ${p.name}` }, p.id)
                        )
                      }),
                      jsxs('div', {
                        className: 'flex flex-wrap gap-1.5',
                        children: [
                          jsx(Button, {
                            type: 'button',
                            variant: 'secondary',
                            size: 'sm',
                            disabled: busyAction,
                            onClick: handleDuplicate,
                            children:
                              Number(targetProjectId) && Number(targetProjectId) !== task.project_id
                                ? t('duplicateToProject')
                                : t('duplicateTask')
                          }),
                          jsx(Button, {
                            type: 'button',
                            variant: 'secondary',
                            size: 'sm',
                            disabled: busyAction || !targetProjectId || Number(targetProjectId) === task.project_id,
                            onClick: handleMoveProject,
                            children: t('moveToProject')
                          })
                        ]
                      })
                    ]
                  })
                : null
            ]
          })
        ]
      })
    ]
  })
}

// ── page shell (independent full-screen panel) ───────────────────────────────

function KanboardPage() {
  const rawT = usePluginI18n(ID)
  const t = (key, vars) => {
    const val = typeof rawT === 'function' ? rawT(key, vars) : ''
    return val && val !== key ? val : (EN[key] || key)
  }
  const qc = useQueryClient()
  const isDark = useIsDarkMode()

  const [route, setRoute] = useState({ view: 'overview' })
  const [history, setHistory] = useState([])
  const [createCtx, setCreateCtx] = useState(null)
  const [createProjectOpen, setCreateProjectOpen] = useState(false)

  const boardQuery = useQuery({
    queryKey: ['kanboard', 'board'],
    queryFn: () => rest('/board'),
    refetchInterval: 60_000,
    staleTime: 30_000
  })

  const boardDetailQuery = useQuery({
    queryKey: ['kanboard', 'board', route.projectId],
    queryFn: () => rest(`/board/${route.projectId}`),
    enabled: route.view === 'board' && Boolean(route.projectId),
    staleTime: 30_000
  })

  const taskQuery = useQuery({
    queryKey: ['kanboard', 'task', route.taskId],
    queryFn: () => rest(`/task/${route.taskId}`),
    enabled: route.view === 'task' && Boolean(route.taskId),
    staleTime: 30_000
  })

  const go = next => {
    if (
      next.view !== route.view ||
      next.projectId !== route.projectId ||
      next.taskId !== route.taskId ||
      next.query !== route.query
    ) {
      setHistory(prev =>
        prev.concat([
          {
            view: route.view,
            projectId: route.projectId,
            taskId: route.taskId,
            tab: route.tab,
            query: route.query
          }
        ])
      )
    }
    if (next.view === 'board' && next.projectId) saveLastProject(next.projectId)
    setRoute(next)
  }

  const back = () => {
    const prev = history.length ? history[history.length - 1] : { view: 'overview' }
    setHistory(h => h.slice(0, -1))
    setRoute(prev)
  }

  const openBoard = project => go({ view: 'board', projectId: project.id, tab: 'board' })
  const openTask = row => go({ view: 'task', taskId: row.id })
  const openProjects = () => go({ view: 'projects' })
  const openSearch = (q = '', pid = 0) => go({ view: 'search', query: String(q || ''), projectId: Number(pid) || 0 })

  const onRefresh = () => {
    qc.invalidateQueries({ queryKey: ['kanboard'] })
    qc.fetchQuery({
      queryKey: ['kanboard', 'board'],
      queryFn: () => rest('/board?refresh=1')
    })
  }

  const data = boardQuery.data

  if (boardQuery.isLoading && !data) {
    return jsxs('div', {
      className: 'flex h-full items-center justify-center gap-2 text-sm',
      style: { color: 'var(--ui-text-tertiary)' },
      children: [jsx(GlyphSpinner, {}), t('loading')]
    })
  }

  if (boardQuery.isError || !data || data.ok === false) {
    const errMsg =
      (boardQuery.error && (boardQuery.error.message || String(boardQuery.error))) ||
      (data && data.error) ||
      t('notConfiguredBody')
    return jsxs('div', {
      className: 'flex h-full flex-col items-center justify-center gap-3 p-6',
      children: [
        jsx(EmptyState, {
          title: t('notConfiguredTitle'),
          description: errMsg
        }),
        jsx(Button, {
          variant: 'secondary',
          size: 'sm',
          onClick: onRefresh,
          children: t('retry')
        })
      ]
    })
  }

  const projects = data.projects || []
  const detail = boardDetailQuery.data
  const task = taskQuery.data
  const baseUrl = String(data.url || '').replace(/\/+$/, '')

  const activeProjectId =
    route.view === 'board'
      ? route.projectId
      : route.view === 'task' && task && task.project_id
        ? task.project_id
        : 0

  const switcherValue =
    route.view === 'board'
      ? `board:${route.projectId}`
      : route.view === 'projects'
        ? 'projects'
        : route.view === 'search'
          ? 'search'
          : route.view === 'overview'
            ? 'overview'
            : activeProjectId
              ? `board:${activeProjectId}`
              : 'overview'

  const crumbs = [
    jsx(
      'button',
      {
        type: 'button',
        className: 'text-[0.6875rem] underline-offset-2 hover:underline',
        style: { color: route.view === 'overview' ? 'var(--ui-text-primary)' : 'var(--ui-text-tertiary)' },
        onClick: () => {
          if (route.view !== 'overview') go({ view: 'overview' })
        },
        children: t('overview')
      },
      'ov'
    )
  ]
  if (route.view === 'search') {
    crumbs.push(jsx('span', { style: { color: 'var(--ui-text-quaternary)' }, children: '›' }, 's-sr'))
    crumbs.push(jsx('span', { style: { color: 'var(--ui-text-primary)' }, children: t('searchBtn') }, 'sr'))
  } else {
    crumbs.push(jsx('span', { style: { color: 'var(--ui-text-quaternary)' }, children: '›' }, 's1'))
    crumbs.push(
      jsx(
        'button',
        {
          type: 'button',
          className: 'text-[0.6875rem] underline-offset-2 hover:underline',
          style: { color: route.view === 'projects' ? 'var(--ui-text-primary)' : 'var(--ui-text-tertiary)' },
          onClick: () => {
            if (route.view !== 'projects') go({ view: 'projects' })
          },
          children: t('projectList')
        },
        'pr'
      )
    )
  }
  if (route.view === 'board' || route.view === 'task') {
    const boardName =
      (detail && detail.id === route.projectId && detail.name) ||
      (task && task.project_name) ||
      `#${route.projectId || (task && task.project_id) || ''}`
    crumbs.push(jsx('span', { style: { color: 'var(--ui-text-quaternary)' }, children: '›' }, 's2'))
    if (route.view === 'board') {
      crumbs.push(jsx('span', { style: { color: 'var(--ui-text-primary)' }, children: boardName }, 'bd'))
    } else {
      const projectId = (task && task.project_id) || (detail && detail.id) || route.projectId || null
      crumbs.push(
        jsx(
          'button',
          {
            type: 'button',
            className: 'text-[0.6875rem] underline-offset-2 hover:underline',
            style: { color: 'var(--ui-text-tertiary)' },
            onClick: () => {
              if (projectId) go({ view: 'board', projectId })
            },
            children: boardName
          },
          'bd'
        )
      )
    }
  }
  if (route.view === 'task') {
    crumbs.push(jsx('span', { style: { color: 'var(--ui-text-quaternary)' }, children: '›' }, 's3'))
    crumbs.push(jsx('span', { style: { color: 'var(--ui-text-primary)' }, children: `#${route.taskId}` }, 'tk'))
  }

  const projectTab = route.tab || 'board'

  let body
  if (route.view === 'search') {
    body = jsx(SearchView, {
      query: route.query || '',
      projectId: route.projectId || 0,
      projects,
      isDark,
      t,
      onChangeSearch: (nextQ, nextPid) =>
        setRoute({ view: 'search', query: String(nextQ || ''), projectId: Number(nextPid) || 0 }),
      onOpenTask: openTask,
      onOpenBoard: openBoard,
      onBackOverview: () => go({ view: 'overview' })
    })
  } else if (route.view === 'projects') {
    body = jsx(ProjectsView, {
      projects,
      t,
      onOpenBoard: openBoard,
      onOpenCreateProject: () => setCreateProjectOpen(true)
    })
  } else if (route.view === 'board') {
    const tabBar = jsxs('div', {
      className: 'flex items-center gap-1 border-b pb-2',
      style: { borderColor: BORDER_SUBTLE },
      children: [
        { id: 'board', label: t('boardTab') },
        { id: 'list', label: t('listTab') },
        { id: 'settings', label: t('settingsTab') }
      ].map(tab =>
        jsx(
          'button',
          {
            type: 'button',
            className: 'rounded-md border px-2.5 py-1 text-[0.75rem] font-medium transition-colors',
            style: {
              borderColor: projectTab === tab.id ? 'var(--ui-accent)' : BORDER_SUBTLE,
              background: projectTab === tab.id ? 'var(--ui-control-hover-background)' : SURFACE_PANEL,
              color: projectTab === tab.id ? 'var(--ui-text-primary)' : 'var(--ui-text-secondary)'
            },
            onClick: () => setRoute(prev => ({ ...prev, tab: tab.id })),
            children: tab.label
          },
          tab.id
        )
      )
    })

    let tabBody
    if (projectTab === 'list') {
      tabBody = jsx(ProjectListView, {
        projectId: route.projectId,
        isDark,
        t,
        onOpenTask: openTask,
        onOpenGlobalSyntax: () => openSearch('', route.projectId)
      })
    } else if (projectTab === 'settings') {
      tabBody = jsx(ProjectSettingsView, {
        projectId: route.projectId,
        qc,
        t,
        onProjectDeleted: () => go({ view: 'projects' })
      })
    } else if (boardDetailQuery.isLoading && !detail) {
      tabBody = jsxs('div', {
        className: 'flex items-center gap-2 text-[0.75rem]',
        style: { color: 'var(--ui-text-tertiary)' },
        children: [jsx(GlyphSpinner, {}), t('loadingBoard')]
      })
    } else if (boardDetailQuery.isError || !detail || detail.ok === false) {
      tabBody = jsx('div', {
        className: 'text-[0.8125rem]',
        style: { color: 'var(--ui-danger)' },
        children:
          (boardDetailQuery.error && (boardDetailQuery.error.message || String(boardDetailQuery.error))) ||
          (detail && detail.error) ||
          t('projectMissing')
      })
    } else {
      tabBody = jsx(BoardView, {
        board: detail,
        isDark,
        qc,
        t,
        onOpenTask: openTask,
        onOpenCreate: ctx => setCreateCtx(ctx)
      })
    }
    body = jsxs('div', {
      className: 'flex flex-col gap-3',
      children: [tabBar, tabBody]
    })
  } else if (route.view === 'task') {
    if (taskQuery.isLoading && !task) {
      body = jsxs('div', {
        className: 'flex items-center gap-2 text-[0.75rem]',
        style: { color: 'var(--ui-text-tertiary)' },
        children: [jsx(GlyphSpinner, {}), t('loadingTask')]
      })
    } else if (taskQuery.isError || !task) {
      body = jsx('div', {
        className: 'text-[0.8125rem]',
        style: { color: 'var(--ui-danger)' },
        children:
          (taskQuery.error && (taskQuery.error.message || String(taskQuery.error))) ||
          t('taskMissing')
      })
    } else {
      body = jsx(TaskView, {
        task,
        isDark,
        qc,
        t,
        onOpenTask: openTask,
        onDeleted: pid => {
          if (pid) go({ view: 'board', projectId: pid, tab: 'board' })
          else go({ view: 'overview' })
        }
      })
    }
  } else {
    body = jsx(OverviewView, {
      data,
      isDark,
      t,
      onOpenBoard: openBoard,
      onOpenTask: openTask,
      onOpenProjects: openProjects,
      onOpenSearch: openSearch,
      onOpenCreateProject: () => setCreateProjectOpen(true)
    })
  }

  return jsxs('div', {
    className: 'flex h-full min-h-0 flex-col gap-3 overflow-auto p-4',
    children: [
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-2',
        children: [
          jsxs('div', {
            className: 'min-w-0 flex-1',
            children: [
              jsx('h1', {
                className: 'text-base font-semibold',
                style: { color: 'var(--ui-text-primary)' },
                children: t('title')
              }),
              jsx('div', {
                className: 'text-[0.75rem]',
                style: { color: 'var(--ui-text-tertiary)' },
                children: t('subtitle')
              })
            ]
          }),
          jsx('select', {
            'aria-label': t('switchView'),
            className: SELECT_CLASS + ' max-w-[220px]',
            style: selectStyle(),
            value: switcherValue,
            onChange: e => {
              const val = e.target.value
              if (val === 'overview') go({ view: 'overview' })
              else if (val === 'search') openSearch('')
              else if (val === 'projects') go({ view: 'projects' })
              else if (val.startsWith('board:')) {
                go({ view: 'board', projectId: Number(val.slice(6)), tab: 'board' })
              }
            },
            children: [
              jsx('option', { value: 'overview', children: t('overview') }, 'ov'),
              jsx('option', { value: 'search', children: t('searchBtn') }, 'sr'),
              jsx('option', { value: 'projects', children: t('projectList') }, 'pr')
            ].concat(
              projects.map(p =>
                jsx('option', { value: `board:${p.id}`, children: `#${p.id} ${p.name}` }, `p-${p.id}`)
              )
            )
          }),
          jsx(Button, {
            variant: 'default',
            size: 'sm',
            onClick: () =>
              setCreateCtx({
                projectId: activeProjectId || (projects[0] && projects[0].id) || 0,
                columnId: 0,
                swimlaneId: 0
              }),
            children: t('newTask')
          }),
          data.fetched_at
            ? jsx('span', {
                className: 'text-[0.6875rem] tabular-nums',
                style: { color: 'var(--ui-text-tertiary)' },
                children: `${fmtTime(data.fetched_at)}${data.cached ? ' · cache' : ''}`
              })
            : null,
          baseUrl
            ? jsx(Button, {
                variant: 'secondary',
                size: 'sm',
                onClick: () =>
                  openExternalUrl(
                    route.view === 'board' && detail && detail.url
                      ? detail.url
                      : route.view === 'task' && task && task.url
                        ? task.url
                        : `${baseUrl}/`
                  ),
                children: t('openInKanboard')
              })
            : null,
          jsx(Button, {
            variant: 'secondary',
            size: 'sm',
            onClick: onRefresh,
            children: t('refresh')
          })
        ]
      }),
      route.view !== 'overview'
        ? jsxs('div', {
            className: 'flex flex-wrap items-center gap-2',
            children: [
              jsx('button', {
                type: 'button',
                className: cn(
                  'rounded-md border px-2 py-0.5 text-[0.6875rem]',
                  'transition-colors hover:bg-(--ui-control-hover-background)'
                ),
                style: { borderColor: BORDER_STRONG, background: SURFACE_PANEL, color: 'var(--ui-text-primary)' },
                onClick: back,
                children: `← ${t('back')}`
              }),
              jsx('div', {
                className: 'flex flex-wrap items-center gap-1.5',
                children: crumbs
              })
            ]
          })
        : jsx('div', {
            className: 'flex flex-wrap items-center gap-1.5',
            children: crumbs.slice(0, 1)
          }),
      body,
      jsx(CreateTaskModal, {
        open: Boolean(createCtx),
        onClose: () => setCreateCtx(null),
        projects,
        initialProjectId: createCtx && createCtx.projectId,
        initialColumnId: createCtx && createCtx.columnId,
        initialSwimlaneId: createCtx && createCtx.swimlaneId,
        boardMeta: detail,
        users: data.users || [],
        me: data.me || null,
        qc,
        t,
        onCreated: (taskId, pid) => {
          if (route.view !== 'board' || route.projectId !== pid) {
            go({ view: 'board', projectId: pid, tab: 'board' })
          }
        }
      }),
      jsx(CreateProjectModal, {
        open: createProjectOpen,
        onClose: () => setCreateProjectOpen(false),
        qc,
        t,
        onCreated: pid => go({ view: 'board', projectId: pid, tab: 'board' })
      })
    ]
  })
}

// ── registration ─────────────────────────────────────────────────────────────

export default {
  id: ID,
  name: 'Kanboard',
  description:
    'Interactive Kanboard project board: overview, project list, drag-and-drop swimlane board, task editing, subtasks, and comments.',

  register(ctx) {
    rest = ctx.rest
    storage = ctx.storage

    ctx.i18n.register({ en: EN, zh: ZH })

    ctx.register({
      id: 'page',
      area: ROUTES_AREA,
      data: { path: '/kanboard' },
      render: () => jsx(KanboardPage, {})
    })

    const registerLabels = () =>
      ctx.registerMany([
        {
          id: 'nav',
          area: SIDEBAR_NAV_AREA,
          order: 60,
          data: {
            codicon: 'table',
            label: ctx.i18n.t('nav'),
            path: '/kanboard'
          }
        },
        {
          id: 'open',
          area: PALETTE_AREA,
          data: {
            id: 'kanboard.open',
            label: ctx.i18n.t('openKanboard'),
            keywords: ['kanboard', 'board', 'kanban', 'tasks', '看板'],
            run: () => host.navigate('/kanboard')
          }
        }
      ])

    let disposeLabels = registerLabels()
    if (typeof ctx.i18n.onLocaleChange === 'function') {
      ctx.i18n.onLocaleChange(() => {
        disposeLabels()
        disposeLabels = registerLabels()
      })
    }
  }
}
