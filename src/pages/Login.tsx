import { useState, type FormEvent } from 'react'
import { ArrowRight, LockKeyhole, X } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import { Brand } from '@/components/Brand'
import { trpc } from '@/lib/trpc'
import { localCredentialsSchema } from '@contracts/auth'

type AuthMode = 'login' | 'register'

export default function Login({onDone}:{onDone?:()=>void}) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const utils = trpc.useUtils()
  const [mode, setMode] = useState<AuthMode>(searchParams.get('mode')==='register'?'register':'login')
  const rawRef=searchParams.get('ref')||''
  const ref=/^[a-f0-9]{24}$/.test(rawRef)?rawRef:undefined
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const login = trpc.auth.login.useMutation()
  const register = trpc.auth.register.useMutation()
  const pending = login.isPending || register.isPending || verifying
  const legacyNotice = searchParams.get('reason') === 'oauth-removed'

  const switchMode = (next: AuthMode) => {
    if (next === mode) return
    setMode(next)
    setPassword('')
    setConfirmPassword('')
    setError('')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const parsed = localCredentialsSchema.safeParse({ username, password })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || '请检查账号和密码')
      return
    }
    if (mode === 'register' && password !== confirmPassword) {
      setError('两次输入的密码不一致')
      return
    }
    try {
      const account = mode === 'register'
        ? await register.mutateAsync({...parsed.data,ref})
        : await login.mutateAsync(parsed.data)
      // 抛弃登录之前发出的游客查询。无论从独立页或弹窗进入，都要先确认浏览器能带回 Cookie。
      setVerifying(true)
      await utils.auth.me.cancel()
      if (mode === 'register') switchMode('login')
      const confirmed = await utils.auth.me.fetch(undefined, { staleTime: 0, retry: 1, retryDelay: 750, networkMode: 'always' })
      if (confirmed?.id !== account.id) {
        setError('浏览器未保留登录状态。请在系统浏览器打开本站并允许 Cookie，再使用已有账号登录。')
        return
      }
      if (onDone) onDone()
      else navigate(ref && searchParams.get('back')==='share'?'/?share='+ref:'/', { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '账号服务暂不可用，请稍后重试')
    } finally {
      setVerifying(false)
    }
  }

  return <main className="login-page">
    <section className="login-entry" aria-labelledby="login-title">
      <button type="button" className="sm-close" aria-label="关闭登录" disabled={pending} onClick={()=>onDone?onDone():navigate('/')}><X/></button>
      <Brand/>
      <h1 id="login-title">{mode==='login'?'欢迎回到生漫':'开启你的漫画故事'}</h1>
      <p>登录后可保存作品、分享 Live 漫画和管理积分。</p>
      {legacyNotice && <p className="login-legacy-notice" role="status">旧版第三方登录已停用，请注册或登录生漫账号。</p>}

      <div className="auth-mode-switch" role="tablist" aria-label="账号操作">
        <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'selected' : ''} onClick={() => switchMode('login')} disabled={pending}>登录</button>
        <button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'selected' : ''} onClick={() => switchMode('register')} disabled={pending}>注册新账号</button>
      </div>

      <form id="local-auth-form" className="login-form" onSubmit={submit} aria-label={mode === 'login' ? '登录生漫账号' : '注册生漫账号'}>
        <label className="login-field">
          <span>账号</span>
          <input value={username} onChange={event => setUsername(event.target.value)} placeholder="3–24 位字母、数字或下划线" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={pending} required />
        </label>
        <label className="login-field">
          <span>密码</span>
          <input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="8–72 个字符" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} disabled={pending} required />
        </label>
        {mode === 'register' && <label className="login-field">
          <span>再次输入密码</span>
          <input type="password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} placeholder="确认刚才设置的密码" autoComplete="new-password" disabled={pending} required />
        </label>}
        {error && <p className="inline-error" role="alert">{error}</p>}
        <button className="primary-action" type="submit" disabled={pending}>
          {pending ? '正在核对账号…' : mode === 'login' ? '登录生漫' : '注册并进入'} <ArrowRight size={18} />
        </button>
      </form>

      <small><LockKeyhole size={13} />请妥善保管登录密码。原视频和音轨保留在本机。</small>
    </section>
  </main>
}
