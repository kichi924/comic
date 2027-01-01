import { artwork, useSiteSkin } from '@/hooks/useSiteSkin'
import { useRef, useState } from 'react'
import { ArrowUpFromLine, Scan, ArrowUpRight, Film, Feather, Flower2, Check, ChevronLeft, ChevronRight, CirclePlay, Flame, Layers, PenTool, Sparkles, X } from 'lucide-react'
import { STYLE_SHOWCASE, styleShowcaseImage, type CreationMode } from '@/lib/style-showcase'
import { AI_STYLES, STYLES, type AiStyleId, type StyleId } from '@/lib/styles'

type Props = {
  ready:boolean
  busy:boolean
  mode:CreationMode
  style:StyleId
  aiStyle:AiStyleId
  onStyle:(mode:CreationMode,style:StyleId,aiStyle:AiStyleId)=>void
  onUpload:()=>void
  onDrop:(file:File)=>void
  onDemo:()=>void
}

function PortraitPreview() {
  const [divider,setDivider] = useState(42)
  return <div className="sm-portrait-compare">
    <img src="/styles/local-manga.jpg" alt="AI 日漫人物成品"/>
    <img src="/styles/portrait-source.webp" alt="示例原帧" style={{clipPath:`inset(0 ${100-divider}% 0 0)`}}/>
    <span aria-hidden="true">原帧</span><span aria-hidden="true">日漫</span>
    <i aria-hidden="true" style={{left:divider+'%'}}/>
    <input type="range" aria-label="滑动对比原帧与日漫" min={0} max={100} value={divider}
      onChange={event=>setDivider(Number(event.target.value))}/>
  </div>
}

export function Studio({ready,busy,mode,style,aiStyle,onStyle,onUpload,onDrop,onDemo}:Props) {
  const {active} = useSiteSkin()
  const quiet = active !== 'classic'
  const rail=useRef<HTMLDivElement>(null)
  const [drag,setDrag]=useState(false)
  const [preview,setPreview]=useState<(typeof STYLE_SHOWCASE)[number]>()
  const ai = mode==='redraw'
  const choices=STYLE_SHOWCASE.filter(item=>item.creationMode===mode)
  const choose=(item:typeof choices[number])=>{
    if (item.creationMode==='redraw') onStyle('redraw',style,item.id as AiStyleId)
    else onStyle('faithful',item.id as StyleId,aiStyle)
  }
  const switchTo=(next:CreationMode)=>{
    onStyle(next,style,aiStyle)
    rail.current?.scrollTo(0,0)
  }
  const scroll=(dir:number)=>{
    const node=rail.current!
    if(node.scrollWidth<=node.clientWidth+1) {
      const at=choices.findIndex(item=>item.id===(ai?aiStyle:style))
      choose(choices[(at+dir+choices.length)%choices.length])
      return
    }
    const offset=(node.firstElementChild?.clientWidth||170)+18
    if(dir===1 && node.scrollLeft+node.clientWidth>=node.scrollWidth-2) node.scrollTo({left:0,behavior:'smooth'})
    else if(dir===-1 && node.scrollLeft<2) node.scrollTo({left:node.scrollWidth,behavior:'smooth'})
    else node.scrollBy({left:offset*dir,behavior:'smooth'})
  }
  return <>
    <section className={'sm-hero'+(drag?' is-drop':'')} onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);onDrop(e.dataTransfer.files[0])}}>
      <img src={artwork[active]} alt="" fetchPriority="high"/>
      <div className="sm-copy">
        {quiet ? <>
          <div className="hero-kicker"><Film size={16}/> 视频转漫画</div>
          <h1>把日常，<span>画成漫画<svg viewBox="0 0 240 18" fill="none" preserveAspectRatio="none" aria-hidden>
            <path d="M4 14Q110 -3 236 9M146 10Q182 5 225 13" stroke="currentColor" strokeWidth="5" strokeLinecap="round"/>
          </svg></span></h1>
          <p>自动分镜、配对白，轻点画格还能回放原片。</p>
        </> : <><div className="hero-kicker"><Sparkles size={16} fill="#ffda24"/> AI 视频转漫画</div>
        <h1>把视频变成<span>漫画</span>！</h1>
        <p>自动分镜、配对白，让日常秒变漫画名场面。</p></>}
        <div className="sm-buttons"><button className="ink-btn" disabled={busy} onClick={onUpload}><ArrowUpFromLine strokeWidth={2.6}/>上传视频</button>
        <button disabled={busy} onClick={onDemo}><CirclePlay strokeWidth={2.2}/>体验示例</button></div>
        <small>支持 MP4、MOV、WebM · 最长 3 分钟 · 最大 300 MB</small>
      </div>
    </section>
    <section className="sm-gallery">
      <div className="sm-gallery-title">
        <h2>{quiet ? <Feather size={23}/> : <PenTool size={25} fill="#ffda20"/>}选择画风</h2>
        <div className="sm-tabs"><button aria-pressed={ai} disabled={busy} onClick={()=>switchTo('redraw')}><Sparkles size={16}/>{ready?'AI 重绘':'AI 预览'}</button><button aria-pressed={!ai} disabled={busy} onClick={()=>switchTo('faithful')}><Layers size={16}/>本地漫画</button></div>
        <div className="sm-arrows"><button disabled={busy} aria-label="上一种画风" onClick={()=>scroll(-1)}><ChevronLeft/></button><button disabled={busy} aria-label="下一种画风" onClick={()=>scroll(1)}><ChevronRight/></button></div>
      </div>
      <div ref={rail} className="sm-rail">
        {choices.map((item,i)=>{
          const selected=item.id===(ai?aiStyle:style)
          return <div key={item.id} className={'sm-tile'+(selected?' chosen':'')}>
            <button aria-label={item.name} aria-pressed={selected} disabled={busy} onClick={()=>choose(item)}>
              <img src={styleShowcaseImage(item)} alt={item.name}/>
              <span>{item.name}</span>
              {i===0 && <i>{quiet?<Flower2 size={14}/>:<Flame size={13} fill="white"/>}推荐</i>}
              {selected && <b><Check size={17} strokeWidth={3.5}/></b>}
            </button>
            <button className="sm-zoom" aria-label={'预览'+item.name} onClick={()=>setPreview(item)}>{quiet?<Scan size={16}/>:<ArrowUpRight size={18}/>}</button>
          </div>
        })}
      </div>
      <p className="sm-gallery-note">{ai?ready?'AI 画风示意，实际效果随视频内容而变化。生成前可确认积分。':'云端画风暂供预览。选「本地漫画 → AI 日漫人物」即可免费重画五官。':'AI 日漫人物会根据表情重画五官。点卡片右下角，滑动对比原帧。'}</p>
    </section>
    {preview && <div className="sm-shade" onClick={()=>setPreview(undefined)}>
      <section className="sm-dialog sm-preview" role="dialog" aria-label="画风预览" onClick={e=>e.stopPropagation()}>
        <button className="sm-close" aria-label="关闭" onClick={()=>setPreview(undefined)}><X/></button>
        {preview.id==='manga' ? <PortraitPreview/> : <img src={styleShowcaseImage(preview)} alt={preview.name}/>}
        <h2>{preview.name}</h2><p>{preview.id==='manga'?'左右滑动对比同一帧。适合清晰正脸和近景，侧脸仅重画可见眼部。':preview.subtitle}</p>
        {preview.creationMode==='redraw' && !ready ?
          <><p>当前画风仅供预览。可切换本地漫画，免费处理自己的视频。</p>
            <button className="sun-btn" onClick={()=>{onStyle('faithful','manga',aiStyle);rail.current?.scrollTo(0,0);setPreview(undefined)}}>试试 AI 日漫人物</button></> :
          <button className="sun-btn" onClick={()=>{choose(preview);setPreview(undefined);onUpload()}} disabled={busy}>用这个画风创作</button>}
      </section>
    </div>}
  </>
}

export function StyleSelect({mode,style,aiStyle,change}:{mode:CreationMode,style:StyleId,aiStyle:AiStyleId,change:Props['onStyle']}) {
  return <select aria-label="选择生成画风" value={mode==='redraw'?aiStyle:style} onChange={e=>{
    const id=e.target.value
    if (STYLES.some(s=>s.id===id)) change('faithful',id as StyleId,aiStyle)
    else change('redraw',style,id as AiStyleId)
  }}>
    <optgroup label="本地漫画 · 免费">{STYLES.map(s=><option key={s.id} value={s.id}>本地 · {s.name}</option>)}</optgroup>
    <optgroup label="AI 重绘 · 按格计费">{AI_STYLES.map(s=><option key={s.id} value={s.id}>AI · {s.name}</option>)}</optgroup>
  </select>
}
