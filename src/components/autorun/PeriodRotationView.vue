<script setup>
// 逐节轮换视图：每天的每一节各自是一条「周期内第 N 周 -> 科目」的序列。
// 组件不直接修改 modelValue，统一通过 update:modelValue 回传新数组（与 ActionEditor 一致）。
import { computed, ref, toRaw, watch } from 'vue'
import { NButton, NCard, NInputNumber, NSelect, NSpace, NTag, NText } from 'naive-ui'
import { WEEKDAY_LABELS, activeCycleWeek, configuredPeriods, dayCycleWeeks } from '@/utils/rotation.js'

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  subjectOptions: { type: Array, default: () => [] },
  // { 星期下标: [课程序号(0 起)] }，语义与 desktop 的 divider 一致：在该序号之后画分隔线
  dividerByWeekday: { type: Object, default: () => ({}) },
  // { 星期下标: 作息表名 }，仅用于展示
  timetableByWeekday: { type: Object, default: () => ({}) },
  // 各天作息表的节次数量（{ 星期下标: 节数 }），新增一天时作为该天的默认节数
  periodsByWeekday: { type: Object, default: () => ({}) },
  // 生效域作息表的节次数上限，某天没有作息表信息时兜底
  maxPeriods: { type: Number, default: 12 },
  // 当前是学期第几周：预览默认定位到「这一周实际执行的那周」
  termWeek: { type: Number, default: 1 },
  loading: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue', 'import'])

const list = computed(() => (Array.isArray(props.modelValue) ? props.modelValue : []))

// 横条当前预览第几周（按星期记手动选择）；没手动选过的天自动落在「这一周实际执行的那周」。
// 周期变短、或学期周变化时，在读取处重新折算，不会停在越界的旧值上
const previewWeeks = ref({})

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]

// 新增一天：先选星期，再决定这天有几节。默认节数取该星期作息表的节数，
// 没有作息表信息时回退到生效域上限 —— 不再把每天都铺成最长那天的长度
const addingWeekday = ref(null)
const addingPeriods = ref(1)

const usedWeekdays = computed(() => new Set(list.value.map(day => Number(day.weekday))))

const weekdayOptions = computed(() =>
  WEEKDAY_ORDER.filter(day => !usedWeekdays.value.has(day))
      .map(day => ({ label: WEEKDAY_LABELS[day], value: day })))

// 某天作息表的节数：优先按星期查，其次用上限
function periodsOfWeekday(weekday) {
  const need = Number(props.periodsByWeekday?.[weekday])
  if (Number.isFinite(need) && need >= 1) return Math.floor(need)
  return Math.max(1, Math.floor(Number(props.maxPeriods) || 1))
}

// 该天可选的节数范围：不超过作息表节数，至少 1 节
function periodOptionsOf(weekday) {
  const max = periodsOfWeekday(weekday)
  return Array.from({ length: max }, (_, i) => ({ label: `${i + 1} 节`, value: i + 1 }))
}

// Vue 的响应式代理不能直接 structuredClone（会抛 DataCloneError），先 toRaw 取原始对象
function mutate(fn) {
  const next = structuredClone(toRaw(list.value))
  fn(next)
  emit('update:modelValue', next)
}

// 预览的周期必须与保存时一致：只有配置过科目的节次才计入周期。
// 用全部节次算会让「加了周槽但都空着」的天显示更长周期，预览的周次就与真正保存的规则对不上
function cycleOf(day) {
  return dayCycleWeeks(configuredPeriods(day?.periods))
}

// 某天默认预览的周：学期第几周折算进该天的周期
function defaultPreviewWeek(day) {
  return activeCycleWeek(cycleOf(day), props.termWeek)
}

function previewWeek(day) {
  const picked = Number(previewWeeks.value[day.weekday])
  const week = Number.isFinite(picked) && picked >= 1 ? picked : defaultPreviewWeek(day)
  return Math.min(Math.max(week, 1), cycleOf(day))
}

function setPreviewWeek(day, week) {
  previewWeeks.value = {...previewWeeks.value, [day.weekday]: week}
}

// 学期周变化时清掉手动选择，重新跟随「这一周」
watch(() => props.termWeek, () => { previewWeeks.value = {} })

// 提示当前预览的是不是这一周实际执行的方案
function isCurrentWeek(day) {
  return previewWeek(day) === defaultPreviewWeek(day) && cycleOf(day) > 1
}

function subjectAt(period, week) {
  const weeks = Array.isArray(period?.weeks) ? period.weeks : []
  if (weeks.length === 0) return ''
  return String(weeks[(week - 1) % weeks.length] ?? '')
}

function dividersOf(weekday) {
  const arr = props.dividerByWeekday?.[weekday]
  return Array.isArray(arr) ? arr.map(Number) : []
}

function addWeek(dayIdx, periodIdx) {
  mutate(next => next[dayIdx].periods[periodIdx].weeks.push(''))
}

function setWeek(dayIdx, periodIdx, weekIdx, value) {
  mutate(next => { next[dayIdx].periods[periodIdx].weeks[weekIdx] = String(value ?? '') })
}

function removeWeek(dayIdx, periodIdx, weekIdx) {
  mutate(next => next[dayIdx].periods[periodIdx].weeks.splice(weekIdx, 1))
}

// 每天接着要添加的节次号（用户可改）：逐节轮换允许只配某几节，例如只配第 11、13 节
const pendingPeriodNo = ref({})

function maxNoOf(day) {
  return (day?.periods || []).reduce((max, p) => Math.max(max, Number(p.no) || 0), 0)
}

// 缺省填「已在的最大节次 + 1」，用户也可以直接改成任意节次号
function pendingNo(day) {
  const picked = Number(pendingPeriodNo.value[day.weekday])
  return Number.isInteger(picked) && picked >= 1 ? picked : maxNoOf(day) + 1
}

function setPendingNo(day, value) {
  const n = Math.floor(Number(value) || 0)
  pendingPeriodNo.value = {...pendingPeriodNo.value, [day.weekday]: n >= 1 ? n : null}
}

function addPeriod(dayIdx) {
  const day = list.value[dayIdx]
  const no = pendingNo(day)
  mutate(next => {
    const periods = next[dayIdx].periods
    if (periods.some(p => Number(p.no) === no)) return
    periods.push({ no, weeks: [] })
    periods.sort((a, b) => Number(a.no) - Number(b.no))
  })
}

function removePeriod(dayIdx, periodIdx) {
  mutate(next => next[dayIdx].periods.splice(periodIdx, 1))
}

// 打开「添加一天」：默认选第一个没用的星期，节数取该星期的作息表节数
function startAddDay() {
  const first = weekdayOptions.value[0]
  if (!first) return
  addingWeekday.value = first.value
  addingPeriods.value = periodsOfWeekday(first.value)
}

function onPickWeekday(weekday) {
  addingWeekday.value = weekday
  addingPeriods.value = periodsOfWeekday(weekday)
}

function cancelAddDay() {
  addingWeekday.value = null
}

function confirmAddDay() {
  const weekday = Number(addingWeekday.value)
  if (!Number.isInteger(weekday) || usedWeekdays.value.has(weekday)) return
  const count = Math.max(1, Math.floor(Number(addingPeriods.value) || 1))
  mutate(next => {
    next.push({ weekday, periods: Array.from({length: count}, (_, i) => ({ no: i + 1, weeks: [] })) })
    next.sort((a, b) => WEEKDAY_ORDER.indexOf(Number(a.weekday)) - WEEKDAY_ORDER.indexOf(Number(b.weekday)))
  })
  addingWeekday.value = null
}

function removeDay(dayIdx) {
  mutate(next => next.splice(dayIdx, 1))
}
</script>

<template>
  <n-space vertical style="width:100%">
    <n-space align="center" justify="space-between" style="width:100%">
      <n-text depth="3" style="font-size:12px;">
        每节可独立设置轮换周数；只填某几节也可以，未填的节次沿用班级原课表
      </n-text>
      <n-space align="center">
        <n-button size="small" :loading="loading" @click="emit('import')">从班级课表导入</n-button>
        <n-button size="small" tertiary :disabled="list.length >= 7 || addingWeekday !== null" @click="startAddDay">添加一天</n-button>
      </n-space>
    </n-space>

    <n-text v-if="list.length === 0 && addingWeekday === null" depth="3" style="font-size:12px;">
      暂无轮换配置：可「从班级课表导入」旧版多周轮换课表，或手动「添加一天」
    </n-text>

    <div v-if="addingWeekday !== null" class="pr-add">
      <span class="pr-add-label">添加</span>
      <n-select :value="addingWeekday" :options="weekdayOptions" size="small" style="width:110px"
                @update:value="onPickWeekday" />
      <n-select :value="addingPeriods" :options="periodOptionsOf(addingWeekday)" size="small" style="width:100px"
                @update:value="v => { addingPeriods = v }" />
      <n-button size="small" type="primary" @click="confirmAddDay">确定</n-button>
      <n-button size="small" tertiary @click="cancelAddDay">取消</n-button>
    </div>

    <n-card v-for="(day, dayIdx) in list" :key="day.weekday" size="small" :bordered="true" style="width:100%">
      <template #header>
        <n-space align="center">
          <n-tag size="small" :bordered="false">{{ WEEKDAY_LABELS[day.weekday] }}</n-tag>
          <n-text depth="3" style="font-size:12px;">
            周期 {{ cycleOf(day) }} 周<span v-if="timetableByWeekday[day.weekday]"> · 作息表「{{ timetableByWeekday[day.weekday] }}」</span>
          </n-text>
        </n-space>
      </template>
      <template #header-extra>
        <n-button size="small" tertiary type="error" @click="removeDay(dayIdx)">移除当天</n-button>
      </template>

      <n-space vertical style="width:100%">
        <n-space align="center">
          <n-text depth="3" style="font-size:12px;">课表预览</n-text>
          <n-button v-for="week in cycleOf(day)" :key="week" size="tiny"
                    :type="previewWeek(day) === week ? 'primary' : 'default'"
                    @click="setPreviewWeek(day, week)">第 {{ week }} 周</n-button>
          <n-tag v-if="isCurrentWeek(day)" size="tiny" type="success" :bordered="false">本周</n-tag>
          <n-text v-else-if="cycleOf(day) > 1" depth="3" style="font-size:12px;">
            本周执行第 {{ defaultPreviewWeek(day) }} 周
            <n-button size="tiny" text type="primary" @click="setPreviewWeek(day, defaultPreviewWeek(day))">回到本周</n-button>
          </n-text>
        </n-space>

        <div class="pr-bar">
          <template v-for="(period, periodIdx) in day.periods" :key="period.no">
            <div class="pr-cell">
              <span class="pr-index">{{ period.no }}</span>
              <span class="pr-subject">{{ subjectAt(period, previewWeek(day)) || '—' }}</span>
            </div>
            <div v-if="dividersOf(day.weekday).includes(Number(period.no) - 1)" class="pr-divider"></div>
          </template>
        </div>

        <div v-for="(period, periodIdx) in day.periods" :key="period.no" class="pr-row">
          <div class="pr-row-label">第 {{ period.no }} 节</div>
          <div class="pr-row-slots">
            <div v-for="(week, weekIdx) in period.weeks" :key="weekIdx" class="pr-slot">
              <span class="pr-slot-label">第 {{ weekIdx + 1 }} 周</span>
              <n-select :value="week" :options="subjectOptions" size="small" placeholder="选科目" style="width:110px"
                        @update:value="v => setWeek(dayIdx, periodIdx, weekIdx, v)" />
              <n-button size="tiny" tertiary type="error" @click="removeWeek(dayIdx, periodIdx, weekIdx)">删除</n-button>
            </div>
            <n-button size="tiny" tertiary @click="addWeek(dayIdx, periodIdx)">＋周</n-button>
          </div>
          <n-button size="tiny" tertiary type="error" @click="removePeriod(dayIdx, periodIdx)">删除该节</n-button>
        </div>

        <n-space align="center">
          <n-text depth="3" style="font-size:12px;">第</n-text>
          <n-input-number :value="pendingNo(day)" :min="1" :max="30" :show-button="false" size="small"
                          style="width:70px" @update:value="v => setPendingNo(day, v)" />
          <n-text depth="3" style="font-size:12px;">节</n-text>
          <n-button size="small" tertiary @click="addPeriod(dayIdx)">添加一节</n-button>
        </n-space>
      </n-space>
    </n-card>
  </n-space>
</template>

<style scoped>
.pr-add {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px dashed var(--n-border-color, #d0d0d6);
  border-radius: 6px;
}

.pr-add-label {
  font-size: 12px;
  opacity: 0.7;
}

.pr-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--n-border-color, #e0e0e6);
  border-radius: 6px;
}

.pr-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 34px;
  padding: 2px 6px;
  background: rgba(128, 128, 128, 0.12);
  border-radius: 4px;
}

.pr-index {
  font-size: 11px;
  line-height: 1;
  opacity: 0.6;
}

.pr-subject {
  font-size: 18px;
  line-height: 1.2;
}

.pr-divider {
  width: 2px;
  height: 28px;
  background: var(--n-border-color, #c8c8cc);
  border-radius: 1px;
}

.pr-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
}

.pr-row-label {
  width: 70px;
  padding-top: 6px;
  text-align: right;
}

.pr-row-slots {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 8px;
}

.pr-slot {
  display: flex;
  align-items: center;
  gap: 4px;
}

.pr-slot-label {
  font-size: 11px;
  color: #888;
}
</style>
