// `store.ts` 的机制正确性测试：单例即时生效 + 订阅通知、持久化桥接的「开机灌入一次、之后单例→KV
// 单向防抖写回」方向（CLAUDE.md「单例是真值来源，持久化只是桥接」——不得反过来）。
//
// 每条用例开头都调用 `resetSettingsStoreForTest()`，避免 `node --test` 同进程内多个用例共享模块级
// 单例状态而互相污染（`node --test` 默认并发跑多个测试文件，但同一文件内的 test() 顺序执行）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'
import {
  getSetting,
  setSetting,
  subscribeSetting,
  resetSettingsStoreForTest,
  bindPersistence,
  type SettingsKvStore,
  type CancellableTimer,
} from './store.ts'

test('getSetting 初始返回编译期默认值', () => {
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled), false)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.6)
})

test('命中动画两键（18b 段 A 登记）：默认 true、屏幕本地、不进 OSD 白名单，互不牵动', () => {
  resetSettingsStoreForTest()
  for (const entry of [SETTINGS_SCHEMA.taikoHitAnimations, SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation]) {
    assert.equal(entry.default, true)
    assert.equal(entry.bridge, 'screen-local')
    assert.equal(entry.tracked, false)
    assert.equal(entry.group, 'gameplay')
  }
  assert.equal(getSetting(SETTINGS_SCHEMA.taikoHitAnimations), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation), true)
  setSetting(SETTINGS_SCHEMA.taikoHitAnimations, false)
  assert.equal(getSetting(SETTINGS_SCHEMA.taikoHitAnimations), false)
  assert.equal(getSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation), true, '改一个键不应该牵动另一个键')
})

test('光标层与 osu! 规则集的 8 个键（17c 段 C）：默认值照官方，屏幕本地、不进 OSD 白名单', () => {
  resetSettingsStoreForTest()
  // 官方默认值（pinned-b11b274d）：ShowCursorTrail true、ShowCursorRipples false、PlayfieldBorderStyle None（OsuRulesetConfigManager.cs:22-24）；
  // SnakingInSliders / SnakingOutSliders 均 true（:20-21）；GameplayCursorSize 1.0、GameplayCursorDuringTouch false、AutoCursorSize false（OsuConfigManager.cs:115-117）。
  const expected: Array<[{ readonly default: unknown; readonly bridge: string; readonly tracked: boolean }, unknown]> = [
    [SETTINGS_SCHEMA.cursorTrailEnabled, true],
    [SETTINGS_SCHEMA.cursorRippleEnabled, false],
    [SETTINGS_SCHEMA.playfieldBorderStyle, 'none'],
    [SETTINGS_SCHEMA.sliderSnakingIn, true],
    [SETTINGS_SCHEMA.sliderSnakingOut, true],
    [SETTINGS_SCHEMA.gameplayCursorSize, 1],
    [SETTINGS_SCHEMA.autoCursorSize, false],
    [SETTINGS_SCHEMA.gameplayCursorDuringTouch, false],
  ]
  for (const [entry, want] of expected) {
    assert.equal(entry.default, want)
    assert.equal(entry.bridge, 'screen-local')
    assert.equal(entry.tracked, false, '官方 CreateTrackedSettings 里没有光标与边框键')
  }
  assert.equal(getSetting(SETTINGS_SCHEMA.cursorRippleEnabled), false)
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  assert.equal(getSetting(SETTINGS_SCHEMA.cursorRippleEnabled), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.cursorTrailEnabled), true, '改一个键不应该牵动另一个键')
})

test('回放分析叠层五个键（25d）：默认值照官方（四个开关 false、显示长度 800，OsuRulesetConfigManager.cs:26-30），屏幕本地、不进 OSD 白名单，互不牵动', () => {
  resetSettingsStoreForTest()
  // 官方默认值（pinned-b11b274d）：ReplayClickMarkersEnabled / ReplayFrameMarkersEnabled / ReplayCursorPathEnabled / ReplayCursorHideEnabled 均 false，ReplayAnalysisDisplayLength 800。
  const expected: Array<[{ readonly default: unknown; readonly bridge: string; readonly tracked: boolean }, unknown]> = [
    [SETTINGS_SCHEMA.replayClickMarkersEnabled, false],
    [SETTINGS_SCHEMA.replayFrameMarkersEnabled, false],
    [SETTINGS_SCHEMA.replayCursorPathEnabled, false],
    [SETTINGS_SCHEMA.replayCursorHideEnabled, false],
    [SETTINGS_SCHEMA.replayAnalysisDisplayLength, 800],
  ]
  for (const [entry, want] of expected) {
    assert.equal(entry.default, want)
    assert.equal(entry.bridge, 'screen-local')
    assert.equal(entry.tracked, false, '官方 CreateTrackedSettings 里没有回放分析键')
  }
  setSetting(SETTINGS_SCHEMA.replayClickMarkersEnabled, true)
  assert.equal(getSetting(SETTINGS_SCHEMA.replayClickMarkersEnabled), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.replayFrameMarkersEnabled), false, '改一个键不应该牵动另一个键')
  assert.equal(getSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength), 800)
})

test('菜单光标两键（17e）：默认值照官方（CursorRotation true、MenuCursorSize 1.0，OsuConfigManager.cs:114、:133），屏幕本地、不进 OSD 白名单，互不牵动', () => {
  resetSettingsStoreForTest()
  assert.equal(SETTINGS_SCHEMA.cursorRotation.default, true)
  assert.equal(SETTINGS_SCHEMA.menuCursorSize.default, 1)
  for (const entry of [SETTINGS_SCHEMA.cursorRotation, SETTINGS_SCHEMA.menuCursorSize]) {
    assert.equal(entry.bridge, 'screen-local')
    assert.equal(entry.tracked, false, '官方 CreateTrackedSettings 里没有这两个键')
  }
  assert.equal(getSetting(SETTINGS_SCHEMA.cursorRotation), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.menuCursorSize), 1)
  setSetting(SETTINGS_SCHEMA.menuCursorSize, 2)
  assert.equal(getSetting(SETTINGS_SCHEMA.menuCursorSize), 2)
  assert.equal(getSetting(SETTINGS_SCHEMA.cursorRotation), true, '改一个键不应该牵动另一个键')
})

test('setSetting 立即生效，且不影响其它键', () => {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  assert.equal(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.keyCounterEnabled), false, '改一个键不应该牵动另一个键')
})

test('subscribeSetting 在 setSetting 时同步收到新值；取消订阅后不再收到', () => {
  resetSettingsStoreForTest()
  const seen: boolean[] = []
  const unsub = subscribeSetting(SETTINGS_SCHEMA.fpsMeterEnabled, (v) => seen.push(v))

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  assert.deepEqual(seen, [true])

  unsub()
  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, false)
  assert.deepEqual(seen, [true], '取消订阅之后不应该再收到通知')
})

test('订阅回调不会在订阅瞬间立即触发一次', () => {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  const seen: boolean[] = []
  subscribeSetting(SETTINGS_SCHEMA.fpsMeterEnabled, (v) => seen.push(v))
  assert.deepEqual(seen, [], '订阅本身不该补发一次"当前值"，调用方要自己 getSetting 一遍')
})

/** 内存 KV 假实现，形状满足 `SettingsKvStore`。记录每一次 `set()` 调用，方便断言写回时序。 */
function createFakeKv(initial: Record<string, unknown> = {}): SettingsKvStore & { setCalls: Array<{ key: string; value: unknown }> } {
  const backing = new Map<string, unknown>(Object.entries(initial))
  const setCalls: Array<{ key: string; value: unknown }> = []
  return {
    setCalls,
    async get(key) {
      return backing.get(key)
    },
    async set(key, value) {
      backing.set(key, value)
      setCalls.push({ key, value })
    },
  }
}

/** 手动推进的假调度器：`schedule()` 只记下回调，不真的等待墙钟；测试显式调用 `flushAll()` 才执行。 */
function createManualScheduler(): {
  schedule: (run: () => void, ms: number) => CancellableTimer
  flushAll: () => void
} {
  const pending: Array<() => void> = []
  return {
    schedule(run) {
      let cancelled = false
      pending.push(() => {
        if (!cancelled) run()
      })
      return { cancel: () => (cancelled = true) }
    },
    flushAll() {
      while (pending.length > 0) pending.shift()!()
    },
  }
}

test('bindPersistence：开机读取 KV 里已存的值覆盖默认值', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv({ [SETTINGS_SCHEMA.fpsMeterEnabled.key]: true })
  const { flushAll } = createManualScheduler()
  const unbind = await bindPersistence(kv)
  assert.equal(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled), true, 'KV 里已存的值应该覆盖编译期默认值')
  flushAll()
  unbind()
})

test('bindPersistence：KV 没有的键保留编译期默认值', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv({})
  const unbind = await bindPersistence(kv)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.6)
  unbind()
})

test('bindPersistence：开机灌入阶段本身不触发任何写回', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv({ [SETTINGS_SCHEMA.fpsMeterEnabled.key]: true })
  const unbind = await bindPersistence(kv)
  assert.deepEqual(kv.setCalls, [], '开机把 KV 值灌进单例，不应该反过来又写回 KV 一次')
  unbind()
})

test('bindPersistence：单例变更之后，防抖写回 KV（真值来源是单例，持久化只是桥接）', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv()
  const { schedule, flushAll } = createManualScheduler()
  const unbind = await bindPersistence(kv, { schedule })

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  assert.deepEqual(kv.setCalls, [], '写回应该被防抖，不是同步立即发生')

  flushAll()
  assert.deepEqual(kv.setCalls, [{ key: SETTINGS_SCHEMA.fpsMeterEnabled.key, value: true }])
  unbind()
})

test('bindPersistence：同一个键短时间内多次变更，只保留最后一次的防抖写回', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv()
  const { schedule, flushAll } = createManualScheduler()
  const unbind = await bindPersistence(kv, { schedule })

  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.1)
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.2)
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.3)
  flushAll()

  assert.deepEqual(kv.setCalls, [{ key: SETTINGS_SCHEMA.volumeMaster.key, value: 0.3 }])
})

test('bindPersistence：解除桥接后单例变更不再写回', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv()
  const { schedule, flushAll } = createManualScheduler()
  const unbind = await bindPersistence(kv, { schedule })
  unbind()

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  flushAll()
  assert.deepEqual(kv.setCalls, [])
})

// 50g：防抖 100 ms（官方 ConfigManager.QueueBackgroundSave 的 Task.Delay(100)，ConfigManager.cs:354-362）；
// 页面转为隐藏时待写的键立即写出并取消计时器（官方 Dispose 时同步 Save，ConfigManager.cs:385-392）。

/** 按时刻推进的假调度器：`advance(ms)` 把时刻推进 ms，到期的回调在推进过程中执行，不等墙钟。 */
function createClockScheduler(): { schedule: (run: () => void, ms: number) => CancellableTimer; advance: (ms: number) => void } {
  let now = 0
  const timers: Array<{ due: number; run: () => void; cancelled: boolean; fired: boolean }> = []
  return {
    schedule(run, ms) {
      const timer = { due: now + ms, run, cancelled: false, fired: false }
      timers.push(timer)
      return {
        cancel: () => {
          timer.cancelled = true
        },
      }
    },
    advance(ms) {
      now += ms
      for (const timer of timers) {
        if (!timer.cancelled && !timer.fired && timer.due <= now) {
          timer.fired = true
          timer.run()
        }
      }
    },
  }
}

/** 假页面事件：`subscribePageHide` 记下回调，`hide()` 模拟页面转为隐藏，`active()` 数还挂着的订阅。 */
function createFakePageHide(): { subscribePageHide: (onHide: () => void) => () => void; hide: () => void; active: () => number } {
  const listeners = new Set<() => void>()
  return {
    subscribePageHide(onHide) {
      listeners.add(onHide)
      return () => {
        listeners.delete(onHide)
      }
    },
    hide() {
      for (const listener of [...listeners]) listener()
    },
    active: () => listeners.size,
  }
}

test('50g 防抖 100 ms：改一个键，99 ms 时还没写，100 ms 时写一次', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv()
  const clock = createClockScheduler()
  const unbind = await bindPersistence(kv, { schedule: clock.schedule, subscribePageHide: createFakePageHide().subscribePageHide })
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.1)
  clock.advance(99)
  assert.deepEqual(kv.setCalls, [], '99 ms 时还没到防抖窗口')
  clock.advance(1)
  assert.deepEqual(kv.setCalls, [{ key: SETTINGS_SCHEMA.volumeMaster.key, value: 0.1 }], '100 ms 时写一次')
  unbind()
})

test('50g 防抖 100 ms：100 ms 之内连续改，只写最后的值', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv()
  const clock = createClockScheduler()
  const unbind = await bindPersistence(kv, { schedule: clock.schedule, subscribePageHide: createFakePageHide().subscribePageHide })
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.1)
  clock.advance(50)
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.2)
  clock.advance(49)
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.3)
  clock.advance(150)
  assert.deepEqual(kv.setCalls, [{ key: SETTINGS_SCHEMA.volumeMaster.key, value: 0.3 }])
  unbind()
})

test('50g 页面转为隐藏：待写的键立即全部写出、取消计时器，之后不再补写', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv()
  const clock = createClockScheduler()
  const page = createFakePageHide()
  const unbind = await bindPersistence(kv, { schedule: clock.schedule, subscribePageHide: page.subscribePageHide })
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.4)
  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  clock.advance(10)
  page.hide()
  assert.equal(kv.setCalls.length, 2, '还没到 100 ms，隐藏时两个待写的键都立即写出')
  assert.ok(kv.setCalls.some((c) => c.key === SETTINGS_SCHEMA.volumeMaster.key && c.value === 0.4))
  assert.ok(kv.setCalls.some((c) => c.key === SETTINGS_SCHEMA.fpsMeterEnabled.key && c.value === true))
  clock.advance(1000)
  assert.equal(kv.setCalls.length, 2, '计时器已取消，之后不再补写同一个值')
  unbind()
})

test('50g 解除桥接：页面隐藏订阅一并摘掉，解除后待写的计时器已取消，再触发隐藏不写任何东西', async () => {
  resetSettingsStoreForTest()
  const kv = createFakeKv()
  const clock = createClockScheduler()
  const page = createFakePageHide()
  const unbind = await bindPersistence(kv, { schedule: clock.schedule, subscribePageHide: page.subscribePageHide })
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.5)
  assert.equal(page.active(), 1, '绑定后挂着一条页面隐藏订阅')
  unbind()
  assert.equal(page.active(), 0, '解除函数同时摘掉页面隐藏订阅')
  page.hide()
  clock.advance(1000)
  assert.deepEqual(kv.setCalls, [])
})

test('50g 缺省的页面隐藏订阅：visibilitychange 变为 hidden、或 pagehide 时写出待写的键；visible 不写；解除后两条都摘掉', async () => {
  resetSettingsStoreForTest()
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as 'visible' | 'hidden' })
  const win = new EventTarget()
  const g = globalThis as unknown as { document?: unknown; window?: unknown }
  const savedDocument = g.document
  const savedWindow = g.window
  g.document = doc
  g.window = win
  try {
    const kv = createFakeKv()
    const clock = createClockScheduler()
    const unbind = await bindPersistence(kv, { schedule: clock.schedule })
    setSetting(SETTINGS_SCHEMA.volumeMaster, 0.7)
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(kv.setCalls.length, 0, '变为 visible 不写')
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(kv.setCalls.length, 1, '变为 hidden 时写出')
    setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
    win.dispatchEvent(new Event('pagehide'))
    assert.equal(kv.setCalls.length, 2, 'pagehide 时写出')
    unbind()
    doc.dispatchEvent(new Event('visibilitychange'))
    win.dispatchEvent(new Event('pagehide'))
    assert.equal(kv.setCalls.length, 2, '解除后两条订阅都已摘掉')
  } finally {
    if (savedDocument === undefined) delete g.document
    else g.document = savedDocument
    if (savedWindow === undefined) delete g.window
    else g.window = savedWindow
  }
})

// 32d 2a：三个新键的编译期默认值（字面量，对着官方 file:line）与 tracked 白名单成员。
test('32d 2a 新键默认值：连击色归一化 0.2（OsuConfigManager.cs:218）；首个物件增强可见 true（:162）；帧率上限 limit2x（FrameworkConfigManager.cs:42）', () => {
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.comboColourNormalisation), 0.2)
  assert.equal(getSetting(SETTINGS_SCHEMA.increaseFirstObjectVisibility), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.frameSync), 'limit2x')
})

test('32d 2a tracked 白名单：帧率上限在内（FrameworkConfigManager.cs:62）；声像、首次断连、连击色归一化、首个物件增强可见不在（OsuConfigManager.cs:254-314）', () => {
  assert.equal(SETTINGS_SCHEMA.frameSync.tracked, true)
  assert.equal(SETTINGS_SCHEMA.comboColourNormalisation.tracked, false)
  assert.equal(SETTINGS_SCHEMA.increaseFirstObjectVisibility.tracked, false)
  assert.equal(SETTINGS_SCHEMA.hitSoundPositionalLevel.tracked, false)
  assert.equal(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak.tracked, false)
  const trackedByFlag = Object.values(SETTINGS_SCHEMA)
    .filter((d) => d.tracked)
    .map((d) => d.key)
    .sort()
  assert.deepEqual([...TRACKED_SETTING_KEYS].sort(), trackedByFlag, '白名单 = schema 里 tracked 为真的键（新键只看这一处的 tracked 标志）')

})

// 16d：按住确认的激活时长。
test('16d 新键 uiHoldActivationDelay：默认 200（OsuConfigManager.cs:191 的 SetDefault(UIHoldActivationDelay, 200.0, 0.0, 500.0, 50.0)）；不在 tracked 白名单（:254 起的列表没有它）', () => {
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.uiHoldActivationDelay), 200)
  assert.equal(SETTINGS_SCHEMA.uiHoldActivationDelay.tracked, false)
})

// 20b：mania 三个设置键的默认值、域与 tracked（官方 ManiaRulesetConfigManager.cs，pinned-b11b274d）。
test('20b mania 键默认值：滚动速度 8（:24）、滚动方向 down（:25）、时值染色 false（:26，官方默认关）；只有滚动速度是 tracked（:44-53）', () => {
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed), 8)
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaScrollDirection), 'down')
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring), false)
  assert.equal(SETTINGS_SCHEMA.maniaScrollSpeed.tracked, true)
  assert.equal(SETTINGS_SCHEMA.maniaScrollDirection.tracked, false)
  assert.equal(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring.tracked, false)
})

test('bindPersistence：旧的菜单视差开关迁移成视差量（官方 OsuGame.cs:1405-1406：开 → 1，关 → 0）', async () => {
  for (const [legacy, want] of [
    [true, 1],
    [false, 0],
  ] as const) {
    resetSettingsStoreForTest()
    const kv = createFakeKv({ [SETTINGS_SCHEMA.menuParallax.key]: legacy })
    const { schedule, flushAll } = createManualScheduler()
    const unbind = await bindPersistence(kv, { schedule })
    assert.equal(getSetting(SETTINGS_SCHEMA.menuParallaxScale), want, `旧值 ${legacy}`)
    flushAll()
    assert.deepEqual(
      kv.setCalls.filter((call) => call.key === SETTINGS_SCHEMA.menuParallaxScale.key),
      [{ key: SETTINGS_SCHEMA.menuParallaxScale.key, value: want }],
      '迁移出的值要落盘一次，下次开机不再依赖旧键',
    )
    unbind()
  }
})

test('bindPersistence：视差量已经存过就不再被旧开关覆盖；两个键都没有时保持缺省 1', async () => {
  resetSettingsStoreForTest()
  const stored = createFakeKv({ [SETTINGS_SCHEMA.menuParallax.key]: false, [SETTINGS_SCHEMA.menuParallaxScale.key]: 1.4 })
  const unbindStored = await bindPersistence(stored)
  assert.equal(getSetting(SETTINGS_SCHEMA.menuParallaxScale), 1.4)
  unbindStored()

  resetSettingsStoreForTest()
  const empty = createFakeKv({})
  const unbindEmpty = await bindPersistence(empty)
  assert.equal(getSetting(SETTINGS_SCHEMA.menuParallaxScale), 1)
  assert.deepEqual(empty.setCalls, [], '没有旧键就没有迁移，开机不写回')
  unbindEmpty()
})
