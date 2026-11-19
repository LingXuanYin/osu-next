// 43m-c-1：`songSelectGlobalSelection.ts` 的单测。期望值按官方算法手算（`SongSelect.cs:427-467`、`FramedClock.cs:57,73-84,104-106`），不从被测代码反推。
// 编号 #1–#24 对应票面 brief 的用例表；标「（补）」的用例与「常量（补）」是补的，理由写在各条上方。拔线结果见交付报告。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createFpsMeter,
  createGlobalSelectionLoop,
  createKeysDown,
  createSelectionDebounce,
  decideJukeboxEcho,
  rowIdentityKey,
  SELECTION_DEBOUNCE_MS,
  type GlobalSelectionLoop,
  type KeyLike,
} from './songSelectGlobalSelection.ts'

/** 32 Hz 的一帧（`1000/32`，即远程桌面会话的读数）。31.25 在二进制里是精确的，累加不会有舍入误差。 */
const FRAME = 1000 / 32

/** `count` 帧，第一帧在 `from + 31.25`，之后每 31.25 一帧。 */
function frames(from: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => from + (i + 1) * FRAME)
}

/**
 * 假帧源：`request` 存下回调；`fire(time)` 模拟一帧，只能在恰好有一个待触发的请求时调用（否则测试写错了）；
 * `cancel` 记下句柄；`now` 返回测试设定的值。
 */
function fakeFrameSource(startNow = 0) {
  let clock = startNow
  let nextHandle = 1
  const waiting = new Map<number, (time: number) => void>()
  const log = { requests: 0, cancelled: [] as number[] }
  return {
    get requests(): number {
      return log.requests
    },
    get cancelled(): number[] {
      return log.cancelled
    },
    get outstanding(): number {
      return waiting.size
    },
    get lastHandle(): number {
      return nextHandle - 1
    },
    setNow(t: number): void {
      clock = t
    },
    now(): number {
      return clock
    },
    request(cb: (time: number) => void): number {
      log.requests++
      const handle = nextHandle++
      waiting.set(handle, cb)
      return handle
    },
    cancel(handle: number): void {
      log.cancelled.push(handle)
      waiting.delete(handle)
    },
    fire(time: number): void {
      if (waiting.size !== 1) throw new Error(`fire 要求恰好一个待触发的请求，实际 ${waiting.size} 个`)
      const [[handle, cb]] = [...waiting]
      waiting.delete(handle)
      cb(time)
    },
  }
}

type FakeFrameSource = ReturnType<typeof fakeFrameSource>

/**
 * 逐帧喂入。循环已经停下（没有待触发的请求）时跳过这一帧，记下的提交数保持不变。返回每帧之后的提交数。
 */
function feed(src: FakeFrameSource, times: readonly number[], commits: readonly string[]): number[] {
  return times.map((t) => {
    if (src.outstanding === 1) src.fire(t)
    return commits.length
  })
}

/** 防抖的测试台：`current` 与 `commit` 共用一个变量，像真实的全局那样；提交记录在 `commits`。 */
function debounceHarness(initial: string | null = null) {
  const commits: string[] = []
  let current: string | null = initial
  const d = createSelectionDebounce<string>({
    current: () => current,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
      current = target
    },
  })
  return {
    d,
    commits,
    get current(): string | null {
      return current
    },
    setCurrent(v: string | null): void {
      current = v
    },
  }
}

type Sel = { id: string }

/** 对象目标：`equals` 按 `id` 比。用来证明「已等于」走的是 `equals`，而不是 `===`。 */
function objectHarness(initial: Sel | null) {
  const commits: string[] = []
  let current: Sel | null = initial
  const d = createSelectionDebounce<Sel>({
    current: () => current,
    equals: (a, b) => a.id === b.id,
    commit: (target) => {
      commits.push(target.id)
      current = target
    },
  })
  return { d, commits }
}

/** 驱动的测试台：提交记录在 `commits`；`state.current` 是全局；`state.keyHeld` 可以中途改。 */
function loopHarness(now = 0, keyHeld = false) {
  const src = fakeFrameSource(now)
  const commits: string[] = []
  const state = { current: null as string | null, keyHeld }
  const loop = createGlobalSelectionLoop<string>({
    source: () => src,
    keyHeld: () => state.keyHeld,
    current: () => state.current,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
      state.current = target
    },
  })
  return { src, loop, commits, state }
}

type Mods = Partial<Pick<KeyLike, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>>

/** 造一个键盘事件（结构类型，不需要 DOM）。 */
function keyEvent(code: string, key: string, mods: Mods = {}): KeyLike {
  return { code, key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...mods }
}

// ---- 常量（补） ------------------------------------------------------------------------------------------

test('常量（补）：SELECTION_DEBOUNCE_MS = 150（官方 SELECTION_DEBOUNCE，SongSelect.cs:69）', () => {
  assert.equal(SELECTION_DEBOUNCE_MS, 150)
})

// ---- 防抖状态机（#1–#11） --------------------------------------------------------------------------------

test('#1 无键：每帧 31.25 ms，4 帧（125）不提交，第 5 帧（156.25）提交', () => {
  const h = debounceHarness()
  h.d.queue('A')
  for (let i = 0; i < 4; i++) h.d.advance({ elapsedMs: FRAME, fps: 32, keyHeld: false })
  assert.equal(h.d.elapsedMs, 125)
  assert.equal(h.d.pending, 'A')
  assert.deepEqual(h.commits, [])
  h.d.advance({ elapsedMs: FRAME, fps: 32, keyHeld: false })
  assert.deepEqual(h.commits, ['A'])
  assert.equal(h.d.pending, null)
})

test('#2 按住：9 帧（281.25）不提交，第 10 帧（312.5）提交', () => {
  const h = debounceHarness()
  h.d.queue('A')
  for (let i = 0; i < 9; i++) h.d.advance({ elapsedMs: FRAME, fps: 32, keyHeld: true })
  assert.equal(h.d.elapsedMs, 281.25)
  assert.deepEqual(h.commits, [])
  h.d.advance({ elapsedMs: FRAME, fps: 32, keyHeld: true })
  assert.deepEqual(h.commits, ['A'])
})

test('#3 按住累计 100 ms 后松开：累计到 150 就提交，不等 300', () => {
  const h = debounceHarness()
  h.d.queue('A')
  h.d.advance({ elapsedMs: 100, fps: 0, keyHeld: true })
  assert.equal(h.d.elapsedMs, 100)
  assert.deepEqual(h.commits, [])
  h.d.advance({ elapsedMs: 50, fps: 0, keyHeld: false })
  assert.deepEqual(h.commits, ['A'])
})

test('#4 边界：恰好 150.0 提交；149.99 不提交', () => {
  const exact = debounceHarness()
  exact.d.queue('A')
  exact.d.advance({ elapsedMs: 150, fps: 0, keyHeld: false })
  assert.deepEqual(exact.commits, ['A'])

  const under = debounceHarness()
  under.d.queue('A')
  under.d.advance({ elapsedMs: 149.99, fps: 0, keyHeld: false })
  assert.deepEqual(under.commits, [])
  assert.equal(under.d.pending, 'A')
})

test('#5 截断：fps=32 时一帧 400 ms 只计 31.25', () => {
  const h = debounceHarness()
  h.d.queue('A')
  h.d.advance({ elapsedMs: 400, fps: 32, keyHeld: false })
  assert.equal(h.d.elapsedMs, 31.25)
  assert.deepEqual(h.commits, [])
})

test('#6 截断未就绪：fps=0 时一帧 400 ms 按 400 计，提交', () => {
  const h = debounceHarness()
  h.d.queue('A')
  h.d.advance({ elapsedMs: 400, fps: 0, keyHeld: false })
  assert.deepEqual(h.commits, ['A'])
})

test('#7 重置：100 ms 后入队新目标，计时清零、目标换新；全程只提交一次，提交的是新目标', () => {
  const h = debounceHarness()
  h.d.queue('A')
  h.d.advance({ elapsedMs: 100, fps: 0, keyHeld: false })
  h.d.queue('B')
  assert.equal(h.d.pending, 'B')
  assert.equal(h.d.elapsedMs, 0)
  h.d.advance({ elapsedMs: 100, fps: 0, keyHeld: false })
  assert.deepEqual(h.commits, [])
  h.d.advance({ elapsedMs: 50, fps: 0, keyHeld: false })
  assert.deepEqual(h.commits, ['B'])
})

test('#8 已等于目标：不调 commit，待决被清空', () => {
  const h = objectHarness({ id: 'X' })
  h.d.queue({ id: 'X' })
  h.d.advance({ elapsedMs: 150, fps: 0, keyHeld: false })
  assert.deepEqual(h.commits, [])
  assert.equal(h.d.pending, null)
})

test('#9 执行后两条路径（提交、已等于）待决都为空', () => {
  const committed = objectHarness(null)
  committed.d.queue({ id: 'A' })
  committed.d.advance({ elapsedMs: 150, fps: 0, keyHeld: false })
  assert.deepEqual(committed.commits, ['A'])
  assert.equal(committed.d.pending, null)
  assert.equal(committed.d.elapsedMs, 0)

  const equal = objectHarness({ id: 'A' })
  equal.d.queue({ id: 'A' })
  equal.d.advance({ elapsedMs: 150, fps: 0, keyHeld: false })
  assert.deepEqual(equal.commits, [])
  assert.equal(equal.d.pending, null)
  assert.equal(equal.d.elapsedMs, 0)
})

test('#10 重入：commit 里先调 flush() 再更新 current；commit 只被调一次', () => {
  const commits: string[] = []
  let cur: string | null = null
  let reentered = false
  const d = createSelectionDebounce<string>({
    current: () => cur,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
      // 只重入一次：变异后若仍重入，就会无限递归，断言来不及报错。
      if (!reentered) {
        reentered = true
        d.flush()
      }
      cur = target
    },
  })
  d.queue('A')
  d.advance({ elapsedMs: 150, fps: 0, keyHeld: false })
  assert.deepEqual(commits, ['A'])
  assert.equal(cur, 'A')
  assert.equal(d.pending, null)
})

test('#10（补）重入：commit 里入队的新目标保留，不被清掉（源码注释里「不会被抹掉」的那一条）', () => {
  const commits: string[] = []
  let cur: string | null = null
  const d = createSelectionDebounce<string>({
    current: () => cur,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
      cur = target
      if (target === 'A') d.queue('C')
    },
  })
  d.queue('A')
  d.advance({ elapsedMs: 150, fps: 0, keyHeld: false })
  assert.deepEqual(commits, ['A'])
  assert.equal(d.pending, 'C')
  assert.equal(d.elapsedMs, 0)
})

test('#11 flush：不看计时立即执行；没有待决时空操作', () => {
  const h = debounceHarness('X')
  h.d.queue('A')
  assert.equal(h.d.elapsedMs, 0)
  h.d.flush()
  assert.deepEqual(h.commits, ['A'])
  assert.equal(h.d.pending, null)
  h.d.flush()
  assert.deepEqual(h.commits, ['A'])
  assert.equal(h.current, 'A')
})

// ---- 帧率计（#12） ---------------------------------------------------------------------------------------

test('#12 帧率计：31.25 ms 一帧时，第一个窗口里 fps=0，窗口结束后 32；30 ms 一帧时第 10 次调用后为 34', () => {
  // 窗口 250 ms 的算法（`FramedClock.cs:73-84`）：第 1 次调用时窗口为空，记 0；第 9 次调用开头窗口里有 8 帧（250 ms），`ceil(8000/250)=32`。
  const m = createFpsMeter()
  assert.equal(m.fps, 0)
  for (let i = 0; i < 8; i++) m.frame(31.25)
  assert.equal(m.fps, 0)
  m.frame(31.25)
  assert.equal(m.fps, 32)

  // 30 ms 一帧：第 10 次调用开头窗口里有 9 帧（270 ms），`ceil(9000/270)=ceil(33.33)=34`。第 9 次调用后还是 0。
  const slow = createFpsMeter()
  for (let i = 0; i < 9; i++) slow.frame(30)
  assert.equal(slow.fps, 0)
  slow.frame(30)
  assert.equal(slow.fps, 34)
})

// ---- 按住任何键（#13） -----------------------------------------------------------------------------------

test('#13 keysDown：修饰键算按住（Shift、Control、Alt、Meta 各一个）', () => {
  const cases: [string, string, Mods][] = [
    ['ShiftLeft', 'Shift', { shiftKey: true }],
    ['ControlLeft', 'Control', { ctrlKey: true }],
    ['AltLeft', 'Alt', { altKey: true }],
    ['MetaLeft', 'Meta', { metaKey: true }],
  ]
  for (const [code, key, mods] of cases) {
    const d = createKeysDown()
    d.keydown(keyEvent(code, key, mods))
    assert.equal(d.any, true, code)
    d.keyup(keyEvent(code, key))
    assert.equal(d.any, false, code)
  }
})

test('#13 keysDown：标识是 code||key，code 为空时用 key', () => {
  const d = createKeysDown()
  d.keydown(keyEvent('KeyA', 'a'))
  d.keyup(keyEvent('', 'a')) // 标识是 'a'，不是 'KeyA'：删不掉
  assert.equal(d.any, true)
  d.keyup(keyEvent('KeyA', 'a'))
  assert.equal(d.any, false)

  const e = createKeysDown()
  e.keydown(keyEvent('', 'x'))
  e.keydown(keyEvent('', 'y'))
  e.keyup(keyEvent('', 'x')) // 只删 'x'
  assert.equal(e.any, true)
  e.keyup(keyEvent('', 'y'))
  assert.equal(e.any, false)
})

test('#13 keysDown：clear 清空', () => {
  const d = createKeysDown()
  d.keydown(keyEvent('KeyA', 'a'))
  d.keydown(keyEvent('ShiftLeft', 'Shift', { shiftKey: true }))
  d.clear()
  assert.equal(d.any, false)
})

test('#13 keysDown：标志为假时自愈，删掉对应组的全部键码（Shift、Control、Alt、Meta 各组的每个成员）', () => {
  const groups: [keyof Mods, string[]][] = [
    ['shiftKey', ['ShiftLeft', 'ShiftRight', 'Shift']],
    ['ctrlKey', ['ControlLeft', 'ControlRight', 'Control']],
    ['altKey', ['AltLeft', 'AltRight', 'Alt']],
    ['metaKey', ['MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'Meta']],
  ]
  for (const [flag, codes] of groups) {
    for (const code of codes) {
      const d = createKeysDown()
      d.keydown(keyEvent(code, 'mod', { [flag]: true }))
      assert.equal(d.any, true, code)
      // 另一个键的事件，修饰键标志为假：组内的键码应被自愈删掉，只剩 KeyA，随后松开 KeyA 就全空了。
      d.keydown(keyEvent('KeyA', 'a'))
      d.keyup(keyEvent('KeyA', 'a'))
      assert.equal(d.any, false, `${code} 应被自愈`)
    }
  }
})

test('#13 keysDown：同一个键重复 keydown 幂等，一次 keyup 即删除', () => {
  const d = createKeysDown()
  d.keydown(keyEvent('KeyA', 'a'))
  d.keydown(keyEvent('KeyA', 'a'))
  d.keyup(keyEvent('KeyA', 'a'))
  assert.equal(d.any, false)
})

// ---- 点唱机回声（#14） -----------------------------------------------------------------------------------

test('#14 decideJukeboxEcho：五个分支各一条（判定顺序即优先级）', () => {
  // 1. 驱动中：其余条件都会得到 adopt，所以这条只有 driving 分支能挡住
  assert.equal(decideJukeboxEcho({ driving: true, currentKey: 'x', globalKey: 'y', hasPending: false }), 'ignore')
  // 2. 点唱机没有曲目
  assert.equal(decideJukeboxEcho({ driving: false, currentKey: null, globalKey: 'y', hasPending: false }), 'ignore')
  // 3. 与全局相同（异步回声）
  assert.equal(decideJukeboxEcho({ driving: false, currentKey: 'x', globalKey: 'x', hasPending: false }), 'ignore')
  // 4. 有待决：先落定待决
  assert.equal(decideJukeboxEcho({ driving: false, currentKey: 'x', globalKey: 'y', hasPending: true }), 'flush')
  // 5. 用户在点唱机上换了曲目：收养
  assert.equal(decideJukeboxEcho({ driving: false, currentKey: 'x', globalKey: 'y', hasPending: false }), 'adopt')
})

test('#14（补）decideJukeboxEcho：优先级——同键先于待决，驱动先于一切', () => {
  assert.equal(decideJukeboxEcho({ driving: false, currentKey: 'x', globalKey: 'x', hasPending: true }), 'ignore')
  assert.equal(decideJukeboxEcho({ driving: true, currentKey: null, globalKey: null, hasPending: true }), 'ignore')
})

// ---- 行的身份（#15） -------------------------------------------------------------------------------------

test('#15 rowIdentityKey：与 JSON.stringify([...]) 逐字节相同（含字段为空串）', () => {
  const row = { set: { id: '1234', contentHash: 'c0ffee' }, diff: { difficultyFilename: 'Insane [7].osu', beatmapMd5: 'd41d8cd98f00b204e9800998ecf8427e' } }
  const want = JSON.stringify([row.set.id, row.set.contentHash, row.diff.difficultyFilename, row.diff.beatmapMd5])
  assert.equal(rowIdentityKey(row), want)
  assert.equal(want, '["1234","c0ffee","Insane [7].osu","d41d8cd98f00b204e9800998ecf8427e"]')

  const empty = { set: { id: '', contentHash: '' }, diff: { difficultyFilename: '', beatmapMd5: '' } }
  assert.equal(rowIdentityKey(empty), JSON.stringify(['', '', '', '']))
  assert.equal(rowIdentityKey(empty), '["","","",""]')

  const cjk = { set: { id: '7', contentHash: 'h' }, diff: { difficultyFilename: '难度 "x".osu', beatmapMd5: 'm' } }
  const wantCjk = JSON.stringify([cjk.set.id, cjk.set.contentHash, cjk.diff.difficultyFilename, cjk.diff.beatmapMd5])
  assert.ok(Buffer.from(rowIdentityKey(cjk), 'utf8').equals(Buffer.from(wantCjk, 'utf8')))
})

// ---- 逐帧驱动（#16–#24，补充 #25–#28） -------------------------------------------------------------------

test('#16 驱动·种子：now()=1000 入队，帧 time 为 1010、1041.25……；第一次提交落在 time−1000 ≥ 150 的那一帧，不早于它', () => {
  const h = loopHarness(1000)
  h.loop.queue('A')
  assert.equal(h.src.requests, 1)
  // time−1000：10、41.25、72.5、103.75、135、155。前五帧都不到 150，第 6 帧（1155）到点。
  assert.deepEqual(feed(h.src, [1010, 1041.25, 1072.5, 1103.75, 1135, 1155], h.commits), [0, 0, 0, 0, 0, 1])
  assert.equal(h.loop.running, false)
})

test('#17 驱动·负间隔：第一帧 time=990 按 0 计；提交落在第 8 帧（time=1155），不早不晚', () => {
  const h = loopHarness(1000)
  h.loop.queue('A')
  // 累计：0（990 按 0 计）、10、40、70、100、125、145、155。
  // 去掉 max(0,…) 会少算 10 ms，提交推到 1175；种子直接设为 time 会多算 10 ms，提交提到 1145。两根线都会改变提交的那一帧。
  assert.deepEqual(feed(h.src, [990, 1010, 1040, 1070, 1100, 1125, 1145, 1155], h.commits), [0, 0, 0, 0, 0, 0, 0, 1])
})

test('#18 驱动·重设种子：1000 入队，1100 再入队；循环在跑时再入队不另外请求；提交不早于 1250', () => {
  const h = loopHarness(1000)
  h.loop.queue('A')
  h.src.setNow(1100)
  h.loop.queue('B')
  assert.equal(h.src.requests, 1)
  // 种子已挪到 1100：1110、1141.25、1172.5、1203.75、1235 都不到 150；1266.25 到点。
  assert.deepEqual(feed(h.src, [1110, 1141.25, 1172.5, 1203.75, 1235, 1266.25], h.commits), [0, 0, 0, 0, 0, 1])
  assert.deepEqual(h.commits, ['B'])
})

test('#19 驱动·帧率计只喂真实帧间隔：停下后隔很久再启动，那段空档不进帧率计（读 fps）', () => {
  const h = loopHarness(0, true) // 按住：间隔 300，好让第一轮跑满一个统计窗口
  h.loop.queue('A')
  assert.deepEqual(feed(h.src, frames(0, 10), h.commits), [0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
  assert.equal(h.loop.fps, 32)
  assert.equal(h.loop.running, false)

  // 停了 10 秒再入队、再起：空档不喂。之后的 32 Hz 帧，帧率仍是 32。
  h.src.setNow(10_000)
  h.loop.queue('B')
  // 每一帧之后都读 fps。空档若被喂进去，第 2 帧的帧率会被算成 1，第 3 帧又回到 32；只看最后一帧会漏掉。
  const fpsAfterEach: number[] = []
  for (const t of frames(10_000, 3)) {
    h.src.fire(t)
    fpsAfterEach.push(h.loop.fps)
  }
  assert.deepEqual(fpsAfterEach, [32, 32, 32])
  assert.deepEqual(h.commits, ['A'])
  assert.equal(h.loop.running, true)
})

test('#20 驱动·停下：提交后不再 request；running 为假；自然停下不取消帧', () => {
  const h = loopHarness(0, false)
  h.loop.queue('A')
  assert.deepEqual(feed(h.src, frames(0, 5), h.commits), [0, 0, 0, 0, 1])
  assert.equal(h.loop.running, false)
  assert.equal(h.src.outstanding, 0)
  assert.equal(h.src.requests, 5) // 入队 1 次，第 1–4 帧各请求下一帧；第 5 帧提交后不再请求
  assert.deepEqual(h.src.cancelled, [])
})

test('#21 驱动·帧源在启动时读：两轮之间换帧源，第二轮用新的', () => {
  let active = fakeFrameSource(0)
  const first = active
  const second = fakeFrameSource(0)
  let sourceCalls = 0
  const commits: string[] = []
  const loop = createGlobalSelectionLoop<string>({
    source: () => {
      sourceCalls++
      return active
    },
    keyHeld: () => false,
    current: () => null,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
    },
  })
  loop.queue('A')
  assert.deepEqual(feed(first, frames(0, 5), commits), [0, 0, 0, 0, 1])
  assert.equal(sourceCalls, 1)
  active = second
  loop.queue('B')
  assert.equal(sourceCalls, 2)
  assert.equal(second.requests, 1)
  assert.equal(first.requests, 5)
  assert.deepEqual(feed(second, frames(0, 5), commits), [1, 1, 1, 1, 2])
  assert.deepEqual(commits, ['A', 'B'])
})

test('#22 驱动·cancel 与 dispose：取消已请求的帧，不提交（dispose 不 flush）', () => {
  for (const method of ['cancel', 'dispose'] as const) {
    const h = loopHarness(0, false)
    h.loop.queue('A')
    const handle = h.src.lastHandle
    h.loop[method]()
    assert.deepEqual(h.commits, [], method)
    assert.equal(h.loop.pending, null, method)
    assert.equal(h.loop.running, false, method)
    assert.deepEqual(h.src.cancelled, [handle], method)
  }
})

test('#23 驱动·commitNow：取消待决并停循环；已等于时返回 false 且不提交；不等时提交并返回 true', () => {
  const diff = loopHarness(0, false)
  diff.state.current = 'X'
  diff.loop.queue('A')
  const handle = diff.src.lastHandle
  assert.equal(diff.loop.commitNow('B'), true)
  assert.deepEqual(diff.commits, ['B'])
  assert.equal(diff.loop.pending, null)
  assert.equal(diff.loop.running, false)
  assert.deepEqual(diff.src.cancelled, [handle])

  const same = loopHarness(0, false)
  same.state.current = 'B'
  same.loop.queue('A')
  assert.equal(same.loop.commitNow('B'), false)
  assert.deepEqual(same.commits, [])
  assert.equal(same.loop.pending, null)
  assert.equal(same.loop.running, false)
})

test('#24 驱动·keyHeld 每帧现读：循环中途从按住变松开，间隔跟着变', () => {
  const h = loopHarness(0, true)
  h.loop.queue('A')
  // 按住时间隔 300：前 4 帧累计 125，不提交。
  assert.deepEqual(feed(h.src, frames(0, 4), h.commits), [0, 0, 0, 0])
  h.state.keyHeld = false
  // 松开：间隔回到 150，第 5 帧累计 156.25 即提交。
  assert.deepEqual(feed(h.src, [5 * FRAME], h.commits), [1])
})

test('#25 驱动·flush（补）：立即提交，取消已请求的帧，然后停', () => {
  const h = loopHarness(0, false)
  h.loop.queue('A')
  const handle = h.src.lastHandle
  h.loop.flush()
  assert.deepEqual(h.commits, ['A'])
  assert.equal(h.loop.pending, null)
  assert.equal(h.loop.running, false)
  assert.deepEqual(h.src.cancelled, [handle])
})

test('#26 驱动·提交中入队（补）：循环继续，只留一个帧请求；新目标按入队时的种子计时', () => {
  const src = fakeFrameSource(0)
  const commits: string[] = []
  let current: string | null = null
  let sourceCalls = 0
  const loop: GlobalSelectionLoop<string> = createGlobalSelectionLoop<string>({
    source: () => {
      sourceCalls++
      return src
    },
    keyHeld: () => false,
    current: () => current,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
      current = target
      if (target === 'A') loop.queue('B')
    },
  })
  loop.queue('A')
  assert.deepEqual(feed(src, frames(0, 4), commits), [0, 0, 0, 0])
  src.setNow(5 * FRAME)
  assert.deepEqual(feed(src, [5 * FRAME], commits), [1]) // 第 5 帧提交 A，并在提交里入队 B
  assert.deepEqual(commits, ['A'])
  assert.equal(loop.pending, 'B')
  assert.equal(loop.running, true)
  assert.equal(src.outstanding, 1)
  assert.equal(sourceCalls, 1) // 循环在跑时入队，不另起一轮：source 只在启动时调用过一次
  // B 的种子是入队时读到的 156.25：之后 5 帧（累计 31.25 … 156.25）到点。
  assert.deepEqual(feed(src, frames(5 * FRAME, 5), commits), [1, 1, 1, 1, 2])
  assert.deepEqual(commits, ['A', 'B'])
})

test('#27 驱动·提交中先停再入队（补）：新一轮的帧请求是唯一的，旧一轮不再请求', () => {
  const src = fakeFrameSource(0)
  const commits: string[] = []
  let current: string | null = null
  const loop: GlobalSelectionLoop<string> = createGlobalSelectionLoop<string>({
    source: () => src,
    keyHeld: () => false,
    current: () => current,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
      current = target
      if (target === 'A') {
        loop.cancel()
        loop.queue('B')
      }
    },
  })
  loop.queue('A')
  assert.deepEqual(feed(src, frames(0, 4), commits), [0, 0, 0, 0])
  feed(src, [5 * FRAME], commits)
  assert.deepEqual(commits, ['A'])
  assert.equal(src.outstanding, 1)
  assert.equal(loop.pending, 'B')
  assert.equal(loop.running, true)
})

test('#28 驱动·提交抛异常（补）：循环停下；下一次入队重新启动，不留「在跑却没有帧请求」的状态', () => {
  const src = fakeFrameSource(0)
  const commits: string[] = []
  let broken = true
  const loop = createGlobalSelectionLoop<string>({
    source: () => src,
    keyHeld: () => false,
    current: () => null,
    equals: (a, b) => a === b,
    commit: (target) => {
      if (broken) throw new Error('提交失败')
      commits.push(target)
    },
  })
  loop.queue('A')
  assert.throws(() => feed(src, frames(0, 5), commits), /提交失败/)
  assert.equal(loop.running, false)
  assert.equal(src.outstanding, 0)

  broken = false
  src.setNow(5 * FRAME)
  loop.queue('B')
  assert.equal(src.outstanding, 1)
  assert.deepEqual(feed(src, frames(5 * FRAME, 5), commits), [0, 0, 0, 0, 1])
  assert.deepEqual(commits, ['B'])
})

// ---- 273：帧率计每帧更新（官方 `FramedClock.ProcessFrame` 每帧都跑，`FramedClock.cs:73-84`） ------------------

/** 帧率计由「常驻帧」喂（`ambient`）：防抖循环不在跑的帧也进帧率计。 */
function ambientHarness(now = 0, keyHeld = false) {
  const src = fakeFrameSource(now)
  const commits: string[] = []
  const state = { current: null as string | null, keyHeld }
  const loop = createGlobalSelectionLoop<string>({
    source: () => src,
    ambient: src,
    keyHeld: () => state.keyHeld,
    current: () => state.current,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
      state.current = target
    },
  })
  return { src, loop, commits, state }
}

test('#29 帧率计·防抖开始之前空跑的帧也进帧率计：10 帧 32 Hz 之后（9 个间隔、第 9 次调用满窗口）fps = 32', () => {
  const h = ambientHarness(0)
  h.loop.run()
  assert.equal(h.src.outstanding, 1)
  assert.equal(h.loop.fps, 0)
  const fpsAfterEach: number[] = []
  for (const t of frames(0, 10)) {
    h.src.fire(t)
    fpsAfterEach.push(h.loop.fps)
  }
  // 第 1 帧没有上一帧，不喂；第 2–9 帧是前 8 个间隔（窗口里 8 帧），第 10 帧是第 9 次调用，结算窗口：ceil(8×1000/250)=32。
  assert.deepEqual(fpsAfterEach, [0, 0, 0, 0, 0, 0, 0, 0, 0, 32])
  assert.equal(h.loop.running, false, '没有待决：防抖循环没在跑，常驻帧仍在')
  assert.equal(h.src.outstanding, 1)
})

test('#30 帧率计·开始后头几帧的计时与官方一致：空跑 10 帧后入队，首帧晚了 400 ms，只计 31.25（fps=32 截断），第 5 帧才到点', () => {
  const h = ambientHarness(0)
  h.loop.run()
  for (const t of frames(0, 10)) h.src.fire(t)
  assert.equal(h.loop.fps, 32)
  const at = 10 * FRAME
  h.src.setNow(at)
  h.loop.queue('A')
  assert.equal(h.src.outstanding, 1, '常驻帧就是防抖的帧：入队不另外请求')
  assert.equal(h.src.requests, 11)
  // 截断：400 ms 的一帧只算 1000/32。没有提前喂帧时 fps 仍是 0，这一帧按 400 计，当场提交。
  h.src.fire(at + 400)
  assert.deepEqual(h.commits, [])
  assert.equal(h.loop.pending, 'A')
  // 之后每帧 31.25：累计 31.25（截断那帧）+ 31.25×3 = 125，第 4 帧不到点，第 5 帧 156.25 到点。
  let t = at + 400
  for (let i = 0; i < 3; i++) h.src.fire((t += FRAME))
  assert.deepEqual(h.commits, [])
  h.src.fire((t += FRAME))
  assert.deepEqual(h.commits, ['A'])
  assert.equal(h.src.outstanding, 1, '提交后防抖停下，常驻帧继续')
  assert.equal(h.loop.running, false)
})

test('#31 帧率计·dispose 停常驻帧并取消请求，run 再起；cancel 只清防抖，不停常驻帧', () => {
  const h = ambientHarness(0)
  h.loop.run()
  h.loop.run() // 重复调用幂等，不多请求
  assert.equal(h.src.requests, 1)
  for (const t of frames(0, 10)) h.src.fire(t)
  assert.equal(h.loop.fps, 32)
  h.loop.queue('A')
  h.loop.cancel()
  assert.equal(h.src.outstanding, 1, 'cancel 之后常驻帧还在')
  assert.deepEqual(h.src.cancelled, [])
  h.loop.queue('B')
  h.loop.dispose()
  assert.equal(h.src.outstanding, 0)
  assert.equal(h.loop.pending, null)
  assert.equal(h.loop.running, false)
  // 停着的空档不进帧率计：再起之后第一帧不喂。
  h.src.setNow(10_000)
  h.loop.run()
  assert.equal(h.src.outstanding, 1)
  const fpsAfterEach: number[] = []
  for (const t of frames(10_000, 3)) {
    h.src.fire(t)
    fpsAfterEach.push(h.loop.fps)
  }
  assert.deepEqual(fpsAfterEach, [32, 32, 32])
})

test('#32 帧率计·帧源不是常驻帧源（测试注入）：防抖走自己的帧请求、自己的帧率计，常驻帧不被动', () => {
  const ambient = fakeFrameSource(0)
  const injected = fakeFrameSource(0)
  const commits: string[] = []
  const loop = createGlobalSelectionLoop<string>({
    source: () => injected,
    ambient,
    keyHeld: () => false,
    current: () => null,
    equals: (a, b) => a === b,
    commit: (target) => {
      commits.push(target)
    },
  })
  loop.run()
  for (const t of frames(0, 10)) ambient.fire(t)
  assert.equal(loop.fps, 32)
  loop.queue('A')
  assert.equal(ambient.outstanding, 1)
  assert.equal(injected.outstanding, 1)
  // 自己的帧率计从 0 起：首帧 400 ms 不截断，当场提交（与 273 之前的行为一致，43m-c 的注入用例依赖它）。
  injected.fire(400)
  assert.deepEqual(commits, ['A'])
  assert.equal(injected.outstanding, 0)
  assert.equal(ambient.outstanding, 1)
})

test('#33 帧率计·常驻帧里提交抛异常：防抖停下，常驻帧仍在，下一次入队照常', () => {
  const src = fakeFrameSource(0)
  const commits: string[] = []
  let broken = true
  const loop = createGlobalSelectionLoop<string>({
    source: () => src,
    ambient: src,
    keyHeld: () => false,
    current: () => null,
    equals: (a, b) => a === b,
    commit: (target) => {
      if (broken) throw new Error('提交失败')
      commits.push(target)
    },
  })
  loop.run()
  loop.queue('A')
  assert.throws(() => feed(src, frames(0, 5), commits), /提交失败/)
  assert.equal(loop.running, false)
  assert.equal(src.outstanding, 1, '常驻帧不因提交失败而断')
  broken = false
  src.setNow(5 * FRAME)
  loop.queue('B')
  assert.deepEqual(feed(src, frames(5 * FRAME, 5), commits), [0, 0, 0, 0, 1])
  assert.deepEqual(commits, ['B'])
})
