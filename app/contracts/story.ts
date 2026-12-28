// Pure planning logic. Seconds, stable source IDs, no network or billing.
export type Frame = { id:string, time:number, usable:boolean }
export type EventRow = {
  id:string, start:number, end:number, frames:string[], actor:string,
  before:string, action:string, after:string, importance:number
}
export function timeline(frames:Frame[], rows:EventRow[], duration:number){
  const byId=new Map(frames.map(f=>[f.id,f]))
  if(byId.size!==frames.length) throw Error('duplicate sourceId')
  const seen=new Set<string>(), rejected:string[]=[]
  const events=rows.flatMap(e=>{
    const ids=[...new Set(e.frames)].filter(id=>{
      const f=byId.get(id)
      return f?.usable && f.time>=e.start && f.time<=e.end
    })
    if(!e.id || seen.has(e.id) || !(0<=e.start && e.start<=e.end && e.end<=duration)
       || !ids.length || !e.action.trim() || !Number.isInteger(e.importance) || e.importance<1 || e.importance>5){
      rejected.push(e.id)
      return []
    }
    seen.add(e.id)
    return [{...e,frames:ids}]
  }).sort((a,b)=>a.start-b.start)
  return {events,rejected}
}
// Only suggest review. Text differences cannot establish missing causality.
export function reviewWindows(events:EventRow[], remaining=6){
  const windows:number[]=[]
  for(let i=1;i<events.length;i++){
    const a=events[i-1], b=events[i]
    if(!a.actor || a.actor!==b.actor || !a.after || !b.before ||
       a.after===b.before || b.start-a.end<0.4) continue
    for(const t of [.25,.5,.75]){
      if(windows.length>=Math.min(8,remaining)) return windows
      windows.push(a.end+t*(b.start-a.end))
    }
  }
  return windows
}
export function plan(frames:Frame[],rows:EventRow[],duration:number,version:string){
  if(!version || !Number.isFinite(duration) || duration<=0 || duration>180.5) throw Error('invalid input')
  const valid=frames.filter(f=>f.usable && f.id && f.time>=0 && f.time<=duration)
    .sort((a,b)=>a.time-b.time)
  const {events,rejected}=timeline(valid,rows,duration)
  const picks=new Set<string>()
  const limit=Math.min(valid.length,30,Math.ceil(duration/60)*5*5)
  if(valid.length){picks.add(valid[0].id);picks.add(valid[valid.length-1].id)}
  const ranked=[...events].sort((a,b)=>b.importance-a.importance)
  for(const e of ranked){
    if(picks.size>=limit) break
    if(!e.frames.some(id=>picks.has(id))) picks.add(e.frames[0])
  }
  // Fill temporal gaps when evidence is sparse.
  const target=Math.min(limit,Math.max(picks.size,Math.ceil(duration/15)+2))
  while(picks.size<target){
    const chosen=valid.filter(f=>picks.has(f.id))
    const distance=(f:Frame)=>Math.min(...chosen.map(c=>Math.abs(c.time-f.time)))
    picks.add(valid.filter(f=>!picks.has(f.id)).sort((a,b)=>distance(b)-distance(a))[0].id)
  }
  const selected=valid.filter(f=>picks.has(f.id))
  const count=selected.length>=2?Math.ceil(selected.length/5):0
  const pages=Array.from({length:count},(_,i)=>({
    page:i+1, panels:selected.slice(Math.floor(i*selected.length/count),Math.floor((i+1)*selected.length/count))
      .map(f=>({sourceId:f.id,panelId:JSON.stringify([version,f.id]),time:f.time,
        eventIds:events.filter(e=>e.frames.includes(f.id)).map(e=>e.id),
        layout:'full' as const,dialogue:'',caption:''}))
  }))
  return {pages,rejected,single:selected.length===1?selected[0]:undefined,
    uncovered:events.filter(e=>!e.frames.some(id=>picks.has(id))).map(e=>e.id),
    review:reviewWindows(events,30-valid.length)}
}
export function enhancementDecision(reason:'isolated'|'unknown'|'budget'|'policy'|'outage',authorized:boolean){
  return {keepBase:reason!=='policy',continueQueue:authorized && reason==='isolated',
    reconcile:reason==='unknown',retryAutomatically:false}
}
