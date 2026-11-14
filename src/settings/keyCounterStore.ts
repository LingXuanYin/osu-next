// 32 号票：按键计数器 HUD 的纯计数逻辑。按**游玩动作**（action id）计数，不是按物理键——
// 与 `keybinds.ts` 的"回放记的是动作"同一个理由：一个动作可能有多个物理键触发（比如 osu!
// leftButton 的 Z 与鼠标左键都算），计数器应该把它们算成同一个数字，而不是分成两条互不相关的
// 计数，否则玩家改键、或者一次判定同时用键盘和鼠标触发时，数字会变得没有意义。
//
// 消费方：`KeyCounter.svelte`（本票拥有）订阅渲染；写入方是游玩输入管线（`InputCapture.ts` 与
// 各模式自己的输入监听，均不属于本票所有权）在识别出一次判定动作时调用 `press()`——接线点见
// 最终报告。本模块不知道 DOM/Svelte 的存在，纯计数状态机，可独立于组件测试。

/** 第二个参数是此刻按住的动作集合（07b：Argon 按键计数器的按下态）。 */
export type KeyCounterListener = (counts: ReadonlyMap<string, number>, held: ReadonlySet<string>) => void

/** 48l：一次按下或松开，带它的谱面时刻（回放帧的时刻）。`rewindTo` 按它撤回。 */
interface KeyCounterEntry {
  readonly timeMs: number
  readonly actionId: string
  readonly pressed: boolean
}

export class KeyCounterStore {
  private readonly counts = new Map<string, number>()
  private readonly held = new Set<string>()
  private readonly listeners = new Set<KeyCounterListener>()
  /** 48l：这一局记过的按下与松开，按发生顺序。不带时刻记下的（缺省 −∞）永远不会被 `rewindTo` 撤回。 */
  private entries: KeyCounterEntry[] = []

  /** 记一次某个动作被按下。同一次判定如果被多个物理键同时命中导致 `matchActions` 返回同一个
   *  动作两次，调用方应该已经去重（`matchActions` 本身对同一动作只推入一次，见 `keybinds.ts`
   *  `break` 注释），这里不做二次去重。`timeMs`（48l）是这次按下的谱面时刻，供往回 seek 时撤回。 */
  press(actionId: string, timeMs = Number.NEGATIVE_INFINITY): void {
    this.counts.set(actionId, (this.counts.get(actionId) ?? 0) + 1)
    this.held.add(actionId)
    this.entries.push({ timeMs, actionId, pressed: true })
    this.notify()
  }

  /** 07b：记一次某个动作被松开（官方 `KeyCounter.Deactivate`）；没按住的松开不通知。不改计数。 */
  release(actionId: string, timeMs = Number.NEGATIVE_INFINITY): void {
    if (!this.held.delete(actionId)) return
    this.entries.push({ timeMs, actionId, pressed: false })
    this.notify()
  }

  /** 48l：回放往回 seek 到 `timeMs`。官方计数触发器（`InputTrigger.cs:52-68`）只在正向播放时对按下 +1、只在反向播放时对松开 −1，
   *  帧稳定时钟倒着经过落点之后的帧，于是落点之后的按下全部撤回：计数 = 时刻 ≤ `timeMs` 的按下次数，按住集合 = 到那一刻为止最后一次是按下的动作。
   *  时刻等于 `timeMs` 的算在内（回放游标 `ReplayPlayer.seekTo` 同样把它们当已经喂过，之后不会再喂）。没有要撤的就什么都不做。 */
  rewindTo(timeMs: number): void {
    const kept = this.entries.filter((e) => e.timeMs <= timeMs)
    if (kept.length === this.entries.length) return
    this.entries = kept
    this.counts.clear()
    this.held.clear()
    for (const e of kept) {
      if (e.pressed) {
        this.counts.set(e.actionId, (this.counts.get(e.actionId) ?? 0) + 1)
        this.held.add(e.actionId)
      } else {
        this.held.delete(e.actionId)
      }
    }
    this.notify()
  }

  getHeld(): ReadonlySet<string> {
    return new Set(this.held)
  }

  getCount(actionId: string): number {
    return this.counts.get(actionId) ?? 0
  }

  getCounts(): ReadonlyMap<string, number> {
    return new Map(this.counts)
  }

  /** 一局重开/退出时清零——按键计数器是"这一局的按键频率"，不是终身累计。 */
  reset(): void {
    this.counts.clear()
    this.held.clear()
    this.entries = []
    this.notify()
  }

  subscribe(listener: KeyCounterListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    const snapshot = this.getCounts()
    const heldSnapshot = this.getHeld()
    for (const listener of this.listeners) listener(snapshot, heldSnapshot)
  }
}
