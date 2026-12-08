// 测试钩子（只在 `__OW_TEST_HOOKS__` 构建里由 `main.ts` 挂出，见 issue #4）：不在 Cohub 宿主上也能把「让 Agent 写谱」的界面摆出来截图。
// 不连 SDK、不发请求：对话框只开不提交，通知点击后什么也不做，点唱机按钮只登记不执行。
import { t } from '../i18n/index.ts'
import { NetaStrings } from '../i18n/strings/neta.ts'
import { pushInfo } from '../shell/notifications.ts'
import { writable } from 'svelte/store'
import { registerDifficultyAction, registerNowPlayingAction, registerToolbarItem } from './hooks.ts'
import { createAgentJobList, type AgentJob } from './agentJobs.ts'
import { agentJobsToolbarItem, type AgentJobsPanelState } from './agentJobsToolbar.ts'
import { openAgentChartDialog } from './agentChartDialog.ts'
import { agentImportMessage } from './neta.ts'

export type NetaPreview = 'dialog-new' | 'dialog-rewrite' | 'notice' | 'actions' | 'jobs' | 'jobs-open' | 'jobs-ready'

/** 顶栏进度块的假任务：`jobs` 两个在跑 + 一个写好 + 一个失败；`jobs-ready` 只有一个写好的。 */
function previewJobs(what: 'jobs' | 'jobs-open' | 'jobs-ready'): void {
  const now = Date.now()
  const base = { spaceId: 'preview', sessionId: 's', finishedAt: null, setId: null, canOpenChat: true, seen: false } as const
  const ready: AgentJob = { ...base, id: 'c', songLabel: 'Synthetic Artist - Preview Song (TV Size)', difficulty: 'hard', startedAt: now - 13 * 60_000, stage: 'import', status: 'done', finishedAt: now - 20_000, setId: 'preview' }
  const all: AgentJob[] =
    what === 'jobs-ready'
      ? [ready]
      : [
          { ...base, id: 'a', songLabel: 'Synthetic Artist - Preview Song (TV Size)', difficulty: 'hard', startedAt: now - 270_000, stage: 'chart', status: 'running' },
          { ...base, id: 'b', songLabel: 'Another Band - A Much Longer Song Title That Has To Be Cut Off Somewhere', difficulty: 'insane', startedAt: now - 40_000, stage: 'upload', status: 'running', canOpenChat: false },
          { ...ready, id: 'r', startedAt: now - 30 * 60_000, finishedAt: now - 15 * 60_000 },
          { ...base, id: 'f', songLabel: 'Third Artist - Failed One', difficulty: 'easy', startedAt: now - 60 * 60_000, stage: 'check', status: 'failed', finishedAt: now - 40 * 60_000 },
        ]
  const jobs = createAgentJobList(all)
  const panel = writable<AgentJobsPanelState>(what === 'jobs-open' ? 'open' : 'closed')
  registerToolbarItem(agentJobsToolbarItem({ jobs, panel, openChat: () => {}, openInSongSelect: () => {}, remove: (job) => jobs.remove(job.id), markSeen: () => jobs.markSeen() }))
}

export function netaPreview(what: NetaPreview): void {
  if (what === 'dialog-new' || what === 'dialog-rewrite') {
    void openAgentChartDialog({ mode: what === 'dialog-new' ? 'new' : 'rewrite', songLabel: 'Synthetic Artist - Preview Song (TV Size)' })
  } else if (what === 'notice') {
    const message = agentImportMessage({ setId: 'preview', path: 'charts/x.osz', name: 'Synthetic Artist - Preview Song.osz', summary: { version: 'Hard', stars: 4.31, note: 'follows the piano, denser in the chorus' } })
    pushInfo(`${message} · ${t(NetaStrings.agentImportedOpen)}`, { accent: 'agent', autoDismissMs: null, onActivate: () => {} })
    pushInfo('Imported 1 beatmap', { autoDismissMs: null })
  } else if (what === 'jobs' || what === 'jobs-open' || what === 'jobs-ready') {
    previewJobs(what)
  } else {
    registerDifficultyAction({ id: 'neta-agent-rewrite', label: t(NetaStrings.rewriteAction), run: () => {} })
    registerNowPlayingAction({ id: 'neta-agent-rewrite', label: t(NetaStrings.rewriteAction), run: () => {} })
  }
}
