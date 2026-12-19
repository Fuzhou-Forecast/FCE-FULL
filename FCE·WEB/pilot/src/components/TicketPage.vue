<script setup>
import { computed, onMounted, ref } from 'vue'
import { API_BASE } from '../config'
import SelectMenu from './SelectMenu.vue'
import { createTicket, downloadTicketFile, fetchTicketSettings, getToken } from '../api'

const tickets = ref([])
const loading = ref(true)
const ticketOpen = ref(true)
const showNew = ref(false)
const page = ref(1)
const pageSize = ref(20)
const TICKET_PAGE_SIZES = [
  { id: 10, label: '10 条/页' },
  { id: 20, label: '20 条/页' },
  { id: 50, label: '50 条/页' },
]
const expanded = ref(null)

/* 新建工单表单 */
const TYPES = ['建议', 'Bug反馈', '投诉', '表扬', '其他']
const newType = ref('建议')
const newTitle = ref('')
const newContent = ref('')
const newFiles = ref([]) // { name, size, b64 }
const newError = ref('')
const newOk = ref(false)
const submitting = ref(false)

const loadError = ref('') // 列表加载失败的原因
const listMsg = ref('') // 附件下载失败等提示

const STATUS_TEXT = { unanswered: '未回复', answered: '已回复' }

const sorted = computed(() => tickets.value.slice().sort((a, b) => b.createdAt - a.createdAt))
const totalPages = computed(() => Math.max(1, Math.ceil(sorted.value.length / pageSize.value)))
const pageItems = computed(() => sorted.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

function fmtTime(ms) {
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

async function load() {
  loadError.value = ''
  try {
    const res = await fetch(`${API_BASE}/api/tickets`, { headers: { Authorization: `Bearer ${getToken()}` } })
    const body = await res.json()
    // 加载失败不能显示成"暂无工单"——会让人以为自己的工单没了
    if (res.ok && body?.status === 'SUCCESS') tickets.value = body.data || []
    else loadError.value = body?.message || '工单加载失败，请刷新重试'
  } catch {
    loadError.value = '无法连接飞控服务器，请检查网络后重试'
  }
  loading.value = false
}

function openNew() {
  if (!ticketOpen.value) return
  newType.value = '建议'
  newTitle.value = ''
  newContent.value = ''
  newFiles.value = []
  newError.value = ''
  newOk.value = false
  submitting.value = false
  showNew.value = true
}

function pickFiles(e) {
  const files = Array.from(e.target.files || [])
  e.target.value = ''
  // 文件是异步读进列表的，上限要按"已有 + 本次选中"一起算：
  // 一次多选 5 个时原先会全部加进去，直到提交才被后端以"附件最多 3 个"拒绝
  let room = 3 - newFiles.value.length
  for (const f of files) {
    if (room <= 0) {
      newError.value = '附件最多 3 个'
      break
    }
    if (f.size > 10 * 1024 * 1024) {
      newError.value = `附件 ${f.name} 超过 10MB`
      continue
    }
    room -= 1
    const reader = new FileReader()
    reader.onload = () => {
      newFiles.value.push({ name: f.name, size: f.size, b64: String(reader.result).split(',')[1] || '' })
    }
    reader.readAsDataURL(f)
  }
}

function removeFile(i) {
  newFiles.value.splice(i, 1)
}

async function submitTicket() {
  newError.value = ''
  if (!newTitle.value.trim() || !newContent.value.trim()) {
    newError.value = '标题和详细描述不能为空'
    return
  }
  if (submitting.value) return
  submitting.value = true
  let res
  try {
    res = await createTicket({
      type: newType.value,
      title: newTitle.value.trim(),
      content: newContent.value.trim(),
      attachments: newFiles.value,
    })
  } finally {
    submitting.value = false
  }
  if (res.ok) {
    showNew.value = false
    newOk.value = true
    await load()
    setTimeout(() => (newOk.value = false), 3000)
  } else {
    newError.value = res.message
  }
}

function toggle(t) {
  expanded.value = expanded.value === t.id ? null : t.id
}

function downloadAtt(t, i, name) {
  // 下载失败（文件丢失 / 登录态失效 / 网络）要给提示，不能点了没反应
  listMsg.value = ''
  downloadTicketFile(t.id, i, name).then((r) => {
    if (!r.ok) listMsg.value = r.message || '附件下载失败'
  })
}

onMounted(async () => {
  const st = await fetchTicketSettings()
  ticketOpen.value = st.open
  load()
})
</script>

<template>
  <div class="ticket">
    <div class="head">
      <p class="title">我的工单 <span class="count">共 {{ sorted.length }} 条</span></p>
      <button class="new-btn" :class="{ disabled: !ticketOpen }" type="button" @click="openNew">+ 新建工单</button>
    </div>
    <p v-if="!ticketOpen" class="closed-note">工单通道已停止接收，请稍后再试。</p>
    <p v-if="newOk" class="ok-note">工单已提交，请等待管理员回复。</p>
    <p v-if="listMsg" class="err-note">{{ listMsg }}</p>

    <div class="list card-lite">
      <p v-if="loading" class="empty">加载中…</p>
      <p v-else-if="loadError" class="empty err">{{ loadError }}</p>
      <p v-else-if="!sorted.length" class="empty">暂无工单。</p>
      <div v-for="t in pageItems" :key="t.id" class="item">
        <div class="trow" @click="toggle(t)">
          <span class="arrow" :class="{ open: expanded === t.id }">›</span>
          <span class="t-no">{{ t.no }}</span>
          <span class="t-time">{{ fmtTime(t.createdAt) }}</span>
          <span class="type-chip">{{ t.type }}</span>
          <span class="t-title">{{ t.title }}</span>
          <span class="t-status" :class="t.status">{{ STATUS_TEXT[t.status] || t.status }}</span>
        </div>
        <div v-if="expanded === t.id" class="detail">
          <div class="d-row">
            <span class="d-label">工单内容</span>
            <div class="d-value">
              <p class="d-text">{{ t.content }}</p>
              <div v-if="t.attachments?.length" class="d-atts">
                <button v-for="(a, i) in t.attachments" :key="i" class="att-chip" type="button" @click="downloadAtt(t, i, a.name)">
                  附件 {{ i + 1 }}：{{ a.name }}（{{ fmtSize(a.size) }}）
                </button>
              </div>
            </div>
          </div>
          <div class="d-row">
            <span class="d-label">回复</span>
            <div class="d-value">
              <template v-if="t.reply">
                <p class="d-text">{{ t.reply.text }}</p>
                <p class="d-meta">{{ fmtTime(t.reply.time) }}</p>
              </template>
              <p v-else class="d-text dim">管理员回复后会显示在这里；如需继续沟通，请新建一个工单。</p>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="pager">
      <span class="p-info">共 {{ sorted.length }} 条</span>
      <div class="p-ctrl">
        <SelectMenu :model-value="pageSize" :options="TICKET_PAGE_SIZES" @update:model-value="v => { pageSize = v; page = 1 }" />
        <button class="pg" type="button" :disabled="page <= 1" @click="page--">上一页</button>
        <span class="p-num">{{ page }}</span>
        <button class="pg" type="button" :disabled="page >= totalPages" @click="page++">下一页</button>
      </div>
    </div>

    <!-- 新建工单弹窗 -->
    <div v-if="showNew" class="modal-mask">
      <div class="modal">
        <div class="m-head">
          <p class="m-title">新建工单</p>
          <p class="m-sub">描述得越具体，我们定位越快</p>
          <button class="m-close" type="button" @click="showNew = false">✕</button>
        </div>

        <p class="m-label">分类</p>
        <div class="chip-row">
          <button v-for="tp in TYPES" :key="tp" class="chip" :class="{ active: newType === tp }" type="button" @click="newType = tp">{{ tp }}</button>
        </div>

        <p class="m-label">标题</p>
        <input v-model="newTitle" class="m-input" type="text" placeholder="一句话说明问题" maxlength="100" />

        <p class="m-label">详细描述 <span class="m-counter">{{ newContent.length }} / 4000</span></p>
        <textarea v-model="newContent" class="m-textarea" rows="6" maxlength="4000" placeholder="发生了什么、你期望的结果、复现步骤……" />

        <p class="m-label">附件 <span class="m-counter">单个 ≤10MB，最多 3 个</span></p>
        <div class="att-row">
          <label class="att-add" :class="{ disabled: newFiles.length >= 3 }">
            + 添加附件
            <input type="file" multiple class="att-input" @change="pickFiles" />
          </label>
          <span v-for="(f, i) in newFiles" :key="i" class="att-chip">
            {{ f.name }}（{{ fmtSize(f.size) }}）
            <b class="att-x" @click="removeFile(i)">✕</b>
          </span>
        </div>

        <p v-if="newError" class="m-error">{{ newError }}</p>
        <div class="m-actions">
          <button class="btn-send" type="button" :disabled="submitting" @click="submitTicket">{{ submitting ? '提交中…' : '提交工单' }}</button>
          <button class="btn-ghost" type="button" @click="showNew = false">取消</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ticket {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.title {
  font-size: 16px;
  font-weight: 700;
}

.count {
  font-size: 12.5px;
  font-weight: 400;
  color: var(--text-dim);
  margin-left: 8px;
}

.new-btn {
  font-size: 13.5px;
  padding: 8px 18px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text);
  transition: border-color 0.2s, background 0.2s;
}

.new-btn:hover:not(.disabled) {
  border-color: var(--text-dim);
  background: var(--hover);
}

.new-btn.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.closed-note,
.ok-note {
  font-size: 12.5px;
  color: var(--text-dim);
}

.ok-note {
  opacity: 0.85;
}

.err-note {
  font-size: 12.5px;
  color: var(--danger);
}

.empty.err {
  color: var(--danger);
}

.card-lite {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  overflow: hidden;
}

.empty {
  padding: 40px 20px;
  text-align: center;
  font-size: 13.5px;
  color: var(--text-dim);
}

.item {
  border-bottom: 1px solid var(--line);
}

.item:last-child {
  border-bottom: none;
}

.trow {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 13px 18px;
  cursor: pointer;
  transition: background 0.15s;
}

.trow:hover {
  background: var(--hover);
}

.arrow {
  color: var(--text-dim);
  transition: transform 0.2s;
}

.arrow.open {
  transform: rotate(90deg);
}

.t-no {
  font-size: 12.5px;
  color: var(--text-dim);
  width: 130px;
  flex-shrink: 0;
}

.t-time {
  font-size: 12.5px;
  color: var(--text-dim);
  width: 160px;
  flex-shrink: 0;
}

.type-chip {
  flex-shrink: 0;
  font-size: 11.5px;
  padding: 2px 10px;
  border-radius: 4px;
  border: 1px solid var(--text-dim);
  color: var(--text);
  width: 64px;
  text-align: center;
}

.t-title {
  flex: 1;
  font-size: 13.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.t-status {
  flex-shrink: 0;
  font-size: 11.5px;
  padding: 2px 10px;
  border-radius: 4px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.t-status.answered {
  color: var(--text);
  border-color: var(--text);
}

.detail {
  border-top: 1px dashed var(--line);
  padding: 4px 18px 14px;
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

.d-text {
  white-space: pre-wrap;
  line-height: 1.7;
}

.d-text.dim {
  color: var(--text-dim);
}

.d-meta {
  font-size: 11.5px;
  color: var(--text-dim);
  margin-top: 4px;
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
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
}

button.att-chip:hover {
  border-color: var(--text);
}

.att-x {
  cursor: pointer;
  opacity: 0.6;
}

.att-x:hover {
  opacity: 1;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--text-dim);
}

.p-ctrl {
  display: flex;
  align-items: center;
  gap: 8px;
}

.p-size {
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--card-bg);
  color: var(--text-dim);
}

.pg {
  padding: 5px 12px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.pg:disabled {
  opacity: 0.4;
}

.pg:not(:disabled):hover {
  color: var(--text);
}

.p-num {
  min-width: 26px;
  text-align: center;
  color: var(--text);
  font-weight: 700;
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
  width: min(640px, calc(100vw - 40px));
  max-height: calc(100vh - 80px);
  overflow-y: auto;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  padding: 20px 24px;
  box-shadow: 0 16px 48px var(--shadow);
}

.m-head {
  position: relative;
  margin-bottom: 16px;
}

.m-title {
  font-size: 16px;
  font-weight: 700;
}

.m-sub {
  font-size: 12.5px;
  color: var(--text-dim);
  margin-top: 4px;
}

.m-close {
  position: absolute;
  top: 0;
  right: 0;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: var(--text-dim);
  border: 1px solid var(--line);
}

.m-label {
  font-size: 13px;
  font-weight: 600;
  margin: 14px 0 8px;
}

.m-counter {
  float: right;
  font-size: 11.5px;
  font-weight: 400;
  color: var(--text-dim);
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  font-size: 13px;
  padding: 7px 16px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  transition: color 0.15s, border-color 0.15s, background 0.15s;
}

.chip.active {
  color: var(--text);
  border-color: var(--text);
  background: var(--hover);
  font-weight: 600;
}

.m-input,
.m-textarea {
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13.5px;
}

.m-textarea {
  resize: vertical;
}

.att-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.att-add {
  position: relative;
  font-size: 12.5px;
  padding: 7px 14px;
  border-radius: 8px;
  border: 1px dashed var(--text-dim);
  color: var(--text-dim);
  cursor: pointer;
  overflow: hidden;
}

.att-add:hover:not(.disabled) {
  border-color: var(--text);
  color: var(--text);
}

.att-add.disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.att-input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.m-error {
  font-size: 12.5px;
  color: var(--text);
  opacity: 0.8;
  margin-top: 8px;
}

.m-actions {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.btn-send {
  font-size: 13px;
  font-weight: 600;
  padding: 8px 20px;
  border-radius: 8px;
  background: var(--text);
  color: var(--bg);
}

.btn-ghost {
  font-size: 13px;
  padding: 8px 18px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}
</style>
