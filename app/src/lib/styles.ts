export const AI_STYLES = [
  { id: 'ghibli', name: '温暖手绘剧场', subtitle: '宫崎骏方向 · 水彩自然光', preview: 1 },
  { id: 'hojo', name: '都会写实漫画', subtitle: '北条司方向 · 精致人物墨线', preview: 2 },
  { id: 'american', name: '美式图像小说', subtitle: '粗墨线 · 半色调 · 戏剧光影', preview: 3 },
  { id: 'toriyama', name: '活力少年漫画', subtitle: '弹性造型 · 生动动作', preview: 4 },
  { id: 'vermilion', name: '大红漫画风', subtitle: '高饱和朱红 · 粗线 · 海报感', preview: 5 },
] as const
export type AiStyleId = typeof AI_STYLES[number]['id']
export type StyleId = 'watercolor' | 'urban' | 'romance' | 'noir' | 'retro' | 'paper' | 'painted' | 'cityInk' | 'delicate' | 'inkColor'

export const STYLES: Array<{ id: StyleId, name: string, subtitle: string, colors: string[], group: '黑白写实' | '彩色绘制' }> = [
  { id: 'noir', name: '黑白少年漫', subtitle: '粗线 · 网点 · 强节奏', colors: ['#151515', '#eeeeea'], group: '黑白写实' },
  { id: 'urban', name: '都市青年漫', subtitle: '克制 · 写实 · 电影感', colors: ['#273c48', '#d8a24a'], group: '黑白写实' },
  { id: 'cityInk', name: '都市墨写', subtitle: '硬线 · 灰阶 · 人物结构', colors: ['#16191c', '#a7adb0'], group: '黑白写实' },
  { id: 'retro', name: '昭和剧画', subtitle: '浓墨 · 颗粒 · 旧纸', colors: ['#322b25', '#d8c7a0'], group: '黑白写实' },
  { id: 'romance', name: '少女漫画', subtitle: '细线 · 留白 · 柔光', colors: ['#edbcc5', '#f6e9ed'], group: '黑白写实' },
  { id: 'painted', name: '温暖手绘', subtitle: '柔彩 · 自然光 · 童话感', colors: ['#6e9b78', '#f2cf83'], group: '彩色绘制' },
  { id: 'watercolor', name: '水彩剧场', subtitle: '淡彩 · 手绘 · 抒情', colors: ['#b8d8ba', '#f4d35e'], group: '彩色绘制' },
  { id: 'delicate', name: '恋爱清绘', subtitle: '浅彩 · 清透 · 柔和肤色', colors: ['#e8b6b3', '#b7d5d1'], group: '彩色绘制' },
  { id: 'inkColor', name: '彩墨写实', subtitle: '墨色 · 矿物彩 · 原图质感', colors: ['#1f3230', '#b56e4c'], group: '彩色绘制' },
  { id: 'paper', name: '清线日常', subtitle: '轻松 · 低饱和 · 温暖', colors: ['#9db29a', '#e8d8b7'], group: '彩色绘制' },
]

// 同一张六联样张，避免只凭渐变色块猜风格；0 为写实原影，1–5 为原片修饰。
export function styleSampleStyle(position: number) {
  return {
    backgroundImage: 'url(/styles/style-sheet.png)',
    backgroundSize: '300% 200%',
    backgroundPosition: `${(position % 3) * 50}% ${Math.floor(position / 3) * 100}%`,
  }
}
