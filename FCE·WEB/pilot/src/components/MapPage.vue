<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Map as MaplibreMap } from 'maplibre-gl'
import SelectMenu from './SelectMenu.vue'
import aircraftIcon from '../assets/img/aircraft.png'
import 'maplibre-gl/dist/maplibre-gl.css'
import { API_BASE } from '../config'
import { getToken } from '../api'

/* 地图源：全部是无需 API Key 的公开栅格瓦片（OpenStreetMap / CARTO / Esri）。
   不再使用 Mapbox 的样式、Token 与地形 DEM。 */
import prevSatellite from '../assets/map-previews/preview-satellite.png'
import prevDark from '../assets/map-previews/preview-dark.png'
import prevStreets from '../assets/map-previews/OSM.png'

const OSM_ATTRIB = '© OpenStreetMap contributors'
const MAP_SOURCES = [
  { key: 'streets', label: 'OpenStreetMap 街道图', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], preview: prevStreets, maxzoom: 19, attribution: OSM_ATTRIB },
  { key: 'dark', label: 'CARTO 深色图', tiles: ['https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'], preview: prevDark, maxzoom: 19, attribution: `${OSM_ATTRIB} © CARTO` },
  { key: 'satellite', label: 'Esri 卫星影像', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], preview: prevSatellite, maxzoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' },
]
const currentSource = ref('streets')

/* MapLibre 官方演示字体（公开、无需 Key）：仅用于给机组图标渲染呼号标签 */
const MAP_GLYPHS = 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf'

/* 由栅格瓦片源构造一个最小 MapLibre 样式 */
function baseStyle(src) {
  return {
    version: 8,
    glyphs: MAP_GLYPHS,
    sources: {
      'base-raster': {
        type: 'raster',
        tiles: src.tiles,
        tileSize: 256,
        maxzoom: src.maxzoom || 19,
        attribution: src.attribution || '',
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#0b1220' } },
      { id: 'base-raster', type: 'raster', source: 'base-raster' },
    ],
  }
}

/* 地形高程：AWS Open Data 上的 Mapzen Terrarium 瓦片（公开、无需 Key） */
const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png']

const mapContainer = ref(null)
let map = null

/* 右上角 ⋯ 菜单 → 抽屉（在线机组 / 在线管制 / 地图设置） */
const menuOpen = ref(false)
const drawerMode = ref(null) // null | 'crew' | 'atc' | 'settings'
const settingsTab = ref('source') // source | custom

/* 在线数据（5 秒轮询） */
const onlineList = ref({ pilots: [], atc: [], updatedAt: '' })
const REGIONS_SRC = 'regions-src'
const TRACON_SRC = 'tracon-src'
const TWR_SRC = 'twr-src'
const PILOTS_SRC = 'pilots-src'
const ATC_SRC = 'atc-geo-src'
const TRAIL_SRC = 'trail-src'
const popup = ref(null)
let pollTimer = null
let sizeObserver = null // 容器尺寸变化时同步地图画布

/* 管制席位 → 显示规则
   TWR 及以下（DEL/GND/TWR）：机场 5km 橙色圆
   APP / DEP：TRACON 区域（粉色）
   CTR / FSS：管制区域（蓝色） */
function facilityOf(callsign) {
  const m = String(callsign || '').toUpperCase().match(/^([A-Z]{4})_([A-Z]+)/)
  if (!m) return null
  return { icao: m[1], pos: m[2] }
}

const CTR_POS = ['CTR', 'FSS']
const APP_POS = ['APP', 'DEP']
const TWR_POS = ['TWR', 'GND', 'DEL']

/* 航迹配色：按高度连续渐变（黄 → 绿 → 蓝 → 紫 → 粉），不是分段突变
   锚点：0ft 黄 / 10000ft 绿 / 20000ft 蓝 / 38000ft 紫 / 50000ft+ 粉 */
const TRACK_ANCHORS = [
  { alt: 0, rgb: [255, 210, 63] },     // 黄
  { alt: 10000, rgb: [63, 160, 90] },  // 绿
  { alt: 20000, rgb: [47, 127, 214] }, // 蓝
  { alt: 38000, rgb: [155, 89, 255] }, // 紫
  { alt: 50000, rgb: [255, 105, 180] },// 粉
]

function altColor(alt) {
  const a = Number(alt) || 0
  if (a <= TRACK_ANCHORS[0].alt) {
    const c = TRACK_ANCHORS[0].rgb
    return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'
  }
  const last = TRACK_ANCHORS[TRACK_ANCHORS.length - 1]
  if (a >= last.alt) {
    return 'rgb(' + last.rgb[0] + ',' + last.rgb[1] + ',' + last.rgb[2] + ')'
  }
  for (let i = 1; i < TRACK_ANCHORS.length; i++) {
    const lo = TRACK_ANCHORS[i - 1]
    const hi = TRACK_ANCHORS[i]
    if (a <= hi.alt) {
      const t = (a - lo.alt) / (hi.alt - lo.alt)
      const r = Math.round(lo.rgb[0] + (hi.rgb[0] - lo.rgb[0]) * t)
      const g = Math.round(lo.rgb[1] + (hi.rgb[1] - lo.rgb[1]) * t)
      const b = Math.round(lo.rgb[2] + (hi.rgb[2] - lo.rgb[2]) * t)
      return 'rgb(' + r + ',' + g + ',' + b + ')'
    }
  }
  return 'rgb(255,105,180)'
}

/* 飞行高度层：FL + 三位数（不足 10000 英尺也是 FL0XX） */
function flightLevel(alt) {
  const n = Math.max(0, Math.round((Number(alt) || 0) / 100))
  return 'FL' + String(n).padStart(3, '0')
}

/* 由采样点生成航迹分段（每段一个颜色，形成渐变） */
function buildTrailFeatures(pilots) {
  const feats = []
  const only = selectedPilot.value
  if (!only) return feats
  for (const p of pilots || []) {
    if (p.callsign !== only) continue
    const list = p.samples || []
    if (list.length < 2) continue
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1]
      const b = list[i]
      const lat1 = Number(a.lat)
      const lon1 = Number(a.lon)
      const lat2 = Number(b.lat)
      const lon2 = Number(b.lon)
      if (!Number.isFinite(lat1) || !Number.isFinite(lat2)) continue
      if (lat1 === 0 && lon1 === 0) continue
      if (lat2 === 0 && lon2 === 0) continue
      const midAlt = ((Number(a.alt) || 0) + (Number(b.alt) || 0)) / 2
      feats.push({
        type: 'Feature',
        properties: { color: altColor(midAlt), callsign: p.callsign },
        geometry: { type: 'LineString', coordinates: [[lon1, lat1], [lon2, lat2]] },
      })
    }
  }
  return feats
}

/* 席位颜色：DEL/TWR 橙 / GND 绿 / APP·DEP 粉 / CTR 蓝 / FSS 紫 */
const FAC_COLOR = {
  DEL: '#ff8c00',
  TWR: '#ff8c00',
  GND: '#2fa35a',
  APP: '#ff69b4',
  DEP: '#ff69b4',
  CTR: '#1e90ff',
  FSS: '#9b59ff',
}

/* 中国九个飞行情报区（FSS 上线时整体点亮） */
const CN_FIRS = ['ZBPE', 'ZSHA', 'ZGZU', 'ZLHW', 'ZPKM', 'ZWUQ', 'ZYSH', 'ZUGY', 'ZHCC']

let traconData = null

/* 依据在线管制席位生成区域/圆形要素，颜色写在属性里供数据驱动着色 */
function buildAtcFeatures(online) {
  const feats = []
  for (const a of online.atc || []) {
    const fac = facilityOf(a.callsign)
    if (!fac) continue
    const color = FAC_COLOR[fac.pos]
    if (!color) continue

    // TWR 及以下：机场中心 5km 圆形
    if (['DEL', 'GND', 'TWR'].includes(fac.pos)) {
      let coords = null
      if (map.getSource('apt-src')) {
        const apt = (map.getSource('apt-src')._data?.features || []).find((f) => f.properties.icao === fac.icao)
        coords = apt && apt.geometry ? apt.geometry.coordinates : null
      }
      if (coords) {
        const c = circleFeature(coords, 5, {})
        c.properties = { color: color, callsign: a.callsign, kind: fac.pos }
        feats.push(c)
      }
      continue
    }

    // APP / DEP：TRACON 区域
    if (['APP', 'DEP'].includes(fac.pos) && traconData) {
      for (const f of traconData.features || []) {
        const prefixes = (f.properties && f.properties.prefix) || []
        if (prefixes.some((p) => String(p).toUpperCase().startsWith(fac.icao))) {
          feats.push({ type: 'Feature', properties: { color: color, callsign: a.callsign, kind: fac.pos }, geometry: f.geometry })
        }
      }
      continue
    }

    // CTR：对应区域边界
    if (fac.pos === 'CTR' && regionData) {
      for (const f of regionData.features || []) {
        if (f.properties && f.properties.id === fac.icao) {
          feats.push({ type: 'Feature', properties: { color: color, callsign: a.callsign, kind: 'CTR' }, geometry: f.geometry })
        }
      }
      continue
    }

    // FSS：中国九大情报区合并（仅限中国境内的飞服席位，境外的 *_FSS 不该点亮中国情报区）
    if (fac.pos === 'FSS' && regionData && /^Z/.test(String(fac.icao || ''))) {
      for (const f of regionData.features || []) {
        if (f.properties && CN_FIRS.includes(f.properties.id)) {
          feats.push({ type: 'Feature', properties: { color: color, callsign: a.callsign, kind: 'FSS' }, geometry: f.geometry })
        }
      }
    }
  }
  return feats
}

function updateOnlineLayers(online) {
  if (!map) return
  const src = map.getSource(ATC_SRC)
  if (src) src.setData({ type: 'FeatureCollection', features: buildAtcFeatures(online) })
}

function circleFeature([lon, lat], km, props) {
  const points = 64
  const coords = []
  const dLat = km / 111.32
  const dLon = km / (111.32 * Math.cos((lat * Math.PI) / 180) || 1)
  for (let i = 0; i <= points; i++) {
    const th = (i / points) * 2 * Math.PI
    coords.push([lon + dLon * Math.cos(th), lat + dLat * Math.sin(th)])
  }
  return { type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [coords] } }
}

/* 加载飞机图标；就绪后把圆点层替换成图标层 */
function ensureAircraftIcon() {
  if (!map || map.hasImage('aircraft-icon')) return
  map.loadImage(aircraftIcon, (err, img) => {
    if (err || !img || !map) return
    if (!map.hasImage('aircraft-icon')) map.addImage('aircraft-icon', img)
    if (map.getLayer('pilots')) map.removeLayer('pilots')
    if (!map.getLayer('pilots-icon')) {
      map.addLayer({
        id: 'pilots-icon', type: 'symbol', source: PILOTS_SRC,
        layout: {
          'icon-image': 'aircraft-icon', 'icon-size': 0.42,
          'icon-rotate': ['get', 'heading'], 'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true, 'icon-ignore-placement': true,
          'text-field': ['get', 'tag'],
          'text-font': ['Open Sans Regular'],
          'text-size': 11,
          'text-offset': [1.3, 0],
          'text-anchor': 'left',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.4 },
      })
    }
  })
}

/* 基础图层（区域 / 机场 / 飞行员），样式切换后重建 */
let regionData = null

function addLayers() {
  if (!map) return
  if (!map.getSource(ATC_SRC)) map.addSource(ATC_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  if (!map.getSource(TRACON_SRC)) map.addSource(TRACON_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  if (!map.getSource(TWR_SRC)) map.addSource(TWR_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  if (!map.getSource(PILOTS_SRC)) map.addSource(PILOTS_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })

  if (!map.getSource(TRAIL_SRC)) map.addSource(TRAIL_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  if (!map.getLayer('trail-line')) {
    map.addLayer({
      id: 'trail-line', type: 'line', source: TRAIL_SRC,
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 2.5,
        'line-opacity': 0.9,
      },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    })
  }

  if (!map.getLayer('atc-fill')) {
    map.addLayer({
      id: 'atc-fill', type: 'fill', source: ATC_SRC,
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.25 },
    })
    map.addLayer({
      id: 'atc-line', type: 'line', source: ATC_SRC,
      paint: { 'line-color': ['get', 'color'], 'line-width': 1.5 },
    })
  }
  // 飞行员：飞机图标（图标未就绪时先用圆点）
  ensureAircraftIcon()
  if (map.hasImage('aircraft-icon')) {
    if (!map.getLayer('pilots-icon')) {
      map.addLayer({
        id: 'pilots-icon', type: 'symbol', source: PILOTS_SRC,
        layout: {
          'icon-image': 'aircraft-icon',
          'icon-size': 0.42,
          'icon-rotate': ['get', 'heading'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'text-field': ['get', 'tag'],
          'text-font': ['Open Sans Regular'],
          'text-size': 11,
          'text-offset': [1.3, 0],
          'text-anchor': 'left',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.4 },
      })
    }
  } else if (!map.getLayer('pilots')) {
    map.addLayer({
      id: 'pilots', type: 'circle', source: PILOTS_SRC,
      paint: { 'circle-radius': 5, 'circle-color': '#4a90e2', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1 },
    })
  }

  // 机场坐标（供塔台/地面/放行绘制 5km 圆形；不再显示机场点）
  if (!map.getSource('apt-src')) {
    map.addSource('apt-src', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
    fetch(`${API_BASE}/api/map/airports`)
      .then((r) => r.json())
      .then((b) => {
        if (!b?.data || !map) return // 离开页面后 map 已销毁
        const fc = { type: 'FeatureCollection', features: b.data.map((a) => ({ type: 'Feature', properties: { icao: a.icao, name: a.name }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } })) }
        const src = map.getSource('apt-src')
        if (src) src.setData(fc)
        refreshOnline() // 机场坐标就绪后立即重算席位圆形
      })
  }
  if (regionData && traconData) {
    refreshOnline()
  } else {
    fetch(`${API_BASE}/api/map/boundaries`)
      .then((r) => r.json())
      .then((b) => {
        if (b?.data) {
          regionData = b.data
          refreshOnline()
        }
      })
    fetch(`${API_BASE}/api/map/tracon`)
      .then((r) => r.json())
      .then((b) => {
        if (b?.data) {
          traconData = b.data // 供 APP/DEP 席位匹配
          refreshOnline()
        }
      })
  }
}

/* ---------- 自定义图层（开关） ---------- */
const wxRadarOn = ref(false)
const wxLayer = ref('radar')
const WX_LAYERS = [
  { key: 'radar', label: '气象雷达' },
]
const airportOn = ref(false)
const airportLoading = ref(false)
const terrainOn = ref(false)
const terminatorOn = ref(false)
const firOn = ref(false)
const moraOn = ref(false)

function applySource() {
  if (!map) return
  const src = MAP_SOURCES.find((x) => x.key === currentSource.value) || MAP_SOURCES[0]
  map.setStyle(baseStyle(src), { diff: false })
  map.once('style.load', () => {
    addLayers()
    applyCustomLayers()
    if (airportOn.value) refreshAirportData()
  })
}

/* DEM 源 + 地形状态统一管理：terrainOn 或 moraOn 任一为真即启用 */
function syncTerrainDem() {
  if (!map) return
  try {
  const need = terrainOn.value || moraOn.value
  // MORA 自己取瓦片算高程，不需要地图开启 3D 地形；只有「地形」开关才真正 setTerrain

  if (need) {
    if (!map.getSource('dem-src')) {
      map.addSource('dem-src', {
        type: 'raster-dem',
        tiles: DEM_TILES,
        tileSize: 256,
        maxzoom: 13,
        encoding: 'terrarium',
      })
    }
    if (!map.getLayer('hillshade')) {
      map.addLayer({
        id: 'hillshade',
        type: 'hillshade',
        source: 'dem-src',
        paint: { 'hillshade-exaggeration': terrainOn.value ? 0.45 : 0.35, 'hillshade-shadow-color': '#000000' },
      })
    } else {
      map.setPaintProperty('hillshade', 'hillshade-exaggeration', terrainOn.value ? 0.45 : 0.35)
    }
    const cur = map.getTerrain()
    if (terrainOn.value) {
      const wantEx = 1.2
      if (!cur) map.setTerrain({ source: 'dem-src', exaggeration: wantEx })
      else if (cur.exaggeration !== wantEx) map.setTerrain({ source: 'dem-src', exaggeration: wantEx })
    } else if (cur) {
      map.setTerrain(null)
    }
  } else {
    if (map.getTerrain()) map.setTerrain(null)
    if (map.getLayer('hillshade')) map.removeLayer('hillshade')
    if (map.getSource('dem-src')) map.removeSource('dem-src')
  }
  } catch (e) {
    console.warn('[map] 地形图层设置失败', e)
  }
}

function applyCustomLayers(retry = 0) {
  if (!map) return
  // 样式尚未就绪时不能加图层：自动重试，否则用户切换开关后永远不生效
  if (!map.isStyleLoaded()) {
    if (retry < 24) setTimeout(() => applyCustomLayers(retry + 1), 250)
    return
  }
  /* 气象图层：RainViewer 公开雷达瓦片（免费、无 Key，经后端代理，垫顶层） */
  if (wxRadarOn.value) {
    // 图层切换：源里的瓦片模板变了，需要重建
    if (map.getSource('wx-src') && map.__wxLayer !== wxLayer.value) {
      if (map.getLayer('wx-radar')) map.removeLayer('wx-radar')
      map.removeSource('wx-src')
    }
    map.__wxLayer = wxLayer.value
    if (!map.getSource('wx-src')) {
      map.addSource('wx-src', { type: 'raster', tiles: [`${API_BASE}/api/weather/tile/${wxLayer.value}/{z}/{x}/{y}`], tileSize: 256, maxzoom: 6 })
    }
    if (!map.getLayer('wx-radar')) map.addLayer({ id: 'wx-radar', type: 'raster', source: 'wx-src', paint: { 'raster-opacity': 0.7 } })
  } else {
    if (map.getLayer('wx-radar')) map.removeLayer('wx-radar')
    if (map.getSource('wx-src')) map.removeSource('wx-src')
    map.__wxLayer = null
  }
  /* 地形 / 山丘 + MORA 共用 DEM：只要任一开关打开就挂 dem 源并开启 terrain
     （queryTerrainElevation 只有在地形开启时才返回高程，MORA 依赖它取网格最高点） */
  syncTerrainDem()
  /* 晨昏线（夜半球暗面，按当前 UTC 时间计算） */
  if (terminatorOn.value) {
    if (!map.getSource('term-src')) {
      map.addSource('term-src', { type: 'geojson', data: nightGeoJSON() })
    } else {
      map.getSource('term-src').setData(nightGeoJSON())
    }
    if (!map.getLayer('term-fill')) {
      map.addLayer({
        id: 'term-fill', type: 'fill', source: 'term-src',
        paint: { 'fill-color': '#050510', 'fill-opacity': 0.32 },
      })
    }
  } else {
    if (map.getLayer('term-fill')) map.removeLayer('term-fill')
    if (map.getSource('term-src')) map.removeSource('term-src')
  }
  /* FIR 空域：只画区域空域边界，细蓝线 */
  if (firOn.value) {
    if (!map.getSource('fir-src')) {
      map.addSource('fir-src', { type: 'geojson', data: regionData || { type: 'FeatureCollection', features: [] } })
    } else if (regionData) {
      map.getSource('fir-src').setData(regionData)
    }
    if (!map.getLayer('fir-line')) {
      map.addLayer({
        id: 'fir-line', type: 'line', source: 'fir-src',
        paint: { 'line-color': '#3f7fd4', 'line-width': 1, 'line-opacity': 0.85 },
      })
    }
  } else {
    if (map.getLayer('fir-line')) map.removeLayer('fir-line')
    if (map.getSource('fir-src')) map.removeSource('fir-src')
  }
  /* MORA 网格 */
  if (moraOn.value) buildMora()
  else removeMora()
  /* 机场细则（OSM 数据，样式重载后重建图层） */
  if (airportOn.value) applyAirportLayers()
}

/* ---------- MORA：自取 Terrarium 高程瓦片解码高程 ----------
   queryTerrainElevation 对动态 raster-dem 源不可靠（返回 null），
   这里直接拉 Terrarium 瓦片、用 canvas 解码像素：h = R*256 + G + B/256 - 32768（米） */
const demTileCache = new Map()

async function fetchDemTile(z, x, y) {
  const key = z + '/' + x + '/' + y
  if (demTileCache.has(key)) return demTileCache.get(key)
  const url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + z + '/' + x + '/' + y + '.png'
  const res = await fetch(url)
  if (!res.ok) throw new Error('DEM 瓦片 ' + res.status)
  const bmp = await createImageBitmap(await res.blob())
  const cv = document.createElement('canvas')
  cv.width = cv.height = 256
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bmp, 0, 0)
  const data = ctx.getImageData(0, 0, 256, 256).data
  demTileCache.set(key, data)
  return data
}

/* 取某点高程（米），失败返回 null */
async function elevationAt(lon, lat, z) {
  const n = Math.pow(2, z)
  const xf = ((lon + 180) / 360) * n
  const latR = (lat * Math.PI) / 180
  const yf = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n
  const tx = Math.floor(xf)
  const ty = Math.floor(yf)
  if (tx < 0 || ty < 0 || tx >= n || ty >= n) return null
  const data = await fetchDemTile(z, tx, ty)
  const px = Math.min(255, Math.max(0, Math.floor((xf - tx) * 256)))
  const py = Math.min(255, Math.max(0, Math.floor((yf - ty) * 256)))
  const i = (py * 256 + px) * 4
  return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768
}

let moraBusy = false

async function buildMora() {
  if (!map || !moraOn.value || moraBusy) return
  moraBusy = true
  try {
    const b = map.getBounds()
    const zoom = map.getZoom()
    const step = zoom < 4 ? 10 : zoom < 6 ? 5 : zoom < 8 ? 2 : 1 // 视野越大网格越粗
    const z = Math.min(8, Math.max(4, Math.round(zoom)))
    const lonStart = Math.floor(b.getWest() / step) * step
    const lonEnd = Math.ceil(b.getEast() / step) * step
    const latStart = Math.max(-80, Math.floor(b.getSouth() / step) * step)
    const latEnd = Math.min(80, Math.ceil(b.getNorth() / step) * step)
    const cols = Math.min(28, Math.max(1, Math.round((lonEnd - lonStart) / step)))
    const rows = Math.min(20, Math.max(1, Math.round((latEnd - latStart) / step)))

    const cells = []
    const labels = []
    const jobs = []
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        jobs.push((async () => {
          const lon0 = lonStart + i * step
          const lat0 = latStart + j * step
          let maxM = -Infinity
          for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) {
            const lat = lat0 + dy * step
            if (lat < -85 || lat > 85) continue
            const e = await elevationAt(lon0 + dx * step, lat, z)
            if (typeof e === 'number' && Number.isFinite(e)) maxM = Math.max(maxM, e)
          }
          if (!Number.isFinite(maxM)) return
          const moraFt = Math.ceil((maxM * 3.28084 + 1000) / 100) * 100
          cells.push({
            type: 'Feature',
            properties: { mora: moraFt },
            geometry: { type: 'Polygon', coordinates: [[[lon0, lat0], [lon0 + step, lat0], [lon0 + step, lat0 + step], [lon0, lat0 + step], [lon0, lat0]]] },
          })
          labels.push({
            type: 'Feature',
            properties: { label: String(moraFt) },
            geometry: { type: 'Point', coordinates: [lon0 + step / 2, lat0 + step / 2] },
          })
        })())
      }
    }
    await Promise.all(jobs)
    if (!map || !moraOn.value) return // 取数期间可能已离开页面

    const cellFC = { type: 'FeatureCollection', features: cells }
    const labelFC = { type: 'FeatureCollection', features: labels }
    if (!map.getSource('mora-src')) map.addSource('mora-src', { type: 'geojson', data: cellFC })
    else map.getSource('mora-src').setData(cellFC)
    if (!map.getSource('mora-label-src')) map.addSource('mora-label-src', { type: 'geojson', data: labelFC })
    else map.getSource('mora-label-src').setData(labelFC)

    if (!map.getLayer('mora-fill')) {
      map.addLayer({
        id: 'mora-fill', type: 'fill', source: 'mora-src',
        paint: {
          'fill-color': ['interpolate', ['linear'], ['get', 'mora'],
            1000, 'rgba(70,140,70,0.14)',
            4000, 'rgba(190,175,70,0.16)',
            8000, 'rgba(205,120,60,0.18)',
            14000, 'rgba(205,70,60,0.2)',
            20000, 'rgba(170,60,120,0.22)',
          ],
        },
      })
    }
    if (!map.getLayer('mora-line')) {
      map.addLayer({ id: 'mora-line', type: 'line', source: 'mora-src', paint: { 'line-color': 'rgba(255,255,255,0.42)', 'line-width': 0.7 } })
    }
    if (!map.getLayer('mora-label')) {
      map.addLayer({
        id: 'mora-label', type: 'symbol', source: 'mora-label-src',
        layout: { 'text-field': ['get', 'label'], 'text-size': 10, 'text-font': ['Open Sans Regular'], 'text-allow-overlap': false },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.4 },
      })
    }
  } catch (e) {
    console.warn('[map] MORA 生成失败', e)
  } finally {
    moraBusy = false
  }
}

function removeMora() {
  if (!map) return
  for (const l of ['mora-label', 'mora-line', 'mora-fill']) if (map.getLayer(l)) map.removeLayer(l)
  for (const s2 of ['mora-label-src', 'mora-src']) if (map.getSource(s2)) map.removeSource(s2)
}

/* 晨昏线：夜半球多边形 */
function nightGeoJSON() {
  const rad = Math.PI / 180
  const now = new Date()
  const start = new Date(now.getFullYear(), 0, 0)
  const dayOfYear = Math.floor((now - start) / 86400000)
  const decl = -23.44 * rad * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365.24)
  const utcH = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600
  const sunLon = (12 - utcH) * 15
  const pts = []
  for (let lon = -180; lon <= 180; lon += 4) {
    const lat = Math.atan(-Math.cos((lon - sunLon) * rad) / Math.tan(decl)) / rad
    pts.push([lon, lat])
  }
  const poleLat = decl > 0 ? -89.9 : 89.9
  const ring = [...pts, [180, poleLat], [-180, poleLat], pts[0]]
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] }
}

/* 机场细则：Overpass（OSM）→ 滑行道黄线 / 跑道黑矩形 / 航站楼立方体 / 标识 */
let airportCache = null // 仅本次页面会话内缓存；离开页面即丢弃，不落服务器

let airportFetchAt = 0

function applyAirportLayers() {
  if (!map || !map.isStyleLoaded()) return
  if (!airportCache) return
  if (!map.getSource('apt-run')) map.addSource('apt-run', { type: 'geojson', data: airportCache.runways })
  if (!map.getSource('apt-taxi')) map.addSource('apt-taxi', { type: 'geojson', data: airportCache.taxiways })
  if (!map.getSource('apt-term')) map.addSource('apt-term', { type: 'geojson', data: airportCache.terminals })
  if (!map.getSource('apt-gate')) map.addSource('apt-gate', { type: 'geojson', data: airportCache.gates })

  // ① 跑道：黑色矩形（由中线 + 宽度生成多边形）
  if (!map.getLayer('apt-run-fill')) {
    map.addLayer({
      id: 'apt-run-fill', type: 'fill', source: 'apt-run',
      paint: { 'fill-color': '#121212', 'fill-opacity': 0.95 },
      minzoom: 10,
    })
  }
  // ② 滑行道：黄色线，层级在跑道之上
  if (!map.getLayer('apt-taxi-l')) {
    map.addLayer({
      id: 'apt-taxi-l', type: 'line', source: 'apt-taxi',
      paint: { 'line-color': '#f2c94c', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 16, 3.2] },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      minzoom: 10,
    })
  }
  // ③ 滑行道标识（字母/编号），沿线排布
  if (!map.getLayer('apt-taxi-label')) {
    map.addLayer({
      id: 'apt-taxi-label', type: 'symbol', source: 'apt-taxi',
      filter: ['!=', ['get', 'ref'], ''],
      layout: {
        'symbol-placement': 'line',
        'text-field': ['get', 'ref'],
        'text-size': 10,
        'text-font': ['Open Sans Regular'],
        'text-padding': 6,
      },
      paint: { 'text-color': '#f2c94c', 'text-halo-color': '#000000', 'text-halo-width': 1.4 },
      minzoom: 13,
    })
  }
  // ④ 跑道编号（两端）
  if (!map.getLayer('apt-run-label')) {
    map.addLayer({
      id: 'apt-run-label', type: 'symbol', source: 'apt-run',
      filter: ['!=', ['get', 'ref'], ''],
      layout: { 'symbol-placement': 'line', 'text-field': ['get', 'ref'], 'text-size': 10, 'text-font': ['Open Sans Regular'] },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.2 },
      minzoom: 12,
    })
  }
  // ⑤ 航站楼：3D 立体块
  if (!map.getLayer('apt-term-3d')) {
    map.addLayer({
      id: 'apt-term-3d', type: 'fill-extrusion', source: 'apt-term',
      paint: {
        'fill-extrusion-color': '#8f8f8f',
        'fill-extrusion-height': ['coalesce', ['get', 'height'], 16],
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': 0.9,
      },
      minzoom: 11,
    })
  }
  // ⑥ 航站楼轮廓线，增强立体感
  if (!map.getLayer('apt-term-line')) {
    map.addLayer({
      id: 'apt-term-line', type: 'line', source: 'apt-term',
      paint: { 'line-color': '#5c5c5c', 'line-width': 1 },
      minzoom: 11,
    })
  }
  // ⑦ 登机口标识
  if (!map.getLayer('apt-gate-label')) {
    map.addLayer({
      id: 'apt-gate-label', type: 'symbol', source: 'apt-gate',
      filter: ['!=', ['get', 'ref'], ''],
      layout: { 'text-field': ['get', 'ref'], 'text-size': 10, 'text-font': ['Open Sans Regular'] },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1 },
      minzoom: 14,
    })
  }
}

function removeAirportLayers() {
  if (!map) return
  for (const l of ['apt-gate-label', 'apt-term-line', 'apt-term-3d', 'apt-run-label', 'apt-taxi-label', 'apt-taxi-l', 'apt-run-fill']) {
    if (map.getLayer(l)) map.removeLayer(l)
  }
  for (const s of ['apt-gate', 'apt-term', 'apt-taxi', 'apt-run']) if (map.getSource(s)) map.removeSource(s)
}

async function refreshAirportData() {
  if (!map || !airportOn.value || map.getZoom() < 10) return
  if (Date.now() - airportFetchAt < 3000) return
  airportFetchAt = Date.now()
  const b = map.getBounds()
  // 走自己后端代理（服务器在香港，Overpass 连通性好；数据不落盘）
  const qs = new URLSearchParams({
    w: b.getWest().toFixed(4), s: b.getSouth().toFixed(4), e: b.getEast().toFixed(4), n: b.getNorth().toFixed(4),
  })
  try {
    airportLoading.value = true
    const res = await fetch(`${API_BASE}/api/map/osm-airport?${qs}`)
    const body = await res.json()
    if (body?.status !== 'SUCCESS') return
    const data = { elements: body.data.elements || [] }
    const taxiways = []
    const runways = []
    const terminals = []
    const gates = []
    /* 把跑道中线按宽度扩成矩形（OSM width 单位米，缺省 45m） */
    function runwayRect(coords, widthM) {
      if (coords.length < 2) return null
      const half = (widthM || 45) / 2
      const left = []
      const right = []
      for (let i = 0; i < coords.length; i++) {
        const prev = coords[Math.max(0, i - 1)]
        const next = coords[Math.min(coords.length - 1, i + 1)]
        const dx = next[0] - prev[0]
        const dy = next[1] - prev[1]
        const len = Math.hypot(dx, dy) || 1
        // 经纬度换算：1° 纬度 ≈ 111320m，经度随纬度收缩
        const mPerLat = 111320
        const mPerLon = 111320 * Math.cos((coords[i][1] * Math.PI) / 180) || 1
        const nx = (-dy / len) * half
        const ny = (dx / len) * half
        left.push([coords[i][0] + nx / mPerLon, coords[i][1] + ny / mPerLat])
        right.push([coords[i][0] - nx / mPerLon, coords[i][1] - ny / mPerLat])
      }
      return [[...left, ...right.reverse(), left[0]]]
    }
    for (const el of data.elements || []) {
      if (el.type === 'way' && el.geometry) {
        const coords = el.geometry.map((g) => [g.lon, g.lat])
        if (el.tags?.aeroway === 'taxiway') {
          taxiways.push({ type: 'Feature', properties: { ref: el.tags.ref || '' }, geometry: { type: 'LineString', coordinates: coords } })
        } else if (el.tags?.aeroway === 'runway') {
          const ring = runwayRect(coords, Number(el.tags.width) || 45)
          if (ring) runways.push({ type: 'Feature', properties: { ref: el.tags.ref || '' }, geometry: { type: 'Polygon', coordinates: ring } })
        } else if (el.tags?.building === 'terminal') {
          const closed = coords.length > 3 && coords[0][0] === coords[coords.length - 1][0] && coords[0][1] === coords[coords.length - 1][1]
          if (closed) {
            terminals.push({
              type: 'Feature',
              properties: { height: Number(el.tags.height) || (el.tags.levels ? Number(el.tags.levels) * 4 : 16) },
              geometry: { type: 'Polygon', coordinates: [coords] },
            })
          }
        }
      } else if (el.type === 'node' && el.tags?.aeroway === 'gate' && el.lon !== undefined) {
        gates.push({ type: 'Feature', properties: { ref: el.tags.ref || '' }, geometry: { type: 'Point', coordinates: [el.lon, el.lat] } })
      }
    }
    // 修正 terminal polygon：Overpass out geom 对闭合 way 给出顺序点
    airportCache = {
      taxiways: { type: 'FeatureCollection', features: taxiways },
      runways: { type: 'FeatureCollection', features: runways },
      terminals: { type: 'FeatureCollection', features: terminals.filter((t) => t.geometry.type === 'Polygon') },
      gates: { type: 'FeatureCollection', features: gates },
    }
    removeAirportLayers()
    applyAirportLayers()
  } catch (e) {
    console.warn('[map] 机场细则加载失败', e)
  } finally {
    airportLoading.value = false
  }
}

function toggleAirport(v) {
  airportOn.value = v
  if (v) {
    refreshAirportData()
  } else {
    removeAirportLayers()
  }
}

/* ---------- 在线数据轮询（5 秒） ---------- */
async function refreshOnline() {
  try {
    const res = await fetch(`${API_BASE}/api/online`, { headers: { Authorization: `Bearer ${getToken()}` } })
    const body = await res.json()
    if (body?.data) {
      onlineList.value = body.data
      updateOnlineLayers(body.data)
      updatePilotMarkers(body.data)
      updateTrails(body.data)
      refreshDetailFromOnline()
    }
  } catch {}
}

function updateTrails(online) {
  if (!map) return
  const src = map.getSource(TRAIL_SRC)
  if (src) src.setData({ type: 'FeatureCollection', features: buildTrailFeatures(online.pilots) })
}

function updatePilotMarkers(online) {
  const src = map && map.getSource(PILOTS_SRC)
  if (!src) return
  const feats = (online.pilots || [])
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && (p.lat !== 0 || p.lon !== 0))
    .map((p) => ({
      type: 'Feature',
      properties: {
        callsign: p.callsign, cid: p.cid, alt: p.alt, gs: p.gs,
        heading: Number(p.heading) || 0,
        tag: p.callsign + '\n' + flightLevel(p.alt) + ' ' + (p.gs || 0) + 'kt',
      },
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    }))
  src.setData({ type: 'FeatureCollection', features: feats })
}

/* ---------- 点击弹窗 ---------- */
function onMapClick(e) {
  // 机组点优先
  const pilotLayers = ['pilots-icon', 'pilots'].filter((l) => map.getLayer(l))
  if (pilotLayers.length) {
    const pf = map.queryRenderedFeatures(e.point, { layers: pilotLayers })
    if (pf.length) {
      const cs = pf[0].properties.callsign
      const hit = (onlineList.value.pilots || []).find((p) => p.callsign === cs)
      if (hit) showPilotDetail(hit)
      return
    }
  }
  // 管制区域/圆形
  const atcLayers = ['atc-fill'].filter((l) => map.getLayer(l))
  if (atcLayers.length) {
    const af = map.queryRenderedFeatures(e.point, { layers: atcLayers })
    if (af.length) {
      const cs = af[0].properties.callsign
      const hit = (onlineList.value.atc || []).find((a) => a.callsign === cs)
      if (hit) showAtcDetail(hit)
      return
    }
  }
  closeDetail()
}

/* ---------- 抽屉 ---------- */
function openDrawer(mode) {
  drawerMode.value = mode
  menuOpen.value = false
  if (mode === 'crew' || mode === 'atc') refreshOnline()
}

/* 在线机组抽屉：搜索 + 列表 */
const crewSearch = ref('')
const crewList = computed(() => {
  const kw = crewSearch.value.trim().toUpperCase()
  return (onlineList.value.pilots || []).filter((p) => !kw || p.callsign.toUpperCase().includes(kw) || String(p.cid).includes(kw))
})
const crewExpanded = ref(null)
const detail = ref(null) // 当前打开的详情
const selectedPilot = ref(null) // 只有选中的机组才显示航迹

const RATING_LABEL = {
  0: 'Normal', 1: 'OBS', 2: 'S1', 3: 'S2', 4: 'S3', 5: 'C1',
  6: 'C2', 7: 'C3', 8: 'I1', 9: 'I2', 10: 'I3', 11: 'SUP', 12: 'ADM',
}

function ratingLabel(id) {
  return RATING_LABEL[Number(id)] ?? (id != null ? String(id) : '-')
}

/* 管制员详情：上线席位 / 上线权限 / ATC-INFO / 上线时间 */
function showAtcDetail(a) {
  selectedPilot.value = null
  updateTrails(onlineList.value)
  detail.value = {
    kind: 'atc',
    title: a.callsign,
    rows: [
      ['上线席位', a.callsign],
      ['上线权限', ratingLabel(a.rating)],
      ['ATC-INFO', a.atis || '未提供'],
      ['上线时间', a.logon || '-'],
    ],
  }
}

/* 机组详情：有/无飞行计划两种版式 */
/* 详情面板内容随最新在线数据刷新（每 5 秒） */
function refreshDetailFromOnline() {
  const d = detail.value
  if (!d) return
  if (d.kind === 'pilot') {
    const p = (onlineList.value.pilots || []).find((x) => x.callsign === d.title)
    if (p) showPilotDetail(p)
    else closeDetail()
    return
  }
  if (d.kind === 'atc') {
    const a = (onlineList.value.atc || []).find((x) => x.callsign === d.title)
    if (a) showAtcDetail(a)
    else closeDetail()
  }
}

/* 关闭详情时同时清掉航迹 */
function closeDetail() {
  detail.value = null
  selectedPilot.value = null
  updateTrails(onlineList.value)
}

/* swift 的 RealName 形如 "1860 ZSFZ"（CID + 基地机场），只保留机组名称部分 */
function pilotDisplayName(p) {
  const raw = String(p.realName || '').trim()
  if (!raw) return '未提供'
  const m = raw.match(/^(.+?)\s+[A-Z]{4}$/)
  return m ? m[1] : raw
}

function showPilotDetail(p) {
  selectedPilot.value = p.callsign
  updateTrails(onlineList.value) // 立即显示，不等下一轮轮询
  const hasPlan = !!(p.dep || p.arr)
  const rows = [
    ['飞行员', p.cid != null ? String(p.cid) : '-'],
    ['名称', pilotDisplayName(p)],
  ]
  if (!hasPlan) {
    rows.push({ warn: '未找到飞行计划，请提交飞行计划' })
  } else {
    rows.push(['执飞机型', p.aircraft || '未提交'])
    rows.push(['离场机场', p.dep || '未提交'])
    rows.push(['到达机场', p.arr || '未提交'])
    rows.push(['备降场', p.alternate || '未提交'])
    // 航路与备注：标题一行，内容换行显示
    rows.push({ block: true, k: '航路', v: p.route || '没有提交航路' })
    rows.push({ block: true, k: '备注', v: p.remarks || '无' })
  }
  rows.push({ sep: true })
  rows.push(['地速', (p.gs || 0) + ' kts'])
  rows.push(['真高', (p.alt || 0) + ' ft'])
  rows.push(['压高', (p.pressureAlt || p.alt || 0) + ' ft'])
  rows.push(['朝向', (p.heading || 0) + '°'])
  rows.push(['地面', p.onGround ? '是' : '否'])
  rows.push(['应答机', p.squawk || '----'])
  rows.push(['被分配的应答机', '无'])
  rows.push({ sep: true })
  rows.push(['上线时间', p.logon || '-'])
  rows.push({ chart: true })

  detail.value = { kind: 'pilot', title: p.callsign, rows: rows, samples: p.samples || [] }
}

/* 曲线：高度（蓝）与地速（黄绿），对应图六 */
const chartPath = computed(() => {
  const list = (detail.value && detail.value.samples) || []
  if (list.length < 2) return null
  const W = 260
  const H = 80
  const alts = list.map((x) => Number(x.alt) || 0)
  const gss = list.map((x) => Number(x.gs) || 0)
  const aMin = Math.min.apply(null, alts)
  const aMax = Math.max.apply(null, alts)
  const aSpan = aMax - aMin || 1
  const gMax = Math.max.apply(null, gss) || 1
  const px = (i) => (i / (list.length - 1)) * W
  const altPts = list.map((x, i) => px(i).toFixed(1) + ',' + (H - ((Number(x.alt) - aMin) / aSpan) * H).toFixed(1)).join(' ')
  const gsPts = list.map((x, i) => px(i).toFixed(1) + ',' + (H - ((Number(x.gs) || 0) / gMax) * H).toFixed(1)).join(' ')
  const fmt = (t) => new Date(t * 1000).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  return {
    alt: altPts,
    gs: gsPts,
    altMax: Math.round(aMax),
    altMin: Math.round(aMin),
    gsMax: Math.round(gMax),
    t0: fmt(list[0].t),
    t1: fmt(list[list.length - 1].t),
  }
})
function toggleCrew(cs) {
  crewExpanded.value = crewExpanded.value === cs ? null : cs
}

/* 在线管制抽屉：搜索 + 类型筛选 */
const atcSearch = ref('')
const atcType = ref('') /* 旧的类型筛选已移除，保留变量避免引用报错 */
const ATC_TYPES_DISABLED = [
  { key: '', label: '全部类型' },
  { key: 'CTR', label: '区域（CTR）' },
  { key: 'APP', label: '进近（APP）' },
  { key: 'TWR', label: '塔台（TWR）' },
  { key: 'GND', label: '地面（GND）' },
  { key: 'DEL', label: '放行（DEL）' },
  { key: 'FSS', label: '飞服（FSS）' },
]
const atcList = computed(() => {
  const kw = atcSearch.value.trim().toUpperCase()
  return (onlineList.value.atc || []).filter((a) => {
    const fac = facilityOf(a.callsign)
    if (atcType.value && (!fac || fac.pos !== atcType.value)) return false
    if (kw && !a.callsign.toUpperCase().includes(kw)) return false
    return true
  })
})

/* ---------- 生命周期 ---------- */
let termTimer = null

onMounted(() => {
  map = new MaplibreMap({
    container: mapContainer.value,
    style: baseStyle(MAP_SOURCES.find((x) => x.key === currentSource.value) || MAP_SOURCES[0]),
    center: [105, 35],
    zoom: 4.2,
    attributionControl: { compact: true },
  })

  map.on('load', () => {
    addLayers()
    applyCustomLayers()
    refreshOnline()
    pollTimer = setInterval(refreshOnline, 5000)
    termTimer = setInterval(() => {
      if (terminatorOn.value && map?.getSource('term-src')) map.getSource('term-src').setData(nightGeoJSON())
    }, 60000)
    map.on('moveend', () => {
      if (airportOn.value) refreshAirportData()
      if (moraOn.value) buildMora()
    })
  })
  map.on('click', onMapClick)

  // 侧栏收起/展开、窗口缩放都会改变容器宽度，必须调用 map.resize()，否则画布保持旧尺寸、右侧出现空白
  sizeObserver = new ResizeObserver(() => {
    if (map && mapContainer.value) map.resize()
  })
  sizeObserver.observe(mapContainer.value)
})

onBeforeUnmount(() => {
  if (sizeObserver) sizeObserver.disconnect()
  if (pollTimer) clearInterval(pollTimer)
  if (termTimer) clearInterval(termTimer)
  if (map) map.remove()
  map = null // remove() 之后的 map 对象不可再用：置空，让仍在途的异步回调的 map 判空生效
})
</script>

<template>
  <div class="mappage">
    <div ref="mapContainer" class="map" />

    <!-- 右上角 ⋯ 菜单 -->
    <div class="more-wrap">
      <button class="more-btn" type="button" title="更多" @click="menuOpen = !menuOpen">
        <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      <div v-if="menuOpen" class="menu">
        <button class="menu-item" type="button" @click.stop="openDrawer('crew')">
          <span class="mi-icon"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" /></svg></span>
          在线机组
        </button>
        <button class="menu-item" type="button" @click.stop="openDrawer('atc')">
          <span class="mi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 21h14M8 21l1.5-9h5L16 21M12 3v4M12 7l-4.5 4M12 7l4.5 4" /></svg></span>
          在线管制
        </button>
        <button class="menu-item" type="button" @click.stop="openDrawer('settings')">
          <span class="mi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" /></svg></span>
          地图设置
        </button>
      </div>
    </div>

    <!-- 右侧抽屉 -->
    <div v-if="drawerMode" class="drawer">
      <!-- 在线机组 -->
      <template v-if="drawerMode === 'crew'">
        <div class="dw-head">
          <p class="dw-title">在线机组</p>
          <p class="dw-sub">{{ (onlineList.pilots || []).length }} 架在线</p>
          <button class="dw-close" type="button" @click="drawerMode = null">✕</button>
        </div>
        <input v-model="crewSearch" class="dw-search" type="text" placeholder="搜索航班号 / CID" />
        <div class="dw-list">
          <div v-for="p in crewList" :key="p.callsign" class="crew-item" @click="showPilotDetail(p)">
            <div class="crew-icon">
              <img :src="aircraftIcon" alt="机组" class="plane-icon" :style="{ transform: 'rotate(' + (p.heading || 0) + 'deg)' }" />
            </div>
            <div class="crew-main">
              <p class="crew-cs">{{ p.callsign }}</p>
              <p class="crew-name">{{ p.dep && p.arr ? p.dep + ' → ' + p.arr : '航线未提交' }}</p>
            </div>
            <span class="crew-more">›</span>
          </div>
          <p v-if="!crewList.length" class="dw-empty">当前没有在线机组。</p>
        </div>
      </template>

      <!-- 在线管制 -->
      <template v-else-if="drawerMode === 'atc'">
        <div class="dw-head">
          <p class="dw-title">在线管制</p>
          <span class="dw-badge">在线 {{ (onlineList.atc || []).length }}</span>
          <button class="dw-close" type="button" @click="drawerMode = null">✕</button>
        </div>
        <input v-model="atcSearch" class="dw-search" type="text" placeholder="搜索席位" />
        <div class="dw-list">
          <div v-for="a in atcList" :key="a.callsign" class="atc-item" @click="showAtcDetail(a)">
            <span class="atc-chip">{{ facilityOf(a.callsign)?.pos || 'ATC' }}</span>
            <div class="atc-main">
              <p class="atc-cs">{{ a.callsign }}</p>
              <p class="atc-name">{{ a.cid }}</p>
            </div>
            <span class="atc-freq">{{ a.freq ? (a.freq / 1000).toFixed(3) : '-' }}</span>
            <span class="atc-more">›</span>
          </div>
          <p v-if="!atcList.length" class="dw-empty">当前没有在线管制席位。</p>
        </div>
      </template>

      <!-- 地图设置 -->
      <template v-else>
        <div class="dw-head">
          <p class="dw-title">地图设置</p>
          <button class="dw-close" type="button" @click="drawerMode = null">✕</button>
        </div>
        <div class="settings-body">
          <div class="settings-rail">
            <button class="rail-item" :class="{ active: settingsTab === 'source' }" type="button" @click="settingsTab = 'source'">选择地图源</button>
            <button class="rail-item" :class="{ active: settingsTab === 'custom' }" type="button" @click="settingsTab = 'custom'">自定义</button>
          </div>
          <div class="settings-main">
            <div v-if="settingsTab === 'source'" class="src-grid">
              <button
                v-for="m in MAP_SOURCES"
                :key="m.key"
                class="src-card"
                :class="{ active: currentSource === m.key }"
                type="button"
                @click="currentSource = m.key; applySource()"
              >
                <img :src="m.preview" :alt="m.label" />
                <span>{{ m.label }}</span>
              </button>
            </div>
            <div v-else class="toggles">
              <div class="tg-row wt-row">
                <div class="tg-info">
                  <p class="tg-name">气象图层</p>
                  
                  <div v-if="wxRadarOn" class="wx-chips">
                    <button
                      v-for="w in WX_LAYERS"
                      :key="w.key"
                      class="wx-chip"
                      :class="{ active: wxLayer === w.key }"
                      type="button"
                      @click="wxLayer = w.key; applyCustomLayers()"
                    >{{ w.label }}</button>
                  </div>
                </div>
                <label class="switch"><input v-model="wxRadarOn" type="checkbox" @change="applyCustomLayers()" /><span class="slider" /></label>
              </div>
              <div class="tg-row">
                <div class="tg-info">
                  <p class="tg-name">MORA 最低安全高度</p>
                  <p class="tg-sub">2° 网格地形最高点 +1000ft（缩放≤7 时较粗）</p>
                </div>
                <label class="switch"><input v-model="moraOn" type="checkbox" @change="applyCustomLayers()" /><span class="slider" /></label>
              </div>
              <div class="tg-row">
                <div class="tg-info">
                  <p class="tg-name">晨昏线</p>
                  <p class="tg-sub">实时夜半球阴影</p>
                </div>
                <label class="switch"><input v-model="terminatorOn" type="checkbox" @change="applyCustomLayers()" /><span class="slider" /></label>
              </div>
              <div class="tg-row">
                <div class="tg-info">
                  <p class="tg-name">空域 FIR</p>
                  <p class="tg-sub">区域空域边界（细蓝线，不含进近）</p>
                </div>
                <label class="switch"><input v-model="firOn" type="checkbox" @change="applyCustomLayers()" /><span class="slider" /></label>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- 详情面板（管制员 / 机组） -->
    <div v-if="detail" class="detail-panel">
      <div class="dp-head">
        <b class="dp-title">{{ detail.title }}</b>
        <button class="dp-close" type="button" @click="closeDetail">✕</button>
      </div>
      <div class="dp-body">
        <template v-for="(row, i) in detail.rows" :key="i">
          <p v-if="row.warn" class="dp-warn">{{ row.warn }}</p>
          <div v-else-if="row.sep" class="dp-sep"></div>
          <div v-else-if="row.block" class="dp-block">
            <span class="dp-k">{{ row.k }}：</span>
            <p class="dp-block-v">{{ row.v }}</p>
          </div>
          <div v-else-if="row.chart">
            <div v-if="chartPath" class="dp-chart">
              <div class="chart-legend">
                <span class="lg alt">高度(ft) {{ chartPath.altMin }}~{{ chartPath.altMax }}</span>
                <span class="lg gs">地速(kts) 0~{{ chartPath.gsMax }}</span>
              </div>
              <svg viewBox="0 0 260 80" preserveAspectRatio="none" class="svg-chart">
                <line v-for="n in 5" :key="n" :x1="0" :x2="260" :y1="n * 16" :y2="n * 16" stroke="#2a2a2a" stroke-width="1" />
                <polyline :points="chartPath.alt" fill="none" stroke="#3b82f6" stroke-width="1.6" />
                <polyline :points="chartPath.gs" fill="none" stroke="#b6d94c" stroke-width="1.6" />
              </svg>
              <div class="chart-axis"><span>{{ chartPath.t0 }}</span><span>{{ chartPath.t1 }}</span></div>
            </div>
          </div>
          <div v-else class="dp-row">
            <span class="dp-k">{{ row[0] }}：</span>
            <span class="dp-v">{{ row[1] }}</span>
          </div>
        </template>
      </div>
    </div>

    <!-- 空域 / 机组详情弹窗 -->
    <div v-if="popup" class="detail">
      <p class="d-title">{{ popup.title }}</p>
      <p v-for="(v, i) in popup.lines" :key="i" class="d-line"><span>{{ v[0] }}</span><b>{{ v[1] }}</b></p>
      <button class="d-close" type="button" @click="popup = null">关闭</button>
    </div>
  </div>
</template>

<style scoped>
.mappage {
  position: relative;
  /* 外层 .content 上下各有 24px 内边距：这里要按内容区高度算，否则整页多出 24px、出现多余滚动条且地图底部被裁掉 */
  height: calc(100svh - 48px);
  border-radius: 0;
  overflow: hidden;
  border: 1px solid var(--line);
}

.map {
  position: absolute;
  inset: 0;
}

/* 右上角 ⋯ 菜单 */
.more-wrap {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 20;
}

.more-btn {
  width: 38px;
  height: 38px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
}

.more-btn svg {
  width: 20px;
  height: 20px;
}

.menu {
  position: absolute;
  top: 46px;
  right: 0;
  min-width: 180px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  backdrop-filter: blur(10px);
  box-shadow: 0 12px 32px var(--shadow);
  overflow: hidden;
  padding: 6px;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 11px 12px;
  font-size: 13.5px;
  color: var(--text);
  text-align: left;
  border-radius: 6px;
  transition: background 0.15s;
}

.menu-item:hover {
  background: var(--hover);
}

.mi-icon {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-dim);
}

.mi-icon svg {
  width: 13px;
  height: 13px;
}

/* 右侧抽屉 */
.drawer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 340px;
  z-index: 25;
  background: var(--panel-strong);
  backdrop-filter: blur(14px);
  border-left: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  box-shadow: -12px 0 32px var(--shadow);
}

.dw-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 18px;
  border-bottom: 1px solid var(--line);
}

.dw-title {
  font-size: 15.5px;
  font-weight: 700;
}

.dw-sub {
  font-size: 12.5px;
  color: var(--text-dim);
}

.dw-badge {
  font-size: 12px;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid var(--text);
  color: var(--text);
}

.dw-close {
  margin-left: auto;
  width: 30px;
  height: 30px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  font-size: 14px;
}

.dw-close:hover {
  color: var(--text);
}

.dw-search,
.dw-select {
  margin: 12px 16px 0;
  padding: 9px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13px;
  outline: none;
}

.dw-select {
  margin-top: 8px;
  width: calc(100% - 32px);
}

.dw-filters {
  display: flex;
  flex-direction: column;
}

.dw-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px 12px 16px;
}

.dw-empty {
  padding: 30px 10px;
  text-align: center;
  font-size: 13px;
  color: var(--text-dim);
}

/* 飞机图标 */
.plane-icon { width: 22px; height: 22px; object-fit: contain; }

.crew-more, .atc-more { color: var(--text-dim); font-size: 14px; margin-left: 6px; }
.atc-item { cursor: pointer; transition: background 0.15s; }
.atc-item:hover { background: var(--hover); }
.crew-item { cursor: pointer; }

/* 详情面板 */
.detail-panel {
  position: absolute;
  top: 12px;
  right: 12px;
  bottom: 12px;
  width: 300px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  background: var(--panel-strong);
  border: 1px solid var(--line);
  border-radius: 8px;
  backdrop-filter: blur(12px);
  box-shadow: 0 12px 32px var(--shadow);
  overflow: hidden;
}

.dp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
}

.dp-title { font-size: 14.5px; font-weight: 700; }

.dp-close {
  width: 26px; height: 26px;
  border-radius: 6px; border: 1px solid var(--line);
  color: var(--text-dim);
}

.dp-body { flex: 1; overflow-y: auto; padding: 8px 14px 14px; }

.dp-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 12.5px;
  padding: 4px 0;
}

/* 部分与部分之间用横线隔离，部分内部不画线 */
.dp-sep { border-top: 1px solid var(--line); margin: 8px 0 2px; }

/* 航路 / 备注：标题一行，内容换行显示 */
.dp-block { padding: 4px 0; font-size: 12.5px; }
.dp-block-v {
  margin: 4px 0 0;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}
.dp-k { color: var(--text-dim); flex-shrink: 0; }

.dp-warn {
  color: #e05555;
  font-size: 12.5px;
  padding: 8px 0;
}
.dp-v { text-align: right; word-break: break-word; white-space: pre-wrap; }

.dp-chart { padding: 4px 0 0; }

.chart-legend {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  margin-bottom: 6px;
}

.lg.alt { color: #3b82f6; }
.lg.gs { color: #b6d94c; }

.svg-chart { width: 100%; height: 72px; display: block; }

.chart-axis {
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--text-dim);
  margin-top: 4px;
}

/* 在线机组列表 */
.crew-item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 10px;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
  border-radius: 8px;
  transition: background 0.15s;
}

.crew-item:hover {
  background: var(--hover);
}

.crew-icon {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text);
}

.crew-icon svg {
  width: 20px;
  height: 20px;
}

.crew-main {
  flex: 1;
  min-width: 0;
}

.crew-cs {
  font-size: 14.5px;
  font-weight: 700;
}

.crew-name {
  font-size: 12px;
  color: var(--text-dim);
  margin-top: 2px;
}

.crew-detail {
  width: 100%;
  margin-top: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--hover);
  border: 1px solid var(--line);
}

.crew-detail p {
  font-size: 12px;
  color: var(--text-dim);
  padding: 1px 0;
}

/* 在线管制列表 */
.atc-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 10px;
  border-bottom: 1px solid var(--line);
  border-radius: 8px;
}

.atc-chip {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid var(--text-dim);
  color: var(--text);
}

.atc-main {
  flex: 1;
  min-width: 0;
}

.atc-cs {
  font-size: 14px;
  font-weight: 600;
}

.atc-name {
  font-size: 11.5px;
  color: var(--text-dim);
}

.atc-freq {
  font-size: 12.5px;
  color: var(--text-dim);
}

/* 地图设置抽屉 */
.settings-body {
  flex: 1;
  display: flex;
  min-height: 0;
}

.settings-rail {
  width: 96px;
  flex-shrink: 0;
  border-right: 1px solid var(--line);
  padding: 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rail-item {
  font-size: 13px;
  padding: 9px 10px;
  border-radius: 8px;
  color: var(--text-dim);
  text-align: left;
  transition: background 0.15s, color 0.15s;
}

.rail-item.active {
  background: var(--hover);
  color: var(--text);
  font-weight: 600;
}

.settings-main {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
}

.src-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.src-card {
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: var(--card-bg);
  transition: border-color 0.2s;
}

.src-card.active {
  border-color: var(--text);
  box-shadow: 0 0 0 1px var(--text);
}

.src-card img {
  width: 100%;
  height: 64px;
  object-fit: cover;
  display: block;
}

.src-card span {
  display: block;
  font-size: 11.5px;
  padding: 7px 8px;
  color: var(--text);
}

.toggles {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tg-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 6px;
  border-bottom: 1px solid var(--line);
}

.tg-row:last-child {
  border-bottom: none;
}

.tg-info {
  flex: 1;
}

.tg-name {
  font-size: 13.5px;
  font-weight: 600;
}

.tg-sub {
  font-size: 11.5px;
  color: var(--text-dim);
  margin-top: 2px;
}

/* 天气图层切换 chips */
.wx-chips {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  flex-wrap: wrap;
}

.wx-chip {
  font-size: 11.5px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  transition: color 0.15s, border-color 0.15s, background 0.15s;
}

.wx-chip.active {
  color: var(--text);
  border-color: var(--text);
  background: var(--hover);
  font-weight: 600;
}

/* 苹果样式开关 */
.switch {
  position: relative;
  width: 44px;
  height: 26px;
  flex-shrink: 0;
}

.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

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
  background: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
  transition: transform 0.25s;
}

.switch input:checked + .slider {
  background: #34c759;
}

.switch input:checked + .slider::before {
  transform: translateX(18px);
}

.airport-loading {
  position: absolute;
  left: 12px;
  bottom: 12px;
  z-index: 15;
  font-size: 12.5px;
  color: var(--text-dim);
  background: var(--panel-strong);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 7px 14px;
}

/* 详情弹窗 */
.detail {
  position: absolute;
  left: 12px;
  top: 12px;
  z-index: 20;
  width: 240px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  backdrop-filter: blur(10px);
  padding: 14px 16px;
}

.d-title {
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 8px;
}

.d-line {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  padding: 3px 0;
}

.d-line span {
  color: var(--text-dim);
}

.d-close {
  margin-top: 8px;
  width: 100%;
  padding: 6px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  font-size: 12.5px;
}

.d-close:hover {
  color: var(--text);
}
</style>
