import { useSiteSkin, artwork } from '@/hooks/useSiteSkin'
import { Check, CheckCircle2, Cloud, LoaderCircle, LockKeyhole, UserRound, PenTool, Save, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { activeSkills, buildProcessingReport, formatElapsed, savedTime, type JobCheckpoints } from '@/lib/job-progress'

export function ProcessingGate({accountLabel,localOnly,skipVoice,fileName, progress, label, redraw, startedAt, checkpoints, panels, onBackground }: {
  accountLabel: string
  localOnly?:boolean
  skipVoice?:(()=>void)|null
  fileName: string
  progress: number
  label: string
  redraw: boolean
  startedAt: number
  checkpoints: JobCheckpoints
  panels: Array<{ redrawStatus?: string }>
  onBackground?: () => void
}) {
  const { active: siteSkin } = useSiteSkin()
  const [now, setNow] = useState(() => Date.now())
  const [lastUpdateAt, setLastUpdateAt] = useState(() => Date.now())
  const visibleProgress = Math.min(99, Math.max(0, progress))
  const panelTotal = panels.length
  const panelCompleted = panels.filter(panel => panel.redrawStatus === 'complete').length
  const panelProcessing = panels.filter(panel => panel.redrawStatus === 'processing').length
  const panelDegraded = panels.filter(panel => panel.redrawStatus === 'degraded').length

  useEffect(() => {
    const update = () => setNow(Date.now())
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    const updatedAt = Date.now()
    const frame = window.requestAnimationFrame(() => {
      setLastUpdateAt(updatedAt)
      setNow(updatedAt)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [startedAt, progress, label, checkpoints.localVideoCompleteAt, checkpoints.localAudioCompleteAt, checkpoints.understandingCompleteAt, checkpoints.lastPanelSavedAt, checkpoints.lastSavedAt, checkpoints.candidateCount, panelCompleted, panelProcessing, panelDegraded])

  const stages = [
    { name: '关键画面筛选', saved: Boolean(checkpoints.localVideoCompleteAt), note: checkpoints.localVideoCompleteAt ? `${checkpoints.candidateCount || '若干'} 张候选 · 阶段记录已保存` : '本机处理中' },
    { name: '语音转写', saved: Boolean(checkpoints.localAudioCompleteAt), note: checkpoints.localAudioCompleteAt ? '转写完成 · 阶段记录已保存' : '本机识别，不上传音轨' },
    { name: '故事与分镜', saved: Boolean(checkpoints.understandingCompleteAt), note: checkpoints.understandingCompleteAt ? '故事、节拍与分镜已保存' : '等待联合理解完成' },
    { name: redraw ? 'AI 漫画重绘' : '漫画化与作品', saved: Boolean(checkpoints.finalSavedAt), note: checkpoints.finalSavedAt ? '完整作品已保存' : checkpoints.generatedPanelIds?.length ? '已完成部分已保存' : '完成后保存完整作品' },
  ]
  const skills = activeSkills(visibleProgress, redraw)
  const activeStage = Math.max(0, stages.findIndex(stage => !stage.saved))
  const completedStages = stages.filter(stage => stage.saved).length
  const showPanelProgress = redraw && visibleProgress >= 86 && panelTotal > 0
  const report = buildProcessingReport({
    now, startedAt, lastUpdateAt, progress: visibleProgress, redraw, checkpoints,
    panelTotal, panelCompleted, panelProcessing, panelDegraded,
  })
  const idleSeconds = Math.max(0, Math.floor(report.idleMs / 1000))
  const recentUpdate = idleSeconds < 5 ? '刚刚' : idleSeconds < 60 ? `${idleSeconds} 秒前` : `${formatElapsed(idleSeconds)} 前`
  const updatedClock = savedTime(new Date(lastUpdateAt).toISOString())
  const completionClock = report.remainingMs !== null ? savedTime(new Date(now + report.remainingMs).toISOString()) : ''
  const exitNote = visibleProgress < 72
    ? '本机筛选或转写在关闭浏览器后暂停；回来需重新选择同一视频。'
    : visibleProgress < 86
      ? '理解已提交；关闭或系统休眠可能暂停，回来按已保存批次续作。'
      : visibleProgress < 96
        ? '已提交格可在服务运行时继续；休眠后按检查点续作，成功格不重做。'
        : '正在保存作品；已提交的保存请求由服务器继续，稍后可从作品查看。'

  const identity = <span className="sm-account processing-account"><UserRound size={15}/><span>{accountLabel}</span></span>
  if(localOnly) return <main className="sm-making" aria-busy="true" aria-label="正在生成漫画">
    <div>{identity}<img src={artwork[siteSkin]} alt=""/><section>
      <h1>{visibleProgress<72?'捕捉精彩瞬间':'正在合成漫画'}</h1>
      <p>{fileName}</p>
      <progress max="100" value={visibleProgress} />
      <b aria-live="polite">{Math.round(visibleProgress)}%&emsp;{label}</b>
      <p>已用 {formatElapsed(report.elapsedMs/1000)} · 本机处理时请保持页面打开。原视频和音轨留在本机。</p>
      {skipVoice && <button className="sm-link" onClick={skipVoice}>跳过语音识别，直接生成漫画</button>}
      <button className="sun-btn" onClick={onBackground}>回创作台等待</button>
    </section></div>
  </main>
  return <main className="processing-gate" aria-busy="true" aria-label="正在生成漫画">
    {identity}
    <div className="processing-lock"><LockKeyhole size={14} /><span>原视频与音轨始终留在本机</span></div>
    <div className="processing-art" aria-hidden="true"><div className="processing-film"><i /><i /><i /></div><PenTool size={52} strokeWidth={1.2} /><div className="processing-paper"><i /><i /><i /></div><span className="processing-scan" /><b>{Math.round(visibleProgress)}<small>%</small></b></div>
    <div className="processing-copy"><span>STORY BECOMES MANGA</span><h1>{visibleProgress < 72 ? '听见故事，\n看见画面。' : visibleProgress < 86 ? '核对事实，\n整理故事。' : '漫画处理中，\n可退出等待。'}</h1><p>{fileName}</p></div>
    <div className="processing-current" aria-live="polite"><LoaderCircle className="spin" size={18} /><span>{label}</span></div>
    <div className="processing-meter"><progress max="100" value={visibleProgress} aria-label={`生成进度 ${Math.round(visibleProgress)}%`} /><b>{Math.round(visibleProgress)}%</b></div>

    <section className={`processing-report is-${report.health}`} aria-label="本次处理时间与进度">
      <div className="processing-report-head"><h2>本次处理</h2><span>{report.healthLabel}</span></div>
      <div className="processing-report-facts">
        <p><span>已用时间</span><b>{formatElapsed(report.elapsedMs / 1000)}</b></p>
        <p><span>{showPanelProgress ? '漫画格进度' : '阶段进度'}</span><b>{showPanelProgress ? `${panelCompleted} / ${panelTotal} 格` : `${completedStages} / ${stages.length} 步`}</b></p>
      </div>
      <div className="processing-estimate"><span>预计剩余</span><strong>{report.estimateTitle}</strong><small>{completionClock && `预计 ${completionClock} 左右完成 · `}{report.estimateDetail}</small></div>
      {showPanelProgress && <p className="processing-counts"><span>正在处理 {panelProcessing} 格</span><span>待处理 {Math.max(0, report.remainingPanels - panelProcessing)} 格</span>{panelDegraded > 0 && <span>{panelDegraded} 格保留原片，待整体重试</span>}</p>}
      <p className="processing-update">最近更新 {updatedClock}（{recentUpdate}） · 当前：{stages[activeStage].name}</p>
      <p className="processing-health">{report.healthDetail}</p>
      <p className="processing-progress-note">百分比按已保存阶段与成功格计算，不是时间比例；最终保存前最高 99%。</p>
    </section>

    {skipVoice && <button className="sm-link" onClick={skipVoice}>跳过语音识别</button>}
    {onBackground && <button className="processing-background" onClick={onBackground} aria-label="退出等待，稍后再看"><CheckCircle2 size={16} /><span>退出等待，完成后再来看</span><small>{exitNote}</small></button>}
    <section className="processing-skills" aria-label="正在工作的技能"><h2><Sparkles size={15} />正在工作的技能</h2><div>{skills.map(skill => <span key={skill}><i />{skill}</span>)}</div></section>
    <ol className="processing-stages processing-stages--saved">{stages.map((stage, index) => <li className={stage.saved ? 'done' : index === activeStage ? 'active' : ''} key={stage.name}><span>{stage.saved ? <Check size={14} /> : String(index + 1).padStart(2, '0')}</span><div><b>{stage.name}</b><small>{stage.note}</small></div><em>{stage.saved ? <><Cloud size={13} />服务器已保存</> : index === activeStage ? <><LoaderCircle className="spin" size={12} />工作中</> : '待完成'}</em></li>)}</ol>
    <p className="processing-save-note"><Save size={15} /><span>{checkpoints.lastSavedAt ? `服务器已于 ${savedTime(checkpoints.lastSavedAt)} 保存最近阶段。` : '首个阶段保存成功后，会在这里显示时间。'}关闭浏览器再回来，可从「我的作品」打开已保存阶段；若仍需本机媒体，会明确提示重新选择同一视频。</span></p>
    <p className="processing-privacy">只有候选图片与本机转写文字用于 AI 理解。退出等待后，可从「作品」查看已保存进度；若仍需本机媒体，会明确提示重新选择同一视频。</p>
  </main>
}
