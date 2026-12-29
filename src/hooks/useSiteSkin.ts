import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react'
import { DEFAULT_SITE_SKIN, isSiteSkin, type SiteSkin } from '@contracts/site-skins'

type Preference = SiteSkin | 'auto'
const PERSONAL = 'shengman:appearance'
const LAST_SITE = 'shengman:last-site-skin'
export const artwork: Record<SiteSkin, string> = {
  journal: '/journal-cover.webp', classic: '/cover.webp', blossom: '/blossom-cover.webp',
}
function read(key:string) {
  try { return localStorage.getItem(key) } catch { return null }
}
function remember(key:string, value:string) {
  try { localStorage.setItem(key, value) } catch { /* Preferences remain in memory for this tab. */ }
}
function personalSkin(): Preference {
  const value = read(PERSONAL)
  if (isSiteSkin(value)) return value
  // v78 auto-wrote classic for all visitors. Only blossom represented a definite user choice.
  return value === null && read('shengman_ui_theme') === 'blossom' ? 'blossom' : 'auto'
}
export function useSkinSettings() {
  const [preference, setPreference] = useState(personalSkin)
  const [site, setSite] = useState<SiteSkin>(() => {
    const last = read(LAST_SITE)
    return isSiteSkin(last) ? last : DEFAULT_SITE_SKIN
  })
  const active = preference === 'auto' ? site : preference
  useLayoutEffect(() => {
    document.documentElement.dataset.siteSkin = active
    document.documentElement.dataset.uiTheme = active
    document.querySelector('meta[name=theme-color]')?.setAttribute('content',
      active === 'journal' ? '#fbfaf6' : active === 'blossom' ? '#fff7fa' : '#ffda23')
  }, [active])
  useEffect(() => {
    let pending: AbortController | undefined
    const apply = (skin: unknown) => {
      if (!isSiteSkin(skin)) return
      setSite(skin)
      remember(LAST_SITE,skin)
    }
    const refresh = async () => {
      pending?.abort()
      const request = new AbortController()
      pending = request
      try {
        const response = await fetch('/api/site-skin',{cache:'no-store', signal:request.signal})
        if (response.ok) {
          const result = await response.json()
          if (!request.signal.aborted) apply(result.skin)
        }
      } catch { /* Retain the most recently confirmed skin while offline. */ }
    }
    function published(event:Event) {
      pending?.abort()
      apply((event as CustomEvent).detail)
    }
    function synced(event:StorageEvent) {
      if (event.key===PERSONAL) setPreference(personalSkin())
      if (event.key===LAST_SITE && isSiteSkin(event.newValue)) {
        pending?.abort()
        setSite(event.newValue)
      }
    }
    function visible() { if (!document.hidden) void refresh() }
    void refresh()
    document.addEventListener('visibilitychange',visible)
    window.addEventListener('shengman:skin',published)
    window.addEventListener('storage',synced)
    return () => {
      pending?.abort()
      document.removeEventListener('visibilitychange',visible)
      window.removeEventListener('shengman:skin',published)
      window.removeEventListener('storage',synced)
    }
  }, [])
  return { site, active, preference, choose(next:Preference) { remember(PERSONAL,next); setPreference(next) } }
}
export const SkinContext = createContext<ReturnType<typeof useSkinSettings> | null>(null)
export function useSiteSkin() {
  const settings = useContext(SkinContext)
  if (!settings) throw new Error('Missing app skin provider')
  return settings
}
