// 顶栏的 Agent 写谱进度块（`AgentJobsToolbar.svelte`）挂进 `hooks.ts` 的顶栏插槽。只由 `netaAgentRuntime.ts` 注册。
import { mount, unmount } from 'svelte'
import type { Readable, Writable } from 'svelte/store'
import type { ToolbarItem } from './hooks.ts'
import type { AgentJob } from './agentJobs.ts'
import AgentJobsToolbar from './AgentJobsToolbar.svelte'

/** `peek`：刚开始一张谱时自动展开，几秒后没碰它就自己收起；`open`：玩家点开的，点外面或 Esc 才收。 */
export type AgentJobsPanelState = 'closed' | 'peek' | 'open'

export interface AgentJobsController {
  /** 当前世界的任务，新的在前。 */
  readonly jobs: Readable<readonly AgentJob[]>
  readonly panel: Writable<AgentJobsPanelState>
  openChat(job: AgentJob): void
  openInSongSelect(job: AgentJob): void
  remove(job: AgentJob): void
  /** 面板收起时：结束了的任务算看过，顶栏不再为它们亮着。 */
  markSeen(): void
}

export function agentJobsToolbarItem(controller: AgentJobsController): ToolbarItem {
  return {
    id: 'neta-agent-jobs',
    mount(target) {
      const component = mount(AgentJobsToolbar, { target, props: { controller } })
      return () => void unmount(component)
    },
  }
}
