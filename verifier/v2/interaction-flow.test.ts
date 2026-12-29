import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { styleConfirmationState } from '../../src/lib/style-showcase'
import { hasPendingRedrawWork } from '../../src/lib/redraw-state'
import { buildProcessingReport, formatElapsed, formatEstimatedDuration } from '../../src/lib/job-progress'

const home = readFileSync(new URL('../../src/pages/Home.tsx', import.meta.url), 'utf8')
const processing = readFileSync(new URL('../../src/components/ProcessingGate.tsx', import.meta.url), 'utf8')
const jobsApi = readFileSync(new URL('../../api/jobs.ts', import.meta.url), 'utf8')
const login = readFileSync(new URL('../../src/pages/Login.tsx', import.meta.url), 'utf8')
const authApi = readFileSync(new URL('../../api/auth-router.ts', import.meta.url), 'utf8')
const contextApi = readFileSync(new URL('../../api/context.ts', import.meta.url), 'utf8')
const accountOwnerApi = readFileSync(new URL('../../api/account-owner.ts', import.meta.url), 'utf8')
const bootApi = readFileSync(new URL('../../api/boot.ts', import.meta.url), 'utf8')
const understandingApi = readFileSync(new URL('../../api/video-understanding.ts', import.meta.url), 'utf8')

describe('v2 整页处理与简化阅读流程', () => {
  it('抽帧后不再跳转逐格编辑，等待状态不进入主流程', () => {
    expect(home).not.toContain('setPanels(basePanels); setDuration(result.duration); setStep(2)')
    expect(home).not.toContain('当前显示的是原片基础稿，不是完成版 AI 漫画')
    expect(processing).toContain('退出等待，稍后再看')
    expect(processing).not.toContain('请保持本页打开')
  })

  it('阅读页默认只读，保留手动编辑、换风格和失败格重试', () => {
    expect(home).not.toContain('返回改分镜')
    expect(home).toContain('<button onClick={openStyle} disabled={busy}>')
    expect(home).toContain('重试未完成部分')
    expect(home).toContain("styleId={currentStyleId} readOnly")
    expect(home).toContain('编辑漫画')
    expect(home).toContain('成功格不会重做')
  })

  it('编辑页支持点击文字、格内开关与单格编辑', () => {
    expect(home).toContain('onEditOverlay={openOverlayEditor}')
    expect(home).toContain('onToggleMotion={togglePanelMotion}')
    expect(home).toContain('onToggleSfx={togglePanelSfx}')
    expect(home).toContain('overlay-inline-editor')
    expect(home).toContain('setPanelOpen(true)')
  })

  it('作品接口要求账号归属，公开分享阅读保持免登录', () => {
    expect(home).toContain('if (!isAuthenticated) { setLoginOpen(true); return false }')
    expect(jobsApi).toContain('requireAccountOwner(c)')
    expect(jobsApi).toContain('c.req.method === "GET" && c.req.path.startsWith("/api/jobs/share/")')
    expect(home).toContain('已保存到我的作品')
    expect(home).not.toContain("apiFetch('/api/projects'")
  })

  it('退出文案区分本机暂停、云端续作与预计完成时刻', () => {
    expect(processing).toContain('本机筛选或转写在关闭浏览器后暂停')
    expect(processing).toContain('关闭或系统休眠可能暂停，回来按已保存批次续作')
    expect(processing).toContain('休眠后按检查点续作，成功格不重做')
    expect(processing).toContain('completionClock')
    expect(processing).toContain('预计 ${completionClock} 左右完成')
  })

  it('本机等待草稿不能自动进入阅读，失败降级稿仍可阅读', () => {
    expect(hasPendingRedrawWork({ creationMode: 'redraw', panels: [{ image: '', styledImage: '', redrawStatus: 'pending' }] })).toBe(true)
    expect(hasPendingRedrawWork({ creationMode: 'redraw', panels: [{ image: '', styledImage: '', redrawStatus: 'processing' }] })).toBe(true)
    expect(hasPendingRedrawWork({ creationMode: 'redraw', panels: [{ image: '', styledImage: '', redrawStatus: 'degraded' }] })).toBe(false)
    expect(hasPendingRedrawWork({ creationMode: 'faithful', panels: [{ image: '', styledImage: '', redrawStatus: 'pending' }] })).toBe(false)
  })

  it('阅读页可以直接确认新风格，未改变时仍防止重复提交', () => {
    expect(styleConfirmationState(3, false, true, 'redraw')).toMatchObject({ disabled: false, label: '确认并按格重绘' })
    expect(styleConfirmationState(3, false, false, 'redraw').disabled).toBe(true)
  })

  it('没有本次重绘样本时只建立预估，不伪造剩余时间', () => {
    const report = buildProcessingReport({
      now: 20_000, startedAt: 0, lastUpdateAt: 20_000, progress: 78, redraw: true, checkpoints: {},
      panelTotal: 0, panelCompleted: 0, panelProcessing: 0, panelDegraded: 0,
    })
    expect(report.estimateTitle).toBe('正在建立本次预估')
    expect(report.estimateDetail).toContain('首批 1–2 格完成并保存后')
    expect(report.remainingMs).toBeNull()
    expect(report.elapsedMs).toBe(20_000)
  })

  it('ETA 使用本次每轮实测，并扣除当前轮已经等待的时间', () => {
    const report = buildProcessingReport({
      now: 200_000, startedAt: 0, lastUpdateAt: 200_000, progress: 90, redraw: true,
      checkpoints: { redrawCompletedWaves: 2, redrawWaveMsTotal: 100_000, redrawLastWaveMs: 60_000, lastPanelSavedAt: new Date(190_000).toISOString() },
      panelTotal: 6, panelCompleted: 2, panelProcessing: 2, panelDegraded: 0,
    })
    expect(report.remainingPanels).toBe(4)
    expect(report.remainingMs).toBe(90_000)
    expect(report.estimateTitle).toBe('约 1 分 30 秒')
    expect(report.estimateDetail).toContain('本次 2 轮实测')
  })

  it('当前轮等待再久也不会出现负 ETA，完成格和降级格不重复计入剩余', () => {
    const running = buildProcessingReport({
      now: 1_000_000, startedAt: 0, lastUpdateAt: 1_000_000, progress: 90, redraw: true,
      checkpoints: { redrawCompletedWaves: 1, redrawWaveMsTotal: 20_000, lastPanelSavedAt: new Date(0).toISOString() },
      panelTotal: 4, panelCompleted: 1, panelProcessing: 2, panelDegraded: 1,
    })
    expect(running.remainingPanels).toBe(2)
    expect(running.remainingMs).toBe(4_000)
    expect(home).toContain('redrawCompletedWaves: completedWaves')
    expect(home).toContain('redrawWaveMsTotal: waveMsTotal')
    expect(home).toContain('redrawLastWaveMs: waveMs')
    const saving = buildProcessingReport({
      now: 100_000, startedAt: 0, lastUpdateAt: 100_000, progress: 95, redraw: true,
      checkpoints: { redrawCompletedWaves: 2, redrawWaveMsTotal: 100_000 },
      panelTotal: 4, panelCompleted: 1, panelProcessing: 0, panelDegraded: 3,
    })
    expect(saving.remainingPanels).toBe(0)
    expect(saving.remainingMs).toBeNull()
    expect(saving.estimateTitle).toContain('正在保存作品')
  })

  it('正常等待、接近无响应处理点和长期无更新必须可区分', () => {
    const base = {
      startedAt: 0, progress: 90, redraw: true, checkpoints: {},
      panelTotal: 2, panelCompleted: 0, panelProcessing: 2, panelDegraded: 0,
    }
    expect(buildProcessingReport({ ...base, now: 30_000, lastUpdateAt: 0 }).health).toBe('normal')
    expect(buildProcessingReport({ ...base, now: 90_000, lastUpdateAt: 0 }).health).toBe('waiting')
    expect(buildProcessingReport({ ...base, now: 170_000, lastUpdateAt: 0 }).health).toBe('near_timeout')
    expect(buildProcessingReport({ ...base, now: 190_000, lastUpdateAt: 0 }).health).toBe('overdue')
    expect(buildProcessingReport({ ...base, redraw: false, progress: 40, now: 190_000, lastUpdateAt: 0 }).health).toBe('waiting')
  })

  it('时间格式支持长任务，预估采用粗粒度而不是伪精确秒表', () => {
    expect(formatElapsed(59)).toBe('0:59')
    expect(formatElapsed(3661)).toBe('1:01:01')
    expect(formatEstimatedDuration(90_000)).toBe('1 分 30 秒')
    expect(formatEstimatedDuration(61_000)).toBe('1 分 30 秒')
    expect(processing).toContain('Math.min(99, Math.max(0, progress))')
    expect(processing).toContain('最终保存前最高 99%')
  })
})


describe('v74 生漫独立账号链路', () => {
  it('登录页提供项目内注册和登录，不再构造第三方 OAuth 地址', () => {
    expect(login).toContain('trpc.auth.login.useMutation()')
    expect(login).toContain('trpc.auth.register.useMutation()')
    expect(login).toContain('localCredentialsSchema')
    expect(login).toContain('登录生漫')
    expect(login).not.toContain('getOAuthUrl')
    expect(login).not.toContain('VITE_KIMI_AUTH_URL')
    expect(login).not.toContain('使用 Kimi 登录')
  })

  it('会话、作品归属和分享全部改用项目账号，不再读取 Kimi 身份', () => {
    expect(contextApi).toContain('from "./local-auth"')
    expect(accountOwnerApi).toContain("from './local-auth'")
    expect(jobsApi).not.toContain('./kimi/auth')
    expect(jobsApi).not.toContain('登录 Kimi')
    expect(bootApi).not.toContain('createOAuthCallbackHandler')
    expect(bootApi).toContain('c.redirect("/login?reason=oauth-removed", 302)')
  })

  it('注册、登录和身份探测统一过滤密码哈希，退出可清理过期会话', () => {
    expect(authApi).toContain('ctx.user ? toPublicUser(ctx.user) : null')
    expect(authApi.match(/return toPublicUser\(/g)).toHaveLength(2)
    expect(authApi).toContain('logout: publicQuery.mutation')
    expect(authApi).toContain('clearLocalSession')
    expect(authApi).toContain('账号或密码不正确')
  })
})


describe('v77 分批视觉理解与休眠续作', () => {
  it('视觉按批调用并逐批保存检查点和Token，服务端最终清理部分检查点', () => {
    expect(understandingApi).toContain('VISUAL_UNDERSTANDING_BATCH_SIZE = 6')
    expect(understandingApi).toContain('runVisualUnderstandingBatches')
    expect(jobsApi).toContain('onVisualBatch: async (checkpoint, batchIndex, batchCount)')
    expect(jobsApi).toContain('understandingVisualBatches: { [String(batchIndex - 1)]: checkpoint }')
    expect(jobsApi).toContain('understandingVisualBatches: undefined, understandingVisualUsage: undefined, understandingAnalysisUsage: undefined')
  })

  it('休眠恢复只延长同一流，不使用固定总Abort立即杀死 delayed 流', () => {
    expect(understandingApi).toContain('AI_STREAM_IDLE_AFTER_SUSPENSION')
    expect(understandingApi).toContain('suspension_detected')
    expect(understandingApi).not.toContain('AbortSignal.timeout(240_000)')
    expect(understandingApi).not.toContain('AbortSignal.timeout(75_000)')
    expect(understandingApi).not.toContain('AbortSignal.timeout(90_000)')
  })
})


describe('v76 理解阶段恢复与费用防线', () => {
  it('恢复先核对理解检查点，再决定打开、续作或要求原视频', () => {
    expect(home).toContain('if (needsUnderstandingBeforeRedrawRecovery(job))')
    expect(home.indexOf('needsUnderstandingBeforeRedrawRecovery(job)')).toBeLessThan(home.indexOf("job.status === 'complete'"))
    expect(home).toContain('已阻止越过理解阶段续作')
    expect(jobsApi).toContain('canFinalizeRecoveryResult(previous, input.result, input.stage)')
  })

  it('重绘授权只使用服务端余额，不再按 React 初始零值计算', () => {
    expect(home).toContain("apiFetch('/api/wallet')")
    expect(home).toContain('const serverWallet = serverCreditBalance(serverWalletResponse)')
    expect(home).toContain('authorizedRedrawPanelCount(remaining, serverWallet, serverWalletResponse.pricing?.redrawPerPanel ?? BILLING.redrawCreditsPerPanel)')
    expect(home).not.toContain('Math.floor(wallet / 80)')
  })

  it('旧理解任务先对账，模型准备超时进入已有失败退款和租约释放链路', () => {
    expect(jobsApi).toContain('previousUnderstandingTaskToReconcile(previous, taskId)')
    expect(jobsApi).toContain('"旧理解任务已失活，重新提交前净额归零"')
    expect(jobsApi).toContain('已阻止另起新扣费')
    expect(jobsApi).toContain('settleCredits(id, wallet.id, taskId, "understand", 0, "画面理解失败，净额归零")')
    expect(jobsApi).toContain('await releaseWork(taskId, leaseId)')
  })
})


describe('v75 故事标题与指定测试积分', () => {
  it('上传文件名只用于媒体展示，不再作为作品标题回退', () => {
    expect(home).toContain("title: '故事理解中'")
    expect(home).toContain('normalizeGeneratedStoryTitle')
    expect(home).toContain('setTitle(resultTitle)')
    expect(home).not.toContain("title: understanding?.title || file.name.replace")
    expect(home).not.toContain("title: file.name.replace")
  })

  it('理解完成和最终保存都会把故事标题同步回作品任务', () => {
    expect(jobsApi).toContain('title: result.title, progress: 86')
    expect(jobsApi).toContain('values.title = resultTitle.slice(0, 80)')
    expect(jobsApi).toContain('title: resultTitle || current.title')
  })

  it('新用户赠分取自服务端配置，前端不按用户名认领额度', () => {
    expect(home).not.toContain('TEST_ACCOUNT_GRANT')
    expect(authApi).toContain('signupCredits(process.env.SIGNUP_CREDITS)')
    expect(authApi).not.toContain('isTestCreditAccount')
    expect(bootApi).toContain('paymentAvailable: false')
  })
})
