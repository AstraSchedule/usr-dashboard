import axios from 'axios'
import {getAPISRV} from '@/global.js'

// 自动任务 v2：一条记录 = 一个任务，任务内包含若干「条件 + 内容」条目
// TaskItem: { id, name, type(0..5), scope: string[], priority(number), enabled(bool),
//             status('待生效'|'生效中'|'已过期'), entries: EntryItem[] }
// EntryItem: { id, enabled(bool), note, when: Condition|null, action: object }

export const AutorunType = {
  COMPENSATION: 0,
  TIMETABLE: 1,
  SCHEDULE: 2,
  ALL: 3,
  CLIENT_CONFIG: 4,
  LESSON_SWAP: 5
}

export const autorunTypeOptions = [
  { label: '调休', value: AutorunType.COMPENSATION },
  { label: '作息表调整', value: AutorunType.TIMETABLE },
  { label: '课程表调整', value: AutorunType.SCHEDULE },
  { label: '调课', value: AutorunType.LESSON_SWAP },
  { label: '全部调整', value: AutorunType.ALL },
  { label: '客户端配置', value: AutorunType.CLIENT_CONFIG }
]

// 生效条件类型（与服务端 AutorunCondition.Kind 一致）
export const ConditionKind = {
  DATE: 'date',
  RANGE: 'range',
  WEEKLY: 'weekly',
  EVENT: 'event',
  CRON: 'cron',
  // 明天没课：只在客户端求值（服务端解析课表时没有「明天是否有课」的上下文）
  TOMORROW_NO_CLASS: 'tomorrow_no_class'
}

export const conditionKindOptions = [
  { label: '单日', value: ConditionKind.DATE },
  { label: '日期范围', value: ConditionKind.RANGE },
  { label: '每周轮换', value: ConditionKind.WEEKLY },
  { label: '时刻事件', value: ConditionKind.EVENT },
  { label: 'cron 表达式', value: ConditionKind.CRON },
  { label: '明天没课', value: ConditionKind.TOMORROW_NO_CLASS }
]

export const EventKind = {
  STARTUP: 'startup',
  CLASS_START: 'class_start',
  CLASS_END: 'class_end'
}

export const eventKindOptions = [
  { label: '客户端启动时', value: EventKind.STARTUP },
  { label: '第 N 节课上课时', value: EventKind.CLASS_START },
  { label: '第 N 节课下课时', value: EventKind.CLASS_END }
]

// 自动任务可以覆盖的桌面端本地配置项
export const clientConfigSettingOptions = [
  { key: 'isWindowAlwaysOnTop', label: '窗口置顶' },
  { key: 'isDuringClassHidden', label: '上课隐藏' },
  { key: 'isAlwaysMinimized', label: '始终缩小' },
  { key: 'isDuringClassCountdown', label: '课上计时' }
]

// 文本型配置项：取值是文案而不是开关，编辑器用输入框而不是三态选择
// 与服务端 clientConfigTextSettingKeys 保持一致
export const clientConfigTextOptions = [
  { key: 'end_banner_text', label: '结束横幅文案', placeholder: '留空则不覆盖，沿用课表配置里的静态文案' },
  { key: 'preview_prompt_tomorrow', label: '明日课表过渡提示', placeholder: '留空则不覆盖，沿用课表配置里的静态文案' },
  { key: 'preview_prompt_crossday', label: '跨天课表过渡提示', placeholder: '留空则不覆盖，沿用课表配置里的静态文案' },
  { key: 'preview_prompt_weekend', label: '周末过渡提示', placeholder: '留空则不覆盖，沿用课表配置里的静态文案' }
]

export const weekdayOptions = [
  { label: '周日', value: 0 },
  { label: '周一', value: 1 },
  { label: '周二', value: 2 },
  { label: '周三', value: 3 },
  { label: '周四', value: 4 },
  { label: '周五', value: 5 },
  { label: '周六', value: 6 }
]

export function getAutorunTypeLabel(typeValue) {
  const found = autorunTypeOptions.find(o => o.value === Number(typeValue))
  return found ? found.label : String(typeValue)
}

export function decodeAutorunType(t) {
  if (typeof t === 'number') return t
  const s = String(t || '').toUpperCase()
  if (s === 'COMPENSATION') return AutorunType.COMPENSATION
  if (s === 'TIMETABLE') return AutorunType.TIMETABLE
  if (s === 'SCHEDULE') return AutorunType.SCHEDULE
  if (s === 'ALL') return AutorunType.ALL
  if (s === 'CLIENT_CONFIG') return AutorunType.CLIENT_CONFIG
  if (s === 'LESSON_SWAP') return AutorunType.LESSON_SWAP
  return t
}

export function encodeScope(level, school, grade, cls) {
  if (level === 'school') return `${school}`
  if (level === 'grade') return `${school}/${grade}`
  if (level === 'class') return `${school}/${grade}/${cls}`
  return String(level)
}

export function parseScope(value) {
  const raw = String(value || '')
  const parts = raw.split('/').filter(s => s !== '')
  const [school, grade, cls] = parts
  let level = 'unknown'
  if (parts.length === 1) level = 'school'
  else if (parts.length === 2) level = 'grade'
  else if (parts.length >= 3) level = 'class'
  return { level, school, grade, class: cls }
}

function isLevelNode(node) {
  return node && typeof node === 'object' && 'raw' in node && !node.to
}

function makeClassNode(schoolRaw, gradeRaw, c) {
  const classLabel = c.text || c.label || String(c.raw)
  const classVal = encodeScope('class', String(schoolRaw), String(gradeRaw), String(c.raw))
  return {label: classLabel, value: classVal, raw: String(c.raw)}
}

function makeGradeNode(schoolRaw, g) {
  const gradeLabel = g.text || g.label || String(g.raw)
  const gradeVal = encodeScope('grade', String(schoolRaw), String(g.raw))
  const grade = {label: gradeLabel, value: gradeVal, raw: String(g.raw), children: []}
  const classes = Array.isArray(g.children) ? g.children : []
  for (const c of classes) {
    if (isLevelNode(c)) grade.children.push(makeClassNode(schoolRaw, g.raw, c))
  }
  return grade
}

function makeSchoolNode(n) {
  const schoolLabel = n.text || n.label || String(n.raw)
  const schoolVal = encodeScope('school', String(n.raw))
  const school = {label: schoolLabel, value: schoolVal, raw: String(n.raw), children: []}
  const children = Array.isArray(n.children) ? n.children : []
  for (const g of children) {
    if (isLevelNode(g)) school.children.push(makeGradeNode(n.raw, g))
  }
  return school
}

function buildScopeTreeFromMenu(menu) {
  if (!Array.isArray(menu)) return []
  const result = []
  for (const node of menu) {
    if (isLevelNode(node)) result.push(makeSchoolNode(node))
  }
  return result
}

export async function fetchScopeTree() {
  // 生效域取决于「当前后端地址（租户）」：登录/登出走 SPA 路由、页面不 reload，
  // 任何模块级缓存都会把上一个租户的学校/年级/班级带到新租户，故每次都重新拉取
  const resp = await axios.get(`${getAPISRV()}/web/menu`)
  const payload = resp?.data?.data || []
  return { data: buildScopeTreeFromMenu(payload) }
}

export function flattenScope(nodes, prefix = '') {
  const out = []
  for (const n of nodes || []) {
    const label = prefix ? `${prefix} / ${n.label}` : n.label
    out.push({ label, value: n.value })
    if (n?.children?.length) out.push(...flattenScope(n.children, label))
  }
  return out
}

// ============================================================
// 条目工厂与解析
// ============================================================

export function createCondition(kind = ConditionKind.DATE) {
  const base = { kind }
  if (kind === ConditionKind.DATE) base.date = null
  if (kind === ConditionKind.RANGE) { base.startDate = null; base.endDate = null }
  if (kind === ConditionKind.WEEKLY) { base.everyWeeks = 2; base.weekOffset = 0 }
  if (kind === ConditionKind.EVENT) { base.event = EventKind.CLASS_START; base.period = 1 }
  if (kind === ConditionKind.CRON) { base.cron = '0 8 * * 1'; base.duration = 0 }
  return base
}

export function createAction(type) {
  if (type === AutorunType.COMPENSATION) return { useDate: null }
  if (type === AutorunType.TIMETABLE) return { timetableId: '' }
  if (type === AutorunType.SCHEDULE) return { schedule: { periods: [] } }
  if (type === AutorunType.ALL) return { timetableId: '', schedule: { periods: [] } }
  if (type === AutorunType.LESSON_SWAP) return createSwapAction()
  if (type === AutorunType.CLIENT_CONFIG) {
    // 空对象表示「不覆盖任何配置」；只有显式开关的键才会下发
    return { settings: {} }
  }
  return {}
}

// 调课（etype=5）：条目内容为「交换两节具体的课」，两端各是 本地日期 YYYY-MM-DD + 从 1 开始的节次
export function createSwapSide() {
  return { date: null, period: 1 }
}

export function createSwapAction() {
  return { swap: { from: createSwapSide(), to: createSwapSide() } }
}

function normalizeSwapSide(raw) {
  const side = createSwapSide()
  if (!raw || typeof raw !== 'object') return side
  // 日期是本地日期字符串（无时区），原样保留；节次统一按数字处理
  side.date = raw.date ? String(raw.date) : null
  const period = Number(raw.period)
  side.period = Number.isFinite(period) && period >= 1 ? Math.floor(period) : 1
  return side
}

export function normalizeSwap(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return { from: normalizeSwapSide(source.from), to: normalizeSwapSide(source.to) }
}

// 调课条目的生效条件由两端日期自动生成（服务端在 from/to 当天返回换过科目的课表）：
// 同一天时为单日条件，跨天时为覆盖两端的最小范围
export function buildSwapCondition(rawSwap) {
  const { from, to } = normalizeSwap(rawSwap)
  if (!from.date || !to.date) return createCondition(ConditionKind.DATE)
  if (from.date === to.date) return { kind: ConditionKind.DATE, date: from.date }
  // YYYY-MM-DD 的字典序与时间序一致
  return from.date < to.date
      ? { kind: ConditionKind.RANGE, startDate: from.date, endDate: to.date }
      : { kind: ConditionKind.RANGE, startDate: to.date, endDate: from.date }
}

// 只保留 月-日，用于列表与卡片里的紧凑描述
function formatMonthDay(date) {
  const matched = /^\d{4}-(\d{2}-\d{2})$/.exec(String(date || ''))
  return matched ? matched[1] : '?'
}

// 两端日期相同时只显示一次，例如 09-15 ~ 09-16 / 09-15
export function formatSwapDateRange(rawSwap) {
  const { from, to } = normalizeSwap(rawSwap)
  if (!from.date || !to.date) return ''
  return from.date === to.date ? formatMonthDay(from.date) : formatMonthDay(from.date) + ' ~ ' + formatMonthDay(to.date)
}

function describeSwap(rawSwap) {
  const { from, to } = normalizeSwap(rawSwap)
  const head = formatMonthDay(from.date) + ' 第' + from.period + '节'
  const sameDay = !!from.date && from.date === to.date
  const tail = sameDay ? '第' + to.period + '节' : formatMonthDay(to.date) + ' 第' + to.period + '节'
  return `调课：${head} ↔ ${tail}`
}

export function createEntry(type) {
  return { id: '', enabled: true, note: '', when: createCondition(ConditionKind.DATE), action: createAction(type) }
}

// 客户端配置动作：布尔项与文本项分别按各自类型取值，空串等同于「不覆盖」
function collectClientSettings(rawSettings) {
  const settings = {}
  for (const opt of clientConfigSettingOptions) {
    const value = rawSettings?.[opt.key]
    if (typeof value === 'boolean') settings[opt.key] = value
  }
  for (const opt of clientConfigTextOptions) {
    const value = rawSettings?.[opt.key]
    if (typeof value === 'string' && value !== '') settings[opt.key] = value
  }
  return settings
}

// 课表动作：把 periods 收敛成固定结构，缺省字段补齐
function normalizeSchedulePeriods(rawSchedule) {
  const periods = rawSchedule?.periods
  return Array.isArray(periods)
      ? periods.map(p => ({no: Number(p?.no) || 0, subject: String(p?.subject || '')}))
      : []
}

// 服务端返回的条目 -> 编辑器条目（补齐缺省字段）
export function normalizeEntry(raw, type) {
  const entry = createEntry(type)
  if (!raw || typeof raw !== 'object') return entry
  entry.id = String(raw.id || '')
  entry.enabled = raw.enabled !== false
  entry.note = String(raw.note || '')
  if (raw.when && typeof raw.when === 'object') {
    entry.when = {...createCondition(raw.when.kind || ConditionKind.DATE), ...raw.when}
    if (!Array.isArray(entry.when.weekdays)) delete entry.when.weekdays
  }
  const action = raw.action || raw.content || {}
  entry.action = {...createAction(type), ...action}
  if (type === AutorunType.SCHEDULE || type === AutorunType.ALL) {
    entry.action.schedule = {periods: normalizeSchedulePeriods(action?.schedule)}
  }
  if (type === AutorunType.LESSON_SWAP) {
    entry.action.swap = normalizeSwap(action?.swap)
  }
  if (type === AutorunType.CLIENT_CONFIG) {
    entry.action.settings = collectClientSettings(action?.settings)
  }
  return entry
}

export function describeCondition(when) {
  if (!when) return '始终生效'
  switch (when.kind) {
    case ConditionKind.DATE:
      return `单日 ${when.date || '?'}`
    case ConditionKind.RANGE:
      return `${when.startDate || '?'} 至 ${when.endDate || '?'}`
    case ConditionKind.WEEKLY: {
      const every = Number(when.everyWeeks) || 1
      const offset = Number(when.weekOffset) || 0
      const parts = [`每 ${every} 周的第 ${offset + 1} 周`]
      if (when.startDate || when.endDate) parts.push(`${when.startDate || '开学'} ~ ${when.endDate || '不限'}`)
      if (Array.isArray(when.weekdays) && when.weekdays.length > 0) {
        parts.push(when.weekdays.map(d => weekdayOptions.find(o => o.value === d)?.label || d).join('/'))
      }
      return parts.join('，')
    }
    case ConditionKind.EVENT: {
      const label = eventKindOptions.find(o => o.value === when.event)?.label || when.event || '?'
      if (when.event === EventKind.STARTUP) return label
      return label.replace('N', String(Number(when.period) || 1))
    }
    case ConditionKind.CRON:
      return when.duration > 0 ? `cron ${when.cron}（持续 ${when.duration} 分钟）` : `cron ${when.cron}`
    case ConditionKind.TOMORROW_NO_CLASS:
      return '明天没课'
    default:
      return String(when.kind || '未知条件')
  }
}

export function describeEntry(task, entry) {
  const type = decodeAutorunType(task?.type)
  const action = entry?.action || {}
  if (type === AutorunType.COMPENSATION) return `上 ${action.useDate || '?'} 的课`
  if (type === AutorunType.TIMETABLE) return `作息表：${action.timetableId || '?'}`
  if (type === AutorunType.SCHEDULE) return `课程表（${(action.schedule?.periods || []).length} 节）`
  if (type === AutorunType.LESSON_SWAP) return describeSwap(action.swap)
  if (type === AutorunType.ALL) return `作息表：${action.timetableId || '?'} + 课程表（${(action.schedule?.periods || []).length} 节）`
  if (type === AutorunType.CLIENT_CONFIG) {
    const on = clientConfigSettingOptions.filter(o => action.settings?.[o.key] === true).map(o => o.label)
    const off = clientConfigSettingOptions.filter(o => action.settings?.[o.key] === false).map(o => `关闭${o.label}`)
    const texts = clientConfigTextOptions
        .filter(o => typeof action.settings?.[o.key] === 'string' && action.settings[o.key] !== '')
        .map(o => `${o.label}：${action.settings[o.key]}`)
    return [...on, ...off, ...texts].join('、') || '未配置'
  }
  return ''
}

export function summarizeEntries(task) {
  const entries = Array.isArray(task?.entries) ? task.entries : []
  if (entries.length === 0) return '（无条目）'
  const first = entries[0]
  // 调课的生效条件就是两端日期，已包含在描述里，不再重复前缀
  const head = decodeAutorunType(task?.type) === AutorunType.LESSON_SWAP
      ? describeEntry(task, first)
      : `${describeCondition(first.when)} · ${describeEntry(task, first)}`
  return entries.length > 1 ? `${head} 等 ${entries.length} 条` : head
}

// ============================================================
// 接口调用
// ============================================================

function mapTask(t) {
  let scope = []
  if (Array.isArray(t.scope)) scope = t.scope
  else if (t.scope) scope = [t.scope]
  return {
    id: t.id,
    name: t.name || '',
    type: decodeAutorunType(t.type),
    scope,
    priority: Number(t.priority) || 0,
    enabled: t.enabled !== false,
    status: t.status || '待生效',
    entries: Array.isArray(t.entries) ? t.entries : []
  }
}

export async function listTasks() {
  const resp = await axios.get(`${getAPISRV()}/web/autorun`)
  const payload = resp?.data
  const arr = Array.isArray(payload?.data) ? payload.data : []
  return { data: arr.map(mapTask) }
}

export async function getTask(id) {
  const resp = await axios.get(`${getAPISRV()}/web/autorun/hash/${id}`)
  const d = resp?.data?.data
  if (!d || Array.isArray(d)) throw new Error('Not Found')
  return { data: mapTask(d) }
}

// saveTask 统一任务写入：一个任务携带若干条目
export async function saveTask(payload, password) {
  const resp = await axios.put(`${getAPISRV()}/web/autorun/task`, payload, {
    headers: { 'X-Verify-Password': password }
  })
  return resp?.data
}

export async function fetchClassScheduleTemplateByWeekday({ school, grade, cls, weekday }) {
  try {
    const resp = await axios.get(`${getAPISRV()}/web/config/${school}/${grade}/${cls}/schedule`)
    const data = resp?.data || {}
    const days = Array.isArray(data.daily_class) ? data.daily_class : []
    const day = days[weekday] || {classList: [], timetable: ''}
    const classList = Array.isArray(day.classList) ? day.classList : []
    const timetableLabel = String(day.timetable || '')
    const periods = classList.map((arr, idx) => {
      const subject = Array.isArray(arr) && arr.length > 0 ? String(arr[0] ?? '') : ''
      return { no: idx + 1, subject }
    })
    return {data: {periods, timetableLabel}}
  } catch (e) {
    console.warn('[autorun] fetchClassScheduleTemplateByWeekday fallback', e)
    // failed 标记用于让调用方区分「请求失败」与「当天确实没有课」，避免用空模板覆盖已填内容
    return {data: {periods: [], timetableLabel: '', failed: true}}
  }
}

export async function fetchTimetableOptions(school, grade) {
  const resp = await axios.get(`${getAPISRV()}/web/config/${school}/${grade}/timetable/options`)
  const list = Array.isArray(resp?.data?.options) ? resp.data.options : []
  const options = list.map(it => ({ label: it.label, value: it.value, need: it.need }))
  const needMap = new Map(options.map(o => [o.label, Number(o.need) || 0]))
  return { options, needMap }
}

export async function fetchSubjectsOptions(school, grade) {
  const resp = await axios.get(`${getAPISRV()}/web/config/${school}/${grade}/subjects/options`)
  const list = Array.isArray(resp?.data?.options) ? resp.data.options : []
  const options = list.map(it => ({ label: it.label, value: it.value }))
  return { options }
}

export async function fetchCompByHoliday(yyyyMmDd) {
  try {
    const [y,m,d] = String(yyyyMmDd).split('-')
    const resp = await axios.get(`${getAPISRV()}/web/autorun/compensation/holiday/${y}/${m}/${d}`)
    return { data: resp?.data }
  } catch (e) {
    console.warn('[autorun] fetchCompByHoliday error', e)
    return { data: null }
  }
}

export async function fetchCompByWorkday(yyyyMmDd) {
  try {
    const [y,m,d] = String(yyyyMmDd).split('-')
    const resp = await axios.get(`${getAPISRV()}/web/autorun/compensation/workday/${y}/${m}/${d}`)
    return { data: resp?.data }
  } catch (e) {
    console.warn('[autorun] fetchCompByWorkday error', e)
    return { data: null }
  }
}

export async function fetchCompYearPairs(year) {
  try {
    const resp = await axios.get(`${getAPISRV()}/web/autorun/compensation/year/${year}`)
    const pairs = Array.isArray(resp?.data?.pairs) ? resp.data.pairs : []
    return { data: { year: resp?.data?.year ?? year, pairs } }
  } catch (e) {
    console.warn('[autorun] fetchCompYearPairs error', e)
    return { data: { year, pairs: [] } }
  }
}

// 班级课表原始配置（daily_class 的 classList 保留多周轮换数组），用于把旧轮换课表转成自动任务
export async function fetchClassScheduleRaw(school, grade, cls) {
  const resp = await axios.get(`${getAPISRV()}/web/config/${school}/${grade}/${cls}/schedule`)
  const days = Array.isArray(resp?.data?.daily_class) ? resp.data.daily_class : []
  return { dailyClass: days }
}

// 作息表配置：divider 是分隔线（作息表名 -> 课程序号数组，0 起），供逐节轮换视图的课表横条；
// start 是开学日期（YYYY-MM-DD），用于把「这一周」换算成学期第几周，定位当前执行的轮换方案
export async function fetchTimetableDivider(school, grade) {
  try {
    const resp = await axios.get(`${getAPISRV()}/web/config/${school}/${grade}/timetable`)
    const divider = resp?.data?.divider
    const start = resp?.data?.start
    return {
      divider: divider && typeof divider === 'object' ? divider : {},
      start: typeof start === 'string' ? start : ''
    }
  } catch (e) {
    console.warn('[autorun] 作息表配置读取失败', e)
    return { divider: {}, start: '' }
  }
}

// 清理已过期的自动任务（服务端删除 status=已过期 且任务未停用的记录，返回删除条数）
export async function deleteExpiredTasks(password) {
  const resp = await axios.delete(`${getAPISRV()}/web/autorun/expired`, {
    headers: { 'X-Verify-Password': password }
  })
  return resp?.data
}
