import { ART_FONT, glyphTransform, soundInk, titleInk, type InkArt } from './ink-art'
import type { ComicPanel } from '@/types'
import { buildComicPages, letteringLines, type Lettering } from './overlay-layout'
import { isFilmStyle } from './styles'
import { speechBubblePath, SPEECH_BUBBLE_HEIGHT, SPEECH_BUBBLE_WIDTH } from './speech-bubble'

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Same protected areas, text runs and closed speech contours as the on-site reader.
// Only calculated geometry and escaped display text are serialized into the file.
function artMarkup(art: InkArt, id: string) {
  const word = art.glyphs.map(g =>
    `<text transform="${glyphTransform(g)}" font-size="${g.size}">${escape(g.text)}</text>`
  ).join('')
  const inks = art.inks.map(ink =>
    `<use href="#${id}" x="${ink.dx}" y="${ink.dy}" stroke="${ink.color}" fill="${ink.color}" stroke-width="${ink.width}"/>`
  ).join('')
  const marks = art.marks.map(mark =>
    `<path d="${mark.path}" stroke="#161514" stroke-width="${art.outline}" fill="${mark.color}"/>`
  ).join('')
  return `<g stroke-linejoin="round" text-anchor="middle" dominant-baseline="central" font-family='${ART_FONT}' font-weight="400"><defs><g id="${id}">${word}</g></defs>${inks}${marks}</g>`
}

function lettering(item: Lettering, index: number, styleId: string) {
  const { kind, rect, width, height, bubble } = item
  const parts = ['<g transform="translate(' + Number(rect.x) + ' ' + Number(rect.y) + ')">']
  if (item.subtitle) {
    const { color, weight } = item.subtitle
    return parts[0] + letteringLines(item).map(line =>
      `<text x="${line.x}" y="${line.y}" text-anchor="middle" font-size="${line.fontSize}" font-weight="${weight}" fill="${color}">${escape(line.text)}</text>`
    ).join('') + '</g>'
  }
  if (kind === 'caption') {
    parts.push('<rect x="3" y="3" width="'+(width-6)+'" height="'+(height-6)+'" fill="#fffdf3" stroke="#161514" stroke-width="5"/>',
      '<rect x="6" y="6" width="12" height="'+(height-12)+'" fill="#ffdb31"/>')
  }
  if (bubble) {
    parts.push('<path fill="white" stroke="#161514" stroke-width="4" stroke-linejoin="round" transform="scale('+
      (width/SPEECH_BUBBLE_WIDTH)+' '+(height/SPEECH_BUBBLE_HEIGHT)+')" d="'+speechBubblePath(bubble.side,bubble.tip)+'"/>')
  }
  if (kind === 'sfx') return parts[0] + artMarkup(soundInk(item, styleId), 'sfx-' + index) + '</g>'
  const sound = kind === 'ambience'
  if (sound) parts.push('<g transform="rotate(-7 '+width/2+' '+height/2+')" paint-order="stroke fill" stroke-linejoin="round">')
  for (const line of letteringLines(item)) {
    const color = line.speaker ? '#64534c' : '#161514'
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
export function shareDocument(url: string, origin: string, panels: Printable[], name: string, styleId?: string) {
  const parsed = new URL(url)
  const token = parsed.searchParams.get('share')
  if (parsed.origin !== origin || !/^https?:$/.test(parsed.protocol) || !token || !/^[0-9a-f]{24}$/.test(token)) throw new Error('分享链接无效')
  const safeTitle = escape(name)
  const style = styleId || panels.find(panel => panel.redrawStyle)?.redrawStyle || 'noir'
  const art = titleInk(name, style)
  const headline = `<svg viewBox="0 0 ${art.width} ${art.height}"><title>${safeTitle}</title>${artMarkup(art, 'headline')}</svg>`
  const home = parsed.origin
  const reader = home+'/?share='+token
  const film = isFilmStyle(style)
  const pages = buildComicPages(panels.map(forLayout), style)
  const images = pages.map(group => {
    const cells = group.panels.map(({panel, layout, index})=>{
      const { width, height } = layout.frame
      const src = home+'/api/jobs/share/'+token+'/asset/'+index
      const wide = panel.layout==='half'?'half':'full'
      const screen = layout.screen
      const still = `<img alt="第 ${index + 1} 格" src="${src}"`
      const picture = screen
        ? `<div class="screen" style="top:${100*screen.y/height}%;height:${100*screen.height/height}%">` +
          (screen.fit === 'contain' ? `<img alt="" class="glow" src="${src}">` : '') +
          `${still} style="object-fit:${screen.fit};object-position:50% ${screen.position}%"></div>`
        : `${still} style="height:${100*height/layout.height}%">`
      return '<section class="'+wide+'" style="aspect-ratio:'+width+'/'+layout.height+'">'+picture+
        '<svg viewBox="0 0 '+width+' '+layout.height+'" dominant-baseline="central">'+layout.lettering.map(item=>lettering(item, index, style)).join('')+'</svg></section>'
    })
    return '<h2>'+String(Number(group.page)).padStart(2,'0')+'　'+(film?'REEL':'PAGE')+'</h2><article>'+cells.join('')+'</article>'
  }).join('')
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>'+safeTitle+' · 生漫</title>'+
    `<style>
    @font-face{font-family:"Ma Shan Zheng";src:url("${home}/fonts/ma-shan-zheng/regular.woff2") format("woff2");font-weight:400;font-display:swap}
    *{box-sizing:border-box}body{max-width:640px;margin:auto;background:#fffdf7;color:#161514;font:16px system-ui;padding:18px 16px 96px}
    header,footer,h2{display:flex;align-items:center;justify-content:space-between;gap:10px}
    strong,footer{background:#ffda24}strong{border:2px solid;border-radius:20px;padding:4px 12px}
    h1{overflow-wrap:anywhere;font-size:clamp(28px,7.5vw,46px);margin:28px 0 4px}small{color:#54524c}
    h2{font:700 14px monospace;margin:24px 0 10px}h2:after{content:'';height:1px;background:#cbc9bf;flex:1}
    article{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:10px}
    section{position:relative;overflow:hidden;background:radial-gradient(circle,#84776955 0 .8px,transparent 1px) 0 0/4px 4px #f4eddd}
    section:after{content:"";position:absolute;inset:0;border:2px solid;pointer-events:none}
    .full{grid-column:1/-1}img{display:block;width:100%;object-fit:contain}
    h1 svg{display:block;width:100%;height:auto}
    section svg{position:absolute;inset:0;width:100%;height:100%;font:800 16px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
    a{color:inherit;font-weight:bold;text-decoration:none}footer{position:fixed;bottom:0;left:0;right:0;padding:16px 10px calc(16px + env(safe-area-inset-bottom));justify-content:space-evenly;font-size:14px;border-top:2px solid}
    footer a:last-child{background:#161514;color:white;padding:10px 14px;border-radius:32px}
    .cinema{background:#171818;color:#f3ede4}.cinema small{color:#d7cabb}
    .cinema strong,.cinema footer{background:#e5caa1;color:#161514}
    .cinema h2{color:#e5caa1}.cinema h2:after{background:#49453f}
    .cinema section{background:black;container-type:inline-size}.cinema section:after{border:none}
    .screen{position:absolute;width:100%;overflow:hidden}
    .screen img{position:absolute;inset:0;height:100%}
    .screen .glow{object-fit:cover;filter:blur(2cqw) brightness(.52);transform:scale(1.16)}
    </style></head><body${film ? ' class="cinema"' : ''}>`+
    '<header><strong>生漫</strong><a href="'+reader+'">打开在线版 ↗</a></header><h1>'+headline+'</h1><small>图片需联网加载，撤销分享后不再提供。Live 原片回放请打开在线版。</small><main>'+images+'</main>'+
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
