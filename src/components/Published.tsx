import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'

export function Published(){
  const [shares,setShares]=useState<Array<{title:string,token:string,views:number,likes:number,invites:number}>>([])
  useEffect(()=>{ apiFetch('/api/jobs/published/mine').then(result=>setShares(result.shares)).catch(()=>toast.error('分享记录暂不可用')) },[])
  const remove=async (token:string)=>{
    if (!confirm('撤销后，原链接和对应作品二维码将失效，已下载的图片会保留。确认撤销？')) return
    try {
      await apiFetch('/api/jobs/share/'+token,{method:'DELETE'})
      setShares(prev=>prev.filter(p=>p.token!==token))
      toast.success('已撤销分享')
    } catch {toast.error('未能撤销，请重试')}
  }
  return shares.length ? <section className="sm-published">
    <h3>已分享的网页</h3>
    {shares.map(p=><div key={p.token}><a href={'/?share='+p.token} target="_blank" rel="noreferrer"><b>{p.title} ↗</b><small>{p.views} 阅读 · {p.likes} 点赞 · {p.invites} 注册</small></a><button onClick={()=>remove(p.token)}>撤销</button></div>)}
  </section>:null
}
