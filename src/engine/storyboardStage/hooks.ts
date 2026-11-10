// 36c 2a：故事板渲染器的测试钩子注册（挂法与摘法见 `../backdrop/hooks.ts` 的 `registerHook`）。
// 两个实例（underlay / overlay）合成一个钩子，返回 `{ underlay, overlay }`，与旧 DOM 版的两个挂载点对应。
// 37b 段 B：underlay 的 `StoryboardStageState.video` 是视频实体的状态（`StoryboardVideoState`：path、started、currentS、targetS、
// playbackRate、alpha、readyState、ended、errored、revoked），没有视频实体时为 null；端到端用例从这里读，不读 DOM。

import { registerHook, type HookHost } from '../backdrop/hooks.ts'
import type { StoryboardStageState } from './StoryboardStage.ts'

export const STORYBOARD_STATE_HOOK = '__owStoryboardState'

export interface StoryboardStatesSource {
  underlay(): StoryboardStageState | null
  overlay(): StoryboardStageState | null
}

export function registerStoryboardHook(source: StoryboardStatesSource, host?: HookHost): () => void {
  return registerHook(STORYBOARD_STATE_HOOK, () => ({ underlay: source.underlay(), overlay: source.overlay() }), host)
}
