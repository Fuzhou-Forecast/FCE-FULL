<script setup>
import { ref } from 'vue'
import { API_BASE } from '../config'
import {
  windCn, visCnKm, visCnMi, wxCn, cloudsCnFromRaw, trendCn,
  ktToMs, fmtBj, fmtBjFull, dirCn, tafTempsFromFcsts, fcstLabel, fcstValid,
} from '../utils/wx'

const COMMON = ['ZBAA', 'ZSPD', 'ZGGG', 'ZUUU', 'VHHH', 'RJTT', 'EGLL', 'KJFK']

const query = ref('')
const loading = ref(false)
const error = ref('')
const metars = ref([])
const tafs = ref([])
const tab = ref('metar')
const updatedAt = ref('')
let querySeq = 0 // 查询序号：连续点两个常用机场时，慢回来的旧结果不能覆盖新的

function normalize(list) {
  return (list || []).map((x) => ({
    icao: x.icaoId,
    name: (x.name || '').replace(/\s*\(.*?\)\s*$/, ''),
    raw: x.rawOb || x.rawTAF,
    reportTime: x.reportTime || x.issueTime,
    issueTime: x.issueTime,
    validFrom: x.validTimeFrom,
    validTo: x.validTimeTo,
    temp: x.temp ?? null,
    dewp: x.dewp ?? null,
    altim: x.altim ?? null,
    wdir: x.wdir ?? null,
    wspd: x.wspd ?? null,
    visib: x.visib ?? null,
    wx: x.wxString || '',
    clouds: x.clouds || null,
    // 预报组的天气现象字段叫 wxString：不映射成 wx 的话每个预报组都会显示"无天气现象"
    fcsts: (x.fcsts || []).map((f) => ({ ...f, wx: f.wxString || '' })),
  }))
}

async function fetchWx(type, ids) {
  let res
  try {
    res = await fetch(`${API_BASE}/api/weather/${type}?ids=${encodeURIComponent(ids)}`)
  } catch {
    throw new Error('无法连接飞控服务器，请检查网络后重试')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.data) {
    throw new Error(body?.message || `查询失败（HTTP ${res.status}）`)
  }
  return normalize(body.data)
}

async function onQuery() {
  error.value = ''
  const ids = query.value.trim().toUpperCase()
  if (!ids) {
    error.value = '请输入机场代码（ICAO，如 ZBAA）'
    return
  }
  const seq = ++querySeq
  loading.value = true
  try {
    const [m, t] = await Promise.all([fetchWx('metar', ids), fetchWx('taf', ids)])
    if (seq !== querySeq) return
    metars.value = m
    tafs.value = t
    tab.value = m.length ? 'metar' : 'taf'
    updatedAt.value = new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  } catch (e) {
    if (seq !== querySeq) return
    metars.value = []
    tafs.value = []
    updatedAt.value = ''
    error.value = e.message
  } finally {
    if (seq === querySeq) loading.value = false
  }
}

function onChip(code) {
  query.value = code
  onQuery()
}

async function copyRaw(raw) {
  try {
    await navigator.clipboard.writeText(raw)
    copied.value = raw
    setTimeout(() => (copied.value = ''), 1500)
  } catch {
    copied.value = ''
  }
}
const copied = ref('')

/* —— 展示格式化 —— */
const fmt = {
  reportTime: (x) => (x.reportTime ? fmtBjFull(x.reportTime) : ''),
  windMetar: (x) => windCn(x.wdir, x.wspd, x.raw),
  windTaf: (f) => windCn(f.wdir, f.wspd, f.rawWind || ''),
  visKm: (x) => visCnKm(x.visib),
  visMi: (f) => visCnMi(f.visib),
  wx: (x) => (x.wx ? wxCn(x.wx) : '无天气现象'),
  cloudsMetar: (x) => cloudsCnFromRaw(x.raw) || '无重要云',
  cloudsFcst: (f) => (f.clouds?.length ? f.clouds.map((c) => (c.cover === 'NSC' || c.cover === 'SKC' ? '无重要云' : c.cover === 'VV' ? '不明云层' : `${{ FEW: '少量云', SCT: '疏云', BKN: '多云', OVC: '阴天' }[c.cover] || c.cover} ${c.base} 英尺`)).join('；') || '无重要云' : '无重要云'),
  tempDew: (x) => (x.temp === null || x.temp === undefined ? '' : `${x.temp}℃ / ${x.dewp ?? '-'}℃`),
  qnh: (x) => (x.altim ? `${x.altim} hPa` : ''),
  trend: (x) => trendCn(x.raw),
  validRange: (x) => `${fmtBj(x.validFrom)} — ${fmtBj(x.validTo)}`,
  temps: (x) => tafTempsFromFcsts(x.fcsts),
}
</script>

<template>
  <div class="wx">
    <p class="lead">METAR 例行天气报告与 TAF 机场预报，原文加中文翻译对照显示。页面中的时间均为北京时间（报文原文里的时间码为 UTC）。</p>

    <form class="search" @submit.prevent="onQuery">
      <input v-model="query" class="input" type="text" placeholder="输入机场代码（ICAO，如 ZBAA）" />
      <button class="go" type="submit" :disabled="loading">{{ loading ? '查询中…' : '查询' }}</button>
    </form>

    <div class="chips">
      <span class="chips-label">常用</span>
      <button v-for="c in COMMON" :key="c" class="chip" type="button" @click="onChip(c)">{{ c }}</button>
    </div>

    <p v-if="error" class="msg error">{{ error }}</p>
    <p v-if="updatedAt" class="updated">更新于 {{ updatedAt }} · 共 {{ metars.length }} 条 METAR / {{ tafs.length }} 条 TAF</p>

    <div v-if="metars.length || tafs.length" class="tabs">
      <button class="tab" :class="{ active: tab === 'metar' }" type="button" @click="tab = 'metar'">
        METAR <i>{{ metars.length }}</i>
      </button>
      <button class="tab" :class="{ active: tab === 'taf' }" type="button" @click="tab = 'taf'">
        TAF <i>{{ tafs.length }}</i>
      </button>
    </div>

    <!-- METAR 卡片 -->
    <div v-if="tab === 'metar'">
      <p v-if="!metars.length" class="empty">{{ loading ? '' : '暂无 METAR 数据' }}</p>
      <article v-for="x in metars" :key="x.icao + x.raw" class="card">
        <header class="card-head">
          <span class="icao">{{ x.icao }}</span>
          <span class="name">{{ x.name }}</span>
        </header>
        <div class="raw-row">
          <code class="raw">{{ x.raw }}</code>
          <button class="copy" type="button" @click="copyRaw(x.raw)">{{ copied === x.raw ? '已复制' : '复制' }}</button>
        </div>
        <dl class="fields">
          <div class="row"><dt>报告类型</dt><dd>METAR</dd><dt class="gap">观测时间</dt><dd>{{ fmt.reportTime(x) }}</dd></div>
          <div class="row"><dt>风</dt><dd class="wide">{{ fmt.windMetar(x) || '-' }}</dd></div>
          <div class="row"><dt>能见度</dt><dd>{{ fmt.visKm(x) || '-' }}</dd><dt class="gap">天气现象</dt><dd>{{ fmt.wx(x) }}</dd></div>
          <div class="row"><dt>云</dt><dd class="wide">{{ fmt.cloudsMetar(x) }}</dd></div>
          <div class="row"><dt>温度 / 露点</dt><dd>{{ fmt.tempDew(x) || '-' }}</dd><dt class="gap">修正海压</dt><dd>{{ fmt.qnh(x) || '-' }}</dd></div>
          <div class="row" v-if="fmt.trend(x)"><dt>趋势</dt><dd class="wide">{{ fmt.trend(x) }}</dd></div>
        </dl>
      </article>
    </div>

    <!-- TAF 卡片 -->
    <div v-else>
      <p v-if="!tafs.length" class="empty">{{ loading ? '' : '暂无 TAF 数据' }}</p>
      <article v-for="x in tafs" :key="x.icao + x.raw" class="card">
        <header class="card-head">
          <span class="icao">{{ x.icao }}</span>
          <span class="name">{{ x.name }}</span>
          <span class="valid">{{ fmt.validRange(x) }}</span>
        </header>
        <div class="raw-row">
          <code class="raw">{{ x.raw }}</code>
          <button class="copy" type="button" @click="copyRaw(x.raw)">{{ copied === x.raw ? '已复制' : '复制' }}</button>
        </div>
        <p class="issue">
          发布时间 {{ fmtBjFull(x.issueTime) }}
          <template v-if="fmt.temps(x).max"> · 最高 {{ fmt.temps(x).max.temp }}℃（{{ fmt.temps(x).max.at }}）</template>
          <template v-if="fmt.temps(x).min"> · 最低 {{ fmt.temps(x).min.temp }}℃（{{ fmt.temps(x).min.at }}）</template>
        </p>
        <section v-for="(f, i) in x.fcsts" :key="i" class="fcst">
          <div class="fcst-head">
            <b>{{ fcstLabel(f) }}</b>
            <span>{{ fcstValid(f) }}</span>
          </div>
          <dl class="fields">
            <div class="row"><dt>风</dt><dd class="wide">{{ fmt.windTaf(f) || '-' }}</dd></div>
            <div class="row"><dt>能见度</dt><dd>{{ fmt.visMi(f) || '-' }}</dd><dt class="gap" v-if="fmt.wx(f) !== '无天气现象'">天气现象</dt><dd v-if="fmt.wx(f) !== '无天气现象'">{{ fmt.wx(f) }}</dd></div>
            <div class="row"><dt>云</dt><dd class="wide">{{ fmt.cloudsFcst(f) }}</dd></div>
          </dl>
        </section>
      </article>
    </div>
  </div>
</template>

<style scoped>
.wx {
  max-width: 980px;
}

.lead {
  color: var(--text-dim);
  font-size: 13.5px;
  margin: -6px 0 18px;
}

.search {
  display: flex;
  gap: 10px;
}

.input {
  flex: 1;
  padding: 11px 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--text);
  outline: none;
  transition: border-color 0.2s;
}

.input:focus {
  border-color: var(--text-dim);
}

.go {
  padding: 11px 26px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
  transition: background 0.2s;
}

.go:hover {
  background: var(--accent-strong);
}

.chips {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 14px 0 6px;
  flex-wrap: wrap;
}

.chips-label {
  font-size: 12.5px;
  color: var(--text-dim);
}

.chip {
  font-size: 12.5px;
  padding: 4px 12px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  transition: color 0.2s, border-color 0.2s;
}

.chip:hover {
  color: var(--text);
  border-color: var(--text-dim);
}

.msg {
  font-size: 13px;
  margin-top: 14px;
}

.msg.error {
  color: var(--danger);
}

.updated {
  font-size: 12.5px;
  color: var(--text-dim);
  margin: 10px 0 14px;
}

.tabs {
  display: flex;
  gap: 18px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 20px;
}

.tab {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.08em;
  padding: 10px 4px;
  color: var(--text-dim);
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  transition: color 0.2s, border-color 0.2s;
}

.tab i {
  font-style: normal;
  font-size: 11px;
  margin-left: 4px;
}

.tab.active {
  color: var(--text);
  border-color: var(--text);
}

.empty {
  color: var(--text-dim);
  font-size: 13.5px;
}

.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  margin-bottom: 18px;
  overflow: hidden;
}

.card-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--line);
}

.icao {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.name {
  font-size: 13px;
  color: var(--text-dim);
}

.valid {
  margin-left: auto;
  font-size: 12.5px;
  color: var(--text-dim);
}

.raw-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--line);
  background: var(--hover);
}

.raw {
  flex: 1;
  font-family: 'Cascadia Mono', Consolas, monospace;
  font-size: 13px;
  letter-spacing: 0.02em;
  overflow-wrap: anywhere;
}

.copy {
  font-size: 12px;
  padding: 4px 12px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  flex-shrink: 0;
  transition: color 0.2s, border-color 0.2s;
}

.copy:hover {
  color: var(--text);
  border-color: var(--text-dim);
}

.fields {
  padding: 6px 20px 14px;
}

.row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px dashed var(--line);
  font-size: 13px;
}

.row:last-child {
  border-bottom: none;
}

.row dt {
  width: 90px;
  flex-shrink: 0;
  color: var(--text-dim);
}

.row dt.gap {
  margin-left: 24px;
}

.row dd {
  margin: 0;
}

.row dd.wide {
  flex: 1;
}

.issue {
  font-size: 12.5px;
  color: var(--text-dim);
  padding: 10px 20px;
  border-bottom: 1px solid var(--line);
}

.fcst {
  margin: 12px 20px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
}

.fcst:last-child {
  margin-bottom: 4px;
}

.fcst-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 16px;
  font-size: 13px;
  border-bottom: 1px solid var(--line);
  background: var(--hover);
}

.fcst-head span {
  color: var(--text-dim);
  font-size: 12px;
}

.fcst .fields {
  padding: 4px 16px 8px;
}
</style>
