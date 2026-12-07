// #199 漫游台全屏封面的渐进加载（模糊小图先铺、大图隐藏加载、解码完再淡入）。纯函数，不碰 DOM；宿主是 `RoamStage.svelte`，单测在旁边（`roamCover.test.mts`）。
//
// 两层：
//   - 底层（base）：卡片上的小封面（官方 `covers/card.jpg`，约 16 KB），一上台就铺，宿主给它模糊、放大一点。本地背景（库里已有这一集）在场或还在库里取时不铺底层：
//     本地图不联网、来得快，不为它多发一个请求。
//   - 大图（full）：#170 的回退链（`roamStageModel.ts` 的 `stageCoverUrl`）当前给出的地址。挂在 DOM 里但完全透明，`load` 之后再等 `img.decode()`，
//     两者都完成才淡入（`revealing`）；淡入走完（`shown`）底层就撤掉，不再多画一层模糊的全屏图。
//
// 每次换卡、或回退链换到下一个地址，`token` 加一；加载与解码的结果带着发起时的 `token` 和地址回来，对不上的一律丢弃：旧卡还在路上的大图不会盖到新卡上。
// 回退链走到头（`full` 为 `null` 且不是在等本地图）就是 `exhausted`：停在模糊的小图上，宿主据 `coverExhausted` 记一条错误。

/** 宿主每次重算的输入。`key` 认卡（换卡就是新的一轮）；`localPending`：本地背景还在库里取（这时回退链不给地址，不算失败）。 */
export interface StageCoverInputs {
  readonly key: string | null
  readonly base: string | null
  readonly full: string | null
  readonly localPending: boolean
}

export type StageCoverPhase = 'loading' | 'revealing' | 'shown' | 'exhausted'

export interface StageCoverState {
  readonly key: string | null
  readonly base: string | null
  /** 底层的小图加载失败（之后只剩石墨底，等大图）。 */
  readonly baseFailed: boolean
  readonly full: string | null
  readonly token: number
  readonly phase: StageCoverPhase
}

export const INITIAL_STAGE_COVER: StageCoverState = { key: null, base: null, baseFailed: false, full: null, token: 0, phase: 'loading' }

const phaseOfFull = (full: string | null, localPending: boolean): StageCoverPhase => (full !== null || localPending ? 'loading' : 'exhausted')

/**
 * 底层用哪张：卡片上的封面地址（空串当没有）；本地背景在场或还在取时不铺。
 * 本地曲库来的卡（`local`）一律不铺：「仅本地」不发任何网络请求，底层小图也是网络地址。
 */
export function stageCoverBase(card: { readonly coverUrl: string; readonly local?: true }, local: 'pending' | string | null): string | null {
  if (card.local === true || local !== null) return null
  return card.coverUrl === '' ? null : card.coverUrl
}

/** 输入变了：换卡从头来；同一张卡上回退链换了地址，重新加载大图（底层照旧）；只有底层地址变了就换底层。什么都没变时原样返回（同一个对象）。 */
export function syncStageCover(state: StageCoverState, inputs: StageCoverInputs): StageCoverState {
  if (inputs.key !== state.key) {
    if (inputs.key === null) return { ...INITIAL_STAGE_COVER, token: state.token + 1 }
    return { key: inputs.key, base: inputs.base, baseFailed: false, full: inputs.full, token: state.token + 1, phase: phaseOfFull(inputs.full, inputs.localPending) }
  }
  if (inputs.key === null) return state
  let next = state
  if (inputs.full !== state.full || (inputs.full === null && phaseOfFull(null, inputs.localPending) !== state.phase)) {
    next = { ...next, full: inputs.full, token: state.token + 1, phase: phaseOfFull(inputs.full, inputs.localPending) }
  }
  if (inputs.base !== state.base) next = { ...next, base: inputs.base, baseFailed: false }
  return next
}

/** 大图 `load` 且 `decode()` 都完成：开始淡入。不是当前这一轮（`token` 或地址对不上）、或已经在淡入 / 显示，原样返回。 */
export function stageCoverDecoded(state: StageCoverState, token: number, url: string): StageCoverState {
  if (token !== state.token || url !== state.full || state.phase !== 'loading') return state
  return { ...state, phase: 'revealing' }
}

/** 淡入走完：大图完全盖住底层，底层撤掉。 */
export function stageCoverRevealed(state: StageCoverState, token: number, url: string): StageCoverState {
  if (token !== state.token || url !== state.full || state.phase !== 'revealing') return state
  return { ...state, phase: 'shown' }
}

/** 底层的小图加载失败：不再画它（只剩石墨底）。不是当前的底层地址时原样返回。 */
export function stageCoverBaseFailed(state: StageCoverState, url: string): StageCoverState {
  if (url !== state.base || state.baseFailed) return state
  return { ...state, baseFailed: true }
}

/** 大图的这一次加载能不能记成失败（让回退链换下一个地址）：只认当前这一轮。 */
export function isCurrentFull(state: StageCoverState, token: number, url: string): boolean {
  return token === state.token && url === state.full
}

/** 这一步刚走到头（回退链全部失败）：宿主记一条错误。同一张卡只报一次。 */
export function coverExhausted(prev: StageCoverState, next: StageCoverState): boolean {
  return next.phase === 'exhausted' && next.key !== null && (prev.phase !== 'exhausted' || prev.key !== next.key)
}

/** 此刻要画什么：底层（模糊的小图，大图显示完整之前一直在）、大图地址、大图是否不透明。 */
export function stageCoverView(state: StageCoverState): { base: string | null; full: string | null; fullVisible: boolean } {
  const fullVisible = state.phase === 'revealing' || state.phase === 'shown'
  return { base: state.phase === 'shown' || state.baseFailed ? null : state.base, full: state.full, fullVisible }
}
