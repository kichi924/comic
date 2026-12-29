import { SkinContext, useSkinSettings } from '@/hooks/useSiteSkin'
import { lazy, Suspense } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { ErrorLogWidget } from '@/components/ErrorLogWidget'
import { Toaster } from 'sonner'

const Shared = lazy(() => import('./pages/Shared'))
const Home = lazy(() => import('./pages/Home'))
const Login = lazy(() => import('./pages/Login'))
const NotFound = lazy(() => import('./pages/NotFound'))

export default function App() {
  const skin = useSkinSettings()
  const token = new URLSearchParams(useLocation().search).get('share') || ''
  return <SkinContext.Provider value={skin}><Suspense fallback={<div className="app-loading" role="status"><b>生</b><span>正在打开生漫…</span></div>}><Routes><Route path="/" element={/^[a-f0-9]{24}$/.test(token) ? <Shared token={token} /> : <Home />} /><Route path="/login" element={<Login />} /><Route path="*" element={<NotFound />} /></Routes></Suspense><Toaster position="top-center" richColors /><ErrorLogWidget /></SkinContext.Provider>
}
