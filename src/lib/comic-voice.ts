import type { ComicPanel } from '@/types'

export type ComicVoiceMode = 'story' | 'caption' | 'source'
export type ComicVoiceOptions = {
  mode: ComicVoiceMode
  /** Set only on the built-in sample, never derived from a filename. */
  demo?: boolean
  /** Even cues that missed the edit window preclude inventing speech. */
  hasTranscript?: boolean
  sfx?: boolean
}

/**
 * Optional creative lettering, after evidence alignment. The two captions must
 * stand alone in caption-only mode. Dialogue is unattributed, never transcribed.
 * Lighting, colour and movement influence the choice, not identities or events.
 */
type Verse = [opening: string, question: string, answer: string, ending: string]

function voiceFor(panels: ComicPanel[]): Verse {
  const first = panels[0].metrics.brightness
  const last = panels[panels.length - 1].metrics.brightness
  const mean = (feature: 'brightness' | 'saturation' | 'warmth' | 'motion') =>
    panels.reduce((sum, panel) => sum + panel.metrics[feature], 0) / panels.length

  if (last - first > .17) return [
    '光从一条小缝里探头。', '能借我一点吗？', '咦，给了这么多！', '后来，整页都亮了。',
  ]
  if (first - last > .17) return [
    '光开始收拾行李了。', '这就要走啦？', '明天还来。', '我把最后一点亮，夹进书里。',
  ]
  if (panels.filter(p => (p.metrics.sceneChange ?? 0) >= .18).length >= 2) return [
    '今天的记忆有点跳格。', '刚才那一幕呢？', '往前翻两格！', '拼起来，刚好是这一天。',
  ]
  if (mean('motion') > .09 || panels.some(p => p.metrics.motion > .21)) return [
    '时间偷偷按了快进。', '看清了吗？', '只顾着眨眼了！', '还好，我可以把这几秒倒回去。',
  ]
  if (mean('brightness') < .31) return [
    '我在暗处等了一会儿。', '看得清吗？', '嘘，再等一下。', '眼睛慢慢习惯了，连黑也分出了深浅。',
  ]
  if (mean('warmth') > .09) return [
    '今天的光有点烫手。', '要打包吗？', '嗯，留到冬天。', '把这点暖意装进口袋，带走。',
  ]
  if (mean('warmth') < -.07) return [
    '今天想把时间冰起来。', '要加几块冰？', '加到不会化！', '以后想起这一秒，还会冒凉气。',
  ]
  if (mean('saturation') > .29) return [
    '今天打翻了调色盘。', '只能选一种？', '我全都要！', '干脆，把这一页当作色卡。',
  ]
  if (mean('saturation') < .065) return [
    '颜色请了一天假。', '空出来的地方呢？', '留给想象呀。', '光和影，刚好凑成一对。',
  ]
  if (mean('motion') < .025) return [
    '这几秒，时间像一张纸。', '能折起来吗？', '折到口袋那么小。', '哪天想念了，再慢慢展开。',
  ]
  if (mean('brightness') > .65) return [
    '今天的光亮得有点犯规。', '眯起眼睛试试？', '还是好亮呀。', '连回忆都晒得蓬松了。',
  ]
  return [
    '我给未来的自己寄了几秒钟。', '收到要回信吗？', '不用，记得拆开就好。', '落款只有两个字，今天。',
  ]
}

function caption(p: ComicPanel, line: string) {
  p.caption = line
  p.captionSource = '创作配文'
  p.captionTranscriptIndex = null
}

function dialogue(p: ComicPanel, line: string) {
  p.dialogue = line
  p.dialogueSource = '创作配文'
  p.dialogueTranscriptIndex = null
  p.speaker = ''
}

function movement(p: ComicPanel) {
  return Math.max(p.metrics.motion, p.metrics.sceneChange ?? 0)
}

function writeVerse(panels: ComicPanel[], bubbles: boolean) {
  const [opening, question, answer, ending] = voiceFor(panels)
  const last = panels.length - 1
  caption(panels[0], opening)
  if (!last) return
  if (last > 1 || !bubbles) caption(panels[last], ending)
  if (!bubbles) return

  // The reply lands on a visible change near the middle, not always frame 3.
  // Reserve the final image for the closing caption in strips of 4+ frames.
  let reply = Math.min(last, 2)
  const score = (i: number) => movement(panels[i]) - .45 * Math.abs(i / last - .6)
  for (let i = 3; i < last; i++) {
    if (score(i) > score(reply)) reply = i
  }
  const ask = Math.max(last > 1 ? 1 : 0, reply - Math.max(1, Math.round(last / 4)))
  dialogue(panels[ask], question)
  dialogue(panels[reply], answer)
}

function addAccents(panels: ComicPanel[]) {
  // Use editorial sound marks (page turn, shutter, sparkle). No claim is
  // made to have detected actual audio. Avoid stacking them on long cues.
  const candidates = panels.map((panel, i) => {
    const change = panel.metrics.brightness - (panels[i - 1] ?? panel).metrics.brightness
    const text = panel.caption.trim().length + panel.dialogue.trim().length
    const score = movement(panel) + Math.max(0, change) * .25 - text * .006
    const sound = change > .14 ? '叮！' : movement(panel) > .19 ? '唰——' : movement(panel) > .07 ? '嗖！' : '咔嚓'
    return { panel, i, score, sound, text }
  }).filter(({ panel, text }) => !panel.sfxDisabled && text <= 22 && !panel.ambience && !panel.sfx)
    .sort((a, b) => b.score - a.score)

  const chosen = panels.flatMap((p, i) => p.sfx && !p.sfxDisabled ? [i] : [])
  const limit = Math.min(3, Math.ceil(panels.length / 5))
  for (const { panel, i, sound } of candidates) {
    if (chosen.length >= limit) return
    if (chosen.some(j => Math.abs(i - j) < 2 || panels[j].sfx === sound)) continue
    panel.sfx = sound
    chosen.push(i)
  }
}

// Rain Letter is an authored six-shot scene. Index by source time so a
// skipped frame never shifts the letter, door or sunrise onto another shot.
const rainLetter = [
  { caption: '十年前，我说下个雨天就回来。', sfx: '沙沙' },
  { caption: '今晚，我终于赶上了末班车。', sfx: '哐当' },
  { dialogue: '还认得我吗？' },
  { caption: '这封没寄出的信，我改了整整十年。' },
  { dialogue: '我回来了。', sfx: '叩叩' },
  { dialogue: '嗯，伞放老地方吧。' },
]

/** Apply once to the local draft. Never mix fictional lines into source cues. */
export function applyComicVoice(panels: ComicPanel[], options: ComicVoiceOptions): ComicPanel[] {
  const next = panels.map(panel => ({ ...panel }))
  if (!next.length) return next
  const existing = options.hasTranscript || next.some(p => p.caption.trim() || p.dialogue.trim())
  const write = options.mode !== 'source' && !existing
  const effects = options.sfx ?? options.mode !== 'source'
  if (options.demo) {
    for (const panel of next) {
      const beat = rainLetter[Math.floor(panel.time / 2)]
      if (!beat) continue
      if (write && beat.caption) caption(panel, beat.caption)
      if (write && beat.dialogue && options.mode === 'story') dialogue(panel, beat.dialogue)
      if (effects && beat.sfx && !panel.sfxDisabled && !panel.sfx) panel.sfx = beat.sfx
    }
  } else {
    if (write) writeVerse(next, options.mode === 'story')
    if (effects) addAccents(next)
  }
  return next
}
