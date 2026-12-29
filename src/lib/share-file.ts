import type { ComicPanel } from '@/types'
import { buildComicPages, letteringLines, type Lettering } from './overlay-layout'
import { speechBubblePath, SPEECH_BUBBLE_HEIGHT, SPEECH_BUBBLE_WIDTH } from './speech-bubble'

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Same protected areas, text runs and closed speech contours as the on-site reader.
// Only calculated geometry and escaped display text are serialized into the file.
function lettering(item: Lettering) {
  const { kind, rect, width, height, bubble } = item
  const parts = ['<g transform="translate(' + Number(rect.x) + ' ' + Number(rect.y) + ')">']
  if (kind === 'caption') {
    parts.push('<rect x="3" y="3" width="'+(width-6)+'" height="'+(height-6)+'" fill="#fffdf3" stroke="#161514" stroke-width="5"/>',
      '<rect x="6" y="6" width="12" height="'+(height-12)+'" fill="#ffdb31"/>')
  }
  if (bubble) {
    parts.push('<path fill="white" stroke="#161514" stroke-width="4" stroke-linejoin="round" transform="scale('+
      (width/SPEECH_BUBBLE_WIDTH)+' '+(height/SPEECH_BUBBLE_HEIGHT)+')" d="'+speechBubblePath(bubble.side,bubble.tip)+'"/>')
  }
  const sound = kind === 'sfx' || kind === 'ambience'
  if (sound) parts.push('<g transform="rotate(-7 '+width/2+' '+height/2+')" paint-order="stroke fill" stroke-linejoin="round">')
  for (const line of letteringLines(item)) {
    const color = line.speaker ? '#64534c' : kind === 'sfx' ? '#ed4a30' : '#161514'
    const position = ' x="'+line.x+'" y="'+line.y+'" text-anchor="'+(kind==='caption'?'start':'middle')+'" font-size="'+line.fontSize+'"'
    const stroke = sound ? ' stroke="white" stroke-width="'+line.fontSize*.13+'"' : ''
    parts.push('<text'+position+stroke+' fill="'+color+'">'+escape(line.text)+'</text>')
  }
  if (sound) parts.push('</g>')
  return parts.join('')+'</g>'
}

type Printable = Pick<ComicPanel, 'caption'|'dialogue'|'speaker'|'sfx'> & Partial<ComicPanel>
function forLayout(panel: Printable): ComicPanel {
  return {
    id:'', time:0, image:'', styledImage:'', ambience:'', subjectBox:null, shot:'中景',
    scene:'', action:'', expression:'', composition:'', evidence:'',
    metrics:{brightness:0,warmth:0,saturation:0,motion:0}, ...panel,
  }
}

// Images stay online so withdrawing a publication also stops future image loads.
// No JS, private videos, login credentials or locally stored URLs are embedded.
export function shareDocument(url: string, origin: string, panels: Printable[], name: string) {
  const parsed = new URL(url)
  const token = parsed.searchParams.get('share')
  if (parsed.origin !== origin || !/^https?:$/.test(parsed.protocol) || !token || !/^[0-9a-f]{24}$/.test(token)) throw new Error('分享链接无效')
  const safeTitle = escape(name)
  const home = parsed.origin
  const reader = home+'/?share='+token
  const pages = buildComicPages(panels.map(forLayout))
  const images = pages.map(group => {
    const cells = group.panels.map(({panel, layout, index})=>{
      const { width, height } = layout.frame
      const src = home+'/api/jobs/share/'+token+'/asset/'+index
      const wide = panel.layout==='half'?'half':'full'
      return '<section class="'+wide+'" style="aspect-ratio:'+width+'/'+layout.height+'">'+
        '<img alt="第 '+(index+1)+' 格" src="'+src+'" style="height:'+100*height/layout.height+'%">'+
        '<svg viewBox="0 0 '+width+' '+layout.height+'" dominant-baseline="central">'+layout.lettering.map(lettering).join('')+'</svg></section>'
    })
    return '<h2>'+String(Number(group.page)).padStart(2,'0')+'　PAGE</h2><article>'+cells.join('')+'</article>'
  }).join('')
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>'+safeTitle+' · 生漫</title>'+
    `<style>
    *{box-sizing:border-box}body{max-width:640px;margin:auto;background:#fffdf7;color:#161514;font:16px system-ui;padding:18px 16px 96px}
    header,footer,h2{display:flex;align-items:center;justify-content:space-between;gap:10px}
    strong,footer{background:#ffda24}strong{border:2px solid;border-radius:20px;padding:4px 12px}
    h1{overflow-wrap:anywhere;font-size:clamp(28px,7.5vw,46px);margin:28px 0 4px}small{color:#54524c}
    h2{font:700 14px monospace;margin:24px 0 10px}h2:after{content:'';height:1px;background:#cbc9bf;flex:1}
    article{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:10px}
    section{position:relative}.full{grid-column:1/-1}img{display:block;width:100%;object-fit:contain;border:2px solid}
    svg{position:absolute;inset:0;width:100%;height:100%;font:800 16px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
    a{color:inherit;font-weight:bold;text-decoration:none}footer{position:fixed;bottom:0;left:0;right:0;padding:16px 10px calc(16px + env(safe-area-inset-bottom));justify-content:space-evenly;font-size:14px;border-top:2px solid}
    footer a:last-child{background:#161514;color:white;padding:10px 14px;border-radius:32px}
    </style></head><body>`+
    '<header><strong>生漫</strong><a href="'+reader+'">打开在线版 ↗</a></header><h1>'+safeTitle+'</h1><small>图片需联网加载，撤销分享后不再提供。Live 原片回放请打开在线版。</small><main>'+images+'</main>'+
    '<footer><a href="'+reader+'">打开原作，去点赞</a><a href="'+home+'/login?mode=register&amp;ref='+token+'">注册生漫，制作同款</a></footer></body></html>'
}

export function downloadShare(...params:Parameters<typeof shareDocument>){
  const blob = new Blob([shareDocument(...params)],{type:'text/html;charset=utf-8'})
  const element=document.createElement('a')
  element.href=URL.createObjectURL(blob)
  element.download='生漫-分享.html'
  document.body.appendChild(element)
  element.click()
  element.remove()
  setTimeout(()=>URL.revokeObjectURL(element.href),30000)
}
