import { Check, CheckCircle2, Cloud, LoaderCircle, LockKeyhole, PenTool, Save, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { activeSkills, savedTime, type JobCheckpoints } from '@/lib/job-progress'

export function ProcessingGate({ fileName, progress, label, redraw, startedAt, checkpoints, onBackground }: {
  fileName: string
  progress: number
  label: string
  redraw: boolean
  startedAt: number
  checkpoints: JobCheckpoints
  onBackground?: () => void
}) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    update(); const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])
  const stages = [
    { name: '关键画面筛选', saved: Boolean(checkpoints.localVideoCompleteAt), note: checkpoints.localVideoCompleteAt ? `${checkpoints.candidateCount || '若干'} 张候选 · 阶段记录已保存` : '本机处理中' },
    { name: '语音转写', saved: Boolean(checkpoints.localAudioCompleteAt), note: checkpoints.localAudioCompleteAt ? '转写完成 · 阶段记录已保存' : '本机识别，不上传音轨' },
    { name: '故事与分镜', saved: Boolean(checkpoints.understandingCompleteAt), note: checkpoints.understandingCompleteAt ? '故事、节拍与分镜已保存' : '等待联合理解完成' },
    { name: redraw ? '原片修饰' : '漫画化与作品', saved: Boolean(checkpoints.finalSavedAt), note: checkpoints.finalSavedAt ? '完整作品已保存' : checkpoints.generatedPanelIds?.length ? `已保存 ${checkpoints.generatedPanelIds.length} 格` : '完成后保存完整作品' },
  ]
  const skills = activeSkills(progress, redraw)
  const activeStage = Math.max(0, stages.findIndex(stage => !stage.saved))
  return <main className="processing-gate" aria-busy="true" aria-label="正在生成漫画">
    <div className="processing-lock"><LockKeyhole size={14} /> 原视频与音轨始终留在本机</div>
    <div className="processing-art" aria-hidden="true"><div className="processing-film"><i /><i /><i /></div><PenTool size={52} strokeWidth={1.2} /><div className="processing-paper"><i /><i /><i /></div><span className="processing-scan" /><b>{Math.round(progress)}<small>%</small></b></div>
    <div className="processing-copy"><span>STORY BECOMES MANGA</span><h1>{progress < 72 ? '听见故事，\n看见画面。' : progress < 86 ? '核对事实，\n按序分镜。' : '一笔一格，\n故事成形。'}</h1><p>{fileName} · 已用 {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</p></div>
    <div className="processing-current"><LoaderCircle className="spin" size={18} /><span>{label}</span></div>
    <div className="processing-meter"><progress max="100" value={progress} aria-label={`生成进度 ${Math.round(progress)}%`} /><b>{Math.round(progress)}%</b></div>
    <section className="processing-skills" aria-label="正在工作的技能"><h2><Sparkles size={15} />正在工作的技能</h2><div>{skills.map(skill => <span key={skill}><i />{skill}</span>)}</div></section>
    <ol className="processing-stages processing-stages--saved">{stages.map((stage, index) => <li className={stage.saved ? 'done' : index === activeStage ? 'active' : ''} key={stage.name}><span>{stage.saved ? <Check size={14} /> : String(index + 1).padStart(2, '0')}</span><div><b>{stage.name}</b><small>{stage.note}</small></div><em>{stage.saved ? <><Cloud size={13} />服务器已保存</> : index === activeStage ? <><LoaderCircle className="spin" size={12} />工作中</> : '待完成'}</em></li>)}</ol>
    <p className="processing-save-note"><Save size={15} /><span>{checkpoints.lastSavedAt ? `服务器已于 ${savedTime(checkpoints.lastSavedAt)} 保存最近阶段。` : '首个阶段保存成功后，会在这里显示时间。'}关闭浏览器再回来，可从「我的作品」打开已保存阶段；若仍需本机媒体，会明确提示重新选择同一视频。</span></p>
    <p className="processing-privacy">只有候选图片与本机转写文字用于 AI 理解。请保持本页打开以继续当前任务；后台处理不会上传原视频。</p>
    {onBackground && <button className="processing-background" onClick={onBackground}>暂回首页，任务继续 <CheckCircle2 size={16} /></button>}
  </main>
}
