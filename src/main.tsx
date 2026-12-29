import "@/lib/logger";
import { createRoot } from 'react-dom/client'
import { boot } from './lib/boot'
import './index.css'
import "./studio.css"
import "./appearance.css"

async function start() {
  try {
    boot.stage(2, '基础脚本已加载，正在读取应用模块。')
    const { default: App } = await import('./App.tsx')
    boot.stage(3, '应用模块已加载，正在渲染上传页面。')
    const [{ BrowserRouter }, { TRPCProvider }] = await Promise.all([import('react-router'), import('./providers/trpc')])
    const root = createRoot(document.getElementById('root')!)
    root.render(<BrowserRouter><TRPCProvider><App /></TRPCProvider></BrowserRouter>)
    boot.stage(4, '应用已渲染，正在进入页面。')
    requestAnimationFrame(() => boot.ready())
  } catch (error) {
    boot.fail(`应用初始化失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

start()

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined))
}
