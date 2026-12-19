# Flycleard·FCE FSD 服务器（FCE·FSD）

Go 编写的 **FSD 连飞服务器**（FSD 协议修订版 9 子集，兼容 swift 等标准连飞客户端 + EuroScope 管制端）。与飞控网站共享同一份账号数据，并提供 HTTP 管理接口给网站读取在线机组、飞行计划等。

> 整个 FCE-FULL 仓库的使用说明见根目录 [全面重写.md](../全面重写.md)。

## 功能

- TCP `:6809` FSD 登录：`#AP` 机组 / `#AA` 管制（bcrypt 校验网站账号，席位等级校验，squawk 校验）
- 位置与视程：`@` / `%` / `'` 广播、`#DA` `#DP` 下线、踢出 `$!!`
- 飞行计划：`$FP` 提交、`$AM` 修订、`$CQ FP` 查询；15 分钟自动锁定 / 管制接牌锁定；断线 15 秒后清理；`/fp` 网页提交
- 机型保护：管制端修订带回非法机型代号（如 EuroScope 解析 swift 的 FAA 设备串 `A320/X` 后自动回发的 `20`、`X`）时，保留原有有效机型
- 消息：`#TM` 私信 / 频率 / 广播、ATIS 处理、METAR 查询
- HTTP 管理接口（`X-FSD-Secret` 鉴权）：`/online`、`/plans`、`/plans/delete`、`/fp`、`/kill`、`/message`

## 构建

需要 **Go ≥ 1.23**。

```bash
cd FCE·FSD
go build -o flycleard-fsd .
# 交叉编译 Linux（amd64，静态）
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "-s -w" -o flycleard-fsd .
```

## 配置与运行

```bash
cp config.example.json config.json     # 然后修改 httpSecret 等字段
./flycleard-fsd                        # 读取当前目录的 config.json
```

| 字段 | 说明 |
|---|---|
| `fsdPort` | FSD TCP 监听地址（默认 `:6809`） |
| `httpPort` | HTTP 管理接口监听（默认 `127.0.0.1:5281`，只建议本机监听） |
| `httpSecret` | 网站 / 管理接口调用时使用的共享密钥（`X-FSD-Secret` 头） |
| `usersPath` | 共享的账号文件路径（与网站后端 `data/users.json` 同一份） |
| `serverName` | 服务器名（消息里显示的服务器标识，默认 `SERVER`） |
| `motd` | 登录欢迎语数组 |
| `metarUrl` | METAR 接口模板（默认 aviationweather.gov，需可达） |

## 自测

`test/` 里是 Node.js 写的端到端联调脚本（`smoke*.js`、`e2e.js`、`sync.js`、`metar.js`、`perm.js`、`sts.js` 等），通过 TCP `127.0.0.1:6809` 和网站接口 `localhost:5280` 联调。运行前需：

1. 先用网站后端注册测试账号（脚本默认账号 `TestPilot`，CID `1234`，密码 `newpass456`，放在 `FCE·WEB/pilot/server/data/users.json`，并在 `users.json` 里给该账号设 `rating: 3`、`adminPerms: 32767` 等联调所需字段）；
2. 启动网站后端（`FCE·WEB/pilot/server`，端口 5280）和 FSD 服务器；
3. 在 `FCE·FSD/test/` 下执行 `node smoke2.js` 等脚本。

（`chain_result.txt` 是历史一次运行的结果记录。）
