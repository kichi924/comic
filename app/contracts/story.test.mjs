import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,enhancementDecision} from './story.ts'
const f=Array.from({length:30},(_,i)=>({id:String(i),time:i*5,usable:true}))
const a={id:'A',start:0,end:5,actor:'P1',frames:['1'],before:'',action:'拿着冰淇淋',after:'手中',importance:4}
const b={...a,id:'B',start:10,end:20,frames:['3'],before:'地面',action:'低头',after:''}
const run=(frames,rows=[])=>plan(frames,rows,150,'rev1')
test('no input and single still',()=>{
 assert.equal(run([]).pages.length,0)
 assert.equal(run(f.slice(0,1)).single.id,'0')
})
test('time draft for 2–30 frames',()=>{
 for(let i=2;i<=30;i++){
  const {pages}=run(f.slice(0,i))
  assert.ok(pages.length && pages.every(p=>p.panels.length>=2&&p.panels.length<=5))
  const p=pages.flatMap(x=>x.panels)
  assert.equal(p[0].time,0);assert.equal(p.at(-1).time,(i-1)*5)
  assert.equal(new Set(p.map(x=>x.panelId)).size,p.length)
 }
})
test('reject invalid evidence',()=>assert.deepEqual(run(f,[{...a,frames:['20']}]).rejected,['A']))
test('review gap within frame budget',()=>{
 assert.deepEqual(run(f.slice(0,6),[b,a]).review,[6.25,7.5,8.75])
 assert.deepEqual(run(f,[b,a]).review,[])
})
test('overlap and stable replay',()=>{
 const rows=[a,{...a,id:'C'}],r=run(f,rows)
 assert.deepEqual(r,run([...f].reverse(),rows))
 assert.deepEqual(r.pages.flatMap(p=>p.panels).find(p=>p.sourceId==='1').eventIds,['A','C'])
})
test('duplicate sources rejected',()=>assert.throws(()=>run([f[0],f[0]])))
test('unknown charge never auto submits',()=>{
 assert.equal(enhancementDecision('unknown',true).continueQueue,false)
 assert.equal(enhancementDecision('isolated',true).continueQueue,true)
 assert.equal(enhancementDecision('isolated',false).continueQueue,false)
})
