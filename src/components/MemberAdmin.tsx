import { AdminSkins } from './Appearance'
import { useState, type FormEvent } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { stamp } from '@/lib/timestamp'
import { trpc } from '@/lib/trpc'
import { CHANNELS, PLUS } from '@contracts/membership'
import type { inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '../../api/router'

type Output = inferRouterOutputs<AppRouter>
type Member = Output['admin']['members']['rows'][number]
type Page = { page: number, setPage: (n: number) => void }
type Data<T> = { data?: T, isError: boolean, refetch: () => unknown }

const actions = { adjust: '调整积分', suspend: '暂停账号', restore: '恢复账号', grantPlus: '赠送 Plus' }
const auditLabels: Record<string, string> = { ...actions, removeShare: '下架分享', paymentDraft: '支付配置', siteSkin:'网站外观' }
const sections = { members: '用户', shares: '分享', payments: '支付', skins:'网站外观', audit: '操作记录' }

function Pager({ page, setPage, more }: Page & { more?: boolean }) {
  return page || more ? <div className="mc-row">
    <button disabled={!page} aria-label="上一页" onClick={() => setPage(page-1)}><ChevronLeft size={16}/></button>
    第 {page + 1} 页
    <button disabled={!more} aria-label="下一页" onClick={() => setPage(page+1)}><ChevronRight size={16}/></button>
  </div> : null
}

function Loading({ query }: { query: Data<unknown> }) {
  return query.isError ? <p role="alert">读取失败 <button onClick={() => query.refetch()}>重试</button></p> : <p role="status">加载中…</p>
}

export function Ledger({ query, page, setPage }: Page & { query: Data<Output['member']['ledger']> }) {
  if (!query.data) return <Loading query={query}/>
  return <>
    {query.data.rows.map(item => <div className="mc-entry mc-row" key={item.id}>
      <div className="mc-grow">{item.note}<small>{stamp(item.createdAt)} · 流水 #{item.id}</small></div>
      <strong className={item.amount < 0 ? '' : 'mc-positive'}>{item.amount > 0 ? '+' : ''}{item.amount.toLocaleString()}</strong>
    </div>)}
    {!query.data.rows.length && <small>暂无积分流水</small>}
    <Pager page={page} setPage={setPage} more={query.data.more}/>
  </>
}

function Manage({ member, close }: { member: Member, close: () => void }) {
  const utils = trpc.useUtils()
  const [page, setPage] = useState(0)
  const [action, setAction] = useState<keyof typeof actions>('adjust')
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const ledger = trpc.admin.ledger.useQuery({ page, targetId: member.id })
  const edit = trpc.admin.edit.useMutation({
    onSuccess: async () => {
      setRequestId(crypto.randomUUID())
      setPage(0)
      await utils.admin.invalidate()
    },
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = new FormData(event.currentTarget)
    const amount = action === 'adjust' ? Number(input.get('amount')) : undefined
    const reason = String(input.get('reason')).trim()
    const text = actions[action] + (amount ? ' ' + amount + ' 分' : action === 'grantPlus' ? ' ' + PLUS.days + ' 天' : '')
    if (!window.confirm(`确认对账号 #${member.id} ${member.name} 执行「${text}」？`)) return
    edit.mutate({ action, amount, requestId, targetId: member.id, reason })
  }
  return <>
    <div className="mc-row"><strong>#{member.id} · {member.name}</strong><button onClick={close}>返回列表</button></div>
    <small>账号 {member.unionId.replace(/^local:/,'')} · {member.suspendedAt ? '已暂停' : '正常'} · {member.balance || 0} 积分<br/>
      注册于 {stamp(member.createdAt)} · 最近登录 {stamp(member.lastSignInAt)}<br/>Plus 到期 {stamp(member.plusUntil)}</small>
    {member.role === 'user' && <form onSubmit={submit} onChange={() => { edit.reset(); setRequestId(crypto.randomUUID()) }}>
      <label>管理操作<select value={action} onChange={e => setAction(e.target.value as keyof typeof actions)}>
        <option value="adjust">调整积分</option>
        <option value="grantPlus">赠送 Plus · {PLUS.days} 天</option>
        {member.suspendedAt ? <option value="restore">恢复账号</option> : <option value="suspend">暂停账号</option>}
      </select></label>
      {action === 'adjust' && <label>积分变动<input type="number" name="amount" min="-100000" max="100000" required placeholder="正数发放，负数扣减"/></label>}
      <label>原因{action === 'adjust' ? '（用户可见）' : ''}<input name="reason" required minLength={2} maxLength={120}/></label>
      <button className="mc-dark" disabled={edit.isPending}>提交操作</button>
      <small role="status">{edit.isSuccess ? '操作已记录' : edit.error?.message}</small>
    </form>}
    <h3>账户流水</h3><Ledger page={page} setPage={setPage} query={ledger}/>
  </>
}

function Members() {
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [id, setId] = useState<number>()
  const result = trpc.admin.members.useQuery({ page, search })
  const selected = result.data?.rows.find(row => row.id === id)
  if (selected) return <Manage member={selected} close={() => setId(undefined)}/>
  return <>
    <form className="mc-row" onSubmit={e => { e.preventDefault(); setPage(0); setSearch(String(new FormData(e.currentTarget).get('member'))) }}>
      <input name="member" aria-label="搜索用户" placeholder="搜索账号、昵称或编号" maxLength={32} defaultValue={search}/>
      <button aria-label="搜索"><Search size={18}/></button>
    </form>
    {!result.data ? <Loading query={result}/> : <>
      {result.data.rows.map(member => <div key={member.id} className="mc-entry mc-row">
        <div className="mc-grow"><b>#{member.id} {member.name}</b>
          <small>{member.unionId.replace(/^local:/,'')} · {member.role === 'admin' ? '管理员' : member.suspendedAt ? '已暂停' : '正常'} · {member.balance || 0} 积分</small>
        </div>
        <button onClick={() => setId(member.id)}>查看</button>
      </div>)}
      {!result.data.rows.length && <small>找不到符合条件的用户</small>}
      <Pager page={page} setPage={setPage} more={result.data.more}/>
    </>}
  </>
}

function Shares() {
  const utils = trpc.useUtils()
  const [page, setPage] = useState(0)
  const query = trpc.admin.shares.useQuery({ page })
  const remove = trpc.admin.removeShare.useMutation({ onSuccess: () => Promise.all([utils.admin.invalidate(), utils.member.invalidate()]) })
  if (!query.data) return <Loading query={query}/>
  return <>
    <small>下架后原分享链接和点赞失效，作者私有作品保留。</small>
    {query.data.rows.map(s => <div key={s.id} className="mc-entry mc-row">
      <div className="mc-grow">
        <a href={'/?share=' + encodeURIComponent(s.token)} target="_blank" rel="noreferrer">{s.title} <ArrowUpRight size={14}/></a>
        <small>#{s.ownerId} {s.name} · {stamp(s.createdAt)}<br/>{s.views} 阅读 · {s.likes} 赞 · {s.invites} 注册</small>
      </div>
      <button disabled={remove.isPending} onClick={() => {
        const reason = window.prompt('下架《' + s.title + '》将使原链接永久失效。请填写下架原因（2 至 96 字）')?.trim()
        if (reason === undefined) return
        if (reason.length < 2 || reason.length > 96) { window.alert('请填写 2 至 96 字的原因'); return }
        remove.mutate({ id: s.id, reason })
      }}>下架</button>
    </div>)}
    <small role="status">{remove.isSuccess ? '分享已下架' : remove.error?.message}</small>
    {!query.data.rows.length && <small>暂无分享</small>}
    <Pager page={page} setPage={setPage} more={query.data.more}/>
  </>
}

function Payments() {
  const query = trpc.admin.channels.useQuery()
  const save = trpc.admin.saveChannel.useMutation({ onSuccess: async () => { await query.refetch() } })
  if (!query.data) return <Loading query={query}/>
  return <>
    <small>当前所有渠道均未开通。这里只保存商户号，留空可清除。请勿输入私钥、证书或 API 密钥。</small>
    {(['wechat', 'alipay'] as const).map(channel => {
      const draft = query.data.find(d => d.channel === channel)
      return <form key={channel} className="mc-entry" onSubmit={e => {
        e.preventDefault()
        save.mutate({ channel, merchantId: String(new FormData(e.currentTarget).get('merchantId')) })
      }} onChange={() => save.reset()}>
        <label>{CHANNELS[channel]}商户号<input name="merchantId" maxLength={32} minLength={4} pattern="[a-zA-Z0-9_\\-]*" defaultValue={draft?.merchantId} placeholder="留空即不配置"/></label>
        <div className="mc-row">
          <small role="status">{save.variables?.channel === channel && (save.isSuccess ? '草稿已保存，支付仍关闭' : save.error?.message)}</small>
          <button disabled={save.isPending}>保存草稿</button>
        </div>
      </form>
    })}
  </>
}

function Audit() {
  const [page, setPage] = useState(0)
  const query = trpc.admin.audit.useQuery({ page })
  if (!query.data) return <Loading query={query}/>
  return <>
    {query.data.rows.map(e => <div key={e.id} className="mc-entry">
      <b>{auditLabels[e.action] || e.action} {e.amount ? e.amount + ' 分' : ''}</b> · {e.reason}
      <small>{stamp(e.createdAt)} · 管理员 #{e.actorId} {e.targetId ? '→ 用户 #' + e.targetId : ''}</small>
    </div>)}
    {!query.data.rows.length && <small>暂无操作记录</small>}
    <Pager page={page} setPage={setPage} more={query.data.more}/>
  </>
}

export function MemberAdmin() {
  const [section, setSection] = useState<keyof typeof sections>('members')
  const summary = trpc.admin.summary.useQuery()
  if (!summary.data) return <Loading query={summary}/>
  const counts = summary.data
  return <>
    <div className="mc-ticket mc-numbers">
      {Object.entries({ 用户: counts.members, Plus: counts.plus, 完成: counts.works, 失败: counts.failed, 分享: counts.shares })
        .map(([name, value]) => <div key={name}><b>{value}</b><span>{name}</span></div>)}
    </div>
    <div className="mc-card">
      <nav>{(Object.keys(sections) as (keyof typeof sections)[]).map(key =>
        <button key={key} aria-pressed={key === section} onClick={() => setSection(key)}>{sections[key]}</button>)}</nav>
      {section === 'members' ? <Members/> : section === 'shares' ? <Shares/> : section === 'payments' ? <Payments/> : section === 'skins' ? <AdminSkins/> : <Audit/>}
    </div>
  </>
}
