import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Coins, Crown, LogOut, PenLine, ShieldCheck, Sparkles, X } from 'lucide-react'
import { stamp } from '@/lib/timestamp'
import { trpc } from '@/lib/trpc'
import { useAuth } from '@/hooks/useAuth'
import { MEMBER_AVATARS, PLUS, CHANNELS, memberRate } from '@contracts/membership'
import { BILLING, CREDIT_PACKAGES, tokensPerCredit } from '@contracts/comic-rules'
import { Ledger, MemberAdmin } from './MemberAdmin'
import './member-center.css'

type Tab = 'profile' | 'wallet' | 'admin'
type Props = {
  onClose: () => void
  onBalance: (balance: number) => void
  onRate?: (price: number) => void
  initialTab?: Tab
}
type Account = NonNullable<ReturnType<typeof useAuth>['user']>

function Profile({ user, logout }: { user: Account, logout: () => void }) {
  const utils = trpc.useUtils()
  const [avatar, choose] = useState(MEMBER_AVATARS.find(icon => icon === user.avatar) || MEMBER_AVATARS[0])
  const profile = trpc.member.profile.useMutation({ onSuccess: () => utils.auth.me.invalidate() })
  const password = trpc.member.password.useMutation()
  const [notice, setNotice] = useState('')
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim()
    if (!name) { setNotice('昵称不能为空'); return }
    setNotice('')
    profile.mutate({ name, avatar, bio: String(data.get('bio')), email: String(data.get('email')) })
  }
  function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    password.mutate({ current: String(data.get('current')), next: String(data.get('next')) }, { onSuccess: () => form.reset() })
  }

  return <>
    <form onSubmit={save} onChange={() => { profile.reset(); setNotice('') }} className="mc-card">
      <h3><PenLine size={17}/>编辑档案</h3>
      <div className="mc-avatars" aria-label="选择头像">
        {MEMBER_AVATARS.map(icon => <button key={icon} type="button" aria-pressed={avatar === icon}
          onClick={() => { choose(icon); profile.reset() }}>{icon}</button>)}
      </div>
      <label>昵称<input name="name" required maxLength={24} defaultValue={user.name || ''}/></label>
      <label>个人简介<textarea name="bio" maxLength={120} defaultValue={user.bio || ''} placeholder="想把怎样的生活画成漫画？" rows={2}/></label>
      <label>联系邮箱（选填）<input type="email" name="email" maxLength={254} defaultValue={user.email || ''} autoComplete="email"/></label>
      <div className="mc-row">
        <span role="status">{notice || (profile.isSuccess ? '档案已更新' : profile.isError ? '保存失败，请检查填写内容' : '')}</span>
        <button className="mc-dark" disabled={profile.isPending}>{profile.isPending ? '正在保存…' : '保存档案'}</button>
      </div>
    </form>
    <details className="mc-card">
      <summary>登录与安全</summary>
      <form onSubmit={changePassword} onChange={() => password.reset()}>
        <small>账号 {user.unionId.replace(/^local:/,'')} · 加入于 {stamp(user.createdAt)}</small>
        <label>当前密码<input type="password" name="current" autoComplete="current-password" minLength={8} maxLength={72} required/></label>
        <label>新密码<input type="password" name="next" autoComplete="new-password" minLength={8} maxLength={72} required placeholder="8 至 72 个字符"/></label>
        <small>更新密码后，其他设备需重新登录。</small>
        <div className="mc-row">
          <span role="status">{password.isSuccess ? '密码已更新' : password.error?.message}</span>
          <button disabled={password.isPending}>更新密码</button>
        </div>
      </form>
    </details>
    <button className="mc-quiet" onClick={logout}><LogOut size={15}/>退出登录</button>
  </>
}

function Wallet({ balance, active }: { balance: number, active: boolean }) {
  const utils = trpc.useUtils()
  const [page, setPage] = useState(0)
  const [order, setOrder] = useState('')
  const events = trpc.member.ledger.useQuery({ page }, { retry: false })
  const redeem = trpc.member.redeem.useMutation({
    onSuccess: async () => {
      setOrder('')
      setPage(0)
      await Promise.all([utils.member.invalidate(), utils.auth.me.invalidate()])
    },
  })
  return <>
    <div className="mc-card">
      <h3><Crown size={19}/>生漫 Plus</h3>
      <p>每格 AI 漫画重绘从 {BILLING.redrawCreditsPerPanel} 分降至 <strong>{PLUS.redrawPerPanel} 分</strong>，视频理解按量计费。权益有效期 {PLUS.days} 天，到期后不自动续费。</p>
      {order ? <>
        <strong>本次扣除 {PLUS.credits} 积分，预计剩余 {balance - PLUS.credits} 积分。</strong>
        <div className="mc-row">
          <button disabled={redeem.isPending} onClick={() => { setOrder(''); redeem.reset() }}>取消</button>
          <button className="mc-yellow" disabled={redeem.isPending || balance < PLUS.credits}
            onClick={() => redeem.mutate({ requestId: order })}>{redeem.isPending ? '兑换中…' : '确认支付积分'}</button>
        </div>
      </> : <button disabled={balance < PLUS.credits || redeem.isPending} className="mc-yellow"
        onClick={() => { redeem.reset(); setOrder(crypto.randomUUID()) }}>{PLUS.credits} 积分{active ? '续期' : '开通'} · {PLUS.days} 天</button>}
      {balance < PLUS.credits && <small>还差 {PLUS.credits - balance} 积分</small>}
      <span role="status">{redeem.isSuccess ? '兑换成功，会员权益已生效' : redeem.error?.message}</span>
    </div>
    <div className="mc-card">
      <h3>积分充值</h3>
      <div className="mc-packs">{CREDIT_PACKAGES.map(p => <div key={p.id}><strong>¥{p.yuan}</strong><small>{p.credits.toLocaleString()} 分</small></div>)}</div>
      <div className="mc-row">{Object.values(CHANNELS).map(c => <button key={c} disabled>{c} · 未开通</button>)}</div>
      <small>当前不能付款，不会创建充值订单。体验积分和运营赠送积分可直接使用。</small>
      <details>
        <summary>积分计费说明</summary>
        <p>1 积分＝¥0.001。视频理解预冻结 {BILLING.understandingReserveCredits} 积分，完成后按实际用量多退少补。每积分约对应输入 {tokensPerCredit('input').toFixed(2)} Token 或输出 {tokensPerCredit('output').toFixed(2)} Token。AI 重绘按成功格计费，失败退回。</p>
      </details>
    </div>
    <div className="mc-card"><h3>积分明细</h3><Ledger query={events} page={page} setPage={setPage}/></div>
  </>
}

export default function MemberCenter({ initialTab = 'profile', onClose, onBalance, onRate }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { user, logout } = useAuth()
  const [tab, setTab] = useState<Tab>(initialTab)
  const { data, error, refetch } = trpc.member.overview.useQuery(undefined, { retry: false, enabled: !!user })
  const admin = user?.role === 'admin'
  const rate = memberRate(data?.plusUntil || null)
  const plus = rate === PLUS.redrawPerPanel
  useEffect(() => {
    if (data) { onBalance(data.balance); onRate?.(rate) }
  }, [data, onBalance, onRate, rate])
  useEffect(() => {
    const node = dialog.current!
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    node.showModal()
    return () => { node.close(); document.body.style.overflow = old }
  }, [])

  return <dialog className="mc" ref={dialog} aria-label="会员中心" onCancel={onClose}
    onClick={e => { if (e.target === dialog.current) onClose() }}>
    <div className="mc-frame">
      <div className="mc-head">
        <nav aria-label="会员中心导航">
          <button onClick={() => setTab('profile')} aria-pressed={tab === 'profile'}>我的档案</button>
          <button onClick={() => setTab('wallet')} aria-pressed={tab === 'wallet'}>积分与会员</button>
          {admin && <button onClick={() => setTab('admin')} aria-pressed={tab === 'admin'}>管理后台</button>}
        </nav>
        <button onClick={onClose} aria-label="关闭会员中心"><X size={19}/></button>
      </div>
      <div className="mc-body" key={tab}>
        {tab === 'admin' && admin ? <MemberAdmin/> : !user || error ? <p role="alert">会员档案暂时不可用，请确认已登录。<button onClick={() => refetch()}>重试</button></p>
          : !data ? <p role="status">正在读取会员档案…</p> : <>
            <div className="mc-ticket">
              <div className="mc-row">
                <span className="mc-icon">{MEMBER_AVATARS.find(icon => icon === user.avatar) || MEMBER_AVATARS[0]}</span>
                <div className="mc-grow"><h2>{user.name}</h2>
                  <span>{plus ? '生漫 Plus · ' + stamp(data.plusUntil) + ' 到期' : '普通会员 · No. ' + String(user.id).padStart(6, '0')}</span>
                </div>
                {admin ? <ShieldCheck/> : <Sparkles/>}
              </div>
              <div className="mc-numbers">
                <button onClick={() => setTab('wallet')}><b>{data.balance.toLocaleString()}</b><span><Coins size={12}/>可用积分</span></button>
                <div><b>{data.works}</b><span>作品</span></div>
                <div><b>{data.shares}</b><span>分享</span></div>
                <div><b>{data.likes}</b><span>获赞</span></div>
              </div>
            </div>
            {tab === 'wallet' ? <Wallet balance={data.balance} active={plus}/> :
              <Profile user={user} logout={() => { onClose(); logout() }}/>}
          </>}
      </div>
    </div>
  </dialog>
}
