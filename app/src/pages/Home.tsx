import { Brand } from '@/components/Brand'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowDownToLine, ArrowLeft, ArrowRight, Brush, Check, CheckCircle2, Clapperboard, Coins, LayoutGrid, LoaderCircle, LockKeyhole, MoveHorizontal, Play, Plus, RefreshCw, Save, Settings2, Sparkles, Trash2, Upload, Volume2, X } from 'lucide-react'
import { toast } from 'sonner'
import { AI_STYLES, STYLES, styleSampleStyle, type AiStyleId, type StyleId } from '@/lib/styles'
import type { ComicPanel } from '@/types'
import { ComicStrip } from '@/components/ComicStrip'
import { ProcessingGate } from '@/components/ProcessingGate'
import { boot } from '@/lib/boot'
import { apiFetch } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useNavigate } from 'react-router'
import type { AudioAnalysis } from '@/lib/audio'
import { balanceHalfPanels, pageBudget, pageCount, recommendMotion } from '@contracts/comic-rules'
import { persistComicResult } from '@/lib/job-result'
import { log } from '@/lib/logger'
import type { OverlayKind } from '@/lib/overlay-layout'
import type { JobCheckpoints } from '@/lib/job-progress'
import { readStyleChoice, STYLE_CHOICE_KEY, STYLE_SHOWCASE, stylePreview, type CreationMode } from '@/lib/style-showcase'
import { bindClientLifecycle, ensureClientSession, startClientSession, traceClientEvent } from '@/lib/client-session'

const STEPS = ['上传视频', '智能解析', '确认分镜', '阅读长漫']
type UiTheme = 'classic' | 'blossom'
const THEME_KEY = 'shengman_ui_theme'
function initialTheme(): UiTheme {
  try { return localStorage.getItem(THEME_KEY) === 'blossom' ? 'blossom' : 'classic' }
  catch { return 'classic' }
}
type UsageCost = { inputTokens: number, outputTokens: number, rmb: number, credits: number }

export default function Home() {
  const [step, setStep] = useState(0)
  const [uiTheme, setUiTheme] = useState<UiTheme>(initialTheme)
  const [panels, setPanels] = useState<ComicPanel[]>([])
  const [title, setTitle] = useState('未命名故事')
  const [hint, setHint] = useState('')
  const [centralIdea, setCentralIdea] = useState('')
  const [storyBeats, setStoryBeats] = useState<Array<{ id: string, summary: string, narrativePurpose: string, sourceIndexes: number[] }>>([])
  const initialStyle = useRef(readStyleChoice()).current
  const [style, setStyle] = useState<StyleId>(initialStyle.style)
  const [creationMode, setCreationMode] = useState<CreationMode>(initialStyle.creationMode)
  const [aiStyle, setAiStyle] = useState<AiStyleId>(initialStyle.aiStyle)
  const [styleSelected, setStyleSelected] = useState(initialStyle.selected)
  const [styleCarouselIndex, setStyleCarouselIndex] = useState(0)
  const [styleCarouselPaused, setStyleCarouselPaused] = useState(false)
  const [styleDragX, setStyleDragX] = useState(0)
  const [styleTrackAnimated, setStyleTrackAnimated] = useState(false)
  const styleDragStart = useRef<{ x: number, y: number, pointerId: number } | null>(null)
  const styleSwipeSurfaceRef = useRef<HTMLDivElement>(null)
  const styleTrackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [savedCheckpoints, setSavedCheckpoints] = useState<JobCheckpoints>({})
  const [wallet, setWallet] = useState(0)
  const [cost, setCost] = useState<UsageCost | null>(null)
  const [selected, setSelected] = useState(0)
  const [fileName, setFileName] = useState('')
  const [duration, setDuration] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [progressLabel, setProgressLabel] = useState('')
  const [error, setError] = useState('')
  const [analysisModel, setAnalysisModel] = useState('')
  const [audioAnalysis, setAudioAnalysis] = useState<AudioAnalysis>({ status: 'no_audio', transcript: '', segments: [] })
  const [speechLanguage, setSpeechLanguage] = useState<'zh' | 'en'>(() => navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en')
  const [exporting, setExporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveStatus, setSaveStatus] = useState('')
  const [claiming, setClaiming] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [styleOpen, setStyleOpen] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)
  const [resumeNeeded, setResumeNeeded] = useState(false)
  const [draftMode, setDraftMode] = useState<CreationMode>('faithful')
  const [draftStyle, setDraftStyle] = useState<StyleId>('noir')
  const [draftAiStyle, setDraftAiStyle] = useState<AiStyleId>('ghibli')
  const fileRef = useRef<HTMLInputElement>(null)
  const visualBibleRef = useRef({ characters: '', mood: '' })
  const styledFrameCache = useRef(new Map<string, string>())
  const { user, isAuthenticated } = useAuth()
  const navigate = useNavigate()
  const [jobs, setJobs] = useState<any[]>([])
  const [jobsOpen, setJobsOpen] = useState(false)
  const [shareUrl, setShareUrl] = useState('')
  const [sharing, setSharing] = useState(false)
  const activeJob = useRef('')
  const lastFile = useRef<File | null>(null)
  const mediaObjectUrl = useRef('')
  const processingStarted = useRef(0)
  const attemptedAutoResume = useRef(false)
  const jobHeaders = { 'content-type': 'application/json' }
  const patchJob = async (id: string, data: any) => {
    if (!id) return
    const { patchJobWithRecovery } = await import('@/lib/job-save')
    const response = await patchJobWithRecovery(id, data)
    if (response?.job?.payload?.checkpoints) setSavedCheckpoints(response.job.payload.checkpoints)
    if (response?.recovered) setProgressLabel('网络已恢复，服务器已确认保存成功')
    return response
  }
  const finalizeJob = async (id: string, result: any, stage = '漫画已完成') => {
    const { finalizeJobWithRecovery } = await import('@/lib/job-save')
    const response = await finalizeJobWithRecovery(id, result, stage, label => { setSaveStatus(label); setProgressLabel(label) })
    const checkpoints = response?.checkpoints || response?.job?.payload?.checkpoints
    if (checkpoints) setSavedCheckpoints(checkpoints)
    setSaveStatus('服务器已确认完整作品与最终检查点')
    return response
  }
  const commitStyleChoice = (nextMode: CreationMode, nextStyle: StyleId, nextAiStyle: AiStyleId) => {
    const preview = stylePreview(nextMode, nextStyle, nextAiStyle)
    const previewIndex = STYLE_SHOWCASE.findIndex(item => item.creationMode === preview.creationMode && item.id === preview.id)
    setCreationMode(nextMode); setStyle(nextStyle); setAiStyle(nextAiStyle); setStyleSelected(true)
    if (previewIndex >= 0) setStyleCarouselIndex(previewIndex)
    try { localStorage.setItem(STYLE_CHOICE_KEY, JSON.stringify({ selected: true, creationMode: nextMode, style: nextStyle, aiStyle: nextAiStyle })) } catch { /* 当前会话仍有效 */ }
  }
  const selectedPanel = panels[selected]
  const currentStyleShowcase = styleSelected ? stylePreview(creationMode, style, aiStyle) : STYLE_SHOWCASE[styleCarouselIndex]
  const currentStyleIndex = Math.max(0, STYLE_SHOWCASE.findIndex(item => item.creationMode === currentStyleShowcase.creationMode && item.id === currentStyleShowcase.id))
  const styleTrackItems = [-1, 0, 1].map(offset => ({
    item: STYLE_SHOWCASE[(currentStyleIndex + offset + STYLE_SHOWCASE.length) % STYLE_SHOWCASE.length],
    offset,
  }))
  const hasServerCheckpoint = Object.keys(savedCheckpoints).length > 0
  const styleDirty = draftMode !== creationMode || (draftMode === 'faithful' ? draftStyle !== style : draftAiStyle !== aiStyle)

  useEffect(() => {
    boot.stage(4, '上传页面已渲染，正在完成启动。')
    const frame = requestAnimationFrame(() => boot.ready())
    return () => cancelAnimationFrame(frame)
  }, [])
  useEffect(() => bindClientLifecycle(activeJob.current || undefined), [])
  useEffect(() => {
    document.documentElement.dataset.uiTheme = uiTheme
    try { localStorage.setItem(THEME_KEY, uiTheme) } catch { /* 隐私模式下仍保留当前会话主题 */ }
  }, [uiTheme])
  useEffect(() => {
    if (!styleOpen && !themeOpen) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setStyleOpen(false); setThemeOpen(false) } }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [styleOpen, themeOpen])
  useEffect(() => {
    let active = true
    const load = () => apiFetch('/api/wallet')
    load().catch(error => {
      if (!(error instanceof Error) || !error.message.startsWith('网络连接失败')) throw error
      return new Promise(resolve => setTimeout(resolve, 900)).then(load)
    }).then(data => { if (active) setWallet(data.balance || 0) }).catch(() => undefined)
    return () => { active = false }
  }, [])
  useEffect(() => () => {
    if (mediaObjectUrl.current) URL.revokeObjectURL(mediaObjectUrl.current)
    if (styleTrackTimer.current) clearTimeout(styleTrackTimer.current)
  }, [])
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'auto' }) }, [step])
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])
  useEffect(() => {
    if (styleSelected || step !== 0 || styleCarouselPaused) return
    const timer = window.setTimeout(() => slideToStyle(currentStyleIndex + 1, -1, false), 2600)
    return () => window.clearTimeout(timer)
  }, [styleSelected, step, styleCarouselPaused, currentStyleIndex])
  useEffect(() => {
    if (!busy || !activeJob.current) return
    const reconcile = () => apiFetch(`/api/jobs/${activeJob.current}`).then(job => {
      if (job.payload?.checkpoints) setSavedCheckpoints(job.payload.checkpoints)
    }).catch(() => undefined)
    reconcile(); const timer = window.setInterval(reconcile, 4000)
    return () => window.clearInterval(timer)
  }, [busy, fileName])
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const share = params.get('share')
    if (params.get('ref')) localStorage.setItem('shengman_ref', params.get('ref')!)
    if (share) apiFetch(`/api/jobs/share/${share}`).then(data => {
      const snapshot = data.snapshot
      const restored = (snapshot.panels || []).map((panel: ComicPanel) => panel.motionType === 'video' ? { ...panel, motionEnabled: false, motionSrc: undefined } : panel)
      setTitle(data.title); setPanels(restored); setDuration(snapshot.duration || 0); setCreationMode(snapshot.creationMode || 'faithful'); if (snapshot.style) setStyle(snapshot.style); if (snapshot.aiStyle) setAiStyle(snapshot.aiStyle); setStep(3)
      if (restored.some((panel: ComicPanel) => panel.motionType === 'video')) setError('分享作品中的原视频节选不上传，当前显示静态漫画帧。')
    }).catch(e => setError(e.message))
  }, [])

  const openJobs = async () => {
    setJobsOpen(true)
    try { const data = await apiFetch('/api/jobs', { headers: jobHeaders }); setJobs(data.jobs) } catch (e) { toast.error(e instanceof Error ? e.message : '任务读取失败') }
  }
  const saveJobCheckpoint = async (
    id: string,
    result: Parameters<typeof persistComicResult>[1],
    meta: { status: 'processing' | 'waiting_redraw' | 'complete', progress: number, stage: string },
    checkpoint: Record<string, unknown>,
  ) => {
    const saved = await persistComicResult(id, result, (completed, total) => {
      const label = total ? `正在分别保存漫画图片 ${completed} / ${total}；完成后提交分镜文字` : '图片已有服务器资产，正在提交分镜文字'
      setSaveStatus(label); setProgressLabel(label)
    })
    if (meta.status === 'complete') await finalizeJob(id, saved.result, meta.stage)
    else await patchJob(id, { ...meta, result: saved.result, checkpoint: { ...checkpoint, lastSavedAt: new Date().toISOString() }, error: null })
    return saved
  }

  const restoreResult = (result: any) => {
    const usedPanelIds = new Set<string>()
    const restored = (result.panels as ComicPanel[]).map((panel, index) => {
      let id = panel.id
      if (usedPanelIds.has(id)) id = `${panel.id}-panel-${index + 1}`
      usedPanelIds.add(id)
      const normalized = { ...panel, id }
      return panel.motionType === 'video' ? { ...normalized, motionEnabled: false, motionSrc: undefined } : normalized
    })
    setTitle(result.title); setHint(result.hint); setCentralIdea(result.centralIdea || ''); setStoryBeats(result.storyBeats || [])
    setPanels(restored); setDuration(result.duration); setCreationMode(result.creationMode)
    commitStyleChoice(result.creationMode, result.style || 'noir', result.aiStyle || 'ghibli')
    return restored
  }

  const resumeJob = async (id: string) => {
    try {
      const job = await apiFetch(`/api/jobs/${id}`, { headers: jobHeaders })
      activeJob.current = id
      ensureClientSession(id)
      traceClientEvent('恢复服务器作品', { status: job.status, progress: job.progress })
      localStorage.setItem('shengman_active_job', id)
      setFileName(job.payload?.fileName || job.title)
      setSavedCheckpoints(job.payload?.checkpoints || {})
      setResumeNeeded(false)
      if (job.payload?.understanding) {
        visualBibleRef.current = { characters: job.payload.understanding.characterBible || '', mood: job.payload.understanding.visualMood || '' }
      }
      if (job.result) {
        const restored = restoreResult(job.result)
        if (job.status === 'complete') {
          setStep(3)
          setError(restored.some(panel => panel.motionType === 'video') ? '作品已恢复；原视频节选不随作品上传，当前显示静态漫画帧。' : '')
        } else if (job.result.creationMode === 'redraw') {
          processingStarted.current = Date.now()
          setStep(1); setBusy(true); setError(''); setProgress(86); setProgressLabel('正在核对已保存分镜，从未完成的一格继续')
          try {
            const completed = await redrawPanels(restored, job.result.aiStyle || 'ghibli', job.result)
            const saved = await saveJobCheckpoint(id, { ...job.result, panels: completed }, { status: 'complete', progress: 100, stage: '断点续作完成，漫画已保存' }, { finalSavedAt: new Date().toISOString() })
            setPanels(saved.panels); setProgress(100); setStep(3); toast.success('已从最近完成的格继续，未重复生成或扣费')
          } catch (error) {
            setStep(0); setResumeNeeded(true); setError(error instanceof Error ? error.message : '续作暂时中断，可再次恢复')
          } finally { setBusy(false) }
        } else { setStep(2) }
      } else {
        setTitle(job.title); setProgress(job.progress); setProgressLabel(job.stage); setStep(0); setResumeNeeded(true)
        setError(job.payload?.understanding
          ? '故事理解已保存在服务器。请重新选择同一视频，只恢复本地画面并继续生成，不会重复理解。'
          : '本地解析进度已记录。原视频与音轨未上传，请重新选择同一视频继续。')
      }
      setJobsOpen(false)
    } catch (e) { toast.error(e instanceof Error ? e.message : '任务恢复失败') }
  }

  useEffect(() => {
    if (attemptedAutoResume.current || new URLSearchParams(location.search).has('share')) return
    attemptedAutoResume.current = true
    const previous = localStorage.getItem('shengman_active_job')
    if (previous) void resumeJob(previous)
  }, [])

  const redrawPanels = async (source: ComicPanel[], nextStyle: AiStyleId, story?: Partial<Parameters<typeof persistComicResult>[1]>) => {
    const { redrawInBackground } = await import('@/lib/redraw')
    const job = await apiFetch(`/api/jobs/${activeJob.current}`)
    const sameBatch = job.payload?.checkpoints?.redrawStyle === nextStyle && Boolean(job.result)
    const done = new Set<string>(sameBatch ? job.payload.checkpoints.generatedPanelIds || [] : [])
    let current = sameBatch ? source.map(panel => ({ ...panel })) : source.map(panel => ({ ...panel, styledImage: panel.image, styledImageKey: panel.imageKey }))
    let identityReferenceKeys: string[] = sameBatch ? job.payload?.checkpoints?.identityReferenceKeys || [] : []
    const baseResult = { title, hint, centralIdea, storyBeats, duration, ...story, creationMode: 'redraw' as const, style, aiStyle: nextStyle, panels: current }
    if (!sameBatch) {
      setProgressLabel('正在从原片准备脸部、肤色与服饰参考，固定后续人物形象')
      const { prepareIdentityReferences } = await import('@/lib/identity-reference')
      identityReferenceKeys = await prepareIdentityReferences(activeJob.current, source)
      setProgressLabel(identityReferenceKeys.length ? '角色脸部、肤色与服饰参考已保存；开始逐格重绘' : '原片没有可确认的清晰人脸，不为空镜虚构人物参考；开始逐格重绘')
      const base = await saveJobCheckpoint(activeJob.current, baseResult, { status: 'waiting_redraw', progress: 86, stage: '角色参考与原分镜已保存，正在逐格生成' }, { generatedPanelIds: [], redrawStyle: nextStyle, identityReferenceKeys, identityReferencesReadyAt: new Date().toISOString(), understandingCompleteAt: job.payload?.checkpoints?.understandingCompleteAt })
      current = base.panels; setPanels(current)
    }
    const remaining = current.filter(panel => !done.has(panel.id)).length
    if (wallet < remaining * 80) throw new Error(`剩余 ${remaining} 格重绘需要 ${remaining * 80} 积分，请先领取测试额度`)
    const pending = current.map((panel, index) => ({ panel, index })).filter(({ panel }) => !done.has(panel.id))
    for (let offset = 0; offset < pending.length; offset += 2) {
      const wave = pending.slice(offset, offset + 2)
      setProgressLabel(`两格并行按原片修饰画面 · 本波 ${wave.map(({ index }) => index + 1).join('、')} 格 · 已保存 ${done.size} 格`)
      const results = await Promise.allSettled(wave.map(({ panel, index }) => {
        const subjectOnLeft = panel.subjectBox ? panel.subjectBox.x + panel.subjectBox.width / 2 < 50 : index % 2 === 0
        return redrawInBackground(activeJob.current, {
          style: nextStyle, scene: panel.scene, action: panel.action, image: panel.image?.startsWith('data:image/') ? panel.image : undefined,
          imageKey: panel.imageKey, panelId: panel.id, identityReferenceKeys,
          expression: panel.expression, composition: panel.composition, shot: panel.shot,
          characters: visualBibleRef.current.characters, visualMood: visualBibleRef.current.mood,
          bubbleSpace: subjectOnLeft ? '右上' : '左上', panelIndex: index + 1, panelCount: current.length,
        }, setProgressLabel).then(data => ({ panel, data }))
      }))
      const failures: string[] = []
      results.forEach(result => {
        if (result.status === 'fulfilled') {
          const { panel, data } = result.value
          if (typeof data.balance === 'number') setWallet(data.balance)
          current = current.map(item => item.id === panel.id ? { ...item, styledImage: data.image, styledImageKey: data.styledImageKey } : item)
          done.add(panel.id)
        } else failures.push(result.reason instanceof Error ? result.reason.message : '本格重绘失败')
      })
      setPanels(current)
      setProgress(86 + Math.round(done.size / current.length * 9))
      const saved = await saveJobCheckpoint(activeJob.current, { ...baseResult, panels: current }, { status: 'waiting_redraw', progress: 86 + Math.round(done.size / current.length * 9), stage: `已保存 ${done.size} / ${current.length} 格，可断点续作` }, { generatedPanelIds: Array.from(done), redrawStyle: nextStyle, lastPanelSavedAt: new Date().toISOString() })
      current = saved.panels
      setProgressLabel(`已保存 ${done.size} / ${current.length} 格；成功格不会因另一格失败而丢失`)
      if (failures.length) throw new Error(`${failures[0]}；本波成功画面已保存，未提交后续格`)
    }
    return current
  }

  const processVideo = async (file: File, demo = false) => {
    startClientSession()
    lastFile.current = file
    setResumeNeeded(false)
    processingStarted.current = Date.now()
    const startedAt = performance.now()
    const mark = (stage: string) => {
      performance.mark(`shengman-${stage}`)
      const elapsedMs = Math.round(performance.now() - startedAt)
      log.info('video processing timing', { stage, elapsedMs, jobId: activeJob.current || undefined })
      traceClientEvent(stage, { elapsedMs })
    }
    setFileName(file.name); setStep(1); setBusy(true); setError(''); setCost(null); setProgress(4); setProgressLabel('读取时长与视频画面'); setAnalysisModel(''); setSavedCheckpoints({}); setSaveStatus('')
    const fileSignature = `${file.name}:${file.size}:${file.lastModified}`
    try {
      let reused = false
      if (activeJob.current) {
        try {
          const existing = await apiFetch(`/api/jobs/${activeJob.current}`)
          reused = existing.payload?.fileSignature === fileSignature
          if (!reused) activeJob.current = ''
        } catch { activeJob.current = '' }
      }
      if (!reused) {
        const created = await apiFetch('/api/jobs', { method: 'POST', headers: jobHeaders, body: JSON.stringify({ title: file.name.replace(/\.[^.]+$/, ''), payload: { fileName: file.name, fileSignature, creationMode, style, aiStyle } }) })
        activeJob.current = created.id
        localStorage.setItem('shengman_active_job', created.id)
      }
      ensureClientSession(activeJob.current || undefined)
      traceClientEvent('服务器任务已关联', { reused })
      styledFrameCache.current.clear()
      performance.clearMarks()
      await patchJob(activeJob.current, { status: 'processing', progress: 4, stage: '正在本地提取关键画面', checkpoint: { fileSignature, localStartedAt: new Date().toISOString() } })
      mark('job_ready')
    } catch (e) { setError(e instanceof Error ? e.message : '后台任务创建失败'); setStep(0); setBusy(false); setResumeNeeded(true); return }
    const sourceHint = demo ? '雨夜，一位旅人带着旧车票回到故乡，在末班车上重新想起一个重要约定。' : hint
    if (demo) setHint(sourceHint)
    try {
      const [{ fallbackNarration, stylizeFrames }, { analyzeVideo }, { analyzeAudio }, { understandInBackground }] = await Promise.all([
        import('@/lib/comic'), import('@/lib/video'), import('@/lib/audio'), import('@/lib/understanding'),
      ])
      const local = { video: 4, audio: 4 }
      const updateLocal = (kind: 'video' | 'audio', value: number, label: string) => {
        local[kind] = value
        setProgress(Math.min(71, Math.max(4, Math.round((local.video + local.audio) / 2))))
        setProgressLabel(label)
      }
      const [result, audio] = await Promise.all([
        analyzeVideo(file, (value, label) => updateLocal('video', value, label)).then(async value => {
          mark('video_frames_complete')
          await patchJob(activeJob.current, { checkpoint: { localVideoCompleteAt: new Date().toISOString(), candidateCount: value.frames.length }, stage: '本地画面提取完成，语音仍在本机识别' })
          return value
        }),
        analyzeAudio(file, (value, label) => updateLocal('audio', value, label), speechLanguage).then(async value => {
          mark('audio_complete')
          await patchJob(activeJob.current, { checkpoint: { localAudioCompleteAt: new Date().toISOString(), audioStatus: value.status }, stage: '本机语音转写完成，准备提交理解' })
          return value
        }),
      ])
      mark('local_analysis_complete'); setAudioAnalysis(audio); setDuration(result.duration)
      if (mediaObjectUrl.current) URL.revokeObjectURL(mediaObjectUrl.current)
      mediaObjectUrl.current = result.url
      const basePanels: ComicPanel[] = result.frames.map((frame, index) => ({ ...frame, ...fallbackNarration(index, frame.time, frame.metrics.warmth, demo), scene: '', action: '', expression: '', composition: '', speaker: '', ambience: '', subjectBox: null, evidence: '', styledImage: frame.image }))
      setProgress(72); setProgressLabel(audio.transcript ? 'AI 正在联合理解画面、可读字幕、旁白与对白' : 'AI 正在读取人物、场景、动作与画面字幕')
      let stylingStarted = false
      let styledCandidates: Promise<Map<string, string>> = Promise.resolve(new Map())
      const understanding = await understandInBackground(activeJob.current, result.duration, sourceHint, result.frames, audio, (value, label) => { setProgress(value); setProgressLabel(label) }, () => {
        mark('understanding_submitted')
        if (creationMode === 'faithful') {
          stylingStarted = true
          const concurrency = navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4 ? 1 : 2
          styledCandidates = stylizeFrames(result.frames, style, styledFrameCache.current, concurrency)
          void styledCandidates.catch(() => undefined)
        }
      })
      mark('understanding_complete')
      await patchJob(activeJob.current, { checkpoint: { understandingCompleteAt: new Date().toISOString() }, stage: '原片事实、时间顺序与分镜已保存' })
      setTitle(understanding.title); setHint(understanding.synopsis); setCentralIdea(understanding.centralIdea || ''); setStoryBeats(understanding.storyBeats || []); setAnalysisModel(understanding.modelId)
      visualBibleRef.current = { characters: understanding.characterBible || '', mood: understanding.visualMood || '' }
      setWallet(understanding.cost.balance); setCost({ ...understanding.usage, rmb: understanding.cost.rmb, credits: understanding.cost.credits })
      const usedPanelIds = new Set<string>()
      const understoodPanels: ComicPanel[] = understanding.panels.map((story: ComicPanel & { sourceIndex: number }, panelPosition: number) => {
        const { sourceIndex, ...narrative } = story
        const source = basePanels[sourceIndex - 1]
        if (!source) throw new Error(`分镜引用了不存在的候选画面 ${sourceIndex}，请重新理解`)
        // 兼容旧任务里重复引用同一候选图的结果，避免不同格共用同一个出图任务号。
        let panelId = source.id
        if (usedPanelIds.has(panelId)) panelId = `${source.id}-panel-${panelPosition + 1}`
        usedPanelIds.add(panelId)
        const motion = recommendMotion(narrative, sourceIndex - 1)
        return { ...source, ...narrative, id: panelId, motionEnabled: motion.enabled, motionType: motion.type, motionEffect: motion.effect, motionReason: motion.reason, motionSrc: result.url, clipStart: source.time, clipEnd: Math.min(result.duration, source.time + 2.4) }
      })
      let completedPanels = understoodPanels
      const nextResult = { title: understanding.title, hint: understanding.synopsis, centralIdea: understanding.centralIdea, storyBeats: understanding.storyBeats, duration: result.duration, creationMode, style, aiStyle, panels: completedPanels }
      if (creationMode === 'redraw') {
        setProgress(86); setProgressLabel(`分镜先保存，再逐格原片修饰 ${understoodPanels.length} 格`)
        completedPanels = await redrawPanels(understoodPanels, aiStyle, nextResult)
      } else {
        setProgress(86); setProgressLabel('墨线与网点已在 AI 理解期间同步处理，正在合成分镜')
        if (!stylingStarted) {
          stylingStarted = true
          styledCandidates = stylizeFrames(result.frames, style, styledFrameCache.current, 2)
        }
        const styled = await styledCandidates
        completedPanels = understoodPanels.map(panel => ({ ...panel, styledImage: styled.get(panel.id) || panel.image, styledImageKey: undefined }))
      }
      setPanels(completedPanels); mark('comic_render_complete'); setSelected(0); setProgress(96); setProgressLabel('正在分别保存漫画图片与分镜文字')
      let saved: Awaited<ReturnType<typeof persistComicResult>>
      try {
        saved = await saveJobCheckpoint(activeJob.current, { ...nextResult, panels: completedPanels }, { status: 'complete', progress: 100, stage: '漫画已完成' }, { finalSavedAt: new Date().toISOString() })
      } catch (saveError) {
        setPanels(completedPanels); setProgress(100); setStep(3); setResumeNeeded(false)
        setSaveStatus('长漫已生成；服务器尚未确认最终保存，可在本页重试')
        setError(`长漫已生成并保留在本页，最终保存尚未确认：${saveError instanceof Error ? saveError.message : '网络中断'}`)
        return
      }
      completedPanels = saved.panels; setPanels(completedPanels)
      styledFrameCache.current.clear()
      mark('save_complete')
      log.info('video processing summary', { jobId: activeJob.current || undefined, elapsedMs: Math.round(performance.now() - startedAt), extractedFrames: performance.getEntriesByName('shengman-frame-extracted').length, styledFrames: performance.getEntriesByName('shengman-frame-styled').length })
      setProgress(100); setProgressLabel('完整作品与封面已保存'); setStep(3); toast.success('长漫与标题封面已生成并保存')
    } catch (caught) {
      traceClientEvent('创作流程中断', { message: caught instanceof Error ? caught.message : '视频解析失败' }, 'error')
      const current = await apiFetch(`/api/jobs/${activeJob.current}`).catch(() => null)
      await patchJob(activeJob.current, { status: current?.status === 'failed' ? 'failed' : 'waiting_redraw', stage: '进度已保留，可从最近阶段继续', error: caught instanceof Error ? caught.message : '视频解析失败', checkpoint: { interruptedAt: new Date().toISOString() } }).catch(() => undefined)
      setError(caught instanceof Error ? caught.message : '视频解析失败，请重试'); setStep(0); setResumeNeeded(true)
    } finally { setBusy(false) }
  }

  const onUpload = async (file?: File) => {
    if (!file || busy) return
    if (fileRef.current) fileRef.current.value = ''
    try { const { validateVideoFile } = await import('@/lib/video'); validateVideoFile(file) } catch (e) {
      const message = e instanceof Error ? e.message : '视频不符合上传要求'
      setStep(0); setError(message); toast.error(message, { duration: 6000 }); return
    }
    processVideo(file)
  }
  const loadDemo = () => fetch('/demo/rain-letter.mp4').then(r => { if (!r.ok) throw new Error('示例视频加载失败'); return r.blob() }).then(blob => processVideo(new File([blob], '原创示例 · 雨夜来信.mp4', { type: 'video/mp4' }), true)).catch(e => setError(e.message))

  const selectShowcaseIndex = (index: number) => {
    const normalized = (index + STYLE_SHOWCASE.length) % STYLE_SHOWCASE.length
    const item = STYLE_SHOWCASE[normalized]
    if (item.creationMode === 'redraw') commitStyleChoice('redraw', style, item.id as AiStyleId)
    else commitStyleChoice('faithful', item.id as StyleId, aiStyle)
  }
  const slideToStyle = (index: number, moveDirection?: -1 | 1, commit = true) => {
    if (styleTrackTimer.current) clearTimeout(styleTrackTimer.current)
    const distance = (styleSwipeSurfaceRef.current?.clientWidth || 360) * .82
    const direction = moveDirection || (index > currentStyleIndex ? -1 : 1)
    setStyleTrackAnimated(true)
    setStyleDragX(direction * distance)
    styleTrackTimer.current = setTimeout(() => {
      setStyleTrackAnimated(false)
      if (commit) selectShowcaseIndex(index)
      else setStyleCarouselIndex((index + STYLE_SHOWCASE.length) % STYLE_SHOWCASE.length)
      setStyleDragX(0)
      styleTrackTimer.current = null
    }, 260)
  }
  const openStyle = () => {
    if (!styleSelected) {
      if (currentStyleShowcase.creationMode === 'redraw') {
        setDraftMode('redraw'); setDraftStyle(style); setDraftAiStyle(currentStyleShowcase.id as AiStyleId)
      } else {
        setDraftMode('faithful'); setDraftStyle(currentStyleShowcase.id as StyleId); setDraftAiStyle(aiStyle)
      }
    } else {
      setDraftMode(creationMode); setDraftStyle(style); setDraftAiStyle(aiStyle)
    }
    setStyleOpen(true); setPanelOpen(false)
  }
  const finishStyleGesture = () => {
    styleDragStart.current = null; setStyleCarouselPaused(false)
  }
  const cancelStyleGesture = () => {
    finishStyleGesture()
    setStyleTrackAnimated(false)
    setStyleDragX(0)
  }
  const onStylePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (busy || event.button !== 0) return
    if (styleTrackTimer.current) clearTimeout(styleTrackTimer.current)
    styleTrackTimer.current = null
    setStyleDragX(0)
    styleDragStart.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId }
    setStyleTrackAnimated(false)
    setStyleCarouselPaused(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onStylePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = styleDragStart.current
    if (!start || start.pointerId !== event.pointerId) return
    setStyleDragX(event.clientX - start.x)
  }
  const onStylePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = styleDragStart.current
    if (!start || start.pointerId !== event.pointerId) return
    const deltaX = event.clientX - start.x
    const deltaY = event.clientY - start.y
    if (Math.abs(deltaX) >= 42 && Math.abs(deltaX) > Math.abs(deltaY) * 1.15) {
      slideToStyle(currentStyleIndex + (deltaX < 0 ? 1 : -1))
    } else {
      setStyleTrackAnimated(true); setStyleDragX(0)
    }
    finishStyleGesture()
  }
  const reprocessStyle = async () => {
    if (!styleDirty || busy) { setStyleOpen(false); return }
    const previous = { creationMode, style, aiStyle }
    processingStarted.current = Date.now()
    setStyleOpen(false); setStep(1); setBusy(true); setError(''); setProgress(82)
    commitStyleChoice(draftMode, draftStyle, draftAiStyle)
    setProgressLabel(draftMode === 'redraw' ? '确认新风格，准备逐格原片修饰' : '确认新风格，正在本地重新漫画化')
    try {
      let nextPanels: ComicPanel[]
      if (draftMode === 'redraw') nextPanels = await redrawPanels(panels, draftAiStyle)
      else {
        const { stylizeFrames } = await import('@/lib/comic')
        styledFrameCache.current.forEach((_, key) => { if (!key.startsWith(`${draftStyle}:`)) styledFrameCache.current.delete(key) })
        const styled = await stylizeFrames(panels, draftStyle, styledFrameCache.current, 2)
        nextPanels = panels.map(panel => ({ ...panel, styledImage: styled.get(panel.id) || panel.image, styledImageKey: undefined }))
      }
      setPanels(nextPanels); setProgress(96); setProgressLabel('正在保存新风格图片与原有分镜文字')
      const saved = await persistComicResult(activeJob.current, { title, hint, centralIdea, storyBeats, duration, creationMode: draftMode, style: draftStyle, aiStyle: draftAiStyle, panels: nextPanels })
      setPanels(saved.panels)
      await finalizeJob(activeJob.current, saved.result, '新风格已处理')
      setProgress(100); setStep(2); toast.success('新风格已重新处理，文案和动态设置已保留')
    } catch (e) {
      setCreationMode(previous.creationMode); setStyle(previous.style); setAiStyle(previous.aiStyle)
      setError(e instanceof Error ? e.message : '画风处理失败'); setStep(2)
    } finally { setBusy(false) }
  }

  const claimCredits = async () => {
    setClaiming(true)
    try { const data = await apiFetch('/api/wallet/test-credit', { method: 'POST' }); setWallet(data.balance); toast.success('已补充 20,000 测试积分，可继续尝试不同风格') }
    catch (e) { toast.error(e instanceof Error ? e.message : '领取失败') } finally { setClaiming(false) }
  }
  const applyMotionRecommendations = () => {
    setPanels(current => current.map((panel, index) => {
      const motion = recommendMotion(panel, index)
      return { ...panel, motionEnabled: motion.enabled, motionType: panel.motionSrc ? motion.type : 'effect', motionEffect: motion.effect, motionReason: motion.reason }
    }))
    toast.success('已按每格动作、环境与情绪重新应用动态推荐')
  }
  const updatePanel = (key: 'caption' | 'dialogue' | 'sfx' | 'ambience', value: string) => setPanels(current => current.map((panel, index) => index === selected ? { ...panel, [key]: value } : panel))
  const patchSelected = (patch: Partial<ComicPanel>) => setPanels(current => current.map((panel, index) => index === selected ? { ...panel, ...patch } : panel))
  const changeLayout = (layout: NonNullable<ComicPanel['layout']>) => {
    setPanels(current => {
      const changed = current.map((panel, index) => index === selected ? { ...panel, layout } : panel)
      const pages = new Map<number, ComicPanel[]>()
      changed.forEach((panel, index) => {
        const page = panel.page || Math.floor(index / 3) + 1
        pages.set(page, [...(pages.get(page) || []), panel])
      })
      return changed.map((panel, index) => balanceHalfPanels(pages.get(panel.page || Math.floor(index / 3) + 1) || []).find(item => item.id === panel.id) || panel)
    })
  }
  const moveOverlay = (panelId: string, kind: OverlayKind, point: { x: number, y: number }) => setPanels(current => current.map(panel => panel.id === panelId ? { ...panel, overlayPositions: { ...panel.overlayPositions, [kind]: point } } : panel))
  const selectPanel = (index: number) => {
    setSelected(index); setPanelOpen(true); setDetailsOpen(false); setStyleOpen(false)
    requestAnimationFrame(() => document.querySelector(`[data-panel-id="${panels[index].id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }
  const doExport = async () => {
    setExporting(true); traceClientEvent('开始逐格导出长图', { panelCount: panels.length })
    try {
      const { exportComic } = await import('@/lib/export')
      const exported = await exportComic(title, panels)
      traceClientEvent('长图导出完成', { width: exported.width, height: exported.height, panelCount: exported.panelCount })
      toast.success(exported.recoveredCount ? `长图已导出；${exported.recoveredCount} 格失效重绘图已恢复原片画面，未留白` : '日式长漫 PNG 已导出，全部画面读取完成')
    } catch (e) {
      traceClientEvent('长图导出失败', { message: e instanceof Error ? e.message : '导出失败' }, 'error')
      toast.error(e instanceof Error ? e.message : '导出失败')
    } finally { setExporting(false) }
  }
  const openReader = async () => {
    if (!panels.length) return
    traceClientEvent('进入阅读页，保存转后台', { panelCount: panels.length })
    setPanelOpen(false); setStep(3); setSaving(true); setError(''); setSaveStatus('正在核对需要上传的漫画图片')
    try {
      const saved = await persistComicResult(activeJob.current, { title, hint, centralIdea, storyBeats, duration, creationMode, style, aiStyle, panels }, (completed, total) => setSaveStatus(`正在分别保存漫画图片 ${completed} / ${total}；长漫可继续阅读`))
      setPanels(saved.panels)
      styledFrameCache.current.clear()
      await finalizeJob(activeJob.current, saved.result)
      traceClientEvent('服务器最终保存已确认')
      toast.success('长漫已生成并保存到「我的作品」')
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : '作品保存失败'
      traceClientEvent('阅读页保留，最终保存未确认', { message }, 'error')
      setError(`长漫已生成，但保存失败：${message}`); setSaveStatus('服务器尚未确认最终保存；长漫仍保留在本页'); toast.error('长漫已生成，可继续阅读或导出；作品保存失败，请重试')
    } finally { setSaving(false) }
  }
  const save = async () => {
    setSaving(true)
    try { await apiFetch('/api/projects', { method: 'POST', headers: jobHeaders, body: JSON.stringify({ title, style: creationMode === 'redraw' ? aiStyle : style, duration, synopsis: hint }) }); toast.success('项目设置已保存') }
    catch { toast.error('保存失败，请稍后重试') } finally { setSaving(false) }
  }
  const reset = () => { setStep(0); setResumeNeeded(false); setPanels([]); setFileName(''); setDuration(0); setProgress(0); setError(''); setAnalysisModel(''); setCost(null); setShareUrl(''); setSavedCheckpoints({}); activeJob.current = ''; localStorage.removeItem('shengman_active_job'); lastFile.current = null; styledFrameCache.current.clear(); if (mediaObjectUrl.current) URL.revokeObjectURL(mediaObjectUrl.current); mediaObjectUrl.current = '' }
  const share = async () => {
    if (!isAuthenticated) { navigate('/login'); return }
    setSharing(true)
    try {
      const saved = await persistComicResult(activeJob.current, { title, hint, centralIdea, storyBeats, duration, creationMode, style, aiStyle, panels })
      const data = await apiFetch('/api/jobs/share', { method: 'POST', headers: jobHeaders, body: JSON.stringify({ title, snapshot: saved.result, ref: localStorage.getItem('shengman_ref') || undefined }) })
      const url = `${location.origin}${data.path}&ref=${data.token}`
      setShareUrl(url); history.replaceState(null, '', data.path); await navigator.clipboard.writeText(url).catch(() => undefined); toast.success('分享链接已生成，可邀请朋友创作')
    } catch (e) { toast.error(e instanceof Error ? e.message : '分享失败') } finally { setSharing(false) }
  }

  if (step === 1 && busy) return <ProcessingGate fileName={fileName} progress={progress} label={progressLabel} redraw={creationMode === 'redraw'} startedAt={processingStarted.current} checkpoints={savedCheckpoints} onBackground={() => setStep(0)} />

  return <div className="mini-shell">
    <header className="mini-nav">
      <button className="mini-back" onClick={() => step > 0 && !busy ? setStep(step - 1) : undefined} disabled={step === 0 || busy} aria-label="返回上一步">{step > 0 ? <ArrowLeft size={20} /> : <Brand compact />}</button>
      <div><b>{step === 0 ? '生漫' : STEPS[step]}</b><span>{step === 0 ? '生活入镜，故事成漫' : '生漫 · 漫画笔'}</span></div>
      <button className="mini-more" onClick={() => setThemeOpen(true)} disabled={busy} aria-label="切换页面主题"><Brush size={19} /></button>
    </header>
    <div className="creation-bar">
      <div className="stepper" aria-label="创作进度">{STEPS.map((label, i) => <button key={label} disabled={i > step || i === 1 || busy} className={i === step ? 'current' : i < step ? 'done' : ''} onClick={() => i < step && i !== 1 && setStep(i)}><span>{i < step ? <Check size={12} /> : i + 1}</span><small>{label}</small></button>)}</div>
      <aside className="wallet-bar" aria-label="账号与测试积分钱包"><button className="auth-chip" onClick={openJobs}><Clapperboard size={14} />作品</button><button className="auth-chip login-chip" onClick={() => isAuthenticated ? toast.success(`已登录：${user?.name || 'Kimi 用户'}`) : navigate('/login')}>{isAuthenticated ? user?.name || '已登录' : '登录 / 分享'}</button><span><Coins size={14} /><b>{wallet}</b><small>积分</small></span><button className="credit-button" onClick={claimCredits} disabled={claiming} aria-label="补充两万测试积分"><Plus size={13} />{claiming ? '补充中' : '2 万'}</button></aside>
    </div>
    {busy && step === 0 && <button className="background-task-strip" onClick={() => setStep(1)}><LoaderCircle className="spin" size={17} /><span><b>{progressLabel}</b><small>后台处理中 · 请保持本页打开 · 点击返回等待页</small></span><strong>{Math.round(progress)}%</strong></button>}

    <main className={`step-page ${step === 2 ? 'step-page--canvas' : ''}`}>
      {step === 0 && <section className="upload-page">
        <div className="step-intro"><span>VIDEO TO MANGA</span><h1>让故事，<br />自己长成漫画。</h1><p>真实画面与声音一起理解，把生活轻轻翻成一页漫画。</p><a href="/pet-studio.html">打开宠物四格打样台 →</a></div>
        <section className={`upload-cover ${styleSelected ? 'upload-cover--selected' : 'upload-cover--carousel'}`} aria-label="首页漫画风格选择">
          <div
            ref={styleSwipeSurfaceRef}
            className={`style-swipe-surface ${styleDragStart.current ? 'is-dragging' : ''}`}
            role="group"
            tabIndex={0}
            aria-label={`${styleSelected ? '已选' : '当前'}风格：${currentStyleShowcase.name}。左右滑动选择风格，也可用左右方向键`}
            onPointerDown={onStylePointerDown}
            onPointerMove={onStylePointerMove}
            onPointerUp={onStylePointerUp}
            onPointerCancel={cancelStyleGesture}
            onMouseEnter={() => setStyleCarouselPaused(true)}
            onMouseLeave={() => { if (!styleDragStart.current) setStyleCarouselPaused(false) }}
            onFocus={() => setStyleCarouselPaused(true)}
            onBlur={() => setStyleCarouselPaused(false)}
            onKeyDown={event => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault()
                slideToStyle(currentStyleIndex + (event.key === 'ArrowLeft' ? -1 : 1))
              }
            }}
          >
            <div
              className={`style-swipe-track ${styleTrackAnimated ? 'is-animating' : ''}`}
              data-testid="style-swipe-track"
              style={{ transform: `translate3d(calc(${-82 / 3}% + ${styleDragX}px), 0, 0)` }}
            >
              {styleTrackItems.map(({ item, offset }) => <figure className={`style-track-slide ${offset === 0 ? 'is-current' : 'is-candidate'}`} data-style-id={item.id} data-position={offset} key={`${item.creationMode}-${item.id}`} aria-hidden={offset !== 0}>
                <img
                  className={item.creationMode === 'faithful' ? `sample-filter sample-filter--${item.id}` : ''}
                  src={`/styles/style-${item.preview}.jpg`}
                  alt={offset === 0 ? (styleSelected ? `已选风格：${item.name}` : `风格轮播：${item.name}`) : ''}
                  draggable={false}
                />
              </figure>)}
            </div>
            <button className="style-gallery-trigger" onPointerDown={event => event.stopPropagation()} onClick={openStyle} disabled={busy} aria-label="打开全部风格" title="全部风格"><LayoutGrid size={19} /></button>
            <span className="style-swipe-hint"><MoveHorizontal size={14} />左右滑动选定</span>
          </div>
          {!styleSelected && <div className="style-carousel-dots" aria-hidden="true">{STYLE_SHOWCASE.map((item, index) => <i key={`${item.creationMode}-${item.id}`} className={index === styleCarouselIndex ? 'active' : ''} />)}</div>}
          <div className="style-cover-footer" aria-live="polite"><span>{styleSelected ? '已选定 · 可继续滑动更换' : '未选择 · 自动轮播'}</span><b>{styleSelected ? `${creationMode === 'redraw' ? 'AI 原片修饰' : '原影漫画化'} · ${currentStyleShowcase.name}` : `${STYLE_SHOWCASE.length} 种风格 · 滑动或小图标选定`}</b></div>
        </section>
        <label className={`video-picker ${busy ? 'disabled' : ''}`}><span><Upload size={25} /></span><b>{busy ? '当前故事正在处理' : '选择一段短视频'}</b><small>MP4 / MOV / WebM · 最长 3 分钟 · 最大 300MB</small><em>选择视频</em><input className="video-file-input" type="file" disabled={busy} accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mov,.m4v" onChange={e => onUpload(e.target.files?.[0])} /></label>
        <p className="upload-privacy"><LockKeyhole size={14} />原视频与音轨不上传，仅候选画面和本机转写文字用于 AI 理解</p>
        {resumeNeeded && <section className="resume-card" aria-label="继续上次的故事"><span>{hasServerCheckpoint ? '故事接力 · 服务器进度已保存' : '故事接力 · 尚未取得阶段保存记录'}</span><h2>继续上次的故事</h2><div className="resume-file"><Save size={18} /><div><b>{fileName || '已保存的创作任务'}</b><small>{progressLabel || '已恢复最近保存阶段'} · {Math.round(progress)}%</small></div><strong>{hasServerCheckpoint ? '已保存' : '待核对'}</strong></div><p>{savedCheckpoints.understandingCompleteAt ? '故事理解与分镜已保存，可跳过重复理解。' : hasServerCheckpoint ? '已完成的阶段有服务器记录，不会从头重复已保存工作。' : '服务器已找到任务，但尚无可确认的阶段保存记录。'}原视频和音轨没有上传，需要你在本机重新选择同一文件。</p><button className="primary-action" onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={17} />上传上次视频并继续</button></section>}
        <details className="upload-details"><summary>剧情提示、语音、计费与隐私</summary><label className="source-hint">剧情提示 <span>可选，仅帮助消歧</span><input value={hint} maxLength={500} onChange={e => setHint(e.target.value)} placeholder="例如：这是妹妹第一次独自坐车来看哥哥" /></label><label className="source-hint">视频语音 <span>识别只在本机进行</span><select value={speechLanguage} onChange={e => setSpeechLanguage(e.target.value as 'zh' | 'en')}><option value="zh">中文普通话</option><option value="en">English</option></select></label><div className="cost-preview"><b>本次如何计积分</b><p><span>画面理解</span><strong>预冻结 100，按实际 Token 结算</strong></p>{creationMode === 'redraw' && <p><span>原片修饰</span><strong>按实际格数计费，每格 80</strong></p>}<small>失败自动退回；测试积分不是人民币充值，图像生成另按平台实际服务计量。</small></div><div className="upload-rules"><p><CheckCircle2 size={17} /> AI 联合理解人物、动作、字幕、旁白与对白</p><p><LockKeyhole size={17} /> 原视频与音轨不上传；仅候选画面和本机转写文字用于 AI 理解</p></div></details>
        {error && <div className="upload-error" role="alert"><p className="inline-error">{error}</p>{lastFile.current && <button className="secondary-action" onClick={() => lastFile.current && processVideo(lastFile.current)} disabled={busy}><RefreshCw size={16} /> 从最近阶段重试</button>}{resumeNeeded && <button className="secondary-action" onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={16} /> 选择同一视频继续</button>}</div>}
        <div className="example-entry"><span>先看完整流程？</span><button onClick={loadDemo} disabled={busy}>用《雨夜来信》试一次 <ArrowRight size={16} /></button></div>
      </section>}

      {step === 2 && <section className="storyboard-page canvas-workspace">
        <header className="canvas-heading"><div><span>FINAL COMIC · LIVE EDIT</span><h1>{title}</h1><p>{pageCount(panels)} 页 · {panels.length} 格 · 点格子编辑，文字可拖动</p></div><button onClick={() => { setDetailsOpen(true); setPanelOpen(false); setStyleOpen(false) }}><Settings2 size={17} />故事</button></header>
        <div className="canvas-tools"><button onClick={openStyle}><Brush size={16} /><span>换漫画画风</span><small>保留分镜文字</small></button><button onClick={applyMotionRecommendations}><Sparkles size={16} /><span>动态推荐</span><small>逐格重算</small></button></div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <ComicStrip title={title} panels={panels} editable selectedId={selectedPanel?.id} onSelect={selectPanel} onMoveOverlay={moveOverlay} />
        <div className="step-actions canvas-actions"><button className="secondary-action" onClick={() => setStep(0)} disabled={busy}>重选视频</button><button className="primary-action" onClick={openReader} disabled={busy || !panels.length}>完成，阅读长漫 <ArrowRight size={18} /></button></div>
      </section>}

      {step === 3 && <section className="reading-page"><div className="reading-heading"><div><span>ONE STORY · ONE LONG PAGE</span><h1>向上翻页，<br />故事继续。</h1></div><p><Play size={14} /> {pageCount(panels)} 页 · {panels.length} 格纵向长漫</p></div><ComicStrip title={title} panels={panels} />{saveStatus && <p className="render-note" role="status">{saveStatus}</p>}{error && <p className="inline-error" role="alert">{error}</p>}<p className="render-note">{creationMode === 'redraw' ? '画面严格依据原视频事实，仅优化清晰度、主体位置、脸部角度、完整裁切与绘画风格。' : '画面保留原视频内容，经本地墨线、彩墨与网点处理。'} 对白、旁白和拟声词为独立漫画叙事层。</p><div className="share-strip"><button onClick={share} disabled={sharing}>{sharing ? '正在生成链接' : '分享并邀请创作'}</button>{shareUrl && <input aria-label="作品分享链接" value={shareUrl} readOnly onFocus={e => e.currentTarget.select()} />}</div><div className="reading-actions"><button className="primary-action" onClick={doExport} disabled={exporting}>{exporting ? <LoaderCircle className="spin" size={18} /> : <ArrowDownToLine size={18} />} 导出完整长图</button><button onClick={save} disabled={saving}><Save size={18} /> 保存项目</button><button onClick={() => setStep(2)}><Clapperboard size={18} /> 返回改分镜</button><button onClick={reset}><RefreshCw size={18} /> 新故事</button></div></section>}
    </main>

    {step === 2 && panelOpen && selectedPanel && <div className="editor-scrim" onClick={event => event.target === event.currentTarget && setPanelOpen(false)}><section className="panel-editor" role="dialog" aria-modal="true" aria-label={`编辑第 ${selected + 1} 格`}><header><div><span>PANEL {String(selected + 1).padStart(2, '0')}</span><h2>这一格，怎么讲？</h2></div><button onClick={() => setPanelOpen(false)} aria-label="完成本格编辑"><X size={20} /></button></header><div className="panel-editor-grid"><div className="shot-editor"><div className="editable-text-field"><label htmlFor="panel-caption">旁白</label>{selectedPanel.caption && <button type="button" className="text-delete" aria-label="删除旁白" onClick={() => updatePanel('caption', '')}><Trash2 size={14} />删除</button>}<textarea id="panel-caption" aria-label="旁白" value={selectedPanel.caption} maxLength={28} onChange={e => updatePanel('caption', e.target.value)} placeholder="没有介绍就留空，让画面自己说话" /></div><div className="editable-text-field"><label htmlFor="panel-dialogue">人物对白</label>{selectedPanel.dialogue && <button type="button" className="text-delete" aria-label="删除对白" onClick={() => patchSelected({ dialogue: '', speaker: '', dialogueSource: '无' })}><Trash2 size={14} />删除</button>}<textarea id="panel-dialogue" aria-label="对白" value={selectedPanel.dialogue} maxLength={48} onChange={e => updatePanel('dialogue', e.target.value)} placeholder="没有人说话就留空；仅填写已确认对白" /></div><label className="dialogue-tail-control">气泡指向<select aria-label="气泡指向" value={selectedPanel.dialogueTail || 'auto'} onChange={e => patchSelected({ dialogueTail: e.target.value as ComicPanel['dialogueTail'] })}><option value="auto">自动指向主体</option><option value="left">← 指向左侧人物</option><option value="right">→ 指向右侧人物</option><option value="top">↑ 指向上方人物</option><option value="bottom">↓ 指向下方人物</option></select></label><div className="sound-fields"><label>环境声<input aria-label="背景拟声词" value={selectedPanel.ambience} maxLength={6} placeholder="沙沙、滴答" onChange={e => updatePanel('ambience', e.target.value)} /></label><label>大字拟声词<div className="sfx-input"><Volume2 size={18} /><input aria-label="拟声词" value={selectedPanel.sfx} maxLength={8} onChange={e => updatePanel('sfx', e.target.value)} /></div></label></div></div><div className="panel-local-controls"><label>本地重新排布<select aria-label="漫画构图" value={selectedPanel.layout || 'full'} onChange={e => changeLayout(e.target.value as 'full' | 'half' | 'breakout')}><option value="full">通栏场景</option><option value="half">半栏细节（自动成对）</option><option value="breakout">跨页人物／关键动作</option></select></label><p>构图只在本机计算，不调用 AI。拖动长漫中的文字可避让主体；<button onClick={() => patchSelected({ overlayPositions: undefined })}>恢复自动避让</button></p><div className="motion-editor"><label><input type="checkbox" checked={!!selectedPanel.motionEnabled} onChange={e => patchSelected({ motionEnabled: e.target.checked, motionType: selectedPanel.motionType || 'effect', motionEffect: selectedPanel.motionEffect || 'drift' })} />让这一格动起来</label><select aria-label="动图来源" value={selectedPanel.motionType || 'effect'} onChange={e => patchSelected({ motionType: e.target.value as 'effect' | 'video', motionEnabled: true })}><option value="effect">漫画特效</option><option value="video" disabled={!selectedPanel.motionSrc}>原视频节选 · 2.4 秒</option></select>{selectedPanel.motionType !== 'video' && <select aria-label="动态效果" value={selectedPanel.motionEffect || 'drift'} onChange={e => patchSelected({ motionEffect: e.target.value as 'drift' | 'rain' | 'sparkle' | 'speed', motionEnabled: true })}><option value="drift">镜头呼吸</option><option value="rain">雨丝流动</option><option value="sparkle">微光闪烁</option><option value="speed">速度线</option></select>}<p className="motion-reason"><Sparkles size={14} />{selectedPanel.motionReason || '修改后立即在长漫原位置播放'}</p></div></div></div><button className="primary-action panel-done" onClick={() => setPanelOpen(false)}>完成本格，继续看长漫 <Check size={17} /></button></section></div>}

    {step === 2 && detailsOpen && <div className="editor-scrim" onClick={event => event.target === event.currentTarget && setDetailsOpen(false)}><section className="panel-editor compact-sheet" role="dialog" aria-modal="true" aria-label="故事信息"><header><div><span>STORY NOTES</span><h2>标题与理解依据</h2></div><button onClick={() => setDetailsOpen(false)} aria-label="关闭故事信息"><X size={20} /></button></header><div className="script-summary"><label htmlFor="manga-title">漫画标题</label><input id="manga-title" value={title} maxLength={24} onChange={e => setTitle(e.target.value)} />{centralIdea && <div className="central-idea"><span>全片主干</span><p>{centralIdea}</p>{storyBeats.length > 0 && <ol>{storyBeats.map(beat => <li key={beat.id}><b>{beat.narrativePurpose}</b>{beat.summary}</li>)}</ol>}</div>}<label htmlFor="manga-hint">故事梗概</label><textarea id="manga-hint" value={hint} maxLength={500} onChange={e => setHint(e.target.value)} /><p className="dialogue-source">{fileName} · {duration.toFixed(1)} 秒 · 本段最多 {pageBudget(duration)} 页。{analysisModel ? `${analysisModel} 已联合理解画面与语言。` : ''}<br />解说用于叙事，人物直接说话才进入对白气泡。</p>{audioAnalysis.transcript && <details className="transcript-review"><summary>核对本机语音转写（{audioAnalysis.transcript.length} 字）</summary><p>{audioAnalysis.transcript}</p></details>}</div>{cost && <div className="usage-receipt"><div><span>本次画面理解</span><b>{cost.credits} 积分 <small>约 ¥{cost.rmb.toFixed(4)}</small></b></div><dl><div><dt>输入 Token</dt><dd>{cost.inputTokens.toLocaleString()}</dd></div><div><dt>输出 Token</dt><dd>{cost.outputTokens.toLocaleString()}</dd></div></dl><p>K3.1 Pro 标准版估算：输入 ¥13 / MTok，输出 ¥68 / MTok。仅计入本次理解，重绘按格单独计量。</p></div>}</section></div>}

    {themeOpen && <div className="editor-scrim style-scrim" onClick={event => event.target === event.currentTarget && setThemeOpen(false)}><section className="panel-editor theme-sheet" role="dialog" aria-modal="true" aria-label="页面主题"><header><div><span>PAGE APPEARANCE</span><h2>页面主题</h2></div><button onClick={() => setThemeOpen(false)} aria-label="关闭页面主题"><X size={20} /></button></header><p className="theme-note">只改变页面颜色与光感，不影响漫画画风、任务和积分。</p><div className="theme-compact" role="radiogroup" aria-label="选择界面主题"><button type="button" role="radio" aria-checked={uiTheme === 'classic'} className={uiTheme === 'classic' ? 'selected' : ''} onClick={() => setUiTheme('classic')}><i className="theme-swatch theme-swatch--classic" aria-hidden="true" />静帧纸感{uiTheme === 'classic' && <Check size={15} />}</button><button type="button" role="radio" aria-checked={uiTheme === 'blossom'} className={uiTheme === 'blossom' ? 'selected' : ''} onClick={() => setUiTheme('blossom')}><i className="theme-swatch theme-swatch--blossom" aria-hidden="true" />花信柔光{uiTheme === 'blossom' && <Check size={15} />}</button></div></section></div>}

    {styleOpen && <div className="editor-scrim style-scrim" onClick={event => event.target === event.currentTarget && setStyleOpen(false)}><section className="panel-editor style-sheet" role="dialog" aria-modal="true" aria-label="漫画笔与画风"><header><div><span>COMIC PEN · MAIN FLOW</span><h2>选择漫画画风</h2></div><button onClick={() => setStyleOpen(false)} aria-label="关闭漫画画风"><X size={20} /></button></header><div className="setting-section"><div className="setting-label"><b>漫画笔</b><small>{step === 2 ? '应用后保留原有分镜文字' : '上传前也可随时调整'}</small></div><div className="mode-switch"><button className={draftMode === 'faithful' ? 'selected' : ''} onClick={() => setDraftMode('faithful')}>原影漫画化</button><button className={draftMode === 'redraw' ? 'selected' : ''} onClick={() => setDraftMode('redraw')}>AI 原片修饰</button></div><p className="style-explainer">{draftMode === 'faithful' ? '保留人物与构图，在本地处理墨线、彩墨和纸张。' : `只优化清晰度、人物位置、脸部角度与完整裁切，每格 80 测试积分。`}</p><div className="style-all-groups" aria-label="全部 15 种风格"><section><h3>原影漫画化 <span>10 种</span></h3><div className="style-preview-grid">{STYLES.map(item => <button key={item.id} className={draftMode === 'faithful' && draftStyle === item.id ? 'selected' : ''} onClick={() => { setDraftMode('faithful'); setDraftStyle(item.id) }}><i className={`sample-filter sample-filter--${item.id}`} style={styleSampleStyle(0)} /><span><b>{item.name}</b><small>{item.subtitle}</small></span>{draftMode === 'faithful' && draftStyle === item.id && <Check size={16} />}</button>)}</div></section><section><h3>AI 原片修饰 <span>5 种 · 每格 80 测试积分</span></h3><div className="style-preview-grid">{AI_STYLES.map(item => <button key={item.id} className={draftMode === 'redraw' && draftAiStyle === item.id ? 'selected' : ''} onClick={() => { setDraftMode('redraw'); setDraftAiStyle(item.id) }}><i style={styleSampleStyle(item.preview)} /><span><b>{item.name}</b><small>{item.subtitle}</small></span>{draftMode === 'redraw' && draftAiStyle === item.id && <Check size={16} />}</button>)}</div></section></div></div><button className="primary-action style-confirm" onClick={() => { if (step === 0) { commitStyleChoice(draftMode, draftStyle, draftAiStyle); setStyleOpen(false); toast.success('漫画画风已选，首页已切换为所选风格') } else { void reprocessStyle() } }} disabled={step === 2 && (!styleDirty || busy)}>{step === 2 ? (styleDirty ? <><RefreshCw size={17} />应用并重新处理</> : '当前已使用这个风格') : '完成'}</button></section></div>}

    {jobsOpen && <div className="jobs-drawer" role="dialog" aria-modal="true" aria-label="我的作品" onClick={e => e.target === e.currentTarget && setJobsOpen(false)}><section className="jobs-panel"><header><h2>我的作品</h2><button onClick={() => setJobsOpen(false)} aria-label="关闭">关闭</button></header>{jobs.length ? jobs.map(job => <button className="job-row" key={job.id} onClick={() => resumeJob(job.id)}><span><b>{job.title}</b><small>{job.stage}</small></span><strong>{job.progress}%</strong></button>) : <p>还没有任务。上传一段视频后，可从这里回来继续。</p>}</section></div>}
    <input ref={fileRef} className="aux-file-input" type="file" aria-label="重新选择视频文件" disabled={busy} accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mov,.m4v" onChange={e => onUpload(e.target.files?.[0])} />
  </div>
}
