import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'
import { ErrorLogWidget } from '@/components/ErrorLogWidget'
import { Toaster } from 'sonner'

const Home = lazy(() => import('./pages/Home'))
const Login = lazy(() => import('./pages/Login'))
const NotFound = lazy(() => import('./pages/NotFound'))

export default function App() {
  return <><Suspense fallback={<div className="app-loading" role="status"><b>生</b><span>正在打开生漫…</span></div>}><Routes><Route path="/" element={<Home />} /><Route path="/login" element={<Login />} /><Route path="*" element={<NotFound />} /></Routes></Suspense><Toaster position="top-center" richColors /><ErrorLogWidget /></>
}
