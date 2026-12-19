<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import SelectMenu from './SelectMenu.vue'
import { adminAddActivity, adminDeleteActivity, adminUpdateActivity, adminSetUserFlags, adminSetUserPerms, adminAddAnnouncement, adminUpdateAnnouncement, adminDeleteAnnouncement, adminListAnnouncements, adminListTickets, adminReplyTicket, adminSetTicketSettings, adminAddRecord, adminListRecords, downloadTicketFile, adminListAtcApplications, adminReviewAtcApplication } from '../api'
import { API_BASE } from '../config'
import { getToken } from '../api'

/* 管制等级（与 SimpleFSD rating 一致） */
const RATINGS = [
  { id: -1, short: 'STS', long: 'Suspended（封禁）' },
  { id: 1, short: 'OBS', long: 'Observer' },
  { id: 2, short: 'S1', long: 'Ground/Delivery' },
  { id: 3, short: 'S2', long: 'Tower Controller' },
  { id: 4, short: 'S3', long: 'TMA Controller' },
  { id: 5, short: 'C1', long: 'Enroute Controller' },
  { id: 6, short: 'C2', long: 'Controller 2 (not in use)' },
  { id: 7, short: 'C3', long: 'Senior Controller' },
  { id: 8, short: 'I1', long: 'Instructor 1' },
  { id: 9, short: 'I2', long: 'Instructor 2' },
  { id: 10, short: 'I3', long: 'Instructor 3' },
  { id: 11, short: 'SUP', long: 'Supervisor' },
  { id: 12, short: 'ADM', long: 'Administrator' },
]
const ratingShort = (id) => RATINGS.find((r) => r.id === Number(id))?.short ?? 'OBS'
const ratingFull = (id) => {
  const r = RATINGS.find((x) => x.id === Number(id))
  return r ? `${r.short}-${r.long}` : 'OBS-Observer'
}

const P = { ADMIN_ENTRY: 1, USER_VIEW: 2, USER_PERM_EDIT: 256, FSD_PERM_VIEW: 512, FSD_PERM_EDIT: 4, ONLINE_VIEW: 8, ONLINE_MSG: 16, ONLINE_KILL: 32, ACTIVITY_VIEW: 1024, ACTIVITY_MANAGE: 128, AUDIT_VIEW: 64, ANNOUNCE_MANAGE: 2048, TICKET_MANAGE: 4096, RECORD_MANAGE: 8192, ATC_APP_MANAGE: 16384 }

/* 可勾选的管理权限清单（ADMIN_ENTRY 不在此列，保存时保留原值） */
const PERM_DEFS = [
  { key: 'USER_VIEW', label: '可以查看用户', bit: 2 },
  { key: 'USER_PERM_EDIT', label: '可以修改用户权限', bit: 256 },
  { key: 'FSD_PERM_VIEW', label: '可以查看用户飞控权限', bit: 512 },
  { key: 'FSD_PERM_EDIT', label: '可以更改用户飞控权限', bit: 4 },
  { key: 'ONLINE_VIEW', label: '可以查看在线用户管理', bit: 8 },
  { key: 'ONLINE_MSG', label: '可以进行在线管理的广播', bit: 16 },
  { key: 'ONLINE_KILL', label: '可以进行在线管理的踢出', bit: 32 },
  { key: 'ACTIVITY_VIEW', label: '可以查看活动', bit: 1024 },
  { key: 'ACTIVITY_MANAGE', label: '可以管理活动', bit: 128 },
  { key: 'AUDIT_VIEW', label: '可以查看审计日志', bit: 64 },
  { key: 'ANNOUNCE_MANAGE', label: '可以管理公告', bit: 2048 },
  { key: 'TICKET_MANAGE', label: '可以管理工单', bit: 4096 },
  { key: 'RECORD_MANAGE', label: '可以管理履历', bit: 8192 },
  { key: 'ATC_APP_MANAGE', label: '可以审核管制申请', bit: 16384 },
]

/* 当前用户的管理权限（来自 /api/me，页面加载时校验，无 ADMIN_ENTRY 直接踢回） */
const adminPerms = ref(0)
const me = ref(null)
const denied = ref(false)

const can = (perm) => (adminPerms.value & perm) === perm
const showUsers = computed(() => can(P.USER_VIEW))
const showRating = computed(() => can(P.FSD_PERM_VIEW))
const showFPlans = computed(() => can(P.FSD_PERM_EDIT))
const showOnline = computed(() => can(P.ONLINE_VIEW))
const showActivity = computed(() => can(P.ACTIVITY_VIEW))
const showAnnounce = computed(() => can(P.ANNOUNCE_MANAGE))
const showTicket = computed(() => can(P.TICKET_MANAGE))
const showRecord = computed(() => can(P.RECORD_MANAGE))
const showApply = computed(() => can(P.ATC_APP_MANAGE))
const showAudit = computed(() => can(P.AUDIT_VIEW))
/* 当前板块由仪表盘侧栏子菜单决定（admin-users / admin-rating / admin-online / admin-audit） */
const props = defineProps({ section: { type: String, default: 'admin-users' } })
const activeTab = computed(() => props.section.replace(/^admin-/, ''))

onMounted(async () => {
  try {
    const res = await fetch(`${API_BASE}/api/me`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    })
    const body = await res.json()
    if (res.ok && body?.data) {
      me.value = body.data
      adminPerms.value = body.data.adminPerms || 0
      if (!(adminPerms.value & 1)) denied.value = true
    } else {
      denied.value = true
    }
  } catch {
    denied.value = true
  }
  if (showOnline.value) loadOnline()
  if (showAudit.value) loadAudit()
  if (showUsers.value || showRating.value) loadUsers()
  if (showFPlans.value) loadPlans()
  if (showActivity.value) loadActivities()
  if (showAnnounce.value) loadAnnouncements()
  if (showTicket.value) loadTickets()
  if (showRecord.value) loadRecordUsers()
  if (showApply.value) loadApplications()
})

function authHeaders() {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` }
}

/* —— ① 用户管理 / ② 权限管理（共用列表加载） —— */
const userList = ref([])
const total = ref(0)
const page = ref(1)
const size = ref(10)
const keyword = ref('')
const listLoading = ref(false)
const listError = ref('')

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / size.value)))

async function loadUsers() {
  listLoading.value = true
  listError.value = ''
  try {
    const qs = new URLSearchParams({ page: page.value, size: size.value, q: keyword.value.trim() })
    const res = await fetch(`${API_BASE}/api/admin/users?${qs}`, { headers: authHeaders() })
    const body = await res.json()
    if (res.ok && body?.data) {
      userList.value = body.data.list
      total.value = body.data.total
    } else {
      listError.value = body?.message || `查询失败（HTTP ${res.status}）`
    }
  } catch {
    listError.value = '无法连接飞控服务器'
  } finally {
    listLoading.value = false
  }
}

function onSearch() {
  page.value = 1
  loadUsers()
}

function setPage(p) {
  if (p < 1 || p > totalPages.value) return
  page.value = p
  loadUsers()
}

function setSize(s) {
  size.value = s
  page.value = 1
  loadUsers()
}

/* ① 修改管理权限弹窗（勾选 + 联动） */
const permModal = ref(null) // 目标用户
const permDraft = ref({})
const permHint = ref('')
const permSaving = ref(false)
const permError = ref('')

function openPerm(u) {
  if (u.cid === me.value?.cid) return // 自己的权限只能在服务器上由他人调整
  permModal.value = u
  permError.value = ''
  permHint.value = ''
  const cur = u.adminPerms || 0
  const draft = {}
  for (const d of PERM_DEFS) draft[d.key] = (cur & d.bit) === d.bit
  permDraft.value = draft
}

function onPermToggle(key) {
  const draft = permDraft.value
  // 强制联动：修改类权限自动勾选对应的查看权限
  if (draft[key]) {
    if (key === 'FSD_PERM_EDIT') draft.FSD_PERM_VIEW = true
    if (key === 'USER_PERM_EDIT') draft.USER_VIEW = true
    if (key === 'ACTIVITY_MANAGE') draft.ACTIVITY_VIEW = true
    if ((key === 'ONLINE_MSG' || key === 'ONLINE_KILL') && !draft.ONLINE_VIEW) {
      permHint.value = '提示：广播/踢出通常需要配合"可以查看在线用户管理"使用，请按需自行勾选。'
    }
  }
}

async function savePerm() {
  if (!permModal.value) return
  if (permModal.value.cid === me.value?.cid) {
    permError.value = '不能修改自己的权限'
    return
  }
  let perms = (permModal.value.adminPerms || 0) & P.ADMIN_ENTRY // 保留进入面板位
  for (const d of PERM_DEFS) {
    if (permDraft.value[d.key]) perms |= d.bit
  }
  permSaving.value = true
  permError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/users/${permModal.value.cid}/adminperms`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ perms }),
    })
    const body = await res.json()
    if (res.ok && body?.status === 'SUCCESS') {
      const editedSelf = permModal.value.cid === me.value?.cid
      permModal.value = null
      loadUsers()
      if (editedSelf) {
        // 改了自己的权限：立即刷新本人权限并通知侧栏重算
        try {
          const r = await fetch(`${API_BASE}/api/me`, { headers: authHeaders() })
          const b = await r.json()
          if (b?.data) adminPerms.value = b.data.adminPerms || 0
        } catch {}
        window.dispatchEvent(new Event('flycleard:me-updated'))
      }
    } else {
      permError.value = body?.message || '修改失败'
    }
  } catch {
    permError.value = '无法连接飞控服务器'
  } finally {
    permSaving.value = false
  }
}

/* ② 修改权限弹窗（管制等级 + solo/UM 备注） */
const ratingOptions = RATINGS.map((r) => ({ id: r.id, label: `${r.short}-${r.long}` }))
const ratingModal = ref(null) // 目标用户
const ratingPick = ref(1)
const ratingLoading = ref(false)
const ratingError = ref('')

const ratingFlags = ref({ solo: false, um: false, programTower: false, tier2: false })

function openRating(u) {
  if (u.cid === me.value?.cid) return // 自己的权限只能在服务器上由他人调整
  ratingModal.value = u
  ratingPick.value = u.rating ?? 1
  ratingFlags.value = { solo: !!u.solo, um: !!u.um, programTower: !!u.programTower, tier2: !!u.tier2 }
  ratingError.value = ''
}

async function submitRating() {
  if (!ratingModal.value) return
  if (ratingModal.value.cid === me.value?.cid) {
    ratingError.value = '不能修改自己的权限'
    return
  }
  ratingLoading.value = true
  ratingError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/users/${ratingModal.value.cid}/rating`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ rating: ratingPick.value }),
    })
    const body = await res.json()
    if (res.ok && body?.status === 'SUCCESS') {
      // 标志位与等级一起提交：标志位保存失败时不能当成功把弹窗关掉
      const fr = await adminSetUserFlags(ratingModal.value.cid, ratingFlags.value)
      loadUsers()
      if (!fr.ok) {
        ratingError.value = `等级已修改，但标志位保存失败：${fr.message}`
        return
      }
      ratingModal.value = null
    } else {
      ratingError.value = body?.message || '修改失败'
    }
  } catch {
    ratingError.value = '无法连接飞控服务器'
  } finally {
    ratingLoading.value = false
  }
}

/* —— ②+ 飞行计划管理 —— */
const plans = ref([])
const plansLinked = ref(true)
const plansLoading = ref(false)
const plansError = ref('')
const planKeyword = ref('')

async function loadPlans() {
  plansLoading.value = true
  plansError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/flightplans`, { headers: authHeaders() })
    const body = await res.json()
    if (res.ok && body?.data) {
      plans.value = body.data.plans || []
      plansLinked.value = body.data.linked !== false
    } else {
      plansError.value = body?.message || '加载失败'
    }
  } catch {
    plansError.value = '无法连接飞控服务器'
  } finally {
    plansLoading.value = false
  }
}

/* 关键字可命中任意字段：呼号/CID/用户名/机型/机场/航路/备注/状态 */
const planFiltered = computed(() => {
  const kw = planKeyword.value.trim().toLowerCase()
  if (!kw) return plans.value
  return plans.value.filter((p) => {
    const hay = [
      p.callsign, p.cid, p.username, p.aircraft, p.aircraftRaw, p.dep, p.arr, p.alternate,
      p.route, p.remarks, p.eobt, p.cruiseAlt, p.firstAt,
      p.rules === 'V' ? 'VFR' : 'IFR', // 表格里显示的飞行规则也要能搜到
      p.online ? '进行中' : '已完成', p.locked ? '已锁定' : '未锁定',
    ].join(' ').toLowerCase()
    return hay.includes(kw)
  })
})

/* 删除飞行计划（二次确认，删除后机组端计划同步消失） */
const planDelModal = ref(null)
const planDelSaving = ref(false)
const planDelError = ref('')

function askDeletePlan(p) {
  planDelModal.value = p
  planDelError.value = ''
}

async function confirmDeletePlan() {
  if (!planDelModal.value) return
  planDelSaving.value = true
  planDelError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/flightplans/${encodeURIComponent(planDelModal.value.callsign)}/delete`, {
      method: 'POST',
      headers: authHeaders(),
    })
    const body = await res.json()
    if (res.ok && body?.status === 'SUCCESS') {
      planDelModal.value = null
      loadPlans()
    } else {
      planDelError.value = body?.message || '删除失败'
    }
  } catch {
    planDelError.value = '无法连接飞控服务器'
  } finally {
    planDelSaving.value = false
  }
}

/* —— ③ 在线管理 —— */
const online = ref({ pilots: [], atc: [], updatedAt: '', linked: false })
const onlineLoading = ref(false)
const onlineError = ref('')

async function loadOnline() {
  onlineLoading.value = true
  onlineError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/online`, { headers: authHeaders() })
    const body = await res.json()
    if (res.ok && body?.data) online.value = body.data
    else onlineError.value = body?.message || '查询失败'
  } catch {
    onlineError.value = '无法连接飞控服务器'
  } finally {
    onlineLoading.value = false
  }
}

/* 消息弹窗 */
const msgModal = ref(null) // { callsign, cid }
const msgText = ref('')
const msgLoading = ref(false)
const msgError = ref('')
const msgDone = ref(false)

function openMsg(callsign) {
  msgModal.value = { callsign }
  msgText.value = ''
  msgError.value = ''
  msgDone.value = false
}

async function sendMsg() {
  if (!msgModal.value || !msgText.value.trim()) {
    msgError.value = '消息内容不能为空'
    return
  }
  msgLoading.value = true
  msgError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/clients/${encodeURIComponent(msgModal.value.callsign)}/message`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ text: msgText.value.trim() }),
    })
    const body = await res.json()
    if (res.ok) {
      msgDone.value = true
      msgText.value = ''
    } else {
      msgError.value = body?.message || '发送失败'
    }
  } catch {
    msgError.value = '无法连接飞控服务器'
  } finally {
    msgLoading.value = false
  }
}

/* 踢出二次确认弹窗 */
const killModal = ref(null) // { callsign, cid }
const killLoading = ref(false)
const killError = ref('')

function openKill(callsign) {
  killModal.value = { callsign }
  killError.value = ''
}

async function doKill() {
  if (!killModal.value) return
  killLoading.value = true
  killError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/clients/${encodeURIComponent(killModal.value.callsign)}/kill`, {
      method: 'POST',
      headers: authHeaders(),
    })
    const body = await res.json()
    if (res.ok) {
      killModal.value = null
      loadOnline()
    } else {
      killError.value = body?.message || '操作失败'
    }
  } catch {
    killError.value = '无法连接飞控服务器'
  } finally {
    killLoading.value = false
  }
}

/* 广播按钮组（图四：管制员 / SUP / 全体）——连飞链路未接入，先占位 */
const broadcastMsg = ref('广播功能待连飞链路接入后开放')

/* —— 活动管理（表格 + 发布/编辑表单 + 席位） —— */
const activities = ref([])
const actLoading = ref(false)
const actMsg = ref('')
const actOk = ref(false)
const actPage = ref(1)
const actPageSize = ref(10)
const actFormOpen = ref(false)
const actEditingId = ref(null) // null=新建

const actForm = ref({ date: '', time: '', title: '', dep: '', arr: '', route: '', distance: '', notams: '', poster: '', status: '报名中', seats: [] })
const actPosterData = ref('') // 本次选择的本地图片（base64），提交时上传
const actPosterPreview = ref('') // 预览：已选图片或已有海报

function onPosterPick(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { actMsg.value = '封面仅支持 PNG/JPG/WEBP'; return }
  if (file.size > 5 * 1024 * 1024) { actMsg.value = '封面不能超过 5MB'; return }
  const reader = new FileReader()
  reader.onload = () => {
    actPosterData.value = reader.result
    actPosterPreview.value = reader.result
  }
  reader.readAsDataURL(file)
}

function clearPoster() {
  actPosterData.value = ''
  actPosterPreview.value = ''
  actForm.value.poster = ''
}

const ACT_STATUSES = ['报名中', '活动中', '已结束']
const ACT_STATUS_OPTIONS = ACT_STATUSES.map((st) => ({ id: st, label: st }))
const SEAT_MIN_RATINGS = [
  { id: 1, label: 'OBS-Observer' },
  { id: 2, label: 'S1-Ground/Delivery' },
  { id: 3, label: 'S2-Tower Controller' },
  { id: 4, label: 'S3-TMA Controller' },
  { id: 5, label: 'C1-Enroute Controller' },
  { id: 7, label: 'C3-Senior Controller' },
]

const actSorted = computed(() => activities.value.slice().sort((a, b) => String(b.date + b.time).localeCompare(String(a.date + a.time))))
const actTotalPages = computed(() => Math.max(1, Math.ceil(actSorted.value.length / actPageSize.value)))
const actPageItems = computed(() => actSorted.value.slice((actPage.value - 1) * actPageSize.value, actPage.value * actPageSize.value))

/* 跳转到全页活动编辑器（#/activities/new[/seq]） */
function goActivityEditor(seq) {
  window.location.hash = seq ? `#/activities/new/${seq}` : '#/activities/new'
}

function openActForm(a) {
  actMsg.value = ''
  actOk.value = false
  if (a) {
    actEditingId.value = a.id
    actForm.value = {
      date: a.date || '', time: a.time || '', title: a.title || '', dep: a.dep || '', arr: a.arr || '',
      route: a.route || '', distance: a.distance || '', notams: a.notams || '', poster: a.poster || '',
      status: a.status || '报名中',
      seats: (a.seats || []).map((x) => ({ ...x })),
    }
  } else {
    actEditingId.value = null
    actForm.value = { date: '', time: '20:00', title: '', dep: '', arr: '', route: '', distance: '', notams: '', poster: '', status: '报名中', seats: [] }
  }
  actPosterData.value = ''
  actPosterPreview.value = actForm.value.poster || ''
  actFormOpen.value = true
}

function addSeat() {
  actForm.value.seats.push({ callsign: '', freq: '', minRating: 2, programTower: false })
}

function removeSeat(i) {
  actForm.value.seats.splice(i, 1)
}

async function saveActivity() {
  actMsg.value = ''
  actOk.value = false
  const f = actForm.value
  if (!f.title.trim() || !f.date || !f.time) {
    actMsg.value = '活动名称、时间、日期不能为空'
    return
  }
  const payload = {
    posterData: actPosterData.value || undefined,
    date: f.date, time: f.time.trim(), title: f.title.trim(), dep: f.dep.trim(), arr: f.arr.trim(),
    route: f.route.trim(), distance: f.distance.trim(), notams: f.notams.trim(), poster: f.poster.trim(),
    status: f.status,
    seats: f.seats.filter((x) => x.callsign.trim()).map((x) => ({
      callsign: x.callsign.trim(), freq: x.freq.trim(), minRating: Number(x.minRating) || 1, programTower: !!x.programTower,
    })),
  }
  actLoading.value = true
  const res = actEditingId.value
    ? await adminUpdateActivity(actEditingId.value, payload)
    : await adminAddActivity(payload)
  actLoading.value = false
  if (res.ok) {
    actFormOpen.value = false
    actMsg.value = actEditingId.value ? '活动已更新' : '活动已发布'
    actOk.value = true
    loadActivities()
  } else {
    actMsg.value = res.message
  }
}

async function setActStatus(a, status) {
  const res = await adminUpdateActivity(a.id, { status })
  if (res.ok) loadActivities()
  else actMsg.value = res.message
}

function actStatusText(st) {
  return st || '报名中'
}

async function loadActivities() {
  try {
    const res = await fetch(`${API_BASE}/api/activities`)
    const body = await res.json()
    if (body?.data) activities.value = body.data
  } catch {}
  // 删掉本页最后一条后页码会超出范围，收回最后一页
  actPage.value = Math.min(actPage.value, actTotalPages.value)
}

async function addActivity() {
  actMsg.value = ''
  actOk.value = false
  actLoading.value = true
  const res = await adminAddActivity({
    date: actDate.value, time: actTime.value.trim(), title: actTitle.value.trim(), route: actRoute.value.trim(),
    dep: actDep.value.trim(), arr: actArr.value.trim(), distance: actDistance.value.trim(),
    notams: actNotams.value.trim(), poster: actPoster.value.trim(),
  })
  actLoading.value = false
  if (res.ok) {
    actMsg.value = '活动已发布'
    actOk.value = true
    actDate.value = actTime.value = actTitle.value = actRoute.value = ''
    actDep.value = actArr.value = actDistance.value = actNotams.value = actPoster.value = ''
    loadActivities()
  } else {
    actMsg.value = res.message
  }
}

/* 删除活动 / 公告的二次确认（原先点一下就删：活动会连同全部报名记录一起消失） */
const confirmModal = ref(null) // { title, text, onOk }
const confirmBusy = ref(false)

function askConfirm(title, text, onOk) {
  confirmModal.value = { title, text, onOk }
}

async function runConfirm() {
  const m = confirmModal.value
  if (!m || confirmBusy.value) return
  confirmBusy.value = true
  try {
    confirmModal.value = null
    await m.onOk()
  } finally {
    confirmBusy.value = false
  }
}

const actDeleting = ref(false)
async function delActivity(a) {
  if (actDeleting.value) return
  actDeleting.value = true
  try {
    const res = await adminDeleteActivity(a.id)
    if (res.ok) {
      actMsg.value = ''
      await loadActivities()
    } else {
      actMsg.value = res.message
    }
  } finally {
    actDeleting.value = false
  }
}

function askDeleteActivity(a) {
  askConfirm(
    `删除活动 — ${a.title}`,
    `将删除该活动及其全部报名记录（机组 ${(a.pilots || []).length} 人、管制 ${(a.atcs || []).length} 人），删除后无法恢复。`,
    () => delActivity(a),
  )
}

/* —— 公告管理（表格 + 右侧抽屉） —— */
const USER_PAGE_SIZES = [
  { id: 10, label: '10 条/页' },
  { id: 20, label: '20 条/页' },
  { id: 50, label: '50 条/页' },
  { id: 100, label: '100 条/页' },
]
const PAGE_SIZES = [
  { id: 10, label: '10 条/页' },
  { id: 20, label: '20 条/页' },
  { id: 50, label: '50 条/页' },
]
const ANN_CATEGORIES = ['全站', '首页', '活动', '工单', '连飞']
const ANN_CATEGORY_OPTIONS = ANN_CATEGORIES.map((c) => ({ id: c, label: c }))
const ANN_LEVELS = ['普通', '重要', '严重']
const MD_BUTTONS = [
  { k: 'b', label: 'B', tip: '粗体' },
  { k: 'i', label: 'I', tip: '斜体' },
  { k: 's', label: 'S', tip: '删除线' },
  { k: 'u', label: 'U', tip: '下划线' },
  // 守则：图标只用单色/文字，不用彩色表情符号
  { k: 'link', label: '链接', tip: '链接' },
  { k: 'img', label: '图片', tip: '图片' },
  { k: 'code', label: '</>', tip: '代码' },
  { k: 'h', label: 'H', tip: '标题' },
]

const announcements = ref([])
const annPage = ref(1)
const annPageSize = ref(10)
const annMsg = ref('')
const annOk = ref(false)
const annFormOpen = ref(false)
const annEditingId = ref(null)
const annSaving = ref(false)
const annBodyEl = ref(null)
const annForm = ref({ category: '全站', title: '', content: '', audience: '', level: '普通', expireDate: '', pinned: false })

const annPageItems = computed(() => announcements.value.slice((annPage.value - 1) * annPageSize.value, annPage.value * annPageSize.value))
const annTotalPages = computed(() => Math.max(1, Math.ceil(announcements.value.length / annPageSize.value)))

/* 公告时间统一按北京时间显示/计算，不依赖浏览器所在时区 */
function fmtAnnTime(ms) {
  if (!ms) return '-'
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))
  const g = (t) => p.find((x) => x.type === t)?.value || '00'
  const hh = String(Number(g('hour')) % 24).padStart(2, '0') // 部分浏览器把 0 点写成 24
  return `${g('year')}-${g('month')}-${g('day')} ${hh}:${g('minute')}:${g('second')}`
}

/* 北京时间的"日历日期"（给日期输入框回填用） */
function bjDateText(ms) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms))
  const g = (t) => p.find((x) => x.type === t)?.value || ''
  return `${g('year')}-${g('month')}-${g('day')}`
}

/* 某一天（北京时间）的最后一毫秒 = UTC 15:59:59.999 */
function bjEndOfDay(dateText) {
  const [y, m, d] = String(dateText).split('-').map(Number)
  return Date.UTC(y, m - 1, d, 15, 59, 59, 999)
}

const annNow = ref(Date.now())
watch(annPageSize, () => { annPage.value = 1 })

async function loadAnnouncements() {
  // 管理端专用列表：包含已过期的、定向给别人的公告
  // （公开接口会过滤掉这两类，导致公告一过期就无法再编辑/删除）
  const res = await adminListAnnouncements()
  annNow.value = Date.now()
  if (res.ok) {
    announcements.value = res.list
    annPage.value = Math.min(annPage.value, annTotalPages.value)
  } else {
    annMsg.value = res.message
    annOk.value = false
  }
}

function openAnnForm(a) {
  annMsg.value = ''
  annOk.value = false
  annSaving.value = false
  if (a) {
    annEditingId.value = a.id
    annForm.value = {
      category: a.category || '全站', title: a.title || '', content: a.content || '',
      audience: a.audience || '', level: a.level || '普通',
      expireDate: a.expireAt ? bjDateText(a.expireAt) : '',
      pinned: !!a.pinned,
    }
  } else {
    annEditingId.value = null
    annForm.value = { category: '全站', title: '', content: '', audience: '', level: '普通', expireDate: '', pinned: false }
  }
  annFormOpen.value = true
}

/* 工具栏：在正文光标处插入标记 */
function mdWrap(btn) {
  const el = annBodyEl.value
  const wrap = (before, after, fallback) => {
    const v = annForm.value.content
    if (!el) { annForm.value.content = v + before + fallback + after; return }
    const start = el.selectionStart ?? v.length
    const end = el.selectionEnd ?? v.length
    const sel = v.slice(start, end) || fallback
    annForm.value.content = v.slice(0, start) + before + sel + after + v.slice(end)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + before.length + sel.length
      el.setSelectionRange(pos, pos)
    })
  }
  switch (btn.k) {
    case 'b': return wrap('**', '**', '粗体')
    case 'i': return wrap('*', '*', '斜体')
    case 's': return wrap('~~', '~~', '删除线')
    case 'u': return wrap('<u>', '</u>', '下划线')
    case 'link': return wrap('[', '](https://)', '文字')
    case 'img': return wrap('![', '](https://)', '图片')
    case 'code': return wrap('`', '`', '代码')
    case 'h': return wrap('## ', '', '标题')
  }
}

async function saveAnnouncement() {
  annMsg.value = ''
  annOk.value = false
  const f = annForm.value
  if (!f.title.trim() || !f.content.trim()) {
    annMsg.value = '标题和正文不能为空'
    return
  }
  const payload = {
    title: f.title.trim(),
    content: f.content,
    level: f.level,
    category: f.category,
    audience: f.audience.trim(),
    pinned: f.pinned,
    expireAt: f.expireDate ? bjEndOfDay(f.expireDate) : null,
  }
  if (annSaving.value) return
  annSaving.value = true
  try {
    // 编辑用 PUT：之前前端直接 fetch 且没有兜底，网络一断按钮就永远停在"保存中…"
    const res = annEditingId.value
      ? await adminUpdateAnnouncement(annEditingId.value, payload)
      : await adminAddAnnouncement(payload)
    if (!res.ok) {
      annMsg.value = res.message
      annOk.value = false
      return
    }
    annMsg.value = annEditingId.value ? '公告已更新' : '公告已发布'
    annOk.value = true
    annFormOpen.value = false
    loadAnnouncements()
  } finally {
    annSaving.value = false
  }
}

const annDeleting = ref(false)
async function delAnnouncement(a) {
  if (annDeleting.value) return
  annDeleting.value = true
  try {
    const res = await adminDeleteAnnouncement(a.id)
    if (res.ok) {
      annMsg.value = ''
      await loadAnnouncements()
    } else {
      annMsg.value = res.message
      annOk.value = false
    }
  } finally {
    annDeleting.value = false
  }
}

function askDeleteAnnouncement(a) {
  askConfirm(`删除公告 — ${a.title}`, '删除后该公告立即从首页消失，且无法恢复。', () => delAnnouncement(a))
}

/* —— 工单管理（统计/筛选/单次回复/停止接收） —— */
const ticketList = ref([])
const ticketLoading = ref(false)
const ticketOpenId = ref(null)
const ticketReply = ref('')
const ticketMsg = ref('')
const ticketChannelOpen = ref(true)
const ticketFilter = ref('unanswered') // unanswered | answered | all
const ticketPage = ref(1)
const ticketPageSize = ref(20)

const statsTotal = computed(() => ticketList.value.length)
const statsUnanswered = computed(() => ticketList.value.filter((t) => t.status === 'unanswered').length)
const statsAnswered = computed(() => ticketList.value.filter((t) => t.status === 'answered').length)

const filteredTickets = computed(() => {
  if (ticketFilter.value === 'all') return ticketList.value
  return ticketList.value.filter((t) => t.status === ticketFilter.value)
})
const ticketTotalPages = computed(() => Math.max(1, Math.ceil(filteredTickets.value.length / ticketPageSize.value)))
const ticketPageItems = computed(() => filteredTickets.value.slice((ticketPage.value - 1) * ticketPageSize.value, ticketPage.value * ticketPageSize.value))

async function loadTickets() {
  ticketLoading.value = true
  const res = await adminListTickets()
  ticketLoading.value = false
  if (res.ok) {
    ticketList.value = res.list
    // 回复掉"未回复"最后一页的最后一条后，页码会超出范围
    ticketPage.value = Math.min(ticketPage.value, ticketTotalPages.value)
  } else ticketMsg.value = res.message
  try {
    const st = await fetch(`${API_BASE}/api/ticket-settings`)
    const body = await st.json()
    if (body?.data) ticketChannelOpen.value = body.data.open
  } catch {}
}

async function toggleChannel() {
  const res = await adminSetTicketSettings(!ticketChannelOpen.value)
  if (res.ok) {
    ticketChannelOpen.value = !ticketChannelOpen.value
    ticketMsg.value = ''
  } else {
    ticketMsg.value = res.message
  }
}

function openTicket(t) {
  ticketOpenId.value = ticketOpenId.value === t.id ? null : t.id
  ticketReply.value = ''
}

const replyBusy = ref(false)
async function replyTicket(t) {
  if (!ticketReply.value.trim() || replyBusy.value) return
  replyBusy.value = true
  try {
    // 每个工单只能回复一次：双击会让第二次请求把成功提示覆盖成"已回复过"
    const res = await adminReplyTicket(t.id, ticketReply.value.trim())
    if (res.ok) {
      ticketReply.value = ''
      loadTickets()
    } else {
      ticketMsg.value = res.message
    }
  } finally {
    replyBusy.value = false
  }
}

function fmtTicketTime(ms) {
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function downloadAtt(t, i, name) {
  // 下载失败（无权限 / 文件丢失 / 网络）要给提示，不能点了没反应
  downloadTicketFile(t.id, i, name).then((r) => {
    if (!r.ok) ticketMsg.value = r.message || '附件下载失败'
  })
}

/* —— 履历管理 —— */
const recordUsers = ref([])
const recordUser = ref('')
const recordType = ref('面试')
const recordContent = ref('')
const recordMsg = ref('')
const recordOk = ref(false)
const recordList = ref([])
const recordLoading = ref(false)
const RECORD_TYPES = ['面试', '模拟机训练', '学习', '模拟机考核']

const recordUserOptions = computed(() => recordUsers.value.map((u) => ({ id: u.cid, label: `${u.username}（CID ${u.cid}）` })))

async function loadRecordUsers() {
  try {
    const res = await fetch(`${API_BASE}/api/admin/users?page=1&size=100`, { headers: authHeaders() })
    const body = await res.json()
    if (body?.data?.list) recordUsers.value = body.data.list
  } catch {}
}

async function onRecordUserChange() {
  recordList.value = []
  if (!recordUser.value) return
  recordLoading.value = true
  const res = await adminListRecords(Number(recordUser.value))
  recordLoading.value = false
  if (res.ok) recordList.value = res.list
}

const recordSaving = ref(false)
async function addRecord() {
  recordMsg.value = ''
  recordOk.value = false
  if (!recordUser.value) {
    recordMsg.value = '请先选择用户'
    return
  }
  if (!recordContent.value.trim()) {
    recordMsg.value = '履历内容不能为空'
    return
  }
  if (recordSaving.value) return // 履历只能追加、没有删除入口，双击会写出两条一样的记录
  recordSaving.value = true
  try {
    const res = await adminAddRecord({ cid: Number(recordUser.value), type: recordType.value, content: recordContent.value.trim() })
    if (res.ok) {
      recordOk.value = true
      recordMsg.value = '履历已记录'
      recordContent.value = ''
      onRecordUserChange()
    } else {
      recordMsg.value = res.message
    }
  } finally {
    recordSaving.value = false
  }
}

function fmtRecordTime(ms) {
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

/* —— 管制申请管理 —— */
const applyList = ref([])
const applyLoading = ref(false)
const applyFilter = ref('pending') // pending | approved | rejected | all
const applyMsg = ref('')
const rejectModal = ref(null) // 目标申请
const rejectReason = ref('')
const rejectError = ref('')

const APPLY_STATUS = { pending: '待审核', approved: '已通过', rejected: '已拒绝' }

const applyPage = ref(1)
const applyPageSize = ref(10)
const applyOpenId = ref(null)
const applyReply = ref('')
const applyStats = computed(() => {
  const pending = applyList.value.filter((a) => a.status === 'pending').length
  return { pending, done: applyList.value.length - pending }
})
const applyPageItems = computed(() => filteredApply.value.slice((applyPage.value - 1) * applyPageSize.value, applyPage.value * applyPageSize.value))
const applyTotalPages = computed(() => Math.max(1, Math.ceil(filteredApply.value.length / applyPageSize.value)))

function openApplyRow(a) {
  applyOpenId.value = applyOpenId.value === a.id ? null : a.id
  applyReply.value = ''
}

async function rejectApply(a) {
  const reason = applyReply.value.trim()
  if (!reason) {
    applyMsg.value = '拒绝需要填写审核意见'
    return
  }
  const res = await adminReviewAtcApplication(a.id, false, reason)
  if (res.ok) {
    applyMsg.value = ''
    applyReply.value = ''
    applyOpenId.value = null
    loadApplications()
  } else {
    applyMsg.value = res.message
  }
}

const filteredApply = computed(() => {
  if (applyFilter.value === 'all') return applyList.value
  return applyList.value.filter((a) => a.status === applyFilter.value)
})
const applyPendingCount = computed(() => applyList.value.filter((a) => a.status === 'pending').length)

// 切换筛选条件时回到第 1 页：否则"全部"翻到第 3 页再点"待审核"，会看到一张空表
watch(applyFilter, () => { applyPage.value = 1 })

async function loadApplications() {
  applyLoading.value = true
  const res = await adminListAtcApplications()
  applyLoading.value = false
  if (res.ok) {
    applyList.value = res.list
    // 审核掉本页最后一条后页码会超出范围，收回最后一页
    applyPage.value = Math.min(applyPage.value, applyTotalPages.value)
  } else applyMsg.value = res.message || '加载失败'
}

async function approveApply(a) {
  applyMsg.value = ''
  const res = await adminReviewAtcApplication(a.id, true, applyReply.value.trim() || undefined)
  if (res.ok) {
    applyMsg.value = '已同意，已授予 S1 权限'
    applyReply.value = ''
    applyOpenId.value = null
    loadApplications()
  } else {
    applyMsg.value = res.message
  }
}

function openReject(a) {
  rejectModal.value = a
  rejectReason.value = ''
  rejectError.value = ''
}

async function doReject() {
  if (!rejectReason.value.trim()) {
    rejectError.value = '请填写拒绝理由'
    return
  }
  const res = await adminReviewAtcApplication(rejectModal.value.id, false, rejectReason.value.trim())
  if (res.ok) {
    rejectModal.value = null
    applyMsg.value = '已拒绝该申请'
    loadApplications()
  } else {
    rejectError.value = res.message
  }
}

function fmtApplyTime(ms) {
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

/* —— ④ 审计日志 —— */
const auditList = ref([])
const auditLoading = ref(false)
const auditError = ref('')
const auditPage = ref(1)
const auditPageSize = ref(50)
const AUDIT_PAGE_SIZES = [
  { id: 10, label: '10 条/页' },
  { id: 20, label: '20 条/页' },
  { id: 50, label: '50 条/页' },
  { id: 100, label: '100 条/页' },
  { id: 200, label: '200 条/页' },
  { id: 400, label: '400 条/页' },
]
const auditPageItems = computed(() => auditList.value.slice((auditPage.value - 1) * auditPageSize.value, auditPage.value * auditPageSize.value))
const auditTotalPages = computed(() => Math.max(1, Math.ceil(auditList.value.length / auditPageSize.value)))

async function loadAudit() {
  auditLoading.value = true
  auditError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/admin/audit`, { headers: authHeaders() })
    const body = await res.json()
    if (res.ok && body?.data) auditList.value = body.data
    else auditError.value = body?.message || '查询失败'
  } catch {
    auditError.value = '无法连接飞控服务器'
  } finally {
    auditLoading.value = false
  }
}
</script>

<template>
  <div class="admin">
    <header v-if="denied" class="card denied">
      <p class="d-title">无权访问</p>
      <p class="d-text">你没有进入管理后台的权限。如需权限请联系平台管理员。</p>
    </header>

    <template v-else>
      <!-- ① 用户管理 -->
      <section v-if="activeTab === 'users' && showUsers" class="panel">
        <div class="toolbar">
          <input v-model="keyword" class="search" type="text" placeholder="搜索用户名 / CID / 邮箱" @keyup.enter="onSearch" />
          <button class="btn" type="button" @click="onSearch">搜索</button>
        </div>
        <p v-if="listError" class="msg error">{{ listError }}</p>
        <table class="tbl">
          <thead>
            <tr><th>CID</th><th>用户名</th><th>邮箱</th><th class="th-op">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="u in userList" :key="u.cid">
              <td>{{ u.cid }}</td>
              <td>{{ u.username }}</td>
              <td>{{ u.email }}</td>
              <td class="op">
                <button v-if="can(P.USER_PERM_EDIT) && u.cid !== me?.cid" class="btn sm" type="button" @click="openPerm(u)">修改管理权限</button>
                <span v-else-if="u.cid === me?.cid" class="dim">不能修改自己的权限</span>
                <span v-else class="dim">-</span>
              </td>
            </tr>
            <tr v-if="!userList.length && !listLoading"><td colspan="4" class="empty">没有匹配的用户</td></tr>
          </tbody>
        </table>
        <div class="pager">
          <span class="p-info">共 {{ total }} 条</span>
          <div class="p-ctrl">
            <SelectMenu :model-value="size" :options="USER_PAGE_SIZES" @update:model-value="setSize" />
            <button class="pg" type="button" :disabled="page <= 1" @click="setPage(page - 1)">上一页</button>
            <span class="p-num">{{ page }} / {{ totalPages }}</span>
            <button class="pg" type="button" :disabled="page >= totalPages" @click="setPage(page + 1)">下一页</button>
          </div>
        </div>
      </section>

      <!-- ② 飞控权限管理 -->
      <section v-if="activeTab === 'fsdperm' && showRating" class="panel">
        <p class="panel-lead">管理用户在连飞网络中的飞控权限（管制等级 OBS / S1 / S2 … ADM）。</p>
        <table class="tbl">
          <thead>
            <tr><th>CID</th><th>用户名</th><th>邮箱</th><th>当前等级</th><th class="th-op">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="u in userList" :key="u.cid">
              <td>{{ u.cid }}</td>
              <td>{{ u.username }}</td>
              <td>{{ u.email }}</td>
              <td><span class="rating-tag">{{ ratingFull(u.rating) }}</span></td>
              <td class="op">
                <button v-if="can(P.FSD_PERM_EDIT) && u.cid !== me?.cid" class="btn sm" type="button" @click="openRating(u)">修改权限</button>
                <span v-else-if="u.cid === me?.cid" class="dim">不能修改自己的权限</span>
                <span v-else class="dim">仅可查看</span>
              </td>
            </tr>
            <tr v-if="!userList.length && !listLoading"><td colspan="5" class="empty">没有匹配的用户</td></tr>
          </tbody>
        </table>
        <div class="pager">
          <span class="p-info">共 {{ total }} 条</span>
          <div class="p-ctrl">
            <SelectMenu :model-value="size" :options="USER_PAGE_SIZES" @update:model-value="setSize" />
            <button class="pg" type="button" :disabled="page <= 1" @click="setPage(page - 1)">上一页</button>
            <span class="p-num">{{ page }} / {{ totalPages }}</span>
            <button class="pg" type="button" :disabled="page >= totalPages" @click="setPage(page + 1)">下一页</button>
          </div>
        </div>
      </section>

      <!-- ②+ 飞行计划管理 -->
      <section v-if="activeTab === 'fplans' && showFPlans" class="panel">
        <div class="toolbar">
          <input v-model="planKeyword" class="search" type="text" placeholder="搜索：呼号 / CID / 用户名 / 机型 / 机场 / 航路 / 备注 / 状态" />
          <button class="btn refresh" type="button" :disabled="plansLoading" @click="loadPlans">刷新</button>
        </div>
        <p v-if="plansError" class="msg error">{{ plansError }}</p>
        <p v-if="!plansLinked" class="msg note">连飞链路尚未接入，暂时没有数据。</p>
        <table class="tbl">
          <thead>
            <tr><th>航班号</th><th>用户</th><th>机型</th><th>起飞 → 到达</th><th>状态</th><th>提交时间</th><th class="th-op">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="p in planFiltered" :key="p.callsign">
              <td><b class="cs">{{ p.callsign }}</b><br /><span class="dim">{{ p.rules === 'V' ? 'VFR' : 'IFR' }}<template v-if="p.locked"> · 已锁定</template></span></td>
              <td>{{ p.username }}<br /><span class="dim">CID {{ p.cid }}</span></td>
              <td>{{ p.aircraft || '-' }}</td>
              <td>{{ p.dep || '-' }} → {{ p.arr || '-' }}<br /><span class="dim" v-if="p.alternate">备降 {{ p.alternate }}</span></td>
              <td><span class="st" :class="p.online ? 'on' : 'done'">{{ p.online ? '进行中' : '已完成' }}</span></td>
              <td class="dim">{{ p.firstAt }}</td>
              <td class="op"><button class="btn sm danger" type="button" @click="askDeletePlan(p)">删除</button></td>
            </tr>
            <tr v-if="!planFiltered.length && !plansLoading"><td colspan="7" class="empty">{{ planKeyword ? '没有匹配的飞行计划' : '服务器上暂无飞行计划' }}</td></tr>
          </tbody>
        </table>
        <p class="dim" style="font-size: 12px; margin-top: 10px">共 {{ planFiltered.length }} 条（服务器共 {{ plans.length }} 条）。机组断线 15 秒后计划自动删除；删除后机组端计划同步消失，需重新提交。</p>
      </section>

      <!-- ③ 在线管理 -->
      <section v-if="activeTab === 'online' && showOnline" class="panel">
        <div class="on-head">
          <div>
            <p class="on-title">在线管理</p>
            <p class="on-sub">监控在线客户端，并自助指定范围发送消息或执行打断操作</p>
          </div>
          <button class="btn refresh" type="button" @click="loadOnline">刷新</button>
        </div>

        <div class="on-stats">
          <div class="stat"><b>{{ online.pilots.length + online.atc.length }}</b><span>在线客户端</span></div>
          <div class="stat"><b>{{ online.pilots.length }}</b><span>飞行员</span></div>
          <div class="stat"><b>{{ online.atc.length }}</b><span>管制员</span></div>
          <div class="stat time"><b>{{ online.updatedAt || '-' }}</b><span>数据时间</span></div>
        </div>

        <p v-if="onlineError" class="msg error">{{ onlineError }}</p>
        <p v-if="!online.linked" class="msg note">连飞链路尚未接入，以下为占位数据；接入后此页将实时显示在线客户端。</p>

        <!-- 在线飞行员 -->
        <div class="on-block">
          <div class="on-block-head">
            <p class="on-block-title">在线飞行员</p>
            <span class="on-block-sub">当前 {{ online.pilots.length }} 个飞行员客户端</span>
          </div>
          <table class="tbl">
            <thead>
              <tr><th>飞行员</th><th>登录时间</th><th>飞行状态</th><th>通信</th><th class="th-op">操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="p in online.pilots" :key="p.callsign">
                <td><b class="cs">{{ p.callsign }}</b><br /><span class="dim">CID：{{ p.cid }}</span></td>
                <td class="dim">{{ p.logon }}</td>
                <td><b>{{ p.status }}</b><br /><span class="dim">{{ p.alt }}</span></td>
                <td><b>{{ p.freq }}</b><br /><span class="dim">语音在线</span></td>
                <td class="op">
                  <button v-if="can(P.ONLINE_MSG)" class="btn sm" type="button" @click="openMsg(p.callsign)">消息</button>
                  <button v-if="can(P.ONLINE_KILL)" class="btn sm danger" type="button" @click="openKill(p.callsign)">踢出</button>
                </td>
              </tr>
              <tr v-if="!online.pilots.length"><td colspan="5" class="empty">当前没有在线飞行员</td></tr>
            </tbody>
          </table>
        </div>

        <!-- 在线管制员 -->
        <div class="on-block">
          <div class="on-block-head">
            <p class="on-block-title">在线管制员</p>
            <span class="on-block-sub">当前 {{ online.atc.length }} 个管制席位在线</span>
          </div>
          <table class="tbl">
            <thead>
              <tr><th>席位</th><th>登录时间</th><th>频率</th><th class="th-op">操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="a in online.atc" :key="a.callsign">
                <td><b class="cs">{{ a.callsign }}</b><br /><span class="dim">CID：{{ a.cid }}</span></td>
                <td class="dim">{{ a.logon }}</td>
                <td><b>{{ a.freq }}</b></td>
                <td class="op">
                  <button v-if="can(P.ONLINE_MSG)" class="btn sm" type="button" @click="openMsg(a.callsign)">消息</button>
                  <button v-if="can(P.ONLINE_KILL)" class="btn sm danger" type="button" @click="openKill(a.callsign)">踢出</button>
                </td>
              </tr>
              <tr v-if="!online.atc.length"><td colspan="4" class="empty">当前没有在线管制席位</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- ④ 审计日志 -->
      <!-- 活动管理 -->
      <section v-if="activeTab === 'activity' && showActivity" class="panel">
        <div class="on-head">
          <div>
            <p class="on-title">活动管理</p>
            <p class="on-sub">发布的活动会显示在"活动"页的日历上</p>
          </div>
          <button v-if="can(P.ACTIVITY_MANAGE)" class="btn primary" type="button" @click="goActivityEditor(null)">新建活动</button>
        </div>
        <p v-if="actMsg" class="msg" :class="{ error: !actOk }">{{ actMsg }}</p>
        <table class="tbl">
          <thead>
            <tr><th>活动ID</th><th>发布者</th><th>活动标题</th><th>活动时间</th><th>活动状态</th><th class="th-op">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="a in actPageItems" :key="a.id">
              <td class="dim">{{ a.id.slice(0, 6) }}</td>
              <td class="dim">{{ a.publisherCid || a.publisher || '-' }}</td>
              <td>{{ a.title }}</td>
              <td class="dim">{{ a.date }} {{ a.time }}</td>
              <td><span class="act-st" :class="a.status === '报名中' ? 'open' : a.status === '活动中' ? 'live' : 'done'">{{ actStatusText(a.status) }}</span></td>
              <td class="op">
                <template v-if="can(P.ACTIVITY_MANAGE)">
                  <button class="btn sm" type="button" @click="goActivityEditor(a.seq)">编辑</button>
                  <button class="btn sm danger" type="button" @click="askDeleteActivity(a)">删除</button>
                  <!-- 状态值是"活动中"：之前发的是"已开始"，后端不认，点了没有任何效果 -->
                  <button class="btn sm" type="button" :disabled="a.status === '活动中'" @click="setActStatus(a, '活动中')">开始</button>
                  <button class="btn sm" type="button" :disabled="a.status === '已结束'" @click="setActStatus(a, '已结束')">结束</button>
                </template>
              </td>
            </tr>
            <tr v-if="!actPageItems.length"><td colspan="6" class="empty">暂无活动</td></tr>
          </tbody>
        </table>
        <div class="pager">
          <span class="p-info">共 {{ actSorted.length }} 条</span>
          <div class="p-ctrl">
            <SelectMenu :model-value="actPageSize" :options="PAGE_SIZES" @update:model-value="v => { actPageSize = v; actPage = 1 }" />
            <button class="pg" type="button" :disabled="actPage <= 1" @click="actPage--">上一页</button>
            <span class="p-num">{{ actPage }} / {{ actTotalPages }}</span>
            <button class="pg" type="button" :disabled="actPage >= actTotalPages" @click="actPage++">下一页</button>
          </div>
        </div>
      </section>

      <!-- 公告管理 -->
      <section v-if="activeTab === 'announce' && showAnnounce" class="panel">
        <div class="on-head">
          <p class="on-title">公告管理 <span class="count">共 {{ announcements.length }} 条</span></p>
          <button class="btn primary" type="button" @click="openAnnForm(null)">+ 发布</button>
        </div>

        <p v-if="annMsg" class="msg" :class="{ error: !annOk }">{{ annMsg }}</p>
        <table class="tbl">
          <thead>
            <tr><th class="th-chev"></th><th>时间</th><th>分类</th><th>标题</th><th>有效期 <span class="dim">(留空=永久)</span></th><th class="th-op">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="a in annPageItems" :key="a.id" class="row-click" @click="openAnnForm(a)">
              <td class="chev-cell">›</td>
              <td class="dim">{{ fmtAnnTime(a.time) }}</td>
              <td>
                <span class="lvl-chip" :class="'lv-' + (a.level || '普通')">{{ a.level || '普通' }}</span>
                <span v-if="a.audience" class="dim"> · 定向</span>
              </td>
              <td>{{ a.title }}</td>
              <td class="dim">
                <template v-if="a.expireAt">{{ fmtAnnTime(a.expireAt) }}<span v-if="a.expireAt <= annNow">（已过期）</span></template>
                <template v-else>—</template>
              </td>
              <td class="op"><button class="btn sm danger" type="button" @click.stop="askDeleteAnnouncement(a)">删除</button></td>
            </tr>
            <tr v-if="!announcements.length"><td colspan="6" class="empty">暂无公告</td></tr>
          </tbody>
        </table>

        <div class="pager">
          <span class="p-info">共 {{ announcements.length }} 条</span>
          <div class="p-ctrl">
            <SelectMenu v-model="annPageSize" :options="PAGE_SIZES" />
            <button class="pg" type="button" :disabled="annPage <= 1" @click="annPage--">上一页</button>
            <span class="p-num">{{ annPage }} / {{ annTotalPages }}</span>
            <button class="pg" type="button" :disabled="annPage >= annTotalPages" @click="annPage++">下一页</button>
          </div>
        </div>
      </section>

      <!-- 工单管理 -->
      <section v-if="activeTab === 'ticket' && showTicket" class="panel">
        <div class="tkt-stats">
          <div class="tkt-stat"><b>{{ statsTotal }}</b><span>工单总数</span></div>
          <div class="tkt-stat"><b>{{ statsUnanswered }}</b><span>未回复</span></div>
          <div class="tkt-stat"><b>{{ statsAnswered }}</b><span>已回复</span></div>
        </div>

        <div class="on-head">
          <p class="on-title">工单管理</p>
          <div class="tkt-filters">
            <button class="fchip" :class="{ active: ticketFilter === 'unanswered' }" type="button" @click="ticketFilter = 'unanswered'; ticketPage = 1">未回复（{{ statsUnanswered }}）</button>
            <button class="fchip" :class="{ active: ticketFilter === 'answered' }" type="button" @click="ticketFilter = 'answered'; ticketPage = 1">已回复（{{ statsAnswered }}）</button>
            <button class="fchip" :class="{ active: ticketFilter === 'all' }" type="button" @click="ticketFilter = 'all'; ticketPage = 1">全部</button>
            <button class="btn" :class="{ danger: ticketChannelOpen }" type="button" @click="toggleChannel">{{ ticketChannelOpen ? '停止接收' : '恢复接收' }}</button>
          </div>
        </div>

        <p v-if="!ticketChannelOpen" class="msg note">工单通道已停止接收：用户暂时无法提交新工单。</p>
        <p v-if="ticketMsg" class="msg" :class="{ error: ticketMsg.includes('失败') || ticketMsg.includes('不能') }">{{ ticketMsg }}</p>
        <p v-if="ticketLoading" class="msg">加载中…</p>
        <p v-if="!filteredTickets.length && !ticketLoading" class="msg">暂无工单。</p>

        <div v-for="t in ticketPageItems" :key="t.id" class="tkt">
          <div class="tkt-row" @click="openTicket(t)">
            <span class="arrow" :class="{ open: ticketOpenId === t.id }">›</span>
            <span class="tkt-no">{{ t.no }}</span>
            <span class="dim tkt-time">{{ fmtTicketTime(t.createdAt) }}</span>
            <span class="type-chip">{{ t.type }}</span>
            <b class="tkt-title">{{ t.title }}</b>
            <span class="dim">（CID {{ t.cid }}）</span>
            <span class="st" :class="t.status">{{ t.status === 'answered' ? '已回复' : '未回复' }}</span>
          </div>
          <div v-if="ticketOpenId === t.id" class="tkt-detail">
            <div class="d-row">
              <span class="d-label">工单内容</span>
              <div class="d-value">
                <p class="tkt-content">{{ t.content }}</p>
                <div v-if="t.attachments?.length" class="d-atts">
                  <button v-for="(a, i) in t.attachments" :key="i" class="att-chip" type="button" @click="downloadAtt(t, i, a.name)">附件 {{ i + 1 }}：{{ a.name }}（{{ fmtSize(a.size) }}）</button>
                </div>
              </div>
            </div>
            <div class="d-row">
              <span class="d-label">回复</span>
              <div class="d-value">
                <template v-if="t.reply">
                  <p class="tkt-content">{{ t.reply.text }}</p>
                  <p class="dim tkt-reply-meta">{{ fmtTicketTime(t.reply.time) }} · {{ t.reply.by }}</p>
                </template>
                <template v-else>
                  <textarea v-model="ticketReply" class="reply-box" rows="3" placeholder="补充说明…" />
                  <div class="tkt-actions">
                    <button class="btn sm primary" type="button" :disabled="replyBusy" @click="replyTicket(t)">发送</button>
                  </div>
                </template>
              </div>
            </div>
          </div>
        </div>

        <div v-if="filteredTickets.length" class="pager">
          <span class="p-info">共 {{ filteredTickets.length }} 条</span>
          <div class="p-ctrl">
            <SelectMenu :model-value="ticketPageSize" :options="PAGE_SIZES" @update:model-value="v => { ticketPageSize = v; ticketPage = 1 }" />
            <button class="pg" type="button" :disabled="ticketPage <= 1" @click="ticketPage--">上一页</button>
            <span class="p-num">{{ ticketPage }} / {{ ticketTotalPages }}</span>
            <button class="pg" type="button" :disabled="ticketPage >= ticketTotalPages" @click="ticketPage++">下一页</button>
          </div>
        </div>
      </section>

      <!-- 履历管理 -->
      <section v-if="activeTab === 'record' && showRecord" class="panel">
        <p class="panel-lead">为用户添加管制履历（面试 / 模拟机训练 / 学习 / 模拟机考核），记录人与时间自动获取。</p>
        <div class="rec-user-row">
          <span class="d-label">选择用户</span>
          <SelectMenu
            class="rec-select-wrap"
            :model-value="recordUser"
            :options="recordUserOptions"
            placeholder="点击选择用户（只能选一个）"
            @update:model-value="v => { recordUser = v; onRecordUserChange() }"
          />
        </div>

        <div v-if="recordUser" class="rec-form">
          <div class="rec-type-row">
            <span class="d-label">类型</span>
            <div class="chip-row">
              <button v-for="tp in RECORD_TYPES" :key="tp" class="chip" :class="{ active: recordType === tp }" type="button" @click="recordType = tp">{{ tp }}</button>
            </div>
          </div>
          <textarea v-model="recordContent" class="input sm" rows="3" placeholder="履历内容…" />
          <button class="btn primary" type="button" :disabled="recordSaving" @click="addRecord">{{ recordSaving ? '记录中…' : '新增履历' }}</button>
        </div>

        <p v-if="recordMsg" class="msg" :class="{ error: !recordOk }">{{ recordMsg }}</p>

        <div v-if="recordUser">
          <p class="panel-lead">该用户已有履历（{{ recordList.length }} 条）：</p>
          <p v-if="recordLoading" class="msg">加载中…</p>
          <table v-if="recordList.length" class="tbl">
            <thead>
              <tr><th>记录时间</th><th>类型</th><th>记录人</th><th>内容</th></tr>
            </thead>
            <tbody>
              <tr v-for="r in recordList" :key="r.id">
                <td class="dim">{{ fmtRecordTime(r.time) }}</td>
                <td><span class="type-chip">{{ r.type }}</span></td>
                <td>{{ r.recorder }}</td>
                <td class="dim">{{ r.content }}</td>
              </tr>
            </tbody>
          </table>
          <p v-else-if="!recordLoading" class="msg">暂无履历。</p>
        </div>
      </section>

      <!-- 管制申请管理（与工单管理同构） -->
      <section v-if="activeTab === 'apply' && showApply" class="panel">
        <div class="tkt-stats">
          <div class="tkt-stat"><b>{{ applyList.length }}</b><span>申请总数</span></div>
          <div class="tkt-stat"><b>{{ applyStats.pending }}</b><span>待审核</span></div>
          <div class="tkt-stat"><b>{{ applyStats.done }}</b><span>已处理</span></div>
        </div>

        <div class="on-head">
          <p class="on-title">管制员申请管理</p>
          <div class="tkt-filters">
            <button class="fchip" :class="{ active: applyFilter === 'pending' }" type="button" @click="applyFilter = 'pending'">待审核（{{ applyStats.pending }}）</button>
            <button class="fchip" :class="{ active: applyFilter === 'approved' }" type="button" @click="applyFilter = 'approved'">已通过</button>
            <button class="fchip" :class="{ active: applyFilter === 'rejected' }" type="button" @click="applyFilter = 'rejected'">已拒绝</button>
            <button class="fchip" :class="{ active: applyFilter === 'all' }" type="button" @click="applyFilter = 'all'">全部</button>
            <button class="btn" type="button" @click="loadApplications">刷新</button>
          </div>
        </div>

        <p v-if="applyMsg" class="msg">{{ applyMsg }}</p>
        <p v-if="applyLoading" class="msg">加载中…</p>
        <p v-if="!applyPageItems.length && !applyLoading" class="msg">暂无申请。</p>

        <div v-for="a in applyPageItems" :key="a.id" class="tkt">
          <div class="tkt-row" @click="openApplyRow(a)">
            <span class="arrow" :class="{ open: applyOpenId === a.id }">›</span>
            <span class="tkt-no">{{ a.id.slice(0, 8) }}</span>
            <span class="dim tkt-time">{{ fmtApplyTime(a.time) }}</span>
            <span v-if="a.guest" class="type-chip">客座</span>
            <b class="tkt-title">{{ a.username }}（CID {{ a.cid }}）</b>
            <span class="st" :class="a.status === 'pending' ? 'unanswered' : 'answered'">{{ APPLY_STATUS[a.status] || a.status }}</span>
          </div>
          <div v-if="applyOpenId === a.id" class="tkt-detail">
            <div class="d-row">
              <span class="d-label">为什么想成为管制员</span>
              <div class="d-value"><p class="tkt-content">{{ a.reason }}</p></div>
            </div>
            <div class="d-row">
              <span class="d-label">管制经历</span>
              <div class="d-value"><p class="tkt-content">{{ a.experience }}</p></div>
            </div>
            <div class="d-row">
              <span class="d-label">回复</span>
              <div class="d-value">
                <template v-if="a.review && !a.review.cancelled">
                  <p class="tkt-content">{{ a.status === 'approved' ? '已通过审核，已授予 S1 权限' : (a.review.reason || '已拒绝') }}</p>
                  <p class="dim tkt-reply-meta">{{ fmtApplyTime(a.review.time) }} · {{ a.review.by }}</p>
                </template>
                <template v-else-if="a.status === 'pending'">
                  <textarea v-model="applyReply" class="reply-box" rows="3" placeholder="审核意见（拒绝时必填）…" />
                  <div class="tkt-actions">
                    <button class="btn sm" type="button" @click="rejectApply(a)">拒绝</button>
                    <button class="btn sm primary" type="button" @click="approveApply(a)">同意并回复</button>
                  </div>
                </template>
                <p v-else class="dim">申请人已取消该申请。</p>
              </div>
            </div>
          </div>
        </div>

        <div v-if="filteredApply.length" class="pager">
          <span class="p-info">共 {{ filteredApply.length }} 条</span>
          <div class="p-ctrl">
            <SelectMenu :model-value="applyPageSize" :options="PAGE_SIZES" @update:model-value="v => { applyPageSize = v; applyPage = 1 }" />
            <button class="pg" type="button" :disabled="applyPage <= 1" @click="applyPage--">上一页</button>
            <span class="p-num">{{ applyPage }} / {{ applyTotalPages }}</span>
            <button class="pg" type="button" :disabled="applyPage >= applyTotalPages" @click="applyPage++">下一页</button>
          </div>
        </div>
      </section>

      <!-- 公告编辑抽屉（贴右侧，与列表连在一起；切到别的管理页时不能还盖在上面） -->
      <div v-if="annFormOpen && activeTab === 'announce'" class="ann-drawer">
        <div class="ad-head">
          <p class="ad-title">{{ annEditingId ? '编辑公告' : '发布' }}</p>
          <button class="ad-close" type="button" @click="annFormOpen = false">✕</button>
        </div>
        <div class="ad-body">
          <p class="fld-label">分类</p>
          <SelectMenu v-model="annForm.category" :options="ANN_CATEGORY_OPTIONS" class="ad-select" />
          <p class="fld-hint">分类目前只作标记，所有公告都显示在首页的"系统通告"里。</p>

          <p class="fld-label">标题</p>
          <input v-model="annForm.title" class="input sm" type="text" placeholder="公告标题" />

          <p class="fld-label">正文</p>
          <div class="md-toolbar">
            <button v-for="b in MD_BUTTONS" :key="b.k" class="md-btn" type="button" :title="b.tip" @click="mdWrap(b)">{{ b.label }}</button>
          </div>
          <textarea ref="annBodyEl" v-model="annForm.content" class="input sm md-body" rows="9" placeholder="正文。支持粗体/斜体/链接/标题等简单标记。" />
          <p class="fld-hint">工具栏按钮会在正文里插入标记：**粗体**、*斜体*、[文字](链接)、# 标题 等，用户端会按格式显示。</p>

          <p class="fld-label">定向发送（选填）</p>
          <input v-model="annForm.audience" class="input sm" type="text" placeholder="邮箱或 UID，多个用逗号分隔" />
          <p class="fld-hint">留空 = 发给所有人；填了只发给这些账号 —— 其它用户看不到这条公告。</p>

          <div class="lvl-row">
            <div>
              <p class="fld-label">级别</p>
              <div class="lvl-picks">
                <button v-for="l in ANN_LEVELS" :key="l" class="lvl-pick" :class="['lv-' + l, { active: annForm.level === l }]" type="button" @click="annForm.level = l">{{ l }}</button>
              </div>
            </div>
            <div class="lvl-preview">
              <p class="fld-label">标识预览</p>
              <span class="lvl-chip" :class="'lv-' + annForm.level">{{ annForm.level }}</span>
            </div>
          </div>

          <div class="date-row">
            <div>
              <p class="fld-label">有效期（留空=永久）</p>
              <input v-model="annForm.expireDate" class="input sm" type="date" />
            </div>
            <label class="pin-check"><input v-model="annForm.pinned" type="checkbox" /> 置顶</label>
          </div>
        </div>
        <div class="ad-foot">
          <button class="btn" type="button" @click="annFormOpen = false">取消</button>
          <button class="btn primary" type="button" :disabled="annSaving" @click="saveAnnouncement">{{ annSaving ? '保存中…' : (annEditingId ? '保存' : '发布') }}</button>
        </div>
      </div>

      <!-- 审计日志 -->
      <section v-if="activeTab === 'audit' && showAudit" class="panel">
        <div class="on-head">
          <p class="on-title">审计日志 <span class="count">共 {{ auditList.length }} 条</span></p>
          <button class="btn" type="button" @click="loadAudit">刷新</button>
        </div>
        <p v-if="auditError" class="msg error">{{ auditError }}</p>
        <p class="panel-lead">日志保存在服务器上（data/audit.json），后台不提供删除入口；如需清理请登录服务器手动处理。</p>

        <table class="tbl">
          <thead>
            <tr><th>时间</th><th>操作者</th><th>动作</th><th>详情</th></tr>
          </thead>
          <tbody>
            <tr v-for="(a, i) in auditPageItems" :key="i">
              <td class="dim">{{ new Date(a.time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) }}</td>
              <td>{{ a.actorName }}（{{ a.actorCid }}）</td>
              <td>{{ a.action }}</td>
              <td class="dim">{{ a.detail }}</td>
            </tr>
            <tr v-if="!auditList.length && !auditLoading"><td colspan="4" class="empty">暂无审计记录</td></tr>
          </tbody>
        </table>

        <div v-if="auditList.length" class="pager">
          <span class="p-info">共 {{ auditList.length }} 条</span>
          <div class="p-ctrl">
            <SelectMenu :model-value="auditPageSize" :options="AUDIT_PAGE_SIZES" @update:model-value="v => { auditPageSize = v; auditPage = 1 }" />
            <button class="pg" type="button" :disabled="auditPage <= 1" @click="auditPage--">上一页</button>
            <span class="p-num">{{ auditPage }} / {{ auditTotalPages }}</span>
            <button class="pg" type="button" :disabled="auditPage >= auditTotalPages" @click="auditPage++">下一页</button>
          </div>
        </div>
      </section>
    </template>

    <!-- 发布/编辑活动弹窗 -->
    <div v-if="actFormOpen" class="modal-mask">
      <div class="modal act-modal">
        <div class="m-head">
          <p class="m-title">{{ actEditingId ? '编辑活动' : '发布活动' }}</p>
          <button class="m-close" type="button" @click="actFormOpen = false">✕</button>
        </div>

        <p class="form-section">基本信息</p>
        <label class="fld"><span><i>*</i> 活动名称</span><input v-model="actForm.title" class="input sm" type="text" /></label>
        <div class="fld-row">
          <label class="fld"><span><i>*</i> 活动日期</span><input v-model="actForm.date" class="input sm" type="date" /></label>
          <label class="fld"><span><i>*</i> 活动时间</span><input v-model="actForm.time" class="input sm" type="text" placeholder="20:00" /></label>
          <label class="fld"><span>活动状态</span>
            <SelectMenu v-model="actForm.status" :options="ACT_STATUS_OPTIONS" />
          </label>
        </div>
        <div class="fld-row">
          <label class="fld"><span><i>*</i> 出发机场</span><input v-model="actForm.dep" class="input sm" type="text" placeholder="ZBAA" /></label>
          <label class="fld"><span><i>*</i> 到达机场</span><input v-model="actForm.arr" class="input sm" type="text" placeholder="ZSPD" /></label>
        </div>
        <div class="fld-row">
          <label class="fld"><span><i>*</i> 航路</span><input v-model="actForm.route" class="input sm" type="text" /></label>
          <label class="fld"><span><i>*</i> 航路距离</span><input v-model="actForm.distance" class="input sm" type="text" placeholder="1200km" /></label>
        </div>
        <label class="fld"><span>NOTAMS</span><textarea v-model="actForm.notams" class="input sm" rows="2" /></label>
        <div class="fld">
          <span>活动封面（可选，留空则不显示海报）</span>
          <div class="poster-up">
            <label class="poster-box">
              <img v-if="actPosterPreview" :src="actPosterPreview" alt="封面预览" />
              <span v-else class="poster-plus">+</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" class="poster-input" @change="onPosterPick" />
            </label>
            <div class="poster-side">
              <span v-if="actPosterPreview" class="au-clear" @click="clearPoster">移除封面</span>
              <span class="fld-hint">点击方框选择本地图片（PNG/JPG/WEBP，≤5MB），发布后立即生效</span>
            </div>
          </div>
        </div>

        <p class="form-section">席位信息</p>
        <div v-for="(seat, i) in actForm.seats" :key="i" class="seat-row">
          <input v-model="seat.callsign" class="input sm" type="text" placeholder="呼号 ZBAA_TWR" />
          <input v-model="seat.freq" class="input sm" type="text" placeholder="频率 118.500" />
          <SelectMenu :model-value="seat.minRating" :options="SEAT_MIN_RATINGS" @update:model-value="v => (seat.minRating = v)" />
          <label class="prog-switch">
            <span>程序塔</span>
            <label class="switch sm"><input v-model="seat.programTower" type="checkbox" /><span class="slider" /></label>
          </label>
          <button class="seat-del" type="button" @click="removeSeat(i)">✕</button>
        </div>
        <button class="btn sm" type="button" @click="addSeat">+ 添加席位</button>
        <p class="seat-hint">「最小权限」是报名该席位所需的飞控权限（与平台管理权限无关，也不影响用户本身权限）。</p>

        <p v-if="actMsg" class="msg" :class="{ error: !actOk }">{{ actMsg }}</p>
        <div class="m-actions">
          <button class="btn primary" type="button" :disabled="actLoading" @click="saveActivity">{{ actLoading ? '保存中…' : (actEditingId ? '保存' : '发布') }}</button>
          <button class="btn" type="button" @click="actFormOpen = false">取消</button>
        </div>
      </div>
    </div>

    <!-- 删除飞行计划确认弹窗 -->
    <div v-if="planDelModal" class="modal-mask">
      <div class="modal" style="width: min(460px, calc(100vw - 40px))">
        <p class="m-title">删除飞行计划 — {{ planDelModal.callsign }}</p>
        <p class="m-sub dim">删除后连飞服务器上保存的该计划立即移除；在线机组会收到私信通知，需重新提交（机组客户端里已加载的计划需其自行清除或重新连接）。</p>
        <p class="m-sub dim">航线：{{ planDelModal.dep || '-' }} → {{ planDelModal.arr || '-' }}（{{ planDelModal.aircraft || '-' }}）</p>
        <p v-if="planDelError" class="msg error">{{ planDelError }}</p>
        <div class="m-actions">
          <button class="btn" type="button" @click="planDelModal = null">取消</button>
          <button class="btn danger" type="button" :disabled="planDelSaving" @click="confirmDeletePlan">{{ planDelSaving ? '删除中…' : '确认删除' }}</button>
        </div>
      </div>
    </div>

    <!-- 删除活动 / 公告确认弹窗 -->
    <div v-if="confirmModal" class="modal-mask">
      <div class="modal" style="width: min(460px, calc(100vw - 40px))">
        <p class="m-title">{{ confirmModal.title }}</p>
        <p class="m-sub dim">{{ confirmModal.text }}</p>
        <div class="m-actions">
          <button class="btn" type="button" @click="confirmModal = null">取消</button>
          <button class="btn danger" type="button" :disabled="confirmBusy" @click="runConfirm">确认删除</button>
        </div>
      </div>
    </div>

    <!-- 拒绝申请弹窗 -->
    <div v-if="rejectModal" class="modal-mask">
      <div class="modal" style="width: min(460px, calc(100vw - 40px))">
        <p class="m-title">拒绝申请 — {{ rejectModal.username }}</p>
        <p class="m-sub dim">拒绝理由会展示给申请人</p>
        <textarea v-model="rejectReason" class="input sm" rows="4" placeholder="请填写拒绝理由…" style="margin-top: 10px" />
        <p v-if="rejectError" class="msg error">{{ rejectError }}</p>
        <div class="m-actions">
          <button class="btn" type="button" @click="rejectModal = null">取消</button>
          <button class="btn danger" type="button" @click="doReject">确认拒绝</button>
        </div>
      </div>
    </div>

    <!-- 修改管理权限弹窗 -->
    <div v-if="permModal" class="modal-mask">
      <div class="modal perm-modal">
        <p class="m-title">修改管理权限 — {{ permModal.username }}（CID {{ permModal.cid }}）</p>
        <div class="perm-grid">
          <label v-for="d in PERM_DEFS" :key="d.key" class="perm-item">
            <input type="checkbox" v-model="permDraft[d.key]" @change="onPermToggle(d.key)" />
            <span>{{ d.label }}</span>
          </label>
        </div>
        <p v-if="permHint" class="msg note">{{ permHint }}</p>
        <p v-if="permError" class="msg error">{{ permError }}</p>
        <div class="m-actions">
          <button class="btn" type="button" @click="permModal = null">取消</button>
          <button class="btn primary" type="button" :disabled="permSaving" @click="savePerm">{{ permSaving ? '保存中…' : '保存' }}</button>
        </div>
      </div>
    </div>

    <!-- ② 修改权限弹窗 -->
    <div v-if="ratingModal" class="modal-mask">
      <div class="modal">
        <p class="m-title">修改权限 · {{ ratingModal.username }}（CID {{ ratingModal.cid }}）</p>
        <label class="m-field">
          <span class="m-label">管制等级</span>
          <SelectMenu v-model="ratingPick" :options="ratingOptions" />
        </label>
        <p class="m-note">注：SOLO 与 UM 标记将在后续版本支持。</p>
        <div class="flag-block">
          <p class="flag-title">标志</p>
          <div class="flag-row">
            <label class="flag"><input v-model="ratingFlags.solo" type="checkbox" /> solo</label>
            <label class="flag"><input v-model="ratingFlags.um" type="checkbox" /> UM</label>
            <label class="flag"><input v-model="ratingFlags.programTower" type="checkbox" /> 程序塔</label>
            <label class="flag"><input v-model="ratingFlags.tier2" type="checkbox" /> Tier2（T2 非雷达管制）</label>
          </div>
        </div>
        <p v-if="ratingError" class="msg error">{{ ratingError }}</p>
        <div class="m-actions">
          <button class="btn" type="button" @click="ratingModal = null">取消</button>
          <button class="btn primary" type="button" :disabled="ratingLoading" @click="submitRating">
            {{ ratingLoading ? '提交中…' : '确认修改' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ③ 消息弹窗 -->
    <div v-if="msgModal" class="modal-mask">
      <div class="modal">
        <p class="m-title">发送消息 · {{ msgModal.callsign }}</p>
        <p class="m-note">对方将以发送人的 CID 作为称呼看到这条消息。</p>
        <textarea v-model="msgText" class="m-textarea" rows="4" placeholder="输入要发送的内容" />
        <p v-if="msgDone" class="msg ok">消息已提交。</p>
        <p v-if="msgError" class="msg error">{{ msgError }}</p>
        <div class="m-actions">
          <button class="btn" type="button" @click="msgModal = null">关闭</button>
          <button class="btn primary" type="button" :disabled="msgLoading" @click="sendMsg">
            {{ msgLoading ? '发送中…' : '发送' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 踢出二次确认弹窗 -->
    <div v-if="killModal" class="modal-mask">
      <div class="modal">
        <p class="m-title">确认踢出</p>
        <p class="m-note">确定要将 <b>{{ killModal.callsign }}</b> 从网络中踢出吗？此操作会立即断开其连接。</p>
        <p v-if="killError" class="msg error">{{ killError }}</p>
        <div class="m-actions">
          <button class="btn" type="button" @click="killModal = null">取消</button>
          <button class="btn danger" type="button" :disabled="killLoading" @click="doKill">
            {{ killLoading ? '执行中…' : '确认踢出' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.admin {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.tab-btn {
  padding: 9px 20px;
  border-radius: 8px;
  border: 1px solid var(--line);
  font-size: 13.5px;
  color: var(--text-dim);
  transition: background 0.2s, color 0.2s;
}

.tab-btn.active {
  background: var(--accent);
  color: var(--on-accent);
}

.panel {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 18px 20px;
}

.panel-lead {
  font-size: 13px;
  color: var(--text-dim);
  margin-bottom: 14px;
}

.toolbar {
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
}

.search {
  flex: 1;
  max-width: 420px;
  padding: 9px 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  outline: none;
  transition: border-color 0.2s;
}

.search:focus {
  border-color: var(--text-dim);
}

.btn {
  padding: 8px 16px;
  border-radius: 8px;
  border: 1px solid var(--line);
  font-size: 13px;
  color: var(--text);
  transition: background 0.2s, border-color 0.2s;
}

.btn:hover {
  border-color: var(--text-dim);
}

.btn.primary {
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--accent);
}

.btn.primary:hover {
  background: var(--accent-strong);
}

.btn.danger {
  background: rgba(217, 74, 61, 0.12);
  color: var(--danger);
  border-color: rgba(217, 74, 61, 0.4);
}

.btn.danger:hover {
  background: rgba(217, 74, 61, 0.25);
}

.btn.sm {
  padding: 5px 12px;
  font-size: 12.5px;
}

.act-form {
  display: grid;
  grid-template-columns: auto 1fr 1.4fr 1.4fr auto;
  gap: 8px;
  margin-bottom: 14px;
  align-items: center;
}

.act-form .input.sm {
  padding: 8px 12px;
  font-size: 13px;
}

.act-form .input.sm[type='date'] {
  min-width: 130px;
}

.tbl {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}

.tbl th {
  text-align: left;
  padding: 9px 12px;
  color: var(--text-dim);
  font-weight: 500;
  border-bottom: 1px solid var(--line);
}

.tbl td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
}

.tbl .th-op {
  text-align: right;
}

.tbl .op {
  text-align: right;
  white-space: nowrap;
}

.tbl .empty {
  text-align: center;
  color: var(--text-dim);
  padding: 18px 0;
}

.dim {
  color: var(--text-dim);
  font-size: 12.5px;
}

.rating-tag {
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--line);
  font-size: 12px;
  letter-spacing: 0.06em;
}

/* 飞行计划状态：进行中（绿）/ 已完成（橙） */
.st.on {
  color: #3fa05a;
  border-color: #3fa05a;
}

.st.done {
  color: #ff8c00;
  border-color: #ff8c00;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 14px;
  flex-wrap: wrap;
  gap: 10px;
}

.p-info {
  font-size: 12.5px;
  color: var(--text-dim);
}

.p-ctrl {
  display: flex;
  align-items: center;
  gap: 8px;
}

.p-size {
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 12.5px;
  outline: none;
}

.pg {
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  font-size: 12.5px;
  color: var(--text-dim);
}

.pg:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--text-dim);
}

.pg:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.p-num {
  font-size: 12.5px;
  color: var(--text);
}

/* 在线管理 */
.on-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.on-title {
  font-size: 15px;
  font-weight: 600;
}

.on-sub {
  font-size: 12.5px;
  color: var(--text-dim);
}

.on-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 18px;
}

.on-stats .stat {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 14px 16px;
}

.on-stats b {
  font-size: 18px;
}

.on-stats span {
  display: block;
  font-size: 11.5px;
  color: var(--text-dim);
  margin-top: 2px;
}

.on-stats .time b {
  font-size: 14px;
  font-weight: 600;
}

.msg.note {
  color: var(--text-dim);
}

.msg.ok {
  color: var(--ok, #45d483);
}

.on-block {
  border: 1px solid var(--line);
  border-radius: 8px;
  margin-top: 16px;
  overflow: hidden;
}

.on-block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 14px 18px 10px;
}

.on-block-title {
  font-size: 14.5px;
  font-weight: 600;
}

.on-block-sub {
  font-size: 12px;
  color: var(--text-dim);
}

.cs {
  letter-spacing: 0.04em;
}

/* 弹窗：长方形微圆角（守则 ③） */
.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.modal {
  width: min(440px, 100%);
  background: var(--bg-soft);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 22px 24px;
  box-shadow: 0 18px 50px var(--shadow);
}

.m-title {
  font-size: 16px;
  font-weight: 700;
  margin-bottom: 14px;
}

.m-field {
  display: block;
  margin-bottom: 12px;
}

.m-label {
  display: block;
  font-size: 12.5px;
  color: var(--text-dim);
  margin-bottom: 6px;
}

.m-select {
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  outline: none;
}

.m-note {
  font-size: 12px;
  color: var(--text-dim);
  margin-bottom: 12px;
}

.m-textarea {
  width: 100%;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  padding: 10px 12px;
  outline: none;
  resize: vertical;
  margin-bottom: 6px;
}

.m-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 8px;
}

.denied {
  text-align: center;
  padding: 40px 20px;
}

.d-title {
  font-size: 17px;
  font-weight: 700;
  margin-bottom: 8px;
}

.d-text {
  font-size: 13.5px;
  color: var(--text-dim);
}
/* 管制申请管理 */
.apply-card {
  border: 1px solid var(--line);
  border-radius: 8px;
  margin-bottom: 12px;
  overflow: hidden;
}

.ap-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line);
}

.ap-head b {
  font-size: 14px;
}

.guest-chip {
  font-size: 11.5px;
  padding: 2px 10px;
  border-radius: 4px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.ap-head .st {
  font-size: 11.5px;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid var(--text-dim);
  color: var(--text-dim);
}

.ap-head .st.pending {
  color: var(--text);
  border-color: var(--text);
}

.ap-head .st.approved {
  color: var(--bg);
  background: var(--text);
  border-color: var(--text);
}

.ap-time {
  margin-left: auto;
  font-size: 12px;
}

.ap-body {
  padding: 4px 16px 10px;
}

.ap-row {
  display: flex;
  gap: 14px;
  padding: 8px 0;
  border-bottom: 1px dashed var(--line);
  font-size: 13px;
}

.ap-row:last-child {
  border-bottom: none;
}

.ap-label {
  flex-shrink: 0;
  width: 132px;
  color: var(--text-dim);
  font-weight: 600;
}

.ap-text {
  flex: 1;
  white-space: pre-wrap;
  line-height: 1.7;
}

.ap-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 10px 16px 14px;
}

/* 权限编辑器 */
.perm-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 18px;
  margin: 6px 0 4px;
}

.perm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
}

.perm-modal {
  width: min(640px, calc(100vw - 40px));
}

/* 公告管理 */
.ann-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
}

.ann-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.ann-row .input {
  flex: 1;
}

.level-pick {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  color: var(--text-dim);
  cursor: pointer;
  white-space: nowrap;
}

.ann-content {
  resize: vertical;
}

/* 工单管理 */
.tkt {
  border: 1px solid var(--line);
  border-radius: 8px;
  margin-bottom: 10px;
  overflow: hidden;
}

.tkt-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 16px;
  cursor: pointer;
  transition: background 0.15s;
}

.tkt-row:hover {
  background: var(--hover);
}

.tkt-title {
  flex: 1;
  font-size: 13.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tkt-time {
  font-size: 12px;
}

.st {
  flex-shrink: 0;
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.st.answered {
  color: var(--text);
  border-color: var(--text);
}

.st.closed {
  opacity: 0.55;
}

.tkt-detail {
  border-top: 1px dashed var(--line);
  padding: 6px 16px 14px;
}

.tkt-content {
  font-size: 13px;
  padding: 10px 0;
  white-space: pre-wrap;
}

.tkt-reply {
  margin: 8px 0;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
}

.tkt-reply.admin {
  background: var(--hover);
}

.tkt-reply-meta {
  font-size: 11.5px;
  color: var(--text-dim);
  margin-bottom: 3px;
}

.tkt-reply-text {
  font-size: 13px;
  white-space: pre-wrap;
}

.tkt-input {
  margin-top: 8px;
}

.tkt-actions {
  margin-top: 8px;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.act-modal { width: min(720px, calc(100vw - 40px)); }

.form-section {
  font-size: 13px;
  font-weight: 700;
  margin: 16px 0 10px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--line);
}

.fld { display: block; margin-bottom: 10px; }
.fld > span { display: block; font-size: 12px; color: var(--text-dim); margin-bottom: 4px; }
.fld > span i { color: var(--text); font-style: normal; margin-right: 2px; }
.fld-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.fld-row:has(.fld:nth-child(2):last-child) { grid-template-columns: 1fr 1fr; }

.seat-row {
  display: grid;
  grid-template-columns: 1.1fr 0.9fr 1.3fr auto auto;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}

.prog-switch { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-dim); white-space: nowrap; }

.switch.sm { width: 36px; height: 20px; }
.switch.sm .slider::before { width: 14px; height: 14px; }
.switch.sm input:checked + .slider::before { transform: translateX(16px); }

.seat-del {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}
.seat-del:hover { color: var(--text); }

.seat-hint { font-size: 11.5px; color: var(--text-dim); margin: 8px 0 4px; }

.act-st {
  font-size: 11.5px;
  padding: 2px 10px;
  border-radius: 4px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}
.act-st.open { color: var(--text); border-color: var(--text); }
.act-st.live { color: var(--text); border-color: var(--text); background: var(--hover); font-weight: 600; }
.act-st.done { opacity: 0.6; }

.ops-flags { display: flex; gap: 12px; font-size: 12px; color: var(--text-dim); }
.flag { display: flex; align-items: center; gap: 4px; white-space: nowrap; }

/* 公告表 + 右侧抽屉 */
.count {
  font-size: 12.5px;
  font-weight: 400;
  color: var(--text-dim);
  margin-left: 8px;
}

.th-chev { width: 28px; }

.row-click { cursor: pointer; }
.row-click:hover { background: var(--hover); }

.chev-cell { color: var(--text-dim); font-size: 14px; }

.lvl-chip {
  display: inline-block;
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 4px;
  border: 1px solid var(--line);
  color: var(--text);
  white-space: nowrap;
}

.lvl-chip.lv-重要 { border-color: var(--text); }
.lvl-chip.lv-严重 { background: var(--text); color: var(--bg); border-color: var(--text); }

.ann-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 420px;
  z-index: 70;
  display: flex;
  flex-direction: column;
  background: var(--panel-strong);
  border-left: 1px solid var(--line);
  box-shadow: -16px 0 48px var(--shadow);
}

.ad-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line);
}

.ad-title { font-size: 15px; font-weight: 700; }

.ad-close {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.ad-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px 20px;
}

.ad-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px;
  border-top: 1px solid var(--line);
}

.fld-label {
  font-size: 12.5px;
  font-weight: 600;
  margin: 14px 0 6px;
}

.fld-hint {
  font-size: 11.5px;
  color: var(--text-dim);
  margin-top: 5px;
  line-height: 1.6;
}

.ad-select { width: 100%; }

.md-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--line);
  border-bottom: none;
  border-radius: 8px 8px 0 0;
  background: var(--hover);
}

.md-btn {
  min-width: 30px;
  height: 26px;
  padding: 0 7px;
  border-radius: 4px;
  border: 1px solid transparent;
  font-size: 12.5px;
  color: var(--text-dim);
}

.md-btn:hover { color: var(--text); border-color: var(--line); background: var(--card-bg); }

.md-body {
  width: 100%;
  border-radius: 0 0 8px 8px !important;
  resize: vertical;
  line-height: 1.7;
}

.lvl-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.lvl-picks { display: flex; gap: 6px; }

.lvl-pick {
  font-size: 12.5px;
  padding: 5px 14px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.lvl-pick.active { color: var(--text); border-color: var(--text); font-weight: 600; background: var(--hover); }
.lvl-pick.lv-严重.active { background: var(--text); color: var(--bg); }

.lvl-preview { text-align: right; }

.date-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
}

.date-row input[type='date'] { width: 180px; }

.pin-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-dim);
  padding-bottom: 8px;
  cursor: pointer;
}

/* 工单/申请回复框 */
.reply-box {
  width: 100%;
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13px;
  line-height: 1.7;
  resize: vertical;
  outline: none;
}

.reply-box:focus { border-color: var(--text-dim); }

/* 活动封面上传 */
.poster-up { display: flex; gap: 14px; align-items: flex-start; }

.poster-box {
  position: relative;
  width: 110px;
  height: 110px;
  flex-shrink: 0;
  border: 1px dashed var(--text-dim);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-dim);
  cursor: pointer;
  overflow: hidden;
}

.poster-box:hover { border-color: var(--text); color: var(--text); }
.poster-box img { width: 100%; height: 100%; object-fit: contain; background: #0d0d0d; }
.poster-plus { font-size: 28px; line-height: 1; }
.poster-input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.poster-side { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }

.au-clear {
  font-size: 12px;
  color: var(--text);
  opacity: 0.75;
  cursor: pointer;
  width: fit-content;
}

.au-clear:hover { text-decoration: underline; opacity: 1; }

.tkt-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
  margin-bottom: 18px;
}

.tkt-stat {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 14px 18px;
}

.tkt-stat b {
  display: block;
  font-size: 22px;
  font-weight: 800;
}

.tkt-stat span {
  font-size: 12.5px;
  color: var(--text-dim);
}

.tkt-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.fchip {
  font-size: 12.5px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.fchip.active {
  color: var(--text);
  border-color: var(--text);
  font-weight: 600;
}

.arrow {
  color: var(--text-dim);
  transition: transform 0.2s;
}

.arrow.open {
  transform: rotate(90deg);
}

.tkt-no {
  font-size: 12.5px;
  color: var(--text-dim);
  width: 130px;
  flex-shrink: 0;
}

.type-chip {
  font-size: 11.5px;
  padding: 2px 10px;
  border-radius: 4px;
  border: 1px solid var(--text-dim);
  color: var(--text);
  width: 64px;
  text-align: center;
  flex-shrink: 0;
}

.d-row {
  display: flex;
  gap: 14px;
  padding: 9px 0;
  border-bottom: 1px dashed var(--line);
  font-size: 13px;
}

.d-row:last-child {
  border-bottom: none;
}

.d-label {
  flex-shrink: 0;
  width: 80px;
  color: var(--text-dim);
  font-weight: 600;
}

.d-value {
  flex: 1;
  min-width: 0;
}

.d-atts {
  margin-top: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.att-chip {
  font-size: 12px;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 3px 10px;
  color: var(--text);
}

.rec-user-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 14px;
}

.rec-user-row .d-label {
  width: 70px;
}

.rec-select {
  flex: 1;
  min-width: 420px;
  height: 38px;
  padding: 0 12px;
  font-size: 13.5px;
}

.rec-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

/* 分类/类型 chips（履历类型等） */
.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  font-size: 12.5px;
  padding: 6px 16px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  background: transparent;
  transition: color 0.15s, border-color 0.15s, background 0.15s;
}

.chip:hover { color: var(--text); border-color: var(--text-dim); }

.chip.active {
  color: var(--text);
  border-color: var(--text);
  background: var(--hover);
  font-weight: 600;
}

.rec-type-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.rec-type-row .d-label {
  width: 70px;
}

.act-form.wide {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
}

.act-form.wide .btn {
  grid-column: -2 / -1;
}
</style>
