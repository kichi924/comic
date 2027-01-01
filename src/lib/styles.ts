import { AI_STYLE_IDS, type AiStyleId } from '@contracts/comic-rules'

export const AI_STYLES = [
  { id: AI_STYLE_IDS[0], name: '治愈手绘', subtitle: '水彩光影 · 夏日物语', preview: 0, image: '/styles/ai-0.webp' },
  { id: AI_STYLE_IDS[1], name: '黑白日漫', subtitle: '都市线稿 · 细腻网点', preview: 1, image: '/styles/ai-1.webp' },
  { id: AI_STYLE_IDS[4], name: '霓虹美漫', subtitle: '浓烈撞色 · 戏剧光影', preview: 2, image: '/styles/ai-2.webp' },
  { id: AI_STYLE_IDS[2], name: '热血少年', subtitle: '明快平涂 · 动感速度线', preview: 3, image: '/styles/ai-3.webp' },
  { id: AI_STYLE_IDS[3], name: '心动少女', subtitle: '清透柔光 · 浪漫恋曲', preview: 4, image: '/styles/ai-4.webp' },
  { id: AI_STYLE_IDS[5], name: '朱砂国漫', subtitle: '赤红墨色 · 海报张力', preview: 5, image: '/styles/ai-5.webp' },
] as const satisfies ReadonlyArray<{ id: AiStyleId, name: string, subtitle: string, preview: number, image?: string }>
export type { AiStyleId } from '@contracts/comic-rules'
export type StyleId = 'manga' | 'watercolor' | 'urban' | 'romance' | 'noir' | 'retro' | 'paper' | 'painted' | 'cityInk' | 'delicate' | 'inkColor'

export const STYLES: Array<{ id: StyleId, name: string, subtitle: string, colors: string[], group: '黑白写实' | '彩色绘制' }> = [
  { id: 'manga', name: 'AI 日漫人物', subtitle: '本机 AI · 五官重绘 · 赛璐璐', colors: ['#352333','#fea595'], group: '彩色绘制' },
  { id: 'painted', name: '温暖手绘', subtitle: '柔彩 · 自然光 · 童话感', colors: ['#6e9b78', '#f2cf83'], group: '彩色绘制' },
  { id: 'delicate', name: '恋爱清绘', subtitle: '浅彩 · 清透 · 柔和肤色', colors: ['#e8b6b3', '#b7d5d1'], group: '彩色绘制' },
  { id: 'watercolor', name: '水彩剧场', subtitle: '淡彩 · 手绘 · 抒情', colors: ['#b8d8ba', '#f4d35e'], group: '彩色绘制' },
  { id: 'noir', name: '黑白少年漫', subtitle: '粗线 · 网点 · 强节奏', colors: ['#151515', '#eeeeea'], group: '黑白写实' },
  { id: 'romance', name: '少女漫画', subtitle: '细线 · 留白 · 柔光', colors: ['#edbcc5', '#f6e9ed'], group: '黑白写实' },
  { id: 'inkColor', name: '彩墨写实', subtitle: '墨色 · 矿物彩 · 原图质感', colors: ['#1f3230', '#b56e4c'], group: '彩色绘制' },
  { id: 'paper', name: '清线日常', subtitle: '轻松 · 低饱和 · 温暖', colors: ['#9db29a', '#e8d8b7'], group: '彩色绘制' },
  { id: 'urban', name: '都市青年漫', subtitle: '克制 · 写实 · 电影感', colors: ['#273c48', '#d8a24a'], group: '黑白写实' },
  { id: 'cityInk', name: '都市墨写', subtitle: '硬线 · 灰阶 · 人物结构', colors: ['#16191c', '#a7adb0'], group: '黑白写实' },
  { id: 'retro', name: '昭和剧画', subtitle: '浓墨 · 颗粒 · 旧纸', colors: ['#322b25', '#d8c7a0'], group: '黑白写实' },
]

// 同一张六联样张，避免只凭渐变色块猜风格；0 为写实原影，1–5 为原片修饰。
export function styleSampleStyle(position: number) {
  return {
    backgroundImage: 'url(/styles/style-sheet.png)',
    backgroundSize: '300% 200%',
    backgroundPosition: `${(position % 3) * 50}% ${Math.floor(position / 3) * 100}%`,
  }
}
