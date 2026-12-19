// 黑白主题切换（黑夜默认 / 白昼），切换带 2s 过渡
export function getTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

export function toggleTheme() {
  const root = document.documentElement
  root.classList.add('theme-anim')
  const next = getTheme() === 'dark' ? 'light' : 'dark'
  root.dataset.theme = next
  localStorage.setItem('flycleard_theme', next)
  setTimeout(() => root.classList.remove('theme-anim'), 2100)
  return next
}
