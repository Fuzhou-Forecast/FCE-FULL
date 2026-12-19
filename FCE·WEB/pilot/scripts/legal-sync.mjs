// 把文档站（docs.flycleard.cn 的源码仓库）里的《用户协议》《隐私政策》同步到本项目的 src/legal/，
// 作为飞控站内协议页面的内容来源——文案只在文档站维护一处，飞控每次构建/启动开发服务时自动取最新版。
//
// 文档站仓库是 GitHub 上 FCE-DOCS-SITE 的本地克隆（协议在 GitHub/网页端维护，由服务器自动构建发布），
// 本地克隆可能落后于线上：构建日志会打印所取版本的提交号/日期，发现协议用的是旧版时先到仓库里 git pull。
// 文档站源码目录不存在时（例如只拷走了 pilot 项目）保留现有副本并给出提示，不影响构建。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// 两份协议在文档站仓库 docs/ 下的位置：现行布局（legal/*.md）优先，旧布局（通用文件/中文名.md）兜底
const DOCS = [
  { file: 'terms.md', sources: ['legal/terms.md', '通用文件/用户协议.md'] },
  { file: 'privacy.md', sources: ['legal/privacy.md', '通用文件/隐私政策.md'] },
]

export function legalSync() {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))) // fsd/pilot
  const repo = path.resolve(root, '../../文档站/repo') // 文档站源码仓库（本地克隆）
  const srcDir = path.join(repo, 'docs')
  const dstDir = path.join(root, 'src/legal')
  let ran = false

  function run(log) {
    if (ran) return
    ran = true
    if (!fs.existsSync(srcDir)) {
      log.warn(`[legal-sync] 未找到文档站源码目录（${srcDir}），沿用 src/legal 里的现有副本`)
      return
    }
    // 打印协议在仓库里最近一次改动的提交号和日期：本地克隆落后于线上时，这里一眼能看出来
    try {
      const last = execFileSync('git', ['-C', repo, 'log', '-1', '--format=%h %cs', '--', ...DOCS.flatMap((d) => d.sources.map((s) => path.join('docs', s)))], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      if (last) log.info(`[legal-sync] 来源：文档站/repo，协议最近改动 ${last}（本地克隆落后于 GitHub 时先 git pull 再构建）`)
    } catch {
      /* 没有 git 或不是仓库：跳过版本提示 */
    }
    fs.mkdirSync(dstDir, { recursive: true })
    for (const d of DOCS) {
      const src = d.sources.map((s) => path.join(srcDir, s)).find((p) => fs.existsSync(p))
      if (!src) {
        log.warn(`[legal-sync] 文档站里找不到 ${d.file} 的源文件（找过：${d.sources.join(' / ')}）`)
        continue
      }
      const text = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n')
      const dst = path.join(dstDir, d.file)
      if (fs.existsSync(dst) && fs.readFileSync(dst, 'utf8') === text) continue
      fs.writeFileSync(dst, text, 'utf8')
      log.info(`[legal-sync] 已同步 ${path.relative(repo, src).split(path.sep).join('/')} → src/legal/${d.file}`)
    }
  }

  return {
    name: 'flycleard-legal-sync',
    buildStart() {
      run(this.logger || console)
    },
    configureServer(server) {
      ran = false
      run(server.config.logger)
    },
  }
}
