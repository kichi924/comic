import { PersonalSkin } from '@/components/Appearance'
import MemberCenter from '@/components/MemberCenter'
import { StoryEvidence } from '@/components/StoryEvidence'
import { InkSettings } from '@/components/InkSettings'
import type { InkEngine } from '@/lib/anime'
import { Studio, StyleSelect, Compare } from '@/components/Studio'
import { Published } from '@/components/Published'
import { parseSubtitles } from '@/lib/subtitles'
import { downloadShare } from '@/lib/share-file'
import { Brand } from '@/components/Brand'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowLeft, ArrowRight, Brush, Check, Clapperboard, Coins, Crown, CircleHelp, LoaderCircle, MoveHorizontal, Play, PenLine, Share2, UserRound, RefreshCw, Save, Settings2, Sparkles, Trash2, Upload, Volume2, X } from 'lucide-react'
import { toast } from 'sonner'
import { isAnimeStyle, isFilmStyle, FILM_STYLES, type AiStyleId, type StyleId } from '@/lib/styles'
import type { ComicPanel } from '@/types'
import { ComicStrip } from '@/components/ComicStrip'
import { ProcessingGate } from '@/components/ProcessingGate'
import { boot } from '@/lib/boot'
import { apiFetch } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import type { AudioAnalysis } from '@/lib/audio'
import { BILLING, balanceHalfPanels, pageBudget, pageCount, recommendMotion, recommendedSfx, REDRAW_RECIPE_VERSION,  } from '@contracts/comic-rules'
import Login from '@/pages/Login'
import { persistComicResult, type ComicResult } from '@/lib/job-result'
import { log } from '@/lib/logger'
import type { OverlayKind } from '@/lib/overlay-layout'
import type { JobCheckpoints } from '@/lib/job-progress'
import { readStyleChoice, STYLE_CHOICE_KEY, STYLE_SHOWCASE, styleConfirmationState, styleShowcaseImage, type CreationMode } from '@/lib/style-showcase'
import { bindClientLifecycle, ensureClientSession, startClientSession, traceClientEvent } from '@/lib/client-session'
import { authorizedRedrawPanelCount, degradePanelToOriginal, confirmedRedrawIds, hasPendingRedrawWork, needsUnderstandingBeforeRedrawRecovery, resetPanelForRedraw, serverCreditBalance } from '@/lib/redraw-state'
import { normalizeGeneratedStoryTitle } from '@contracts/story'

const FrameStudio=lazy(()=>import('@/components/FrameStudio').then(m=>({default:m.FrameStudio})))
function editLine(panel:ComicPanel, kind:'caption'|'dialogue'|'sfx'|'ambience', value:string): ComicPanel {
  if(kind==='dialogue') return {...panel,dialogue:value,dialogueSource:value?'手动编辑':'无',dialogueTranscriptIndex:null,speaker:value?panel.speaker:''}
  if(kind==='caption') return {...panel,caption:value,captionSource:value?'手动编辑':'无',captionTranscriptIndex:null}
  if(kind==='sfx') return {...panel,sfx:value,sfxDisabled:false,sfxTranscriptIndex:null}
  return {...panel,ambience:value}
}

function restorePanelMotion(panel: ComicPanel): ComicPanel {
  return { ...panel, motionType: 'video', motionSrc: undefined, liveFrames: undefined }
}
type UsageCost = { inputTokens: number, outputTokens: number, rmb: number, credits: number }

type UnderstandingResult = {
  title: string
  synopsis: string
  centralIdea?: string
  storyBeats?: ComicResult['storyBeats']
  characterBible?: string
  visualMood?: string
  modelId: string
  cost: { balance: number, rmb: number, credits: number }
  usage: { inputTokens: number, outputTokens: number }
  panels: Array<ComicPanel & { sourceIndex: number }>
}

export default function Home() {
  const [step, setStep] = useState(0)
  const [panels, setPanels] = useState<ComicPanel[]>([])
  const [title, setTitle] = useState('未命名故事')
  const [hint, setHint] = useState('')
  const [centralIdea, setCentralIdea] = useState('')
  const [storyBeats, setStoryBeats] = useState<Array<{ id: string, summary: string, narrativePurpose: string, sourceIndexes: number[] }>>([])
  const initialStyle = useRef(readStyleChoice()).current
  const [style, setStyle] = useState<StyleId>(initialStyle.style)
  const [creationMode, setCreationMode] = useState<CreationMode>(initialStyle.creationMode)
  const [aiStyle, setAiStyle] = useState<AiStyleId>(initialStyle.aiStyle)
  const [memberTab,setMemberTab] = useState<'wallet'|'profile'>('wallet')
  const [rate,setRate]=useState<number>(BILLING.redrawCreditsPerPanel)
  const [pending,setPending]=useState<File>()
  const [subtitles,setSubtitles]=useState<AudioAnalysis>()
  const [aiStory,setAiStory]=useState(false)
  const [framing,setFraming]=useState(false)
  const [voiceMode,setVoiceMode]=useState<'story'|'caption'|'source'>('story')
  const [soundWords,setSoundWords]=useState(true)
  const [speech,setSpeech]=useState(true)
  const [loginOpen,setLoginOpen]=useState(false)
  const [help,setHelp]=useState(false)
  const [publishOpen,setPublishOpen]=useState(false)
  const [liveShare,setLiveShare]=useState(false)
  const [capabilities,setCapabilities]=useState({ai:false,redraw:false,ink:false,asr:false,zhLocal:false,privatePreview:false})
  const [inkEngine,setInkEngine]=useState<InkEngine>('local')
  const [retryInk,setRetryInk]=useState(false)
  const lastSignature=useRef('')
  const [localOnly,setLocalOnly]=useState(false)
  const [skipVoice,setSkipVoice]=useState<null | (()=>void)>(null)
  const lastStyle=useRef<{creationMode:CreationMode,style:StyleId,aiStyle:AiStyleId}|undefined>(undefined)
  const toStudio=()=>{
    if(step===0){window.scrollTo({top:0,behavior:'smooth'});return}
    lastStyle.current={creationMode,style,aiStyle}
    setStep(0)
  }
  const readAgain=()=>{
    const previous=lastStyle.current
    if(previous)commitStyleChoice(previous.creationMode,previous.style,previous.aiStyle)
    setStep(3)
  }
  const reattach=useRef<HTMLInputElement>(null)
  const [demoLoading,setDemoLoading]=useState(false)
  useEffect(()=>{apiFetch('/api/capabilities').then(setCapabilities).catch(()=>undefined)},[])
  const liveCount = panels.filter(p=>p.motionEnabled && p.motionSrc).length
  const styleModalRailRef = useRef<HTMLDivElement>(null)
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
  const [speechLanguage, setSpeechLanguage] = useState<'zh' | 'en'>(() => 'zh')
  const [exporting, setExporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveStatus, setSaveStatus] = useState('')
  const [walletOpen, setWalletOpen] = useState(false)
  const [overlayEditor, setOverlayEditor] = useState<{ panelId: string, kind: 'caption' | 'dialogue' | 'sfx' } | null>(null)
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
  const { user, isAuthenticated, isLoading: authLoading, error: authError, refresh: refreshAuth, logout } = useAuth()
  const authUnavailable = !isAuthenticated && Boolean(authError)
  const accountName = user ? user.name?.trim() || user.unionId.replace(/^local:/, '') : ''
  const accountLabel = accountName || (authLoading ? '核对账号中' : authUnavailable ? '重试连接' : '登录 / 注册')
  const requireLogin = () => {
    if (authLoading) return false
    if (authUnavailable) {
      void refreshAuth()
      toast.info('正在重新连接账号服务，稍后再试')
      return false
    }
    if (!isAuthenticated) { setLoginOpen(true); return false }
    return true
  }
  const [jobs, setJobs] = useState<Array<{id:string, stage:string, progress:number, title:string}>>([])
  const [jobsOpen, setJobsOpen] = useState(false)
  const [shareUrl, setShareUrl] = useState('')
  const [sharing, setSharing] = useState(false)
  const activeJob = useRef('')
  const lastFile = useRef<File | null>(null)
  const mediaObjectUrl = useRef('')
  const processingStarted = useRef(0)
  const jobHeaders = { 'content-type': 'application/json' }
  const patchJob = async (id: string, data: import('@/lib/job-save').JobMutation) => {
    if (!id) return
    const { patchJobWithRecovery } = await import('@/lib/job-save')
    const response = await patchJobWithRecovery(id, data)
    if (response?.job?.payload?.checkpoints) setSavedCheckpoints(response.job.payload.checkpoints)
    if (response?.recovered) setProgressLabel('网络已恢复，服务器已确认保存成功')
    return response
  }
  const finalizeJob = async (id: string, result: ComicResult, stage = '漫画已完成') => {
    const { finalizeJobWithRecovery } = await import('@/lib/job-save')
    const response = await finalizeJobWithRecovery(id, result, stage, label => { setSaveStatus(label); setProgressLabel(label) })
    const checkpoints = response?.checkpoints || response?.job?.payload?.checkpoints
    if (checkpoints) setSavedCheckpoints(checkpoints)
    setSaveStatus('服务器已确认完整作品与最终检查点')
    return response
  }
  const commitStyleChoice = (nextMode: CreationMode, nextStyle: StyleId, nextAiStyle: AiStyleId) => {
    setCreationMode(nextMode); setStyle(nextStyle); setAiStyle(nextAiStyle)
    try { localStorage.setItem(STYLE_CHOICE_KEY, JSON.stringify({ selected: true, creationMode: nextMode, style: nextStyle, aiStyle: nextAiStyle })) } catch { /* 当前会话仍有效 */ }
  }
  const selectedPanel = panels[selected]
  const hasServerCheckpoint = Object.keys(savedCheckpoints).length > 0
  const draftFilm = draftMode==='faithful' && isFilmStyle(draftStyle)
  const draftAnime = draftMode==='faithful' && isAnimeStyle(draftStyle)
  const styles = STYLE_SHOWCASE.filter(item=>item.creationMode===draftMode && (draftMode==='redraw' || isFilmStyle(item.id)===draftFilm))
  const draftSample = styles.find(item=>item.id===draftStyle)
  const inkSettings=<InkSettings server={capabilities.ink} engine={inkEngine} change={setInkEngine}/>
  const styleDirty = (retryInk && draftAnime) || draftMode !== creationMode || (draftMode === 'faithful' ? draftStyle !== style : draftAiStyle !== aiStyle)
  const styleConfirmation = styleConfirmationState(step, busy, styleDirty, draftMode)
  const locallyEdited = creationMode==='redraw' ? panels.filter(p=>p.timingEvidence==='手动选帧' && !p.redrawStatus).length : 0
  const failedRedrawCount = panels.filter(panel => panel.redrawStatus === 'degraded').length
  const movie=creationMode==='faithful' && isFilmStyle(style)
  const currentStyleId = creationMode === 'redraw' ? aiStyle : style
  const overlayEditPanel = overlayEditor ? panels.find(panel => panel.id === overlayEditor.panelId) : undefined
  const overlayEditText = overlayEditPanel && overlayEditor ? overlayEditPanel[overlayEditor.kind] : ''
  const overlayEditLabel = overlayEditor?.kind === 'caption' ? '旁白' : overlayEditor?.kind === 'dialogue' ? '对白' : '拟声词'

  useEffect(() => {
    boot.stage(4, '上传页面已渲染，正在完成启动。')
    const frame = requestAnimationFrame(() => boot.ready())
    return () => cancelAnimationFrame(frame)
  }, [])
  useEffect(() => bindClientLifecycle(activeJob.current || undefined), [])
  useEffect(() => {
    if (!styleOpen && !themeOpen) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setStyleOpen(false); setThemeOpen(false) } }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [styleOpen, themeOpen])
  useEffect(() => {
    if (!styleOpen) return
    const frame = requestAnimationFrame(() => {
      const rail = styleModalRailRef.current
      const selected = rail?.querySelector<HTMLElement>('button.selected')
      if (rail && selected) rail.scrollLeft = selected.offsetLeft - (rail.clientWidth - selected.clientWidth) / 2
    })
    return () => cancelAnimationFrame(frame)
  }, [styleOpen, draftMode, draftStyle, draftAiStyle])
  useEffect(() => {
    if (authLoading || !isAuthenticated) return
    let active = true
    const load = () => apiFetch('/api/wallet')
    load().catch(error => {
      if (!(error instanceof Error) || !error.message.startsWith('网络连接失败')) throw error
      return new Promise(resolve => setTimeout(resolve, 900)).then(load)
    }).then(data => { if (active) { setWallet(data.balance || 0); setRate(data.pricing?.redrawPerPanel || BILLING.redrawCreditsPerPanel) } }).catch(() => undefined)
    return () => { active = false }
  }, [authLoading, isAuthenticated, user?.id])
  useEffect(() => () => {
    if (mediaObjectUrl.current) URL.revokeObjectURL(mediaObjectUrl.current)
  }, [])
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [step])
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])
  useEffect(() => {
    if (!busy || !activeJob.current) return
    const reconcile = () => apiFetch(`/api/jobs/${activeJob.current}`).then(job => {
      if (job.payload?.checkpoints) setSavedCheckpoints(job.payload.checkpoints)
    }).catch(() => undefined)
    reconcile(); const timer = window.setInterval(reconcile, 4000)
    return () => window.clearInterval(timer)
  }, [busy, fileName])
  useEffect(()=>{ setShareUrl('') },[title,panels])
  const account = (tab:'wallet'|'profile') => {
    if (!requireLogin()) return
    setMemberTab(tab);setWalletOpen(true)
  }
  const openJobs = async () => {
    if (!requireLogin()) return
    setJobs([]);setJobsOpen(true)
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

  const restoreResult = (result: ComicResult) => {
    const usedPanelIds = new Set<string>()
    const restored = result.panels.map((panel, index) => {
      let id = panel.id
      if (usedPanelIds.has(id)) id = `${panel.id}-panel-${index + 1}`
      usedPanelIds.add(id)
      const normalized = { ...panel, id }
      return restorePanelMotion(normalized)
    })
    setTitle(result.title); setHint(result.hint || ''); setCentralIdea(result.centralIdea || ''); setStoryBeats(result.storyBeats || [])
    setPanels(restored); setDuration(result.duration)
    commitStyleChoice(result.creationMode === 'redraw' ? 'redraw' : 'faithful', result.style || 'noir', result.aiStyle || 'ghibli')
    return restored
  }

  const resumeJob = async (id: string) => {
    try {
      const job = await apiFetch(`/api/jobs/${id}`, { headers: jobHeaders })
      activeJob.current = id
      lastFile.current=null
      if(mediaObjectUrl.current)URL.revokeObjectURL(mediaObjectUrl.current)
      mediaObjectUrl.current=''
      setLiveShare(false);setShareUrl('');setPanelOpen(false);setDetailsOpen(false)
      setAiStory(!!job.payload?.understandingTaskId)
      lastSignature.current=job.payload?.fileSignature||''
      setSubtitles(undefined);setAudioAnalysis({status:'no_audio',segments:[],transcript:''})
      setSaveStatus(''); setCost(null); setAnalysisModel('');setSelected(0)
      if (job.payload?.creationMode) commitStyleChoice(job.payload.creationMode,job.payload.style||'noir',job.payload.aiStyle||'ghibli')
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
        if (needsUnderstandingBeforeRedrawRecovery(job)) {
          setProgress(job.progress); setProgressLabel(job.stage); setStep(0); setResumeNeeded(true)
          setSaveStatus('已阻止把旧原片基础稿误标为续作完成')
          setError([job.error, '故事理解尚未完成，不能重绘或保存为续作完成。请重新选择同一视频；系统会先核对原任务、检查点和费用。'].filter(Boolean).join('；'))
          traceClientEvent('已阻止越过理解阶段续作', { status: job.status, progress: job.progress, hasUnderstanding: false, hasServerResult: true }, 'warn')
        } else if (job.status === 'complete') {
          setStep(3)
          setError('')
        } else if (job.result.creationMode === 'redraw') {
          processingStarted.current = Date.now()
          setStep(1); setBusy(true); setError(''); setProgress(86); setProgressLabel('正在核对已保存分镜，从未完成的一格继续')
          try {
            const completed = await redrawPanels(restored, job.result.aiStyle || 'ghibli', job.result)
            const saved = await saveJobCheckpoint(id, { ...job.result, redrawRecipeVersion: REDRAW_RECIPE_VERSION, panels: completed }, { status: 'complete', progress: 100, stage: '断点续作完成，漫画已保存' }, { finalSavedAt: new Date().toISOString() })
            setPanels(saved.panels); setProgress(100); setStep(3); toast.success('已从最近完成的格继续，未重复生成或扣费')
          } catch (error) {
            setStep(0); setResumeNeeded(true); setError(error instanceof Error ? error.message : '续作暂时中断，可再次恢复')
          } finally { setBusy(false) }
        } else { setStep(2) }
      } else {
        setPanels([]);setHint('');setTitle(job.title); setProgress(job.progress); setProgressLabel(job.stage); setStep(0); setResumeNeeded(true)
        setError(job.payload?.understanding
          ? '故事理解已保存在服务器。请重新选择同一视频，只恢复本地画面并继续生成，不会重复理解。'
          : '本地解析进度已记录。原视频与音轨未上传，请重新选择同一视频继续。')
      }
      setJobsOpen(false)
    } catch (e) {
      const local = await import('@/lib/draft-store').then(({ readLocalDraft }) => readLocalDraft(id))
      if (local?.result?.panels?.length) {
        if (hasPendingRedrawWork(local.result)) {
          setStep(0); setResumeNeeded(true); setError('这份本机草稿仍在等待 AI 处理，未作为完成稿打开。请联网恢复云端任务后继续。')
          setSaveStatus('未完成的本机草稿已保留')
        } else {
          restoreResult(local.result); setStep(3); setSaveStatus('云端暂不可读，已恢复本机副本；导出不会触发 AI 或扣费')
        }
      } else toast.error(e instanceof Error ? e.message : '任务恢复失败')
    }
  }

  // Only resume on explicit selection. Shared browsers must not open another account's last local draft.
  const redrawPanels = async (source: ComicPanel[], nextStyle: AiStyleId, story?: Partial<Parameters<typeof persistComicResult>[1]>) => {
    if (!capabilities.redraw) throw new Error('本站暂未启用 AI 重绘，已保留原作品，不会扣费')
    const { redrawInBackground } = await import('@/lib/redraw')
    const [job, serverWalletResponse] = await Promise.all([
      apiFetch(`/api/jobs/${activeJob.current}`),
      apiFetch('/api/wallet'),
    ])
    const serverWallet = serverCreditBalance(serverWalletResponse)
    setWallet(serverWallet)
    const sameBatch = job.payload?.checkpoints?.redrawStyle === nextStyle && job.payload?.checkpoints?.redrawRecipeVersion === REDRAW_RECIPE_VERSION && Boolean(job.result)
    const checkpointIds = new Set<string>(job.payload?.checkpoints?.redrawStyle === nextStyle ? job.payload.checkpoints.generatedPanelIds || [] : [])
    const done = confirmedRedrawIds(source, job, checkpointIds, nextStyle, REDRAW_RECIPE_VERSION)
    const invalidCompletedPanels = checkpointIds.size - done.size
    // 非完成格一律清除 styled 资产；旧风格、旧规则或伪完成图不得进入新一批展示。
    let current = source.map(panel => done.has(panel.id) ? { ...panel, redrawStatus: 'complete' as const } : resetPanelForRedraw(panel))
    traceClientEvent('AI 漫画批次核对', {
      requestedStyle: nextStyle, recipeVersion: REDRAW_RECIPE_VERSION, sameBatch, processingPipeline: 'generate_image', localFilterApplied: false,
      serverStyle: job.result?.aiStyle || job.payload?.aiStyle || 'unknown', totalPanels: source.length,
      completedPanels: done.size, invalidCompletedPanels, hasServerResult: Boolean(job.result),
    })
    let identityReferenceKeys: string[] = sameBatch ? job.payload?.checkpoints?.identityReferenceKeys || [] : []
    const previousWaves = Number(job.payload?.checkpoints?.redrawCompletedWaves)
    const previousWaveMs = Number(job.payload?.checkpoints?.redrawWaveMsTotal)
    let completedWaves = sameBatch && Number.isFinite(previousWaves) ? Math.max(0, Math.floor(previousWaves)) : 0
    let waveMsTotal = sameBatch && Number.isFinite(previousWaveMs) ? Math.max(0, previousWaveMs) : 0
    const baseResult = { title, hint, centralIdea, storyBeats, duration, ...story, creationMode: 'redraw' as const, redrawRecipeVersion: REDRAW_RECIPE_VERSION, style, aiStyle: nextStyle, panels: current }
    if (!sameBatch) {
      setProgressLabel('正在准备二维角色设定图，统一五官、发型与服饰')
      const { prepareIdentityReferences } = await import('@/lib/identity-reference')
      identityReferenceKeys = await prepareIdentityReferences(activeJob.current, source)
      setProgressLabel(identityReferenceKeys.length ? '角色脸部、肤色与服饰参考已保存；开始逐格重绘' : '没有可用的角色设定图，按每格原片重绘')
      const base = await saveJobCheckpoint(activeJob.current, baseResult, { status: 'waiting_redraw', progress: 86, stage: '角色参考与原分镜已保存，正在逐格生成' }, { generatedPanelIds: Array.from(done), redrawStyle: nextStyle, redrawRecipeVersion: REDRAW_RECIPE_VERSION, redrawTotalPanels: current.length, redrawCompletedWaves: 0, redrawWaveMsTotal: 0, identityReferenceKeys, identityReferencesReadyAt: new Date().toISOString(), understandingCompleteAt: job.payload?.checkpoints?.understandingCompleteAt })
      current = base.panels; setPanels(current)
    }
    const remaining = current.filter(panel => !done.has(panel.id)).length
    const authorizedCount = authorizedRedrawPanelCount(remaining, serverWallet, serverWalletResponse.pricing?.redrawPerPanel ?? BILLING.redrawCreditsPerPanel)
    const pending = current.map((panel, index) => ({ panel, index })).filter(({ panel }) => !done.has(panel.id)).slice(0, authorizedCount)
    const allFailures: string[] = []
    if (authorizedCount < remaining) {
      current = current.map(panel => !done.has(panel.id) && !pending.some(item => item.panel.id === panel.id) ? degradePanelToOriginal(panel, '积分不足，未发起本格付费生成') : panel)
      allFailures.push(`${remaining - authorizedCount} 格因积分不足未提交`)
      setError(`积分仅够 ${authorizedCount} 格；其余画面保留原图，不会欠费或中断整部作品`)
    }
    for (let offset = 0; offset < pending.length; offset += 2) {
      const wave = pending.slice(offset, offset + 2)
      const waveStartedAt = Date.now()
      setProgressLabel(`两格并行重绘为非写实二维漫画 · 本波 ${wave.map(({ index }) => index + 1).join('、')} 格 · 已保存 ${done.size} 格`)
      current = current.map(panel => wave.some(item => item.panel.id === panel.id) ? { ...panel, redrawStatus: 'processing' as const } : panel)
      setPanels(current)
      const results = await Promise.allSettled(wave.map(({ panel, index }) => {
        const subjectOnLeft = panel.subjectBox ? panel.subjectBox.x + panel.subjectBox.width / 2 < 50 : index % 2 === 0
        return redrawInBackground(activeJob.current, {
          style: nextStyle, scene: panel.scene, action: panel.action, image: panel.image?.startsWith('data:image/') ? panel.image : undefined,
          imageKey: panel.imageKey, panelId: panel.id, identityReferenceKeys,
          expression: panel.expression, composition: panel.composition, shot: panel.shot,
          characters: visualBibleRef.current.characters, visualMood: visualBibleRef.current.mood,
          bubbleSpace: subjectOnLeft ? '右上' : '左上', subjectBox: panel.subjectBox, faceBox: panel.faceBox, keyObjectBox: panel.keyObjectBox, panelIndex: index + 1, panelCount: current.length,
        }, setProgressLabel).then(data => ({ panel, data }))
      }))
      const failures: string[] = []
      results.forEach(result => {
        if (result.status === 'fulfilled') {
          const { panel, data } = result.value
          if (typeof data.balance === 'number') setWallet(data.balance)
          current = current.map(item => item.id === panel.id ? { ...item, styledImage: data.image, styledImageKey: data.styledImageKey, redrawStatus: 'complete', redrawError: undefined, redrawStyle: nextStyle, redrawRecipeVersion: REDRAW_RECIPE_VERSION } : item)
          done.add(panel.id)
        } else {
          const message = result.reason instanceof Error ? result.reason.message : '本格重绘失败'
          failures.push(message); allFailures.push(message)
          const failedPanel = wave[results.indexOf(result)]?.panel
          if (failedPanel) current = current.map(item => item.id === failedPanel.id ? degradePanelToOriginal(item, message) : item)
        }
      })
      // 一轮无论成功或明确失败，都形成一次真实服务响应样本；只计生成等待，不把配置超时当正常速度。
      const waveMs = Math.max(0, Date.now() - waveStartedAt)
      completedWaves += 1
      waveMsTotal += waveMs
      setPanels(current)
      setProgress(86 + Math.round(done.size / current.length * 9))
      const saved = await saveJobCheckpoint(activeJob.current, { ...baseResult, panels: current }, { status: 'waiting_redraw', progress: 86 + Math.round(done.size / current.length * 9), stage: `已保存 ${done.size} / ${current.length} 格，可断点续作` }, { generatedPanelIds: Array.from(done), redrawStyle: nextStyle, redrawRecipeVersion: REDRAW_RECIPE_VERSION, redrawTotalPanels: current.length, redrawCompletedWaves: completedWaves, redrawWaveMsTotal: waveMsTotal, redrawLastWaveMs: waveMs, lastPanelSavedAt: new Date().toISOString() })
      current = saved.panels
      setProgressLabel(`已保存 ${done.size} / ${current.length} 格；成功格不会因另一格失败而丢失`)
      if (failures.length) setProgressLabel(`本波 ${failures.length} 格已回原图，继续后续格；成功画面已保存`)
    }
    if (allFailures.length) setError(`${allFailures.length} 格 AI 重绘未完成，已标记为原片。${allFailures[0]}`)
    return current
  }

  const chosenMode=creationMode, chosenStyle=style
  const processVideo = async (file: File, demo = false) => {
    const creationMode = demo ? 'faithful' : chosenMode
    const style = chosenStyle
    const engine = demo ? 'local' : inkEngine
    setRetryInk(false)
    if (demo) {
      if(chosenMode==='redraw') toast.info('示例将使用免费的本地画风，云端重绘未启动。')
      commitStyleChoice('faithful',style,aiStyle)
    }
    startClientSession()
    setCentralIdea('');setStoryBeats([]);setShareUrl('');setLiveShare(false)
    setPanels([]);setSelected(0);setAudioAnalysis({status:'no_audio',segments:[],transcript:''})
    setLocalOnly(demo || (creationMode==='faithful' && !aiStory))
    styledFrameCache.current.clear()
    if(mediaObjectUrl.current){URL.revokeObjectURL(mediaObjectUrl.current);mediaObjectUrl.current=''}
    visualBibleRef.current={characters:'',mood:''}
    if (!resumeNeeded || demo) activeJob.current=''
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
    setFileName(file.name); setTitle('故事理解中'); setStep(1); setBusy(true); setError(''); setCost(null); setProgress(4); setProgressLabel('读取时长与视频画面'); setAnalysisModel(''); setSavedCheckpoints({}); setSaveStatus('')
    const fileSignature = `${file.name}:${file.size}:${file.lastModified}`
    lastSignature.current=fileSignature
    if (isAuthenticated) try {
      let reused = false
      if (activeJob.current) {
        try {
          const existing = await apiFetch(`/api/jobs/${activeJob.current}`)
          reused = existing.payload?.fileSignature === fileSignature
          if (!reused) activeJob.current = ''
        } catch { activeJob.current = '' }
      }
      if (!reused) {
        const created = await apiFetch('/api/jobs', { method: 'POST', headers: jobHeaders, body: JSON.stringify({ title: '故事理解中', payload: { fileName: file.name, fileSignature, creationMode, style, aiStyle } }) })
        activeJob.current = created.id
        localStorage.setItem('shengman_active_job', created.id)
      }
      ensureClientSession(activeJob.current || undefined)
      traceClientEvent('服务器任务已关联', { reused })
      styledFrameCache.current.clear()
      performance.clearMarks()
      await patchJob(activeJob.current, { status: 'processing', progress: 4, stage: '正在本地提取关键画面', checkpoint: { fileSignature, localStartedAt: new Date().toISOString() } })
      mark('job_ready')
    } catch (e) {
      // 云端不可用时仍继续本机抽帧和阅读；没有 jobId 时不发起付费 AI 请求。
      activeJob.current = ''
      setError(`云端任务暂不可用，将先生成本机可读稿：${e instanceof Error ? e.message : '网络中断'}`)
      traceClientEvent('云端任务不可用，转本机基础稿', { message: e instanceof Error ? e.message : '网络中断' }, 'warn')
    }
    const sourceHint = demo ? '雨夜，一位旅人带着旧车票回到故乡，在末班车上重新想起一个重要约定。' : hint
    if (demo) {setHint(sourceHint);setSubtitles(undefined)}
    let deliveredPanels: ComicPanel[] = []
    try {
      const [{ stylizeFramesDetailed }, { analyzeVideo }, { analyzeAudioOrDegrade }, { understandInBackground }, { buildReadableDraft, frameToReadablePanel, applyAudioToReadableDraft, applyComicVoice }] = await Promise.all([
        import('@/lib/comic'), import('@/lib/video'), import('@/lib/audio'), import('@/lib/understanding'), import('@/lib/readable-draft'),
      ])
      const local = { video: 4, audio: 4 }
      const updateLocal = (kind: 'video' | 'audio', value: number, label: string) => {
        local[kind] = value
        setProgress(Math.min(71, Math.max(4, Math.round((local.video + local.audio) / 2))))
        setProgressLabel(label)
      }
      const skipAudio:AudioAnalysis={status:'no_audio',segments:[],transcript:''}
      const linkedJob=activeJob.current
      let voiceActive=true
      const voiceAbort=new AbortController()
      const audioPromise = (demo || subtitles || !speech || !capabilities.asr ? Promise.resolve(demo ? skipAudio : subtitles || skipAudio) : Promise.race([
        analyzeAudioOrDegrade(file,(value,label)=>{if(voiceActive && lastFile.current===file)updateLocal('audio',value,label)},speechLanguage,capabilities.zhLocal,voiceAbort.signal),
        new Promise<AudioAnalysis>(resolve=>setSkipVoice(()=>()=>{resolve(skipAudio);voiceAbort.abort()}))
      ])).then(async value => {
        voiceActive=false
        if(lastFile.current!==file) return value
        setSkipVoice(null)
        mark('audio_complete')
        await patchJob(linkedJob, { checkpoint: { localAudioCompleteAt: new Date().toISOString(), audioStatus: value.status }, stage: value.status === 'unavailable' ? '语音不可用，已降级为纯画面理解' : '本机语音转写完成，准备提交理解' }).catch(() => undefined)
        return value
      })
      const result = await analyzeVideo(file, (value, label) => updateLocal('video', value, label))
      mark('video_frames_complete')
      await patchJob(activeJob.current, { checkpoint: { localVideoCompleteAt: new Date().toISOString(), candidateCount: result.frames.length }, stage: '本地画面提取完成，基础稿已可读' }).catch(() => undefined)
      let basePanels = buildReadableDraft(result.frames, result.duration, fileSignature).panels.map(panel => creationMode === 'redraw' ? resetPanelForRedraw(panel) : panel)
      deliveredPanels = basePanels
      // 抽帧完成仍停留整页处理页；逐格基础稿只用于保存和恢复，不把等待状态或微调面板推给用户。
      setPanels(basePanels); setDuration(result.duration)
      void import('@/lib/draft-store').then(({ saveLocalDraft }) => saveLocalDraft(activeJob.current || `local:${fileSignature}`, { title: '故事理解中', hint: sourceHint, duration: result.duration, creationMode, style, aiStyle, panels: basePanels }))
      setProgressLabel(`已选取 ${basePanels.length} 个关键画面`)
      if (mediaObjectUrl.current) URL.revokeObjectURL(mediaObjectUrl.current)
      mediaObjectUrl.current = result.url
      const audio = await audioPromise
      if (audio.source==='subtitles' && audio.segments.some(x=>x.start>=result.duration || x.end>result.duration+.5)) {
        setPending(file);setSubtitles(undefined);setResumeNeeded(!!activeJob.current);setPanels([]);setStep(0)
        toast.error('字幕时间超出视频范围，请更换字幕，或跳过字幕后继续')
        return
      }
      mark('local_analysis_complete'); setAudioAnalysis(audio)
      basePanels = applyAudioToReadableDraft(basePanels, audio, creationMode === 'faithful' ? result.frames : undefined, result.duration)
      basePanels = basePanels.map((panel,index)=>{
        const start = Math.max(0, Math.min(result.duration-1.5, panel.time-.35))
        return {...panel, motionSrc:result.url, motionEnabled:index===0 || panel.metrics.motion>.09,
          motionType:'video' as const, clipStart:start, clipEnd:Math.min(start+1.5,result.duration)}
      })
      if(demo){
        basePanels=Array.from({length:6},(_,i)=>i).flatMap(beat=>{
          const frame=result.frames.filter(f=>Math.floor(f.time/2)===beat).sort((a,b)=>Math.abs(a.time-beat*2-1)-Math.abs(b.time-beat*2-1))[0]
          if(!frame)return []
          return [{...frameToReadablePanel(frame),page:beat<3?1:2, motionEnabled:beat===0||beat===5,
            motionType:'video' as const,motionSrc:result.url,clipStart:beat*2+.15,clipEnd:beat*2+1.65}]
        })
      }
      if(creationMode==='faithful' && (demo || !aiStory)) {
        basePanels=applyComicVoice(basePanels,demo ? {demo:true,mode:'story'} :
          {mode:voiceMode,hasTranscript:audio.segments.length>0,sfx:soundWords})
      }
      deliveredPanels = basePanels
      setPanels(basePanels)
      if (audio.status === 'unavailable') setError(`语音不可用，已按纯画面继续：${audio.error || '本机识别未完成'}`)
      let stylingStarted = false
      let styledCandidates: Promise<Awaited<ReturnType<typeof stylizeFramesDetailed>>> = Promise.resolve({ images: new Map(), failedIds: [], faceBoxes: new Map() })
      const startStyling = (chosen?: ComicPanel[]) => {
        if (stylingStarted || creationMode !== 'faithful') return
        stylingStarted = true
        const concurrency = navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4 ? 1 : 2
        styledCandidates = stylizeFramesDetailed(chosen ?? (!demo && aiStory ? result.frames : basePanels), style, styledFrameCache.current, concurrency, engine,
          isAnimeStyle(style) ? (done,total)=>{
            setProgress(86+9*done/total)
            setProgressLabel(`${engine==='server'?'云端':'本机'} AI 线稿 · 已绘制 ${done} / ${total} 格`)
          } : undefined)
      }
      let understanding: UnderstandingResult | null = null
      if (activeJob.current && !demo && (creationMode === 'redraw' || aiStory)) {
        setProgress(72); setProgressLabel(audio.transcript ? 'AI 正在联合理解画面、可读字幕、旁白与对白；基础稿已保留' : 'AI 正在读取人物、场景与动作；基础稿已保留')
        try {
          understanding = await understandInBackground(activeJob.current, result.duration, sourceHint, result.frames, audio, (value, label) => { setProgress(value); setProgressLabel(label) }, () => {
            mark('understanding_submitted')
            if (creationMode === 'faithful' && !isAnimeStyle(style)) startStyling()
          })
        } catch (understandingError) {
          if (creationMode === 'redraw') basePanels = basePanels.map(panel => degradePanelToOriginal(panel, '画面理解未完成，未发起本格付费重绘'))
          setError(`AI 理解未完成，已保留 ${basePanels.length} 格基础稿，可阅读和导出：${understandingError instanceof Error ? understandingError.message : '服务暂不可用'}`)
          traceClientEvent('AI理解失败，保留基础稿', { panelCount: basePanels.length }, 'warn')
        }
      }
      if (understanding) {
        mark('understanding_complete')
        await patchJob(activeJob.current, { checkpoint: { understandingCompleteAt: new Date().toISOString() }, stage: '原片事实、时间顺序与分镜已保存' }).catch(() => undefined)
        setTitle(understanding.title); setHint(understanding.synopsis); setCentralIdea(understanding.centralIdea || ''); setStoryBeats(understanding.storyBeats || []); setAnalysisModel(understanding.modelId)
        visualBibleRef.current = { characters: understanding.characterBible || '', mood: understanding.visualMood || '' }
        setWallet(understanding.cost.balance); setCost({ ...understanding.usage, rmb: understanding.cost.rmb, credits: understanding.cost.credits })
      }
      const usedPanelIds = new Set<string>()
      const understoodPanels: ComicPanel[] = understanding ? understanding.panels.map((story: ComicPanel & { sourceIndex: number }, panelPosition: number) => {
        const { sourceIndex, ...narrative } = story
        const sourceFrame = result.frames[sourceIndex - 1]
        if (!sourceFrame) throw new Error(`分镜引用了不存在的候选画面 ${sourceIndex}，已保留基础稿`)
        const source = frameToReadablePanel(sourceFrame)
        let panelId = source.id
        if (usedPanelIds.has(panelId)) panelId = `${source.id}-panel-${panelPosition + 1}`
        usedPanelIds.add(panelId)
        const motion = recommendMotion(narrative, sourceIndex - 1)
        const panel: ComicPanel = { ...source, ...narrative, id: panelId, motionEnabled: motion.enabled || panelPosition===0, motionType: 'video', motionEffect: motion.effect, motionReason: motion.reason, motionSrc: result.url, clipStart: Math.max(0,Math.min(result.duration-1.5,source.time-.35)), clipEnd: Math.min(result.duration,source.time+1.15) }
        return creationMode === 'redraw' ? resetPanelForRedraw(panel) : panel
      }) : basePanels
      let completedPanels = understoodPanels
      const storyTitleEvidence = [
        understanding?.centralIdea,
        ...(understanding?.storyBeats || []).map(beat => beat.summary),
        ...basePanels.flatMap(panel => [panel.caption, panel.action, panel.scene]),
      ]
      const resultTitle = demo ? '雨夜来信' : normalizeGeneratedStoryTitle(understanding?.title, storyTitleEvidence, `定格的${Math.ceil(result.duration)}秒`)
      const nextResult = {
        title: resultTitle,
        hint: understanding?.synopsis || sourceHint,
        centralIdea: understanding?.centralIdea || '',
        storyBeats: understanding?.storyBeats || [],
        duration: result.duration,
        creationMode,
        understandingStatus: understanding ? 'complete' as const : creationMode === 'redraw' || aiStory ? 'failed' as const : undefined,
        redrawRecipeVersion: creationMode === 'redraw' ? REDRAW_RECIPE_VERSION : undefined,
        style, aiStyle, panels: completedPanels,
      }
      setTitle(resultTitle)
      if (creationMode === 'redraw' && understanding) {
        setProgress(86); setProgressLabel(`分镜先保存，再逐格二维漫画重绘 ${understoodPanels.length} 格`)
        completedPanels = await redrawPanels(understoodPanels, aiStyle, nextResult)
      } else if (creationMode === 'redraw') {
        // AI 路径理解失败时只保留明确标注的原片基础稿，绝不套用本地滤镜冒充所选 AI 风格。
        completedPanels = understoodPanels.map(panel => degradePanelToOriginal(panel, panel.redrawError || '画面理解未完成，未发起本格付费重绘'))
        traceClientEvent('AI路径保持原片基础稿', { requestedStyle: aiStyle, recipeVersion: REDRAW_RECIPE_VERSION, panelCount: completedPanels.length, localFilterApplied: false, imageModelRequested: false }, 'warn')
      } else {
        setProgress(86)
        setProgressLabel(isAnimeStyle(style) ? (engine==='server'?'正在请求云端 AI 绘制线稿':'正在加载本机 AI，绘制线稿和人物') : '正在合成分镜画面')
        startStyling(isAnimeStyle(style) ? understoodPanels : undefined)
        const styled = await styledCandidates
        traceClientEvent('本地漫画化处理完成', { requestedStyle: style, localFilterApplied: !isAnimeStyle(style), imageModelRequested: isAnimeStyle(style), inkEngine:engine, candidateCount: result.frames.length, failedCandidates: styled.failedIds.length })
        completedPanels = understoodPanels.map(panel => ({ ...panel, faceBox: styled.faceBoxes.get(panel.id) ?? styled.faceBoxes.get(panel.id.split("-panel-")[0]) ?? panel.faceBox, styledImage: styled.images.get(panel.id) || styled.images.get(panel.id.split("-panel-")[0]) || panel.image, styledImageKey: undefined }))
        if (styled.failedIds.length) toast.warning(`${styled.failedIds.length} 格图片读取失败，已保留原帧；其余画面已应用新风格`)
      }
      deliveredPanels = completedPanels
      setPanels(completedPanels); mark('comic_render_complete'); setSelected(0); setProgress(96)
      void import('@/lib/draft-store').then(({ saveLocalDraft }) => saveLocalDraft(activeJob.current || `local:${fileSignature}`, { ...nextResult, panels: completedPanels }))
      if (!activeJob.current) {
        setProgress(100); setStep(3); setSaveStatus('作品已保存在本机，点「保存作品」可同步到个人作品库')
        toast.success('作品已生成，可阅读和导出')
        return
      }
      setProgressLabel('正在分别保存漫画图片与分镜文字')
      let saved: Awaited<ReturnType<typeof persistComicResult>>
      try {
        const finalStage = creationMode === 'redraw' && completedPanels.some(panel => panel.redrawStatus !== 'complete') ? '原片基础稿已保存，AI 漫画格待重试' : '漫画已完成'
        saved = await saveJobCheckpoint(activeJob.current, { ...nextResult, panels: completedPanels }, { status: 'complete', progress: 100, stage: finalStage }, { finalSavedAt: new Date().toISOString() })
      } catch (saveError) {
        setPanels(completedPanels); setProgress(100); setStep(3); setResumeNeeded(false)
        setSaveStatus('长漫已生成；服务器尚未确认最终保存，可在本页重试')
        setError(`长漫已生成并保留在本页，最终保存尚未确认：${saveError instanceof Error ? saveError.message : '网络中断'}`)
        return
      }
      completedPanels = saved.panels; deliveredPanels = completedPanels; setPanels(completedPanels)
      styledFrameCache.current.clear()
      mark('save_complete')
      log.info('video processing summary', { jobId: activeJob.current || undefined, elapsedMs: Math.round(performance.now() - startedAt), extractedFrames: performance.getEntriesByName('shengman-frame-extracted').length, styledFrames: performance.getEntriesByName('shengman-frame-styled').length })
      setProgress(100); setProgressLabel('完整作品与封面已保存'); setStep(3); if (!completedPanels.some(panel=>panel.redrawStatus==='degraded')) toast.success('长漫与标题封面已生成并保存')
    } catch (caught) {
      traceClientEvent('创作流程中断', { message: caught instanceof Error ? caught.message : '视频解析失败' }, 'error')
      const current = activeJob.current ? await apiFetch(`/api/jobs/${activeJob.current}`).catch(() => null) : null
      await patchJob(activeJob.current, { status: current?.status === 'failed' ? 'failed' : 'waiting_redraw', stage: '进度已保留，可从最近阶段继续', error: caught instanceof Error ? caught.message : '视频解析失败', checkpoint: { interruptedAt: new Date().toISOString() } }).catch(() => undefined)
      setError(caught instanceof Error ? caught.message : '视频解析失败，请重试')
      if (deliveredPanels.length) {
        const unfinished=creationMode==='faithful' && isAnimeStyle(style) && deliveredPanels.some(p=>!p.styledImage)
        setRetryInk(unfinished)
        setPanels(deliveredPanels); setStep(3); setSaveStatus(unfinished?'日漫处理未完成，暂时显示原帧。点「换风格」切换运算方式后重试。':'处理中断，已完成的画面仍可阅读和导出')
      } else { setStep(0); setResumeNeeded(true) }
    } finally { setBusy(false);setSkipVoice(null) }
  }

  const onUpload = async (file?: File) => {
    if (!file || busy || saving) return
    if (fileRef.current) fileRef.current.value = ''
    try { const { validateVideoFile } = await import('@/lib/video'); validateVideoFile(file) } catch (e) {
      const message = e instanceof Error ? e.message : '视频不符合上传要求'
      setStep(0); setError(message); toast.error(message, { duration: 6000 }); return
    }
    if (resumeNeeded && lastSignature.current && lastSignature.current!==[file.name,file.size,file.lastModified].join(':')) {
      toast.error('文件与上次任务不符，请选择同一视频或新建故事');return
    }
    if (!resumeNeeded) {
      setSubtitles(undefined);setHint('');setAiStory(false)
    }
    setInkEngine('local')
    setPending(file)
  }
  const loadDemo = async () => {
    setDemoLoading(true)
    try {
      const r=await fetch('/demo/rain-letter.mp4')
      if (!r.ok) throw new Error('示例视频加载失败')
      await processVideo(new File([await r.blob()], '原创示例 · 雨夜来信.mp4', { type: 'video/mp4' }), true)
    } catch(e) {toast.error(e instanceof Error?e.message:'示例视频加载失败')}
    finally {setDemoLoading(false)}
  }
  const openStyle = () => {
    setInkEngine('local'); setDraftMode(creationMode); setDraftStyle(style); setDraftAiStyle(aiStyle)
    setStyleOpen(true); setPanelOpen(false)
  }
  const importText = async (file?:File)=>{
    if(!file) return
    try {
      if(file.size>262144) throw new Error('字幕文件不能超过 256 KB')
      setSubtitles(parseSubtitles(await file.text()))
    } catch(e){setSubtitles(undefined);toast.error(e instanceof Error?e.message:'请检查字幕格式')}
  }
  const attachOriginal=(file?:File)=>{
    if(!file)return
    if ([file.name,file.size,file.lastModified].join(':')!==lastSignature.current){toast.error('请选择与此漫画对应的原视频');return}
    if(mediaObjectUrl.current)URL.revokeObjectURL(mediaObjectUrl.current)
    lastFile.current=file;mediaObjectUrl.current=URL.createObjectURL(file)
    setPanels(old=>old.map((p,i)=>({...p,motionEnabled:p.motionEnabled??i===0,motionSrc:mediaObjectUrl.current,clipStart:p.clipStart??p.time,clipEnd:p.clipEnd??p.time+1.5})))
    toast.success('原片已关联，可在编辑中切换 Live')
  }
  const reprocessStyle = async () => {
    setShareUrl('')
    if (!styleDirty || busy) { setStyleOpen(false); return }
    const previous = { creationMode, style, aiStyle }
    traceClientEvent('应用新风格请求', {
      previousMode: previous.creationMode, previousLocalStyle: previous.style, previousAiStyle: previous.aiStyle,
      nextMode: draftMode, nextLocalStyle: draftStyle, nextAiStyle: draftAiStyle,
      recipeVersion: draftMode === 'redraw' ? REDRAW_RECIPE_VERSION : 'local-v2', hasCloudJob: Boolean(activeJob.current),
    })
    processingStarted.current = Date.now()
    setLocalOnly(draftMode==='faithful');setStyleOpen(false); setStep(1); setBusy(true); setError(''); setProgress(82)
    commitStyleChoice(draftMode, draftStyle, draftAiStyle)
    setProgressLabel(draftMode === 'redraw' ? '确认新风格，准备逐格二维漫画重绘' : draftFilm ? '正在套印胶片与字幕' : inkEngine==='server'?'正在请求云端线稿':'正在绘制日漫线稿')
    try {
      if (!activeJob.current && draftMode === 'redraw') throw new Error('当前是本机恢复稿，AI 重绘需要先恢复云端任务；可先使用原影漫画化')
      let nextPanels: ComicPanel[]
      if (draftMode === 'redraw') nextPanels = await redrawPanels(panels, draftAiStyle)
      else {
        const { stylizeFramesDetailed } = await import('@/lib/comic')
        // 明确重新处理时不能复用旧图；恢复稿原字段为空时使用当前可读图片，全部失败则明确报错。
        styledFrameCache.current.clear()
        const sources = panels.map(panel => ({ id: panel.id, image: panel.image || panel.styledImage }))
        const styled = await stylizeFramesDetailed(sources, draftStyle, styledFrameCache.current, 2, inkEngine, (done,total)=>{
          setProgress(82+13*done/total)
          setProgressLabel(`正在${draftFilm?'调色':'绘制'} · 已完成 ${done} / ${total} 格`)
        })
        traceClientEvent('本地漫画化处理完成', { requestedStyle: draftStyle, localFilterApplied: !draftAnime, imageModelRequested: draftAnime, inkEngine, candidateCount: sources.length, failedCandidates: styled.failedIds.length })
        nextPanels = panels.map(panel => ({ ...panel, faceBox: styled.faceBoxes.get(panel.id) ?? styled.faceBoxes.get(panel.id.split("-panel-")[0]) ?? panel.faceBox, styledImage: styled.images.get(panel.id) || styled.images.get(panel.id.split("-panel-")[0]) || panel.image || panel.styledImage, styledImageKey: undefined, redrawStatus: undefined, redrawError: undefined, redrawStyle: undefined, redrawRecipeVersion: undefined }))
        if (styled.failedIds.length) toast.warning(`${styled.failedIds.length} 格保留原帧，其余画面已明确应用新风格`)
      }
      setRetryInk(false); setPanels(nextPanels); setProgress(96); setProgressLabel('正在保存新风格图片与原有分镜文字')
      if (!activeJob.current) {
        const localResult = { title, hint, centralIdea, storyBeats, duration, creationMode: draftMode, redrawRecipeVersion: draftMode === 'redraw' ? REDRAW_RECIPE_VERSION : undefined, style: draftStyle, aiStyle: draftAiStyle, panels: nextPanels }
        void import('@/lib/draft-store').then(({ saveLocalDraft }) => saveLocalDraft(`local:${fileName || title}:${duration}`, localResult))
        setProgress(100); setStep(3); setSaveStatus('新风格已在本机生效；云端未确认保存，请导出留存')
        toast.success('新风格已在本机生效，文案和动态设置已保留')
        return
      }
      const saved = await persistComicResult(activeJob.current, { title, hint, centralIdea, storyBeats, duration, creationMode: draftMode, redrawRecipeVersion: draftMode === 'redraw' ? REDRAW_RECIPE_VERSION : undefined, style: draftStyle, aiStyle: draftAiStyle, panels: nextPanels })
      setPanels(saved.panels)
      await finalizeJob(activeJob.current, saved.result, '新风格已处理')
      setProgress(100); setStep(3); toast.success('新风格已重新处理，文案和动态设置已保留')
    } catch (e) {
      commitStyleChoice(previous.creationMode,previous.style,previous.aiStyle)
      setError(e instanceof Error ? e.message : '画风处理失败'); setStep(3)
    } finally { setBusy(false) }
  }

  const retryFailedRedraws = async () => {
    if (!failedRedrawCount || busy || creationMode !== 'redraw') return
    if (!activeJob.current) { setError('本机恢复稿需要恢复云端任务后才能重试 AI 分镜'); return }
    setLocalOnly(false);setBusy(true); setError(''); setStep(1); setProgress(86); processingStarted.current = Date.now()
    traceClientEvent('手动重试未成功分镜', { failedCount: failedRedrawCount, requestedStyle: aiStyle, recipeVersion: REDRAW_RECIPE_VERSION })
    try {
      const retried = await redrawPanels(panels, aiStyle)
      const remaining = retried.filter(panel => panel.redrawStatus === 'degraded').length
      const saved = await persistComicResult(activeJob.current, { title, hint, centralIdea, storyBeats, duration, creationMode, redrawRecipeVersion: creationMode === 'redraw' ? REDRAW_RECIPE_VERSION : undefined, style, aiStyle, panels: retried })
      setPanels(saved.panels)
      await finalizeJob(activeJob.current, saved.result, remaining ? `仍有 ${remaining} 格待重试` : '全部漫画分镜已完成')
      setStep(3); setProgress(100)
      if (remaining) setError(`仍有 ${remaining} 格未成功。${retried.find(p=>p.redrawStatus==='degraded')?.redrawError || '可稍后重试'}`)
      else toast.success('未成功分镜已补齐，其他成功格没有重复生成')
    } catch (error) {
      setError(error instanceof Error ? error.message : '分镜重试失败'); setStep(3)
    } finally { setBusy(false) }
  }

  const togglePanelMotion = (panelId: string) => {
    setPanels(current => current.map(panel => {
      if (panel.id !== panelId) return panel
      const motionEnabled = !panel.motionEnabled
      return { ...panel, motionEnabled, motionType:'video' as const }
    }))
  }
  const togglePanelSfx = (panelId: string) => {
    const target = panels.find(panel => panel.id === panelId)
    if (!target) return
    if (!target.sfx) {
      const suggestion = recommendedSfx(target)
      setPanels(current => current.map(panel => panel.id === panelId ? { ...panel, sfx: suggestion, sfxDisabled: false } : panel))
      if (!suggestion) setOverlayEditor({ panelId, kind: 'sfx' })
      return
    }
    setPanels(current => current.map(panel => panel.id === panelId ? { ...panel, sfxDisabled: !panel.sfxDisabled } : panel))
  }
  const openOverlayEditor = (panelId: string, kind: 'caption' | 'dialogue' | 'sfx') => {
    const index = panels.findIndex(panel => panel.id === panelId)
    if (index >= 0) setSelected(index)
    setOverlayEditor({ panelId, kind }); setPanelOpen(false)
  }
  const updateOverlayText = (value: string) => {
    if (!overlayEditor) return
    const { panelId, kind } = overlayEditor
    setPanels(current => current.map(panel => panel.id === panelId ? editLine(panel,kind,value) : panel))
  }
  const applyMotionRecommendations = () => {
    setPanels(current => current.map((panel, index) => {
      const motion = recommendMotion(panel, index)
      return { ...panel, motionEnabled: !!panel.motionSrc && (motion.enabled || index===0), motionType:'video', motionEffect: motion.effect, motionReason: motion.reason }
    }))
    toast.success('已按每格动作、环境与情绪重新应用动态推荐')
  }
  const updatePanel = (key: 'caption' | 'dialogue' | 'sfx' | 'ambience', value: string) => setPanels(current => current.map((panel, index) => index === selected ? editLine(panel,key,value) : panel))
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
  const reframe=(index:number)=>{
    if(!lastFile.current){reattach.current?.click();return}
    setSelected(index); setPanelOpen(false); setFraming(true)
  }
  const applyFrame=(patch:Partial<ComicPanel>)=>{
    styledFrameCache.current.clear()
    patchSelected({...patch,scene:'',action:'',expression:'',composition:'',evidence:'',beatSummary:'',narrativePurpose:'',
      motionEnabled:selectedPanel.motionEnabled??true, motionSrc:mediaObjectUrl.current})
    setFraming(false)
    setLiveShare(false);setShareUrl('')
    toast.success(creationMode==='redraw'?'本格已改用本机 AI 日漫人物，未扣积分。原台词保留。':'已更新本格，原台词保留。请核对画面和台词是否对应。')
  }
  const selectPanel = (index: number) => {
    setSelected(index); setPanelOpen(true); setDetailsOpen(false); setStyleOpen(false)
    requestAnimationFrame(() => document.querySelector(`[data-panel-id="${panels[index].id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }
  const doExport = async () => {
    setExporting(true); traceClientEvent('开始逐格导出长图', { panelCount: panels.length })
    try {
      const { exportComic, exportComicVolumes } = await import('@/lib/export')
      const pages = pageCount(panels)
      const useVolumes = panels.length > 30 || (/iPhone|iPad|iPod/.test(navigator.userAgent) && pages > 5)
      const exported = useVolumes ? await exportComicVolumes(title, panels, currentStyleId,shareUrl||undefined) : await exportComic(title, panels, true, currentStyleId,shareUrl||undefined)
      traceClientEvent('长图导出完成', { width: exported.width, height: exported.height, panelCount: exported.panelCount, volumes: exported.volumes })
      toast.success(`${exported.volumes > 1 ? `已按页导出 ${exported.volumes} 卷` : '漫画 JPG 已导出'}；${exported.recoveredCount ? `${exported.recoveredCount} 格已恢复原片画面` : '全部画面读取完成'}`)
    } catch (e) {
      traceClientEvent('长图导出失败', { message: e instanceof Error ? e.message : '导出失败' }, 'error')
      toast.error(e instanceof Error ? e.message : '导出失败')
    } finally { setExporting(false) }
  }
  const openReader = async () => {
    if (!panels.length) return
    traceClientEvent('进入阅读页，保存转后台', { panelCount: panels.length })
    setPanelOpen(false); setStep(3)
    if (!activeJob.current) { setSaveStatus('本机漫画 · 点「保存作品」可同步到个人作品库'); return }
    setSaving(true); setError(''); setSaveStatus('正在核对需要上传的漫画图片')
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
    if (!requireLogin()) return false
    setSaving(true); setError('')
    try {
      if (!activeJob.current){
        const created=await apiFetch('/api/jobs',{method:'POST',headers:jobHeaders,body:JSON.stringify({title,payload:{fileName,fileSignature:lastSignature.current,creationMode,style,aiStyle}})})
        activeJob.current=created.id
      }
      const saved = await persistComicResult(activeJob.current,{title,hint,centralIdea,storyBeats,duration,creationMode,style,aiStyle,panels})
      await finalizeJob(activeJob.current,saved.result)
      setPanels(saved.panels)
      setSaveStatus('作品已保存到「我的作品」')
      return true
    } catch(e){const message=e instanceof Error?e.message:'保存失败';setError(message);toast.error(message);return false}
    finally{setSaving(false)}
  }
  const reset = () => {
    setStep(0);setPending(undefined);setSubtitles(undefined);setAiStory(false);setHint('');setResumeNeeded(false);setPanels([]);setFileName('');setDuration(0);setProgress(0);setError('');setAnalysisModel('');setCost(null);setShareUrl('');setOverlayEditor(null);setWalletOpen(false);setSavedCheckpoints({});activeJob.current='';localStorage.removeItem('shengman_active_job');lastFile.current=null;styledFrameCache.current.clear()
    if(mediaObjectUrl.current)URL.revokeObjectURL(mediaObjectUrl.current)
    mediaObjectUrl.current=''
  }
  const share=async()=>{
    setSharing(true)
    try {
      if (!await save()) return
      const live = liveShare && lastFile.current ? await import('@/lib/live').then(m=>m.liveSequences(lastFile.current!,panels)) : []
      const data=await apiFetch('/api/jobs/share',{method:'POST',headers:jobHeaders,body:JSON.stringify({jobId:activeJob.current,live})})
      setShareUrl(location.origin+data.path)
      toast.success('网页已生成，导出 JPG 可扫码回到这篇漫画')
    } catch (e) {toast.error(e instanceof Error?e.message:'分享失败')} finally{setSharing(false)}
  }
  const paid = creationMode==='redraw'||aiStory
  const blocked = creationMode==='redraw' ? !capabilities.redraw : aiStory && !capabilities.ai
  if (step === 1 && busy) return <ProcessingGate accountLabel={accountName || (authLoading ? '核对账号中' : authUnavailable ? '账号暂未连接' : '游客')} localOnly={localOnly} skipVoice={skipVoice} fileName={fileName} progress={progress} label={progressLabel} redraw={creationMode === 'redraw'} startedAt={processingStarted.current} checkpoints={savedCheckpoints} panels={panels} onBackground={() => setStep(0)} />

  return <div className="mini-shell">
    <header className="sm-top"><div>
      <button className="sm-logo" onClick={()=>toStudio()}><Brand/></button>
      <nav>
        <button className="active" onClick={()=>toStudio()}>创作台</button>
        <button disabled={busy} onClick={openJobs}><Clapperboard size={17}/>我的作品</button>
        <button disabled={busy} onClick={()=>account('wallet')}><Crown size={18}/>会员中心</button>
      </nav>
      <button className="sm-help" onClick={()=>setHelp(true)}><CircleHelp size={18}/>使用帮助</button>
      {isAuthenticated && <button className="sm-balance" disabled={busy} onClick={()=>account('wallet')}><Coins size={17}/>{wallet.toLocaleString()}</button>}
      <button className="sm-account" disabled={busy || authLoading} onClick={()=>account('profile')}><UserRound size={17}/><span>{accountLabel}</span></button>
    </div></header>
    {busy && step === 0 && <button className="background-task-strip" onClick={() => setStep(1)}><LoaderCircle className="spin" size={17} /><span><b>{progressLabel}</b><small>可退出等待 · 完成后从作品查看 · 点击查看进度</small></span><strong>{Math.round(progress)}%</strong></button>}

    <main className={step===0 ? 'sm-studio' : 'step-page '+(step===2?'step-page--canvas':'')}>
      {step===0 && <>
        {panels.length>0 && !busy && !resumeNeeded && <div className="sm-notice"><button onClick={readAgain}>继续阅读《{title}》 →</button></div>}
        <Studio cloudInk={capabilities.ink} ready={capabilities.redraw} busy={busy||demoLoading||saving||authLoading} mode={creationMode} style={style} aiStyle={aiStyle} onStyle={commitStyleChoice} onUpload={()=>fileRef.current?.click()} onDrop={onUpload} onDemo={loadDemo} />
        {resumeNeeded && <section className="resume-card" aria-label="继续上次的故事"><span>{hasServerCheckpoint ? '故事接力 · 服务器进度已保存' : '故事接力 · 尚未取得阶段保存记录'}</span><h2>继续上次的故事</h2><div className="resume-file"><Save size={18} /><div><b>{fileName || '已保存的创作任务'}</b><small>{progressLabel || '已恢复最近保存阶段'} · {Math.round(progress)}%</small></div><strong>{hasServerCheckpoint ? '已保存' : '待核对'}</strong></div><p>{savedCheckpoints.understandingCompleteAt ? '故事理解与分镜已保存，可跳过重复理解。' : hasServerCheckpoint ? '已完成的阶段有服务器记录，不会从头重复已保存工作。' : '服务器已找到任务，但尚无可确认的阶段保存记录。'}原视频和音轨没有上传，需要你在本机重新选择同一文件。</p><button className="primary-action" onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={17} />上传上次视频并继续</button></section>}
        {error && <div className="upload-error" role="alert"><p className="inline-error">{error}</p>{lastFile.current && <button className="secondary-action" onClick={() => lastFile.current && setPending(lastFile.current)} disabled={busy}><RefreshCw size={16} /> 从最近阶段重试</button>}{resumeNeeded && <button className="secondary-action" onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={16} /> 选择同一视频继续</button>}</div>}
        {resumeNeeded && <button className="secondary-action" onClick={reset}>新建故事</button>}
        <footer className="sm-end"><span>生漫 · 把生活画成漫画</span><button onClick={()=>setThemeOpen(true)}>切换主题</button><button onClick={()=>setHelp(true)}>使用帮助与隐私</button></footer>
      </>}
      {step>0 && <div className="sm-back"><button onClick={()=>step===2?setStep(3):toStudio()}><ArrowLeft size={18}/>{step===2?'返回阅读':'返回创作台'}</button>
      {!lastFile.current && <button onClick={()=>reattach.current?.click()}>关联原视频，恢复 Live</button>}</div>}
      {step === 2 && <section className="storyboard-page canvas-workspace">
        <header className="canvas-heading"><div><span>FINAL COMIC · LIVE EDIT</span><h1>{title}</h1><p>{pageCount(panels)} 页 · {panels.length} 格 · {movie?'16∶9 宽银幕，点字幕编辑台词':'点画面编辑台词，点「选帧」重选截图'}</p></div><button onClick={() => { setDetailsOpen(true); setPanelOpen(false); setStyleOpen(false) }}><Settings2 size={17} />故事</button></header>
        <div className="canvas-tools"><button onClick={openStyle}><Brush size={16} /><span>换漫画画风</span><small>保留分镜文字</small></button><button onClick={applyMotionRecommendations}><Sparkles size={16} /><span>动态推荐</span><small>逐格重算</small></button>{failedRedrawCount > 0 && <button className="retry-redraw-action" onClick={() => void retryFailedRedraws()} disabled={busy}><RefreshCw size={16} /><span>重试未成功分镜</span><small>{failedRedrawCount} 格 · 成功格不重做</small></button>}</div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <ComicStrip title={title} panels={panels} styleId={currentStyleId} editable selectedId={selectedPanel?.id} onSelect={selectPanel} onReframe={reframe} onMoveOverlay={moveOverlay} onEditOverlay={openOverlayEditor} onToggleMotion={togglePanelMotion} onToggleSfx={togglePanelSfx} />
        <div className="step-actions canvas-actions"><button className="secondary-action" onClick={toStudio} disabled={busy}>重选视频</button><button className="primary-action" onClick={openReader} disabled={busy || !panels.length}>完成，阅读长漫 <ArrowRight size={18} /></button></div>
      </section>}

      {step === 3 && <section className="reading-page">
        <div className="reading-heading"><p><Play size={14} /> {pageCount(panels)} 页 · {panels.length} 格</p><small>{panels.some(p=>p.captionSource==='创作配文'||p.dialogueSource==='创作配文')?'创作配文 · 台词为拟写，可在编辑中修改': audioAnalysis.source==='asr'?'本机转写 · 请校对原句和气泡': '点画格回放 Live · 编辑可重选画面'}</small></div>
        <ComicStrip title={title} panels={panels} styleId={currentStyleId} readOnly/>
        {locallyEdited>0 && <p className="render-note">重新选帧的 {locallyEdited} 格已改用本机 AI 日漫人物，未发起付费重绘。</p>}
        <StoryEvidence panels={panels} audio={audioAnalysis}/>
        {saveStatus && <p className="render-note" role="status">{saveStatus}</p>}{error && <p className="inline-error" role="alert">{error}</p>}
        <details className="reading-meta"><summary>作品与处理说明</summary><p>{creationMode === 'redraw' ? failedRedrawCount > 0 ? `有 ${failedRedrawCount} 格尚未完成 AI 重绘，仅这些格子保留原片；重试时成功格不会重做。` : '云端画格按原片构图重绘。重新选帧的画格使用本机画风。' : movie ? '电影胶片 · 本机调色，16∶9 宽银幕和底部字幕。' : isAnimeStyle(style) ? 'AI 日漫 · 根据画面绘制线稿，识别到清晰人脸时再按表情绘制五官。' : '画面经本地墨线、彩墨与网点处理。'} 对白、旁白和拟声词均为独立可编辑叙事层。</p></details>
        <div className="reading-actions">
          <button className="primary-action" disabled={saving} onClick={()=>{if (requireLogin()) setPublishOpen(true)}}><Share2 size={17}/>分享网页</button>
          <button disabled={saving} onClick={()=>{setShareUrl('');setStep(2)}}><PenLine size={17}/>编辑漫画</button>
          <button onClick={doExport} disabled={exporting}>{exporting ? <LoaderCircle className="spin" size={18} /> : <ArrowDownToLine size={18} />} 导出 JPG</button><button onClick={async()=>{if(await save())toast.success("已保存到我的作品")}} disabled={saving}><Save size={18} /> 保存作品</button><button onClick={openStyle} disabled={busy}><Brush size={18} /> 换风格</button>{failedRedrawCount > 0 && <button onClick={() => void retryFailedRedraws()} disabled={busy} aria-label={`重试未完成部分（${failedRedrawCount} 格）`}><RefreshCw size={18} /> 重试 {failedRedrawCount} 格</button>}<button disabled={saving} onClick={reset}><RefreshCw size={18} /> 新故事</button></div>
      </section>}
    </main>

    {overlayEditor && overlayEditPanel && <div className="overlay-editor-scrim" onClick={() => setOverlayEditor(null)}><section className="overlay-inline-editor" role="dialog" aria-modal="true" aria-label={`修改${overlayEditLabel}`} onClick={event => event.stopPropagation()}><header><b>修改{overlayEditLabel}</b><button onClick={() => setOverlayEditor(null)} aria-label="关闭文字编辑"><X size={18} /></button></header><label htmlFor="overlay-inline-input">{overlayEditLabel}<small>{movie?'字幕固定在黑边内':'只改这一处，可在漫画上拖动'}</small></label><input id="overlay-inline-input" autoFocus value={overlayEditText} maxLength={overlayEditor.kind === 'caption' ? 28 : overlayEditor.kind === 'dialogue' ? 48 : 8} onChange={event => updateOverlayText(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setOverlayEditor(null) }} /><div><button className="text-delete" onClick={() => updateOverlayText('')}><Trash2 size={14} />清空</button><button className="primary-action" onClick={() => setOverlayEditor(null)}>完成</button></div></section></div>}

    {step===2 && framing && selectedPanel && lastFile.current && <Suspense fallback={<div className="sm-shade">正在打开取景器…</div>}>
      <FrameStudio key={selectedPanel.id} file={lastFile.current} panel={selectedPanel} index={selected} styleId={creationMode==='redraw'?'manga':style} onApply={applyFrame} onClose={()=>setFraming(false)}/>
    </Suspense>}
    {step === 2 && panelOpen && selectedPanel && <div className="editor-scrim" onClick={event => event.target === event.currentTarget && setPanelOpen(false)}><section className="panel-editor" role="dialog" aria-modal="true" aria-label={`编辑第 ${selected + 1} 格`}><header><div><span>PANEL {String(selected + 1).padStart(2, '0')}</span><h2>这一格，怎么讲？</h2></div><button onClick={() => setPanelOpen(false)} aria-label="完成本格编辑"><X size={20} /></button></header><button className="frame-launch" onClick={()=>reframe(selected)}>
        <img src={selectedPanel.styledImage||selectedPanel.image} alt=""/><span><b>{lastFile.current?'重选画面与裁剪':'关联原视频后选帧'}</b><small>{selectedPanel.time.toFixed(2)} 秒 · 拖动时间轴，放大或调亮</small></span><Clapperboard size={18}/>
      </button><div className="panel-editor-grid"><div className="shot-editor"><div className="editable-text-field"><label htmlFor="panel-caption">旁白</label>{selectedPanel.caption && <button type="button" className="text-delete" aria-label="删除旁白" onClick={() => updatePanel('caption', '')}><Trash2 size={14} />删除</button>}<textarea id="panel-caption" aria-label="旁白" value={selectedPanel.caption} maxLength={28} onChange={e => updatePanel('caption', e.target.value)} placeholder="没有介绍就留空，让画面自己说话" /></div><div className="editable-text-field"><label htmlFor="panel-dialogue">人物对白</label>{selectedPanel.dialogue && <button type="button" className="text-delete" aria-label="删除对白" onClick={() => updatePanel('dialogue','')}><Trash2 size={14} />删除</button>}<textarea id="panel-dialogue" aria-label="对白" value={selectedPanel.dialogue} maxLength={48} onChange={e => updatePanel('dialogue', e.target.value)} placeholder={movie?"输入电影字幕":"输入台词，气泡会自动排版"} /></div><label className="dialogue-tail-control">说话人<input type="text" aria-label="说话人" maxLength={12} value={selectedPanel.speaker || ''} placeholder="可选" onChange={e=>patchSelected({speaker:e.target.value})}/></label>{!movie && <label className="dialogue-tail-control">气泡指向<select aria-label="气泡指向" value={selectedPanel.dialogueTail || 'auto'} onChange={e => patchSelected({ dialogueTail: e.target.value as ComicPanel['dialogueTail'] })}><option value="auto">自动指向主体</option><option value="left">← 指向左侧人物</option><option value="right">→ 指向右侧人物</option><option value="top">↑ 指向上方人物</option><option value="bottom">↓ 指向下方人物</option></select></label>}<div className="sound-fields"><label>环境声<input aria-label="背景拟声词" value={selectedPanel.ambience} maxLength={6} placeholder="沙沙、滴答" onChange={e => updatePanel('ambience', e.target.value)} /></label><label>大字拟声词<div className="sfx-input"><Volume2 size={18} /><input aria-label="拟声词" value={selectedPanel.sfx} maxLength={8} onChange={e => updatePanel('sfx', e.target.value)} /></div></label></div>
        <div className="sfx-palette" aria-label="常用拟声词">{['咔嚓','哗啦','叮！','砰！','扑通','唰——','沙沙','喵～'].map(word=>
          <button key={word} aria-pressed={selectedPanel.sfx===word&&!selectedPanel.sfxDisabled} onClick={()=>updatePanel('sfx',word)}>{word}</button>)}
          <button onClick={()=>updatePanel('sfx','')}>清除</button></div></div><div className="panel-local-controls">{movie?<p>电影模式固定 16∶9，点击下方字幕可编辑。</p>:<><label>本地重新排布<select aria-label="漫画构图" value={selectedPanel.layout || 'full'} onChange={e => changeLayout(e.target.value as 'full' | 'half' | 'breakout')}><option value="full">通栏场景</option><option value="half">半栏细节（自动成对）</option><option value="breakout">跨页人物／关键动作</option></select></label><p>构图只在本机计算，不调用 AI。拖动长漫中的文字可避让主体；<button onClick={() => patchSelected({ overlayPositions: undefined })}>恢复自动避让</button></p></>}<div className="motion-editor"><label><input type="checkbox" disabled={!selectedPanel.motionSrc} checked={!!selectedPanel.motionSrc && !!selectedPanel.motionEnabled} onChange={()=>togglePanelMotion(selectedPanel.id)}/> Live 原片回放</label><p>{selectedPanel.motionSrc?'本机预览使用原视频，发布时可选静音帧。':'请先关联原视频。'}</p></div></div></div><button className="primary-action panel-done" onClick={() => setPanelOpen(false)}>完成本格，继续看长漫 <Check size={17} /></button></section></div>}

    {step === 2 && detailsOpen && <div className="editor-scrim" onClick={event => event.target === event.currentTarget && setDetailsOpen(false)}><section className="panel-editor compact-sheet" role="dialog" aria-modal="true" aria-label="故事信息"><header><div><span>STORY NOTES</span><h2>标题与理解依据</h2></div><button onClick={() => setDetailsOpen(false)} aria-label="关闭故事信息"><X size={20} /></button></header><div className="script-summary"><label htmlFor="manga-title">漫画标题</label><input id="manga-title" value={title} maxLength={24} onChange={e => setTitle(e.target.value)} onBlur={()=>{if(!title.trim())setTitle('我的漫画')}} />{centralIdea && <div className="central-idea"><span>全片主干</span><p>{centralIdea}</p>{storyBeats.length > 0 && <ol>{storyBeats.map(beat => <li key={beat.id}><b>{beat.narrativePurpose}</b>{beat.summary}</li>)}</ol>}</div>}<label htmlFor="manga-hint">故事梗概</label><textarea id="manga-hint" value={hint} maxLength={500} onChange={e => setHint(e.target.value)} /><p className="dialogue-source">{fileName} · {duration.toFixed(1)} 秒 · 本段最多 {pageBudget(duration)} 页。{analysisModel ? `${analysisModel} 已联合理解画面与语言。` : ''}<br />解说用于叙事，人物直接说话才进入对白气泡。</p>{audioAnalysis.transcript && <details className="transcript-review"><summary>核对本机语音转写（{audioAnalysis.transcript.length} 字）</summary><p>{audioAnalysis.transcript}</p></details>}</div>{cost && <div className="usage-receipt"><div><span>本次画面理解</span><b>{cost.credits} 积分 <small>约 ¥{cost.rmb.toFixed(4)}</small></b></div><dl><div><dt>输入 Token</dt><dd>{cost.inputTokens.toLocaleString()}</dd></div><div><dt>输出 Token</dt><dd>{cost.outputTokens.toLocaleString()}</dd></div></dl><p>K3.1 Pro 标准版估算：输入 ¥13 / MTok，输出 ¥68 / MTok。仅计入本次理解，重绘按格单独计量。</p></div>}</section></div>}

    {themeOpen && <PersonalSkin close={()=>setThemeOpen(false)}/>}

    {styleOpen && <div className="editor-scrim style-scrim" onClick={event => event.target === event.currentTarget && setStyleOpen(false)}>
      <section className="panel-editor style-sheet" role="dialog" aria-modal="true" aria-label="选择画面处理方式与风格">
        <header><div><span>RENDERING · STYLE</span><h2>先选处理方式，再选风格</h2></div><button onClick={() => setStyleOpen(false)} aria-label="关闭画风选择"><X size={20} /></button></header>
        <div className="setting-section">
          <div className="style-mode-cards" role="tablist" aria-label="画面处理大类">
            <button role="tab" aria-selected={draftMode==='faithful' && !draftFilm} className={draftMode==='faithful' && !draftFilm?'selected':''} onClick={()=>{ setDraftMode('faithful'); if (!draftAnime) setDraftStyle('manga') }}><Brush size={21}/><span><b>AI 日漫</b><small>免费 · 线稿与人物绘制</small></span></button>
            <button role="tab" aria-selected={draftFilm} className={draftFilm?'selected':''} onClick={()=>{setDraftMode('faithful'); if(!draftFilm)setDraftStyle(FILM_STYLES[0].id)}}><Clapperboard size={21}/><span><b>电影胶片</b><small>免费 · 宽银幕与字幕</small></span></button>
            {capabilities.redraw && <button role="tab" aria-selected={draftMode==='redraw'} className={draftMode==='redraw'?'selected':''} onClick={()=>setDraftMode('redraw')}><Sparkles size={21}/><span><b>AI 整格重绘</b><small>每格 {rate} 积分</small></span></button>}
          </div>
          {draftAnime && inkSettings}
          <div className={`style-all-groups style-all-groups--${draftMode}`} aria-label="风格横向预览">
            <section><h3>{draftFilm?'电影胶片':draftMode==='faithful'?'AI 日漫':'AI 整格重绘'}<span>{styles.length} 种</span></h3>
              <div className="style-modal-rail" ref={styleModalRailRef}>{styles.map(item => {
                const selected = draftMode === 'faithful' ? draftStyle === item.id : draftAiStyle === item.id
                return <button key={item.id} className={selected?'selected':''} aria-pressed={selected} data-preview-label={draftMode==='faithful'?'实际效果':'风格示意'} onClick={()=>{if(item.creationMode==='faithful')setDraftStyle(item.id);else setDraftAiStyle(item.id)}}>
                  <img src={styleShowcaseImage(item)} alt={item.name+'预览'} draggable={false}/>
                  <span><b>{item.name}</b><small>{item.subtitle}</small><em>{selected ? <><Check size={14}/>当前已选</> : '点按选定'}</em></span>
                </button>
              })}</div>
              <p className="style-modal-hint"><MoveHorizontal size={15}/>{draftMode==='faithful'?'左右滑动下图，对比原帧和处理效果':'应用后将按格计费'}</p>
              {draftSample?.creationMode==='faithful' && <div className="sm-preview sm-editor-preview"><Compare key={draftSample.id} item={draftSample}/></div>}
            </section>
          </div>
        </div>
        {styleConfirmation.reason && <p className="style-confirm-reason" role="status">{styleConfirmation.reason}</p>}
        <button className="primary-action style-confirm" onClick={() => { if (step === 0) { commitStyleChoice(draftMode, draftStyle, draftAiStyle); setStyleOpen(false); toast.success('画风已选定，首页只会在当前大类内滑动') } else { void reprocessStyle() } }} disabled={styleConfirmation.disabled || (draftMode==='redraw' && (!capabilities.redraw || !isAuthenticated))} title={styleConfirmation.reason}>{styleDirty && (step === 2 || step === 3) && !busy && <RefreshCw size={17} />}{draftFilm && !styleConfirmation.disabled?"应用电影胶片":styleConfirmation.label}</button>
      </section>
    </div>}

    {walletOpen && isAuthenticated && <MemberCenter initialTab={memberTab} onClose={()=>setWalletOpen(false)} onBalance={setWallet} onRate={setRate}/>}
    <input ref={reattach} hidden type="file" aria-label="关联原视频" accept="video/*" onChange={e=>{attachOriginal(e.target.files?.[0]);e.target.value=''}}/>
    {pending && <div className="sm-shade"><section className="sm-dialog" role="dialog" aria-label="生成设置">
      <button className="sm-close" aria-label="关闭" onClick={()=>setPending(undefined)}><X/></button>
      <h2>生成设置</h2><p>{pending.name} · {(pending.size/1048576).toFixed(1)} MB</p>
      <label>画面风格<StyleSelect ready={capabilities.redraw} mode={creationMode} style={style} aiStyle={aiStyle} change={commitStyleChoice}/></label>
      {creationMode==='faithful' && isAnimeStyle(style) && inkSettings}
      {movie && <p>16∶9 电影画幅，上下保留黑边，旁白和对白显示在下方。本机调色，无需下载线稿模型。</p>}
      {creationMode==='faithful' && capabilities.ai && <label><input type="checkbox" checked={aiStory} onChange={e=>setAiStory(e.target.checked)}/> 用 AI 理解故事并编排分镜（按量计费）</label>}
      {paid && <label>剧情提示<input maxLength={500} value={hint} type="text" onChange={e=>setHint(e.target.value)} placeholder="可选，帮助确认人物关系和场景"/></label>}
      {creationMode==='faithful' && !aiStory && <>
        {!subtitles && <label>无原句时<select aria-label="无原句时" value={voiceMode} onChange={e=>setVoiceMode(e.target.value as typeof voiceMode)}>
          <option value="story">创作旁白和对白</option><option value="caption">只配旁白</option><option value="source">留白，自己写</option>
        </select></label>}
        <label><input type="checkbox" checked={soundWords} onChange={e=>setSoundWords(e.target.checked)}/>按画面节奏添加拟声词</label>
      </>}
      {!subtitles && capabilities.asr && <label>视频语音<select value={speech?speechLanguage:'off'} onChange={e=>{const val=e.target.value;setSpeech(val!=='off');if(val==='zh'||val==='en')setSpeechLanguage(val)}}><option value="zh">普通话 · 本机识别</option>{!capabilities.zhLocal && <option value="en">英语 · 本机识别</option>}<option value="off">跳过语音识别</option></select></label>}
      {subtitles ? <button className="sm-link" onClick={()=>setSubtitles(undefined)}>已导入 {subtitles.segments.length} 条字幕 · 移除</button> :
      <label className="sm-file">导入字幕（可选）<input type="file" accept=".srt,.vtt" onChange={e=>{importText(e.target.files?.[0]);e.target.value=''}}/></label>}
      <p>{subtitles ? '将按时间匹配字幕。可用「小雨：你来啦」标记对白，「旁白：」标记解说。' : capabilities.asr ? capabilities.zhLocal?'普通话在浏览器识别，首次约下载 60 MB。也可导入 SRT / VTT，标注「人名：对白」。':'支持 UTF-8 的 SRT / VTT。首次使用语音识别需下载模型。' : '本站暂未启用语音识别。可导入 UTF-8 的 SRT / VTT 字幕，或生成后手动添加对白。'}</p>
      {blocked ? <div className="sm-notice">云端重绘暂不可用，请重新选择画风。<button onClick={()=>{commitStyleChoice('faithful','manga',aiStyle);setAiStory(false)}}>改用免费 AI 日漫人物</button></div> :
        <div className="sm-notice">{paid ? '故事理解预冻结 100 积分，按实际 Token 结算。'+(creationMode==='redraw'?'重绘每成功一格另收 '+rate+' 积分。':'')+'当前余额 '+wallet+'。' : '免费生成 · 不扣积分'}</div>}
      <p>{isAuthenticated?'保存分镜原图、漫画图与文字到个人作品。':authLoading?'正在核对账号。':authUnavailable?'账号服务暂时无法连接，免费作品先保存在本机。':'游客作品仅保存在本机。'}{paid?'候选帧和转写文字会发送至模型。':''}原视频和音轨不上传。</p>
      {paid&&!blocked&&!isAuthenticated ? <button className="sun-btn" disabled={authLoading} onClick={requireLogin}>{authLoading?'核对账号中':authUnavailable?'重试连接账号':'登录后继续'}</button> :
      <button className="sun-btn" disabled={busy||blocked||authLoading} onClick={()=>{
        if (paid && wallet<100){toast.error('积分不足，请改为免费本地漫画');return}
        setPending(undefined);processVideo(pending)
      }}><Sparkles size={18}/>{paid?'确认计费并生成':movie?'免费生成电影条漫':'免费生成漫画'}</button>}
    </section></div>}
    {publishOpen && <div className="sm-shade"><section className="sm-dialog" role="dialog" aria-label="分享作品">
      <button className="sm-close" aria-label="关闭" disabled={sharing} onClick={()=>setPublishOpen(false)}><X/></button>
      <h2>分享作品</h2>
      {capabilities.privatePreview && <div className="sm-notice">私人体验站 · 分享链接、HTML 和二维码仅供有权访问本站的人测试。</div>}
      {shareUrl ? <>
        <p>打开网页就能阅读、点赞和注册创作。可在「我的作品」中撤销分享。</p>
        <input type="text" readOnly value={shareUrl} aria-label="分享链接" onFocus={e=>e.target.select()}/>
        <a href={shareUrl} target="_blank" rel="noreferrer" className="sm-link">预览分享页 ↗</a>
        <button className="sun-btn" onClick={async()=>{try{await navigator.clipboard.writeText(shareUrl);toast.success('链接已复制')}catch{toast.info('请长按链接复制')}}}>复制链接</button>
        <button className="sm-link" onClick={()=>downloadShare(shareUrl,location.origin,panels,title,currentStyleId)}>下载 HTML 阅读页</button>
        <p>HTML 文件需联网加载图片，包含漫画文字。撤销分享不影响已下载的文字。</p>
        <button className="sm-link" onClick={doExport} disabled={exporting}>下载含作品二维码的 JPG</button>
        <button className="sm-link" onClick={()=>setShareUrl('')}>创建另一条分享链接</button>
      </> : <>
        <p>可访问本站的人拿到链接后就能阅读《{title}》，请确认你拥有画面与文字的分享权限。撤销后无法收回已下载的副本。</p>
        {liveCount ? <label><input type="checkbox" checked={liveShare} onChange={e=>setLiveShare(e.target.checked)}/> 公开 Live 原片画面（前 {Math.min(liveCount,4)} 个动态格，各约 1.5 秒静音帧）</label> : <p>当前分享静态漫画。关联原片、开启动态格后可选 Live。</p>}
        <button className="sun-btn" onClick={share} disabled={sharing}>{sharing?'正在制作分享页…':'保存并生成分享链接'}</button>
      </>}
    </section></div>}
    {help && <div className="sm-shade" onClick={()=>setHelp(false)}><section className="sm-dialog" role="dialog" aria-label="使用帮助" onClick={e=>e.stopPropagation()}>
      <button className="sm-close" aria-label="关闭" onClick={()=>setHelp(false)}><X/></button><h2>三步画出你的故事</h2>
      <h3>01 选一段视频</h3><p>上传 3 分钟内的短视频，推荐 H.264 MP4，可附带 SRT / VTT 字幕。{capabilities.asr ? '首次使用语音识别需下载模型，支持手动跳过。' : '本站暂未启用语音识别，可在生成后补充对白。'}</p>
      <h3>02 挑画风，改对白</h3><p>AI 日漫和电影胶片均可免费生成。线稿可选本机计算或本站云端计算。另行接入的故事理解按用量计费，整格重绘按成功格计费。阅读页点「编辑漫画」，选画面可增删对白、调整气泡和开启 Live。</p>
      <h3>03 把漫画发给朋友</h3><p>导出 JPG 或登录后生成网页链接。{capabilities.privatePreview?'体验站的二维码只对有权限的人有效。':'先分享再导出，二维码可直接打开你的漫画。'}撤销链接请前往「我的作品」。</p>
      <h3>素材隐私</h3><p>请使用获得授权的素材。浏览器保留创作草稿。登录后分镜图片、文案会保存在账号中，本机 AI 不上传人脸关键点。选择云端线稿时，本站会接收缩小的分镜图片。付费理解和重绘另需处理候选画面、角色参考和转写文字。原片与音轨留在本机，Live 帧仅在确认分享后公开。</p>
    </section></div>}
    {loginOpen && <div className="sm-shade auth-shade" role="dialog" aria-label="登录注册"><Login onDone={()=>setLoginOpen(false)}/></div>}
    {jobsOpen && <div className="jobs-drawer" role="dialog" aria-modal="true" aria-label="我的作品" onClick={e => e.target === e.currentTarget && setJobsOpen(false)}><section className="jobs-panel"><header><div><span>ACCOUNT · PROJECTS</span><h2>{user?.name || '我的账号'}的作品</h2></div><button onClick={() => setJobsOpen(false)} aria-label="关闭">关闭</button></header>{jobs.length ? jobs.map(job => <button className="job-row" key={job.id} onClick={() => resumeJob(job.id)}><span><b>{job.title}</b><small>{job.stage}</small></span><strong>{job.progress}%</strong></button>) : <p>还没有作品。上传视频后，已保存阶段会出现在这里。</p>}<Published/><footer className="account-footer"><span>作品与余额已绑定当前登录账号</span><button onClick={() => { setJobsOpen(false); logout() }}>退出登录</button></footer></section></div>}
    <input ref={fileRef} className="aux-file-input" type="file" aria-label="重新选择视频文件" disabled={busy} accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mov,.m4v" onChange={e => onUpload(e.target.files?.[0])} />
  </div>
}
