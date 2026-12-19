# Flycleard·FCE 飞控网站网页（FCE·WEB）

本目录是 FCE 的 **Web 前端**，包含两部分：

| 目录 | 说明 | 网址 |
|---|---|---|
| `pilot/` | 飞控子站：Vue 3 + Vite 前端 + Node.js 后端（账号、邮件、活动、工单、在线地图、管理后台…） | `pilot.flycleard.cn` |
| 本目录根（`src/` 等） | 首页官网（主视觉轮播、平台介绍、顶栏/底栏） | `www.flycleard.cn` |

> 整个 FCE-FULL 仓库的完整使用说明见根目录 [全面重写.md](../全面重写.md)。

## 已移除的收费 API

`pilot/` 已去掉 Mapbox 与 OpenWeather 的全部 API、Token 和代理接口：

- 地图渲染改用开源 **MapLibre GL JS**，底图为公开栅格瓦片（OpenStreetMap / CARTO / Esri），地形/MORA 用公开的 **Terrarium** 高程瓦片，无需任何 Key；
- 天气只保留免 Key 的 **RainViewer** 雷达（后端 `/api/weather/tile/radar/...`），OpenWeather 云图/降水接口已删除。

## 运行 pilot 飞控子站

```bash
# 1. 后端
cd pilot/server
cp config.example.json config.json   # 按需修改 jwtSecret / smtp 等；未配置 SMTP 时注册验证邮件无法发出
npm install
npm start                            # http://localhost:5280

# 2. 前端（另开终端）
cd pilot
npm install
npm run dev                          # http://localhost:5274
```

`pilot/server/config.example.json` 的字段：`port`、`jwtSecret`、`siteUrl`、`devExposeCode`（本地调试才开，线上务必 `false`）、`smtp`（`host/port/user/pass`，`pass` 为授权码）。

前端 `pilot/src/config.js`：`localhost` 访问时 `API_BASE` 指向 `http://localhost:5280`，其他域名用同源 `window.location.origin`。

## 运行首页官网

```bash
# 在 FCE·WEB/ 根目录
npm install
npm run dev        # Vite，默认 http://localhost:5173
npm run build      # 输出 dist/，上传服务器静态目录即可
```

`src/config.js` 里有 `QQ_GROUP_URL`、`PILOT_URL`、`DOCS_URL` 等链接，部署到自己的域名时按需修改。`deploy/*.conf` 是 nginx 参考配置。

## 地图数据

`pilot/server/data/map/` 是公开的机场 / 空域边界数据（`VATSpy.dat`、`Boundaries.geojson`、`TRACONBoundaries.geojson`、`FIRBoundaries.dat`），用于机场、FIR/TRACON 范围显示。

## 接入 FSD

飞控子站后端会尝试读取 FSD 服务器的 `{ httpPort, httpSecret }`（`pilot/server/server.js` 中 `fsdApi(...)` 调用 `/online`、`/plans`、`/fp` 等接口）。对应实现见本仓库 [../FCE·FSD/README.md](../FCE·FSD/README.md)。
