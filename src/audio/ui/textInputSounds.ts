// 44 段 E：文本框的打字反馈（rules.md C5）。官方 `OsuTextBox`（`pinned-b11b274d`，`osu.Game/Graphics/UserInterface/OsuTextBox.cs`）与框架 `TextBox`
// （`pinned-framework-2026.629.0`，`osu.Framework/Graphics/UserInterface/TextBox.cs`）：
//   · `OsuTextBox.cs:97-112` 载入反馈样本（加字符 4 个随机、大写 / 删除 / 确认 / 无效 / 移动光标 / 选字符 / 选词 / 全选 / 取消选择各一个）；
//   · `OsuTextBox.cs:120-193` 各事件挑哪一类；`:301-318` `PlayFeedbackSample`：**每个文本框自己**的 `Time.Current < last + 15` 不播（被吞的不更新时间戳）、
//     音高 `0.98 + [0, 0.04)`，选字符再加 `选中占比 × 0.15`；
//   · 框架 `TextBox.cs`：只有「打出来的字」触发 `OnUserTextAdded`（`:1531`），粘贴走 `InsertString`（`:923`），不触发，所以粘贴无声；
//     光标移动只在位置真的变了时触发 `OnCaretMoved`（`:770-776`），选区变化只在边界真的变了时触发（`:1029-1037`），
//     `MoveCursorBy` 先 `OnCaretMoved` 再 `onTextDeselected`（`:548-555`，两声同一帧，后者被 15 ms 节流吞掉）；
//     Shift+Home / End 是「选到行首尾」= All 类型（`:412-422`）；双击选词（`:1350-1382`）、三击全选（`:1401-1419`）、鼠标按下收起选区触发取消选择（`:1421-1430`）、拖动扩选（`:1300-1346`）。
// 抓键反馈在 `KeyBindingRow.cs:246-248,360-367`：抓键时每次按下（非重复）随机播 4 个 key-press 之一，音高 1，没有节流。
//
// 本站设置页的文本框没有长度上限也没有字符限制，官方的「无效输入」（`NotifyInputError`）没有触发条件，不做。
//
// 分两层：纯规则（`classifyInput` / `classifyKey` / `selectionOutcome` / `feedbackSample` / `feedbackPitch`，单测直接断言）；
// `TextFeedback`（每个框自己的节流，输出走 hub）；外加挂到 `<input>` / `<textarea>` 上的 Svelte action `textInputSounds`。

import type { UiSampleId } from './uiSamples.ts'
import type { UiSoundHub } from './uiSoundHub.ts'
import { uiSounds } from './uiSounds.ts'

/** `Time.Current < sampleLastPlaybackTime + 15` 时返回（`OsuTextBox.cs:303`）：够 15 ms（含等号）才播。 */
export const TEXT_FEEDBACK_DEBOUNCE_MS = 15
/** 音高 = `0.98 + RNG.NextDouble(0.04)`（`OsuTextBox.cs:305`）。 */
export const TEXT_FEEDBACK_PITCH_BASE = 0.98
export const TEXT_FEEDBACK_PITCH_RANGE = 0.04
/** 选字符时再加 `选中长度 / max(1, 文本长度) × 0.15`（`OsuTextBox.cs:307-308`）。 */
export const SELECT_CHAR_PITCH_FACTOR = 0.15

export type TextFeedbackKind = 'add' | 'addCaps' | 'remove' | 'confirm' | 'caretMove' | 'selectChar' | 'selectWord' | 'selectAll' | 'deselect'

const KEY_PRESS_SAMPLES = ['keyPress1', 'keyPress2', 'keyPress3', 'keyPress4'] as const satisfies readonly UiSampleId[]

const SINGLE_SAMPLES = {
  addCaps: 'keyCaps',
  remove: 'keyDelete',
  confirm: 'keyConfirm',
  caretMove: 'keyMove',
  selectChar: 'keySelectChar',
  selectWord: 'keySelectWord',
  selectAll: 'keySelectAll',
  deselect: 'keyDeselect',
} as const satisfies Record<Exclude<TextFeedbackKind, 'add'>, UiSampleId>

/** 抓键时的按键音：`keypressSamples[RNG.Next(0, 4)]`（`KeyBindingRow.cs:366`）。 */
export function randomKeyPressSample(rng: () => number): UiSampleId {
  return KEY_PRESS_SAMPLES[Math.min(KEY_PRESS_SAMPLES.length - 1, Math.floor(rng() * KEY_PRESS_SAMPLES.length))]!
}

/** 反馈类型 → 样本。加字符是 4 个样本里随机取一个（`getSampleChannel`，`OsuTextBox.cs:295-299`），其余各一个。 */
export function feedbackSample(kind: TextFeedbackKind, rng: () => number): UiSampleId {
  return kind === 'add' ? randomKeyPressSample(rng) : SINGLE_SAMPLES[kind]
}

/** 官方 `PlayFeedbackSample` 的音高（`OsuTextBox.cs:305-310`）。 */
export function feedbackPitch(kind: TextFeedbackKind, rng: () => number, selectedLength: number, textLength: number): number {
  let pitch = TEXT_FEEDBACK_PITCH_BASE + rng() * TEXT_FEEDBACK_PITCH_RANGE
  if (kind === 'selectChar') pitch += (selectedLength / Math.max(1, textLength)) * SELECT_CHAR_PITCH_FACTOR
  return pitch
}

// ---- 输入（`input` 事件）----

export interface InputInfo {
  /** DOM `InputEvent.inputType`。 */
  readonly inputType: string
  /** DOM `InputEvent.data`。 */
  readonly data: string | null
  readonly isComposing: boolean
  /** 输入法组合中、上一次读到的组合串（不在组合中为空串）。 */
  readonly previousComposition: string
}

/**
 * 一次 `input` 事件该响什么。
 * 打出来的字（`insertText`）：有大写走 caps（`char.IsUpper`，`OsuTextBox.cs:130`），否则 key-press；选中了文字再打字时框架自己删选区、只触发加字符，所以也是 add。
 * 粘贴、拖放（`insertFromPaste` 等）：官方走 `InsertString`，不触发 `OnUserTextAdded`，无声。删除（含剪切）：`OnUserTextRemoved`（`:136-141`）。
 * 输入法组合中（`OnImeComposition`，`:158-192`）：浏览器不给「增删了几个字」，按组合串的变化近似——变空或只是被删短 → 删除，其余 → 加字符。
 */
export function classifyInput(info: InputInfo): TextFeedbackKind | null {
  if (info.inputType.startsWith('delete')) return 'remove'
  if (info.inputType === 'insertCompositionText' || info.isComposing) {
    const data = info.data ?? ''
    if (data === info.previousComposition) return null
    if (data === '' || (data.length < info.previousComposition.length && info.previousComposition.startsWith(data))) return 'remove'
    return 'add'
  }
  if (info.inputType === 'insertText') return /\p{Lu}/u.test(info.data ?? '') ? 'addCaps' : 'add'
  return null
}

// ---- 选区（光标移动、扩选、取消选择）----

export interface SelectionBounds {
  readonly start: number
  readonly end: number
  readonly direction: 'forward' | 'backward' | 'none'
}

const hasSelection = (b: SelectionBounds): boolean => b.start !== b.end
const sameBounds = (a: SelectionBounds, b: SelectionBounds): boolean => a.start === b.start && a.end === b.end && a.direction === b.direction
/** 官方 `selectionEnd` 是光标所在的那一端。 */
const caretOf = (b: SelectionBounds): number => (b.direction === 'backward' ? b.start : b.end)

/** 触发选区变化的动作：`move` 是不扩选的移动；`expand*` 是 Shift 扩选（Character / Word / Line = 官方 All）；其余是鼠标。 */
export type SelectionTrigger = 'move' | 'expandChar' | 'expandWord' | 'expandLine' | 'selectAll' | 'doubleClick' | 'tripleClick' | 'mouseDown' | 'drag'

export interface SelectionOutcome {
  readonly kind: TextFeedbackKind | null
  /** 官方 `OsuTextBox.selectionStarted`（`OsuTextBox.cs:41,181,185`）：选区变化播过之后为真，取消选择之后复位。 */
  readonly selectionStarted: boolean
}

type SelectionType = 'char' | 'word' | 'all'

/** 框架 `onTextSelectionChanged` + `OsuTextBox.OnTextSelectionChanged` / `OnTextDeselected`（`TextBox.cs:1029-1048`、`OsuTextBox.cs:164-186`）。 */
function fromSelectionChange(type: SelectionType, before: SelectionBounds, after: SelectionBounds, started: boolean): SelectionOutcome {
  if (sameBounds(before, after)) return { kind: null, selectionStarted: started }
  if (hasSelection(after)) {
    // 选词：选择已经开始就改播选字符（`OsuTextBox.cs:172-173`）。
    const kind: TextFeedbackKind = type === 'char' ? 'selectChar' : type === 'all' ? 'selectAll' : started ? 'selectChar' : 'selectWord'
    return { kind, selectionStarted: true }
  }
  return deselected(before, started)
}

/** 框架 `onTextDeselected` + `OsuTextBox.OnTextDeselected`：原来有选区才触发；没开始过选择不播；播了就复位。 */
function deselected(before: SelectionBounds, started: boolean): SelectionOutcome {
  if (!hasSelection(before) || !started) return { kind: null, selectionStarted: started }
  return { kind: 'deselect', selectionStarted: false }
}

/**
 * 一次选区相关动作之后该响什么（`before` / `after` 是动作前后的选区边界）。
 * 不扩选的移动（`MoveCursorBy`，`TextBox.cs:548-555`）：光标位置真的变了先响移动（`OnCaretMoved(false)`）；原来有选区时再触发取消选择，
 * 它与移动同一帧，被 15 ms 节流吞掉，所以只有位置没变（例如已在选区左缘再按左）时取消选择才响得出来。
 */
export function selectionOutcome(trigger: SelectionTrigger, before: SelectionBounds, after: SelectionBounds, started: boolean): SelectionOutcome {
  switch (trigger) {
    case 'move': {
      const deselect = deselected(before, started)
      const moved = caretOf(after) !== caretOf(before)
      return { kind: moved ? 'caretMove' : deselect.kind, selectionStarted: hasSelection(before) && started ? false : started }
    }
    case 'expandChar':
    case 'drag':
      return fromSelectionChange('char', before, after, started)
    case 'expandWord':
    case 'doubleClick':
      return fromSelectionChange('word', before, after, started)
    case 'expandLine':
    case 'selectAll':
    case 'tripleClick':
      return fromSelectionChange('all', before, after, started)
    case 'mouseDown':
      return sameBounds(before, after) ? { kind: null, selectionStarted: started } : deselected(before, started)
  }
}

export interface KeyInfo {
  readonly key: string
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly altKey: boolean
  readonly repeat: boolean
  readonly isComposing: boolean
  /** 多行文本框里回车是换行，不是提交。 */
  readonly multiline: boolean
  /** 缺省真。搜索框为假：官方 `SearchTextBox` 的 `AllowCommit => false`（`SearchTextBox.cs:13`），回车不进 `Commit()`（`:51-63`）。 */
  readonly allowCommit?: boolean
}

export type KeyAction = { readonly type: 'confirm' } | { readonly type: 'selection'; readonly trigger: SelectionTrigger } | null

const MOVE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

/**
 * 一次 `keydown` 属于什么：回车提交（`Commit()` 要求非重复、没按 Alt，`TextBox.cs:1215-1226`；`OnTextCommitted`，`OsuTextBox.cs:144-149`；搜索框不提交，`SearchTextBox.cs:13,51-63`）；
 * Ctrl+A 全选（`TextBox.cs:305-308`）；方向键 / Home / End：不扩选是移动，Shift 扩选，Ctrl 把字符变成词，Home / End 是「行」= All（`TextBox.cs:386-423`）。
 * 输入法组合中键盘都归输入法（`ImeCompositionActive`，`:1203-1206`）。
 */
export function classifyKey(info: KeyInfo): KeyAction {
  if (info.isComposing) return null
  const accel = info.ctrlKey || info.metaKey
  if (info.key === 'Enter') return info.multiline || info.repeat || info.altKey || info.allowCommit === false ? null : { type: 'confirm' }
  if (accel && !info.shiftKey && info.key.toLowerCase() === 'a') return { type: 'selection', trigger: 'selectAll' }
  if (!MOVE_KEYS.has(info.key)) return null
  const line = info.key === 'Home' || info.key === 'End'
  if (!info.shiftKey) return { type: 'selection', trigger: 'move' }
  return { type: 'selection', trigger: line ? 'expandLine' : accel ? 'expandWord' : 'expandChar' }
}

// ---- 播放 ----

export interface FeedbackContext {
  /** 选中的字符数（`SelectedText.Length`）。 */
  readonly selectedLength: number
  /** 文本总长（`Text.Length`）。 */
  readonly textLength: number
}

/** 一个文本框的反馈播放器：自己的 15 ms 时间戳（官方 `sampleLastPlaybackTime` 是 `OsuTextBox` 的实例字段）。 */
export class TextFeedback {
  readonly #hub: UiSoundHub
  readonly #tag: string
  readonly #gate: { attempt(): boolean }

  constructor(hub: UiSoundHub, tag = '') {
    this.#hub = hub
    this.#tag = tag
    this.#gate = hub.gate(TEXT_FEEDBACK_DEBOUNCE_MS, true)
  }

  fire(kind: TextFeedbackKind, context: FeedbackContext): void {
    if (!this.#gate.attempt()) return
    const rng = (): number => this.#hub.random()
    this.#hub.play({ sample: feedbackSample(kind, rng), pitch: feedbackPitch(kind, rng, context.selectedLength, context.textLength), tag: this.#tag })
  }
}

export interface TextInputSoundParams {
  /** 触发日志里的来源标记；缺省取元素的 `data-testid`。 */
  tag?: string
  /** 回车是否提交（官方 `AllowCommit`）。搜索框传假：官方 `SearchTextBox.cs:13` 置假，`:51-63` 回车只做输入法收尾，所以回车不响确认音；缺省真。 */
  allowCommit?: boolean
}

type TextNode = HTMLInputElement | HTMLTextAreaElement

const boundsOf = (node: TextNode): SelectionBounds => ({ start: node.selectionStart ?? 0, end: node.selectionEnd ?? 0, direction: node.selectionDirection ?? 'none' })

/**
 * 挂到 `<input>` / `<textarea>` 上：`use:textInputSounds`。事件来源：`input`（加 / 删字符、输入法组合）、`compositionend`（组合结束 = 确认，`OnImeResult`，`OsuTextBox.cs:194-209`）、
 * `keydown`（提交与选区类按键）、`pointerdown`（按下 / 双击 / 三击）与拖动（鼠标选区）。选区在按键 / 鼠标的默认动作之后才变，所以像官方的 `Schedule` 一样延后一拍再读。
 */
export function textInputSounds(node: TextNode, params?: TextInputSoundParams): { destroy(): void } {
  const feedback = new TextFeedback(uiSounds, params?.tag ?? node.dataset.testid ?? '')
  const allowCommit = params?.allowCommit ?? true
  let selectionStarted = false
  let composition = ''
  let dragBase: SelectionBounds | null = null
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const later = (fn: () => void): void => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      fn()
    }, 0)
    timers.add(timer)
  }
  const context = (): FeedbackContext => ({ selectedLength: Math.max(0, (node.selectionEnd ?? 0) - (node.selectionStart ?? 0)), textLength: node.value.length })
  const fire = (kind: TextFeedbackKind): void => feedback.fire(kind, context())
  /** 读动作之后的选区，算该响什么，响，并把选择状态与基准边界更新。 */
  const settleSelection = (trigger: SelectionTrigger, before: SelectionBounds): void =>
    later(() => {
      const after = boundsOf(node)
      const outcome = selectionOutcome(trigger, before, after, selectionStarted)
      selectionStarted = outcome.selectionStarted
      if (dragBase) dragBase = after
      if (outcome.kind) fire(outcome.kind)
    })

  const onInput = (event: Event): void => {
    const e = event as InputEvent
    const composing = e.isComposing ?? false
    const kind = classifyInput({ inputType: e.inputType ?? '', data: e.data ?? null, isComposing: composing, previousComposition: composition })
    composition = composing ? (e.data ?? '') : ''
    if (kind) later(() => fire(kind))
  }
  const onCompositionEnd = (): void => {
    composition = ''
    later(() => fire('confirm'))
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    const action = classifyKey({
      key: event.key,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      repeat: event.repeat,
      isComposing: event.isComposing,
      multiline: node instanceof HTMLTextAreaElement,
      allowCommit,
    })
    if (!action) return
    // 回车的确认音不延后：提交之后收起弹层会卸载本元素，`destroy()` 会清掉还没跑的延后回调；官方 `OnTextCommitted`（`OsuTextBox.cs:144-149`）在同一次按键里播。
    if (action.type === 'confirm') fire('confirm')
    else settleSelection(action.trigger, boundsOf(node))
  }
  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return
    // 双击选词（`TextBox.cs:1350-1382`）、三击全选（`:1407-1419`）；其余按下把选区收成点击处（`:1421-1430`）。浏览器在第 2、3 次按下时就做了选词 / 全选。
    settleSelection(event.detail >= 3 ? 'tripleClick' : event.detail === 2 ? 'doubleClick' : 'mouseDown', boundsOf(node))
    dragBase = boundsOf(node)
    window.addEventListener('pointermove', onDragMove)
    window.addEventListener('pointerup', onPointerUp)
  }
  const onDragMove = (): void => {
    if (dragBase) settleSelection('drag', dragBase)
  }
  const onPointerUp = (): void => {
    dragBase = null
    window.removeEventListener('pointermove', onDragMove)
    window.removeEventListener('pointerup', onPointerUp)
  }

  // 联合类型上的 `addEventListener` 重载推不出 `KeyboardEvent` / `PointerEvent`，按 `HTMLElement` 挂。
  const target: HTMLElement = node
  node.addEventListener('input', onInput)
  node.addEventListener('compositionend', onCompositionEnd)
  target.addEventListener('keydown', onKeyDown)
  target.addEventListener('pointerdown', onPointerDown)
  return {
    destroy() {
      node.removeEventListener('input', onInput)
      node.removeEventListener('compositionend', onCompositionEnd)
      target.removeEventListener('keydown', onKeyDown)
      target.removeEventListener('pointerdown', onPointerDown)
      onPointerUp()
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
  }
}
