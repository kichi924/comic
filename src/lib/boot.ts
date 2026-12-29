declare global {
  interface Window {
    __frameBoot?: {
      stage: (step: 1 | 2 | 3 | 4, text: string) => void
      ready: () => void
      fail: (text: string) => void
    }
    __frameBootTimer?: number
  }
}

export const boot = {
  stage(step: 1 | 2 | 3 | 4, text: string) { window.__frameBoot?.stage(step, text) },
  ready() { window.__frameBoot?.ready() },
  fail(text: string) { window.__frameBoot?.fail(text) },
}
