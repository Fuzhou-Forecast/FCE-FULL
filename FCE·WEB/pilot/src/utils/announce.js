// 公告正文渲染：把管理端工具栏插入的简单标记转成 HTML
// （**粗体**、*斜体*、~~删除线~~、<u>下划线</u>、`代码`、[文字](链接)、![图片](链接)、# 标题）
//
// 安全：先整体转义再替换，正文里的任何标签都不会被当成 HTML 执行；
// 链接/图片地址只接受 http(s):// 开头的形式。

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function renderAnnouncement(text) {
  return escapeHtml(text ?? '')
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, '<img src="$2" alt="$1" />')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/^#{1,3}\s?(.+)$/gm, '<span class="ann-h">$1</span>')
    // 转义后是 &lt;u&gt;…&lt;/u&gt;，只认这一种标签
    .replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u>$1</u>')
}
