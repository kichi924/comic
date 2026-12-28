import { AI_STYLES, STYLES, type AiStyleId, type StyleId } from './styles'

export type CreationMode = 'faithful' | 'redraw'
export type StyleChoice = { selected: boolean, creationMode: CreationMode, style: StyleId, aiStyle: AiStyleId }
export const STYLE_CHOICE_KEY = 'shengman_style_choice_v1'

export const STYLE_SHOWCASE = [
  ...STYLES.map((item, index) => ({ ...item, creationMode: 'faithful' as const, id: item.id, preview: index % 4 })),
  ...AI_STYLES.map(item => ({ ...item, creationMode: 'redraw' as const, id: item.id, preview: item.preview })),
]

export function stylePreview(creationMode: CreationMode, style: StyleId, aiStyle: AiStyleId) {
  return STYLE_SHOWCASE.find(item => item.creationMode === creationMode && item.id === (creationMode === 'redraw' ? aiStyle : style)) || STYLE_SHOWCASE[0]
}

export function readStyleChoice(): StyleChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(STYLE_CHOICE_KEY) || 'null')
    if (saved?.selected && (saved.creationMode === 'faithful' || saved.creationMode === 'redraw')) return saved
  } catch { /* 无存储权限时仍可在本次会话选择 */ }
  return { selected: false, creationMode: 'faithful', style: 'noir', aiStyle: 'ghibli' }
}
