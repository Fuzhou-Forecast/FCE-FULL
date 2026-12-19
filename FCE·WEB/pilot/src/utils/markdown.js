// 轻量 Markdown → HTML（够用的子集）：标题、段落、引用、有序/无序列表、表格、分隔线、代码块；
// 行内：粗体、斜体、删除线、行内代码、链接、图片。
//
// 安全：所有文本在拼进标签前都整体转义，正文里的 HTML 不会被执行；
// 链接/图片地址只接受 http(s)、mailto: 和站内相对地址。

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/* 地址（未转义的原文）校验：不合规返回空串 */
function safeUrl(raw) {
  const url = String(raw)
  if (!/^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(url) || /[\s"'<>\\]/.test(url)) return ''
  return url
}

/* 强调标记（输入是已转义的文本） */
function emphasis(s) {
  return s
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|\s)~~([^~\n]+)~~(?=\s|$)/g, '$1<del>$2</del>')
}

/* 行内：`代码` | ![说明](地址) | [文字](地址) */
const INLINE_RE = /`([^`\n]+)`|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)/g

function renderInline(text) {
  let out = ''
  let last = 0
  for (const m of String(text).matchAll(INLINE_RE)) {
    out += emphasis(escapeHtml(text.slice(last, m.index)))
    if (m[1] !== undefined) {
      out += `<code>${escapeHtml(m[1])}</code>`
    } else if (m[2] !== undefined) {
      const url = safeUrl(m[3])
      out += url ? `<img src="${escapeHtml(url)}" alt="${emphasis(escapeHtml(m[2]))}" />` : escapeHtml(m[2])
    } else {
      const url = safeUrl(m[5])
      // 链接文字里可以再有粗体/行内代码
      out += url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${renderInline(m[4])}</a>` : escapeHtml(m[4])
    }
    last = m.index + m[0].length
  }
  return out + emphasis(escapeHtml(text.slice(last)))
}

const isBlank = (l) => !l.trim()
const isHeading = (l) => /^#{1,6}\s/.test(l)
const isHr = (l) => /^\s*([-*_])(\s*\1){2,}\s*$/.test(l)
const isQuote = (l) => /^\s*>/.test(l)
const isUlItem = (l) => /^\s*[-*+]\s+\S/.test(l)
const isOlItem = (l) => /^\s*\d{1,9}[.)]\s+\S/.test(l)
const isFence = (l) => /^\s*(```|~~~)/.test(l)
const isTableSep = (l) => l.includes('-') && /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(l)
const isBlockStart = (l) => isHeading(l) || isHr(l) || isQuote(l) || isUlItem(l) || isOlItem(l) || isFence(l)

function splitRow(l) {
  let r = l.trim()
  if (r.startsWith('|')) r = r.slice(1)
  if (r.endsWith('|')) r = r.slice(0, -1)
  return r.split('|').map((c) => c.trim())
}

export function renderMarkdown(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (isBlank(line)) {
      i++
      continue
    }
    if (isFence(line)) {
      const fence = line.trim().slice(0, 3)
      const lang = line.trim().slice(3).trim()
      const buf = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        buf.push(lines[i])
        i++
      }
      i++
      out.push(`<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ''}>${escapeHtml(buf.join('\n'))}</code></pre>`)
      continue
    }
    if (isHr(line)) {
      out.push('<hr />')
      i++
      continue
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (h) {
      const n = h[1].length
      out.push(`<h${n}>${renderInline(h[2])}</h${n}>`)
      i++
      continue
    }
    if (isQuote(line)) {
      const buf = []
      while (i < lines.length && isQuote(lines[i])) {
        buf.push(lines[i].replace(/^\s*>(\s?>)*\s?/, ''))
        i++
      }
      out.push(`<blockquote>${renderMarkdown(buf.join('\n'))}</blockquote>`)
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = splitRow(line)
      const aligns = splitRow(lines[i + 1]).map((c) => (/:$/.test(c) ? 'right' : /^:/.test(c) ? 'center' : ''))
      i += 2
      const rows = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]))
        i++
      }
      const cell = (tag, c, k) => `<${tag}${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${renderInline(c || '')}</${tag}>`
      out.push(
        `<table><thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${head.map((_, k) => cell('td', r[k], k)).join('')}</tr>`).join('')}</tbody></table>`,
      )
      continue
    }
    if (isUlItem(line) || isOlItem(line)) {
      const ordered = isOlItem(line)
      const baseIndent = line.match(/^\s*/)[0].length
      const items = []
      while (i < lines.length) {
        const l = lines[i]
        if (!l.trim()) {
          // 空行：后面还是同类列表项（或缩进的续行）才算同一张列表
          const nx = lines[i + 1]
          if (nx !== undefined && ((ordered ? isOlItem(nx) : isUlItem(nx)) || /^\s{2,}\S/.test(nx))) {
            i++
            continue
          }
          break
        }
        const indent = l.match(/^\s*/)[0].length
        const m = ordered ? l.match(/^\s*\d{1,9}[.)]\s+(.*)$/) : l.match(/^\s*[-*+]\s+(.*)$/)
        if (m && indent <= baseIndent) {
          items.push(m[1])
          i++
          continue
        }
        if (indent > baseIndent || (!isBlockStart(l) && items.length)) {
          // 缩进的续行 / 子列表，或紧随其后的懒续行：并入当前条目
          items[items.length - 1] += `\n${l}`
          i++
          continue
        }
        break
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(
        `<${tag}>${items
          .map((it) => {
            const cut = it.indexOf('\n')
            const first = cut === -1 ? it : it.slice(0, cut)
            const rest = cut === -1 ? '' : it.slice(cut + 1)
            if (!rest.trim()) return `<li>${renderInline(first)}</li>`
            // 续行里有块级内容（子列表等）就按块渲染，否则并入本条文字
            const blocks = rest.trim().split('\n').some(isBlockStart)
            return `<li>${renderInline(first)}\n${blocks ? renderMarkdown(rest) : renderInline(rest)}</li>`
          })
          .join('')}</${tag}>`,
      )
      continue
    }
    const buf = []
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      buf.push(lines[i].trim())
      i++
    }
    out.push(`<p>${renderInline(buf.join('\n'))}</p>`)
  }
  return out.join('\n')
}
