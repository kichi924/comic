import { expect,it } from 'vitest'
import { logMel,bytesToText,decodeCtc } from './zh-features'
it('静音的声学特征稳定，不从 CTC 空白猜字',()=>{
  const features=logMel(new Float32Array(16000))
  expect(features).toHaveLength(8000)
  expect(features.every(n=>Number.isFinite(n) && n<0)).toBe(true)
  expect(decodeCtc(new Float32Array(4),['a','b','c','d'],0,2)).toEqual([])
})
it('还原普通话字节并折叠连续重复标记，空白后同字可以再次出现',()=>{
  const text=bytesToText('▁ƎĽĥ')
  expect(text).toBe('的')
  expect(decodeCtc(Float32Array.of(0,0,0,1,0,0,0,1,1,0,0,0,0,0,0,1),['','','','▁ƎĽĥ'],0,.2)).toEqual([{text:'的的',start:0,end:.2}])
})
