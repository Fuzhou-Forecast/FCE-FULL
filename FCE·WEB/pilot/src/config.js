// Flycleard·FCE 飞控子站全局配置
// 网站自己的后端地址（负责账号体系+SMTP发信，与连飞的 SimpleFSD 无关）：
//  - 本地开发：后端跑在 http://localhost:5280（fsd/pilot/server，npm start）
//  - 生产（pilot.flycleard.cn）：同源请求，由 nginx 反代 /api 到后端
const isLocalDev = ['localhost', '127.0.0.1'].includes(window.location.hostname)
export const API_BASE = isLocalDev ? 'http://localhost:5280' : window.location.origin

export const PLATFORM_NAME = 'Flycleard'
export const PLATFORM_FULL_NAME = 'Flycleard'
// 主站（官网）地址
export const SITE_URL = 'https://www.flycleard.cn'
