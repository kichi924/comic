import { AI_STYLES, STYLES, type AiStyleId, type StyleId } from './styles'

export type CreationMode = 'faithful' | 'redraw'
export type StyleChoice = { selected: boolean, creationMode: CreationMode, style: StyleId, aiStyle: AiStyleId }
export const STYLE_CHOICE_KEY = 'shengman_style_choice_v1'

export const STYLE_SHOWCASE = [
  ...STYLES.map((item, index) => ({ ...item, creationMode: 'faithful' as const, id: item.id, preview: index % 4 })),
  ...AI_STYLES.map(item => ({ ...item, creationMode: 'redraw' as const, id: item.id, preview: item.preview })),
]

export function styleShowcaseImage(item: (typeof STYLE_SHOWCASE)[number]) {
  if (item.creationMode === 'faithful') return `/styles/local-${item.id}.jpg`
  return item.image
}

export function stylePreview(creationMode: CreationMode, style: StyleId, aiStyle: AiStyleId) {
  return STYLE_SHOWCASE.find(item => item.creationMode === creationMode && item.id === (creationMode === 'redraw' ? aiStyle : style)) || STYLE_SHOWCASE[0]
}

export function styleConfirmationState(step: number, busy: boolean, dirty: boolean, mode: CreationMode) {
  if (step !== 2 && step !== 3) return { disabled: false, label: '完成', reason: '' }
  if (busy) return { disabled: true, label: '本批仍在生成，完成后可换', reason: '正在保存本批漫画；为避免重复提交和重复扣费，完成后即可应用新风格。' }
  if (!dirty) return { disabled: true, label: '当前已使用这个风格', reason: '请选择与当前不同的风格，应用按钮就会启用。' }
  return { disabled: false, label: mode === 'faithful' ? '应用并重新漫画化' : '确认并按格重绘', reason: mode === 'faithful' ? '将重新处理全部画面。' : '将按格发起新的 AI 重绘，并保留现有文案。' }
}

export function readStyleChoice(): StyleChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(STYLE_CHOICE_KEY) || 'null')
    // Each new visit starts with a free visual style. Paid generation requires an explicit selection.
    if (saved?.selected && STYLES.some(item=>item.id===saved.style) && AI_STYLES.some(item=>item.id===saved.aiStyle))
      return { ...saved, creationMode:'faithful' }
  } catch { /* 无存储权限时仍可在本次会话选择 */ }
  return { selected: false, creationMode: 'faithful', style: 'manga', aiStyle: 'ghibli' }
}
