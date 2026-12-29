// Skin IDs describe the website shell. Comic generation styles are independent.
export const SITE_SKINS = ['journal', 'classic', 'blossom'] as const
export type SiteSkin = (typeof SITE_SKINS)[number]
export const DEFAULT_SITE_SKIN: SiteSkin = 'journal'
export const SITE_SKIN_NAMES: Record<SiteSkin, string> = {
  journal: '晴日手记',
  classic: '明黄漫画',
  blossom: '樱花粉',
}

export function isSiteSkin(value: unknown): value is SiteSkin {
  return SITE_SKINS.some(skin => skin === value)
}
