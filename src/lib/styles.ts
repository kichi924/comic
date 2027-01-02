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
type Card<Id extends string> = {
  id: Id
  sample: number
  name: string
  subtitle: string
  colors: string[]
  group: '黑白写实' | '彩色绘制' | '电影胶片'
}

export const FILM_STYLES = [
  { id: 'filmSummer', sample: 0, name: '镰仓初夏', subtitle: '日系负片 · 青绿海风 · 透亮肤色', colors: ['#477877', '#fdeace'], group: '电影胶片' },
  { id: 'filmRose', sample: 3, name: '樱花来信', subtitle: '柔焦人像 · 粉雾高光 · 奶油白', colors: ['#84556b', '#ffdad9'], group: '电影胶片' },
  { id: 'filmAmber', sample: 4, name: '落日尽头', subtitle: '钨丝灯光 · 琥珀暖调 · 红色光晕', colors: ['#774237', '#ffcc7c'], group: '电影胶片' },
  { id: 'filmJade', sample: 2, name: '旺角夜雨', subtitle: '港风夜戏 · 墨绿暗部 · 金色灯影', colors: ['#124645', '#edd488'], group: '电影胶片' },
  { id: 'filmBlue', sample: 1, name: '蓝调时刻', subtitle: '暮色冷调 · 深蓝阴影 · 低饱和', colors: ['#263459', '#b1d4e9'], group: '电影胶片' },
  { id: 'filmChrome', sample: 5, name: '公路假日', subtitle: '复古反转片 · 砖红 · 孔雀蓝', colors: ['#126576', '#df7347'], group: '电影胶片' },
  { id: 'filmNight', sample: 2, name: '午夜霓虹', subtitle: '高感夜景 · 蓝紫暗部 · 玫红灯色', colors: ['#353674', '#fe7494'], group: '电影胶片' },
  { id: 'filmSilver', sample: 4, name: '银盐黑白', subtitle: '黑白胶片 · 高反差 · 粗颗粒', colors: ['#202020', '#ececec'], group: '电影胶片' },
] as const satisfies readonly Card<string>[]

export type FilmStyleId = (typeof FILM_STYLES)[number]['id']
export function isFilmStyle(id?: string | null): id is FilmStyleId {
  return FILM_STYLES.some(film => film.id === id)
}

// 旧画风仍可重剪和重绘，新增作品只展示新款。
export const LEGACY_STYLES = [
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
] as const

export type InkStyleId = 'manga' | (typeof LEGACY_STYLES)[number]['id']
export type AnimeStyle = 'manga' | 'mangaMono' | 'mangaSketch' | 'mangaBlush'
export function isAnimeStyle(id?:string | null): id is AnimeStyle {
  return id==='manga' || id==='mangaMono' || id==='mangaSketch' || id==='mangaBlush'
}
export type StyleId = InkStyleId | AnimeStyle | FilmStyleId
export const STYLES: Card<StyleId>[] = [
  { id: 'manga', sample:0, name: 'AI 日漫人物', subtitle: '赛璐璐 · 明快夏色', colors: ['#352333','#fea595'], group: '彩色绘制' },
  { id: 'mangaMono', sample:2, name: 'AI 黑白日漫', subtitle: '浓墨勾线 · 漫画网点', colors: ['#151515', '#eeeeea'], group: '黑白写实' },
  { id: 'mangaBlush', sample:5, name: '花漾少女', subtitle: '柔彩淡墨 · 樱粉水色', colors: ['#a95361','#ffe4ce'], group: '彩色绘制' },
  { id: 'mangaSketch', sample:4, name: '日漫原稿', subtitle: '钢笔线稿 · 原纸留白', colors: ['#222035','#fffdf6'], group: '黑白写实' },
  ...FILM_STYLES,
]

// 同一张六联样张，避免只凭渐变色块猜风格；0 为写实原影，1–5 为原片修饰。
export function styleSampleStyle(position: number) {
  return {
    backgroundImage: 'url(/styles/style-sheet.png)',
    backgroundSize: '300% 200%',
    backgroundPosition: `${(position % 3) * 50}% ${Math.floor(position / 3) * 100}%`,
  }
}
