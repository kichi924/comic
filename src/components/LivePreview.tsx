import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComicPanel } from '@/types'
import { LiveClip } from './LiveClip'
import { Pause, Play } from 'lucide-react'

// Only mount decoders for visible thumbnails. The large drawing remains readable.
// A reader can pause a loop or opt into it when reduced motion is preferred.
export function LivePreview({panel,index}:{panel:ComicPanel,index:number}){
  const ref=useRef<HTMLButtonElement>(null)
  const [visible,show]=useState(false)
  const [enabled,enable]=useState(()=>!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches &&
    !(navigator as Navigator & {connection?:{saveData?:boolean}}).connection?.saveData)
  const pause=useCallback(()=>enable(false),[])
  useEffect(()=>{
    const node=ref.current
    if(!node || !('IntersectionObserver' in window))return
    let onScreen=false
    const update=()=>show(onScreen&&!document.hidden)
    const observer=new IntersectionObserver(entries=>{onScreen=entries[0].isIntersecting;update()})
    observer.observe(node)
    document.addEventListener('visibilitychange',update)
    return ()=>{observer.disconnect();document.removeEventListener('visibilitychange',update)}
  },[])
  return <button type="button" ref={ref} className="live-preview" aria-pressed={enabled}
    aria-label={`第 ${index+1} 格${enabled?'暂停':'播放'}动图预览`} onClick={()=>enable(!enabled)}>
    <span className="live-window">
      <img src={panel.styledImage||panel.image} loading="lazy" alt=""/>
      {visible && enabled && <LiveClip panel={panel} onFailure={pause}/>}
    </span>
    <span>{enabled?<Pause size={11} fill="currentColor"/>:<Play size={11} fill="currentColor"/>} 动图</span>
  </button>
}
