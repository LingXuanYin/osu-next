// 44 段 E：文本框打字反馈（C5，官方 `OsuTextBox.cs:97-112,120-193,301-318` 与框架 `TextBox.cs`）的规则单测。期望值取官方常量与分支，不重算实现里的公式。
// 抓键反馈（`KeyBindingRow.cs:246-248,360-367`）一并在这里。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from './uiSoundHub.ts'
import {
  TEXT_FEEDBACK_DEBOUNCE_MS,
  TextFeedback,
  classifyInput,
  classifyKey,
  feedbackPitch,
  feedbackSample,
  randomKeyPressSample,
  selectionOutcome,
  type KeyInfo,
  type SelectionBounds,
} from './textInputSounds.ts'

class FakeOutput implements UiSoundOutput {
  played: ResolvedUiSound[] = []
  canPlay(): boolean {
    return true
  }
  play(req: ResolvedUiSound): void {
    this.played.push(req)
  }
  startLoop(): UiLoopVoice {
    return { setVolume: () => undefined, stop: () => undefined }
  }
}

function makeHub(rng: () => number = () => 0.5) {
  const clock = { now: 1000 }
  const hub = new UiSoundHub(new FakeOutput(), () => clock.now, rng)
  return { hub, clock }
}

const input = (inputType: string, data: string | null, extra: { isComposing?: boolean; previousComposition?: string } = {}) => ({
  inputType,
  data,
  isComposing: false,
  previousComposition: '',
  ...extra,
})

test('常量：每个文本框自己的节流 15 ms（OsuTextBox.cs:303 `Time.Current < last + 15`）', () => {
  assert.equal(TEXT_FEEDBACK_DEBOUNCE_MS, 15)
})

test('加字符：有大写走 caps 样本，否则 4 个 key-press 样本里随机取一个（OsuTextBox.cs:130-133、:298）', () => {
  assert.equal(classifyInput(input('insertText', 'a')), 'add')
  assert.equal(classifyInput(input('insertText', 'aB')), 'addCaps')
  assert.equal(feedbackSample('addCaps', () => 0.9), 'keyCaps')
  const picks = [0, 0.26, 0.51, 0.99].map((r) => feedbackSample('add', () => r))
  assert.deepEqual(picks, ['keyPress1', 'keyPress2', 'keyPress3', 'keyPress4'])
})

test('粘贴与拖放走框架 InsertString、不触发 OnUserTextAdded（TextBox.cs:923,1531）：无声；删除（含剪切）走 OnUserTextRemoved（:578）：响删除', () => {
  assert.equal(classifyInput(input('insertFromPaste', 'xyz')), null)
  assert.equal(classifyInput(input('insertFromDrop', 'xyz')), null)
  for (const inputType of ['deleteContentBackward', 'deleteContentForward', 'deleteWordBackward', 'deleteByCut']) {
    assert.equal(classifyInput(input(inputType, null)), 'remove', inputType)
  }
})

test('选中了文字再打字：框架 insertString 自己删掉选区、只触发加字符（TextBox.cs:932-960），所以响 add', () => {
  assert.equal(classifyInput(input('insertText', 'a')), 'add')
})

test('输入法组合（OnImeComposition :158-192 的近似）：变空或被删短 → remove；变长或换了候选 → add；没变不响；其它输入类型不响', () => {
  assert.equal(classifyInput(input('insertCompositionText', 'ni', { isComposing: true, previousComposition: 'n' })), 'add')
  assert.equal(classifyInput(input('insertCompositionText', 'n', { isComposing: true, previousComposition: 'ni' })), 'remove')
  assert.equal(classifyInput(input('insertCompositionText', '', { isComposing: true, previousComposition: 'ni' })), 'remove')
  assert.equal(classifyInput(input('insertCompositionText', '你', { isComposing: true, previousComposition: 'ni' })), 'add')
  assert.equal(classifyInput(input('insertCompositionText', 'ni', { isComposing: true, previousComposition: 'ni' })), null)
  assert.equal(classifyInput(input('historyUndo', null)), null)
})

const key = (k: string, extra: Partial<KeyInfo> = {}): KeyInfo => ({
  key: k,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
  multiline: false,
  ...extra,
})

test('回车 → 提交 confirm（OnTextCommitted OsuTextBox.cs:144-149）；重复按、按着 Alt（TextBox.cs:1215-1226）、输入法组合中、多行框里（换行）都不算', () => {
  assert.deepEqual(classifyKey(key('Enter')), { type: 'confirm' })
  assert.equal(classifyKey(key('Enter', { repeat: true })), null)
  assert.equal(classifyKey(key('Enter', { altKey: true })), null)
  assert.equal(classifyKey(key('Enter', { isComposing: true })), null)
  assert.equal(classifyKey(key('Enter', { multiline: true })), null)
})

test('搜索框回车不提交（官方 SearchTextBox.cs:13 AllowCommit => false，:51-63 回车只做输入法收尾、不进 Commit()）：allowCommit 为假时回车不响 confirm；真或缺省照常', () => {
  assert.equal(classifyKey(key('Enter', { allowCommit: false })), null)
  assert.deepEqual(classifyKey(key('Enter', { allowCommit: true })), { type: 'confirm' })
  assert.deepEqual(classifyKey(key('Enter')), { type: 'confirm' })
})

test('方向键 / Home / End：不扩选 → move；Shift → 扩选字符；Ctrl+Shift+方向键 → 扩选词；Shift+Home/End → 扩选到行首尾（官方 All 类型，TextBox.cs:412-422）；Ctrl+A → 全选', () => {
  const sel = (trigger: string) => ({ type: 'selection', trigger })
  for (const k of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) assert.deepEqual(classifyKey(key(k)), sel('move'), k)
  assert.deepEqual(classifyKey(key('ArrowLeft', { ctrlKey: true })), sel('move'))
  assert.deepEqual(classifyKey(key('ArrowRight', { shiftKey: true })), sel('expandChar'))
  assert.deepEqual(classifyKey(key('ArrowRight', { shiftKey: true, ctrlKey: true })), sel('expandWord'))
  assert.deepEqual(classifyKey(key('Home', { shiftKey: true })), sel('expandLine'))
  assert.deepEqual(classifyKey(key('End', { shiftKey: true, ctrlKey: true })), sel('expandLine'))
  assert.deepEqual(classifyKey(key('a', { ctrlKey: true })), sel('selectAll'))
  assert.deepEqual(classifyKey(key('A', { metaKey: true })), sel('selectAll'))
  assert.equal(classifyKey(key('a')), null)
  assert.equal(classifyKey(key('ArrowLeft', { isComposing: true })), null)
})

const at = (start: number, end: number = start, direction: SelectionBounds['direction'] = 'none'): SelectionBounds => ({ start, end, direction })

test('光标移动：位置真的变了才响移动（OnCaretMoved TextBox.cs:770-776）；已在行首再按左，位置没变、无声', () => {
  assert.deepEqual(selectionOutcome('move', at(3), at(2), false), { kind: 'caretMove', selectionStarted: false })
  assert.deepEqual(selectionOutcome('move', at(0), at(0), false), { kind: null, selectionStarted: false })
})

test('有选区时按左 / 右：光标位置变了响移动，取消选择与它同一帧被 15 ms 节流吞掉，但选择状态照样复位（TextBox.cs:548-555、OsuTextBox.cs:181-185）', () => {
  assert.deepEqual(selectionOutcome('move', at(2, 5, 'forward'), at(2), true), { kind: 'caretMove', selectionStarted: false })
})

test('有选区时按左、光标正好在选区左缘（位置没变）：只剩取消选择，选择已开始才响', () => {
  assert.deepEqual(selectionOutcome('move', at(2, 5, 'backward'), at(2), true), { kind: 'deselect', selectionStarted: false })
  assert.deepEqual(selectionOutcome('move', at(2, 5, 'backward'), at(2), false), { kind: null, selectionStarted: false })
})

test('扩选字符：选区真的变了、且有选区 → selectChar，选择状态置真；边界没变（已到头）无声', () => {
  assert.deepEqual(selectionOutcome('expandChar', at(3), at(3, 4, 'forward'), false), { kind: 'selectChar', selectionStarted: true })
  assert.deepEqual(selectionOutcome('expandChar', at(5, 5), at(5, 5), false), { kind: null, selectionStarted: false })
})

test('扩选词：第一次响选词，选择已经开始就改响选字符（OsuTextBox.cs:172-173）；双击同理', () => {
  assert.deepEqual(selectionOutcome('expandWord', at(0), at(0, 4, 'forward'), false), { kind: 'selectWord', selectionStarted: true })
  assert.deepEqual(selectionOutcome('expandWord', at(0, 4, 'forward'), at(0, 9, 'forward'), true), { kind: 'selectChar', selectionStarted: true })
  assert.deepEqual(selectionOutcome('doubleClick', at(2), at(0, 4), false), { kind: 'selectWord', selectionStarted: true })
})

test('全选 / 扩选到行首尾 / 三击 → selectAll；已经全选再 Ctrl+A（边界没变）无声', () => {
  assert.deepEqual(selectionOutcome('selectAll', at(2), at(0, 9), false), { kind: 'selectAll', selectionStarted: true })
  assert.deepEqual(selectionOutcome('expandLine', at(2), at(0, 2, 'backward'), false), { kind: 'selectAll', selectionStarted: true })
  assert.deepEqual(selectionOutcome('tripleClick', at(2), at(0, 9), false), { kind: 'selectAll', selectionStarted: true })
  assert.deepEqual(selectionOutcome('selectAll', at(0, 9), at(0, 9), true), { kind: null, selectionStarted: true })
})

test('拖动扩选 → selectChar（双击之后拖词也是选字符，因为选择已开始）', () => {
  assert.deepEqual(selectionOutcome('drag', at(3), at(3, 6, 'forward'), false), { kind: 'selectChar', selectionStarted: true })
})

test('取消选择：鼠标按下把选区收成点击处 → 原来有选区且选择已开始才响 deselect 并复位（TextBox.cs:1421-1430、OsuTextBox.cs:181-185）；没选区或没开始过不响', () => {
  assert.deepEqual(selectionOutcome('mouseDown', at(2, 5, 'forward'), at(7), true), { kind: 'deselect', selectionStarted: false })
  assert.deepEqual(selectionOutcome('mouseDown', at(2, 5, 'forward'), at(7), false), { kind: null, selectionStarted: false })
  assert.deepEqual(selectionOutcome('mouseDown', at(3), at(7), true), { kind: null, selectionStarted: true })
  assert.deepEqual(selectionOutcome('mouseDown', at(3), at(3), true), { kind: null, selectionStarted: true })
})

test('选区变没了（Shift+方向键把选区缩回零）走取消选择路径，而不是选字符', () => {
  assert.deepEqual(selectionOutcome('expandChar', at(3, 4, 'forward'), at(3), true), { kind: 'deselect', selectionStarted: false })
})

test('音高 = 0.98 + [0, 0.04)；选字符再加 选中占比 × 0.15；文本长度为 0 时分母取 1（OsuTextBox.cs:305-310）', () => {
  assert.equal(feedbackPitch('add', () => 0, 0, 0), 0.98)
  assert.ok(Math.abs(feedbackPitch('add', () => 0.5, 0, 0) - 1.0) < 1e-12)
  assert.ok(Math.abs(feedbackPitch('selectChar', () => 0, 5, 10) - (0.98 + 0.5 * 0.15)) < 1e-12)
  assert.ok(Math.abs(feedbackPitch('selectChar', () => 0, 3, 0) - (0.98 + 3 * 0.15)) < 1e-12)
  assert.ok(Math.abs(feedbackPitch('selectWord', () => 0, 5, 10) - 0.98) < 1e-12)
})

test('每个文本框自己的 15 ms 节流：同一个框内 14 ms 内第二声被吞，够 15 ms 才响（含等号）；另一个框互不影响', () => {
  const { hub, clock } = makeHub()
  const a = new TextFeedback(hub, 'a')
  const b = new TextFeedback(hub, 'b')
  a.fire('add', { selectedLength: 0, textLength: 1 })
  clock.now += 14
  a.fire('add', { selectedLength: 0, textLength: 2 })
  b.fire('add', { selectedLength: 0, textLength: 2 })
  assert.deepEqual(hub.events().map((e) => e.tag), ['a', 'b'])
  clock.now += 1
  a.fire('remove', { selectedLength: 0, textLength: 1 })
  assert.deepEqual(hub.events().map((e) => [e.tag, e.sample]), [['a', 'keyPress3'], ['b', 'keyPress3'], ['a', 'keyDelete']])
})

test('触发的音高落在 [0.98, 1.02)；被吞的那一声不更新时间戳（官方只在真的播了之后才记时刻）', () => {
  const { hub, clock } = makeHub(() => 0.999)
  const a = new TextFeedback(hub, 'a')
  a.fire('confirm', { selectedLength: 0, textLength: 0 })
  const first = hub.events()[0]!
  assert.ok(first.pitch >= 0.98 && first.pitch < 1.02)
  clock.now += 10
  a.fire('confirm', { selectedLength: 0, textLength: 0 })
  assert.equal(hub.events().length, 1, '距第一声 10 ms：被吞')
  clock.now += 10
  a.fire('confirm', { selectedLength: 0, textLength: 0 })
  assert.equal(hub.events().length, 2, '距第一声 20 ms：够了（被吞的那一声没有把时间戳顺延）')
})

test('抓键反馈：每次按下随机播 4 个 key-press 之一（KeyBindingRow.cs:246-248,366）', () => {
  assert.deepEqual([0, 0.3, 0.6, 0.95].map((r) => randomKeyPressSample(() => r)), ['keyPress1', 'keyPress2', 'keyPress3', 'keyPress4'])
})
