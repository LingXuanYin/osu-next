// 打开「让 Agent 写谱」对话框：挂到 body，玩家提交或取消后卸下。同一时刻只开一个（再次调用时前一个按取消收掉）。
import { mount, unmount } from 'svelte'
import AgentChartDialog from './AgentChartDialog.svelte'
import type { AgentDifficulty } from './netaAgent.ts'

export interface AgentChartChoice {
  readonly difficulty: AgentDifficulty
  readonly instruction: string
}

let closeCurrent: (() => void) | null = null

export function openAgentChartDialog(options: { mode: 'new' | 'rewrite'; songLabel: string }): Promise<AgentChartChoice | null> {
  closeCurrent?.()
  return new Promise((resolve) => {
    let instance: ReturnType<typeof mount> | null = null
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const finish = (choice: AgentChartChoice | null): void => {
      if (instance === null) return
      const toUnmount = instance
      instance = null
      closeCurrent = null
      void unmount(toUnmount)
      returnFocus?.focus()
      resolve(choice)
    }
    instance = mount(AgentChartDialog, {
      target: document.body,
      props: { mode: options.mode, songLabel: options.songLabel, onSubmit: (choice: AgentChartChoice) => finish(choice), onCancel: () => finish(null) },
    })
    closeCurrent = () => finish(null)
  })
}
