import {useEffect,useState} from 'react'
import {Heart, Copy, Sparkles, Eye} from 'lucide-react'
import {toast} from 'sonner'
import {apiFetch} from '@/lib/api'
import {useAuth} from '@/hooks/useAuth'
import {Brand} from '@/components/Brand'
import {ComicStrip} from '@/components/ComicStrip'
import type {ComicPanel} from '@/types'

type Publication = {title:string,likes:number,liked:boolean,views:number,snapshot:{style:string,aiStyle:string,creationMode:string,panels:ComicPanel[]}}
export default function Shared({token}:{token:string}){
  const [data,setData] = useState<Publication>()
  const [error,setError] = useState(false)
  const [pending,setPending] = useState(false)
  const {isAuthenticated} = useAuth()
  const path='/api/jobs/share/'+token
  const register='/login?mode=register&ref='+token
  useEffect(()=>{
    apiFetch(path).then(result=>{setData(result);document.title=result.title+' · 生漫'}).catch(()=>setError(true))
  },[path])
  async function like(){
    if(!isAuthenticated){location.assign(register+'&back=share');return}
    setPending(true)
    try {
      const next=await apiFetch(path+'/like',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({liked:!data?.liked})})
      setData(current=>({...current,...next}))
    } catch {toast.error('点赞未成功，请刷新后重试')}
    finally { setPending(false) }
  }
  const snapshot=data?.snapshot
  return <main className="shared-page">
    <header><a href="/"><Brand /></a><span>{data && <><Eye size={16}/>{data.views} 次阅读</>}</span>
      <button onClick={()=>navigator.clipboard?.writeText(location.href).then(()=>toast.success('链接已复制')).catch(()=>toast.info('请复制浏览器地址栏链接'))}><Copy size={16}/>复制链接</button></header>
    {data && snapshot ? <><ComicStrip readOnly title={data.title} panels={snapshot.panels} styleId={snapshot.creationMode==='redraw'?snapshot.aiStyle:snapshot.style}/>
    <p className="signature">{snapshot.creationMode==='redraw'?'含 AI 辅助绘制内容':'视频漫画'} · 由生漫创作者发布</p></> :
    <p className="signature">{error?'链接已失效或暂时无法读取':'正在打开漫画…'}</p>}
    <footer>{data && <button onClick={like} disabled={pending} aria-pressed={data.liked}><Heart size={20} fill={data.liked?'currentColor':'none'}/> {data.liked?'已赞':'点赞'} {data.likes}</button>}
    <a className="sun-btn" href={isAuthenticated?'/':register}><Sparkles size={18}/>{isAuthenticated?'我也要做同款':'注册生漫，制作同款'}</a></footer>
  </main>
}
