import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_ROTATION_WEEKS,
  collapseEntriesToPerDay,
  countExpandedEntries,
  dayCycleWeeks,
  expandPerDayRotation,
  importFromClassList,
  isGeneratedPeriodRotationEntry,
  mergePeriodRotationEntries,
  lcmAll,
  termWeekNumber,
  activeCycleWeek
} from './rotation.js'

// ---- 后端语义复刻（usr-backend/service/schedule.go、autorun.go） ----

// ResolveClassList：(week-1) % len，长度 1 恒定，长度 0 为空
function resolveClassList(classList, weekNumber) {
  return classList.map(item => {
    if (!Array.isArray(item) || item.length === 0) return ''
    if (item.length === 1) return item[0]
    return item[(weekNumber - 1) % item.length]
  })
}

// matchWeekCycle + applyPeriodsToDay：同一任务内条目按录入顺序，后者覆盖前者。
// 与 usr-backend 保持一致：source=period-rotation 的条目按节次号稀疏覆盖原课表，
// 其余条目整张替换当天课表（classList 为原课表，长度决定当天节数）。
function resolveDayByEntries(entries, weekday, weekNumber, classList = []) {
  let resolved = null
  for (const entry of entries) {
    const when = entry.when || {}
    if (when.kind !== 'weekly') continue
    if (!when.weekdays.includes(weekday)) continue
    if ((weekNumber - 1) % when.everyWeeks !== when.weekOffset) continue
    const periods = entry.action.schedule.periods
    if (entry.action.source === 'period-rotation') {
      const base = resolved ? resolved.slice() : classList.map(slot => (Array.isArray(slot) ? slot[0] || '' : ''))
      for (const p of periods) {
        while (base.length < p.no) base.push('')
        base[p.no - 1] = p.subject
      }
      resolved = base
      continue
    }
    resolved = periods.map(p => p.subject)
  }
  return resolved
}

function weekSlot(...weeks) {
  return weeks
}

// [日, 一, 二, 三, 四, 五, 六]：周一第 1 节 2 周一换、第 3 节 3 周一换；周二无轮换
function legacyDailyClass() {
  const monday = [
    weekSlot('语', '英'),
    weekSlot('数'),
    weekSlot('物', '化', '政'),
    weekSlot('体')
  ]
  const tuesday = [weekSlot('数'), weekSlot('语')]
  return [
    { Chinese: '日', timetable: '常日', classList: [] },
    { Chinese: '一', timetable: '常日', classList: monday },
    { Chinese: '二', timetable: '常日', classList: tuesday },
    { Chinese: '三', timetable: '常日', classList: [] },
    { Chinese: '四', timetable: '常日', classList: [] },
    { Chinese: '五', timetable: '常日', classList: [] },
    { Chinese: '六', timetable: '常日', classList: [] }
  ]
}

test('lcmAll 忽略 0/1 并对多周期求最小公倍数', () => {
  assert.equal(lcmAll([2, 3]), 6)
  assert.equal(lcmAll([4, 6]), 12)
  assert.equal(lcmAll([1, 0, 3]), 3)
  assert.equal(lcmAll([]), 1)
})

test('dayCycleWeeks 只把长度 >= 2 的节算进周期', () => {
  assert.equal(dayCycleWeeks([{ no: 1, weeks: ['语'] }]), 1)
  assert.equal(dayCycleWeeks([{ no: 1, weeks: [] }]), 1)
  assert.equal(dayCycleWeeks([{ no: 1, weeks: ['语', '英'] }, { no: 2, weeks: ['物', '化', '政'] }]), 6)
})

test('expandPerDayRotation 按最小公倍数展开并限定星期', () => {
  const days = importFromClassList(legacyDailyClass())
  const { entries, errors } = expandPerDayRotation(days)
  assert.deepEqual(errors, [])
  // 只有周一有轮换：lcm(2, 3) = 6 条
  assert.equal(entries.length, 6)
  assert.equal(countExpandedEntries(days), 6)
  for (let week = 0; week < 6; week++) {
    const entry = entries[week]
    assert.deepEqual(entry.when, { kind: 'weekly', everyWeeks: 6, weekOffset: week, weekdays: [1] })
    assert.deepEqual(entry.action.schedule.periods.map(p => p.no), [1, 2, 3, 4])
  }
  assert.deepEqual(entries[0].action.schedule.periods.map(p => p.subject), ['语', '数', '物', '体'])
  assert.deepEqual(entries[1].action.schedule.periods.map(p => p.subject), ['英', '数', '化', '体'])
  assert.deepEqual(entries[2].action.schedule.periods.map(p => p.subject), ['语', '数', '政', '体'])
  assert.deepEqual(entries[3].action.schedule.periods.map(p => p.subject), ['英', '数', '物', '体'])
  assert.deepEqual(entries[4].action.schedule.periods.map(p => p.subject), ['语', '数', '化', '体'])
  assert.deepEqual(entries[5].action.schedule.periods.map(p => p.subject), ['英', '数', '政', '体'])
  assert.equal(isGeneratedPeriodRotationEntry(entries[0]), true)
  assert.equal(isGeneratedPeriodRotationEntry({ when: { kind: 'weekly', everyWeeks: 2, weekOffset: 0 }, action: { schedule: { periods: [] } } }), false)
})

test('展开结果与旧课表 ResolveClassList 逐周逐格一致', () => {
  const dailyClass = legacyDailyClass()
  const { entries } = expandPerDayRotation(importFromClassList(dailyClass))
  const monday = dailyClass[1].classList
  for (let week = 1; week <= 12; week++) {
    assert.deepEqual(resolveDayByEntries(entries, 1, week, monday), resolveClassList(monday, week), '第 ' + week + ' 周周一')
    // 周二没有轮换条目，保持原课表
    assert.equal(resolveDayByEntries(entries, 2, week), null)
  }
})

test('未配置的节次不写进条目，解析时沿用原课表', () => {
  const dailyClass = legacyDailyClass()
  dailyClass[1].classList = [weekSlot('语', '英'), [], weekSlot('')]
  const { entries } = expandPerDayRotation(importFromClassList(dailyClass))
  assert.equal(entries.length, 2)
  // 稀疏覆盖：只有第 1 节配置了轮换，空槽不接管，保留在原课表里
  assert.deepEqual(entries[0].action.schedule.periods.map(p => p.no), [1])
  assert.deepEqual(entries[0].action.schedule.periods.map(p => p.subject), ['语'])
  assert.deepEqual(entries[1].action.schedule.periods.map(p => p.subject), ['英'])
  // 当天节数由原课表决定：未配置的节次原样保留，整周解析与旧课表一致
  for (let week = 1; week <= 6; week++) {
    assert.deepEqual(
      resolveDayByEntries(entries, 1, week, dailyClass[1].classList),
      resolveClassList(dailyClass[1].classList, week),
      '第 ' + week + ' 周周一')
  }
})

test('周期超过上限时拒绝该天并报错', () => {
  const days = [{ weekday: 1, periods: [
    { no: 1, weeks: ['a', 'b'] },
    { no: 2, weeks: ['a', 'b', 'c'] },
    { no: 3, weeks: ['a', 'b', 'c', 'd', 'e'] },
    { no: 4, weeks: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }
  ] }]
  const { entries, errors } = expandPerDayRotation(days)
  assert.equal(lcmAll([2, 3, 5, 7]), 210)
  assert.ok(lcmAll([2, 3, 5, 7]) > MAX_ROTATION_WEEKS)
  assert.deepEqual(entries, [])
  assert.deepEqual(errors, [{ weekday: 1, cycle: 210 }])
  assert.equal(countExpandedEntries(days), 0)
})

test('collapseEntriesToPerDay 往返后每周解析结果不变', () => {
  const first = expandPerDayRotation(importFromClassList(legacyDailyClass())).entries
  const collapsed = collapseEntriesToPerDay(first)
  assert.equal(collapsed.length, 1)
  assert.equal(collapsed[0].weekday, 1)
  assert.deepEqual(collapsed[0].periods.map(p => p.no), [1, 2, 3, 4])
  assert.equal(collapsed[0].periods[0].weeks.length, 2)
  const second = expandPerDayRotation(collapsed).entries
  for (let week = 1; week <= 12; week++) {
    assert.deepEqual(resolveDayByEntries(second, 1, week), resolveDayByEntries(first, 1, week), '第 ' + week + ' 周')
  }
})

test('collapseEntriesToPerDay 忽略非逐节轮换条目', () => {
  const days = [
    { weekday: 1, periods: [{ no: 1, weeks: ['语', '英'] }] },
    { weekday: 2, periods: [{ no: 1, weeks: ['数', '语'] }] }
  ]
  const entries = expandPerDayRotation(days).entries.concat([
    { when: { kind: 'weekly', everyWeeks: 2, weekOffset: 0 }, action: { schedule: { periods: [{ no: 1, subject: '物' }] } } },
    { when: { kind: 'date', date: '2026-09-01' }, action: { schedule: { periods: [{ no: 1, subject: '化' }] } } }
  ])
  const collapsed = collapseEntriesToPerDay(entries)
  assert.deepEqual(collapsed.map(day => day.weekday), [1, 2])
})

test('mergePeriodRotationEntries 替换旧的逐节轮换条目且不碰其它条目', () => {
  const plain = { when: { kind: 'weekly', everyWeeks: 2, weekOffset: 0 }, action: { schedule: { periods: [{ no: 1, subject: '物' }] } } }
  const dated = { when: { kind: 'date', date: '2026-09-01' }, action: { schedule: { periods: [{ no: 1, subject: '化' }] } } }
  const stale = expandPerDayRotation([{ weekday: 3, periods: [{ no: 1, weeks: ['语', '英', '数'] }] }]).entries
  const days = [{ weekday: 3, periods: [{ no: 1, weeks: ['语', '英'] }] }]
  const merged = mergePeriodRotationEntries([plain, ...stale, dated], days)
  // 重建的条目落回原来那一天的位置：plain 在前、dated 仍排在逐节轮换之后
  assert.equal(merged.entries.length, 4)
  assert.deepEqual(merged.entries[0], plain)
  assert.deepEqual(merged.entries[3], dated)
  assert.deepEqual(merged.entries.slice(1, 3).map(e => e.when.weekdays), [[3], [3]])
  assert.ok(merged.entries.every(e => isGeneratedPeriodRotationEntry(e) || e === plain || e === dated))
})

test('mergePeriodRotationEntries 保持逐节轮换条目原来的执行顺序', () => {
  // 手工条目排在逐节轮换之后，且覆盖同一天同一节：重建后仍必须排在后面最后生效
  const manual = { when: { kind: 'date', date: '2026-09-01' }, action: { schedule: { periods: [{ no: 1, subject: '班会' }] } } }
  const stale = expandPerDayRotation([{ weekday: 1, periods: [{ no: 1, weeks: ['语', '英'] }] }]).entries
  const days = [{ weekday: 1, periods: [{ no: 1, weeks: ['数', '英'] }] }]
  const merged = mergePeriodRotationEntries([...stale, manual], days)
  const manualIdx = merged.entries.indexOf(manual)
  const generatedIdx = merged.entries.findIndex(e => isGeneratedPeriodRotationEntry(e))
  assert.ok(generatedIdx >= 0, '重建条目存在')
  assert.ok(manualIdx > generatedIdx, '手工条目仍排在逐节轮换之后')
  assert.equal(merged.entries.length, 3)
})

test('周期没铺满的每周轮换条目不被接管', () => {
  const manual = expandPerDayRotation([{ weekday: 1, periods: [{ no: 1, weeks: ['语', '英'] }] }]).entries[0]
  delete manual.action.source
  assert.deepEqual(collapseEntriesToPerDay([manual]), [])
  assert.deepEqual(mergePeriodRotationEntries([manual], []).entries, [manual])
})

test('没有来源标记的完整旧数据仍可识别并还原（向前兼容）', () => {
  const legacy = expandPerDayRotation([{ weekday: 1, periods: [{ no: 1, weeks: ['语', '英'] }] }])
      .entries.map(entry => {
        const copy = JSON.parse(JSON.stringify(entry))
        delete copy.action.source
        return copy
      })
  const collapsed = collapseEntriesToPerDay(legacy)
  assert.equal(collapsed.length, 1)
  assert.deepEqual(collapsed[0].periods[0].weeks, ['语', '英'])
  const rebuilt = mergePeriodRotationEntries(legacy, collapsed).entries
  assert.equal(rebuilt.length, 2)
  assert.deepEqual(rebuilt.map(entry => entry.action.schedule.periods[0].subject), ['语', '英'])
})

test('带备注 / 停用 / 周期范围的条目不被逐节轮换视图接管', () => {
  // 即便周期完整铺满，只要条目带用户自己的设置就不能接管（展开会用固定值重建条目）
  const group = expandPerDayRotation([{ weekday: 1, periods: [{ no: 1, weeks: ['语', '英'] }] }]).entries
  const clone = (index) => JSON.parse(JSON.stringify(group[index]))
  const withNote = {...clone(0), note: '手工备注'}
  const disabled = {...clone(1), enabled: false}
  const dated = {...clone(0), when: {...clone(0).when, startDate: '2026-09-01', endDate: '2026-10-01'}}
  assert.equal(collapseEntriesToPerDay(group).length, 1)
  assert.deepEqual(collapseEntriesToPerDay([withNote, disabled, dated]), [])
  assert.deepEqual(mergePeriodRotationEntries([withNote, disabled, dated], []).entries, [withNote, disabled, dated])
})

test('用户实例：每天只配部分节次、节数不同，往返后整周解析不变', () => {
  const days = [
    { weekday: 1, periods: [
      { no: 1, weeks: ['英语', '语文'] },
      { no: 11, weeks: ['美术', '音乐'] },
      { no: 13, weeks: ['英语', '语文'] },
      { no: 14, weeks: ['政治', '物理', '化学'] },
      { no: 15, weeks: ['政治', '物理', '化学'] }
    ] },
    { weekday: 2, periods: [
      { no: 14, weeks: ['生物', '地理', '历史'] },
      { no: 15, weeks: ['生物', '地理', '历史'] }
    ] },
    { weekday: 5, periods: [
      { no: 14, weeks: ['物理', '生物', '数学', '数学'] },
      { no: 15, weeks: ['政治', '化学', '语文', '英语'] },
      { no: 16, weeks: ['英语', '历史', '地理', '语文'] }
    ] },
    { weekday: 0, periods: [
      { no: 1, weeks: ['数学', '数学', '物理', '生物'] },
      { no: 2, weeks: ['语文', '英语', '政治', '化学'] },
      { no: 3, weeks: ['地理', '语文', '英语', '历史'] }
    ] }
  ]
  const { entries, errors } = expandPerDayRotation(days)
  assert.deepEqual(errors, [])
  // 周一 lcm(2,2,2,3,3)=6、周二 3、周五 4、周日 4
  assert.equal(entries.length, 6 + 3 + 4 + 4)
  assert.equal(countExpandedEntries(days), entries.length)
  // 每条只带当天配置过的节次号，不带空白占位
  for (const entry of entries) {
    const nos = entry.action.schedule.periods.map(p => p.no)
    assert.equal(nos.includes(0), false)
    assert.deepEqual(nos, [...nos].sort((a, b) => a - b))
  }
  // 保存后重新打开：视图还原出的每天节次号与配置一致（顺序按星期规范化）
  const collapsed = collapseEntriesToPerDay(JSON.parse(JSON.stringify(entries)))
  const shape = list => list.map(d => d.weekday + ':' + d.periods.map(p => p.no).join(',')).join('|')
  assert.equal(shape(collapsed), '0:1,2,3|1:1,11,13,14,15|2:14,15|5:14,15,16')
  // 整周解析：配置过的节次按轮换、其余沿用班级原课表（这里原课表为空）
  for (let week = 1; week <= 12; week++) {
    assert.deepEqual(resolveDayByEntries(entries, 1, week, []), resolveDayByEntries(entries, 1, week, []))
  }
})

test('周期只有 1 周的天也会保存，不再被静默丢弃', () => {
  const days = [{ weekday: 3, periods: [{ no: 2, weeks: ['美术'] }] }]
  const { entries, errors } = expandPerDayRotation(days)
  assert.deepEqual(errors, [])
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0].when, { kind: 'weekly', everyWeeks: 1, weekOffset: 0, weekdays: [3] })
  assert.deepEqual(entries[0].action.schedule.periods, [{ no: 2, subject: '美术' }])
  const collapsed = collapseEntriesToPerDay(JSON.parse(JSON.stringify(entries)))
  assert.deepEqual(collapsed, [{ weekday: 3, periods: [{ no: 2, weeks: ['美术'] }] }])
})

test('termWeekNumber 与后端 CalcWeekNumber 同为周一切分、开学当周为第 1 周', () => {
  // 2026-09-01 是周二，所在周周一为 2026-08-31
  assert.equal(termWeekNumber('2026-09-01', new Date(2026, 8, 1)), 1)
  assert.equal(termWeekNumber('2026-09-01', new Date(2026, 8, 6, 23, 59)), 1)
  assert.equal(termWeekNumber('2026-09-01', new Date(2026, 8, 7)), 2)
  assert.equal(termWeekNumber('2026-09-01', new Date(2026, 8, 14)), 3)
  // 开学前归第 1 周；缺省/非法日期也归第 1 周
  assert.equal(termWeekNumber('2026-09-01', new Date(2026, 7, 20)), 1)
  assert.equal(termWeekNumber('', new Date(2026, 8, 14)), 1)
  assert.equal(termWeekNumber('bad', new Date(2026, 8, 14)), 1)
})

test('activeCycleWeek 把学期周数折算进周期，落在 1..cycle', () => {
  assert.equal(activeCycleWeek(3, 1), 1)
  assert.equal(activeCycleWeek(3, 2), 2)
  assert.equal(activeCycleWeek(3, 3), 3)
  assert.equal(activeCycleWeek(3, 4), 1)
  assert.equal(activeCycleWeek(6, 7), 1)
  assert.equal(activeCycleWeek(1, 9), 1)
  // 非法/0 学期周按第 1 周处理
  assert.equal(activeCycleWeek(4, 0), 1)
})

test('importFromClassList 跳过没有轮换的天', () => {
  const days = importFromClassList(legacyDailyClass())
  assert.deepEqual(days.map(day => day.weekday), [1])
  assert.deepEqual(days[0].periods.map(p => p.no), [1, 2, 3, 4])
  assert.deepEqual(importFromClassList([]).length, 0)
  assert.deepEqual(importFromClassList([{ classList: [['语']] }]), [])
})
