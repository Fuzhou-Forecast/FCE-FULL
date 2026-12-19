// METAR/TAF 解析与格式化（配合 aviationweather.gov 的 JSON 数据）
// 数据本身带 wdir/wspd/visib(英里)/wxString/clouds/temp 等解析字段，
// 这里负责中文表述、单位换算与 rawOb/rawTAF 里附加信息的提取。

const DIR_16 = ['北', '北北东', '东北', '东东北', '东', '东东南', '东南', '南东南', '南', '南南西', '西南', '西西南', '西', '西西北', '西北', '北西北']

export function dirCn(deg) {
  if (deg === null || deg === undefined || Number.isNaN(Number(deg))) return ''
  const d = ((Number(deg) % 360) + 360) % 360
  return DIR_16[Math.round(d / 22.5) % 16]
}

export function ktToMs(kt) {
  return Math.round(Number(kt) * 0.514 * 10) / 10
}

export function smToKm(sm) {
  return Math.round(Number(sm) * 1.60934 * 10) / 10
}

/* 平台规则：所有时间一律显示北京时间（航空报文原文里的 UTC 时间码保持原样）。
   上游的时间字段有多种写法，统一先转成 Date：
   - 秒级时间戳（obsTime / validTimeFrom / fcst.timeFrom …）
   - 带 Z 的 ISO 字符串（issueTime / reportTime）
   - 不带时区的 "YYYY-MM-DD HH:MM:SS"（上游一律是 UTC，直接 new Date 会被当成浏览器本地时间） */
function toDate(v) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return new Date(v * 1000)
  const s = String(v).trim()
  if (/^\d+$/.test(s)) return new Date(Number(s) * 1000)
  const iso = s.includes('T') ? s : s.replace(' ', 'T')
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

function bjParts(d, withYear) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', hour12: false,
    ...(withYear ? { year: 'numeric' } : {}),
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d)
  const g = (t) => p.find((x) => x.type === t)?.value || '00'
  return { y: g('year'), mo: g('month'), d: g('day'), h: String(Number(g('hour')) % 24).padStart(2, '0'), mi: g('minute') }
}

/* "12 月 13 日 02:05"（北京时间） */
export function fmtBj(v) {
  const d = toDate(v)
  if (!d) return ''
  const x = bjParts(d, false)
  return `${Number(x.mo)} 月 ${Number(x.d)} 日 ${x.h}:${x.mi}`
}

/* "2026-12-13 02:05"（北京时间） */
export function fmtBjFull(v) {
  const d = toDate(v)
  if (!d) return ''
  const x = bjParts(d, true)
  return `${x.y}-${x.mo}-${x.d} ${x.h}:${x.mi}`
}

/* 天气现象代码 → 中文 */
const WX_MAP = {
  TS: '雷暴', SH: '阵', DZ: '毛毛雨', RA: '雨', SN: '雪', SG: '米雪',
  IC: '冰晶', PL: '冰粒', GR: '冰雹', GS: '霰', UP: '未知降水',
  BR: '轻雾', FG: '雾', FU: '烟', DU: '浮尘', SA: '沙', HZ: '霾',
  PO: '尘卷风', SS: '沙暴', DS: '尘暴', PY: '飞沫', SQ: '飑', FC: '漏斗云',
  DR: '吹', BL: '吹', FZ: '冻', VC: '附近',
}
function wxCnToken(tok) {
  // 形如 -RA / +TSRA / VCSH / BR
  let s = tok
  let out = ''
  if (s.startsWith('-')) { out += '小'; s = s.slice(1) }
  else if (s.startsWith('+')) { out += '大'; s = s.slice(1) }
  if (s.startsWith('VC')) { out += '附近：'; s = s.slice(2) }
  // 组合前缀（SH 是"阵"：SHRA=阵雨、SHSN=阵雪；单独出现的 VCSH 表示附近有阵雨）
  for (const pre of ['FZ', 'BL', 'DR', 'SH']) {
    if (s.startsWith(pre)) {
      out += WX_MAP[pre] || pre
      s = s.slice(pre.length)
      if (!s && pre === 'SH') out += '雨'
      break
    }
  }
  if (s.startsWith('TS')) { out += '雷暴'; s = s.slice(2) }
  while (s.length >= 2) {
    const t = s.slice(0, 2)
    out += WX_MAP[t] || t
    s = s.slice(2)
  }
  return out || tok
}

export function wxCn(wxString) {
  if (!wxString) return ''
  return wxString.split(/\s+/).map(wxCnToken).join('、')
}

/* 云况 → 中文（rawOb/rawTAF 中的云组或 clouds 数组） */
const COVER_MAP = { SKC: '天空无云', NCD: '无重要云', NSC: '无重要云', FEW: '少量云', SCT: '疏云', BKN: '多云', OVC: '阴天', VV: '不明云层' }

export function cloudsCnFromRaw(raw) {
  if (!raw) return ''
  if (/(^|\s)(CAVOK)(\s|$)/.test(raw)) return 'CAVOK（晴空且能见度良好）'
  const ns = raw.match(/(^|\s)(NSC|NCD|SKC)(\s|$)/)
  if (ns) return COVER_MAP[ns[2]]
  const groups = raw.match(/\b(FEW|SCT|BKN|OVC|VV)\d{2,3}(CB|TCU)?\b/g)
  if (!groups) return ''
  return groups.map((g) => {
    const m = g.match(/(FEW|SCT|BKN|OVC|VV)(\d{2,3})(CB|TCU)?/)
    const cover = COVER_MAP[m[1]] || m[1]
    const ft = Number(m[2]) * 100
    const m2 = Math.round((ft * 0.3048) / 10) * 10
    const type = m[3] === 'CB' ? '积雨云' : m[3] === 'TCU' ? '浓积云' : ''
    return `${cover} ${ft} 英尺（约 ${m2} 米）${type ? ' · ' + type : ''}`
  }).join('；') || '天空无云'
}

/* 风：wdir/wspd（kt）+ rawOb/rawTAF 中的风向摆动与阵风 */
export function windCn(wdir, wspdKt, raw) {
  if (wdir === null || wdir === undefined || wspdKt === null || wspdKt === undefined) return ''
  const dir = Number(wdir) === 0 ? '静风' : `${wdir}° ${dirCn(Number(wdir))}`
  const unit = ` ${ktToMs(wspdKt)} m/s`
  let out = wdir === 0 ? dir : `${dir}${unit}`
  if (raw) {
    const g = raw.match(/\b(\d{3}|VRB)(\d{2,3})G(\d{2,3})(KT|MPS)\b/)
    // 报文以 m/s 为单位时，阵风数值本身就是 m/s，不能再按节换算
    if (g) out += `，阵风 ${g[4] === 'MPS' ? Number(g[3]) : ktToMs(Number(g[3]))} m/s`
    const v = raw.match(/\b(\d{3})V(\d{3})\b/)
    if (v) out += `，风向在 ${v[1]}°~${v[2]}° 之间摆动`
    if (/VRB/.test(raw)) out = `风向不定${unit}`
  }
  return out
}

/* 能见度：visib 为英里（statute miles） */
export function visCnKm(visib) {
  if (visib === null || visib === undefined) return ''
  if (Number(visib) >= 10) return '10 公里或以上'
  return `${smToKm(visib)} 公里`
}

export function visCnMi(visib) {
  if (visib === null || visib === undefined) return ''
  if (Number(visib) >= 10) return '10 英里或以上'
  return `${visib} 英里（约 ${smToKm(visib)} 公里）`
}

/* METAR 趋势（rawOb 末尾的 NOSIG / TEMPO / BECMG 组） */
export function trendCn(rawOb) {
  if (!rawOb) return ''
  if (/\bNOSIG\b/.test(rawOb)) return '无显著变化'
  const tempo = rawOb.match(/\b(TEMPO|BECMG)\b\s*(.*)$/)
  if (tempo) return `${tempo[1] === 'TEMPO' ? '暂时' : '逐渐'}：${tempo[2]}`
  return ''
}

/* TAF 最高/最低温（TX15/1406Z TN02/1506Z） */
export function tafTemps(rawTAF) {
  const out = { max: null, min: null }
  const tx = rawTAF?.match(/\bTX(\d{2})\/(\d{2})(\d{2})Z\b/)
  const tn = rawTAF?.match(/\bTN(M?\d{2})\/(\d{2})(\d{2})Z\b/)
  if (tx) out.max = { temp: Number(tx[1]), at: fmtBjStr(tx[2], tx[3]) }
  if (tn) out.min = { temp: tn[1].startsWith('M') ? -Number(tn[1].slice(1)) : Number(tn[1]), at: fmtBjStr(tn[2], tn[3]) }
  return out
}

function fmtBjStr(dd, hhmi) {
  const now = new Date()
  const hh = Number(hhmi.slice(0, 2))
  const mi = Number(hhmi.slice(2, 4))
  // 以当月日期近似展示（TAF 有效期跨度短）
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Number(dd), hh, mi))
  return fmtBj(Math.floor(d.getTime() / 1000))
}

/* TAF 温度字段（upstream 已解析 temp 数组时优先） */
export function tafTempsFromFcsts(fcsts) {
  if (!fcsts) return { max: null, min: null }
  let max = null
  let min = null
  for (const f of fcsts) {
    for (const t of f.temp || []) {
      const item = { temp: t.surfaceTemp, at: fmtBj(t.validTime) }
      if (t.maxOrMin === 'MAX' && !max) max = item
      if (t.maxOrMin === 'MIN' && !min) min = item
    }
  }
  return { max, min }
}

export function fcstLabel(f) {
  if (!f.fcstChange || f.fcstChange === 'BASE') return '初始预报'
  // 概率组有 PROB30 / PROB40 等写法
  const key = /^PROB/.test(f.fcstChange) ? 'PROB' : f.fcstChange
  const map = { TEMPO: '暂时', BECMG: '逐渐转变', FM: '自', PROB: '概率' }
  const base = map[key] || f.fcstChange
  const tf = f.timeBec ? fmtBj(f.timeBec) : ''
  return tf ? `${base}（${tf} 起）` : base
}

export function fcstValid(f) {
  return `${fmtBj(f.timeFrom)} — ${fmtBj(f.timeTo)}`
}
