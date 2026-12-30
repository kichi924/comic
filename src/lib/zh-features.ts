// 16 kHz, 25 ms Povey window, 10 ms shift, 80 log-mel bins, snip_edges=false.
// Matches the input conventions of k2-fsa's offline Zipformer CTC.
const windowFn = Float64Array.from({length:400},(_,i)=>(.5-.5*Math.cos(2*Math.PI*i/399))**.85)
const angle = (i:number)=>-2*Math.PI*i/512
const cos = Float64Array.from({length:256},(_,i)=>Math.cos(angle(i)))
const sin = Float64Array.from({length:256},(_,i)=>Math.sin(angle(i)))
const reverse = Array.from({length:512},(_,i)=>parseInt(i.toString(2).padStart(9,'0').split('').reverse().join(''),2))
const mel = (f:number)=>Math.log1p(f/700)
const bands = Array.from({length:256},(_,k)=>(mel(k*16000/512)-mel(20))*81/(mel(8000)-mel(20))-1)
export function logMel(samples:Float32Array) {
  const count = Math.floor((samples.length+80)/160)
  const bins = new Float32Array(count*80)
  const real = new Float64Array(512), imag = new Float64Array(512), frame = new Float64Array(400)
  for(let t=0;t<count;t++){
    let sum=0
    for(let i=0;i<400;i++){
      const pos=t*160+i-120
      const n=pos<0?-pos-1:pos>=samples.length?2*samples.length-pos-1:pos
      sum+=frame[i]=samples[n]??0
    }
    const dc=sum/400
    real.fill(0);imag.fill(0)
    for(let i=0;i<400;i++)real[reverse[i]]=(frame[i]-dc-.97*(frame[Math.max(i-1,0)]-dc))*windowFn[i]
    for(let step=1;step<512;step*=2){
      for(let a=0;a<512;a+=step*2)for(let i=0;i<step;i++){
        const l=a+i,r=l+step,k=i*256/step
        const x=real[r]*cos[k]-imag[r]*sin[k],y=imag[r]*cos[k]+real[r]*sin[k]
        real[r]=real[l]-x;imag[r]=imag[l]-y
        real[l]+=x;imag[l]+=y
      }
    }
    const offset=t*80
    for(let k=1;k<256;k++){
      const value=real[k]**2+imag[k]**2
      const j=Math.floor(bands[k]),w=bands[k]-j
      if(j>=0 && j<80)bins[offset+j]+=value*(1-w)
      if(j>=-1 && j<79)bins[offset+j+1]+=value*w
    }
    for(let j=offset;j<offset+80;j++)bins[j]=Math.log(Math.max(bins[j],1.1920929e-7))
  }
  return bins
}

// Inverse printable byte ranges of icefall BBPE. Decode after joining partial UTF-8 pieces.
export function bytesToText(pieces:string) {
  const bytes:number[]=[]
  for(const c of pieces){
    if(c==='▁')continue
    const n=c.charCodeAt(0)
    bytes.push(n>=384?n-167:n>=330?n-166:n>=321?n-165:n>=308?n-163:n>=288?n-161:n>=256?n-256:n)
  }
  return new TextDecoder().decode(new Uint8Array(bytes)).replaceAll('�','').trim()
}

export function decodeCtc(scores:Float32Array, vocab:string[], start:number, end:number){
  const result:{start:number,end:number,text:string}[]=[]
  let prev=0, first=0, last=0, pieces=''
  const flush=()=>{
    const text=bytesToText(pieces)
    if(text && end>first) {
      const previous=result.at(-1)
      if(previous && previous.end>first){
        first=Math.max(first,(previous.end+first)/2)
        previous.end=first
      }
      result.push({start:first,end:Math.min(last+.24,end),text})
    }
    pieces=''
  }
  for(let i=0;i<scores.length;i+=vocab.length){
    let best=0
    for(let j=1;j<vocab.length;j++) if(scores[i+j]>scores[i+best]) best=j
    const at=start+i/vocab.length*.04
    if(best>2 && best!==prev && at<end){
      const item=vocab[best]
      if(pieces && item.startsWith('▁') && (at-last>.48 || bytesToText(pieces).length>=22))flush()
      if(!pieces)first=Math.max(start,at-.16)
      last=at
      pieces+=item
    }
    prev=best
  }
  flush()
  return result
}
