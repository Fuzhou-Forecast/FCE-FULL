// Flycleard FSD 服务器（FSD9 协议子集，兼容 swift 等标准连飞客户端）
// 与网站后端共享账号（users.json，bcrypt 校验），并向网站提供在线数据 HTTP 接口
package main

import (
	"bufio"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"
)

/* ---------------- 配置 ---------------- */

type Config struct {
	FSDPort    string   `json:"fsdPort"`
	HTTPPort   string   `json:"httpPort"`
	HTTPSecret string   `json:"httpSecret"`
	UsersPath  string   `json:"usersPath"`
	ServerName string   `json:"serverName"`
	MOTD       []string `json:"motd"`
	MetarURL   string   `json:"metarUrl"`
}

var config Config

/* 平台统一使用北京时间（UTC+8） */
var bjLocation = time.FixedZone("CST", 8*3600)

func bjNow() time.Time { return time.Now().In(bjLocation) }

/* ---------------- 用户（与网站共享 users.json） ---------------- */

type User struct {
	CID        int    `json:"cid"`
	Username   string `json:"username"`
	Email      string `json:"email"`
	Password   string `json:"passwordHash"`
	Rating     int    `json:"rating"`
	AdminPerms int    `json:"adminPerms"`
	QQ         int    `json:"qq"`
	AvatarType string `json:"avatarType"`
}

var usersLock sync.Mutex

/* users.json 缓存：只有文件 mtime/大小变化时才重新读取解析 */
var usersCache struct {
	mu    sync.Mutex
	mtime time.Time
	size  int64
	users []User
}

func loadUsers() []User {
	if config.UsersPath == "" {
		return nil
	}
	st, err := os.Stat(config.UsersPath)
	if err != nil {
		return nil
	}
	usersCache.mu.Lock()
	defer usersCache.mu.Unlock()
	if usersCache.users != nil && st.ModTime().Equal(usersCache.mtime) && st.Size() == usersCache.size {
		return usersCache.users
	}
	data, err := os.ReadFile(config.UsersPath)
	if err != nil {
		return usersCache.users
	}
	var raw []map[string]any
	if err := json.Unmarshal(data, &raw); err != nil {
		return usersCache.users
	}
	users := make([]User, 0, len(raw))
	for _, r := range raw {
		users = append(users, User{
			CID:        toInt(r["cid"], 0),
			Username:   str(r["username"]),
			Email:      str(r["email"]),
			Password:   str(r["passwordHash"]),
			Rating:     toInt(r["rating"], 1),
			AdminPerms: toInt(r["adminPerms"], 0),
			QQ:         toInt(r["qq"], 0),
			AvatarType: str(r["avatarType"]),
		})
	}
	usersCache.users = users
	usersCache.mtime = st.ModTime()
	usersCache.size = st.Size()
	return users
}

/* 密码校验结果缓存：同一 CID + 同一密码 + 同一哈希，5 分钟内直接通过，跳过 bcrypt */
var authCache sync.Map // key -> 过期时间(unix)

func verifyPassword(cid int, password, hash string) bool {
	sum := sha256.Sum256([]byte(password))
	hp := hash
	if len(hp) > 16 {
		hp = hp[:16]
	}
	key := fmt.Sprintf("%d|%x|%s", cid, sum, hp)
	if v, ok := authCache.Load(key); ok {
		if exp, _ := v.(int64); exp > time.Now().Unix() {
			return true
		}
		authCache.Delete(key)
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		// 失败结果缓存 60 秒：客户端用错密码疯狂重连时不再反复消耗 CPU
		authCache.Store(key, time.Now().Add(60*time.Second).Unix())
		return false
	}
	authCache.Store(key, time.Now().Add(5*time.Minute).Unix())
	return true
}

func saveUsers(users []User) {
	data, err := json.MarshalIndent(users, "", "  ")
	if err != nil {
		return
	}
	os.WriteFile(config.UsersPath, data, 0644)
}

func str(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func toInt(v any, def int) int {
	if f, ok := v.(float64); ok {
		return int(f)
	}
	return def
}

/* ---------------- 管制等级 / 席位设施 ---------------- */

const (
	Normal = 0
	OBS    = 1
	S1     = 2
	S2     = 3
	S3     = 4
	C1     = 5
	SUP    = 11
	ADM    = 12
)

const (
	PilotFacility = 1 << 20 // 机组标记（仅权限表内部使用，非线上席位）
	OBSFac        = 1 << 1  // 线上席位编号：1=OBS
	DEL           = 1 << 2  // 2=DEL
	GND           = 1 << 3  // 3=GND
	TWR           = 1 << 4  // 4=TWR
	APP           = 1 << 5  // 5=APP/DEP
	CTR           = 1 << 6  // 6=CTR
	FSS           = 1 << 7  // 7=FSS
)

var suffixFacility = map[string]int{
	"DEL": DEL, "GND": GND, "TWR": TWR, "APP": APP, "DEP": APP, "CTR": CTR, "FSS": FSS,
	"ATIS": TWR, "RMP": GND, "OBS": OBSFac,
}

/* 呼号后缀 → 上线所需最低权限（OBS=1，DEL/GND=2，TWR=3，APP/DEP=4，CTR=5，FSS=7；权限高者可下兼容） */
var suffixLevel = map[string]int{
	"OBS": 1, "DEL": 2, "GND": 2, "TWR": 3, "APP": 4, "DEP": 4, "CTR": 5, "FSS": 7,
	"ATIS": 3, "RMP": 2,
}

/* 呼号后缀 → % 包应携带的席位编号（1=OBS 2=DEL 3=GND 4=TWR 5=APP/DEP 6=CTR 7=FSS），不一致即踢下线 */
var suffixWireFac = map[string]int{
	"OBS": 1, "DEL": 2, "GND": 3, "TWR": 4, "APP": 5, "DEP": 5, "CTR": 6, "FSS": 7,
	"ATIS": 4, "RMP": 3,
}

var allowKillRatings = []int{SUP, ADM}

/* ---------------- 在线客户端 ---------------- */

type Client struct {
	conn           net.Conn
	callsign       string
	cid            int
	username       string
	rating         int
	selectedRating int // 本次 FSD 登录所选权限（≤ 账号权限，且必须 ≥ 呼号席位等级）
	adminPerms     int
	isAtc          bool
	realName       string
	lat, lon       float64
	alt, gs        int
	freq           int
	facility       int
	visual         float64
	squawk         string
	logonAt        time.Time
	dead           bool
	lock           sync.Mutex
	// 飞行计划（$FP 提交）
	fpAircraft  string
	fpDep       string
	fpArr       string
	fpRoute     string
	lastSeen    time.Time   // 最后一次收到该客户端数据的时间
	heading     int         // 航向（0-359）
	onGround    bool        // 是否在地面
	atis        string      // 管制 ATIS 文本（暂无来源则空）
	remarks     string      // 飞行计划备注
	fpAlternate string      // 备降机场
	simType     int         // 模拟器类型（客户端上报）
	pressureAlt int         // 压高（真高 + 压差）
	samples     []posSample // 位置采样（高度/地速轨迹，最多 120 个点）
}

/* 位置采样：用于地图详情里的高度/地速曲线 */
type posSample struct {
	T   int64   `json:"t"`
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
	Alt int     `json:"alt"`
	GS  int     `json:"gs"`
}

/* 追加一条位置采样（最多 120 个，约 6 分钟） */
func (c *Client) addSample() {
	c.lock.Lock()
	defer c.lock.Unlock()
	now := time.Now().Unix()
	n := len(c.samples)
	if n > 0 && now-c.samples[n-1].T < 3 {
		// 3 秒内不重复采样
		c.samples[n-1].Alt = c.alt
		c.samples[n-1].GS = c.gs
		c.samples[n-1].Lat = c.lat
		c.samples[n-1].Lon = c.lon
		return
	}
	c.samples = append(c.samples, posSample{T: now, Lat: c.lat, Lon: c.lon, Alt: c.alt, GS: c.gs})
	if len(c.samples) > 120 {
		c.samples = c.samples[len(c.samples)-120:]
	}
}

/* 收到任何包就刷新活跃时间 */
func (c *Client) touch() {
	if c == nil {
		return
	}
	c.lock.Lock()
	c.lastSeen = time.Now()
	c.lock.Unlock()
}

func (c *Client) idleSeconds() float64 {
	c.lock.Lock()
	defer c.lock.Unlock()
	if c.lastSeen.IsZero() {
		return 0
	}
	return time.Since(c.lastSeen).Seconds()
}

func (c *Client) send(line string) {
	c.lock.Lock()
	defer c.lock.Unlock()
	if c.dead {
		return
	}
	if !strings.HasSuffix(line, "\r\n") {
		line += "\r\n"
	}
	if _, err := c.conn.Write([]byte(line)); err != nil {
		c.dead = true
	}
}

func (c *Client) sendError(no int, msg string, fatal bool) {
	c.send(fmt.Sprintf("$ER%s:%s:%03d:%s", config.ServerName, c.callsign, no, msg))
	if fatal {
		c.dead = true
		c.conn.Close()
	}
}

/* ---------------- 服务器状态 ---------------- */

var (
	clients     = make(map[*Client]bool)
	regByCs     = make(map[string]*Client)
	regLock     sync.Mutex
	sessionLock sync.Mutex
)

func addClient(c *Client) {
	regLock.Lock()
	defer regLock.Unlock()
	if old, ok := regByCs[c.callsign]; ok {
		old.dead = true
		old.conn.Close()
		delete(clients, old)
	}
	clients[c] = true
	regByCs[c.callsign] = c
}

func removeClient(c *Client) {
	if c == nil {
		return
	}
	regLock.Lock()
	defer regLock.Unlock()
	if cur, ok := regByCs[c.callsign]; ok && cur == c {
		delete(regByCs, c.callsign)
		delete(clients, c)
	}
}

func allClients() []*Client {
	regLock.Lock()
	defer regLock.Unlock()
	list := make([]*Client, 0, len(clients))
	for c := range clients {
		if !c.dead {
			list = append(list, c)
		}
	}
	return list
}

func findClient(callsign string) *Client {
	regLock.Lock()
	defer regLock.Unlock()
	return regByCs[strings.ToUpper(callsign)]
}

func broadcast(line string, sender *Client, atcOnly bool) {
	regLock.Lock()
	defer regLock.Unlock()
	if !strings.HasSuffix(line, "\r\n") {
		line += "\r\n"
	}
	for c := range clients {
		if c == sender || c.dead {
			continue
		}
		if atcOnly && !c.isAtc {
			continue
		}
		go c.send(line)
	}
}

/* ---------------- 飞行计划存储 ----------------
   规则：一个呼号只有一个飞行计划；计划保留到机组断线后 15 秒；
   首次提交后 15 分钟自动锁定，或管制员接牌（查询计划）时立即锁定；
   OBS 不能操作计划，S1 及以上可以修改并同步到所有端。 */

type FlightPlan struct {
	Callsign    string
	CID         int
	FlightType  string // I = IFR，V = VFR，D = DVFR，S = SVFR
	Aircraft    string // 显示机型（规范后的设计ator，如 A320）
	AircraftRaw string // 原始设备串（A320/M-SDE2FGHIRWY/LB1 或 H/A320/L）
	TAS         string // 巡航速度
	Dep         string
	Eobt        string // 预计撤轮挡时间
	Adt         string // 实际撤轮挡时间
	CruiseAlt   string // 巡航高度
	Arr         string
	Hrs         string // 航程小时
	Mins        string // 航程分钟
	FuelH       string // 油量小时
	FuelM       string // 油量分钟
	Alternate   string
	Route       string
	Remarks     string
	Locked      bool
	FirstAt     time.Time // 本次连接首次提交时间（锁定计时起点）
	DeleteAt    time.Time // 断线后计划删除时间（重连会清零）
}

var (
	fpStore = make(map[string]*FlightPlan)
	fpMutex sync.Mutex
)

func getStoredPlan(cs string) *FlightPlan {
	fpMutex.Lock()
	defer fpMutex.Unlock()
	p, ok := fpStore[cs]
	if !ok {
		return nil
	}
	cp := *p
	return &cp
}

func saveStoredPlan(p *FlightPlan) {
	fpMutex.Lock()
	defer fpMutex.Unlock()
	fpStore[p.Callsign] = p
}

func lockStoredPlan(cs string) bool {
	fpMutex.Lock()
	defer fpMutex.Unlock()
	p, ok := fpStore[cs]
	if !ok || p.Dep == "" {
		return false
	}
	p.Locked = true
	return true
}

/* 标准 17 段 $FP（与 swift 的 FlightPlan::toTokens 一致） */
func (p *FlightPlan) line(receiver string) string {
	if receiver == "" {
		receiver = config.ServerName
	}
	ft := p.FlightType
	if ft == "" {
		ft = "I"
	}
	aircraft := p.AircraftRaw
	if aircraft == "" {
		aircraft = p.Aircraft
	}
	// 17 段全字段重编码（VATSIM FSD V3 布局，EuroScope 与 swift 均按此解析）
	return fmt.Sprintf("$FP%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s",
		p.Callsign, receiver, ft, aircraft, p.TAS, p.Dep, p.Eobt, p.Adt,
		p.CruiseAlt, p.Arr, p.Hrs, p.Mins, p.FuelH, p.FuelM, p.Alternate, p.Remarks, p.Route)
}

func applyPlanToClient(cs string, p *FlightPlan) {
	c := findClient(cs)
	if c == nil || c.isAtc {
		return
	}
	c.lock.Lock()
	c.fpAircraft, c.fpDep, c.fpArr = p.Aircraft, p.Dep, p.Arr
	c.fpRoute, c.fpAlternate, c.remarks = p.Route, p.Alternate, p.Remarks
	c.lock.Unlock()
}

/* 把计划推给单个管制员（接收方写成该管制员呼号） */
func sendPlanTo(c *Client, p *FlightPlan) {
	if c == nil || p == nil || !c.isAtc {
		return
	}
	c.send(p.line(c.callsign))
}

/* 管制员上线时，把服务器上现存的计划全部发给他 */
func sendAllPlansTo(c *Client) {
	if c == nil || !c.isAtc {
		return
	}
	fpMutex.Lock()
	list := make([]FlightPlan, 0, len(fpStore))
	for _, p := range fpStore {
		if p.Dep != "" {
			list = append(list, *p)
		}
	}
	fpMutex.Unlock()
	for i := range list {
		c.send(list[i].line(c.callsign))
	}
}

/*
$FP 布局（VATSIM FSD V3 与 swift 一致，$FP 之后按冒号切分共 17 段）：

	0 呼号 1 接收方 2 飞行规则 3 机型设备串 4 巡航速度 5 离场 6 EOBT 7 AOBT
	8 巡航高度 9 到达 10 时 11 分 12 油时 13 油分 14 备降 15 备注 16 航路
	机型设备串：ICAO 形如 A320/M-SDE2FGHIRWY/LB1，FAA 形如 H/A320/L
*/
func normalizeAircraft(raw string) string {
	raw = strings.ToUpper(strings.TrimSpace(raw))
	parts := strings.Split(raw, "/")
	if len(parts) > 1 && len(parts[0]) <= 1 {
		return parts[1] // FAA：H/A320/L
	}
	if len(parts) > 0 {
		return parts[0] // ICAO：A320/M-SDE...
	}
	return raw
}

/*
合法 ICAO 机型代号：2~4 位字母数字，首字符为字母（A320、B738、C172、EC35 …）。

	EuroScope 解析 swift 的 FAA 设备串（如 A320/X）失败后，会自动回发修订，
	其中机型可能是 "20"、"X" 这类非法值；不能让它覆盖已保存的有效机型。
*/
var aircraftDesignatorRe = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,3}$`)

func isValidAircraftDesignator(s string) bool {
	return aircraftDesignatorRe.MatchString(strings.ToUpper(strings.TrimSpace(s)))
}

/* 从 17 段 $FP 布局解析完整计划（全部字段保真入库） */
func parsePlanFromFields(d []string) *FlightPlan {
	return &FlightPlan{
		FlightType:  strings.ToUpper(strings.TrimSpace(d[2])),
		AircraftRaw: strings.TrimSpace(d[3]),
		TAS:         strings.TrimSpace(d[4]),
		Dep:         strings.ToUpper(strings.TrimSpace(d[5])),
		Eobt:        strings.TrimSpace(d[6]),
		Adt:         strings.TrimSpace(d[7]),
		CruiseAlt:   strings.TrimSpace(d[8]),
		Arr:         strings.ToUpper(strings.TrimSpace(d[9])),
		Hrs:         strings.TrimSpace(d[10]),
		Mins:        strings.TrimSpace(d[11]),
		FuelH:       strings.TrimSpace(d[12]),
		FuelM:       strings.TrimSpace(d[13]),
		Alternate:   strings.ToUpper(strings.TrimSpace(d[14])),
		Remarks:     strings.TrimSpace(d[15]),
		Route:       strings.TrimSpace(d[16]),
		Aircraft:    normalizeAircraft(d[3]),
	}
}

/* 机组登录：15 秒内重连则沿用服务器上的计划（锁定状态也保留）；换账号则丢弃 */
func attachPlanOnPilotLogin(c *Client) {
	if c == nil || c.isAtc {
		return
	}
	p := getStoredPlan(c.callsign)
	if p == nil {
		return
	}
	if p.CID != 0 && p.CID != c.cid {
		fpMutex.Lock()
		delete(fpStore, c.callsign)
		fpMutex.Unlock()
		return
	}
	fpMutex.Lock()
	if q, ok := fpStore[c.callsign]; ok {
		q.DeleteAt = time.Time{}
	}
	fpMutex.Unlock()
	applyPlanToClient(c.callsign, p)
}

/* 机组断线：15 秒后删除计划（期间管制员仍能看到），重连会取消删除 */
func schedulePlanCleanup(c *Client) {
	if c == nil || c.isAtc {
		return
	}
	cs, cid := c.callsign, c.cid
	if findClient(cs) != nil {
		return // 已有新连接接管该呼号
	}
	fpMutex.Lock()
	p, ok := fpStore[cs]
	if !ok || p.CID != cid {
		fpMutex.Unlock()
		return
	}
	p.DeleteAt = time.Now()
	fpMutex.Unlock()
	go func() {
		time.Sleep(15 * time.Second)
		fpMutex.Lock()
		defer fpMutex.Unlock()
		q, ok := fpStore[cs]
		if !ok || q.CID != cid || q.DeleteAt.IsZero() {
			return
		}
		if time.Since(q.DeleteAt) < 15*time.Second {
			return
		}
		delete(fpStore, cs)
		logf("飞行计划已删除（断线 15 秒）: %s", cs)
	}()
}

/* ---------------- FSD 会话 ---------------- */

type Session struct {
	conn     net.Conn
	callsign string
	client   *Client
	dead     bool
}

var commands = []string{"@", "%", "$CQ", "$CR", "#TM", "#AA", "#AP", "#DA", "#DP", "$AX", "$AR", "$FP", "$AM", "$!!", "#SB", "$PI", "$PO", "$DI", "$ID", "$ER", "#DL", "'"}

func parsePacket(line string) (cmd string, data []string) {
	for _, c := range commands {
		if strings.HasPrefix(line, c) {
			rest := line[len(c):]
			return c, strings.Split(rest, ":")
		}
	}
	return "", nil
}

func (s *Session) touch() {
	if s.client != nil {
		s.client.touch()
	}
}

func (s *Session) send(line string) {
	s.conn.Write([]byte(line + "\r\n"))
}

func (s *Session) sendError(no int, msg string, fatal bool) {
	s.send(fmt.Sprintf("$ER%s:%s:%03d:%s", config.ServerName, s.callsign, no, msg))
	if fatal {
		s.dead = true
		s.conn.Close()
	}
}

func (s *Session) handleLine(line string) {
	cmd, data := parsePacket(line)
	switch cmd {
	case "#AA":
		s.handleAddAtc(data)
	case "#AP":
		s.handleAddPilot(data)
	case "@":
		s.handlePilotPos(data, line)
	case "%":
		s.handleAtcPos(data, line)
	case "'":
		s.handleVisPoint(data)
	case "#TM":
		s.handleMessage(data, line)
	case "#SB":
		s.handleSquawkBox(data, line)
	case "$AX":
		s.handleMetarQuery(data)
	case "$FP":
		s.handleFlightPlan(data, line)
	case "$AM":
		s.handleFlightPlanAmendment(data, line)
	case "$!!":
		s.handleKill(data)
	case "$CQ":
		s.handleClientQuery(data)
	case "$CR":
		s.handleClientResponse(data)
	case "$PI":
		s.handlePing(data)
	case "$DI", "$ID":
		// VATSIM 式握手，SimpleFSD 兼容客户端直接 #AA/#AP 登录
	case "#DA", "#DP":
	default:
	}
}

/* $CQ 客户端查询：$CQ<from>:<to>:<sub>[:args]，只处理发往本服务器的 */
func (s *Session) handleClientQuery(d []string) {
	if len(d) < 3 {
		return
	}
	from, target, sub := d[0], d[1], d[2]

	// EuroScope 专用频率 @94835：NEWINFO 表示客户端要重发 INFO 行
	if target == "@94835" {
		if sub == "NEWINFO" && s.client != nil {
			s.client.lock.Lock()
			s.client.atis = ""
			s.client.lock.Unlock()
			s.send(fmt.Sprintf("$CQ%s:%s:ATIS", config.ServerName, s.client.callsign))
			logf("ATIS 重置，请求 %s 重发 INFO", s.client.callsign)
		}
		return
	}

	// 管制员向某个机组查询飞行计划（不同客户端的“接牌/获得”实现不同）
	if strings.EqualFold(sub, "FP") && !strings.EqualFold(target, config.ServerName) {
		if s.client != nil && s.client.isAtc {
			cs := strings.ToUpper(target)
			if p := getStoredPlan(cs); p != nil && p.Dep != "" {
				if s.client.selectedRating > 1 {
					lockStoredPlan(cs)
				}
				s.send(p.line(from)) // FP 查询应答必须是完整 $FP 包（EuroScope 按 VATSIM FSD V3 解析）
			}
		}
		return
	}

	if !strings.EqualFold(target, config.ServerName) {
		return // 发给其他客户端/频率的查询不归服务器处理
	}
	switch sub {
	case "CAPS":
		// 能力协商：客户端连上后最先发的就是它，必须回应，否则标准客户端会认为服务器不兼容
		if s.client != nil && s.client.isAtc {
			s.send(fmt.Sprintf("$CR%s:%s:CAPS:ATCINFO=1:SECPOS=1:FASTPOS=1:OBSPILOT=1", config.ServerName, from))
		} else {
			s.send(fmt.Sprintf("$CR%s:%s:CAPS:VERSION=1:ATCINFO=1:MODELDESC=1:ACCONFIG=1:VISUPDATE=1", config.ServerName, from))
		}
	case "ATC":
		// 询问某席位是否在线：$CQ<from>:SERVER:ATC:<callsign>
		who := from
		if len(d) > 3 && d[3] != "" {
			who = strings.ToUpper(d[3])
		}
		y := "N"
		if findClient(who) != nil {
			y = "Y"
		}
		s.send(fmt.Sprintf("$CR%s:%s:ATC:%s:%s", config.ServerName, from, y, who))
	case "IP":
		s.send(fmt.Sprintf("$CR%s:%s:IP:%s", config.ServerName, from, strings.Split(s.conn.RemoteAddr().String(), ":")[0]))
	case "FP":
		if len(d) > 3 {
			cs := strings.ToUpper(d[3])
			p := getStoredPlan(cs)
			if p == nil {
				// 退回在线客户端的字段（例如服务器刚重启）
				if c := findClient(cs); c != nil && !c.isAtc && c.fpDep != "" {
					p = &FlightPlan{Callsign: cs, Dep: c.fpDep, Arr: c.fpArr, Route: c.fpRoute, Aircraft: c.fpAircraft}
				}
			}
			if p != nil && p.Dep != "" {
				// 管制员接牌：立即锁定该计划
				if s.client != nil && s.client.isAtc && s.client.selectedRating > 1 {
					lockStoredPlan(cs)
					logf("管制 %s 接牌锁定: %s", s.client.callsign, cs)
				}
				s.send(p.line(from)) // FP 查询应答必须是完整 $FP 包（EuroScope 按 VATSIM FSD V3 解析）
			}
		}
	}
	logf("查询: %s → %s %s", from, target, sub)
}

/*
$CR 客户端响应：ATIS 上报（EuroScope 的 INFO line）

	$CR<呼号>:SERVER:ATIS:T:<一行 INFO 文本>  —— 每条 INFO 一行，多次发送
	$CR<呼号>:SERVER:ATIS:Z:<四位 logoff>    —— 登出时间（忽略但接受）
*/
func (s *Session) handleClientResponse(d []string) {
	if s.client == nil || len(d) < 5 {
		return
	}
	if !strings.EqualFold(d[1], config.ServerName) || !strings.EqualFold(d[2], "ATIS") {
		return
	}
	kind := strings.ToUpper(d[3])
	text := strings.Join(d[4:], ":")
	if kind == "T" && text != "" {
		s.client.lock.Lock()
		// 同名 INFO 行去重（客户端可能重发）
		lines := []string{}
		for _, ln := range strings.Split(s.client.atis, "\n") {
			if ln != "" && ln != text {
				lines = append(lines, ln)
			}
		}
		lines = append(lines, text)
		s.client.atis = strings.Join(lines, "\n")
		s.client.lock.Unlock()
		logf("ATIS 记录: %s → %s", s.client.callsign, text)
	}
}

/* $PI Ping → $PO Pong（格式：$PO<服务器>:<呼号>[:负载]） */
func (s *Session) handlePing(d []string) {
	to := ""
	if len(d) > 0 {
		to = d[0]
	}
	if s.client != nil {
		to = s.client.callsign
	}
	if len(d) > 2 && d[2] != "" {
		s.send(fmt.Sprintf("$PO%s:%s:%s", config.ServerName, to, strings.Join(d[2:], ":")))
		return
	}
	s.send(fmt.Sprintf("$PO%s:%s", config.ServerName, to))
}

func (s *Session) serverTo(data []string) string {
	if len(data) > 1 {
		return data[1]
	}
	return config.ServerName
}

/* ---------------- 登录处理 ---------------- */

func facilityOf(callsign string) (suffix string, facility int, ok bool) {
	idx := strings.LastIndex(callsign, "_")
	if idx == -1 {
		return "", PilotFacility, true // 无后缀 = 飞行员
	}
	suffix = callsign[idx+1:]
	fac, exist := suffixFacility[suffix]
	if !exist {
		return "", 0, false
	}
	return suffix, fac, true
}

func (s *Session) handleAddAtc(d []string) {
	if len(d) < 11 {
		s.sendError(402, "参数不足", true)
		return
	}
	callsign, realName := strings.ToUpper(d[0]), d[2]
	cid := toInt2(d[3])
	password, reqRating := d[4], toInt2(d[5])
	logf("ATC 登录尝试: %s (CID %d) 所选权限=%d 密码长度=%d", callsign, cid, reqRating, len(password))
	lat, lon := toFloat2(d[9]), toFloat2(d[10])

	suffix, _, ok := facilityOf(callsign)
	// 管制呼号必须形如 ZBAA_TWR：没有下划线/后缀的呼号一律拒绝（否则可绕过席位等级校验）
	if !ok || suffix == "" {
		logf("  拒绝: 呼号格式非法 %s", callsign)
		s.sendError(401, "管制呼号必须形如 ZBAA_TWR（含 DEL/GND/TWR/APP/CTR/FSS 后缀）", true)
		return
	}
	if _, known := suffixLevel[suffix]; !known {
		s.sendError(401, "未知的席位后缀: "+suffix, true)
		return
	}

	users := loadUsers()
	var user *User
	for i := range users {
		if users[i].CID == cid {
			user = &users[i]
			break
		}
	}
	authStart := time.Now()
	if user == nil || !verifyPassword(user.CID, password, user.Password) {
		logf("  拒绝: CID/密码错误 %s (CID %d) 耗时 %dms", callsign, cid, time.Since(authStart).Milliseconds())
		s.sendError(402, "CID 或密码错误", false)
		return
	}
	logf("  校验通过: %s 耗时 %dms", callsign, time.Since(authStart).Milliseconds())
	if user.Rating < 0 {
		s.sendError(403, "账号已被封禁（STS），无法连接", true)
		return
	}
	if reqRating > user.Rating {
		logf("  拒绝: 所选权限 %d > 账号权限 %d (%s)", reqRating, user.Rating, callsign)
		s.sendError(403, "所选权限超出你的账号权限", true)
		return
	}
	if user.Rating < 1 {
		s.sendError(403, "账号权限不足，无法以管制身份登录", true)
		return
	}
	// 核心校验：登录时选择的权限必须 ≥ 呼号后缀对应的席位等级
	if level := suffixLevel[suffix]; reqRating < level {
		logf("  拒绝: 席位 %s 需 %d 级，所选 %d", suffix, level, reqRating)
		s.sendError(403, fmt.Sprintf("呼号 %s 需要 %d 级权限，你选择了 %d", callsign, level, reqRating), true)
		return
	}

	registerClient(s, callsign, cid, user, true, realName, lat, lon, reqRating)
	// 向其他客户端广播上线：保留完整字段（客户端需要 lat/lon 定位），密码位清空
	atcFields := make([]string, len(d))
	copy(atcFields, d)
	if len(atcFields) > 4 {
		atcFields[4] = ""
	}
	broadcast("#AA"+strings.Join(atcFields, ":"), s.client, false)
	s.sendMOTD()
	// 登录后主动向客户端索取 INFO 行（EuroScope 收到此查询才会回 $CR ATIS:T）
	s.send(fmt.Sprintf("$CQ%s:%s:ATIS", config.ServerName, callsign))
	// 管制员上线即拿到服务器上现存的全部飞行计划
	sendAllPlansTo(s.client)
	logf("ATC 上线: %s (CID %d) %s", callsign, cid, suffix)
}

func (s *Session) handleAddPilot(d []string) {
	if len(d) < 8 {
		s.sendError(402, "参数不足", true)
		return
	}
	callsign := strings.ToUpper(d[0])
	// 管制呼号（带席位后缀）不允许以机组身份登录，避免绕过席位权限校验
	if idx := strings.LastIndex(callsign, "_"); idx != -1 {
		if _, isAtcSuffix := suffixLevel[callsign[idx+1:]]; isAtcSuffix {
			logf("  拒绝: %s 是管制呼号，不能以机组登录", callsign)
			s.sendError(403, "该呼号是管制席位，请以管制身份登录", true)
			return
		}
	}
	cid := toInt2(d[2])
	password, reqRating := d[3], toInt2(d[4])
	simTypeRaw := 0
	if len(d) > 6 {
		simTypeRaw = toInt2(d[6])
	}
	logf("机组登录尝试: %s (CID %d) 密码长度=%d 客户端=%d", callsign, cid, len(password), simTypeRaw)
	realName := d[7]

	if reqRating != 1 {
		s.sendError(403, "机组只能以基础权限登录（OBS 观察权限不能担任机组）", true)
		return
	}

	users := loadUsers()
	var user *User
	for i := range users {
		if users[i].CID == cid {
			user = &users[i]
			break
		}
	}
	authStart := time.Now()
	if user == nil || !verifyPassword(user.CID, password, user.Password) {
		logf("  拒绝: CID/密码错误 %s (CID %d) 耗时 %dms", callsign, cid, time.Since(authStart).Milliseconds())
		s.sendError(402, "CID 或密码错误", false)
		return
	}
	logf("  校验通过: %s 耗时 %dms", callsign, time.Since(authStart).Milliseconds())
	if user.Rating < 0 {
		logf("  拒绝: 账号封禁 %s", callsign)
		s.sendError(403, "账号已被封禁（STS），无法连接", true)
		return
	}

	registerClient(s, callsign, cid, user, false, realName, 0, 0, reqRating)
	if s.client != nil {
		s.client.simType = simTypeRaw
		attachPlanOnPilotLogin(s.client)
	}
	pilotFields := make([]string, len(d))
	copy(pilotFields, d)
	if len(pilotFields) > 3 {
		pilotFields[3] = "" // 密码位清空
	}
	broadcast("#AP"+strings.Join(pilotFields, ":"), s.client, false)
	s.sendMOTD()
	logf("Pilot 上线: %s (CID %d) %s", callsign, cid, realName)
}

func protocolFrom(d string) int {
	return toInt2(d)
}

func registerClient(s *Session, callsign string, cid int, user *User, isAtc bool, realName string, lat, lon float64, selRating int) {
	sessionLock.Lock()
	defer sessionLock.Unlock()
	s.callsign = callsign
	s.client = &Client{
		conn: s.conn, callsign: callsign, cid: cid, username: user.Username,
		rating: user.Rating, adminPerms: user.AdminPerms, isAtc: isAtc,
		selectedRating: selRating,
		realName:       realName, lat: lat, lon: lon, logonAt: time.Now(), lastSeen: time.Now(),
	}
	addClient(s.client)
}

/* MOTD：登录成功后逐行以 #TM SERVER 发给客户端（与 SimpleFSD 一致） */
func (s *Session) sendMOTD() {
	if s.client == nil {
		return
	}
	for _, m := range config.MOTD {
		if m == "" {
			continue
		}
		s.send(fmt.Sprintf("#TM%s:%s:%s", config.ServerName, s.callsign, m))
	}
}

/* #SB：客户端间交流包，原样转发给所有人 */
func (s *Session) handleSquawkBox(data []string, line string) {
	if s.client == nil {
		return
	}
	broadcast(line, s.client, false)
}

/* ---------------- 位置 / 视程点 ---------------- */

func (s *Session) handlePilotPos(d []string, raw string) {
	if s.client == nil {
		return
	}
	if len(d) > 8 {
		s.client.squawk = d[2]
		s.client.lat = toFloat2(d[4])
		s.client.lon = toFloat2(d[5])
		s.client.alt = toInt2(d[6])
		s.client.gs = toInt2(d[7])
		// swift/vPilot 的 pbh 位域：bit1=地面标志，bit2 起 10 位航向（heading*1024/360）
		pbh := toInt2(d[8])
		if pbh > 0 {
			hdg := (pbh >> 2) & 0x3FF
			heading := int(math.Round(float64(hdg) * 360.0 / 1024.0))
			if heading >= 360 {
				heading -= 360
			}
			s.client.heading = heading
			s.client.onGround = ((pbh >> 1) & 1) == 1
		}
		// d[9] 是压高与真高的差值，压高 = 真高 + 差值
		if len(d) > 9 {
			s.client.pressureAlt = s.client.alt + toInt2(d[9])
		}
		s.client.addSample()
	}
	broadcast(raw, s.client, false)
}

func (s *Session) handleAtcPos(d []string, raw string) {
	if s.client == nil {
		return
	}
	if len(d) > 7 {
		// 席位校验：% 包的席位编号必须与呼号后缀对应，不一致直接踢下线
		facNum := toInt2(d[2])
		if idx := strings.LastIndex(s.client.callsign, "_"); idx != -1 {
			if want, ok := suffixWireFac[s.client.callsign[idx+1:]]; ok && facNum != want {
				s.sendError(401, fmt.Sprintf("席位与呼号不符（%s 应为 %d，收到 %d），已断开", s.client.callsign, want, facNum), true)
				return
			}
		}
		freq := toInt2(d[1])
		if freq > 0 && freq < 100000 {
			freq += 100000 // 标准：实际频率 = 数值 + 100000 kHz
		}
		s.client.freq = freq
		s.client.facility = 1 << facNum
		s.client.visual = toFloat2(d[3])
		s.client.lat = toFloat2(d[5])
		s.client.lon = toFloat2(d[6])
	}
	broadcast(raw, s.client, false)
}

func (s *Session) handleVisPoint(d []string) {
	if s.client == nil || len(d) < 4 {
		return
	}
	s.client.visual = toFloat2(d[1])
	s.client.lat = toFloat2(d[2])
	s.client.lon = toFloat2(d[3])
}

/* ---------------- 消息 ---------------- */

func (s *Session) handleMessage(d []string, raw string) {
	if s.client == nil || len(d) < 3 {
		return
	}
	target := d[1]
	text := strings.Join(d[2:], ":")

	if strings.HasPrefix(target, "@") {
		// 频率消息：发给同频率的客户端
		freq := toInt2(strings.TrimPrefix(target, "@"))
		regLock.Lock()
		for c := range clients {
			if c != s.client && !c.dead && c.freq == freq {
				go c.send(raw)
			}
		}
		regLock.Unlock()
		return
	}
	if strings.HasPrefix(target, "*") {
		// 全体广播（仅 SUP/ADM 或管理权限）
		if s.client.rating >= SUP || (s.client.adminPerms&16) != 0 {
			broadcast(raw, s.client, false)
		}
		return
	}
	// 私信：对方看到的发送者称呼为 (CID)
	sender := fmt.Sprintf("(%04d)", s.client.cid)
	if c := findClient(target); c != nil {
		c.send(fmt.Sprintf("#TM%s:%s:%s", sender, c.callsign, text))
	} else {
		s.send(fmt.Sprintf("$ER%s:%s:404:%s 不在线", config.ServerName, s.callsign, target))
	}
}

/* ---------------- 飞行计划 ---------------- */

/* $FP 飞行计划：data[3]=机型(H/A320/L) data[5]=起飞机场 data[9]=目的地 末字段=航路（与 SimpleFSD 一致） */
func (s *Session) handleFlightPlan(d []string, raw string) {
	s.handlePlanSubmit("$FP", d, d)
}

/*
$AM 飞行计划修订（EuroScope 修改计划用此命令，18 段：比 $FP 多一个"计划呼号"字段）

	$AM<发起者>:<接收方>:<计划呼号>:<规则>:<设备串>:<速度>:<离场>:...:<航路>
*/
func (s *Session) handleFlightPlanAmendment(d []string, raw string) {
	if len(d) < 18 {
		s.sendError(402, "计划修订字段不足", false)
		return
	}
	// 转成 $FP 的 17 段布局复用同一套校验/存储/同步逻辑
	fp := make([]string, 0, 17)
	fp = append(fp, d[2], d[1])
	fp = append(fp, d[3:]...)
	s.handlePlanSubmit("$AM", d, fp)
}

/* 原始计划包广播给所有管制员：接收方改为 *A（全体管制，VATSIM 惯例，EuroScope 依赖此别名） */
func relayPlanRaw(cmd string, d []string, sender *Client) {
	if len(d) < 3 {
		return
	}
	broadcast(cmd+d[0]+":*A:"+strings.Join(d[2:], ":"), sender, true)
}

/* $FP / $AM 共用提交逻辑：校验呼号与锁定状态 → 入库 → 原始包(*A)广播给管制员 → 完整计划回发机组端 */
func (s *Session) handlePlanSubmit(relayCmd string, relayD []string, planD []string) {
	if s.client == nil {
		return
	}
	if len(planD) < 17 {
		s.sendError(402, "飞行计划字段不足", false)
		return
	}
	cs := strings.ToUpper(strings.TrimSpace(planD[0]))

	// 管制员（S1 及以上，OBS 不算）可以提交/修改机组计划，修改即锁定
	if s.client.isAtc {
		if s.client.selectedRating <= 1 {
			s.sendError(403, "观察员不能操作飞行计划，已断开", true)
			return
		}
		old := getStoredPlan(cs)
		plan := parsePlanFromFields(planD)
		plan.Callsign = cs
		plan.Locked = true
		if old != nil {
			plan.CID = old.CID
			plan.FirstAt = old.FirstAt
		}
		if !isValidAircraftDesignator(plan.Aircraft) {
			if old != nil && isValidAircraftDesignator(old.Aircraft) {
				// 管制端自动修订带回的非法机型：保留原有效机型，其余字段照常应用
				logf("忽略管制修订中的非法机型: %s %q（来自 %s），保留 %q", cs, plan.Aircraft, s.client.callsign, old.Aircraft)
				plan.Aircraft, plan.AircraftRaw = old.Aircraft, old.AircraftRaw
			} else {
				logf("拒绝管制修订中的非法机型: %s %q（来自 %s）", cs, plan.Aircraft, s.client.callsign)
				s.sendError(402, "机型代码不合法，已拒绝", false)
				return
			}
		}
		if plan.FirstAt.IsZero() {
			plan.FirstAt = time.Now()
		}
		saveStoredPlan(plan)
		applyPlanToClient(cs, plan)
		relayPlanRaw(relayCmd, relayD, s.client) // 其它管制端同步
		if c := findClient(cs); c != nil && !c.isAtc {
			c.send(plan.line(c.callsign)) // 机组端同步
		}
		logf("管制 %s 提交/修订飞行计划: %s %s→%s %s", s.client.callsign, cs, plan.Dep, plan.Arr, plan.Aircraft)
		return
	}

	// 机组：计划呼号必须与登录呼号一致，否则直接打回
	if cs != s.client.callsign {
		s.sendError(403, "飞行计划呼号与登录呼号不一致，已拒绝", false)
		logf("拒绝飞行计划: 登录 %s 提交 %s", s.client.callsign, cs)
		return
	}

	existing := getStoredPlan(cs)
	if existing != nil {
		if existing.Locked {
			s.sendError(403, "飞行计划已锁定，请联系管制员或断线 30 秒后重连", false)
			return
		}
		// 首次提交后满 15 分钟 → 自动锁定
		if !existing.FirstAt.IsZero() && time.Since(existing.FirstAt) >= 15*time.Minute {
			lockStoredPlan(cs)
			s.sendError(403, "飞行计划已锁定（提交满 15 分钟），请联系管制员或断线 30 秒后重连", false)
			return
		}
	}

	plan := parsePlanFromFields(planD)
	plan.Callsign = cs
	plan.CID = s.client.cid
	if existing != nil && !existing.FirstAt.IsZero() {
		plan.FirstAt = existing.FirstAt
	} else {
		plan.FirstAt = time.Now()
	}
	saveStoredPlan(plan)
	applyPlanToClient(cs, plan)
	relayPlanRaw(relayCmd, relayD, s.client)
	logf("飞行计划: %s %s→%s %s", cs, plan.Dep, plan.Arr, plan.Aircraft)
}

func (s *Session) handleKill(d []string) {
	if s.client == nil || len(d) < 3 {
		return
	}
	// 仅 SUP/ADM 或持有踢出权限的管理员
	allowed := s.client.rating >= SUP || (s.client.adminPerms&32) != 0
	if !allowed {
		s.sendError(403, "没有踢出客户端的权限", false)
		return
	}
	target := d[1]
	reason := strings.Join(d[2:], ":")
	if c := findClient(target); c != nil {
		c.send(fmt.Sprintf("$!!%s:%s:%s", config.ServerName, c.callsign, reason))
		c.dead = true
		c.conn.Close()
		logf("踢出客户端: %s（原因: %s）", target, reason)
	}
}

/* ---------------- METAR ---------------- */

type metarEntry struct {
	at   time.Time
	text []string
}

var metarCache = map[string]metarEntry{}

func (s *Session) handleMetarQuery(d []string) {
	if s.client == nil || len(d) < 4 {
		return
	}
	icao := strings.ToUpper(strings.TrimSpace(d[3]))
	if e, ok := metarCache[icao]; ok && time.Since(e.at) < 5*time.Minute {
		for _, line := range e.text {
			s.send(fmt.Sprintf("$AR%s:%s:%s", config.ServerName, s.callsign, line))
		}
		return
	}
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Get(fmt.Sprintf(config.MetarURL, icao))
	if err != nil {
		s.send(fmt.Sprintf("$ER%s:%s:999:无法获取 METAR", config.ServerName, s.callsign))
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	text := strings.TrimSpace(string(raw))
	if text == "" || strings.Contains(text, "No METAR found") {
		s.send(fmt.Sprintf("$ER%s:%s:999:%s 暂无 METAR", config.ServerName, s.callsign, icao))
		return
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	for i := range lines {
		lines[i] = strings.TrimRight(lines[i], "\r")
	}
	metarCache[icao] = metarEntry{time.Now(), lines}
	for _, line := range lines {
		s.send(fmt.Sprintf("$AR%s:%s:%s", config.ServerName, s.callsign, line))
	}
}

/* ---------------- 连接处理 ---------------- */

func (s *Session) removeAndBroadcast() {
	if s.client == nil {
		return
	}
	cmd := "#DP"
	if s.client.isAtc {
		cmd = "#DA"
	}
	broadcast(fmt.Sprintf("%s%s:SERVER", cmd, s.client.callsign), s.client, false)
}

func (s *Session) handle(conn net.Conn) {
	defer func() {
		if r := recover(); r != nil {
			logf("会话异常: %v", r)
		}
		s.removeAndBroadcast()
		removeClient(s.client)
		schedulePlanCleanup(s.client)
		conn.Close()
	}()

	s.conn = conn
	logf("新连接: %s", conn.RemoteAddr())
	scanner := bufio.NewScanner(conn)
	scanner.Split(bufio.ScanLines)
	scanner.Buffer(make([]byte, 4096), 4096)
	for scanner.Scan() {
		s.touch()
		line := strings.TrimRight(scanner.Text(), "\r")
		if line == "" {
			continue
		}
		if s.client == nil {
			s.handleLine(line) // 未登录：串行处理
		} else {
			go s.handleLine(line)
		}
		if s.dead {
			break
		}
	}
}

/* ---------------- 日志 ---------------- */

func logf(format string, args ...any) {
	fmt.Printf("[%s] %s\n", bjNow().Format("15:04:05"), fmt.Sprintf(format, args...))
}

/* ---------------- 数字解析辅助（避免依赖 strconv） ---------------- */

func toInt2(s2 string) int {
	n, neg := 0, false
	for i, c := range s2 {
		if i == 0 && c == '-' {
			neg = true
			continue
		}
		if c < '0' || c > '9' {
			return 0
		}
		n = n*10 + int(c-'0')
	}
	if neg {
		n = -n
	}
	return n
}

func toFloat2(s2 string) float64 {
	if s2 == "" {
		return 0
	}
	neg := false
	i := 0
	if s2[0] == '-' || s2[0] == '+' {
		neg = s2[0] == '-'
		i = 1
	}
	num, frac := 0.0, 0.0
	dot := false
	div := 1.0
	for ; i < len(s2); i++ {
		c := s2[i]
		if c == '.' {
			if dot {
				return 0
			}
			dot = true
			continue
		}
		if c < '0' || c > '9' {
			return 0
		}
		if dot {
			div /= 10
			frac += float64(c-'0') * div
		} else {
			num = num*10 + float64(c-'0')
		}
	}
	v := num + frac
	if neg {
		v = -v
	}
	return v
}

/* ---------------- HTTP 管理接口（供网站后端调用） ---------------- */

/* 模拟器类型 → 客户端名称（FSD9 文档） */
func simTypeName(id int) string {
	switch id {
	case 1:
		return "MSFS95"
	case 2:
		return "MSFS98"
	case 3:
		return "MSCFS"
	case 4:
		return "MSFS2000"
	case 5:
		return "MSCFS2"
	case 6:
		return "MSFS2002"
	case 7:
		return "MSCFS3"
	case 8:
		return "MSFS2004"
	case 9:
		return "FSX"
	case 10:
		return "MSFS2020"
	case 11:
		return "MSFS2024"
	case 12:
		return "X-Plane 8"
	case 13:
		return "X-Plane 9"
	case 14:
		return "X-Plane 10"
	case 15:
		return "X-Plane 11"
	case 16:
		return "X-Plane 12"
	case 17:
		return "P3D v1"
	case 18:
		return "P3D v2"
	case 19:
		return "P3D v3"
	case 20:
		return "P3D v4"
	case 21:
		return "P3D v5"
	case 22:
		return "FlightGear"
	}
	return "未知"
}

type OnlineClient struct {
	Callsign    string      `json:"callsign"`
	CID         int         `json:"cid"`
	Type        string      `json:"type"`
	Lat         float64     `json:"lat"`
	Lon         float64     `json:"lon"`
	Alt         int         `json:"alt"`
	GS          int         `json:"gs"`
	Freq        int         `json:"freq"`
	Logon       string      `json:"logon"`
	Dep         string      `json:"dep"`
	Arr         string      `json:"arr"`
	Aircraft    string      `json:"aircraft"`
	Route       string      `json:"route"`
	Rating      int         `json:"rating"`
	Squawk      string      `json:"squawk"`
	Heading     int         `json:"heading"`
	RealName    string      `json:"realName"`
	Atis        string      `json:"atis"`
	Remarks     string      `json:"remarks"`
	Samples     []posSample `json:"samples"`
	SimType     int         `json:"simType"`
	Client      string      `json:"client"`
	PressureAlt int         `json:"pressureAlt"`
	OnGround    bool        `json:"onGround"`
	Alternate   string      `json:"alternate"`
}

func startHTTP() {
	mux := http.NewServeMux()

	mux.HandleFunc("/online", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-FSD-Secret") != config.HTTPSecret {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		all := allClients()
		pilots := []OnlineClient{}
		atc := []OnlineClient{}
		for _, c := range all {
			oc := OnlineClient{
				Callsign: c.callsign, CID: c.cid,
				Type: map[bool]string{true: "atc", false: "pilot"}[c.isAtc],
				Lat:  c.lat, Lon: c.lon, Alt: c.alt, GS: c.gs, Freq: c.freq,
				Logon: c.logonAt.In(bjLocation).Format("2006-01-02 15:04:05"),
				Dep:   c.fpDep, Arr: c.fpArr, Aircraft: c.fpAircraft, Route: c.fpRoute,
				Rating: c.selectedRating, Squawk: c.squawk, Heading: c.heading,
				RealName: c.realName, Atis: c.atis, Remarks: c.remarks, Samples: c.samples,
				SimType: c.simType, Client: simTypeName(c.simType), PressureAlt: c.pressureAlt,
				OnGround: c.onGround, Alternate: c.fpAlternate,
			}
			if c.isAtc {
				atc = append(atc, oc)
			} else {
				pilots = append(pilots, oc)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{
			"pilots": pilots, "atc": atc,
			"updatedAt": bjNow().Format("2006-01-02 15:04:05"),
		})
	})

	mux.HandleFunc("/kill", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-FSD-Secret") != config.HTTPSecret {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		var body struct {
			Callsign string `json:"callsign"`
			Reason   string `json:"reason"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		if c := findClient(body.Callsign); c != nil {
			c.send(fmt.Sprintf("$!!%s:%s:%s", config.ServerName, c.callsign, body.Reason))
			c.dead = true
			c.conn.Close()
			logf("网站踢出客户端: %s（原因: %s）", body.Callsign, body.Reason)
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"ok": true})
	})

	mux.HandleFunc("/message", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-FSD-Secret") != config.HTTPSecret {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		var body struct {
			Target string `json:"target"`
			From   int    `json:"from"`
			Text   string `json:"text"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		if c := findClient(body.Target); c != nil {
			sender := fmt.Sprintf("(%04d)", body.From)
			c.send(fmt.Sprintf("#TM%s:%s:%s", sender, c.callsign, body.Text))
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"ok": true})
	})

	/* 网站提交飞行计划：POST /fp，JSON 与 $FP 字段对应；规则同机组提交（呼号校验/15 分钟锁定） */
	mux.HandleFunc("/fp", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-FSD-Secret") != config.HTTPSecret {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		var body struct {
			CID        int               `json:"cid"`
			Callsign   string            `json:"callsign"`
			FlightType string            `json:"flightType"`
			Aircraft   string            `json:"aircraft"`
			Wake       string            `json:"wake"`
			Equip      string            `json:"equip"`
			SSR        string            `json:"ssr"`
			Dep        string            `json:"dep"`
			Eobt       string            `json:"eobt"`
			CruiseAlt  string            `json:"cruiseAlt"`
			TAS        string            `json:"tas"`
			Arr        string            `json:"arr"`
			Alternate  string            `json:"alternate"`
			EET        string            `json:"eet"`
			Fuel       string            `json:"fuel"`
			Route      string            `json:"route"`
			Items      map[string]string `json:"items"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		fail := func(msg string) {
			json.NewEncoder(w).Encode(map[string]any{"ok": false, "message": msg})
		}
		cs := strings.ToUpper(strings.TrimSpace(body.Callsign))
		if cs == "" || strings.TrimSpace(body.Dep) == "" || strings.TrimSpace(body.Arr) == "" || strings.TrimSpace(body.Aircraft) == "" {
			fail("呼号、飞机类型、离场机场和到达机场为必填项")
			return
		}
		// 呼号占用检查：该呼号已由其他账号连线使用时拒绝，防止覆盖他人计划
		if c := findClient(cs); c != nil && c.cid != body.CID {
			fail("呼号 " + cs + " 已由其他账号连线使用，不能覆盖其飞行计划")
			return
		}
		existing := getStoredPlan(cs)
		if existing != nil {
			if existing.Locked {
				fail("飞行计划已锁定，请联系管制员或断线 30 秒后重连")
				return
			}
			// 首次提交后满 15 分钟 → 自动锁定（与机组客户端提交一致）
			if !existing.FirstAt.IsZero() && time.Since(existing.FirstAt) >= 15*time.Minute {
				lockStoredPlan(cs)
				fail("飞行计划已锁定（提交满 15 分钟），请联系管制员或断线 30 秒后重连")
				return
			}
		}
		// 机型设备串：ICAO（type/wake-equip/ssr）或 FAA（wake/type/后缀）
		typ := strings.ToUpper(strings.TrimSpace(body.Aircraft))
		wake := strings.ToUpper(strings.TrimSpace(body.Wake))
		equip := strings.ToUpper(strings.TrimSpace(body.Equip))
		ssr := strings.ToUpper(strings.TrimSpace(body.SSR))
		var aircraftRaw string
		if len(equip) == 1 && wake != "" {
			aircraftRaw = wake + "/" + typ + "/" + equip // FAA：H/A320/L
		} else if len(equip) == 1 {
			aircraftRaw = typ + "/" + equip // FAA：A320/L
		} else {
			mid := wake
			if equip != "" {
				if mid != "" {
					mid += "-"
				}
				mid += equip
			}
			aircraftRaw = typ
			if mid != "" {
				aircraftRaw += "/" + mid
			}
			if ssr != "" {
				aircraftRaw += "/" + ssr
			}
		}
		// HHMM（可带冒号）→ 小时/分钟
		splitHM := func(v string) (string, string) {
			v = strings.ReplaceAll(strings.TrimSpace(v), ":", "")
			if len(v) != 4 {
				return "", ""
			}
			for _, ch := range v {
				if ch < '0' || ch > '9' {
					return "", ""
				}
			}
			return fmt.Sprintf("%d", toInt2(v[:2])), fmt.Sprintf("%d", toInt2(v[2:]))
		}
		eetH, eetM := splitHM(body.EET)
		fuelH, fuelM := splitHM(body.Fuel)
		// ICAO FPL 附加信息（field 18）按固定顺序拼进备注
		order := []string{"PBN", "NAV", "DAT", "SUR", "DOF", "REG", "SEL", "CODE", "RVR", "OPR", "PER", "RALT", "TALT", "ORGN", "COM", "EET", "RMK"}
		parts := []string{}
		for _, k := range order {
			if v := strings.TrimSpace(body.Items[k]); v != "" {
				parts = append(parts, k+"/"+v)
			}
		}
		remarks := strings.Join(parts, " ")
		ft := strings.ToUpper(strings.TrimSpace(body.FlightType))
		if ft == "" {
			ft = "I"
		}
		plan := &FlightPlan{
			Callsign: cs, CID: body.CID,
			FlightType:  ft,
			Aircraft:    normalizeAircraft(aircraftRaw),
			AircraftRaw: aircraftRaw,
			TAS:         strings.TrimSpace(body.TAS),
			Dep:         strings.ToUpper(strings.TrimSpace(body.Dep)),
			Eobt:        strings.ReplaceAll(strings.TrimSpace(body.Eobt), ":", ""),
			CruiseAlt:   strings.TrimSpace(body.CruiseAlt),
			Arr:         strings.ToUpper(strings.TrimSpace(body.Arr)),
			Hrs:         eetH, Mins: eetM, FuelH: fuelH, FuelM: fuelM,
			Alternate: strings.ToUpper(strings.TrimSpace(body.Alternate)),
			Route:     strings.TrimSpace(body.Route),
			Remarks:   remarks,
		}
		if existing != nil && !existing.FirstAt.IsZero() {
			plan.FirstAt = existing.FirstAt
		} else {
			plan.FirstAt = time.Now()
		}
		saveStoredPlan(plan)
		applyPlanToClient(cs, plan)
		// 全字段 17 段广播给所有管制员（接收方 *A）
		broadcast(fmt.Sprintf("$FP%s:*A:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s",
			cs, ft, aircraftRaw, plan.TAS, plan.Dep, plan.Eobt, plan.Adt, plan.CruiseAlt,
			plan.Arr, plan.Hrs, plan.Mins, plan.FuelH, plan.FuelM, plan.Alternate, plan.Remarks, plan.Route), nil, true)
		logf("网站提交飞行计划: %s %s→%s %s (CID %d)", cs, plan.Dep, plan.Arr, plan.Aircraft, body.CID)
		json.NewEncoder(w).Encode(map[string]any{"ok": true, "aircraft": plan.Aircraft, "remarks": plan.Remarks})
	})

	/* 飞行计划管理：GET /plans 列出服务器上全部计划（online=机组在线=进行中） */
	mux.HandleFunc("/plans", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-FSD-Secret") != config.HTTPSecret {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		fpMutex.Lock()
		list := make([]map[string]any, 0, len(fpStore))
		for cs, p := range fpStore {
			online := false
			logon := ""
			if c := findClient(cs); c != nil && !c.isAtc && !c.dead {
				online = true
				logon = c.logonAt.In(bjLocation).Format("2006-01-02 15:04:05")
			}
			list = append(list, map[string]any{
				"callsign": cs, "cid": p.CID, "rules": p.FlightType,
				"aircraft": p.Aircraft, "aircraftRaw": p.AircraftRaw,
				"dep": p.Dep, "arr": p.Arr, "alternate": p.Alternate,
				"route": p.Route, "remarks": p.Remarks,
				"eobt": p.Eobt, "cruiseAlt": p.CruiseAlt, "tas": p.TAS,
				"locked": p.Locked, "online": online, "logon": logon,
				"firstAt": p.FirstAt.In(bjLocation).Format("2006-01-02 15:04:05"),
			})
		}
		fpMutex.Unlock()
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"plans": list})
	})

	/* 飞行计划管理：POST /plans/delete {callsign}，管理员删除后机组端计划同步消失 */
	mux.HandleFunc("/plans/delete", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-FSD-Secret") != config.HTTPSecret {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		var body struct {
			Callsign string `json:"callsign"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		cs := strings.ToUpper(strings.TrimSpace(body.Callsign))
		w.Header().Set("Content-Type", "application/json")
		fpMutex.Lock()
		_, ok := fpStore[cs]
		if ok {
			delete(fpStore, cs)
		}
		fpMutex.Unlock()
		if !ok {
			json.NewEncoder(w).Encode(map[string]any{"ok": false, "message": "飞行计划不存在或已被删除"})
			return
		}
		// 在线机组：清除客户端侧计划字段并私信通知
		if c := findClient(cs); c != nil && !c.isAtc {
			c.lock.Lock()
			c.fpAircraft, c.fpDep, c.fpArr, c.fpRoute, c.fpAlternate, c.remarks = "", "", "", "", "", ""
			c.lock.Unlock()
			c.send(fmt.Sprintf("#TM%s:%s:%s", config.ServerName, c.callsign, "你的飞行计划已被管理员删除，请重新提交"))
		}
		logf("管理员删除飞行计划: %s", cs)
		json.NewEncoder(w).Encode(map[string]any{"ok": true})
	})

	var httpSrv = &http.Server{Addr: config.HTTPPort, Handler: mux}
	logf("HTTP 管理接口: http://%s", config.HTTPPort)
	go httpSrv.ListenAndServe()
}

/* ---------------- 主入口 ---------------- */

/* 服务器心跳：#DL<服务器名>:<呼号>，同时清理长时间无数据的连接 */
func heartbeatLoop() {
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for range tick.C {
		regLock.Lock()
		snapshot := make([]*Client, 0, len(clients))
		for c := range clients {
			snapshot = append(snapshot, c)
		}
		regLock.Unlock()

		for _, c := range snapshot {
			if c.dead {
				continue
			}
			// 超过 300 秒没有任何数据 → 视为断线，清理掉（客户端正常会持续发位置/心跳）
			if idle := c.idleSeconds(); idle > 300 {
				logf("客户端超时下线: %s（%.0fs 无数据）", c.callsign, idle)
				c.dead = true
				c.conn.Close()
				continue
			}
			c.send(fmt.Sprintf("#DL%s:%s", config.ServerName, c.callsign))
		}
	}
}

func main() {
	data, err := os.ReadFile("config.json")
	if err != nil {
		fmt.Println("无法读取 config.json:", err)
		os.Exit(1)
	}
	if err := json.Unmarshal(data, &config); err != nil {
		fmt.Println("config.json 解析失败:", err)
		os.Exit(1)
	}

	ln, err := net.Listen("tcp", config.FSDPort)
	if err != nil {
		fmt.Println("FSD 端口监听失败:", err)
		os.Exit(1)
	}
	logf("FSD 服务器监听 %s", config.FSDPort)
	go heartbeatLoop()
	startHTTP()

	for {
		conn, err := ln.Accept()
		if err != nil {
			continue
		}
		s := &Session{conn: conn}
		go s.handle(conn)
	}
}
