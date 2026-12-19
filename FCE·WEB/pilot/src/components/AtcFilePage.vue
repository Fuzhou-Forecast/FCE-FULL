<script setup>
import { computed, onMounted, ref } from 'vue'
import { API_BASE } from '../config'
import { avatarUrl, fetchMe, fetchMyRecords, getToken } from '../api'

const me = ref(null)
const avatarSrc = ref(null)
const avatarFailed = ref(false)
const initial = computed(() => (me.value?.username || '?').charAt(0).toUpperCase())

const RATING_TEXT = { '-1': 'STS', 1: 'OBS', 2: 'S1', 3: 'S2', 4: 'S3', 5: 'C1', 6: 'C2', 7: 'C3', 8: 'I1', 9: 'I2', 10: 'I3', 11: 'SUP', 12: 'ADM' }
const RATING_LONG = { '-1': 'Suspended', 1: 'Observer', 2: 'Ground/Delivery', 3: 'Tower Controller', 4: 'TMA Controller', 5: 'Enroute Controller', 6: 'Controller 2 (not in use)', 7: 'Senior Controller', 8: 'Instructor 1', 9: 'Instructor 2', 10: 'Instructor 3', 11: 'Supervisor', 12: 'Administrator' }
const displayRating = computed(() => RATING_TEXT[me.value?.rating ?? 1] || 'OBS')
const displayRatingFull = computed(() => {
  const id = me.value?.rating ?? 1
  return `${RATING_TEXT[id] || 'OBS'}-${RATING_LONG[id] || 'Observer'}`
})

/* 管制席位范围：按等级点亮 DEL/GND/TWR/APP/CTR/FSS */
const FACILITIES = ['DEL', 'GND', 'TWR', 'APP', 'CTR', 'FSS']
const allowedFacilities = computed(() => {
  const r = me.value?.rating ?? 1
  const allow = { 1: [], 2: ['DEL', 'GND'], 3: ['DEL', 'GND', 'TWR'], 4: ['DEL', 'GND', 'TWR', 'APP'], 5: ['DEL', 'GND', 'TWR', 'APP', 'CTR'], 6: ['DEL', 'GND', 'TWR', 'APP', 'CTR'], 7: ['DEL', 'GND', 'TWR', 'APP', 'CTR', 'FSS'], 8: ['DEL', 'GND', 'TWR', 'APP', 'CTR', 'FSS'], 9: ['DEL', 'GND', 'TWR', 'APP', 'CTR', 'FSS'], 10: ['DEL', 'GND', 'TWR', 'APP', 'CTR', 'FSS'], 11: ['DEL', 'GND', 'TWR', 'APP', 'CTR', 'FSS'], 12: ['DEL', 'GND', 'TWR', 'APP', 'CTR', 'FSS'] }
  return allow[r] || []
})

/* 管制记录（最近 10 次） */
const atcRecords = ref([])

function fmtTime(ms) {
  if (!ms) return '-'
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

const fmtHours = (m) => `${(m / 60).toFixed(2)} h`

/* 履历 */
const records = ref([])
const RECORD_TYPE_TEXT = { 面试: '面试', 模拟机训练: '模拟机训练', 学习: '学习', 模拟机考核: '模拟机考核' }

onMounted(async () => {
  const res = await fetchMe()
  if (res.ok) {
    me.value = res.user
    const url = avatarUrl(me.value)
    avatarSrc.value = url
    if (!url) avatarFailed.value = true
  } else {
    window.location.href = '/login'
    return
  }
  try {
    const r = await fetch(`${API_BASE}/api/users/history`, { headers: { Authorization: `Bearer ${getToken()}` } })
    const body = await r.json()
    if (body?.data) atcRecords.value = body.data.atcRecent || []
  } catch {}
  const rec = await fetchMyRecords()
  if (rec.ok) records.value = rec.list
})

function onAvatarError() {
  avatarFailed.value = true
  avatarSrc.value = null
}
</script>

<template>
  <div class="file">
    <div v-if="!me" class="card"><p class="empty">加载中…</p></div>
    <template v-else>
      <div class="file-grid">
        <!-- 左：个人档案卡 -->
        <div class="card profile-card">
          <div class="p-avatar">
            <img v-if="avatarSrc && !avatarFailed" class="p-img" :src="avatarSrc" alt="头像" @error="onAvatarError" />
            <div v-else class="p-letter">{{ initial }}</div>
          </div>
          <p class="p-name">{{ me.username }}</p>
          <p class="p-cid">CID: {{ me.cid }}</p>
          <div class="p-badges">
            <span class="badge rating">{{ displayRating }}/{{ RATING_LONG[me.rating ?? 1] }}</span>
          </div>
          <div class="fac-row">
            <span v-for="f in FACILITIES" :key="f" class="fac-chip" :class="{ on: allowedFacilities.includes(f) }">{{ f }}</span>
          </div>
        </div>

        <!-- 右：管制记录 + 履历 -->
        <div class="right-col">
          <div class="card">
            <p class="card-title">管制记录（最近 10 次）</p>
            <p v-if="!atcRecords.length" class="empty">暂无管制记录。</p>
            <table v-else class="tbl">
              <thead>
                <tr><th>席位</th><th>上线时间</th><th>下线时间</th><th>在线时长</th></tr>
              </thead>
              <tbody>
                <tr v-for="h in atcRecords" :key="h.logon + h.callsign">
                  <td>{{ h.callsign }}</td>
                  <td>{{ fmtTime(h.logon) }}</td>
                  <td>{{ fmtTime(h.off) }}</td>
                  <td>{{ fmtHours(h.minutes) }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="card">
            <p class="card-title">管制履历</p>
            <p v-if="!records.length" class="empty">暂无履历记录。</p>
            <table v-else class="tbl">
              <thead>
                <tr><th>记录时间</th><th>类型</th><th>记录人</th><th>内容</th></tr>
              </thead>
              <tbody>
                <tr v-for="r in records" :key="r.id">
                  <td>{{ fmtTime(r.time) }}</td>
                  <td><span class="type-chip">{{ RECORD_TYPE_TEXT[r.type] || r.type }}</span></td>
                  <td>{{ r.recorder }}</td>
                  <td class="wrap">{{ r.content }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.file-grid {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  padding: 18px 20px;
}

.right-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* 档案卡 */
.profile-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
}

.p-avatar {
  margin-bottom: 4px;
}

.p-img {
  width: 88px;
  height: 88px;
  border-radius: 50%;
  object-fit: cover;
  border: 1px solid var(--line);
}

.p-letter {
  width: 88px;
  height: 88px;
  border-radius: 50%;
  background: var(--hover);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 36px;
  font-weight: 700;
  border: 1px solid var(--line);
}

.p-name {
  font-size: 17px;
  font-weight: 700;
}

.p-cid {
  font-size: 13px;
  color: var(--text-dim);
}

.p-badges {
  margin: 6px 0 2px;
}

.badge {
  font-size: 11.5px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--text-dim);
  font-weight: 600;
}

.fac-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: center;
  margin-top: 6px;
}

.fac-chip {
  font-size: 10.5px;
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  opacity: 0.55;
}

.fac-chip.on {
  border-color: var(--text);
  color: var(--text);
  opacity: 1;
  font-weight: 700;
}

.card-title {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 12px;
}

.empty {
  font-size: 13px;
  color: var(--text-dim);
  padding: 8px 0;
}

.tbl {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.tbl th {
  text-align: left;
  font-weight: 600;
  color: var(--text-dim);
  font-size: 12px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--line);
}

.tbl td {
  padding: 8px 8px;
  border-bottom: 1px dashed var(--line);
}

.tbl tr:last-child td {
  border-bottom: none;
}

.type-chip {
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid var(--text-dim);
}

.wrap {
  word-break: break-all;
  line-height: 1.6;
}
</style>
