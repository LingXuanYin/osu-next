// #87 电台自动（漫游的实况局里 Autoplay ↔ 真人随时切换）：谁在给 `ruleset.applyInput` 喂输入，由这里裁决。
//
// 只挂在「漫游台开的实况局」上（`Gameplay.svelte` 的 `roamRadio` 属性；RX / AP / AS / CN 下不挂）。挂上之后它取代录制补丁（`patch.ts` 的 `attachRecordingPatch`）：
// 真人输入先到这里，自动的帧也从这里出，两路真正施加到 ruleset 上的每一次输入都交给录制器（`onApplied`），所以录下的回放就是这一局实际发生的输入。
// 从没切到自动的一局，真人输入原样转发（只记账），与录制补丁逐次相同。
//
// 三个状态：
//   · `human`：真人；
//   · `auto`：自动在打（帧是开局时生成一次的 Autoplay 帧，`replay/autoplay/`），真人的移动与松开吞掉，真人的「按下」是接手；
//   · `handingOver`：已经交回真人，但自动还按着的键（滑条、长条、鼓卷）要按它自己排好的松开帧放掉（hold-out），放完才是 `human`。
//
// 切到自动（`engage`，F8、暂停层的「电台自动」、失焦）：
//   · 丢掉 ≤ 此刻的帧（官方编辑器试玩 `EditorPlayer.cs:225` 的 `RemoveAll(f => f.Time <= CurrentTime)`），自动从下一帧接着打；
//   · 有意偏离官方，见 #87：官方切换时把按着的键全部松开（`RulesetInputManager.cs:117-126`，`:123` 的 `ReplayStateReset`），这里改成移交——
//     真人按着、自动此刻也该按着的键直接归自动（不发事件），其余真人按着的键在此刻补一次松开；自动不去按已经在进行中的物件。
// 交回真人（`takeOver`：真人按下一个游玩键；`disengage`：F8 再按一次、暂停层关掉）：
//   · 自动不再按新的键、不再给接盘位置；它按着的键按自己的松开帧放掉（osu! 与 mania 的例外见下表）；
//   · 接手的那一下照常判定：
//       osu!   在此刻的游玩光标（自动的光标）上判定（按的正是自动按着的键时不再发按下，只移交）；自动按着的键（滑条）改归真人，松开由真人的那个键决定；光标继续跟自动的移动帧，直到真人第一次动鼠标。
//       taiko  普通的一下咚 / 咔；自动不长按，没有要放的。
//       catch  不判定；自动按着的键当场松开，接盘停在自动此刻的位置（停掉位置滑动），按键从这里接着移动。
//       mania  按的是自动没按着的列：普通的头判定；按的是自动按着的那一列（长条中段）：移交，不发事件，长条在真人手里继续。
//   · 切换之前就按着、之后才松开的键：归属已经不是真人，松开吞掉（不会凭空多出一次松开判定）。
//
// 时间线跳变（#121，`seekTo`）：自动在手时往回 seek（方向键、进度条），以及 Backspace 回退 10 秒（真人、自动都行，失败演出里、失败层上也行），
// 调用方先 `ruleset.seekTo(落点)`（判定、血量、输入历史都退到落点），再调这里按落点重新推导：
//   · 施加记录截到落点（与 ruleset、录制器同一把钥匙：时刻 ≤ 落点的留下），从剩下的记录推出 ruleset 此刻认为按着哪些键；
//   · 自动的帧游标定到落点之后，落点之前的帧不再当按下重放；
//   · 自动在手：落点上自动也按着的键直接归自动（不发事件，同 `engage` 的移交），其余在落点补一次松开；真人在手：全部在落点补松开
//     （玩家手上的键早就不是那个状态了；输入层之后补来的松开因为不是真人按着的键而吞掉，录下的回放不会有没按着就松开）；
//   · 归属时间线截到落点，此刻的归属从落点算起；hold-out（`handingOver`）随补的松开结束，回到 `human`。
// 前跳且自动在手时不走这里：ruleset 不跳，帧循环按各帧时刻追帧（同观看局，`gameplaySeek.ts` 的 `performSeek`）。
//
// 纯逻辑（node 可测），ruleset 只用到 `applyInput` / `advance` / `setReplayLookahead`。失败否决（自动在手时不会失败）在 `Gameplay.svelte` 经 `mayFail()` 接到 `loadBeatmap` 的 `failVeto`。

import type { RulesetId } from '../beatmap/types.ts'
import type { RulesetInputPatch } from './patch.ts'
import type { ReplayFrameLike } from './player.ts'

export type RadioArbiterState = 'human' | 'auto' | 'handingOver'
export type RadioOwner = 'human' | 'auto'

/** 归属的时间线（从哪一刻起谁在打）：③b 的分段统计读它。 */
export interface RadioOwnerSpan {
  readonly fromMs: number
  readonly owner: RadioOwner
}

export interface ArbitratedRuleset {
  applyInput(input: unknown): void
  advance(trackTimeMs: number): void
  setReplayLookahead?(frames: readonly ReplayFrameLike[], nextIndex: number): void
}

export interface RadioArbiterOptions {
  readonly mode: RulesetId
  /** 这一局的 Autoplay 帧（按时间升序，`generateAutoplayFrames` 的产出）。 */
  readonly frames: readonly ReplayFrameLike[]
  /** 真正施加到 ruleset 上的每一次输入（两路都有）：录制。 */
  readonly onApplied?: (action: unknown) => void
  /** 真人输入此刻收不收（暂停、恢复确认门、浮层开着时不收，同录制补丁的闸门）。 */
  readonly shouldAccept?: () => boolean
  readonly onStateChange?: (state: RadioArbiterState) => void
}

/** 一次输入的形状（按模式解释）。`key`：osu! 是 `primary` / `secondary`，taiko、catch 是动作名，mania 是列号。 */
type Shape =
  | { readonly t: 'press'; readonly key: string }
  | { readonly t: 'release'; readonly key: string }
  /** osu! 的合并松开（`'up'`：所有键都松开了）。 */
  | { readonly t: 'releaseAll' }
  /** osu! 光标移动。 */
  | { readonly t: 'move' }
  /** catch 的接盘位置帧。 */
  | { readonly t: 'position' }
  | { readonly t: 'other' }

interface OsuLike {
  kind?: 'down' | 'move' | 'up' | 'actionUp'
  x: number
  y: number
  timeMs: number
  action?: string
}

interface CatchPositionLike {
  action: 'position'
  x: number
  timeMs: number
  glideTo?: { x: number; timeMs: number }
}

function shapeOf(mode: RulesetId, action: unknown): Shape {
  const a = action as Record<string, unknown> | null
  if (a === null || typeof a !== 'object') return { t: 'other' }
  switch (mode) {
    case 'osu': {
      const kind = (a.kind as string | undefined) ?? 'down'
      if (kind === 'move') return { t: 'move' }
      if (kind === 'up') return { t: 'releaseAll' }
      const key = typeof a.action === 'string' ? a.action : 'primary'
      return kind === 'actionUp' ? { t: 'release', key } : { t: 'press', key }
    }
    case 'taiko':
      return a.type === 'release' ? { t: 'release', key: String(a.action) } : { t: 'press', key: String(a.action) }
    case 'catch':
      if (a.action === 'position') return { t: 'position' }
      return a.pressed === true ? { t: 'press', key: String(a.action) } : { t: 'release', key: String(a.action) }
    case 'mania':
      return a.action === 'release' ? { t: 'release', key: String(a.column) } : { t: 'press', key: String(a.column) }
    default:
      return { t: 'other' }
  }
}

/** 一个键的松开事件（osu! 的单键松开带此刻的光标位置，`recordActionUp` 不读它）。 */
function releaseOf(mode: RulesetId, key: string, timeMs: number, cursor: { x: number; y: number }): unknown {
  switch (mode) {
    case 'osu':
      return { kind: 'actionUp', action: key, x: cursor.x, y: cursor.y, timeMs }
    case 'taiko':
      return { type: 'release', action: key, timeMs }
    case 'catch':
      return { action: key, pressed: false, timeMs }
    case 'mania':
      return { column: Number(key), action: 'release', timeMs }
    default:
      return null
  }
}

/** taiko 的自动只敲不按住（生成器只出按下帧），它的按下不算「按着」。 */
const autoPressesHold = (mode: RulesetId): boolean => mode !== 'taiko'

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k

export class RadioArbiter implements RulesetInputPatch {
  readonly originalApplyInput: (action: unknown) => void
  readonly #ruleset: ArbitratedRuleset
  readonly #mode: RulesetId
  readonly #frames: readonly ReplayFrameLike[]
  readonly #onApplied: (action: unknown) => void
  readonly #shouldAccept: () => boolean
  readonly #onStateChange: (state: RadioArbiterState) => void

  #state: RadioArbiterState = 'human'
  #everAuto = false
  /** 已施加、还按着的键 → 归属。 */
  readonly #held = new Map<string, RadioOwner>()
  /** osu!：接手时自动按着、改归真人的键 → 接手的那个真人键（真人松开它时一起松开）。 */
  readonly #linked = new Map<string, string>()
  /** osu!：真人这一轮按下有没有被施加（合并松开 `'up'` 只在它为真、且没有自动的键时施加）。 */
  #humanEpisode = false
  /** osu!：游玩光标还跟着自动的移动帧（切到自动起，到真人第一次移动为止）。 */
  #cursorFollowsAuto = false
  /** osu!：最近一次施加的带位置的输入（光标插值的起点，同 `CursorTrack` 的最后一个采样）。 */
  #lastSample: { x: number; y: number; timeMs: number } = { x: 256, y: 192, timeMs: -Infinity }
  /** catch：自动最近施加的接盘位置帧（停滑动时据它算此刻的位置）；不在滑动为 `null`。 */
  #glide: CatchPositionLike | null = null
  /** 最近一次施加的输入的时刻：切换时刻不早于它（同一帧里真人的按下带的是事件时刻，可能晚于 ruleset 推进到的时刻），施加顺序因此按时间不减（回放要求帧升序）。 */
  #lastAppliedMs = -Infinity
  /** 下一个还没喂的帧。只在自动驱动期间有意义（`engage` 时重定位）。 */
  #cursor = 0
  readonly #timeline: RadioOwnerSpan[] = []
  /** 正在施加的那次输入替谁施加（`#apply` 期间）；不在施加时为 `null`。 */
  #applying: RadioOwner | null = null
  /** #121：施加过的每一次输入（两路都有，按施加顺序）。倒回时截到落点，据它推出 ruleset 在落点认为按着哪些键。 */
  readonly #log: { readonly timeMs: number; readonly action: unknown; readonly source: RadioOwner }[] = []
  /** #121：时间线跳过（`seekTo`）：真人输入不再走「原样转发」的快路（ruleset 认为按着的键与输入层不再一致，要按归属过滤松开）。 */
  #reDerived = false

  constructor(ruleset: ArbitratedRuleset, options: RadioArbiterOptions) {
    this.#ruleset = ruleset
    this.#mode = options.mode
    this.#frames = options.frames
    this.#onApplied = options.onApplied ?? (() => {})
    this.#shouldAccept = options.shouldAccept ?? (() => true)
    this.#onStateChange = options.onStateChange ?? (() => {})
    this.originalApplyInput = ruleset.applyInput.bind(ruleset)
  }

  /** 把 `ruleset.applyInput` 换成裁决入口（同 `patch.ts`：遮蔽原型方法，四条输入管线都打到这里）。 */
  attach(): this {
    this.#ruleset.applyInput = (action: unknown) => {
      if (!this.#shouldAccept()) return
      this.human(action)
    }
    return this
  }

  restore(): void {
    delete (this.#ruleset as { applyInput?: unknown }).applyInput
  }

  get state(): RadioArbiterState {
    return this.#state
  }

  /** 这一局自动有没有接过手（成绩库、偏移建议据此排除这一局）。 */
  get everAuto(): boolean {
    return this.#everAuto
  }

  get timeline(): readonly RadioOwnerSpan[] {
    return this.#timeline
  }

  /** #87 D5：此刻产生的判定算不算自动打的（`JudgementResult.autoAssisted`，在 `LoadBeatmapOptions.tagJudgement` 里问）。
   *  施加输入期间按这次输入的来源（真人接手的那一下是真人，哪怕状态还没从 `auto` 翻过来）；不在施加时（推进时间到期的被动判定）按归属：
   *  自动在手或 hold-out 未完（`auto` / `handingOver`）算自动，宁可少记真人的，不把自动的算进真人段。 */
  judgementAssisted(): boolean {
    if (this.#applying !== null) return this.#applying === 'auto'
    return this.#state !== 'human'
  }

  /** 失败否决：自动手里有输入时（含 hold-out）不会失败。有意偏离官方，见 #87：官方 Autoplay 能失败（`ReplayPlayer.cs:55-59`），这里照编辑器试玩（`EditorPlayer.cs:174`）。 */
  mayFail(): boolean {
    return this.#state === 'human'
  }

  /** 帧循环要不要经这里推进（自动在手、hold-out 未完，或 osu! 光标还跟着自动）。为假时调用方直接 `ruleset.advance`。 */
  driving(): boolean {
    return this.#state !== 'human' || this.#cursorFollowsAuto
  }

  // ---- 切换 ----

  /** 真人 → 自动，切换时刻 `atMs`（ruleset 已经推进到的时刻）。已经在自动（含 hold-out）时不动，返回 `false`。 */
  engage(at: number): boolean {
    if (this.#state === 'auto') return false
    const atMs = Math.max(at, this.#lastAppliedMs)
    const autoHeld = this.#autoHeldAt(atMs)
    let released = false
    for (const [key, owner] of [...this.#held]) {
      if (owner !== 'human') continue
      if (autoHeld.has(key)) {
        this.#held.set(key, 'auto') // 移交：不发事件
      } else {
        this.#apply(releaseOf(this.#mode, key, atMs, this.#lastSample), 'auto')
        this.#held.delete(key)
        released = true
      }
    }
    this.#linked.clear()
    if (this.#mode === 'osu') {
      if (released && this.#held.size === 0) this.#apply({ kind: 'up', x: this.#lastSample.x, y: this.#lastSample.y, timeMs: atMs }, 'auto')
      this.#humanEpisode = false
      this.#cursorFollowsAuto = true
    }
    this.#cursor = this.#upperBound(atMs)
    if (this.#mode === 'catch') this.#resyncCatcher(atMs)
    this.#everAuto = true
    this.#setState('auto', atMs)
    return true
  }

  /** 自动 → 真人，不经按键（F8 再按一次、暂停层关掉自动）：自动不再出新的按下，按着的键照 hold-out 放掉。不在自动时返回 `false`。 */
  disengage(at: number): boolean {
    if (this.#state !== 'auto') return false
    const atMs = Math.max(at, this.#lastAppliedMs)
    this.#feed(atMs)
    if (this.#mode === 'catch') this.#releaseCatchAuto(atMs)
    this.#setState(this.#autoOwnsAny() ? 'handingOver' : 'human', atMs)
    return true
  }

  /** #121：时间线跳到 `targetMs`，调用方已经 `ruleset.seekTo(targetMs)`（见文件头「时间线跳变」）。状态（真人 / 自动）不变，hold-out 在这里结束。 */
  seekTo(targetMs: number): void {
    this.#reDerived = true
    let keep = 0
    let lastMs = -Infinity
    let lastSample: { x: number; y: number; timeMs: number } | null = null
    for (const entry of this.#log) {
      if (entry.timeMs > targetMs) continue
      this.#log[keep++] = entry
      if (entry.timeMs > lastMs) lastMs = entry.timeMs
      if (this.#mode === 'osu') {
        const a = entry.action as OsuLike
        if (a.kind !== 'actionUp') lastSample = { x: a.x, y: a.y, timeMs: a.timeMs }
      }
    }
    this.#log.length = keep
    const rulesetHeld = this.#heldInLog()
    this.#lastAppliedMs = lastMs
    if (this.#mode === 'osu') this.#lastSample = lastSample ?? { x: 256, y: 192, timeMs: -Infinity }
    this.#glide = null
    this.#held.clear()
    this.#linked.clear()
    this.#humanEpisode = false
    this.#cursor = this.#upperBound(targetMs)

    const autoOwns = this.#state === 'auto'
    const owner: RadioOwner = autoOwns ? 'auto' : 'human'
    while (this.#timeline.length > 0 && this.#timeline[this.#timeline.length - 1]!.fromMs > targetMs) this.#timeline.pop()
    if ((this.#timeline[this.#timeline.length - 1]?.owner ?? 'human') !== owner) this.#timeline.push({ fromMs: targetMs, owner })

    const autoHeld = autoOwns ? this.#autoHeldAt(targetMs) : new Set<string>()
    let released = false
    for (const key of rulesetHeld) {
      if (autoHeld.has(key)) {
        this.#held.set(key, 'auto') // 移交：不发事件
        continue
      }
      this.#apply(releaseOf(this.#mode, key, targetMs, this.#lastSample), owner)
      released = true
    }
    if (this.#mode === 'osu' && released && this.#held.size === 0) this.#apply({ kind: 'up', x: this.#lastSample.x, y: this.#lastSample.y, timeMs: targetMs }, owner)
    if (autoOwns && this.#mode === 'catch') this.#resyncCatcher(targetMs)
    if (this.#state === 'handingOver') this.#setState('human', targetMs)
  }

  // ---- 推进 ----

  /** 帧循环（及追帧的每一步，`gameplaySeek.ts` 的 `catchUp`）：把 ≤ `toMs` 的自动帧按各自的时刻喂进去（先推进到那一帧的时刻再施加，同 `ReplayPlayer.advanceTo`），
   *  再把 ruleset 推进到 `toMs`。 */
  advanceTo(toMs: number): void {
    if (this.driving()) this.#feed(toMs)
    this.#lookahead()
    this.#ruleset.advance(toMs)
  }

  #feed(toMs: number): void {
    while (this.driving() && this.#cursor < this.#frames.length && this.#frames[this.#cursor]!.timeMs <= toMs) {
      const frame = this.#frames[this.#cursor]!
      this.#lookahead()
      this.#ruleset.advance(frame.timeMs)
      this.#cursor++
      this.#autoFrame(frame.action)
    }
  }

  #lookahead(): void {
    if (this.#cursorFollowsAuto) this.#ruleset.setReplayLookahead?.(this.#frames, this.#cursor)
  }

  #autoFrame(action: unknown): void {
    const shape = shapeOf(this.#mode, action)
    const auto = this.#state === 'auto'
    switch (shape.t) {
      case 'press':
        if (auto) {
          this.#apply(action, 'auto')
          if (autoPressesHold(this.#mode)) this.#held.set(shape.key, 'auto')
        } else if (this.#cursorFollowsAuto) this.#applyAutoMove(action)
        break
      case 'release':
        if (this.#held.get(shape.key) === 'auto') {
          this.#apply(action, 'auto')
          this.#held.delete(shape.key)
        }
        break
      case 'releaseAll': {
        const autoKeys = this.#autoKeys()
        if (autoKeys.length > 0) {
          const othersHeld = this.#held.size > autoKeys.length
          if (othersHeld) for (const key of autoKeys) this.#apply(releaseOf('osu', key, (action as OsuLike).timeMs, action as OsuLike), 'auto')
          else this.#apply(action, 'auto')
          for (const key of autoKeys) this.#held.delete(key)
        } else if (this.#cursorFollowsAuto) this.#applyAutoMove(action)
        break
      }
      case 'move':
        if (this.#cursorFollowsAuto) this.#apply(action, 'auto')
        break
      case 'position':
        if (auto) {
          this.#apply(action, 'auto')
          const p = action as CatchPositionLike
          this.#glide = p.glideTo ? p : null
        }
        break
      case 'other':
        if (auto) this.#apply(action, 'auto')
        break
    }
    if (this.#state === 'handingOver' && !this.#autoOwnsAny()) this.#setState('human', null)
  }

  /** osu!：自动的按下 / 松开帧不再施加时，它的位置仍是光标路径上的一点（光标跟着自动直到真人动鼠标）。 */
  #applyAutoMove(action: unknown): void {
    const a = action as OsuLike
    this.#apply({ kind: 'move', x: a.x, y: a.y, timeMs: a.timeMs }, 'auto')
  }

  // ---- 真人输入 ----

  /** 真人的一次输入（已过 `shouldAccept`）。 */
  human(action: unknown): void {
    const shape = shapeOf(this.#mode, action)
    // 从没切到自动：原样转发，只记账（与录制补丁逐次相同）。时间线跳过之后不走这条（见 `#reDerived`）。
    if (!this.#everAuto && !this.#reDerived) {
      this.#bookkeepHuman(shape)
      this.#apply(action, 'human')
      return
    }
    switch (shape.t) {
      case 'move':
        if (this.#state === 'auto') return
        if (this.#cursorFollowsAuto) this.#stopFollowing()
        this.#apply(action, 'human')
        return
      case 'position':
        if (this.#state !== 'auto') this.#apply(action, 'human')
        return
      case 'press':
        this.#humanPress(shape.key, action)
        return
      case 'release':
        this.#humanRelease(shape.key, action)
        return
      case 'releaseAll':
        this.#humanReleaseAll(action)
        return
      case 'other':
        if (this.#state !== 'auto') this.#apply(action, 'human')
        return
    }
  }

  #bookkeepHuman(shape: Shape): void {
    if (shape.t === 'press') {
      this.#held.set(shape.key, 'human')
      if (this.#mode === 'osu') this.#humanEpisode = true
    } else if (shape.t === 'release') this.#held.delete(shape.key)
    else if (shape.t === 'releaseAll') {
      this.#held.clear()
      this.#humanEpisode = false
    }
  }

  #humanPress(key: string, action: unknown): void {
    const timeMs = (action as { timeMs: number }).timeMs
    // 先把这一刻之前排着的自动帧喂完，再决定归属（隐藏标签页回来、帧循环落后时尤其要紧）。
    if (this.driving()) this.#feed(timeMs)
    const press = this.#mode === 'osu' && this.#cursorFollowsAuto ? this.#atAutoCursor(action as OsuLike) : action
    if (this.#state === 'human') {
      this.#apply(press, 'human')
      this.#held.set(key, 'human')
      if (this.#mode === 'osu') this.#humanEpisode = true
      return
    }
    // 接手（自动在打，或 hold-out 中再按一下）。
    switch (this.#mode) {
      case 'osu':
        // 按的正是自动按着的那个键（滑条中段）：移交，不再发一次按下（ruleset 里这个键本来就按着）。
        if (this.#held.get(key) !== 'auto') this.#apply(press, 'human')
        for (const k of this.#autoKeys()) {
          this.#held.set(k, 'human')
          if (k !== key) this.#linked.set(k, key)
        }
        this.#held.set(key, 'human')
        this.#humanEpisode = true
        break
      case 'catch':
        this.#releaseCatchAuto(timeMs)
        this.#apply(action, 'human')
        this.#held.set(key, 'human')
        break
      case 'mania':
        if (this.#held.get(key) === 'auto') this.#held.set(key, 'human') // 长条中段：移交，不发事件
        else {
          this.#apply(action, 'human')
          this.#held.set(key, 'human')
        }
        break
      default:
        this.#apply(action, 'human')
        this.#held.set(key, 'human')
        break
    }
    if (this.#state === 'auto') this.#setState(this.#autoOwnsAny() ? 'handingOver' : 'human', timeMs)
    else if (!this.#autoOwnsAny()) this.#setState('human', null)
  }

  #humanRelease(key: string, action: unknown): void {
    if (this.#held.get(key) !== 'human') return // 不是真人的键（切换之前按着的、已移交的）：吞掉
    this.#apply(action, 'human')
    this.#held.delete(key)
    for (const [k, to] of [...this.#linked]) {
      if (to !== key) continue
      this.#linked.delete(k)
      if (this.#held.get(k) !== 'human') continue
      this.#apply(releaseOf(this.#mode, k, (action as { timeMs: number }).timeMs, this.#lastSample), 'human')
      this.#held.delete(k)
    }
  }

  #humanReleaseAll(action: unknown): void {
    if (!this.#humanEpisode) return
    this.#humanEpisode = false
    const humanKeys = [...this.#held].filter(([, owner]) => owner === 'human').map(([k]) => k)
    const up = this.#cursorFollowsAuto ? this.#atAutoCursor(action as OsuLike) : action
    if (this.#autoOwnsAny()) {
      for (const key of humanKeys) this.#apply(releaseOf('osu', key, (action as OsuLike).timeMs, this.#lastSample), 'human')
    } else this.#apply(up, 'human')
    for (const key of humanKeys) this.#held.delete(key)
    this.#linked.clear()
  }

  // ---- 内部 ----

  /** 施加一次输入。`source`：这次输入替谁施加（自动的帧、切换时替真人补的松开算自动）；施加期间产生的判定据此打 `autoAssisted`（`judgementAssisted`）。 */
  #apply(action: unknown, source: RadioOwner): void {
    if (action === null) return
    const t = (action as { timeMs?: unknown }).timeMs
    if (typeof t === 'number' && t > this.#lastAppliedMs) this.#lastAppliedMs = t
    if (this.#mode === 'osu') {
      const a = action as OsuLike
      if (a.kind !== 'actionUp') this.#lastSample = { x: a.x, y: a.y, timeMs: a.timeMs }
    }
    this.#log.push({ timeMs: typeof t === 'number' ? t : this.#lastAppliedMs, action, source })
    const outer = this.#applying
    this.#applying = source
    try {
      this.originalApplyInput(action)
    } finally {
      this.#applying = outer
    }
    this.#onApplied(action)
  }

  #setState(state: RadioArbiterState, atMs: number | null): void {
    if (state === this.#state) return
    const ownerBefore: RadioOwner = this.#state === 'auto' ? 'auto' : 'human'
    this.#state = state
    const owner: RadioOwner = state === 'auto' ? 'auto' : 'human'
    if (atMs !== null && owner !== ownerBefore) this.#timeline.push({ fromMs: atMs, owner })
    this.#onStateChange(state)
  }

  #autoKeys(): string[] {
    return [...this.#held].filter(([, owner]) => owner === 'auto').map(([k]) => k)
  }

  #autoOwnsAny(): boolean {
    for (const owner of this.#held.values()) if (owner === 'auto') return true
    return false
  }

  /** 第一个时刻 > `atMs` 的帧。 */
  #upperBound(atMs: number): number {
    let lo = 0
    let hi = this.#frames.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.#frames[mid]!.timeMs <= atMs) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** #121：施加记录推出的、ruleset 此刻认为按着的键（taiko 的自动只敲不按住，它的按下不算）。 */
  #heldInLog(): Set<string> {
    const held = new Set<string>()
    for (const entry of this.#log) {
      const shape = shapeOf(this.#mode, entry.action)
      if (shape.t === 'press') {
        if (entry.source === 'human' || autoPressesHold(this.#mode)) held.add(shape.key)
      } else if (shape.t === 'release') held.delete(shape.key)
      else if (shape.t === 'releaseAll') held.clear()
    }
    return held
  }

  /** 自动在 `atMs` 时按着哪些键（≤ `atMs` 的帧依次施加的结果）。 */
  #autoHeldAt(atMs: number): Set<string> {
    const held = new Set<string>()
    if (!autoPressesHold(this.#mode)) return held
    for (const frame of this.#frames) {
      if (frame.timeMs > atMs) break
      const shape = shapeOf(this.#mode, frame.action)
      if (shape.t === 'press') held.add(shape.key)
      else if (shape.t === 'release') held.delete(shape.key)
      else if (shape.t === 'releaseAll') held.clear()
    }
    return held
  }

  #stopFollowing(): void {
    this.#cursorFollowsAuto = false
    this.#ruleset.setReplayLookahead?.([], 0)
  }

  /** osu!：游玩光标此刻的位置（最后一个已施加的采样与下一帧之间插值，同 `CursorTrack.positionAt` 带 lookahead 时）。 */
  #autoCursorAt(timeMs: number): { x: number; y: number } {
    const last = this.#lastSample
    for (let i = this.#cursor; i < this.#frames.length; i++) {
      const next = this.#frames[i]!.action as OsuLike
      if (next.kind === 'actionUp') continue
      if (next.timeMs <= last.timeMs || !Number.isFinite(last.timeMs)) return Number.isFinite(last.timeMs) ? { x: last.x, y: last.y } : { x: next.x, y: next.y }
      const k = Math.min(1, Math.max(0, (timeMs - last.timeMs) / (next.timeMs - last.timeMs)))
      return { x: lerp(last.x, next.x, k), y: lerp(last.y, next.y, k) }
    }
    return { x: last.x, y: last.y }
  }

  #atAutoCursor(action: OsuLike): OsuLike {
    const at = this.#autoCursorAt(action.timeMs)
    return { ...action, x: at.x, y: at.y }
  }

  /** catch：切到自动时，接盘立刻接上自动此刻的位置与滑动（不等下一个位置帧才瞬移）。 */
  #resyncCatcher(atMs: number): void {
    let prev: CatchPositionLike | null = null
    for (let i = this.#cursor - 1; i >= 0; i--) {
      const a = this.#frames[i]!.action as CatchPositionLike
      if (a.action === 'position') {
        prev = a
        break
      }
    }
    if (prev === null) return
    const x = catcherXAt(prev, atMs)
    const resync: CatchPositionLike = prev.glideTo && prev.glideTo.timeMs > atMs ? { action: 'position', x, timeMs: atMs, glideTo: prev.glideTo } : { action: 'position', x, timeMs: atMs }
    this.#apply(resync, 'auto')
    this.#glide = resync.glideTo ? resync : null
  }

  /** catch：自动交出手时，它按着的键当场松开，接盘停在此刻的位置（不再滑向下一帧）。 */
  #releaseCatchAuto(atMs: number): void {
    for (const key of this.#autoKeys()) {
      this.#apply(releaseOf('catch', key, atMs, this.#lastSample), 'auto')
      this.#held.delete(key)
    }
    if (this.#glide !== null) {
      this.#apply({ action: 'position', x: catcherXAt(this.#glide, atMs), timeMs: atMs }, 'auto')
      this.#glide = null
    }
  }
}

/** catch 位置帧在 `atMs` 时的接盘位置（同 `CatchRuleset` 的 `glideXAt`：两帧之间线性插值，夹在两端）。 */
function catcherXAt(frame: CatchPositionLike, atMs: number): number {
  const g = frame.glideTo
  if (!g || g.timeMs <= frame.timeMs) return frame.x
  const k = Math.min(1, Math.max(0, (atMs - frame.timeMs) / (g.timeMs - frame.timeMs)))
  return lerp(frame.x, g.x, k)
}

/** 装上：`ruleset.applyInput` 从此经裁决。 */
export function attachRadioArbiter(ruleset: ArbitratedRuleset, options: RadioArbiterOptions): RadioArbiter {
  return new RadioArbiter(ruleset, options).attach()
}
