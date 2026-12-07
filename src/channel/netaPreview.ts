// 测试钩子（只在 `__OW_TEST_HOOKS__` 构建里由 `main.ts` 挂出，见 issue #4）：不在 Cohub 宿主上也能把「让 Agent 写谱」的界面摆出来截图。
// 不连 SDK、不发请求：对话框只开不提交，通知点击后什么也不做，点唱机按钮只登记不执行。
import { t } from '../i18n/index.ts'
import { NetaStrings } from '../i18n/strings/neta.ts'
import { pushInfo } from '../shell/notifications.ts'
import { registerDifficultyAction, registerNowPlayingAction } from './hooks.ts'
import { openAgentChartDialog } from './agentChartDialog.ts'
import { agentImportMessage } from './neta.ts'

export type NetaPreview = 'dialog-new' | 'dialog-rewrite' | 'notice' | 'actions'

export function netaPreview(what: NetaPreview): void {
  if (what === 'dialog-new' || what === 'dialog-rewrite') {
    void openAgentChartDialog({ mode: what === 'dialog-new' ? 'new' : 'rewrite', songLabel: 'Synthetic Artist - Preview Song (TV Size)' })
  } else if (what === 'notice') {
    const message = agentImportMessage({ setId: 'preview', path: 'charts/x.osz', name: 'Synthetic Artist - Preview Song.osz', summary: { version: 'Hard', stars: 4.31, note: 'follows the piano, denser in the chorus' } })
    pushInfo(`${message} · ${t(NetaStrings.agentImportedOpen)}`, { accent: 'agent', autoDismissMs: null, onActivate: () => {} })
    pushInfo('Imported 1 beatmap', { autoDismissMs: null })
  } else {
    registerDifficultyAction({ id: 'neta-agent-rewrite', label: t(NetaStrings.rewriteAction), run: () => {} })
    registerNowPlayingAction({ id: 'neta-agent-rewrite', label: t(NetaStrings.rewriteAction), run: () => {} })
  }
}
