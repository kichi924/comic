import { describe, it, expect } from 'vitest'
import { publicSnapshot } from '../../api/share'
import { shareDocument } from '../../src/lib/share-file'
import { scrubValue } from '../../api/lib/scrub'
const original = 'comic/alice/film/original.jpg'
const panel = { imageKey:original, styledImageKey:'comic/alice/film/styled.jpg',caption:'今晚',dialogue:'你好',time:1,sfx:'',speaker:'',motionEnabled:true,motionSrc:'blob:private',liveFrames:['private'],evidence:'private',id:'private' }
describe('公开阅读边界',()=>{
  it('只发布展示层，静态分享不会携带原图、转写、私有标识、旧 Live',()=>{
    const output=publicSnapshot({panels:[panel],hint:'private',storyBeats:['private']},'alice',[],'film')
    expect(JSON.stringify(output)).not.toContain('private')
    expect(JSON.stringify(output)).not.toContain(original)
    expect(output.panels[0].motionEnabled).toBe(false)
    expect(output.panels[0].dialogue).toBe('你好')
  })
  it('仅显式选择的动态格附带本次授权的帧',()=>{
    const output=publicSnapshot({panels:[panel,{...panel,motionEnabled:false}]},'alice',[{index:0,frames:['a','b']},{index:1,frames:['x','y']}],'film')
    expect(output.panels[0].liveFrames).toEqual(['a','b'])
    expect(output.panels[1].liveFrames).toBeUndefined()
  })
  it('拒绝跨作品及跨账号素材',()=>{
    expect(()=>publicSnapshot({panels:[panel]},'bob',[],'film')).toThrow()
    expect(()=>publicSnapshot({panels:[panel]},'alice',[],'other')).toThrow()
  })
  it('HTML 分享转义作者文字并保留注册回流，限制站点',()=>{
    const token='a'.repeat(24),origin='https://example.org',url=origin+'/?share='+token
    const html=shareDocument(url,origin,[{...panel,dialogue:'<script>alert(1)</script>'}],'<script>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('/login?mode=register&amp;ref='+token)
    expect(html).not.toContain(original)
    expect(html).toContain('<path fill="white"')
    expect(html).toContain('<rect x="3"')
    expect(html).not.toContain('private')
    expect(html).toContain('/api/jobs/share/'+token+'/asset/0')
    expect(()=>shareDocument(url,'https://example.net',[panel],'x')).toThrow()
    expect(scrubValue('/api/jobs/share/'+token+'/asset/1')).not.toContain(token)
  })
})
