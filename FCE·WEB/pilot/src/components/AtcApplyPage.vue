<script setup>
import { computed, onMounted, ref } from 'vue'
import { API_BASE } from '../config'
import { cancelMyAtcApplication, fetchMe, fetchMyAtcApplication, getToken, submitAtcApplication } from '../api'

const me = ref(null)
const app = ref(null)
const loading = ref(true)
const isController = computed(() => (me.value?.rating || 0) >= 2)

/* 提交弹窗 */
const showNew = ref(false)
const reason = ref('')
const experience = ref('')
const guest = ref(false)
const msg = ref('')
const okFlag = ref(false)
const saving = ref(false)

/* 取消申请二次确认 */
const confirmCancel = ref(false)
const cancelMsg = ref('')

const STATUS = { pending: '待审核', approved: '已通过', rejected: '已拒绝', cancelled: '已取消' }

function fmtTime(ms) {
  if (!ms) return '-'
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

/* 飞控内各板块没有独立地址：通过事件让外层仪表盘切到"管制员档案"（原先的 #/dashboard 链接点了没有任何效果） */
function goAtcFile() {
  window.dispatchEvent(new CustomEvent('flycleard:go', { detail: 'atc-file' }))
}

function openNew() {
  reason.value = ''
  experience.value = ''
  guest.value = false
  msg.value = ''
  okFlag.value = false
  showNew.value = true
}

async function submit() {
  msg.value = ''
  if (!reason.value.trim()) {
    msg.value = '请填写为什么想成为管制员'
    return
  }
  if (!experience.value.trim()) {
    msg.value = '请填写管制经历（没有请填「无」）'
    return
  }
  saving.value = true
  const res = await submitAtcApplication({ reason: reason.value.trim(), experience: experience.value.trim(), guest: guest.value })
  saving.value = false
  if (!res.ok) {
    msg.value = res.message
    return
  }
  showNew.value = false
  okFlag.value = true
  msg.value = res.message
  load()
}

async function doCancel() {
  const res = await cancelMyAtcApplication()
  confirmCancel.value = false
  if (!res.ok) {
    cancelMsg.value = res.message
    return
  }
  cancelMsg.value = '申请已取消'
  load()
}

async function load() {
  const res = await fetchMyAtcApplication()
  if (res.ok) app.value = res.data
  loading.value = false
}

onMounted(async () => {
  const r = await fetchMe()
  if (r.ok) me.value = r.user
  load()
})
</script>

<template>
  <div class="apply">
    <div class="card">
      <p class="card-title">管制员申请进度</p>

      <p v-if="loading" class="empty">加载中…</p>

      <!-- 空态：从未提交 -->
      <div v-else-if="!app" class="empty-state">
        <svg class="box-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3 3 7.5 12 12l9-4.5L12 3Z" />
          <path d="M3 7.5v9L12 21l9-4.5v-9" />
          <path d="M12 12v9" />
        </svg>
        <p class="empty-text">看来你还没有提交过管制员申请</p>
        <button class="btn-send" type="button" @click="openNew">立刻提交</button>
      </div>

      <template v-else>
        <!-- 已是管制员提示 -->
        <div v-if="isController" class="promo">
          <p>你已经是管制员了。</p>
          <a class="promo-link" href="#/dashboard" @click.prevent="goAtcFile">前往管制员档案 →</a>
        </div>

        <!-- 步骤条 -->
        <div class="stepper">
          <div class="step done">
            <span class="dot">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20h4l10-10-4-4L4 16v4Z" /><path d="m14 6 4 4" /></svg>
            </span>
            <p class="s-label">已提交申请，等待审核</p>
          </div>
          <div class="bar" :class="{ active: app.status === 'pending' }" />
          <div class="step" :class="{ active: app.status === 'pending', done: app.status !== 'pending' }">
            <span class="dot">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></svg>
            </span>
            <p class="s-label">{{ app.status === 'pending' ? '空管中心已受理，审核中' : '审核已结束' }}</p>
            <button v-if="app.status === 'pending'" class="cancel-btn" type="button" @click="confirmCancel = true">取消申请</button>
          </div>
          <div class="bar" :class="{ active: app.status === 'approved' }" />
          <div class="step" :class="{ active: app.status === 'approved', done: app.status === 'approved' }">
            <span class="dot">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
            </span>
            <p class="s-label">{{ app.status === 'approved' ? '已通过' : app.status === 'rejected' ? '未通过' : app.status === 'cancelled' ? '已取消' : '等待结果' }}</p>
          </div>
        </div>

        <div v-if="app.status === 'rejected'" class="note-reject">
          <p>很遗憾，这次申请未被通过。</p>
          <p v-if="app.review?.reason" class="reject-reason">拒绝理由：{{ app.review.reason }}</p>
          <button class="btn-send re-submit" type="button" @click="openNew">重新提交</button>
        </div>
        <div v-else-if="app.status === 'cancelled'" class="note-reject">
          <p>你已取消该申请，可随时重新提交。</p>
          <button class="btn-send re-submit" type="button" @click="openNew">重新提交</button>
        </div>

        <!-- 提交的申请信息 -->
        <p class="sub-title">提交的申请信息</p>
        <table class="info-tbl">
          <tbody>
            <tr><th>申请 ID</th><td>{{ app.id?.slice(0, 8) }}</td></tr>
            <tr><th>CID</th><td>{{ app.cid }}</td></tr>
            <tr><th>邮箱</th><td>{{ me?.email || '-' }}</td></tr>
            <tr><th>为什么想成为管制员</th><td>{{ app.reason }}</td></tr>
            <tr><th>管制经历</th><td>{{ app.experience }}</td></tr>
            <tr><th>客座管制</th><td>{{ app.guest ? '是' : '否' }}</td></tr>
            <tr v-if="app.status !== 'pending'"><th>审核时间</th><td>{{ fmtTime(app.review?.time) }}</td></tr>
          </tbody>
        </table>

        <p v-if="msg" class="m-msg" :class="{ ok: okFlag }">{{ msg }}</p>
        <p v-if="cancelMsg" class="m-msg ok">{{ cancelMsg }}</p>
      </template>
    </div>

    <!-- 提交弹窗 -->
    <div v-if="showNew" class="modal-mask">
      <div class="modal">
        <div class="m-head">
          <p class="m-title">提交管制员申请</p>
          <button class="m-close" type="button" @click="showNew = false">✕</button>
        </div>

        <div class="info-banner">
          <svg class="i-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 8h.01M11 12h1v5h1" /></svg>
          <div>
            <p class="i-title">此回答没有标准答案</p>
            <p class="i-sub">空管中心一般不会因此拒绝您的加入申请，请放心填写</p>
          </div>
        </div>

        <label class="m-field">
          <span><i>*</i> 为什么想成为管制员</span>
          <textarea v-model="reason" class="m-input" rows="3" placeholder="请简单描述一下你为什么想成为管制员" />
        </label>

        <label class="m-field">
          <span><i>*</i> 管制经历</span>
          <textarea v-model="experience" class="m-input" rows="3" placeholder="请简单描述一下你的管制经历，没有请填「无」" />
        </label>

        <div class="guest-row">
          <span class="g-label"><i>*</i> 客座管制</span>
          <label class="switch"><input v-model="guest" type="checkbox" /><span class="slider" /></label>
        </div>

        <p v-if="msg" class="m-msg" :class="{ ok: okFlag }">{{ msg }}</p>
        <div class="m-actions">
          <button class="btn-send" type="button" :disabled="saving" @click="submit">{{ saving ? '提交中…' : '确认' }}</button>
          <button class="btn-ghost" type="button" @click="showNew = false">取消</button>
        </div>
      </div>
    </div>

    <!-- 取消申请二次确认 -->
    <div v-if="confirmCancel" class="modal-mask">
      <div class="modal small">
        <p class="m-title">取消申请</p>
        <p class="m-content">确定要取消这份管制员申请吗？取消后可随时重新提交。</p>
        <div class="m-actions">
          <button class="btn-ghost" type="button" @click="confirmCancel = false">再想想</button>
          <button class="btn-danger" type="button" @click="doCancel">确认取消</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.apply { max-width: 1100px; }

.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 18px 22px;
}

.card-title {
  font-size: 15px;
  font-weight: 700;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}

.empty { font-size: 13px; color: var(--text-dim); padding: 8px 0; }

/* 空态 */
.empty-state { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 54px 20px 44px; }
.box-icon { width: 72px; height: 72px; color: var(--text-dim); opacity: 0.7; }
.empty-text { font-size: 13.5px; color: var(--text-dim); }

.btn-send {
  font-size: 13px;
  font-weight: 600;
  padding: 9px 24px;
  border-radius: 8px;
  background: var(--text);
  color: var(--bg);
}
.btn-send:hover { filter: brightness(1.15); }

/* 已是管制员提示 */
.promo {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
  padding: 11px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  font-size: 13px;
  background: var(--hover);
}
.promo-link { color: var(--text); font-weight: 600; text-decoration: underline; }

/* 步骤条 */
.stepper {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 0;
  padding: 26px 0 20px;
}
.step { display: flex; flex-direction: column; align-items: center; gap: 8px; width: 220px; }
.dot {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-dim);
  background: var(--card-bg);
}
.dot svg { width: 15px; height: 15px; }
.step.done .dot, .step.active .dot { border-color: var(--text); color: var(--text); }
.step.active .dot { box-shadow: 0 0 0 3px var(--hover); }
.s-label { font-size: 12.5px; color: var(--text-dim); text-align: center; }
.step.done .s-label, .step.active .s-label { color: var(--text); }
.bar { flex: 1; height: 1px; background: var(--line); margin-top: 15px; }
.bar.active { background: var(--text); }

.cancel-btn {
  margin-top: 2px;
  font-size: 12px;
  padding: 5px 16px;
  border-radius: 999px;
  border: 1px solid var(--danger, #b83030);
  color: var(--danger, #b83030);
}
.cancel-btn:hover { background: rgba(184, 48, 48, 0.12); }

.note-reject { font-size: 13.5px; color: var(--text-dim); line-height: 1.7; margin-bottom: 12px; }
.reject-reason { margin-top: 4px; }
.re-submit { margin-top: 10px; }

/* 申请信息表 */
.sub-title { font-size: 14px; font-weight: 700; margin: 20px 0 10px; }
.info-tbl { width: 100%; border-collapse: collapse; font-size: 13px; border: 1px solid var(--line); }
.info-tbl th, .info-tbl td { padding: 10px 14px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.info-tbl tr:last-child th, .info-tbl tr:last-child td { border-bottom: none; }
.info-tbl th { width: 220px; font-weight: 600; color: var(--text-dim); background: var(--hover); }
.info-tbl td { white-space: pre-wrap; line-height: 1.6; }

.m-msg { font-size: 12.5px; margin-top: 10px; }
.m-msg.ok { opacity: 0.8; }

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
  width: min(560px, calc(100vw - 40px));
  max-height: calc(100vh - 80px);
  overflow-y: auto;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  padding: 20px 24px;
  box-shadow: 0 16px 48px var(--shadow);
}
.modal.small { width: min(380px, calc(100vw - 40px)); }
.m-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.m-title { font-size: 16px; font-weight: 700; }
.m-content { font-size: 13.5px; line-height: 1.7; }
.m-close { width: 28px; height: 28px; border-radius: 6px; color: var(--text-dim); border: 1px solid var(--line); }

.info-banner { display: flex; gap: 12px; border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; margin-bottom: 16px; }
.i-icon { width: 20px; height: 20px; flex-shrink: 0; color: var(--text); }
.i-title { font-size: 13px; font-weight: 600; }
.i-sub { font-size: 12px; color: var(--text-dim); margin-top: 3px; }

.m-field { display: block; margin-bottom: 14px; }
.m-field > span { display: block; font-size: 12.5px; color: var(--text-dim); margin-bottom: 5px; }
.m-field i { color: var(--text); font-style: normal; margin-right: 2px; }
.m-input {
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13.5px;
  resize: vertical;
}

.guest-row { display: flex; align-items: center; gap: 14px; margin: 4px 0 8px; }
.g-label { font-size: 12.5px; color: var(--text-dim); }
.g-label i { color: var(--text); font-style: normal; margin-right: 2px; }

.switch { position: relative; width: 44px; height: 26px; flex-shrink: 0; }
.switch input { opacity: 0; width: 0; height: 0; }
.slider { position: absolute; inset: 0; border-radius: 999px; background: var(--line); transition: background 0.25s; cursor: pointer; }
.slider::before {
  content: '';
  position: absolute;
  left: 3px;
  top: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
  transition: transform 0.25s;
}
.switch input:checked + .slider { background: var(--text); }
.switch input:checked + .slider::before { transform: translateX(18px); }

.m-actions { margin-top: 12px; display: flex; justify-content: flex-end; gap: 10px; }
.btn-ghost { font-size: 13px; padding: 8px 20px; border-radius: 8px; border: 1px solid var(--line); color: var(--text-dim); }
.btn-danger { font-size: 13px; font-weight: 600; padding: 8px 20px; border-radius: 8px; background: #b83030; color: #ffffff; }
</style>
