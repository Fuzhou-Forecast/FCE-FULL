<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { API_BASE } from '../config'
import { fetchMe, getToken } from '../api'

/* 月历：默认显示当月，可前后切换，一键回到今天 */
const today = new Date()
const viewYear = ref(today.getFullYear())
const viewMonth = ref(today.getMonth()) // 0-11
const props = defineProps({ activityId: { type: [Number, String], default: null } })

const activities = ref([])
const selected = ref(null) // 选中的活动对象
const signupFor = ref(null) // 当前报名弹窗 { role: 'pilot' | 'atc' }
const signupCallsign = ref('')
const signupExtra = ref('')
const signupMsg = ref('')
const detailMsg = ref('') // 详情页上的报名/取消结果提示（不经过弹窗的操作）
const signedCid = ref(0)
const myRating = ref(1)

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

const monthTitle = computed(() => `${viewYear.value} 年 ${viewMonth.value + 1} 月`)

// 当月网格：42 格（6 行），含前后月补位
const grid = computed(() => {
  const y = viewYear.value
  const m = viewMonth.value
  const first = new Date(y, m, 1)
  const startOffset = first.getDay() // 周日=0
  const cells = []
  const start = new Date(y, m, 1 - startOffset)
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    cells.push({
      key,
      day: d.getDate(),
      inMonth: d.getMonth() === m,
      events: activities.value.filter((a) => a.date === key),
    })
  }
  return cells
})

/* 活动开始时刻：日期 + 时间按北京时间解析。
   时间是自由文本，全角冒号（19：00）之类的写法也要兼容，否则会得到 Invalid Date、倒计时直接显示"已到时间" */
function startMs(a) {
  if (!a?.date) return NaN
  const t = String(a.time || '00:00').replace(/：/g, ':').trim()
  const m = t.match(/^(\d{1,2}):(\d{2})/)
  const hh = m ? m[1].padStart(2, '0') : '00'
  const mm = m ? m[2] : '00'
  const ts = Date.parse(`${a.date}T${hh}:${mm}:00+08:00`)
  return Number.isFinite(ts) ? ts : NaN
}

/* 近期活动：优先取最近一场还没开始的；都过去了就取最近结束的那场 */
const recentActivity = computed(() => {
  const now = Date.now()
  const list = activities.value.filter((a) => a.status !== '已结束')
  const timed = list.map((a) => ({ a, s: startMs(a) })).filter((x) => Number.isFinite(x.s))
  const upcoming = timed.filter((x) => x.s >= now).sort((p, q) => p.s - q.s)
  if (upcoming.length) return upcoming[0].a
  const past = timed.slice().sort((p, q) => q.s - p.s)
  return past[0]?.a || list[0] || null
})

const STATUS_CLASS = { 报名中: 'open', 活动中: 'live', 已结束: 'done' }

/* 服务器返回的是 /api/posters/xxx 相对路径，本地开发页在 5275 需要补 API_BASE */
function assetUrl(p) {
  if (!p) return ''
  if (/^(https?:|data:|blob:)/.test(p)) return p
  return API_BASE + p
}

/* 打开某个活动（写进地址栏，可单独分享） */
function openActivity(a) {
  selected.value = a
  signTab.value = 'pilot'
  detailMsg.value = ''
  // 列表可能已经滚动到很下面，进详情要回到顶部
  document.querySelector('.dash .content')?.scrollTo({ top: 0 })
  loadMetars(a)
  if (a && a.seq) window.location.hash = '#/activities/' + a.seq
}

function backToList() {
  selected.value = null
  window.location.hash = '#/activity'
}

function prevMonth() {
  const d = new Date(viewYear.value, viewMonth.value - 1, 1)
  viewYear.value = d.getFullYear()
  viewMonth.value = d.getMonth()
}
function nextMonth() {
  const d = new Date(viewYear.value, viewMonth.value + 1, 1)
  viewYear.value = d.getFullYear()
  viewMonth.value = d.getMonth()
}
function goToday() {
  viewYear.value = today.getFullYear()
  viewMonth.value = today.getMonth()
}

/* 详情信息表（从上到下固定顺序） */
const infoRows = computed(() => {
  const a = selected.value
  if (!a) return []
  return [
    ['标题', a.title || '-'],
    ['活动时间', `${a.date || '-'} ${a.time || ''}`.trim()],
    ['起飞机场', a.dep || '-'],
    ['目的地机场', a.arr || '-'],
    ['航路', a.route || '-'],
    ['航路距离', a.distance || '-'],
    ['发布人', a.publisher || '-'],
    ['NOTAMS', a.notams || '-'],
  ]
})

const signTab = ref('pilot')
const metarDep = ref('')
const metarArr = ref('')
const nowTick = ref(Date.now())
let tickTimer = null

/* 报名剩余时间（到活动开始时刻） */
const countdownText = computed(() => {
  const a = selected.value
  if (!a || !a.date) return '-'
  if (a.status === '已结束') return '已结束'
  const start = startMs(a)
  if (!Number.isFinite(start)) return '-'
  let diff = start - nowTick.value
  if (!Number.isFinite(diff) || diff <= 0) return a.status === '活动中' ? '进行中' : '已到时间'
  const d = Math.floor(diff / 86400000)
  diff -= d * 86400000
  const h = Math.floor(diff / 3600000)
  diff -= h * 3600000
  const m = Math.floor(diff / 60000)
  const sec = Math.floor((diff - m * 60000) / 1000)
  return `${d > 0 ? d + ' 天 ' : ''}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
})

/* 席位频率（详情表用） */
function seatFreq(callsign) {
  const hit = (selected.value?.seats || []).find((x) => x.callsign === callsign)
  return hit?.freq || '-'
}

/* 起降机场 METAR（带请求序号：快速切换活动时，慢响应不能落到新打开的活动上） */
let metarSeq = 0
async function loadMetars(a) {
  const seq = ++metarSeq
  metarDep.value = ''
  metarArr.value = ''
  if (!a) return
  const get = async (icao) => {
    if (!icao) return ''
    try {
      const r = await fetch(`${API_BASE}/api/weather/metar?ids=${encodeURIComponent(icao)}`)
      const b = await r.json()
      const first = Array.isArray(b?.data) ? b.data[0] : null
      return first?.rawOb || ''
    } catch {
      return ''
    }
  }
  const [d, arr] = await Promise.all([get(a.dep), get(a.arr)])
  if (seq !== metarSeq) return
  metarDep.value = d
  metarArr.value = arr
}

onMounted(() => {
  window.addEventListener('hashchange', applyRoute)
  tickTimer = setInterval(() => (nowTick.value = Date.now()), 1000)
})

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', applyRoute)
  if (tickTimer) clearInterval(tickTimer)
})

const myPilotSigned = computed(() => !!(selected.value?.pilots || []).some((x) => x.cid === signedCid.value))
const myAtcSigned = computed(() => !!(selected.value?.atcs || []).some((x) => x.cid === signedCid.value))

/* 席位：按最小权限判断是否可报名 */
function seatOpen(seat) {
  return myRating.value >= (seat.minRating || 1)
}

/* 等级的简短显示 */
const RATING_TEXT = { 1: 'OBS', 2: 'S1', 3: 'S2', 4: 'S3', 5: 'C1', 6: 'C2', 7: 'C3' }

function ratingText(id) {
  return RATING_TEXT[Number(id)] || 'OBS'
}

/* 某席位已被谁报名 */
/* 报名者头像（后端对 QQ 头像是 302 跳转，自定义头像是 PNG）。
   版本号只在列表加载时变一次——不能用 Date.now()：页面每秒因倒计时重渲染，头像会被反复重新请求 */
const avatarVer = ref(Date.now())
const avatarFailed = ref({}) // cid → true：该用户没有头像文件，改显示首字母
function avatarOf(cid) {
  return `${API_BASE}/api/avatars/${cid}?v=${avatarVer.value}`
}

function seatSignedBy(seat) {
  return (selected.value?.atcs || []).find((x) => x.callsign === seat.callsign) || null
}

function seatSigned(seat) {
  return (selected.value?.atcs || []).some((x) => x.callsign === seat.callsign)
}

/* 取消报名（通用） */
async function cancelSignup(role, callsign) {
  await signupRequest('signup/cancel', { role, callsign }, '取消失败')
}

/* 席位按钮：点一次报名，再点一次取消 */
async function toggleSeat(seat) {
  if (selected.value?.status === '已结束') return
  const taker = seatSignedBy(seat)
  if (taker) return taker.cid === signedCid.value ? cancelSignup('atc', seat.callsign) : undefined
  if (!seatOpen(seat)) return
  return signupSeat(seat)
}

/* 飞行员按钮：报名 / 取消 */
async function togglePilot() {
  if (selected.value?.status === '已结束') return
  if (myPilotSigned.value) return cancelSignup('pilot')
  return openSignup('pilot')
}

/* 报名/取消成功后：同时更新列表里的同一个活动——否则返回列表再点进来，看到的还是旧名单 */
function applySignupResult(item) {
  selected.value = item
  detailMsg.value = ''
  const idx = activities.value.findIndex((a) => a.id === item.id)
  if (idx !== -1) activities.value.splice(idx, 1, item)
}

/* 在详情页上直接报名/取消（不经过弹窗）：失败原因要显示在详情页上，不能只写进弹窗里的提示 */
async function signupRequest(path, payload, failText) {
  if (!selected.value) return false
  try {
    const res = await fetch(`${API_BASE}/api/activities/${selected.value.id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify(payload),
    })
    const body = await res.json()
    if (body?.status === 'SUCCESS') {
      applySignupResult(body.data)
      return true
    }
    detailMsg.value = body?.message || failText
  } catch {
    detailMsg.value = '无法连接飞控服务器，请稍后重试'
  }
  return false
}

async function signupSeat(seat) {
  if (!seatOpen(seat)) return
  await signupRequest('signup', { role: 'atc', callsign: seat.callsign, position: seat.callsign }, '报名失败')
}


function openSignup(role) {
  signupFor.value = { role }
  signupCallsign.value = ''
  signupExtra.value = ''
  signupMsg.value = ''
}

async function submitSignup() {
  const cs = signupCallsign.value.trim().toUpperCase()
  const extra = signupExtra.value.trim().toUpperCase()
  if (!cs || !extra) {
    signupMsg.value = signupFor.value.role === 'pilot' ? '请填写航班号和机型代码' : '请填写呼号和席位'
    return
  }
  try {
    const res = await fetch(`${API_BASE}/api/activities/${selected.value.id}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ role: signupFor.value.role, callsign: cs, aircraft: signupFor.value.role === 'pilot' ? extra : '', position: signupFor.value.role === 'atc' ? extra : '' }),
    })
    const body = await res.json()
    if (body?.status === 'SUCCESS') {
      applySignupResult(body.data)
      signupFor.value = null
    } else {
      signupMsg.value = body?.message || '报名失败'
    }
  } catch {
    signupMsg.value = '无法连接飞控服务器'
  }
}

/* 从地址栏 #/activities/<seq> 定位活动 */
let lastRouteHash = null
function applyRoute() {
  const hash = window.location.hash
  const hashId = (hash.match(/^#\/activities\/(\d+)/) || [])[1] || ''
  // 地址栏是事实来源：hash 刚变化时以它为准。
  // 父组件传入的 id 要等下一帧才刷新，此时若优先用它，会出现"地址栏是活动 2、页面还停在活动 1"
  const hashChanged = hash !== lastRouteHash
  lastRouteHash = hash
  const m = hashChanged ? hashId : String(hashId || props.activityId || '')
  // 地址栏里已经没有活动编号（例如浏览器后退、点返回）：关掉详情回到列表
  if (!m) {
    selected.value = null
    return
  }
  const hit = activities.value.find((a) => String(a.seq) === String(m))
  // 由 openActivity 打开时这里会随 hashchange 再触发一次，已选中就不重复拉 METAR
  if (hit && selected.value?.id !== hit.id) {
    selected.value = hit
    loadMetars(hit)
  }
}

onMounted(async () => {
  try {
    const me = await fetchMe()
    if (me?.ok && me.user?.cid) {
      signedCid.value = me.user.cid
      myRating.value = me.user.rating ?? 1
    }
  } catch {}
  try {
    const res = await fetch(`${API_BASE}/api/activities`)
    const body = await res.json()
    if (body?.data) {
      activities.value = body.data
      avatarVer.value = Date.now()
    }
    applyRoute()
  } catch {
    /* 活动数据加载失败时日历仍可用 */
  }
})
</script>

<template>
  <div class="activity">
    <!-- 近期活动 -->
    <div v-if="recentActivity && !selected" class="card-lite recent">
      <p class="recent-title">
        <svg class="rc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
        近期活动
      </p>
      <div class="recent-body">
        <div class="recent-poster">
          <img v-if="recentActivity.poster" :src="assetUrl(recentActivity.poster)" alt="活动海报" />
          <div v-else class="recent-noimg">暂无海报</div>
        </div>
        <div class="recent-main">
          <p class="recent-name">{{ recentActivity.title }}</p>
          <p class="recent-line">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
            {{ recentActivity.date }} {{ recentActivity.time }}
          </p>
          <p class="recent-line">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 21s7-5.4 7-11a7 7 0 1 0-14 0c0 5.6 7 11 7 11Z" /><circle cx="12" cy="10" r="2.4" /></svg>
            {{ recentActivity.dep || '-' }} → {{ recentActivity.arr || '-' }}
          </p>
          <p class="recent-line">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" /></svg>
            {{ recentActivity.distance || '-' }}
          </p>
          <button class="recent-btn" type="button" @click="openActivity(recentActivity)">立刻报名 ›</button>
        </div>
      </div>
    </div>

    <!-- 列表视图：近期活动 + 日历（详情页时整体隐藏） -->
    <template v-if="!selected">
    <div class="calendar card-lite">
      <header class="cal-head">
        <div class="cal-title">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M8 3v4M16 3v4M3 10h18" />
          </svg>
          <span>连飞活动</span>
        </div>
        <div class="cal-nav">
          <button class="nav-btn" type="button" aria-label="上个月" @click="prevMonth">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 6-6 6 6 6" /></svg>
          </button>
          <span class="month">{{ monthTitle }}</span>
          <button class="nav-btn" type="button" aria-label="下个月" @click="nextMonth">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m9.5 6 6 6-6 6" /></svg>
          </button>
          <button class="today-btn" type="button" @click="goToday">今天</button>
        </div>
      </header>

      <div class="cal-grid">
        <div v-for="w in WEEK" :key="w" class="dow">{{ w }}</div>
        <div v-for="c in grid" :key="c.key" class="cell" :class="{ dim: !c.inMonth }">
          <span class="day">{{ c.day }}</span>
          <div v-for="e in c.events" :key="e.id" class="event" :class="STATUS_CLASS[e.status] || 'open'" @click="openActivity(e)">
            <span class="ev-title">{{ e.title }}</span>
          </div>
        </div>
      </div>
    </div>
    </template>

    <!-- 活动详情页 -->
    <div v-if="selected" class="detail-page">
      <div class="dp-head">
        <button class="back-btn" type="button" @click="backToList">‹</button>
        <h1 class="dp-title">{{ selected.title }}</h1>
      </div>

      <div class="dp-top">
        <!-- 左：大海报 -->
        <div class="dp-poster">
          <img v-if="selected.poster" :src="assetUrl(selected.poster)" alt="活动海报" @error="$event.target.style.display = 'none'" />
          <div v-else class="dp-poster-empty">暂无海报</div>
        </div>

        <!-- 右：信息表 -->
        <div class="dp-info">
          <div v-for="(row, i) in infoRows" :key="i" class="dp-row" :class="{ notams: row[0] === 'NOTAMS' }">
            <span class="dp-label">{{ row[0] }}</span>
            <span class="dp-value">{{ row[1] }}</span>
          </div>
          <div class="dp-row">
            <span class="dp-label">立刻报名</span>
            <span class="dp-value dp-signup">
              <button
                class="sign-btn"
                :class="{ cancel: myPilotSigned }"
                type="button"
                :disabled="selected.status === '已结束' || (myAtcSigned && !myPilotSigned)"
                @click="togglePilot"
              >{{ myPilotSigned ? '取消报名' : myAtcSigned ? '已报管制' : '飞行员报名' }}</button>
            </span>
          </div>
          <!-- 席位直接报名 / 取消报名失败时的原因（原先只写进弹窗里的提示，在这里完全看不到） -->
          <p v-if="detailMsg" class="dp-msg">{{ detailMsg }}</p>
        </div>
      </div>

      <!-- 统计卡 -->
      <div class="dp-stats">
        <div class="dp-stat">
          <span class="ds-label">飞行员报名数</span>
          <b class="ds-value">{{ (selected.pilots || []).length }}</b>
        </div>
        <div class="dp-stat">
          <span class="ds-label">管制员报名数</span>
          <b class="ds-value">{{ (selected.atcs || []).length }}</b>
        </div>
        <div class="dp-stat">
          <span class="ds-label">报名剩余时间</span>
          <b class="ds-value">{{ countdownText }}</b>
        </div>
        <div class="dp-stat dp-status" :class="STATUS_CLASS[selected.status] || 'open'">
          <span class="ds-label">活动状态</span>
          <b class="ds-value">{{ selected.status || '报名中' }}</b>
        </div>
      </div>

      <!-- 起降机场 METAR -->
      <div class="dp-mets">
        <div class="met-box">
          <p class="met-name">{{ selected.dep || '出发机场' }}</p>
          <p class="met-text">{{ metarDep || '暂无报文' }}</p>
        </div>
        <div class="met-box">
          <p class="met-name">{{ selected.arr || '到达机场' }}</p>
          <p class="met-text">{{ metarArr || '暂无报文' }}</p>
        </div>
      </div>

      <!-- 报名列表 -->
      <div class="dp-lists">
        <div class="dp-tabs">
          <button class="dp-tab" :class="{ active: signTab === 'pilot' }" type="button" @click="signTab = 'pilot'">飞行员（{{ (selected.pilots || []).length }}）</button>
          <button class="dp-tab" :class="{ active: signTab === 'atc' }" type="button" @click="signTab = 'atc'">管制员（{{ (selected.atcs || []).length }}）</button>
        </div>
        <!-- 管制员标签：席位卡片（含报名者头像） -->
        <div v-if="signTab === 'atc'" class="sc-list tab-seats">
          <div v-for="(seat, i) in selected.seats || []" :key="i" class="sc-card">
            <div class="sc-avatar">
              <template v-if="seatSignedBy(seat)">
                <img v-if="!avatarFailed[seatSignedBy(seat).cid]" :src="avatarOf(seatSignedBy(seat).cid)" alt="头像" @error="avatarFailed[seatSignedBy(seat).cid] = true" />
                <span v-else>{{ (seatSignedBy(seat).username || '?').charAt(0).toUpperCase() }}</span>
              </template>
              <span v-else>{{ (seat.callsign || '?').charAt(0) }}</span>
            </div>
            <div class="sc-main">
              <div class="sc-line1">
                <span class="sc-cs">{{ seat.callsign }}</span>
                <span class="sc-badge">{{ ratingText(seat.minRating) }}</span>
              </div>
              <p class="sc-cid">
                {{ seatSignedBy(seat) ? seatSignedBy(seat).username + '（CID ' + seatSignedBy(seat).cid + '）' : 'CID: 未报名' }}
              </p>
              <div class="sc-chips">
                <span class="sc-chip freq">{{ seat.freq || '-' }}</span>
                <span class="sc-chip" :class="seatSignedBy(seat) ? 'signed' : 'free'">{{ seatSignedBy(seat) ? '已报名' : '未报名' }}</span>
                <span v-if="seat.programTower" class="sc-chip">程序塔</span>
                <!-- 别人已占用的席位显示"已占用"且不可点，不能对所有人都显示成"取消报名" -->
                <button
                  class="sc-btn"
                  :class="{ cancel: !!seatSignedBy(seat) && seatSignedBy(seat).cid === signedCid }"
                  type="button"
                  :disabled="selected.status === '已结束' || (seatSignedBy(seat) ? seatSignedBy(seat).cid !== signedCid : (!seatOpen(seat) || myPilotSigned))"
                  @click="toggleSeat(seat)"
                >{{ seatSignedBy(seat) ? (seatSignedBy(seat).cid === signedCid ? '取消报名' : '已占用') : myPilotSigned ? '已报机组' : seatOpen(seat) ? '立刻报名' : '权限不足' }}</button>
              </div>
            </div>
          </div>
          <p v-if="!(selected.seats || []).length" class="empty">该活动没有开放管制席位</p>
        </div>

        <!-- 飞行员标签：报名卡片（含头像） -->
        <div v-if="signTab === 'pilot'" class="sc-list tab-seats">
          <div v-for="(p, i) in selected.pilots || []" :key="i" class="sc-card">
            <div class="sc-avatar">
              <!-- 没有头像文件（默认字母头像的用户，接口返回 404）时显示用户名首字母 -->
              <img v-if="!avatarFailed[p.cid]" :src="avatarOf(p.cid)" alt="头像" @error="avatarFailed[p.cid] = true" />
              <span v-else>{{ (p.username || '?').charAt(0).toUpperCase() }}</span>
            </div>
            <div class="sc-main">
              <div class="sc-line1">
                <span class="sc-cs">{{ p.callsign }}</span>
                <span class="sc-badge">{{ p.aircraft || '-' }}</span>
              </div>
              <p class="sc-cid">{{ p.username }}（CID {{ p.cid }}）</p>
            </div>
          </div>
          <p v-if="!(selected.pilots || []).length" class="empty">暂无飞行员报名</p>
        </div>
      </div>
    </div>

    <!-- 报名弹窗 -->
    <div v-if="signupFor" class="modal-mask">
      <div class="modal">
        <p class="m-title">{{ signupFor.role === 'pilot' ? '飞行员报名' : '管制员报名' }}</p>
        <p class="m-sub">{{ selected?.title }} · {{ selected?.date }} {{ selected?.time }}</p>
        <input v-model="signupCallsign" class="m-input" :placeholder="signupFor.role === 'pilot' ? '航班号（如 CCA1121、CES1658）' : '呼号（如 ZSPH_TWR）'" />
        <input v-model="signupExtra" class="m-input" :placeholder="signupFor.role === 'pilot' ? '机型代码（如 A320、B738）' : '席位（如 TWR、APP、CTR）'" />
        <p v-if="signupMsg" class="m-msg">{{ signupMsg }}</p>
        <div class="m-actions">
          <button class="btn-ghost" type="button" @click="signupFor = null">取消</button>
          <button class="btn-send" type="button" @click="submitSignup">提交报名</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.activity {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card-lite {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
}

.cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line);
}

.cal-title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 15px;
  font-weight: 600;
}

.cal-title .icon {
  width: 18px;
  height: 18px;
  color: var(--text);
}

.cal-nav {
  display: flex;
  align-items: center;
  gap: 8px;
}

.nav-btn {
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  transition: color 0.2s, border-color 0.2s;
}

.nav-btn:hover {
  color: var(--text);
  border-color: var(--text-dim);
}

.nav-btn svg {
  width: 15px;
  height: 15px;
}

.month {
  font-size: 14px;
  font-weight: 600;
  min-width: 110px;
  text-align: center;
}

.today-btn {
  font-size: 13px;
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  transition: color 0.2s, border-color 0.2s;
}

.today-btn:hover {
  color: var(--text);
  border-color: var(--text-dim);
}

.cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  padding: 0 16px 16px;
}

.dow {
  text-align: center;
  font-size: 12.5px;
  color: var(--text-dim);
  padding: 8px 0;
}

.cell {
  min-height: 68px;
  padding: 6px;
  text-align: center;
  border-radius: 8px;
  border: 1px solid var(--line);
  margin: -1px 0 0 -1px;
}

.cell.dim .day {
  color: var(--text-dim);
  opacity: 0.45;
}

.cell.dim {
  background: transparent;
}

.day {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  font-size: 13.5px;
}

.event {
  margin-top: 4px;
  padding: 4px 6px;
  border-radius: 6px;
  background: var(--hover);
  border: 1px solid var(--line);
  cursor: pointer;
  overflow: hidden;
}

.event:hover {
  border-color: var(--text-dim);
}

.ev-title {
  font-size: 11px;
  display: block;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 活动详情页（图四布局） */
.detail-page { display: flex; flex-direction: column; gap: 14px; }

.dp-head { display: flex; align-items: center; gap: 10px; }

.dp-title { font-size: 18px; font-weight: 700; }

.dp-top { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(280px, 1fr); gap: 14px; align-items: stretch; }

.dp-poster {
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: #0d0d0d;
  min-height: 200px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.dp-poster img {
  width: 100%;
  height: auto;
  max-height: 460px;
  object-fit: contain;
  display: block;
  background: #0d0d0d;
}
.dp-poster-empty { font-size: 13px; color: var(--text-dim); }

.dp-info {
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--card-bg);
}

.dp-row {
  display: flex;
  gap: 12px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
  align-items: baseline;
  flex: 1;
}

.dp-row:last-child { border-bottom: none; }
.dp-row.notams .dp-value { white-space: pre-wrap; line-height: 1.6; }

.dp-msg {
  margin-top: 10px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--danger);
}

.dp-label { flex-shrink: 0; width: 92px; color: var(--text-dim); }
.dp-value { flex: 1; word-break: break-all; }

.dp-signup { display: flex; gap: 8px; flex-wrap: wrap; }

/* 席位卡片（管制员标签内） */
.tab-seats { padding: 14px 14px 4px; }

/* 席位卡片 */
.seat-cards { display: flex; flex-direction: column; gap: 10px; }
.sc-title { font-size: 13.5px; font-weight: 700; }

.sc-list { display: flex; flex-direction: column; gap: 10px; }

.sc-card {
  display: flex;
  gap: 14px;
  align-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 12px 16px;
}

.sc-avatar {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--hover);
  border: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  font-weight: 700;
  color: var(--text-dim);
  flex-shrink: 0;
  overflow: hidden;
}

.sc-avatar img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }

.tab-seats .empty { font-size: 13px; color: var(--text-dim); padding: 14px 4px; }

.sc-main { flex: 1; min-width: 0; }

.sc-line1 { display: flex; align-items: center; gap: 8px; }

.sc-cs { font-size: 15px; font-weight: 700; }

.sc-badge {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--text-dim);
  color: var(--text);
}

.sc-cid { font-size: 12px; color: var(--text-dim); margin: 3px 0 6px; }

.sc-chips { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.sc-chip {
  font-size: 11.5px;
  padding: 2px 10px;
  border-radius: 4px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.sc-chip.freq { border-color: #2f7fd6; color: #2f7fd6; }
.sc-chip.free { border-color: #c9932f; color: #c9932f; }
.sc-chip.signed { border-color: var(--text); color: var(--text); }

.sc-btn {
  font-size: 12px;
  font-weight: 600;
  padding: 5px 14px;
  border-radius: 6px;
  border: 1px solid #2f7fd6;
  color: #2f7fd6;
}

.sc-btn:hover:not(:disabled) { background: #2f7fd6; color: #fff; }

.sc-btn.cancel { border-color: var(--text-dim); color: var(--text-dim); }
.sc-btn.cancel:hover:not(:disabled) { background: transparent; border-color: #b83030; color: #b83030; }

.sc-btn:disabled {
  border-color: var(--line);
  color: var(--text-dim);
  opacity: 0.6;
  cursor: not-allowed;
}

.dp-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }

.dp-stat {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ds-label { font-size: 11.5px; color: var(--text-dim); }
.ds-value { font-size: 14px; font-weight: 700; }

.dp-status.open { border-color: #3fa05a; }
.dp-status.open .ds-value { color: #3fa05a; }
.dp-status.live { border-color: #2f7fd6; }
.dp-status.live .ds-value { color: #2f7fd6; }
.dp-status.done .ds-value { color: var(--text-dim); }

.dp-mets { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

.met-box {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 12px 14px;
}

.met-name { font-size: 12.5px; font-weight: 600; margin-bottom: 6px; }
.met-text { font-size: 12px; color: var(--text-dim); line-height: 1.7; word-break: break-all; }

.dp-lists {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  overflow: hidden;
}

.dp-tabs { display: flex; gap: 8px; padding: 10px 14px 0; border-bottom: 1px solid var(--line); }

.dp-tab {
  font-size: 12.5px;
  padding: 7px 16px;
  color: var(--text-dim);
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
}

.dp-tab.active { color: var(--text); border-bottom-color: var(--text); font-weight: 600; }

.dp-tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
.dp-tbl th { text-align: left; font-size: 12px; color: var(--text-dim); padding: 8px 14px; border-bottom: 1px solid var(--line); }
.dp-tbl td { padding: 9px 14px; border-bottom: 1px dashed var(--line); }
.dp-tbl tr:last-child td { border-bottom: none; }
.dp-tbl .empty { text-align: center; color: var(--text-dim); padding: 16px; }

/* 近期活动 */
.recent { padding: 16px 20px; }

.recent-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 12px;
}

.rc-icon { width: 17px; height: 17px; }

.recent-body {
  display: flex;
  gap: 18px;
  align-items: stretch;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 14px;
  background: var(--hover);
}

.recent-poster {
  width: 210px;
  height: 118px;
  flex-shrink: 0;
  border-radius: 6px;
  overflow: hidden;
  background: var(--card-bg);
  border: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: center;
}

.recent-poster img { width: 100%; height: 100%; object-fit: contain; background: #0d0d0d; }
.recent-noimg { font-size: 12px; color: var(--text-dim); }

.recent-main { display: flex; flex-direction: column; gap: 6px; justify-content: center; }

.recent-name { font-size: 17px; font-weight: 700; }

.recent-line {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: var(--text-dim);
}

.recent-line svg { width: 14px; height: 14px; flex-shrink: 0; }

.recent-btn {
  align-self: flex-start;
  margin-top: 4px;
  font-size: 12.5px;
  font-weight: 600;
  padding: 6px 16px;
  border-radius: 6px;
  border: 1px solid var(--text);
  color: var(--text);
}

.recent-btn:hover { background: var(--text); color: var(--bg); }

/* 状态色（报名中=绿 / 活动中=蓝 / 已结束=灰） */
.event.open { border-left: 3px solid #3fa05a; }
.event.live { border-left: 3px solid #2f7fd6; }
.event.done { border-left: 3px solid #6b6b6b; opacity: 0.6; }

.st-chip {
  display: inline-block;
  font-size: 11.5px;
  font-weight: 600;
  padding: 3px 12px;
  border-radius: 999px;
}

.st-chip.open { color: #3fa05a; border: 1px solid #3fa05a; }
.st-chip.live { color: #2f7fd6; border: 1px solid #2f7fd6; }
.st-chip.done { color: var(--text-dim); border: 1px solid var(--line); }

.detail-status { margin-bottom: 10px; }

.back-btn {
  font-size: 12.5px;
  color: var(--text-dim);
  margin-bottom: 12px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--line);
}

.back-btn:hover { color: var(--text); border-color: var(--text-dim); }

/* 详情：左海报 + 右信息表 */
.detail {
  padding: 18px 20px;
}

.detail-body {
  display: grid;
  grid-template-columns: 280px 1fr;
  gap: 18px;
  align-items: stretch;
}

.detail-body.no-poster {
  grid-template-columns: 1fr;
}

.poster {
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--hover);
  min-height: 200px;
}

.poster img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.info {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
}

.info-row {
  flex: 1;
  display: flex;
  gap: 14px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--line);
  font-size: 13.5px;
  min-height: 38px;
  align-items: baseline;
}

.info-row:last-child {
  border-bottom: none;
}

.info-row.notams .i-value {
  white-space: pre-wrap;
  line-height: 1.6;
}

.i-label {
  flex-shrink: 0;
  width: 150px;
  color: var(--text-dim);
}

.i-value {
  flex: 1;
  word-break: break-all;
}

.signup {
  margin-top: 16px;
  display: flex;
  gap: 12px;
}

.sign-btn {
  flex: 1;
  font-size: 14px;
  font-weight: 600;
  padding: 11px;
  border-radius: 8px;
  border: 1px solid var(--text);
  color: var(--text);
  transition: background 0.2s, color 0.2s;
}

.sign-btn.cancel { border-color: var(--text-dim); color: var(--text-dim); }
.sign-btn.cancel:hover:not(:disabled) { background: transparent; border-color: #b83030; color: #b83030; }

.sign-btn:hover:not(:disabled) {
  background: var(--text);
  color: var(--bg);
}

.sign-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

/* 席位信息 */
.seats { margin-top: 16px; }

.seats-title { font-size: 13.5px; font-weight: 700; margin-bottom: 8px; }

.seat-tbl { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }

.seat-th, .seat-tr {
  display: grid;
  grid-template-columns: 1.4fr 1fr 1fr 0.8fr 0.9fr;
  align-items: center;
  gap: 10px;
  padding: 9px 14px;
  font-size: 13px;
}

.seat-th {
  background: var(--hover);
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
  border-bottom: 1px solid var(--line);
}

.seat-tr { border-bottom: 1px dashed var(--line); }
.seat-tr:last-child { border-bottom: none; }

.s-cs { font-weight: 600; }
.s-freq, .s-min, .s-pt { color: var(--text-dim); }

.seat-sign {
  font-size: 12px;
  padding: 4px 14px;
  border-radius: 6px;
  border: 1px solid var(--text);
  color: var(--text);
  transition: background 0.15s, color 0.15s;
}

.seat-sign:hover:not(:disabled) { background: var(--text); color: var(--bg); }

.seat-sign:disabled {
  opacity: 0.38;
  border-color: var(--line);
  color: var(--text-dim);
  cursor: not-allowed;
}

/* 弹窗 */
.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal {
  width: min(480px, calc(100vw - 40px));
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  padding: 20px 22px;
  box-shadow: 0 16px 48px var(--shadow);
}

.m-title {
  font-size: 15px;
  font-weight: 700;
}

.m-sub {
  font-size: 12.5px;
  color: var(--text-dim);
  margin: 4px 0 14px;
}

.m-input {
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--text);
  font-size: 13.5px;
  margin-bottom: 10px;
}

.m-msg {
  font-size: 12.5px;
  color: var(--text);
  opacity: 0.75;
  margin-bottom: 6px;
}

.m-actions {
  margin-top: 6px;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.btn-ghost {
  font-size: 13px;
  padding: 7px 16px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.btn-send {
  font-size: 13px;
  padding: 7px 18px;
  border-radius: 8px;
  background: var(--text);
  color: var(--bg);
  font-weight: 600;
}
</style>
