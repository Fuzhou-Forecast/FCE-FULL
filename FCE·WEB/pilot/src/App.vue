<script setup>
import { onMounted, ref } from 'vue'
import CoverPage from './components/CoverPage.vue'
import DashboardPage from './components/DashboardPage.vue'
import LoginPage from './components/LoginPage.vue'
import RegisterPage from './components/RegisterPage.vue'
import ForgotPage from './components/ForgotPage.vue'
import ResetPasswordPage from './components/ResetPasswordPage.vue'
import VerifyPage from './components/VerifyPage.vue'
import EmailChangePage from './components/EmailChangePage.vue'
import LegalPage from './components/LegalPage.vue'

// hash 路由（站内切换不整页刷新，绕开浏览器缓存问题）：
//   /（封面）  /#/login  /#/register  /#/forgot  /#/reset-password?token=..  /#/verify?token=..  /#/email-verify?token=..
//   /#/legal/terms（用户协议）  /#/legal/privacy（隐私政策）
// 兼容直接访问路径（邮件链接 /verify?token=..）：hash 为空时用 pathname
function currentView() {
  const hash = window.location.hash.replace(/^#/, '')
  const route = hash || window.location.pathname.replace(/\/+$/, '')
  if (route.endsWith('/verify')) return VerifyPage
  if (route.endsWith('/register')) return RegisterPage
  if (route.endsWith('/forgot')) return ForgotPage
  if (route.endsWith('/reset-password')) return ResetPasswordPage
  if (route.endsWith('/email-verify')) return EmailChangePage
  if (route.endsWith('/dashboard')) return DashboardPage
  // 单独活动页：#/activities/<序号> 仍由 DashboardPage 承载（内部定位到该活动）
  if (/^\/activities\//.test(route) || route.endsWith('/activity')) return DashboardPage
  // 根路径 = 封面页（登入 / 注册入口）
  if (route === '' || route === '/' || route === '/index.html') return CoverPage
  // 站内协议页：登录页勾选的《用户协议》《隐私政策》全文
  if (route === '/legal/terms' || route === '/legal/privacy') return LegalPage
  return LoginPage
}
const view = ref(currentView())

function onRouteChange() {
  view.value = currentView()
}

onMounted(() => {
  window.addEventListener('hashchange', onRouteChange)
})
</script>

<template>
  <component :is="view" />
</template>
