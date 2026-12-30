import * as ort from 'onnxruntime-web/wasm'
import loader from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import binary from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { logMel, decodeCtc } from './zh-features'
ort.env.wasm.numThreads=1
ort.env.wasm.wasmPaths={mjs:new URL(loader,self.location.origin).href,wasm:new URL(binary,self.location.origin).href}
async function run(pcm:Float32Array){
  const root='/zh-ctc-v1/'
  const tokens=await fetch(root+'tokens.txt')
  if(!tokens.ok)throw new Error('缺少普通话词表')
  const vocab=(await tokens.text()).trim().split('\n').map(line=>line.slice(0,line.lastIndexOf(' ')))
  if(vocab.length!==1000)throw new Error('普通话词表版本不匹配')
  const model=await ort.InferenceSession.create(root+'model.int8.onnx',{executionProviders:['wasm'],logSeverityLevel:3,graphOptimizationLevel:'basic'})
  const segments=[]
  // Split at a nearby low-energy valley so even three-minute files have bounded attention memory.
  let start=0
  while(start<pcm.length){
    let end=pcm.length
    if(end-start>16*16000){
      let best=Infinity
      for(let pos=start+11*16000;pos<=start+15*16000;pos+=800){
        let energy=0
        for(let n=pos-800;n<pos+800;n++)energy+=pcm[n]**2
        if(energy<best){best=energy;end=pos}
      }
    }
    const wave=new Float32Array(end-start+4800)
    wave.set(pcm.subarray(start,end))
    const features=logMel(wave)
    const length=features.length/80
    const outputs=await model.run({
      [model.inputNames[0]]: new ort.Tensor('float32',features,[1,length,80]),
      [model.inputNames[1]]: new ort.Tensor('int64',BigInt64Array.of(BigInt(length)),[1]),
    })
    const logits=outputs[model.outputNames[0]]
    if(logits.dims[2]!==vocab.length)throw new Error('模型输出不匹配')
    segments.push(...decodeCtc(logits.data as Float32Array,vocab,start/16000,end/16000))
    start=end
    self.postMessage({progress:start/pcm.length})
  }
  await model.release()
  postMessage({segments})
}
self.onmessage=(event)=>{run(event.data).catch(e=>postMessage({error:String(e)}))}
