<script setup>
import { computed, onMounted, ref } from 'vue'
import { API_BASE } from '../config'
import { getToken, clearTokens, saveTokens, fetchMe, updateProfile, changePassword, requestEmailChange, avatarUrl } from '../api'

/* 未登录踢回登录页 */
if (!getToken()) {
  window.location.href = '/login'
}

const me = ref(null)
const loadError = ref('')

/* 头像：qq → QQ 头像；custom → 上传图；默认 → 首字母 */
const avatarSrc = ref(null)
const avatarFailed = ref(false)
const avatarBusy = ref(false)
const avatarMsg = ref('')
const pendingAvatar = ref(null) // 表单里暂选的头像（提交后生效）
const initial = computed(() => (me.value?.username || '?').charAt(0).toUpperCase())

function loadAvatar() {
  avatarFailed.value = false
  const url = avatarUrl(me.value)
  avatarSrc.value = url
  if (!url) avatarFailed.value = true
}

function onAvatarError() {
  avatarFailed.value = true
  avatarSrc.value = null
}

/* 点击头像直接换头像（与 QQ 头像互斥） */
function pickAvatar() {
  if (avatarLocked.value) return
  document.getElementById('avatar-file')?.click()
}

function onAvatarPick(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    avatarMsg.value = '头像仅支持 PNG/JPG/WEBP'
    return
  }
  if (file.size > 2 * 1024 * 1024) {
    avatarMsg.value = '头像图片过大（限 2MB）'
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    pendingAvatar.value = reader.result // 暂存，提交后生效
  }
  reader.readAsDataURL(file)
}

/* 已上传过自定义头像时可移除（立即生效，恢复默认字母头像并解锁 QQ） */
async function removeCustomAvatar() {
  avatarBusy.value = true
  const res = await updateProfile({ qq: '', qqType: 'letter' })
  avatarBusy.value = false
  if (!res.ok) {
    avatarMsg.value = res.message
    return
  }
  const meRes = await fetchMe()
  if (meRes.ok) me.value = meRes.user
  notifyMeUpdated()
  loadAvatar()
}

const RATING_TEXT = { '-1': 'STS', 1: 'OBS', 2: 'S1', 3: 'S2', 4: 'S3', 5: 'C1', 6: 'C2', 7: 'C3', 8: 'I1', 9: 'I2', 10: 'I3', 11: 'SUP', 12: 'ADM' }
const RATING_LONG = { '-1': 'Suspended', 1: 'Observer', 2: 'Ground/Delivery', 3: 'Tower Controller', 4: 'TMA Controller', 5: 'Enroute Controller', 6: 'Controller 2 (not in use)', 7: 'Senior Controller', 8: 'Instructor 1', 9: 'Instructor 2', 10: 'Instructor 3', 11: 'Supervisor', 12: 'Administrator' }
const displayRating = computed(() => {
  const id = me.value?.rating ?? 1
  // 权限框格式：S2/Tower Controller，勾了 solo/UM 追加在后
  let t = `${RATING_TEXT[id] || 'OBS'}/${RATING_LONG[id] || 'Observer'}`
  if (me.value?.solo) t += '/SOLO'
  if (me.value?.um) t += '/UM'
  return t
})
const isController = computed(() => (me.value?.rating || 0) >= 2)

/* ---------- 连线数据（时长 + 最近动态） ---------- */
const pilotMinutes = ref(0)
const atcMinutes = ref(0)
const pilotRecent = ref([])
const atcRecent = ref([])

const fmtHours = (m) => `${(m / 60).toFixed(2)}h`

function fmtTime(ms) {
  if (!ms) return '-'
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/* 最近动态表格：机组 + 管制按上线时间倒序，最多 10 条 */
const recentRows = computed(() => {
  const all = [...pilotRecent.value, ...atcRecent.value]
  all.sort((a, b) => (b.logon || 0) - (a.logon || 0))
  return all.slice(0, 10)
})

function fmtDuration(m) {
  const n = Number(m) || 0
  if (n <= 0) return '-'
  const h = Math.floor(n / 60)
  const min = n % 60
  return h ? `${h}小时${min ? min + '分' : ''}` : `${min}分钟`
}

/* ---------- 账户设置 ---------- */
const setTab = ref('info') // info | pwd
const formUsername = ref('')
const formEmail = ref('')
const formQQ = ref('')
const qqDirty = ref(false)
const saving = ref(false)
const saveMsg = ref('')
const saveOk = ref(false)

/* 强制互斥：填了 QQ 就不能上传；传了/已用上传头像就不能填 QQ */
const avatarLocked = computed(() => !!formQQ.value.trim())
const qqLocked = computed(() => !!pendingAvatar.value || me.value?.avatarType === 'custom')
const qqPlaceholder = computed(() => {
  if (me.value?.avatarType === 'custom') return '已使用上传头像，QQ 不可用'
  if (me.value?.avatarType === 'qq') return String(me.value.qq || '')
  return '填写 QQ 号（使用 QQ 头像）'
})

function startInfo() {
  if (!me.value) return
  formUsername.value = ''
  formEmail.value = ''
  formQQ.value = ''
  qqDirty.value = false
  pendingAvatar.value = null
  saveMsg.value = ''
  saveOk.value = false
}

function onQQInput() {
  qqDirty.value = true
}

async function onSaveInfo() {
  saveMsg.value = ''
  saveOk.value = false
  const payload = {}
  let changed = false

  const un = formUsername.value.trim()
  if (un && un !== me.value.username) {
    payload.username = un
    changed = true
  }
  if (qqDirty.value && !pendingAvatar.value) {
    const qqFilled = formQQ.value.trim()
    payload.qq = qqFilled
    payload.qqType = qqFilled ? 'qq' : 'letter'
    changed = true
  }
  if (pendingAvatar.value) {
    payload.avatar = pendingAvatar.value
    changed = true
  }
  const ne = formEmail.value.trim()
  const emailChanged = !!ne && ne.toLowerCase() !== me.value.email.toLowerCase()
  if (!changed && !emailChanged) {
    saveMsg.value = '没有变更'
    return
  }
  saving.value = true
  let profileSaved = false
  if (changed) {
    const res = await updateProfile(payload)
    if (!res.ok) {
      saving.value = false
      saveMsg.value = res.message
      return
    }
    profileSaved = true
  }
  if (emailChanged) {
    const res = await requestEmailChange(ne)
    saving.value = false
    if (!res.ok) {
      // 资料与邮箱一起提交时，资料可能已经保存成功，要如实说明是部分成功
      saveMsg.value = (profileSaved ? '用户名/头像已保存；' : '') + '邮箱变更未发起：' + res.message
      return
    }
    // 先清表单再写提示（startInfo 会清空 saveMsg，顺序反了提示会被立刻抹掉）
    const meRes = await fetchMe()
    if (meRes.ok) me.value = meRes.user
    notifyMeUpdated()
    loadAvatar()
    startInfo()
    saveOk.value = true
    saveMsg.value = '确认邮件已发送到新邮箱：5 分钟内点击链接完成变更，超时链接失效、邮箱保持原样。'
    return
  }
  saving.value = false
  const meRes = await fetchMe()
  if (meRes.ok) me.value = meRes.user
  notifyMeUpdated()
  loadAvatar()
  startInfo()
  saveOk.value = true
  saveMsg.value = '资料已更新'
}

/* 资料变化后通知外层仪表盘刷新右上角的用户名 */
function notifyMeUpdated() {
  window.dispatchEvent(new Event('flycleard:me-updated'))
}

/* ---------- 修改密码 ---------- */
const pwdOld = ref('')
const pwdNew = ref('')
const pwdConfirm = ref('')
const pwdMsg = ref('')
const pwdOk = ref(false)
const pwdSaving = ref(false)

async function onSavePwd() {
  pwdMsg.value = ''
  pwdOk.value = false
  if (!pwdOld.value || !pwdNew.value || !pwdConfirm.value) {
    pwdMsg.value = '请填写完整'
    return
  }
  if (pwdNew.value.length < 8) {
    pwdMsg.value = '新密码至少 8 位'
    return
  }
  if (pwdNew.value !== pwdConfirm.value) {
    pwdMsg.value = '两次输入的新密码不一致'
    return
  }
  pwdSaving.value = true
  const res = await changePassword(pwdOld.value, pwdNew.value)
  pwdSaving.value = false
  if (!res.ok) {
    pwdMsg.value = res.message
    return
  }
  // 改密后后端作废了旧登录态并换发新的，当前设备要换上新令牌（否则下一次请求就会被登出）
  if (res.token) saveTokens(res.token, '')
  pwdOk.value = true
  pwdMsg.value = '密码已修改'
  pwdOld.value = pwdNew.value = pwdConfirm.value = ''
}

/* ---------- 退出登入（二次确认） ---------- */
const logoutConfirm = ref(false)

function doLogout() {
  clearTokens()
  window.location.href = '/login'
}

/* ---------- 加载 ---------- */
onMounted(async () => {
  const res = await fetchMe()
  if (res.ok) {
    me.value = res.user
    loadAvatar()
    startInfo()
  } else {
    loadError.value = res.message
    window.location.href = '/login'
    return
  }
  try {
    const r = await fetch(`${API_BASE}/api/users/history`, { headers: { Authorization: `Bearer ${getToken()}` } })
    const body = await r.json()
    if (body?.data) {
      pilotMinutes.value = body.data.pilotMinutes || 0
      atcMinutes.value = body.data.atcMinutes || 0
      pilotRecent.value = body.data.pilotRecent || []
      atcRecent.value = body.data.atcRecent || []
    }
  } catch {}
})
</script>

<template>
  <div class="profile">
    <div v-if="loadError" class="card error-card">{{ loadError }}</div>

    <template v-else-if="me">
      <!-- 顶部资料卡：头像（点击更换）+ CID/徽标 + 三项时长统计 -->
      <div class="card top-card">
        <div class="tc-head">
          <div class="tc-avatar">
            <!-- prevent：label 自身也会触发文件选择框，锁定时不能让它照常弹出 -->
            <label class="avatar-box" :class="{ busy: avatarBusy || avatarLocked }" @click.prevent="pickAvatar">
              <img v-if="avatarSrc && !avatarFailed" class="avatar-img" :src="avatarSrc" alt="头像" @error="onAvatarError" />
              <div v-else class="avatar-letter">{{ initial }}</div>
              <input id="avatar-file" type="file" accept="image/png,image/jpeg,image/webp" class="avatar-file" @change="onAvatarPick" />
            </label>
            <span class="avatar-hint">{{ avatarLocked ? '使用 QQ 头像' : '点击更换头像' }}</span>
            <span v-if="avatarMsg" class="avatar-msg">{{ avatarMsg }}</span>
          </div>
          <div class="tc-main">
            <p class="tc-cid">{{ me.cid }}</p>
            <div class="tc-badges">
              <span class="badge outline">{{ displayRating }}</span>
              <span class="tier2-badge" :class="me?.tier2 ? 'ok' : 'off'" title="T2 非雷达管制">Tier2</span>
              <span class="tc-email">{{ me.email }}</span>
            </div>
            <div class="tc-username">
              <svg class="u-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0" /></svg>
              <span>{{ me.username }}</span>
            </div>
          </div>
        </div>
        <div class="tc-stats">
          <div class="stat-box">
            <b>{{ fmtHours(pilotMinutes) }}</b>
            <span>飞行时长</span>
          </div>
          <div class="stat-box">
            <b>{{ fmtHours(atcMinutes) }}</b>
            <span>管制时长</span>
          </div>
          <div class="stat-box">
            <b>{{ displayRating }}</b>
            <span>当前等级</span>
          </div>
        </div>
      </div>

      <!-- 下部：最近动态 + 账户设置 -->
      <div class="bottom-grid">
        <div class="card">
          <p class="card-title">最近动态</p>
          <table v-if="recentRows.length" class="dyn-table">
            <thead>
              <tr><th>航班号</th><th>上线时间</th><th>下线时间</th><th>上线时长</th></tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in recentRows" :key="i">
                <td class="cs">{{ r.callsign }}</td>
                <td>{{ fmtTime(r.logon) }}</td>
                <td>{{ r.off ? fmtTime(r.off) : '在线中' }}</td>
                <td>{{ r.off ? fmtDuration(r.minutes) : '进行中' }}</td>
              </tr>
            </tbody>
          </table>
          <p v-else class="empty">暂无连线动态。</p>
        </div>

        <div class="card">
          <div class="set-head">
            <p class="card-title">账户设置</p>
            <button class="logout-link" type="button" @click="logoutConfirm = true">退出登入</button>
          </div>
          <div class="tabs">
            <button class="tab" :class="{ active: setTab === 'info' }" type="button" @click="setTab = 'info'">账户信息</button>
            <button class="tab" :class="{ active: setTab === 'pwd' }" type="button" @click="setTab = 'pwd'">修改密码</button>
          </div>

          <form v-if="setTab === 'info'" class="set-form" @submit.prevent="onSaveInfo">
            <label class="m-field">
              <span>邮箱</span>
              <input v-model="formEmail" class="m-input" type="email" :placeholder="me.email" />
            </label>
            <label class="m-field">
              <span>用户名</span>
              <input v-model="formUsername" class="m-input" type="text" :placeholder="me.username" />
            </label>
            <label class="m-field">
              <span>QQ</span>
              <input v-model="formQQ" class="m-input" type="text" inputmode="numeric" :placeholder="qqPlaceholder" :disabled="qqLocked" @input="onQQInput" />
            </label>
            <div class="avatar-upload">
              <span class="au-label">上传头像</span>
              <div class="au-right">
                <button
                  type="button"
                  class="au-box"
                  :class="{ disabled: avatarLocked, filled: !!pendingAvatar }"
                  @click="pickAvatar"
                >
                  <img v-if="pendingAvatar" :src="pendingAvatar" alt="待上传头像" />
                  <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
                </button>
                <div class="au-side">
                  <span v-if="pendingAvatar" class="au-clear" @click="pendingAvatar = null">取消选择</span>
                  <span v-else-if="me.avatarType === 'custom'" class="au-clear" @click="removeCustomAvatar">移除上传头像</span>
                  <span v-if="qqLocked" class="au-note">已选择上传头像：QQ 头像不可用</span>
                  <span v-else-if="avatarLocked" class="au-note">已填写 QQ：上传头像不可用</span>
                  <span v-else class="au-note">点击虚线框选择图片，提交后立即生效（与 QQ 二选一）</span>
                </div>
              </div>
            </div>
            <p v-if="saveMsg" class="m-msg" :class="{ ok: saveOk }">{{ saveMsg }}</p>
            <button class="btn-send" type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存修改' }}</button>
          </form>

          <form v-else class="set-form" @submit.prevent="onSavePwd">
            <label class="m-field">
              <span>旧密码</span>
              <input v-model="pwdOld" class="m-input" type="password" autocomplete="current-password" />
            </label>
            <label class="m-field">
              <span>新密码（至少 8 位）</span>
              <input v-model="pwdNew" class="m-input" type="password" autocomplete="new-password" />
            </label>
            <label class="m-field">
              <span>确认新密码</span>
              <input v-model="pwdConfirm" class="m-input" type="password" autocomplete="new-password" />
            </label>
            <p v-if="pwdMsg" class="m-msg" :class="{ ok: pwdOk }">{{ pwdMsg }}</p>
            <button class="btn-send" type="submit" :disabled="pwdSaving">{{ pwdSaving ? '保存中…' : '提交修改' }}</button>
          </form>
        </div>
      </div>
    </template>

    <div v-else class="card">
      <p class="empty">加载中…</p>
    </div>

    <!-- 退出登入二次确认 -->
    <div v-if="logoutConfirm" class="modal-mask">
      <div class="modal small">
        <p class="m-title">退出登入</p>
        <p class="m-content">确定要退出当前账号吗？</p>
        <div class="m-actions">
          <button class="btn-ghost" type="button" @click="logoutConfirm = false">取消</button>
          <button class="btn-danger" type="button" @click="doLogout">退出</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.profile {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 1100px;
  margin: 0 auto;
}

.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 18px 22px;
}

.error-card {
  color: var(--danger);
}

.empty {
  font-size: 13px;
  color: var(--text-dim);
  padding: 8px 0;
}

/* 顶部资料卡 */
.top-card {
  background: var(--panel);
}

.tc-head {
  display: flex;
  gap: 28px;
  align-items: flex-start;
}

.tc-avatar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.avatar-box {
  position: relative;
  cursor: pointer;
  display: block;
}

.avatar-img {
  width: 96px;
  height: 96px;
  border-radius: 50%;
  object-fit: cover;
  border: 1px solid var(--line);
  display: block;
}

.avatar-letter {
  width: 96px;
  height: 96px;
  border-radius: 50%;
  background: var(--hover);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 40px;
  font-weight: 700;
  border: 1px solid var(--line);
}

.avatar-file {
  display: none;
}

.avatar-box.busy .avatar-img,
.avatar-box.busy .avatar-letter {
  opacity: 0.5;
}

.avatar-hint {
  font-size: 11.5px;
  color: var(--text-dim);
}

.avatar-msg {
  font-size: 11px;
  color: var(--text);
  opacity: 0.75;
  max-width: 110px;
  text-align: center;
}

.tc-main {
  flex: 1;
  min-width: 0;
}

.tc-cid {
  font-size: 30px;
  font-weight: 800;
  line-height: 1.1;
}

.tc-badges {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0 12px;
  flex-wrap: wrap;
}

.badge {
  font-size: 11.5px;
  padding: 3px 12px;
  border-radius: 999px;
  font-weight: 600;
}

.badge.outline {
  border: 1px solid var(--text-dim);
  color: var(--text);
}

/* Tier2（T2 非雷达管制）资格框：未授权红 / 已授权绿 */
.tier2-badge {
  font-size: 11.5px;
  padding: 3px 12px;
  border-radius: 4px;
  font-weight: 600;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.tier2-badge.off {
  border-color: #e05555;
  color: #e05555;
}

.tier2-badge.ok {
  border-color: #3fa05a;
  color: #3fa05a;
}

.tc-email {
  font-size: 13px;
  color: var(--text-dim);
}

.tc-username {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 420px;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 9px 14px;
  font-size: 13.5px;
  color: var(--text);
  background: var(--card-bg);
}

.u-icon {
  width: 15px;
  height: 15px;
  color: var(--text-dim);
  flex-shrink: 0;
}

/* 三项统计 */
.tc-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
  margin-top: 18px;
}

.stat-box {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 14px 18px;
}

.stat-box b {
  display: block;
  font-size: 22px;
  font-weight: 800;
}

.stat-box span {
  font-size: 12.5px;
  color: var(--text-dim);
  margin-top: 4px;
  display: block;
}

/* 下部双栏 */
.bottom-grid {
  display: grid;
  grid-template-columns: 1fr 1.1fr;
  gap: 14px;
  align-items: start;
}

.card-title {
  font-size: 15px;
  font-weight: 600;
}

/* 最近动态 */
/* 最近动态表格：左到右 航班号 / 上线时间 / 下线时间 / 上线时长 */
.dyn-table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 12px;
  font-size: 12.5px;
}

.dyn-table th {
  text-align: left;
  color: var(--text-dim);
  font-weight: 500;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}

.dyn-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  color: var(--text);
  white-space: nowrap;
}

.dyn-table tbody tr:last-child td { border-bottom: none; }

.dyn-table .cs { color: var(--text); font-weight: 600; }

/* 账户设置 */
.set-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.logout-link {
  font-size: 13px;
  color: var(--danger, #b83030);
  font-weight: 600;
}

.logout-link:hover {
  text-decoration: underline;
}

.tabs {
  display: flex;
  gap: 22px;
  border-bottom: 1px solid var(--line);
  margin: 12px 0 16px;
}

.tab {
  font-size: 13.5px;
  padding: 0 2px 9px;
  color: var(--text-dim);
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  transition: color 0.2s, border-color 0.2s;
}

.tab.active {
  color: var(--text);
  font-weight: 600;
  border-bottom-color: var(--text);
}

.set-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 上传头像：虚线框 + 号（与 QQ 硬互斥） */
.avatar-upload {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.au-label {
  width: 70px;
  flex-shrink: 0;
  font-size: 12px;
  color: var(--text-dim);
  padding-top: 38px;
}

.au-right {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.au-box {
  width: 96px;
  height: 96px;
  flex-shrink: 0;
  border: 1px dashed var(--text-dim);
  border-radius: 8px;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-dim);
  cursor: pointer;
  overflow: hidden;
  transition: border-color 0.2s, color 0.2s;
}

.au-box:hover:not(.disabled) {
  border-color: var(--text);
  color: var(--text);
}

.au-box.disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.au-box svg {
  width: 26px;
  height: 26px;
}

.au-box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.au-side {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 4px;
}

.au-clear {
  font-size: 12px;
  color: var(--text);
  opacity: 0.75;
  cursor: pointer;
  width: fit-content;
}

.au-clear:hover {
  text-decoration: underline;
  opacity: 1;
}

.au-note {
  font-size: 11.5px;
  color: var(--text-dim);
  max-width: 240px;
  line-height: 1.5;
}

.m-field > span {
  display: block;
  font-size: 12px;
  color: var(--text-dim);
  margin-bottom: 4px;
}

.m-input {
  width: 100%;
  padding: 9px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13.5px;
}

.m-msg {
  font-size: 12.5px;
}

.m-msg.ok {
  opacity: 0.75;
}

.btn-send {
  align-self: flex-start;
  font-size: 13px;
  font-weight: 600;
  padding: 9px 22px;
  border-radius: 8px;
  background: var(--text);
  color: var(--bg);
}

.btn-send:hover {
  filter: brightness(1.15);
}

/* 退出确认弹窗 */
.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal.small {
  width: min(360px, calc(100vw - 40px));
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  padding: 20px 22px;
  box-shadow: 0 16px 48px var(--shadow);
}

.m-title {
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 10px;
}

.m-content {
  font-size: 13.5px;
}

.m-actions {
  margin-top: 14px;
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

.btn-danger {
  font-size: 13px;
  padding: 7px 20px;
  border-radius: 8px;
  background: #b83030;
  color: #ffffff;
  font-weight: 600;
}

@media (max-width: 900px) {
  .bottom-grid,
  .top-card {
    grid-template-columns: 1fr;
  }

  .tc-stats {
    grid-template-columns: 1fr;
  }
}
</style>
