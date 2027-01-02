import { artwork, useSiteSkin } from '@/hooks/useSiteSkin'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpFromLine, Scan, ArrowUpRight, Film, Feather, Flower2, Check, ChevronLeft, ChevronRight, CirclePlay, Flame, PenTool, Sparkles, X } from 'lucide-react'
import { STYLE_SHOWCASE, styleShowcaseImage, type CreationMode } from '@/lib/style-showcase'
import { AI_STYLES, STYLES, isFilmStyle, FILM_STYLES, type AiStyleId, type StyleId } from '@/lib/styles'

type Props = {
  ready:boolean
  cloudInk:boolean
  busy:boolean
  mode:CreationMode
  style:StyleId
  aiStyle:AiStyleId
  onStyle:(mode:CreationMode,style:StyleId,aiStyle:AiStyleId)=>void
  onUpload:()=>void
  onDrop:(file:File)=>void
  onDemo:()=>void
}

type Sample = Extract<(typeof STYLE_SHOWCASE)[number],{creationMode:'faithful'}>
export function Compare({item}:{item:Sample}) {
  const [divider,setDivider] = useState(38)
  const film=isFilmStyle(item.id)
  return <div className={'sm-portrait-compare'+(film?' sm-cinema-preview':'')}>
    <img src={styleShowcaseImage(item)} alt={item.name+'成品'}/>
    <img src={'/styles/scene-'+item.sample+'.webp'} alt="示例原帧" style={{clipPath:`inset(0 ${100-divider}% 0 0)`}}/>
    <span aria-hidden="true">原帧</span><span aria-hidden="true">{film?'胶片':'日漫'}</span>
    <i aria-hidden="true" style={{left:divider+'%'}}/>
    <input type="range" aria-label={film?'滑动对比原帧与胶片':'滑动对比原帧与日漫'} min={0} max={100} value={divider}
      onChange={event=>setDivider(Number(event.target.value))}/>
  </div>
}

export function Studio({ready,cloudInk,busy,mode,style,aiStyle,onStyle,onUpload,onDrop,onDemo}:Props) {
  const {active} = useSiteSkin()
  const quiet = active !== 'classic'
  const rail=useRef<HTMLDivElement>(null)
  const [drag,setDrag]=useState(false)
  const [preview,setPreview]=useState<Sample>()
  const film=mode==='faithful' && isFilmStyle(style)
  const choices=STYLE_SHOWCASE.filter((item):item is Sample=>item.creationMode==='faithful' && isFilmStyle(item.id)===film)
  const choose=(item:Sample)=>onStyle('faithful',item.id,aiStyle)
  const switchTo=(movie:boolean)=>{
    if (film!==movie || mode==='redraw') onStyle('faithful',movie?FILM_STYLES[0].id:'manga',aiStyle)
    rail.current?.scrollTo(0,0)
  }
  useEffect(()=>{
    if (!preview) return
    const escape = (event:KeyboardEvent)=>{if(event.key==='Escape')setPreview(undefined)}
    window.addEventListener('keydown',escape)
    return ()=>window.removeEventListener('keydown',escape)
  },[preview])
  const scroll=(dir:number)=>{
    const node=rail.current!
    if(node.scrollWidth<=node.clientWidth+1) {
      const at=choices.findIndex(item=>item.id===style)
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
        <div className="sm-tabs">
          <button aria-pressed={!film && mode==='faithful'} disabled={busy} onClick={()=>switchTo(false)}><Sparkles size={16}/>AI 日漫</button>
          <button aria-pressed={film} disabled={busy} onClick={()=>switchTo(true)}><Film size={16}/>电影胶片</button>
        </div>
        <div className="sm-arrows"><button disabled={busy} aria-label="上一种画风" onClick={()=>scroll(-1)}><ChevronLeft/></button><button disabled={busy} aria-label="下一种画风" onClick={()=>scroll(1)}><ChevronRight/></button></div>
      </div>
      <div ref={rail} className={'sm-rail '+(film?'sm-films':'sm-anime')}>
        {choices.map((item,i)=>{
          const selected=mode==='faithful' && item.id===style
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
      <p className="sm-gallery-note">{film?'8 款电影胶片 · 16∶9 宽银幕 · 底部字幕':cloudInk?'AI 日漫 · 本机或云端免费绘制':'AI 日漫 · 本机免费绘制'} 点右下角对比原帧。</p>
      {ready && <button className="sm-link" onClick={()=>onStyle('redraw',style,aiStyle)} aria-pressed={mode==='redraw'}>{mode==='redraw'?'已选云端整格重绘 · 上传后选择风格':'选择云端整格重绘 · 按格计费'}</button>}
    </section>
    {preview && <div className="sm-shade" onClick={()=>setPreview(undefined)}>
      <section className="sm-dialog sm-preview" role="dialog" aria-modal="true" aria-label="画风预览" onClick={e=>e.stopPropagation()}>
        <button className="sm-close" aria-label="关闭" onClick={()=>setPreview(undefined)}><X/></button>
        <Compare item={preview}/>
        <h2>{preview.name}</h2><p>{preview.subtitle} · 滑动对比</p>
        <button className="sun-btn" onClick={()=>{choose(preview);setPreview(undefined);onUpload()}} disabled={busy}>用这个画风创作</button>
      </section>
    </div>}
  </>
}

export function StyleSelect({ready,mode,style,aiStyle,change}:{ready:boolean,mode:CreationMode,style:StyleId,aiStyle:AiStyleId,change:Props['onStyle']}) {
  return <select aria-label="选择生成画风" value={mode==='redraw'?aiStyle:style} onChange={e=>{
    const id=e.target.value
    if (STYLES.some(s=>s.id===id)) change('faithful',id as StyleId,aiStyle)
    else change('redraw',style,id as AiStyleId)
  }}>
    <optgroup label="AI 日漫 · 免费">{STYLES.filter(s=>!isFilmStyle(s.id)).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
    <optgroup label="电影胶片 · 免费">{FILM_STYLES.map(s=><option key={s.id} value={s.id}>电影 · {s.name}</option>)}</optgroup>
    {(ready || mode==='redraw') && <optgroup label="AI 重绘 · 按格计费">{AI_STYLES.map(s=><option key={s.id} value={s.id}>AI · {s.name}</option>)}</optgroup>}
  </select>
}
