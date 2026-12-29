import { useState } from 'react'
import { Check, X } from 'lucide-react'
import { SITE_SKINS, SITE_SKIN_NAMES, type SiteSkin } from '@contracts/site-skins'
import { artwork, useSiteSkin } from '@/hooks/useSiteSkin'
import { trpc } from '@/lib/trpc'

export function PersonalSkin({close}:{close:()=>void}) {
  const {site,preference,choose}=useSiteSkin()
  return <div className="sm-shade" onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <section className="sm-dialog skin-choice" role="dialog" aria-label="页面主题" aria-modal>
      <button className="sm-close" onClick={close} aria-label="关闭页面主题"><X size={20}/></button>
      <h2>页面主题</h2><p>仅在此浏览器生效。换肤不改变作品画风，也不消耗积分。</p>
      <div role="radiogroup" aria-label="选择页面主题">
        {(['auto',...SITE_SKINS] as const).map(value=><button type="button" role="radio" key={value}
          aria-checked={preference===value} onClick={()=>choose(value)}>
          <img src={artwork[value==='auto'?site:value]} alt=""/>
          <span>{value==='auto'?'跟随站点':SITE_SKIN_NAMES[value]}{value==='auto'&&<small>当前为{SITE_SKIN_NAMES[site]}</small>}</span>
          {preference===value&&<Check size={18}/>}
        </button>)}
      </div>
    </section>
  </div>
}

export function AdminSkins() {
  const {preference,choose}=useSiteSkin()
  const utils=trpc.useUtils()
  const current=trpc.admin.siteSkin.useQuery()
  const [selection,select]=useState<SiteSkin>()
  const save=trpc.admin.saveSiteSkin.useMutation({
    onSuccess:({skin})=>{
      utils.admin.siteSkin.setData(undefined,{skin})
      void utils.admin.audit.invalidate()
      window.dispatchEvent(new CustomEvent('shengman:skin',{detail:skin}))
    },
  })
  if (!current.data) return <small>{current.isError?'外观读取失败，请重新打开':'正在读取站点外观…'}</small>
  const display=selection??current.data.skin
  return <div className="site-design">
    <h3>默认皮肤</h3>
    <p>新访客和选择「跟随站点」的用户打开页面时生效。个人主题和作品保持不变。</p>
    <div role="radiogroup" aria-label="全站皮肤">
      {SITE_SKINS.map(id=><button type="button" className="site-option" key={id} role="radio" aria-label={SITE_SKIN_NAMES[id]}
        aria-checked={display===id} disabled={save.isPending} onClick={()=>{select(id);save.reset()}}>
        <img src={artwork[id]} alt=""/><span>{SITE_SKIN_NAMES[id]}</span>
        {current.data.skin===id&&<small>当前</small>}{display===id&&<Check size={17}/>}
      </button>)}
    </div>
    <div className={'skin-preview skin-preview-'+display}>
      <img src={artwork[display]} alt="皮肤预览"/>
      <div><b>{display==='classic'?'把视频变成漫画！':'把日常，画成漫画'}</b><span>上传视频</span></div>
    </div>
    <button className="mc-dark" disabled={save.isPending||display===current.data.skin}
      onClick={()=>save.mutate({skin:display})}>{save.isPending?'保存中…':'保存为全站默认'}</button>
    {save.isSuccess && <small role="status">已保存 · {SITE_SKIN_NAMES[save.data.skin]}</small>}
    {save.error&&<small role="alert">{save.error.message}</small>}
    {preference!=='auto'&&<button className="mc-quiet" onClick={()=>choose('auto')}>本机已设个人主题，点此跟随站点</button>}
  </div>
}
