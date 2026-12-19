<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ThemeToggle from './ThemeToggle.vue'
import WeatherPage from './WeatherPage.vue'
import FlightPlanPage from './FlightPlanPage.vue'
import TicketPage from './TicketPage.vue'
import AtcApplyPage from './AtcApplyPage.vue'
import AtcFilePage from './AtcFilePage.vue'
import ProfilePage from './ProfilePage.vue'
import MapPage from './MapPage.vue'
import ActivityPage from './ActivityPage.vue'
import ActivityEditPage from './ActivityEditPage.vue'
import AdminPage from './AdminPage.vue'
import { getTheme, toggleTheme } from '../theme'
import { API_BASE, PLATFORM_FULL_NAME } from '../config'
import { getToken, clearTokens, fetchMe, fetchAnnouncements } from '../api'
import { renderAnnouncement } from '../utils/announce'

/* 未登录直接踢回登录页 */
if (!getToken()) {
  window.location.hash = '#/login'
}

/* 侧栏折叠状态：点击左上角 logo 切换（图标 / 图标+文字） */
const collapsed = ref(false)
function toggleSidebar() {
  collapsed.value = !collapsed.value
}

/* 黑白主题切换（侧栏最左下角） */
const isDark = ref(getTheme() === 'dark')
function onToggleTheme() {
  isDark.value = toggleTheme() === 'dark'
}

/* 当前板块 */
const active = ref('home')
const routeActivityId = ref(null)
const routeActivityEdit = ref(null) // null=非编辑；''=新建；数字=编辑该 seq

/* 地址栏 #/activities/<seq> → 打开活动页并定位到该活动 */
function syncActivityRoute() {
  const hash = window.location.hash
  // #/activities/new 或 #/activities/new/<seq> → 全页编辑器
  const me = hash.match(/^#\/activities\/new(?:\/(\d+))?/)
  if (me) {
    routeActivityEdit.value = me[1] ? Number(me[1]) : ''
    active.value = 'activity'
    return
  }
  routeActivityEdit.value = null

  const m = hash.match(/^#\/activities\/(\d+)/)
  if (m) {
    routeActivityId.value = Number(m[1])
    active.value = 'activity'
  } else {
    if (window.location.hash === '#/activity') active.value = 'activity'
    if (routeActivityId.value) routeActivityId.value = null
  }
}
/* 分组展开状态（管制员专区 / 管理后台独立） */
const openGroups = ref({})
/* 折叠态：悬停图标 0.5s 后浮出对应子菜单（同一时间最多一个） */
const flyoutGroup = ref(null)
const flyoutHover = ref(false)
let openTimer = null
let closeTimer = null

function clearWxTimers() {
  if (openTimer) { clearTimeout(openTimer); openTimer = null }
  if (closeTimer) { clearTimeout(closeTimer); closeTimer = null }
}

function onGroupEnter(s) {
  if (!collapsed.value) return
  clearWxTimers()
  // 悬停超过 0.5s 才显示，防止误触
  openTimer = setTimeout(() => { flyoutGroup.value = s.key }, 500)
}

function onGroupClick(s) {
  if (collapsed.value) {
    // 点击立即打开/关闭（不用等 0.5s）
    clearWxTimers()
    flyoutGroup.value = flyoutGroup.value === s.key ? null : s.key
  } else {
    openGroups.value[s.key] = !openGroups.value[s.key]
  }
}

function onGroupLeave() {
  // 离开图标：取消未触发的打开；若浮层已显示，300ms 后关闭（给移入浮层的时间）
  if (openTimer) { clearTimeout(openTimer); openTimer = null }
  closeTimer = setTimeout(() => { if (!flyoutHover.value) flyoutGroup.value = null }, 300)
}

function onFlyoutEnter() {
  clearWxTimers()
}

function onFlyoutLeave() {
  closeTimer = setTimeout(() => { flyoutGroup.value = null }, 300)
}

function closeFlyout() {
  clearWxTimers()
  flyoutGroup.value = null
}

/* 点击侧栏以外的位置收起浮层（用同一个函数引用，卸载时才能真正移除监听） */
function onDocClick(e) {
  if (!e.target.closest('.sidebar')) closeFlyout()
}
onMounted(() => document.addEventListener('click', onDocClick))

/* 子页面请求切换板块（如管制员申请页的"前往管制员档案"） */
function onGoSection(e) {
  if (typeof e.detail === 'string') go(e.detail)
}
onMounted(() => window.addEventListener('flycleard:go', onGoSection))

/* 侧栏/子页面切换板块 */
function go(key) {
  const inActivity = active.value === 'activity'
  const hash = window.location.hash
  if (key !== 'activity') {
    active.value = key
    // 离开活动页：把地址栏里的活动详情/编辑地址换掉，否则下次点"活动"或刷新又会打开上一次的详情
    if (hash.startsWith('#/activities')) window.location.hash = '#/dashboard'
    routeActivityId.value = null
    routeActivityEdit.value = null
    return
  }
  if (inActivity) {
    // 已在活动页再点"活动"：回到列表（关掉详情 / 编辑器）
    if (hash !== '#/activity') window.location.hash = '#/activity'
    routeActivityId.value = null
    routeActivityEdit.value = null
  } else {
    active.value = key
  }
}

/* 首页统计轮询句柄：放在 setup 顶层，卸载钩子里才能取到 */
let statsTimer = null

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  window.removeEventListener('flycleard:go', onGoSection)
  window.removeEventListener('hashchange', syncActivityRoute)
  window.removeEventListener('flycleard:me-updated', refreshMe)
  clearInterval(statsTimer)
})


function isActive(item) {
  if (item.key === active.value) return true
  return item.children?.some((c) => c.key === active.value)
}

/* 左侧导航（从上到下）；管理后台仅对持有 ADMIN_ENTRY 权限的用户显示，子项再按各自权限显隐 */
const ADMIN_PERMS = { ADMIN_ENTRY: 1, USER_VIEW: 2, USER_PERM_EDIT: 256, FSD_PERM_VIEW: 512, FSD_PERM_EDIT: 4, ONLINE_VIEW: 8, ONLINE_MSG: 16, ONLINE_KILL: 32, ACTIVITY_VIEW: 1024, ACTIVITY_MANAGE: 128, AUDIT_VIEW: 64, ANNOUNCE_MANAGE: 2048, TICKET_MANAGE: 4096, RECORD_MANAGE: 8192, ATC_APP_MANAGE: 16384 }
const hasAdmin = computed(() => ((me.value?.adminPerms || 0) & 1) === 1)
const sections = computed(() => {
  const adminPerms = me.value?.adminPerms || 0
  const adminChildren = [
    { key: 'admin-users', label: '用户管理', perm: ADMIN_PERMS.USER_VIEW },
    { key: 'admin-fsdperm', label: '飞控权限管理', perm: ADMIN_PERMS.FSD_PERM_VIEW },
    { key: 'admin-fplans', label: '飞行计划管理', perm: ADMIN_PERMS.FSD_PERM_EDIT },
    { key: 'admin-online', label: '在线管理', perm: ADMIN_PERMS.ONLINE_VIEW },
    { key: 'admin-activity', label: '活动管理', perm: ADMIN_PERMS.ACTIVITY_VIEW },
    { key: 'admin-announce', label: '公告管理', perm: ADMIN_PERMS.ANNOUNCE_MANAGE },
    { key: 'admin-ticket', label: '工单管理', perm: ADMIN_PERMS.TICKET_MANAGE },
    { key: 'admin-record', label: '履历管理', perm: ADMIN_PERMS.RECORD_MANAGE },
    { key: 'admin-apply', label: '管制申请管理', perm: ADMIN_PERMS.ATC_APP_MANAGE },
    { key: 'admin-audit', label: '审计日志', perm: ADMIN_PERMS.AUDIT_VIEW },
  ].filter((c) => (adminPerms & c.perm) === c.perm)
  const list = [
    { key: 'home', label: '首页', icon: 'home' },
    { key: 'activity', label: '活动', icon: 'flag' },
    { key: 'map', label: '连飞地图', icon: 'map' },
    { key: 'flightplan', label: '提交飞行计划', icon: 'plan' },
    { key: 'weather', label: '气象查询', icon: 'cloud' },
    { key: 'ticket', label: '工单', icon: 'ticket' },
    {
      key: 'atc',
      label: '管制员专区',
      icon: 'tower',
      children: [
        { key: 'atc-apply', label: '管制员申请' },
        { key: 'atc-file', label: '管制员档案' },
      ],
    },
    { key: 'profile', label: '个人中心', icon: 'user' },
  ]
  if (hasAdmin.value && adminChildren.length) {
    list.splice(6, 0, { key: 'admin', label: '管理后台', icon: 'shield', children: adminChildren })
  }
  return list
})

/* 简略单色线条图标（守则要求） */
const icons = {
  home: 'M3 10.5 12 3l9 7.5M5.5 9.5V20h13V9.5M9.5 20v-5h5v5',
  flag: 'M6 21V4m0 0h11l-2.5 4L17 12H6',
  map: 'M9 4 4 6v14l5-2 6 2 5-2V4l-5 2-6-2Zm0 0v14m6-12v14',
  cloud: 'M7 18a4.5 4.5 0 0 1-.4-8.98A6 6 0 0 1 18.3 8.9 4 4 0 0 1 17.5 18H7Z',
  ticket: 'M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8Zm9-2v12',
  tower: 'M5 21h14M8 21l1.5-9h5L16 21M9.5 12V7.5a2.5 2.5 0 0 1 5 0V12m-5-4.5H9M14.5 7.5H15M7.5 4.5h9',
  shield: 'M12 3 5 6v6c0 4.4 3 7.4 7 9 4-1.6 7-4.6 7-9V6l-7-3Z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0',
  plan: 'M21 3 3 11l7 2 2 7 9-17Zm-10.5 10L21 3',
}

/* 当前登录用户信息 */
const me = ref(null)
const meError = ref('')

/* 首页统计 + 排行榜 + 公告 */
const meLoading = ref(false)
const stats = ref({ userCount: 0, pilotsOnline: 0, atcOnline: 0, topPilots: [], topAtc: [] })
const rankTab = ref('pilot') // pilot | atc
const announcements = ref([])
const announceDetail = ref(null)

const activeTitle = computed(() => {
  for (const g of sections.value) {
    if (g.key === active.value) return g.label
    for (const c of g.children || []) if (c.key === active.value) return c.label
  }
  return ''
})

const rankList = computed(() => {
  const src = rankTab.value === 'pilot' ? stats.value.topPilots : stats.value.topAtc
  return (src || []).filter((x) => x.minutes > 0).slice(0, 5)
})
const rankMax = computed(() => Math.max(1, ...rankList.value.map((x) => x.minutes)))

/* 横轴刻度：按最大小时数选一个好看的步长（50/100/200/500/1000…），始终 5 格左右 */
const rankTicks = computed(() => {
  const maxH = rankMax.value / 60
  const raw = maxH / 5
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))))
  const step = [1, 2, 5, 10].map((m) => m * pow).find((v) => v >= raw) || 10 * pow
  const ticks = []
  for (let v = 0; v <= maxH + step * 0.001; v += step) {
    ticks.push({ value: v, pct: (v / maxH) * 100, label: `${v}h` })
  }
  return ticks
})

async function refreshMe() {
  try {
    const res = await fetchMe()
    if (res.ok) me.value = res.user
  } catch {}
}

/* 拉取当前用户：登录态失效 → 清令牌回登录页；网络异常 → 停在可重试的错误卡片 */
async function loadMe() {
  meLoading.value = true
  meError.value = ''
  let res
  try {
    res = await fetchMe()
  } catch {
    res = { ok: false }
  }
  meLoading.value = false
  if (res.ok) {
    me.value = res.user
    return true
  }
  if (res.auth) {
    // 登录态失效（过期 / 被封禁 / 改过密码）：清掉本地令牌并回到登录页，
    // 不能把用户留在只剩一张错误卡片、连退出按钮都没有的页面上
    clearTokens()
    window.location.hash = '#/login'
    return false
  }
  meError.value = res.message || '无法连接飞控服务器，请检查网络后重试'
  return false
}

function exitDashboard() {
  clearTokens()
  window.location.hash = '#/login'
}

/* 网络恢复后重试：成功则补拉统计与公告，并启动轮询 */
function retryLoad() {
  loadMe().then((okv) => {
    if (!okv) return
    refreshStats()
    loadAnnouncements()
    if (!statsTimer) statsTimer = setInterval(refreshStats, 30000)
  })
}

function refreshStats() {
  fetch(`${API_BASE}/api/stats`)
    .then((r) => r.json())
    .then((b) => {
      if (b?.data) stats.value = b.data
    })
    .catch(() => {})
}

function loadAnnouncements() {
  // 带登录态请求：定向公告只对接收人返回
  fetchAnnouncements().then((r) => {
    announcements.value = r.list
  })
}

onMounted(async () => {
  syncActivityRoute()
  window.addEventListener('flycleard:me-updated', refreshMe)
  window.addEventListener('hashchange', syncActivityRoute)
  if (!(await loadMe())) return

  refreshStats()
  statsTimer = setInterval(refreshStats, 30000)
  loadAnnouncements()
})

function visibleChildren(s) {
  // sections 已经按各自权限位过滤过子项，这里直接用（原先另有一份过期的权限映射，会把仅有查看权限的项误隐藏）
  return s.children || []
}

function fmtMinutes(m) {
  if (!m) return '暂无连线'
  const h = m / 60
  // 不足 10 小时保留一位小数，避免 1 分钟也显示成 0h
  return h < 10 ? h.toFixed(1) + 'h' : Math.round(h) + 'h'
}
</script>

<template>
  <div class="dash">
    <!-- 左侧导航（占 2/10） -->
    <aside
  class="sidebar"
  :class="{ collapsed }">
      <button class="brand" type="button" @click="toggleSidebar" :title="collapsed ? '展开菜单' : '收起菜单'">
        <img class="brand-logo" :src="logoCut" alt="Flycleard logo" />
        <span v-if="!collapsed" class="brand-name">{{ PLATFORM_FULL_NAME }}</span>
      </button>

      <nav class="nav">
        <template v-for="s in sections" :key="s.key">
          <!-- 有子菜单的分组 -->
          <div
            v-if="s.children"
            class="nav-group"
            @mouseenter="onGroupEnter(s)"
            @mouseleave="onGroupLeave"
          >
            <button
              class="nav-item"
              :class="{ active: isActive(s), flyoutOpen: collapsed && flyoutGroup === s.key }"
              type="button"
              :title="collapsed ? s.label : ''"
              @click.stop="onGroupClick(s)"
            >
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path :d="icons[s.icon]" />
              </svg>
              <span v-if="!collapsed" class="nav-text">{{ s.label }}</span>
              <svg
                v-if="!collapsed"
                class="chevron"
                :class="{ open: openGroups[s.key] === true }"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="m8 10 4 4 4-4" />
              </svg>
            </button>

            <!-- 折叠态：点击分组图标后浮出该组子菜单（鼠标右移点击具体页面） -->
            <div
              v-if="collapsed && flyoutGroup === s.key"
              class="flyout"
              @mouseenter="onFlyoutEnter"
              @mouseleave="onFlyoutLeave"
            >
              <button
                v-for="c in visibleChildren(s)"
                :key="c.key"
                class="nav-item sub"
                :class="{ active: active === c.key }"
                type="button"
                @click.stop="go(c.key); closeFlyout()"
              >
                <span class="nav-text">{{ c.label }}</span>
              </button>
            </div>

            <!-- 展开态：子项显示在侧栏内 -->
            <template v-if="!collapsed && openGroups[s.key] === true">
              <button
                v-for="c in visibleChildren(s)"
                :key="c.key"
                class="nav-item sub"
                :class="{ active: active === c.key }"
                type="button"
                @click="go(c.key)"
              >
                <span class="nav-text">{{ c.label }}</span>
              </button>
            </template>

          </div>

          <!-- 无子菜单项 -->
          <div v-else class="nav-group">
            <button
              class="nav-item"
              :class="{ active: active === s.key }"
              type="button"
              :title="collapsed ? s.label : ''"
              @click="go(s.key)"
            >
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path :d="icons[s.icon]" />
              </svg>
              <span v-if="!collapsed" class="nav-text">{{ s.label }}</span>
            </button>
          </div>
        </template>
      </nav>

      <div class="side-foot">
        <ThemeToggle />
        <span v-if="!collapsed" class="foot-label">{{ isDark ? '黑夜模式' : '白昼模式' }}</span>
      </div>
    </aside>

    <!-- 右侧内容（占 8/10） -->
    <main class="content">
      <header v-if="activeTitle && active !== 'map'" class="topbar">
        <h1 class="page-title">{{ activeTitle }}</h1>
      </header>

      <div v-if="meError" class="card error-card">
        <p>{{ meError }}</p>
        <div class="error-actions">
          <button class="btn-plain" type="button" :disabled="meLoading" @click="retryLoad">重试</button>
          <button class="btn-plain" type="button" @click="exitDashboard">退出登录</button>
        </div>
      </div>

      <!-- 首页 -->
      <div v-else-if="active === 'home'" class="home">
        <!-- 欢迎语（左）+ 四格统计（右），横向拉满 -->
        <div class="card welcome">
          <div class="welcome-text">
            <p class="hello">欢迎回来，{{ me?.username || '飞行员' }}</p>
            <p class="sub">欢迎使用 Flycleard·FCE 飞控系统，祝飞行愉快。</p>
          </div>
          <div class="stats">
            <div class="stat">
              <b>{{ stats.userCount }}</b>
              <span>注册用户数</span>
            </div>
            <div class="stat">
              <b>{{ stats.atcRoom ?? 0 }}</b>
              <span>管制室人数</span>
            </div>
            <div class="stat total">
              <b>{{ stats.pilotsOnline + stats.atcOnline }}</b>
              <span>在线用户</span>
              <div class="split">
                <span>{{ stats.pilotsOnline }} 机组</span>
                <span>{{ stats.atcOnline }} 管制</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 排行榜（左） + 公告（右） -->
        <div class="below">
          <div class="card rank">
            <div class="rank-head">
              <p class="card-title">排行</p>
              <div class="rank-tabs">
                <button class="rtab" :class="{ active: rankTab === 'pilot' }" type="button" @click="rankTab = 'pilot'">飞行员</button>
                <button class="rtab" :class="{ active: rankTab === 'atc' }" type="button" @click="rankTab = 'atc'">管制</button>
              </div>
            </div>
            <template v-if="rankList.length && rankList.some((x) => x.minutes > 0)">
              <div class="chart">
                <div class="chart-y" :style="{ gridTemplateRows: `repeat(${rankList.length}, 30px)` }">
                  <span v-for="(x, i) in rankList" :key="x.cid" class="y-label" :title="x.username">{{ x.username }}</span>
                </div>
                <div class="chart-plot">
                  <div class="grid-lines">
                    <i v-for="t in rankTicks" :key="t.value" :style="{ left: t.pct + '%' }" />
                  </div>
                  <div class="bars" :style="{ gridTemplateRows: `repeat(${rankList.length}, 30px)` }">
                    <div v-for="x in rankList" :key="x.cid" class="bar-row">
                      <div class="bar" :style="{ width: (x.minutes / rankMax) * 96 + '%' }" />
                    </div>
                  </div>
                  <div class="x-axis">
                    <span v-for="t in rankTicks" :key="t.value" :style="{ left: t.pct + '%' }">{{ t.label }}</span>
                  </div>
                </div>
                <div class="chart-vals" :style="{ gridTemplateRows: `repeat(${rankList.length}, 30px)` }">
                  <span v-for="x in rankList" :key="x.cid" class="v-label">{{ fmtMinutes(x.minutes) }}</span>
                </div>
              </div>
              <p class="axis-hint">横轴：累计时长（小时）　纵轴：用户</p>
            </template>
            <p v-else class="placeholder-text">暂无连线数据，快去开启你的第一次连飞吧。</p>
          </div>

          <div class="card announce">
            <p class="card-title">系统通告</p>
            <template v-if="announcements.length">
              <div v-for="a in announcements" :key="a.id" class="announce-item" @click="announceDetail = a">
                <p class="a-title"><span class="a-level" :class="{ hot: a.level === '重要', sev: a.level === '严重' }">{{ a.level || '普通' }}</span>{{ a.title }}</p>
              </div>
            </template>
            <p v-else class="placeholder-text">暂无公告。</p>
          </div>
        </div>
      </div>

      <!-- 活动 -->
      <ActivityEditPage
        v-else-if="active === 'activity' && routeActivityEdit !== null"
        :seq="routeActivityEdit || null"
        :key="'edit-' + (routeActivityEdit || 'new')"
      />
      <ActivityPage v-else-if="active === 'activity'" :activity-id="routeActivityId" />
      <!-- 工单 -->
      <TicketPage v-else-if="active === 'ticket'" />
      <!-- 管制员档案（已是管制员时点击"管制员申请"也自动进档案） -->
      <AtcFilePage v-else-if="active === 'atc-file' || (active === 'atc-apply' && (me?.rating || 0) >= 2)" />
      <!-- 管制员申请（进度） -->
      <AtcApplyPage v-else-if="active === 'atc-apply'" />
      <!-- 气象查询 -->
      <WeatherPage v-else-if="active === 'weather'" />
      <!-- 提交飞行计划 -->
      <FlightPlanPage v-else-if="active === 'flightplan'" />
      <!-- 连飞地图 -->
      <MapPage v-else-if="active === 'map'" />
      <!-- 管理后台 -->
      <AdminPage v-else-if="active.startsWith('admin')" :section="active" />

      <!-- 个人中心 -->
      <ProfilePage v-else-if="active === 'profile'" />

      <!-- 公告详情弹窗 -->
      <div v-if="announceDetail" class="modal-mask">
        <div class="modal announce-modal">
          <p class="m-title"><span class="a-level" :class="{ hot: announceDetail.level === '重要', sev: announceDetail.level === '严重' }">{{ announceDetail.level || '普通' }}</span>{{ announceDetail.title }}</p>
          <!-- 正文由 renderAnnouncement 先转义再渲染简单标记，不会执行公告里的标签 -->
          <p class="m-content" v-html="renderAnnouncement(announceDetail.content)"></p>
          <div class="m-actions">
            <button class="btn-plain" type="button" @click="announceDetail = null">关闭</button>
          </div>
        </div>
      </div>

    </main>
  </div>
</template>

<style scoped>
.dash {
  display: flex;
  height: 100svh;
  background: var(--bg);
}

/* 侧栏：左 2/10，半透明毛玻璃 */
.sidebar {
  flex: 2 1 0;
  min-width: 64px;
  max-width: 230px;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-right: 1px solid var(--line);
  padding: 16px 12px;
  overflow-y: auto;
  overflow-x: hidden;
  transition: max-width 0.25s ease, min-width 0.25s ease;
}

.sidebar.collapsed {
  flex: none;
  width: 64px;
  min-width: 64px;
  max-width: 64px;
  position: relative;
  overflow: visible;
}

/* 折叠态：点击分组图标后浮出子菜单 */
.sidebar.collapsed .nav-group .flyout {
  position: absolute;
  left: calc(100% + 8px);
  top: 0;
  min-width: 130px;
  padding: 6px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg-soft);
  box-shadow: 0 10px 28px var(--shadow);
  z-index: 60;
}

.sidebar.collapsed .flyout .nav-item {
  color: var(--text);
  white-space: nowrap;
}

.sidebar.collapsed .flyout .nav-item.sub {
  padding-left: 12px;
}






.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 6px 6px 14px 6px;
  overflow: hidden;
}

.brand-logo {
  height: 30px;
  width: auto;
  max-width: none;
  flex-shrink: 0;
}

.sidebar.collapsed .brand {
  justify-content: center;
  padding-left: 0;
  padding-right: 0;
}

.sidebar.collapsed .brand-logo {
  width: 44px;
  height: auto;
}

.brand-name {
  font-size: 17px;
  font-weight: 600;
  white-space: nowrap;
  color: var(--text);
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}

.nav-group {
  display: flex;
  flex-direction: column;
  position: relative;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px;
  border-radius: 8px;
  color: var(--text-dim);
  font-size: 14px;
  white-space: nowrap;
  transition: background 0.2s, color 0.2s;
}

.nav-item:hover {
  background: var(--hover);
  color: var(--text);
}

.nav-item.active {
  background: var(--hover);
  color: var(--text);
}

.icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.nav-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.chevron {
  width: 16px;
  height: 16px;
  margin-left: auto;
  transition: transform 0.2s;
}

.chevron.open {
  transform: rotate(180deg);
}

.nav-item.sub {
  padding-left: 34px;
  font-size: 13px;
  color: var(--text-dim);
}

.nav-item.sub.active {
  color: var(--text);
}

.side-foot {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 6px 2px;
  border-top: 1px solid var(--line);
}

.foot-label {
  font-size: 12px;
  color: var(--text-dim);
  white-space: nowrap;
}

/* 内容区：右 8/10 */
.content {
  flex: 8 1 0;
  overflow-y: auto;
  padding: 24px clamp(16px, 3vw, 40px);
}

.topbar {
  display: flex;
  align-items: center;
  margin-bottom: 20px;
}

.page-title {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

/* 首页 */
.home {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 20px 22px;
}

.error-card {
  color: var(--danger);
}

.error-actions {
  display: flex;
  gap: 10px;
  margin-top: 14px;
}

.welcome {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  flex-wrap: wrap;
}

.hello {
  font-size: 19px;
  font-weight: 700;
  margin-bottom: 4px;
}

.welcome .sub {
  font-size: 13px;
  color: var(--text-dim);
}

.stats {
  display: grid;
  grid-template-columns: repeat(4, auto);
  gap: 12px;
}

.stat {
  min-width: 108px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat b {
  font-size: 20px;
}

.stat span {
  font-size: 11.5px;
  color: var(--text-dim);
}

.stat.total {
  min-width: 150px;
}

.stat.total b {
  font-size: 24px;
}

.stat .split {
  display: flex;
  gap: 10px;
  margin-top: 2px;
}

.stat .split span {
  font-size: 11px;
}

.below {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
  margin-top: 2px;
}

.card-title {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 14px;
}

.kv {
  display: flex;
  justify-content: space-between;
  font-size: 13.5px;
  padding: 6px 0;
  border-bottom: 1px dashed var(--line);
}

.kv:last-child {
  border-bottom: none;
}

.kv span {
  color: var(--text-dim);
}

.placeholder-text {
  font-size: 13.5px;
  color: var(--text-dim);
}

/* 公告 */
.announce-item {
  padding: 12px 0;
  border-bottom: 1px dashed var(--line);
}

.announce-item:last-child {
  border-bottom: none;
}

.announce-item {
  cursor: pointer;
}

.announce-item:hover .a-title {
  text-decoration: underline;
}

.a-title {
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
}

.a-level {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-dim);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 6px;
}

.a-level.hot {
  color: var(--text);
  border-color: var(--text);
}

/* "严重"级别：实心标识 */
.a-level.sev {
  color: var(--panel-strong);
  background: var(--text);
  border-color: var(--text);
}

.a-text {
  font-size: 13px;
  color: var(--text-dim);
  margin: 4px 0;
}

.a-date {
  font-size: 12px;
  color: var(--text-dim);
  opacity: 0.8;
}

/* 排行榜（柱状图 + 坐标轴） */
.rank-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.rank-head .card-title {
  margin-bottom: 0;
}

.rank-tabs {
  display: flex;
  gap: 10px;
}

.rtab {
  font-size: 13px;
  padding: 0;
  background: none;
  color: var(--text-dim);
  transition: color 0.2s;
}

.rtab.active {
  background: none;
  color: var(--text);
  font-weight: 700;
}

.chart {
  display: flex;
  gap: 10px;
  padding-top: 4px;
}

.chart-y {
  display: grid;
  gap: 0;
  align-items: center;
  width: 76px;
  flex-shrink: 0;
}

.y-label {
  font-size: 12px;
  color: var(--text-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 30px;
  text-align: right;
}

.chart-plot {
  position: relative;
  flex: 1;
  min-width: 0;
}

.grid-lines {
  position: absolute;
  inset: 0 0 24px 0;
  pointer-events: none;
}

.grid-lines i {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--line);
  opacity: 0.7;
}

.bars {
  display: grid;
  align-items: center;
}

.bar-row {
  display: flex;
  align-items: center;
  height: 30px;
}

.bar {
  position: relative;
  height: 20px;
  border-radius: 3px;
  background: var(--text-dim);
  min-width: 2px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.chart-vals {
  display: grid;
  align-items: center;
  width: 62px;
  flex-shrink: 0;
}

.v-label {
  font-size: 11.5px;
  color: var(--text-dim);
  text-align: right;
  line-height: 30px;
  white-space: nowrap;
}

.x-axis {
  position: relative;
  height: 24px;
  margin-top: 4px;
  border-top: 1px solid var(--line);
}

.x-axis span {
  position: absolute;
  top: 5px;
  translate: -50% 0;
  font-size: 11px;
  color: var(--text-dim);
  white-space: nowrap;
}

.x-axis span:first-child {
  translate: 0 0;
}

.x-axis span:last-child {
  translate: -100% 0;
}

.axis-hint {
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--text-dim);
  opacity: 0.75;
}



/* 公告详情弹窗遮罩（此前缺失：弹窗没有任何定位，直接排在页面内容末尾） */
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
  width: min(560px, calc(100vw - 40px));
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  padding: 20px 22px;
  box-shadow: 0 16px 48px var(--shadow);
}

.announce-modal .m-content {
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.announce-modal .m-content a {
  color: var(--text);
  text-decoration: underline;
}

.announce-modal .m-content img {
  display: block;
  max-width: 100%;
  margin: 6px 0;
  border-radius: 6px;
}

.announce-modal .m-content code {
  font-size: 12.5px;
  padding: 1px 5px;
  border: 1px solid var(--line);
  border-radius: 4px;
}

.announce-modal .m-content .ann-h {
  font-size: 15px;
  font-weight: 700;
}

.m-title {
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.m-actions {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
}

.btn-plain {
  font-size: 13px;
  padding: 7px 16px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  transition: color 0.2s, border-color 0.2s;
}

.btn-plain:hover {
  color: var(--text);
  border-color: var(--text-dim);
}

@media (max-width: 1100px) {
  .below {
    grid-template-columns: 1fr;
  }
}
</style>
