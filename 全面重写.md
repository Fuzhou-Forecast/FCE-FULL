# Flycleard·FCE 全面使用说明

本仓库（**FCE-FULL**）是 Flycleard·FCE 模拟飞行平台的开源全栈代码，包含三块：

| 路径 | 名称 | 是什么 | 语言 / 运行时 |
|---|---|---|---|
| [`FCE·WEB/`](#一fceweb-网页) | **FCE·WEB** | 全部网页：首页官网 + 飞控子站（pilot）前端与后端 | Vue 3 + Vite；Node.js（Express 风格的纯 `http` 服务） |
| [`FCE·FSD/`](#二fcefsd-fsd-连飞服务器) | **FCE·FSD** | FSD 连飞服务器（TCP :6809）+ HTTP 管理接口（:5281） | Go 1.23+ |
| `全面重写.md` | 本文件 | 怎么装、怎么跑、怎么对接、怎么部署 | — |

> 注：目录名里的 “·” 是中文间隔号，路径需要原样使用；命令行里带空格的路径请加引号。

```
FCE-FULL/
├─ FCE·WEB/                  网页
│  ├─ src/  public/  index.html …      首页官网（www.flycleard.cn）
│  ├─ pilot/                           飞控子站（pilot.flycleard.cn）
│  │  ├─ src/  public/                 飞控前端（Vue 3）
│  │  ├─ server/                       飞控后端（Node.js）
│  │  │  ├─ server.js
│  │  │  ├─ config.example.json
│  │  │  └─ data/map/                  机场 / 空域边界基础数据
│  │  └─ package.json
│  ├─ deploy/                          nginx 参考配置
│  └─ README.md
├─ FCE·FSD/                  FSD 连飞服务器
│  ├─ main.go                          服务器源码（FSD9 协议子集）
│  ├─ go.mod  go.sum
│  ├─ config.example.json
│  ├─ test/                            端到端联调脚本
│  └─ README.md
└─ 全面重写.md
```

## 整体架构

```
                    ┌──────────────────────────────┐
   浏览器 ───────▶ │ FCE·WEB                                  │
   (Vue 3)          │  · 首页官网（静态）                       │
                    │  · pilot 飞控站（Vue SPA）                 │
                    └──────────────┬───────────────────────────┘
                                   │ /api → Node.js 后端 :5280
                                   │ （账号、邮件、活动、工单、
                                   │   地图数据、FSD 代理）
                                   ▼
                    ┌──────────────────────────────┐
                    │ FCE·FSD（Go）:6809（TCP）      │◀── swift / EuroScope 客户端
                    │  · FSD 上线、位置、飞行计划    │
                    │  · HTTP 管理接口 :5281         │
                    │   （X-FSD-Secret 共享密钥）      │
                    └──────────────────────────────┘
```

- 账号数据是一份 `users.json`：飞控后端（注册/登录）写，FSD 读取并做 bcrypt 校验。
- 网站后端通过 FSD 的 HTTP 接口（`/online`、`/plans`、`/fp` 等）读写在线状态与飞行计划。

---

## 一、FCE·WEB（网页）

### 1.1 环境要求

- **Node.js ≥ 22**（Vite 8 需要 20.19+ / 22.12+），npm。
- 飞控后端的地图 OSM 代理会调用系统 `curl` 命令。
- 需要发注册验证 / 找回密码邮件时，需要一个 SMTP 账号（授权码）。

### 1.2 飞控子站（pilot）本地运行

```bash
cd FCE·WEB/pilot/server
npm install
cp config.example.json config.json    # Windows 用 copy
# 编辑 config.json（见下表）
npm start                             # 后端监听 http://localhost:5280
```

另开终端：

```bash
cd FCE·WEB/pilot
npm install
npm run dev                           # 前端 http://localhost:5274
```

`pilot/server/config.json` 字段：

| 字段 | 说明 |
|---|---|
| `port` | 后端端口，默认 5280 |
| `jwtSecret` | 登录 / 邮箱链接 JWT 的签名密钥，生产必须改成足够长的随机字符串 |
| `siteUrl` | 邮件里确认 / 重置链接指向的前端地址，本地 `http://localhost:5274` |
| `devExposeCode` | `true` 时注册接口会附带验证码（本地调试用）；**正式环境必须 `false`** |
| `smtp` | `{ host, port, user, pass }`，`pass` 为授权码/应用密码 |

- 首次启动会自动创建 `pilot/server/data/` 下的账号、活动等数据文件；这些文件不提交到 git。
- 忘记密码 / 修改邮箱等需要邮件功能的流程，SMTP 未配置时不可用，其余功能正常。
- 前端 `pilot/src/config.js`：`localhost` / `127.0.0.1` 访问时 `API_BASE = 'http://localhost:5280'`，其他域名用同源 `window.location.origin`。

构建静态文件：`npm run build`，产物在 `pilot/dist/`（不提交到 git）。

### 1.3 首页官网本地运行

```bash
cd FCE·WEB
npm install
npm run dev        # Vite，默认 http://localhost:5173
npm run build      # 输出 dist/
```

官网的跳转地址在 `FCE·WEB/src/config.js`（`PILOT_URL`、`DOCS_URL`、`QQ_GROUP_URL`），换成自己的域名即可。`FCE·WEB/deploy/*.conf` 是 nginx 配置参考。

### 1.4 地图与天气（已去掉收费 API）

飞控地图不再使用 Mapbox / OpenWeather：

- 渲染库是开源 **MapLibre GL JS**（BSD-3-Clause）；
- 底图：OpenStreetMap 标准瓦片、CARTO 深色图、Esri World Imagery（均无需 Key，地图右下角显示来源署名）；
- 地形 / MORA：公开的 **Mapzen Terrarium** 高程瓦片（AWS Open Data）；
- 气象：仅 **RainViewer** 雷达瓦片（后端代理 `/api/weather/tile/radar/{z}/{x}/{y}`），OpenWeather 云图/降水已删除。

代码中没有任何地图或天气 API Key，无需配置。

### 1.5 让飞控后端找到 FSD

飞控后端在启动时尝试读取 FSD 的 `config.json` 得到 `{ httpPort, httpSecret }`，依次尝试：

1. 环境变量 `FSD_CONFIG` 指定的路径；
2. `FCE·WEB/pilot/server/../../FCE·FSD/config.json`（即 `FCE·WEB/FCE·FSD/…` 旧布局）；
3. `FCE·WEB/pilot/server/../../../FCE·FSD/config.json`（本仓库 `FCE-FULL/FCE·FSD/config.json`）；
4. `../../fsdserver/config.json`、`../fsd/config.json`（历史布局 / 生产 `/www/flycleard/fsd`）。

推荐直接在本仓库布局下运行；要换位置就设 `FSD_CONFIG`。读不到时飞控站会正常打开，只是在线列表 / 飞行计划为空并提示连飞链路未接入。

---

## 二、FCE·FSD（FSD 连飞服务器）

### 2.1 环境要求与构建

需要 **Go ≥ 1.23**（本仓库用 1.23 构建通过）。

```bash
cd FCE·FSD
go build -o flycleard-fsd .            # 本机
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "-s -w" -o flycleard-fsd .   # 交叉编译 Linux
```

### 2.2 配置

```bash
cd FCE·FSD
cp config.example.json config.json
# 编辑：httpSecret 换成自己的长随机串；usersPath 按实际账号文件路径
./flycleard-fsd                         # 读取当前目录的 config.json
```

| 字段 | 说明 |
|---|---|
| `fsdPort` | FSD TCP 监听地址，默认 `:6809` |
| `httpPort` | HTTP 管理接口，默认 `127.0.0.1:5281`（只建议本机监听） |
| `httpSecret` | 网站后端 / 管理接口调用时放在请求头 `X-FSD-Secret` 的共享密钥；**必须与网站读到的配置一致** |
| `usersPath` | 账号文件路径，指向飞控后端的 `data/users.json`（本仓库本地布局为 `../FCE·WEB/pilot/server/data/users.json` 的同级写法，见示例） |
| `serverName` | 服务器名（消息里的来源标识，默认 `SERVER`） |
| `motd` | 登录欢迎语字符串数组 |
| `metarUrl` | METAR 查询地址模板，默认 aviationweather.gov |

### 2.3 启动与自检

启动成功会打印 `FSD 服务器监听 :6809` 和 `HTTP 管理接口: http://127.0.0.1:5281`。检查：

```bash
curl -H "X-FSD-Secret: <你的httpSecret>" http://127.0.0.1:5281/online
curl -H "X-FSD-Secret: <你的httpSecret>" http://127.0.0.1:5281/plans
```

- 用 `swift`（Pilot Client）或 `EuroScope` 连接 `<你的域名或IP>:6809`，账号为 `users.json` 里注册过的 CID / 密码。
- 管制呼号需带席位后缀（如 `ZSFZ_TWR`、`ZSHA_CTR`），且账号 `rating` 达到席位要求。
- 飞行计划 15 分钟内可改，之后自动锁定；管制接牌（`$CQ FP` 查询）即锁定；机组断线 15 秒后计划清除。

### 2.4 支持的协议命令

| 方向 | 命令 | 说明 |
|---|---|---|
| 客户端→服务器 | `#AP` / `#AA` | 机组 / 管制登录（FSD 协议修订 9） |
| | `@` / `%` / `'` | 机组位置（含 pbh 航向与地面标志）、管制位置 / 频率、视程点 |
| | `$FP` / `$AM` | 飞行计划提交 / 修订（17 / 18 段） |
| | `$CQ` / `$CR` | 客户端查询与响应（CAPS / ATC / IP / FP / ATIS） |
| | `#TM` / `#SB` / `$PI` / `$!!` | 消息、广播、Ping、踢出 |
| | `$AX` | METAR 查询（服务器回 `$AR`） |
| 服务器→客户端 | `$FP` / `#AP` / `#AA` / `$DA` / `$DP` 等 | 计划同步、上线广播等 |

飞行计划的完整字段与生命周期规则见 `FCE·FSD/main.go` 顶部注释及 `README.md`。

### 2.5 HTTP 管理接口（均需 `X-FSD-Secret`）

| 接口 | 用途 |
|---|---|
| `GET /online` | 在线机组 / 管制列表（含位置、机型、机场、航路等） |
| `GET /plans` | 服务器上保存的所有飞行计划 |
| `POST /plans/delete` | 删除某呼号的计划并通知在线机组 |
| `POST /fp` | 网站代机组提交飞行计划（同机组提交规则） |
| `POST /kill` / `POST /message` | 踢出客户端 / 给客户端发私信 |

---

## 三、三个组件一起跑（本地全栈）

1. **构建并启动 FSD**

   ```bash
   cd FCE·FSD
   go build -o flycleard-fsd .
   cp config.example.json config.json   # 修改 httpSecret；usersPath 指向 ../FCE·WEB/pilot/server/data/users.json
   ./flycleard-fsd
   ```

2. **启动飞控后端**（读取同一份 FSD 配置）

   ```bash
   cd FCE·WEB/pilot/server
   npm install && cp config.example.json config.json
   npm start
   ```

3. **启动飞控前端**

   ```bash
   cd FCE·WEB/pilot
   npm install && npm run dev
   ```

4. 打开 `http://localhost:5274` 注册 / 登录。local 调试可在 `config.json` 设 `devExposeCode: true` 查看验证码，或者直接手写一个测试账号到 `FCE·WEB/pilot/server/data/users.json`：

   ```json
   [{ "cid": 9999, "username": "tester", "email": "tester@example.com",
      "passwordHash": "<bcrypt 哈希>", "rating": 1, "permission": 0,
      "createdAt": "2026-01-01T00:00:00.000Z", "avatarType": "letter" }]
   ```

   （可用 `node -e "console.log(require('bcryptjs').hashSync('你的密码',10))"` 生成，bcryptjs 在 `FCE·WEB/pilot/server/node_modules` 里。）

5. swift / EuroScope 连接 `localhost:6809`，用同一个账号登录；飞控地图就能看到在线机组与飞行计划。

### 自测脚本

`FCE·FSD/test/` 中是 Node.js 写的端到端联调脚本（`smoke2.js`、`smoke3.js`、`smoke4.js`、`e2e.js`、`sync.js`、`metar.js`、`perm.js`、`sts.js` 等），前提：

- 网站后端已运行在 `localhost:5280`，FSD 运行在 `127.0.0.1:6809`；
- 账号数据里有测试账号 `TestPilot`（CID 1234，密码 `newpass456`，`rating: 3`、`adminPerms: 32767`）；
- 跑 `e2e.js` 时用 `FSD_SECRET=<你的 httpSecret>` 环境变量提供密钥。

---

## 四、生产部署参考

### 4.1 FSD

- 把交叉编译出的 `flycleard-fsd` 与 `config.json` 放到服务器（示例 `/www/flycleard/fsd/`），用 systemd 托管：

  ```ini
  [Service]
  WorkingDirectory=/www/flycleard/fsd
  ExecStart=/www/flycleard/fsd/flycleard-fsd
  Restart=always
  ```

- 防火墙放行 TCP 6809；HTTP 管理接口 `127.0.0.1:5281` 仅本机可达。
- `usersPath` 指向飞控后端服务器同一台机器上的 `users.json`。

### 4.2 飞控子站 pilot

- 后端：`pilot/server` 复制到 `/www/flycleard/pilot-server`，`npm ci --omit=dev`，用 systemd / pm2 运行 `node server.js`（默认 5280）。
- 前端：`cd pilot && npm ci && npm run build`，把 `pilot/dist/` 上传到站点目录（如 `/www/wwwroot/pilot.flycleard.cn`）。
- Nginx：静态站点 + `/api` 反向代理到 `http://127.0.0.1:5280`。
- HTTPS 必须；`config.json` 里 `jwtSecret` 用强随机串、`devExposeCode: false`。
- 建议给服务器设 `FSD_CONFIG=/www/flycleard/fsd/config.json` 指向 FSD 配置。

### 4.3 首页官网

`FCE·WEB/` 根目录 `npm ci && npm run build`，把 `dist/` 上传到首页站点目录；nginx 示例见 `FCE·WEB/deploy/`。

---

## 五、安全与常见问题

- 不要提交 `config.json`、`server/data/`、`*.log` 等（本仓库各子项目 `.gitignore` 已排除）；`config.example.json` 只有占位值。
- 首次部署后请修改：`jwtSecret`、`httpSecret`、SMTP 授权码、管理后台地址的访问控制。
- **网页提交了机型，飞控地图上仍显示 X / 未提交？** 检查日志里是否出现管制端（EuroScope）自动发来的 `$AM` 修订。EuroScope 解析 swift 的 FAA 设备串 `A320/X` 失败后会自动回发 `20`、`X` 之类的修订。本仓库 FSD 已做保护：遇到非法机型代号时保留原有效机型，只应用其余字段；合法修订（如改成 `B738`）仍生效。同时建议在 swift 的服务器设置里开启“以 ICAO 设备码发送飞行计划”。
- 地图瓦片 / 高程 / 雷达是公开服务，大量访问请自建或换成有 SLA 的瓦片源，并保留来源署名。
- **端口冲突**：5280 被占时改 `pilot/server/config.json` 的 `port` 并同步改前端 `pilot/src/config.js`；6809 / 5281 被占时改 FSD 的 `fsdPort` / `httpPort`，网站要从 FSD 配置里读 `httpPort`。

## 六、许可

各子项目各自带有许可证文件（MIT 等），第三方服务与数据保留其各自署名与条款。
