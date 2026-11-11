// 16b S1 U5：过渡屏的时间轴。全部是时刻 → 数值的纯函数，断言的是官方 `file:line` 上的数：
// 650 / 1000 / 1250 ms 的各量，放行后 +300 / +600 ms 的退场，进场途中放行（releaseAtMs = 300）从那一刻的值起退，
// 以及 `t<0`、超过终点时不崩、返回端点值。
//
// 期望值写的是闭式（OutQuint = 1-(1-t)^5 等），不是复刻实现里的代码路径。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyEasing } from '../../storyboard/easing.ts'
import {
  EASING_IN_QUINT,
  EASING_NONE,
  EASING_OUT,
  EASING_OUT_QUINT,
  FOOTER_POP_OUT_MS,
  FOOTER_POP_OUT_UNITS,
  STAR_PILL_FADE_IN_MS,
  backgroundBrightnessAt,
  contentInDelayMs,
  footerPopOutAt,
  loaderVisualAt,
  playerEntryVisualAt,
  restartBackdropAlphaAt,
  starPillAlphaAt,
} from './loaderTimeline.ts'

/** 浮点比较：默认容差 1e-9，足够区分任何一个真实的口径错误（比如 OutQuint 与线性之间相差 0.03 以上）。 */
function near(actual: number, expected: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} 期望 ${expected}，实际 ${actual}`)
}

/** OutQuint 的闭式：1 - (1 - t)^5。 */
function outQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5)
}

// ---- 缓动序号：与框架 Easing 枚举的声明顺序对齐（Easing.cs） ----

test('U5 缓动序号：None=0、Out=1、OutQuint=13，且 applyEasing 按这些序号给出正确曲线', () => {
  assert.equal(EASING_NONE, 0)
  assert.equal(EASING_OUT, 1)
  assert.equal(EASING_OUT_QUINT, 13)

  near(applyEasing(EASING_OUT_QUINT, 0), 0)
  near(applyEasing(EASING_OUT_QUINT, 0.5), 0.96875)
  near(applyEasing(EASING_OUT_QUINT, 1), 1)

  // Out（序号 1）是二次的 t·(2-t)，不是线性；None（0）才是线性。
  near(applyEasing(EASING_OUT, 0.5), 0.75)
  near(applyEasing(EASING_NONE, 0.3), 0.3)
  // InOutQuart（序号 11）在 0.25 处是 8·t⁴。
  near(applyEasing(11, 0.25), 0.03125)
})

// ---- 进场（t 从 0 起算，没有放行） ----

test('U5 进场 t=0：内容缩放 0.7、alpha 0；元数据、卡片、侧栏都在屏外或透明；背景亮度 1；logo 透明', () => {
  const v = loaderVisualAt(0)
  near(v.contentScale, 0.7)
  near(v.contentAlpha, 0)
  near(v.metadataAlpha, 0)
  near(v.cardOffset, -1)
  near(v.cardAlpha, 0)
  near(v.sideOffset, 1)
  near(v.sideAlpha, 0)
  near(v.logoScale, 0.15)
  near(v.logoAlpha, 0)
  near(v.backgroundBrightness, 1)
  assert.equal(v.exited, false)
})

test('U5 内容 alpha：0→500 ms，OutQuint（250 ms 时为 0.96875，500 ms 恰好为 1）', () => {
  near(loaderVisualAt(250).contentAlpha, outQuint(0.5))
  near(loaderVisualAt(250).contentAlpha, 0.96875)
  assert.equal(loaderVisualAt(500).contentAlpha, 1)
})

test('U5 内容缩放：0.7→1，650 ms OutQuint（650 ms 恰好为 1；250 ms 处按闭式）', () => {
  near(loaderVisualAt(250).contentScale, 0.7 + 0.3 * outQuint(250 / 650), 'contentScale@250')
  assert.equal(loaderVisualAt(650).contentScale, 1)
})

test('U5 元数据：500 ms 前为 0，500→1000 ms OutQuint 淡入（750 ms 为 0.96875，1000 ms 恰好为 1）', () => {
  assert.equal(loaderVisualAt(499).metadataAlpha, 0)
  near(loaderVisualAt(750).metadataAlpha, 0.96875, 'metadataAlpha@750')
  assert.equal(loaderVisualAt(1000).metadataAlpha, 1)
})

test('U5 卡片：750 ms 前 alpha 0、横移 -1；750→1250 ms 的 alpha 是 Easing.Out，横移是 OutQuint', () => {
  assert.equal(loaderVisualAt(749).cardAlpha, 0)
  assert.equal(loaderVisualAt(749).cardOffset, -1)
  assert.equal(loaderVisualAt(750).cardAlpha, 0)
  assert.equal(loaderVisualAt(750).cardOffset, -1)

  const mid = loaderVisualAt(1000) // 750 之后 250 ms，即 500 ms 时长的一半
  near(mid.cardAlpha, 0.75, 'cardAlpha@1000（Easing.Out 在 0.5 处是 0.75）')
  near(mid.cardOffset, -1 + outQuint(0.5), 'cardOffset@1000')
  near(mid.cardOffset, -0.03125, 'cardOffset@1000 数值')

  const done = loaderVisualAt(1250)
  assert.equal(done.cardAlpha, 1)
  assert.equal(done.cardOffset, 0)
})

test('U5 侧栏：与卡片同时间，横移从 +1 到 0，alpha 同样是 Easing.Out', () => {
  assert.equal(loaderVisualAt(749).sideOffset, 1)
  near(loaderVisualAt(1000).sideAlpha, 0.75)
  near(loaderVisualAt(1000).sideOffset, 1 - outQuint(0.5), 'sideOffset@1000')
  assert.equal(loaderVisualAt(1250).sideOffset, 0)
  assert.equal(loaderVisualAt(1250).sideAlpha, 1)
})

test('U5 logo：350 ms 线性淡入，缩放恒为 0.15', () => {
  near(loaderVisualAt(175).logoAlpha, 0.5)
  assert.equal(loaderVisualAt(350).logoAlpha, 1)
  assert.equal(loaderVisualAt(0).logoScale, 0.15)
  assert.equal(loaderVisualAt(2000).logoScale, 0.15)
})

test('U5 背景压暗：进场后 200 ms 内线性从 1 到 0.8，之后保持 0.8（加载页上不回升）', () => {
  near(backgroundBrightnessAt(0, null), 1)
  near(backgroundBrightnessAt(100, null), 0.9)
  near(backgroundBrightnessAt(200, null), 0.8)
  near(backgroundBrightnessAt(1000, null), 0.8)
  near(loaderVisualAt(100).backgroundBrightness, 0.9)
})

// ---- 退场：放行（或 Esc）在 1800 ms，此时进场已经完成 ----

test('U5 退场起点（1800）：所有量与进场末值一致，尚未 exited', () => {
  const v = loaderVisualAt(1800, { releaseAtMs: 1800 })
  near(v.contentScale, 1)
  near(v.contentAlpha, 1)
  near(v.metadataAlpha, 1)
  near(v.cardOffset, 0)
  near(v.cardAlpha, 1)
  near(v.sideOffset, 0)
  near(v.sideAlpha, 1)
  near(v.logoAlpha, 1)
  near(v.backgroundBrightness, 0.8)
  assert.equal(v.exited, false)
})

test('U5 退场 +150 ms：内容缩放按 600 ms OutQuint 向 0.7，alpha 按 300 ms OutQuint 向 0', () => {
  const v = loaderVisualAt(1950, { releaseAtMs: 1800 })
  near(v.contentScale, 1 + (0.7 - 1) * outQuint(150 / 600), 'contentScale@+150')
  near(v.contentScale, 0.77119140625, 'contentScale@+150 数值')
  near(v.contentAlpha, 1 - outQuint(150 / 300), 'contentAlpha@+150')
  near(v.contentAlpha, 0.03125)
})

test('U5 退场 +150 ms：卡片 alpha 是 Easing.Out 的淡出，横移 OutQuint 向 -1（600 ms）', () => {
  const v = loaderVisualAt(1950, { releaseAtMs: 1800 })
  near(v.cardAlpha, 0.25)
  near(v.cardOffset, -outQuint(150 / 600), 'cardOffset@+150')
  near(v.cardOffset, -0.7626953125)
})

test('U5 退场 +150 ms：侧栏与卡片对称，横移向 +1', () => {
  const v = loaderVisualAt(1950, { releaseAtMs: 1800 })
  near(v.sideOffset, outQuint(150 / 600), 'sideOffset@+150')
  near(v.sideAlpha, 1 - outQuint(0.5))
})

test('U5 退场 +300 ms：exited 为真，内容与卡片 alpha 为 0，缩放 600 ms 还没走完', () => {
  const v = loaderVisualAt(2100, { releaseAtMs: 1800 })
  assert.equal(v.exited, true)
  near(v.contentAlpha, 0)
  near(v.cardAlpha, 0)
  near(v.sideAlpha, 0)
  near(v.logoAlpha, 0)
  near(v.contentScale, 1 + (0.7 - 1) * outQuint(0.5), 'contentScale@+300')
})

test('U5 退场 +299 ms 还没 exited；+300 ms 才 exited（CONTENT_OUT_DURATION）', () => {
  assert.equal(loaderVisualAt(2099, { releaseAtMs: 1800 }).exited, false)
  assert.equal(loaderVisualAt(2100, { releaseAtMs: 1800 }).exited, true)
})

test('U5 退场 +600 ms：缩放到 0.7，卡片与侧栏横移到端点（-1 与 +1）', () => {
  const v = loaderVisualAt(2400, { releaseAtMs: 1800 })
  assert.equal(v.contentScale, 0.7)
  assert.equal(v.cardOffset, -1)
  assert.equal(v.sideOffset, 1)
})

test('U5 退场：元数据自身 alpha 不随退场改变（它的过渡独立于内容层），只看它自己的时间轴', () => {
  assert.equal(loaderVisualAt(2100, { releaseAtMs: 1800 }).metadataAlpha, 1)
})

test('U5 退场：背景在放行那一刻从 0.8 回到 1，200 ms 线性（放行后 +100 ms 为 0.9）', () => {
  near(backgroundBrightnessAt(1800, 1800), 0.8)
  near(backgroundBrightnessAt(1900, 1800), 0.9)
  near(backgroundBrightnessAt(2000, 1800), 1)
  near(loaderVisualAt(1900, { releaseAtMs: 1800 }).backgroundBrightness, 0.9)
})

// ---- 进场途中放行：退场从那一刻的值起步（票面要求的 releaseAtMs = 300 用例） ----

test('U5 进场途中放行（releaseAtMs=300）：退场从放行那一刻的缩放与 alpha 起步，不是从 1 起步', () => {
  const atRelease = loaderVisualAt(300)
  const entryScaleAt300 = 0.7 + 0.3 * outQuint(300 / 650)
  const entryAlphaAt300 = outQuint(300 / 500)

  // 放行那一刻 = 进场值（退场的起点）。
  near(atRelease.contentScale, entryScaleAt300, 'contentScale@release')
  near(atRelease.contentAlpha, entryAlphaAt300, 'contentAlpha@release')
  assert.ok(atRelease.contentScale < 1, '放行发生在缩放结束之前，起点不能是 1')

  // 之后是连续的：放行后 1e-6 ms 与放行那一刻只差导数 × 1e-6，远小于 1e-6。
  const justAfter = loaderVisualAt(300 + 1e-6, { releaseAtMs: 300 })
  assert.ok(Math.abs(justAfter.contentScale - entryScaleAt300) < 1e-6, `contentScale 连续性：${justAfter.contentScale} 对 ${entryScaleAt300}`)
  assert.ok(Math.abs(justAfter.contentAlpha - entryAlphaAt300) < 1e-6, `contentAlpha 连续性：${justAfter.contentAlpha} 对 ${entryAlphaAt300}`)
})

test('U5 进场途中放行（releaseAtMs=300）：+150 ms 的 alpha 是 放行时 alpha × (1 - OutQuint(0.5))', () => {
  const entryAlphaAt300 = outQuint(300 / 500)
  const v = loaderVisualAt(450, { releaseAtMs: 300 })
  near(v.contentAlpha, entryAlphaAt300 * (1 - outQuint(0.5)), 'contentAlpha@450')
  near(v.contentAlpha, 0.98976 * 0.03125, 'contentAlpha@450 数值')
})

test('U5 进场途中放行（releaseAtMs=300）：+300 ms exited，缩放在 600 ms 时收到 0.7', () => {
  assert.equal(loaderVisualAt(600, { releaseAtMs: 300 }).exited, true)
  assert.equal(loaderVisualAt(599, { releaseAtMs: 300 }).exited, false)
  assert.equal(loaderVisualAt(900, { releaseAtMs: 300 }).contentScale, 0.7)
})

test('U5 进场途中放行（releaseAtMs=300）：元数据仍按自己的时间轴淡入（退场不打断它）', () => {
  near(loaderVisualAt(750, { releaseAtMs: 300 }).metadataAlpha, 0.96875)
})

test('U5 进场途中放行（releaseAtMs=300）：背景亮度从放行那一刻的值回升（放行时已经压到 0.8）', () => {
  // 进场只用 200 ms 把背景压到 0.8，所以放行在 300 ms 时亮度已经是 0.8，之后 200 ms 线性回到 1。
  near(backgroundBrightnessAt(300, 300), 0.8)
  near(backgroundBrightnessAt(400, 300), 0.9)
  near(backgroundBrightnessAt(500, 300), 1)
  // 放行比压暗还早（100 ms）：从 0.9 起回升，而不是从 0.8 起。
  near(backgroundBrightnessAt(100, 100), 0.9)
  near(backgroundBrightnessAt(200, 100), 0.95)
  near(backgroundBrightnessAt(300, 100), 1)
})

// ---- 边界：不崩，返回端点 ----

test('U5 负的 t：按进场起点处理，不抛异常', () => {
  const v = loaderVisualAt(-100)
  near(v.contentScale, 0.7)
  near(v.contentAlpha, 0)
  near(v.cardOffset, -1)
  near(v.backgroundBrightness, 1)
  assert.equal(v.exited, false)
  assert.equal(loaderVisualAt(-5, { releaseAtMs: -10 }).exited, false)
})

test('U5 超过退场终点的 t：返回端点，exited 为真', () => {
  const v = loaderVisualAt(10_000, { releaseAtMs: 1800 })
  assert.equal(v.exited, true)
  assert.equal(v.contentScale, 0.7)
  assert.equal(v.contentAlpha, 0)
  assert.equal(v.cardOffset, -1)
  assert.equal(v.sideOffset, 1)
  assert.equal(v.logoAlpha, 0)
})

// ---- 重开（16d：`PlayerLoader.OnResuming` → `contentIn()`，`PlayerLoader.cs:393-409,582-642`） ----
// 重开时过渡屏是同一个实例复位，元数据早已淡入（`:380-382` 只在 `OnEntering` 排一次），所以元数据 alpha 恒为 1。

test('U5 普通重开：内容照常 500 ms 淡入、650 ms 缩放（:614-618），元数据不再等 500 ms，卡片与侧栏 0 延迟出现（:622 delayBeforeSideDisplays=0）', () => {
  const v = loaderVisualAt(0, { restarted: true })
  near(v.contentScale, 0.7)
  near(v.contentAlpha, 0)
  near(v.metadataAlpha, 1, '元数据恒为 1')
  near(v.cardOffset, -1)
  near(v.cardAlpha, 0)
  const mid = loaderVisualAt(250, { restarted: true })
  near(mid.contentAlpha, outQuint(250 / 500))
  near(mid.contentScale, 0.7 + 0.3 * outQuint(250 / 650))
  near(mid.metadataAlpha, 1)
  near(mid.cardOffset, -1 + outQuint(250 / 500), '卡片横移从重开起算，不等 750 ms')
  near(mid.cardAlpha, applyEasing(EASING_OUT, 250 / 500))
  near(mid.sideOffset, 1 - outQuint(250 / 500))
  const done = loaderVisualAt(650, { restarted: true })
  near(done.contentScale, 1)
  near(done.contentAlpha, 1)
  near(done.cardOffset, 0)
})

test('U5 普通重开：logo 线性 350 ms 淡入（LogoArriving 的 FadeIn(350)，:470），背景亮度与首次进场相同', () => {
  near(loaderVisualAt(0, { restarted: true }).logoAlpha, 0)
  near(loaderVisualAt(175, { restarted: true }).logoAlpha, 0.5)
  near(loaderVisualAt(350, { restarted: true }).logoAlpha, 1)
  near(loaderVisualAt(100, { restarted: true }).backgroundBrightness, loaderVisualAt(100).backgroundBrightness)
})

test('U5 快速重开：内容 500 ms 之前不可见，之后 500 ms OutQuint 淡入，缩放一直是 1（:604-607）', () => {
  const early = loaderVisualAt(499, { restarted: true, quickRestart: true })
  near(early.contentAlpha, 0)
  near(early.contentScale, 1)
  near(loaderVisualAt(500, { restarted: true, quickRestart: true }).contentAlpha, 0)
  near(loaderVisualAt(750, { restarted: true, quickRestart: true }).contentAlpha, outQuint(250 / 500))
  near(loaderVisualAt(1000, { restarted: true, quickRestart: true }).contentAlpha, 1)
  near(loaderVisualAt(750, { restarted: true, quickRestart: true }).contentScale, 1)
})

test('U5 快速重开：元数据已显示，侧栏与提示卡不淡入（:586-611 只有普通分支里有 sideContent / disclaimers 的淡入）', () => {
  for (const t of [0, 300, 700, 1500]) {
    const v = loaderVisualAt(t, { restarted: true, quickRestart: true })
    near(v.metadataAlpha, 1, `metadata@${t}`)
    near(v.cardOffset, -1, `cardOffset@${t}`)
    near(v.cardAlpha, 0, `cardAlpha@${t}`)
    near(v.sideOffset, 1, `sideOffset@${t}`)
    near(v.sideAlpha, 0, `sideAlpha@${t}`)
  }
})

test('U5 快速重开：logo 等 500 ms 再线性淡入 350 ms（LogoArriving 的 Delay(500).FadeIn(350)，:464-468）；背景不压暗（:516、:525）', () => {
  near(loaderVisualAt(499, { restarted: true, quickRestart: true }).logoAlpha, 0)
  near(loaderVisualAt(675, { restarted: true, quickRestart: true }).logoAlpha, 0.5)
  near(loaderVisualAt(850, { restarted: true, quickRestart: true }).logoAlpha, 1)
  for (const t of [0, 100, 400, 2000]) near(loaderVisualAt(t, { restarted: true, quickRestart: true }).backgroundBrightness, 1, `brightness@${t}`)
})

test('U5 快速重开中途放行：内容从那一刻的 alpha 起退，缩放从 1 起退，卡片仍在屏外', () => {
  const atRelease = loaderVisualAt(700, { restarted: true, quickRestart: true })
  const v = loaderVisualAt(700 + 150, { restarted: true, quickRestart: true, releaseAtMs: 700 })
  near(v.contentAlpha, atRelease.contentAlpha * (1 - outQuint(150 / 300)))
  near(v.contentScale, 1 + (0.7 - 1) * outQuint(150 / 600))
  near(v.cardOffset, -1)
  assert.equal(loaderVisualAt(700 + 300, { restarted: true, quickRestart: true, releaseAtMs: 700 }).exited, true)
  assert.equal(loaderVisualAt(700 + 299, { restarted: true, quickRestart: true, releaseAtMs: 700 }).exited, false)
})

test('U5 首次进场不受重开参数影响：缺省参数与 restarted: false 逐项相同', () => {
  assert.deepEqual(loaderVisualAt(700, { restarted: false }), loaderVisualAt(700))
  assert.deepEqual(loaderVisualAt(2000, { releaseAtMs: 1800, restarted: false }), loaderVisualAt(2000, { releaseAtMs: 1800 }))
})

test('U5 装配 Player 的时刻：首次进场与普通重开等缩放走完（650 ms，:616-620），快速重开立即（:602 prepareNewPlayer）', () => {
  assert.equal(contentInDelayMs({}), 650)
  assert.equal(contentInDelayMs({ restarted: true }), 650)
  assert.equal(contentInDelayMs({ restarted: true, quickRestart: true }), 0)
})

test('U5 重开时背景替身：普通重开 250 ms 线性盖上（旧 Player 的 FadeOut(250)，Player.cs:1286-1288），快速重开一开始就盖满（被黑层盖着）', () => {
  near(restartBackdropAlphaAt(0, {}), 1, '首次进场不渐入')
  near(restartBackdropAlphaAt(0, { restarted: true }), 0)
  near(restartBackdropAlphaAt(125, { restarted: true }), 0.5)
  near(restartBackdropAlphaAt(250, { restarted: true }), 1)
  near(restartBackdropAlphaAt(10_000, { restarted: true }), 1)
  near(restartBackdropAlphaAt(0, { restarted: true, quickRestart: true }), 1)
})

// ---- Player 入场（Player.cs:1113-1163） ----

test('U5 Player 入场 t=0：整屏缩放 0.7、alpha 0、内容 alpha 0', () => {
  const v = playerEntryVisualAt(0)
  near(v.scale, 0.7)
  near(v.alpha, 0)
  near(v.contentAlpha, 0)
})

test('U5 Player 入场：缩放 750 ms OutQuint；250 ms 之前整屏 alpha 为 0，之后 250 ms 线性淡入（Delay 加在起点上）', () => {
  near(playerEntryVisualAt(250).scale, 0.7 + 0.3 * outQuint(250 / 750), 'scale@250')
  assert.equal(playerEntryVisualAt(250).alpha, 0)
  near(playerEntryVisualAt(375).alpha, 0.5, 'alpha@375（250→500 线性的中点）')
  assert.equal(playerEntryVisualAt(500).alpha, 1)
  near(playerEntryVisualAt(375).scale, 0.7 + 0.3 * 0.96875, 'scale@375')
  assert.equal(playerEntryVisualAt(750).scale, 1)
})

test('U5 Player 入场：游玩内容 750 ms OutQuint 淡入', () => {
  near(playerEntryVisualAt(250).contentAlpha, outQuint(1 / 3), 'contentAlpha@250')
  assert.equal(playerEntryVisualAt(750).contentAlpha, 1)
})

test('U5 Player 入场：负的 t 与超过终点的 t 都返回端点，不抛异常', () => {
  assert.deepEqual(playerEntryVisualAt(-10), { scale: 0.7, alpha: 0, contentAlpha: 0 })
  assert.deepEqual(playerEntryVisualAt(5000), { scale: 1, alpha: 1, contentAlpha: 1 })
})

// ---- 16b 修复轮：星级胶囊淡入、页脚下沉 ----

test('U5 星级胶囊：从第一次有值起 300 ms InQuint 淡入（0.5 处 = 0.5^5），之前为 0，之后为 1', () => {
  assert.equal(EASING_IN_QUINT, 12)
  assert.equal(STAR_PILL_FADE_IN_MS, 300)
  near(applyEasing(EASING_IN_QUINT, 0.5), 0.03125, 'InQuint 序号 12 是 t^5')
  near(starPillAlphaAt(-1), 0)
  near(starPillAlphaAt(0), 0)
  near(starPillAlphaAt(150), Math.pow(0.5, 5), '150 ms 处 = 0.5^5')
  near(starPillAlphaAt(240), Math.pow(0.8, 5), '240 ms 处 = 0.8^5')
  near(starPillAlphaAt(300), 1)
  near(starPillAlphaAt(10_000), 1)
})

test('U5 页脚下沉：500 ms OutQuint，300 ms 处走完 1-0.4^5，之前 0，之后 1', () => {
  assert.equal(FOOTER_POP_OUT_MS, 500)
  assert.equal(FOOTER_POP_OUT_UNITS, 75)
  near(footerPopOutAt(-5), 0)
  near(footerPopOutAt(0), 0)
  near(footerPopOutAt(250), outQuint(0.5))
  near(footerPopOutAt(300), outQuint(0.6))
  assert.ok(footerPopOutAt(300) > 0.98, '本模块退场只有 300 ms，此刻页脚已下沉 98% 以上')
  near(footerPopOutAt(500), 1)
  near(footerPopOutAt(9999), 1)
})
