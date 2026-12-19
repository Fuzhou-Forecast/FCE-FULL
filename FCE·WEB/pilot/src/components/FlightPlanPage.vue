<script setup>
import { onMounted, reactive, ref } from 'vue'
import SelectMenu from './SelectMenu.vue'
import { API_BASE, } from '../config'
import { fetchMe, getToken, submitFlightPlan } from '../api'

/* ICAO FPL 附加信息（field 18）：按协议固定顺序拼入备注，全部选填 */
const FIELDS18 = [
  { key: 'PBN', name: 'Performance-Based Navigation', hint: '基于性能导航；超出部分请附加在 NAV/ 部分', ph: '如 A1B1D1S2' },
  { key: 'NAV', name: 'Navigation Capabilities', hint: '导航能力，包括 PBN 之外独属的能力', ph: '如 GNSS' },
  { key: 'DAT', name: 'Other Data Application', hint: '其他数据应用', ph: '如 CPDLCX' },
  { key: 'SUR', name: 'Other Surv Capability', hint: '其他监视能力', ph: '如 260A' },
  { key: 'DOF', name: 'Date Of Flight', hint: '飞行计划执行日期', ph: '', date: true },
  { key: 'REG', name: 'Aircraft Registration', hint: '航空器注册号', ph: '如 B-1234' },
  { key: 'SEL', name: 'SELCAL Code', hint: '选择性呼叫代码', ph: '如 AFKJ' },
  { key: 'CODE', name: 'Aircraft Address', hint: '24 位 ICAO 机载地址', ph: '如 40F00A' },
  { key: 'RVR', name: 'Runway Visual Range', hint: '特殊运行所需的跑道最低视程', ph: '' },
  { key: 'OPR', name: 'Operator', hint: '航空公司三字码', ph: '如 CES' },
  { key: 'PER', name: 'Performance Category', hint: '飞机的性能类别', ph: '如 D' },
  { key: 'RALT', name: 'Enroute Alternate(s)', hint: '途中备降（ICAO 机场代码）', ph: '如 ZSHC' },
  { key: 'TALT', name: 'Take-off Alternate(s)', hint: '起飞备降（ICAO 机场代码）', ph: '如 ZSQD' },
  { key: 'ORGN', name: 'Flight Plan Originator', hint: '飞行计划制定者', ph: '' },
  { key: 'COM', name: 'Other Communications', hint: '其他通信能力', ph: '' },
  { key: 'EET', name: 'Estimated Elapsed Times', hint: '预计经过时间（分段填写）', ph: '如 ZBPE0032' },
  { key: 'RMK', name: 'Remarks', hint: '额外备注，可备注 TCAS 等', ph: '如 TCAS' },
]

const RULE_OPTIONS = [
  { id: 'I', label: 'IFR - 仪表飞行规则' },
  { id: 'V', label: 'VFR - 目视飞行规则' },
]
const WAKE_OPTIONS = [
  { id: 'L', label: 'L - 轻型' },
  { id: 'M', label: 'M - 中型' },
  { id: 'H', label: 'H - 重型' },
  { id: 'J', label: 'J - 超重型' },
]

const callsign = ref('')
const flightType = ref('I')
const aircraft = ref('')
const wake = ref('M')
const equip = ref('')
const ssr = ref('')
const dep = ref('')
const eobt = ref('')
const cruiseAlt = ref('')
const tas = ref('')
const arr = ref('')
const alternate = ref('')
const eet = ref('')
const fuel = ref('')
const route = ref('')
const items18 = reactive({})
for (const f of FIELDS18) items18[f.key] = ''

const submitting = ref(false)
const msg = ref('')
const msgOk = ref(false)

function resetForm() {
  callsign.value = ''
  flightType.value = 'I'
  aircraft.value = ''
  wake.value = 'M'
  equip.value = ''
  ssr.value = ''
  dep.value = ''
  eobt.value = ''
  cruiseAlt.value = ''
  tas.value = ''
  arr.value = ''
  alternate.value = ''
  eet.value = ''
  fuel.value = ''
  route.value = ''
  for (const f of FIELDS18) items18[f.key] = ''
  msg.value = '' // 不能让上一次的"已提交"提示留在一张空表单旁边
  msgOk.value = false
}

/* 表单一有改动就清掉上一次的提交结果提示 */
function onFormInput() {
  if (msg.value) {
    msg.value = ''
    msgOk.value = false
  }
}

/* 时间字段："23:36" / "2336" 都接受，统一成连飞服务器要求的 4 位 "2336"；不合法返回 '' */
function hm(v) {
  const m = String(v || '').trim().match(/^(\d{1,2}):?(\d{2})$/)
  return m ? `${m[1].padStart(2, '0')}${m[2]}` : ''
}

/* 提交前校验：连飞服务器对格式不对的时间字段是直接丢弃的，不校验就会出现"提示已提交、实际字段是空的" */
function validate() {
  const bad = []
  if (!/^[A-Z0-9_-]{2,12}$/.test(callsign.value.trim().toUpperCase())) bad.push('呼号应为 2~12 位字母、数字、下划线或短横线')
  if (!/^[A-Z0-9]{2,6}$/.test(aircraft.value.trim().toUpperCase())) bad.push('飞机类型应为 2~6 位字母或数字（如 A320）')
  for (const [label, v] of [['离场机场', dep.value], ['到达机场', arr.value], ['备降机场', alternate.value]]) {
    const s = String(v || '').trim().toUpperCase()
    if (s && !/^[A-Z]{4}$/.test(s)) bad.push(`${label}应为 4 位 ICAO 代码（如 ZBAA）`)
  }
  const times = [['离场时间', eobt.value, hm(eobt.value)], ['飞行时间', eet.value, hm(eet.value)], ['滞空时间', fuel.value, hm(fuel.value)]]
  for (const [label, raw, v] of times) {
    if (String(raw).trim() && (!v || Number(v.slice(0, 2)) > 23 || Number(v.slice(2)) > 59)) bad.push(`${label}请按 HH:MM 填写（如 23:36）`)
  }
  for (const [label, v] of [['巡航高度', cruiseAlt.value], ['巡航真空速', tas.value]]) {
    if (String(v).trim() && !/^\d{1,6}$/.test(String(v).trim())) bad.push(`${label}应为纯数字`)
  }
  return bad
}

/* 已通过连飞客户端在线的呼号自动填入（同一账号） */
onMounted(async () => {
  const me = await fetchMe()
  if (!me.ok) return
  try {
    const res = await fetch(`${API_BASE}/api/online`, { headers: { Authorization: `Bearer ${getToken()}` } })
    const body = await res.json().catch(() => null)
    const list = (body?.data?.pilots || []).filter((p) => p.cid === me.user.cid)
    if (list[0] && !callsign.value) callsign.value = list[0].callsign
  } catch { /* 留空即可 */ }
})

async function submit() {
  msg.value = ''
  if (!callsign.value.trim() || !aircraft.value.trim() || !dep.value.trim() || !arr.value.trim()) {
    msg.value = '呼号、飞机类型、离场机场和到达机场为必填项'
    msgOk.value = false
    return
  }
  const bad = validate()
  if (bad.length) {
    msg.value = bad.join('；')
    msgOk.value = false
    return
  }
  const items = {}
  for (const f of FIELDS18) {
    // 航路类字段压成单行：换行会截断发给连飞服务器的协议行
    let v = String(items18[f.key] || '').replace(/\s+/g, ' ').trim()
    if (f.date && v) v = v.replaceAll('-', '') // DOF/ 2026-11-27 → 20261127
    if (v) items[f.key] = v
  }
  if (submitting.value) return
  submitting.value = true
  let r
  try {
    r = await submitFlightPlan({
      callsign: callsign.value.trim().toUpperCase(),
      flightType: flightType.value,
      aircraft: aircraft.value.trim().toUpperCase(),
      wake: wake.value,
      equip: equip.value.trim().toUpperCase(),
      ssr: ssr.value.trim().toUpperCase(),
      dep: dep.value.trim().toUpperCase(),
      eobt: hm(eobt.value),
      cruiseAlt: String(cruiseAlt.value).trim(),
      tas: String(tas.value).trim(),
      arr: arr.value.trim().toUpperCase(),
      alternate: alternate.value.trim().toUpperCase(),
      eet: hm(eet.value),
      fuel: hm(fuel.value),
      route: String(route.value).replace(/\s+/g, ' ').trim(),
      items,
    })
  } finally {
    submitting.value = false
  }
  msg.value = r.message
  msgOk.value = r.ok
}
</script>

<template>
  <div class="fp">
    <p class="lead">
      直接向连飞服务器提交飞行计划，无需连线客户端；提交后 15 分钟内可自行修改，超时或被管制接牌后需要联系管制。
    </p>

    <section class="card" @input="onFormInput">
      <h2 class="card-title">飞行计划</h2>
      <div class="grid">
        <label class="field">
          <span class="k">呼号</span>
          <input v-model="callsign" class="input" type="text" placeholder="CES1234" />
        </label>
        <label class="field">
          <span class="k">飞行类型</span>
          <SelectMenu v-model="flightType" :options="RULE_OPTIONS" />
        </label>
        <label class="field">
          <span class="k">飞机类型（ICAO）</span>
          <input v-model="aircraft" class="input" type="text" placeholder="A320" />
        </label>
        <label class="field">
          <span class="k">尾流分类</span>
          <SelectMenu v-model="wake" :options="WAKE_OPTIONS" />
        </label>
        <label class="field">
          <span class="k">设备代码（ICAO/FAA）</span>
          <input v-model="equip" class="input" type="text" placeholder="ICAO 如 SDE3FGHIRWY，FAA 填单个字母 L" />
        </label>
        <label class="field">
          <span class="k">二次雷达代码（仅 ICAO）</span>
          <input v-model="ssr" class="input" type="text" placeholder="如 LB1D1" />
        </label>
        <label class="field">
          <span class="k">离场机场（ICAO）</span>
          <input v-model="dep" class="input" type="text" placeholder="ZSSS" />
        </label>
        <label class="field">
          <span class="k">离场时间（HHMM）</span>
          <input v-model="eobt" class="input" type="text" placeholder="2336" />
        </label>
        <label class="field">
          <span class="k">巡航高度（ft）</span>
          <input v-model="cruiseAlt" class="input" type="text" placeholder="9000" />
        </label>
        <label class="field">
          <span class="k">巡航真空速（knots）</span>
          <input v-model="tas" class="input" type="text" placeholder="450" />
        </label>
        <label class="field">
          <span class="k">到达机场（ICAO）</span>
          <input v-model="arr" class="input" type="text" placeholder="ZGHA" />
        </label>
        <label class="field">
          <span class="k">备降机场（ICAO）</span>
          <input v-model="alternate" class="input" type="text" placeholder="ZHHH" />
        </label>
        <label class="field">
          <span class="k">飞行时间（HHMM）</span>
          <input v-model="eet" class="input" type="text" placeholder="0130" />
        </label>
        <label class="field">
          <span class="k">滞空时间（HHMM）</span>
          <input v-model="fuel" class="input" type="text" placeholder="0230" />
        </label>
      </div>
      <label class="field wide">
        <span class="k">航路</span>
        <textarea v-model="route" class="input area" rows="3" placeholder="如 AHFL VENOS A588 W206 DUMET"></textarea>
      </label>
    </section>

    <section class="card">
      <h2 class="card-title">附加信息（选填）</h2>
      <p class="card-sub">以下为 ICAO FPL 附加信息，不知道写什么可以留空</p>
      <div class="grid three">
        <label v-for="f in FIELDS18" :key="f.key" class="field">
          <span class="k">{{ f.key }}/ <i class="fname">{{ f.name }}</i></span>
          <span class="hint">{{ f.hint }}</span>
          <input
            v-if="f.date"
            v-model="items18[f.key]"
            class="input"
            type="date"
          />
          <input v-else v-model="items18[f.key]" class="input" type="text" :placeholder="f.ph" />
        </label>
      </div>
    </section>

    <div class="actions">
      <button class="go" type="button" :disabled="submitting" @click="submit">
        {{ submitting ? '提交中…' : '提交飞行计划' }}
      </button>
      <button class="reset" type="button" @click="resetForm">重置</button>
    </div>
    <p v-if="msg" class="result" :class="msgOk ? 'ok' : 'err'">{{ msg }}</p>
  </div>
</template>

<style scoped>
.fp { max-width: 980px; }

.lead {
  color: var(--text-dim);
  font-size: 13.5px;
  margin: -6px 0 18px;
}

.card {
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 8px;
  padding: 16px 18px 18px;
  margin-bottom: 16px;
}

.card-title {
  font-size: 14.5px;
  font-weight: 700;
  margin-bottom: 4px;
}

.card-sub {
  color: var(--text-dim);
  font-size: 12px;
  margin-bottom: 14px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px 18px;
}

.grid.three {
  grid-template-columns: repeat(3, 1fr);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field.wide { margin-top: 12px; }

.k {
  font-size: 12px;
  color: var(--text-dim);
}

.fname {
  font-style: normal;
  opacity: 0.75;
}

.hint {
  font-size: 11px;
  color: var(--text-dim);
  opacity: 0.85;
  margin-top: -4px;
}

.input {
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong, var(--panel));
  color: var(--text);
  outline: none;
  transition: border-color 0.2s;
  font-size: 13px;
}

.input:focus { border-color: var(--accent); }

.area { resize: vertical; min-height: 64px; }

.actions {
  display: flex;
  gap: 12px;
  align-items: center;
}

.go {
  padding: 11px 28px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
  transition: background 0.2s;
}

.go:hover { background: var(--accent-strong); }
.go:disabled { opacity: 0.6; cursor: not-allowed; }

.reset {
  padding: 11px 22px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  transition: color 0.2s, border-color 0.2s;
}

.reset:hover { color: var(--text); border-color: var(--text-dim); }

.result { margin-top: 12px; font-size: 13px; }
.result.ok { color: var(--accent); }
.result.err { color: var(--danger); }

@media (max-width: 860px) {
  .grid,
  .grid.three { grid-template-columns: 1fr; }
}
</style>
