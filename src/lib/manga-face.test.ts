import { describe, expect, it } from 'vitest'
import { faceBounds } from './manga-face'

describe('漫画头像避让范围', () => {
  it('空镜不添加人物区域', () => {
    expect(faceBounds([])).toBeUndefined()
  })
  it('多张脸取共同保护区域，裁切后不得越出画格', () => {
    const face = (x: number, y: number) => Array.from({length:478}, () => ({x,y}))
    expect(faceBounds([face(-.03,.2),face(.8,1.1)])).toEqual({x:0,y:20,width:80,height:80})
  })
})
