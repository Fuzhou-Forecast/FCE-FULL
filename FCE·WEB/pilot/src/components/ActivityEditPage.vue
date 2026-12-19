<script setup>
import { computed, onMounted, ref } from 'vue'
import SelectMenu from './SelectMenu.vue'
import { adminAddActivity, adminUpdateActivity, getToken } from '../api'
import { API_BASE } from '../config'

const props = defineProps({ seq: { type: [Number, String], default: null } })

const ACT_STATUSES = ['报名中', '活动中', '已结束']
const STATUS_OPTIONS = ACT_STATUSES.map((s) => ({ id: s, label: s }))
const SEAT_MIN_RATINGS = [
  { id: 1, label: 'OBS-Observer' },
  { id: 2, label: 'S1-Ground/Delivery' },
  { id: 3, label: 'S2-Tower Controller' },
  { id: 4, label: 'S3-TMA Controller' },
  { id: 5, label: 'C1-Enroute Controller' },
  { id: 7, label: 'C3-Senior Controller' },
]

const form = ref({
  title: '', date: '', time: '', dep: '', arr: '', route: '', distance: '', notams: '',
  status: '报名中', seats: [], poster: '',
})
const posterData = ref('')
const posterPreview = ref('')
const loading = ref(true)
const saving = ref(false)
const msg = ref('')
const okFlag = ref(false)
const original = ref(null)

const isEdit = computed(() => !!props.seq)
const pageTitle = computed(() => (isEdit.value ? '编辑活动' : '创建活动'))

function assetUrl(p) {
  if (!p) return ''
  if (/^(https?:|data:|blob:)/.test(p)) return p
  return API_BASE + p
}

function onPosterPick(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { msg.value = '封面仅支持 PNG/JPG/WEBP'; return }
  if (file.size > 5 * 1024 * 1024) { msg.value = '封面不能超过 5MB'; return }
  const reader = new FileReader()
  reader.onload = () => {
    posterData.value = reader.result
    posterPreview.value = reader.result
    msg.value = ''
  }
  reader.readAsDataURL(file)
}

function clearPoster() {
  posterData.value = ''
  posterPreview.value = ''
  form.value.poster = ''
}

function addSeat() {
  form.value.seats.push({ callsign: '', freq: '', minRating: 2, programTower: false })
}

function removeSeat(i) {
  form.value.seats.splice(i, 1)
}

function resetForm() {
  if (original.value) {
    form.value = JSON.parse(JSON.stringify(original.value))
    posterPreview.value = original.value.poster || ''
  } else {
    form.value = { title: '', date: '', time: '', dep: '', arr: '', route: '', distance: '', notams: '', status: '报名中', seats: [], poster: '' }
    posterPreview.value = ''
  }
  posterData.value = ''
  msg.value = ''
  okFlag.value = false
}

function buildPayload() {
  const f = form.value
  return {
    date: f.date, time: f.time.trim(), title: f.title.trim(),
    dep: f.dep.trim(), arr: f.arr.trim(), route: f.route.trim(),
    distance: f.distance.trim(), notams: f.notams.trim(), status: f.status,
    posterData: posterData.value || undefined,
    // 没有新封面时也要带上 poster（可能是空串）：否则"移除封面"保存后旧封面仍然保留
    poster: posterData.value ? undefined : String(f.poster || '').trim(),
    seats: f.seats.filter((x) => x.callsign.trim()).map((x) => ({
      callsign: x.callsign.trim(), freq: x.freq.trim(),
      minRating: Number(x.minRating) || 1, programTower: !!x.programTower,
    })),
  }
}

async function save() {
  msg.value = ''
  okFlag.value = false
  const f = form.value
  if (isEdit.value && !original.value) {
    msg.value = '活动不存在，无法保存'
    return
  }
  if (!f.title.trim() || !f.date || !f.time.trim()) {
    msg.value = '活动名称、日期、时间不能为空'
    return
  }
  // 活动时间用于倒计时计算，必须是 HH:MM（全角冒号、缺位等写法会导致倒计时失效）
  const tm = f.time.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!tm || Number(tm[1]) > 23 || Number(tm[2]) > 59) {
    msg.value = '活动时间请按 24 小时制 HH:MM 填写，例如 19:00'
    return
  }
  // 席位行：填了一半的行不能悄悄丢掉；呼号不能重复
  const half = f.seats.filter((x) => !x.callsign.trim() && String(x.freq || '').trim())
  if (half.length) {
    msg.value = `有 ${half.length} 个席位只填了频率、没填呼号，请补全或删除该行`
    return
  }
  const names = f.seats.filter((x) => x.callsign.trim()).map((x) => x.callsign.trim().toUpperCase())
  const dup = names.find((n, i) => names.indexOf(n) !== i)
  if (dup) {
    msg.value = `席位呼号重复：${dup}`
    return
  }
  if (saving.value) return
  saving.value = true
  try {
    const payload = buildPayload()
    const res = isEdit.value
      ? await adminUpdateActivity(original.value.id, payload)
      : await adminAddActivity(payload)
    if (!res.ok) {
      msg.value = res.message
      return
    }
  } finally {
    saving.value = false
  }
  window.location.hash = '#/activity'
}

function cancel() {
  window.location.hash = '#/activity'
}

/* 草稿：存本地，不进服务器 */
function saveDraft() {
  try {
    localStorage.setItem('flycleard_activity_draft', JSON.stringify(form.value))
    msg.value = '草稿已保存到本机浏览器'
    okFlag.value = true
  } catch {
    msg.value = '草稿保存失败'
  }
}

onMounted(async () => {
  if (isEdit.value) {
    try {
      const r = await fetch(`${API_BASE}/api/activities`)
      const b = await r.json()
      const hit = (b?.data || []).find((a) => String(a.seq) === String(props.seq))
      if (hit) {
        original.value = {
          id: hit.id, title: hit.title || '', date: hit.date || '', time: hit.time || '',
          dep: hit.dep || '', arr: hit.arr || '', route: hit.route || '', distance: hit.distance || '',
          notams: hit.notams || '', status: hit.status || '报名中', poster: hit.poster || '',
          seats: (hit.seats || []).map((s) => ({ ...s })),
        }
        form.value = JSON.parse(JSON.stringify(original.value))
        posterPreview.value = hit.poster || ''
      } else {
        msg.value = '活动不存在'
      }
    } catch {
      msg.value = '活动加载失败'
    }
  } else {
    // 新建：若有草稿则提示恢复
    try {
      const raw = localStorage.getItem('flycleard_activity_draft')
      if (raw) {
        const d = JSON.parse(raw)
        if (d && d.title) {
          form.value = { ...form.value, ...d }
        }
      }
    } catch {}
  }
  loading.value = false
})
</script>

<template>
  <div class="act-edit">
    <header class="ae-head">
      <button class="ae-back" type="button" @click="cancel">‹ 返回活动列表</button>
      <h1 class="ae-title">{{ pageTitle }}</h1>
    </header>

    <p v-if="loading" class="ae-loading">加载中…</p>

    <!-- 编辑时活动不存在（编号不对 / 已被删除）：不能还显示一张空表单 -->
    <p v-else-if="isEdit && !original" class="ae-loading">{{ msg || '活动不存在' }}</p>

    <template v-else>
      <div class="card">
        <p class="sec-title">基本信息</p>

        <label class="ae-field">
          <span><i>*</i> 活动名称</span>
          <input v-model="form.title" class="ae-input" type="text" maxlength="80" />
        </label>

        <div class="ae-row3">
          <label class="ae-field">
            <span><i>*</i> 活动日期</span>
            <input v-model="form.date" class="ae-input" type="date" />
          </label>
          <label class="ae-field">
            <span><i>*</i> 活动时间</span>
            <input v-model="form.time" class="ae-input" type="text" placeholder="19:00" />
          </label>
          <div class="ae-field">
            <span>活动状态</span>
            <SelectMenu v-model="form.status" :options="STATUS_OPTIONS" />
          </div>
        </div>

        <div class="ae-field">
          <span>活动封面</span>
          <div class="cover-up">
            <label class="cover-box">
              <img v-if="posterPreview" :src="assetUrl(posterPreview)" alt="封面预览" />
              <span v-else class="cover-plus">+</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" class="cover-input" @change="onPosterPick" />
            </label>
            <div class="cover-side">
              <span v-if="posterPreview" class="cover-clear" @click="clearPoster">移除封面</span>
              <span class="ae-hint">点击方框选择本地图片（PNG/JPG/WEBP，≤5MB）</span>
            </div>
          </div>
        </div>

        <div class="ae-row2">
          <label class="ae-field">
            <span><i>*</i> 出发机场</span>
            <input v-model="form.dep" class="ae-input" type="text" placeholder="ZSHC" />
          </label>
          <label class="ae-field">
            <span><i>*</i> 到达机场</span>
            <input v-model="form.arr" class="ae-input" type="text" placeholder="ZLIC" />
          </label>
        </div>

        <div class="ae-row2">
          <label class="ae-field">
            <span><i>*</i> 航路</span>
            <input v-model="form.route" class="ae-input" type="text" placeholder="A593" />
          </label>
          <label class="ae-field">
            <span><i>*</i> 航路距离</span>
            <input v-model="form.distance" class="ae-input" type="text" placeholder="1860" />
          </label>
        </div>

        <label class="ae-field">
          <span>NOTAMS</span>
          <textarea v-model="form.notams" class="ae-input" rows="3" />
        </label>
      </div>

      <div class="card">
        <p class="sec-title">席位信息</p>
        <div v-for="(seat, i) in form.seats" :key="i" class="seat-row">
          <input v-model="seat.callsign" class="ae-input" type="text" placeholder="* 呼号（如 ZSHC_TWR）" />
          <input v-model="seat.freq" class="ae-input" type="text" placeholder="* 频率（如 118.500）" />
          <SelectMenu :model-value="seat.minRating" :options="SEAT_MIN_RATINGS" @update:model-value="v => (seat.minRating = v)" />
          <label class="prog"><span>程序塔</span><label class="switch sm"><input v-model="seat.programTower" type="checkbox" /><span class="slider" /></label></label>
          <button class="seat-del" type="button" @click="removeSeat(i)">✕</button>
        </div>
        <button class="add-seat" type="button" @click="addSeat">+</button>
        <p class="ae-hint">「最小权限」是报名该席位所需的飞控权限（与平台管理权限无关）。</p>
      </div>

      <p v-if="msg" class="ae-msg" :class="{ ok: okFlag }">{{ msg }}</p>

      <div class="ae-actions">
        <button class="btn-save" type="button" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
        <button class="btn-draft" type="button" @click="saveDraft">保存草稿</button>
        <button class="btn-reset" type="button" @click="resetForm">重置</button>
        <button class="btn-cancel" type="button" @click="cancel">取消</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.act-edit {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 1180px;
}

.ae-head {
  display: flex;
  align-items: center;
  gap: 14px;
}

.ae-back {
  font-size: 12.5px;
  padding: 5px 12px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.ae-back:hover { color: var(--text); border-color: var(--text-dim); }

.ae-title { font-size: 18px; font-weight: 700; }

.ae-loading { font-size: 13px; color: var(--text-dim); }

.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 18px 22px;
}

.sec-title {
  font-size: 14px;
  font-weight: 700;
  padding-bottom: 10px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--line);
}

.ae-field { display: block; margin-bottom: 12px; }

.ae-field > span {
  display: block;
  font-size: 12px;
  color: var(--text-dim);
  margin-bottom: 5px;
}

.ae-field i { color: var(--text); font-style: normal; margin-right: 2px; }

.ae-input {
  width: 100%;
  padding: 9px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13.5px;
  resize: vertical;
  outline: none;
}

.ae-input:focus { border-color: var(--text-dim); }

.ae-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.ae-row3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; }

/* 封面上传 */
.cover-up { display: flex; gap: 14px; align-items: flex-start; }

.cover-box {
  position: relative;
  width: 120px;
  height: 120px;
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

.cover-box:hover { border-color: var(--text); color: var(--text); }
.cover-box img { width: 100%; height: 100%; object-fit: contain; background: #0d0d0d; }
.cover-plus { font-size: 30px; line-height: 1; }
.cover-input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.cover-side { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }

.cover-clear {
  font-size: 12px;
  color: var(--text);
  opacity: 0.75;
  cursor: pointer;
}

.cover-clear:hover { text-decoration: underline; opacity: 1; }

/* 席位 */
.seat-row {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1.3fr auto auto;
  gap: 10px;
  align-items: center;
  margin-bottom: 10px;
}

.prog { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-dim); white-space: nowrap; }

.switch { position: relative; width: 44px; height: 26px; flex-shrink: 0; }
.switch.sm { width: 36px; height: 20px; }
.switch input { opacity: 0; width: 0; height: 0; }

.slider {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: var(--line);
  transition: background 0.25s;
  cursor: pointer;
}

.slider::before {
  content: '';
  position: absolute;
  left: 3px;
  top: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
  transition: transform 0.25s;
}

.switch.sm .slider::before { width: 14px; height: 14px; }
.switch input:checked + .slider { background: var(--text); }
.switch input:checked + .slider::before { transform: translateX(18px); }
.switch.sm input:checked + .slider::before { transform: translateX(16px); }

.seat-del {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
}

.seat-del:hover { color: var(--text); }

.add-seat {
  width: 100%;
  height: 38px;
  border: 1px dashed var(--line);
  border-radius: 8px;
  color: var(--text-dim);
  font-size: 16px;
  margin-top: 4px;
}

.add-seat:hover { border-color: var(--text-dim); color: var(--text); }

.ae-hint { font-size: 11.5px; color: var(--text-dim); margin-top: 8px; }

.ae-msg { font-size: 12.5px; color: var(--text); opacity: 0.85; }
.ae-msg.ok { opacity: 0.7; }

.ae-actions { display: flex; justify-content: flex-end; gap: 10px; padding-bottom: 8px; }

.ae-actions button {
  font-size: 13px;
  font-weight: 600;
  padding: 9px 24px;
  border-radius: 8px;
}

.btn-save { background: var(--text); color: var(--bg); }
.btn-save:hover { filter: brightness(1.15); }
.btn-draft { border: 1px solid var(--text-dim); color: var(--text); }
.btn-reset { border: 1px solid var(--line); color: var(--text-dim); }
.btn-cancel { border: 1px solid #b83030; color: #b83030; }
.btn-cancel:hover { background: rgba(184, 48, 48, 0.12); }
</style>
