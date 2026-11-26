// 32d：设置条目（声像、首次断连、连击色归一化、首个物件增强可见、帧率上限）、分区结构与改键子面板（E6）的端到端 spec。
//
// 2a 写的，2b 第一次在本机独显上跑：
//   node tools/local/e2e.mjs 32d 42105 --gpu --trace off tests/32d-settings-entries.spec.ts
// 票面依据：`.scratch/rebuild/issues/32d-settings-missing-entries.md`「验收条件」第 2 条；帧率那一条按「第一阶段审查」裁定 1 改过。
//
// 每条测试旁的「拔线」写的是：把哪一行怎么改，这条测试应当变红。拔线只在 `node tools/local/mut-copy.mjs` 建的副本里做，不改工作树。
//
// 读数全部走只读钩子或控件本身，不改产品状态：
//   E1 `addInitScript` 包住 `BaseAudioContext.prototype.createStereoPanner`，把节点记进 `window.__owPanners`，读 `pan.value`（不改产品代码）。
//   E2 `installHitchProbe` + `comboBreakStarts`（`tests/helpers/hitch19cProbe.ts`）。
//   E3 `window.__owComboColourAt(i)`（`src/screens/Gameplay.svelte`，即 `currentSkin.getComboColour`，渲染取色用的是同一个函数）。
//   E4 `readAt` + `findObject`（`tests/helpers/visibility22h4.ts`）读 `__owVisibility()` 的 `approachVisible`。
//   E5 控件本身的 `value`（选项、刷新前后）。
//
// 设置抽屉在游玩中打不开（32c），所以每个设置都在选歌页改完、再开局；「改完不刷新页面就生效」由 E3 的同页会话与 E1 的同页开局体现。
// E6 改键子面板（D304）读几何（`getBoundingClientRect`，侧栏宽、主内容左边缘）、焦点（`document.activeElement`）与行数，不读产品内部状态。

import { dropdownOptions, selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { installHitchProbe, readHitchProbe, comboBreakStarts } from './helpers/hitch19cProbe'
import { disableBreakLighten, pauseOnce } from './helpers/catch19f-page'
import { collectPageErrors } from './helpers/pageErrors'
import { startWithMods, readAt, findObject, osuMap, OSU, stageBox } from './helpers/visibility22h4'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { comboColourAt as defaultComboColourAt } from '../src/skin/colours.ts'
import { openLibrary } from './helpers/songSelect43m'
import { SET_A, bgOsz, readBackground, waitForSettledImage } from './helpers/songSelect43q'

/** `osuMap`（`visibility22h4-fixtures.ts`）的前两个圆：#0 在 (120,120) 的 12000 ms，#1 在 (392,120) 的 13000 ms。 */
const FIRST = { x: 120, y: 120, timeMs: 12000 } as const
const SECOND = { x: 392, y: 120, timeMs: 13000 } as const

/** `bindPersistence` 的写回有 100 ms 防抖，页面隐藏时的写出不保证提交（见 `src/settings/store.ts` `bindPersistence` 头注释），刷新前须等落盘。 */
const PERSIST_WAIT_MS = 600

/** 感知亮度 P：标准 HSP 公式 `sqrt(0.299·R² + 0.587·G² + 0.114·B²)`，读数是 0..255 的整数。
 *  这是官方 `HSPAColour.ToColor4()` 的逆运算所对应的 P（把 P 设成 0.6 再转回 RGB，得到的颜色按这条公式量就是 0.6），所以 amount = 1 时读到的 0.6 ± 0.01 用它量。
 *  官方正向的构造函数 `HSPAColour(Color4)` 里 P 的写法多了一个怪处（`B + B·p_b`，见 `src/skin/import/hspaColour.ts` 头注释），那一份只用来算起点的 P，
 *  不是目标的度量；2a 起草时误用了它，2b 第一次运行 amount = 1 读到 0.806（标准公式下为 0.600）才发现。 */
function perceivedBrightness(c: { r: number; g: number; b: number }): number {
  const r = c.r / 255
  const g = c.g / 255
  const b = c.b / 255
  return Math.sqrt(r * r * 0.299 + g * g * 0.587 + b * b * 0.114)
}

/** E3 读第几个连击色：内置默认色表的第 1 个（黄，`src/skin/colours.ts`）。第 0 个（红）的原始 P 是 0.566，离目标 0.6 只有 0.034，方向判断没有区分力。 */
const E3_COLOUR_INDEX = 1

/** E3 传给 `__owComboColourAt` 的连击序号。官方连击序号从 1 起（`OsuHitObject.cs:185-209`，第一个连击是 1；48g 起内置层按 `ComboIndex` 取、谱面层按 `ComboIndexWithOffsets` 取，钩子只传一个序号时两层同号），
 *  39e 之后 `DefaultSkin.getComboColour(index)` 取内置色表的第 `index − 1` 个（内置外观不变：序号 1 仍是色表第 0 色），
 *  所以色表第 `E3_COLOUR_INDEX` 个对应序号 `E3_COLOUR_INDEX + 1`。
 *  原值 → 新值（32d 修复）：39e 之前序号从 0 起，E3 直接传 `E3_COLOUR_INDEX`（1）；39e 之后传 1 读到的是色表第 0 个（红），与期望的黄不符。 */
const E3_COMBO_INDEX = E3_COLOUR_INDEX + 1

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

/** 等游戏时间到 `timeMs`（`__owCurrentTrackTimeMs`，`App.svelte` 装的全局钩子）。 */
async function waitForTrackTime(page: Page, timeMs: number): Promise<void> {
  await page.waitForFunction((t) => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t, timeMs, {
    polling: 'raf',
  })
}

/** 在 osu 坐标 (x, y) 处点一下，时刻到了才发（与 `gameplay-hitsounds.spec.ts` 的 `driveCircleClicks` 同一手法，那边的没有导出）。 */
async function clickCircle(page: Page, c: { x: number; y: number; timeMs: number }): Promise<void> {
  const stage = await stageBox(page)
  const canvas = createOsuPlayfieldTransform(stage.width, stage.height).toCanvas(c.x, c.y)
  const target = { clientX: stage.left + canvas.x, clientY: stage.top + canvas.y, timeMs: c.timeMs }
  await page.evaluate(async (t) => {
    const now = (): number => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
    while (now() < t.timeMs) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    }
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const init = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
    stageEl.dispatchEvent(new PointerEvent('pointerdown', init))
    stageEl.dispatchEvent(new PointerEvent('pointerup', init))
  }, target)
}

/** 第一个圆点中（连击 1），第二个圆放过（判成 miss，连击 1 → 0）；返回这一局里断连音的 start() 次数。 */
async function countComboBreakSounds(page: Page): Promise<number> {
  await clickCircle(page, FIRST)
  await waitForTrackTime(page, SECOND.timeMs + 800) // miss 判定窗之后，断连音（若有）已经起播
  return comboBreakStarts(await readHitchProbe(page)).length
}

/** E1 的读数：每个 `createStereoPanner` 节点按创建顺序记进 `window.__owPanners`。 */
async function installPannerLog(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __owPanners: { pan: { value: number } }[] }
    w.__owPanners = []
    const proto = BaseAudioContext.prototype
    const original = proto.createStereoPanner
    proto.createStereoPanner = function (this: BaseAudioContext): StereoPannerNode {
      const node = original.call(this)
      w.__owPanners.push(node)
      return node
    }
  })
}

async function panCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owPanners: unknown[] }).__owPanners.length)
}

async function panValuesFrom(page: Page, from: number): Promise<number[]> {
  return page.evaluate(
    (start) => (window as unknown as { __owPanners: { pan: { value: number } }[] }).__owPanners.slice(start).map((n) => n.pan.value),
    from,
  )
}

async function comboColourAt(page: Page, index: number): Promise<{ r: number; g: number; b: number }> {
  return page.evaluate((i) => {
    const hook = (window as unknown as { __owComboColourAt?: (index: number) => { r: number; g: number; b: number } }).__owComboColourAt
    if (!hook) throw new Error('__owComboColourAt 不存在（游玩还没挂载？）')
    return hook(i)
  }, index)
}

// ───────────────────────────────────────────────────────────────────────────────
// E1 声像强度（滑块，百分比，默认 20%）：改到 0 时命中音居中；改到 100 时偏左的圆的声像明显偏左。
// 公式 `panFor(position, level) = level · 2 · (position − 0.5)`（`src/audio/sampleResolution.ts:138`），position = x / 512。
// ───────────────────────────────────────────────────────────────────────────────

test('E1a 声像强度为 0：命中音的 StereoPannerNode.pan 全部为 0（居中）', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page) // 必须在 gotoSongSelect 之前（addInitScript）
  await installPannerLog(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-hitsound-positional-level').fill('0')
  await closeSettings(page)
  const m = osuMap(-32901)
  await startWithMods(page, m.osz, m.name, [])
  const before = await panCount(page)
  await clickCircle(page, FIRST)
  await waitForTrackTime(page, FIRST.timeMs + 300)
  const pans = await panValuesFrom(page, before)
  expect(pans.length, '点中第一个圆之后应当有命中音的节点被创建（否则下面的 every 是空真）').toBeGreaterThan(0)
  for (const p of pans) expect(p, '声像强度为 0 时命中音必须居中').toBe(0)
  expect(errors).toEqual([])
  // 拔线（E1a 红）：`src/audio/applyHitSoundSettings.ts` 第 26 行 `target.setPanLevel(getSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel))` 删掉
  //   ⇒ 进屏时 SamplePlayer 停在默认 0.2（`SamplePlayer.ts:83`），x=120 的圆 pan = −0.11，非 0。
})

test('E1b 声像强度为 100：偏左的圆（x=120，position≈0.23）的命中音 pan ≤ −0.5（默认 0.2 时只有 −0.11）', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installPannerLog(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-hitsound-positional-level').fill('100')
  await closeSettings(page)
  const m = osuMap(-32902)
  await startWithMods(page, m.osz, m.name, [])
  const before = await panCount(page)
  await clickCircle(page, FIRST)
  await waitForTrackTime(page, FIRST.timeMs + 300)
  const pans = await panValuesFrom(page, before)
  expect(pans.length, '点中第一个圆之后应当有命中音的节点被创建').toBeGreaterThan(0)
  // 2 · (120/512 − 0.5) = −0.531 ⇒ 舍入到 −0.53（`panFor` 的两位小数）。
  expect(Math.min(...pans), '声像强度为 100 时，偏左的圆的命中音应明显偏左').toBeLessThanOrEqual(-0.5)
  expect(errors).toEqual([])
  // 拔线（E1b 红）：同 E1a 的第 26 行删掉 ⇒ 声像停在 0.2，pan = −0.11，`≤ −0.5` 不成立。
})

// ───────────────────────────────────────────────────────────────────────────────
// E2 首次断连（开关，默认开）：关掉后，连击 20 以下的首次断连不播断连音；默认开着时同样的一局播 1 次。
// 判据（`src/audio/sampleResolution.ts:167-169`）：newCombo = 0、oldCombo > 0，且 oldCombo > 20 或（alwaysPlayFirst 且未发生过首次断连）。
// ───────────────────────────────────────────────────────────────────────────────

test('E2a 首次断连关掉：连击 1 时断连不播音（断连音 start() 次数为 0）', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installHitchProbe(page) // 必须在 gotoSongSelect 之前（addInitScript）
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-always-first-combo-break-toggle').uncheck()
  await closeSettings(page)
  const m = osuMap(-32903)
  await startWithMods(page, m.osz, m.name, [])
  expect(await countComboBreakSounds(page), '关掉之后，20 连击以下的首次断连不应播音').toBe(0)
  expect(errors).toEqual([])
  // 拔线（E2a 红）：`src/audio/applyHitSoundSettings.ts` 第 25 行 `target.setAlwaysPlayFirstComboBreak(getSetting(...))` 删掉
  //   ⇒ SamplePlayer 保持默认 true（`SamplePlayer.ts:226`），同一局播 1 次，E2a 红。
})

test('E2b 首次断连默认开：同一局里断连音至少播 1 次（非空对照，证明钩子读得到断连音）', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installHitchProbe(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const m = osuMap(-32904)
  await startWithMods(page, m.osz, m.name, [])
  expect(await countComboBreakSounds(page), '默认开着时，首次断连应播音').toBeGreaterThanOrEqual(1)
  expect(errors).toEqual([])
  // 拔线：无（这是 E2a 的对照；若它也红，说明探针或断连判据坏了，E2a 的 0 不可信）。
})

// ───────────────────────────────────────────────────────────────────────────────
// E3 连击色归一化（滑块，百分比，默认 20%）：改值后，开局读到的连击色随之变化（0 为原色，1 为感知亮度 0.6，0.2 为默认，在两者之间）。
// 三个会话：每次重新打开页面后在选歌页改值（默认那次不改），再开局读一次（改值到开局之间不刷新）。
// 读数按票面第 2 条改成感知亮度 P（官方 `DrawableHitObject.cs:577-582` 把颜色朝 P=0.6 插值）；0 与 1 的方向写法见 2a 审查裁定 5。
// ───────────────────────────────────────────────────────────────────────────────

test('E3 连击色归一化：0 时与原连击色相同；默认 0.2 介于原色与目标之间；1 时感知亮度在 0.6 ± 0.01', async ({ page }) => {
  test.setTimeout(420_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  const m = osuMap(-32905)

  /** 重新打开页面（`gotoSongSelect` 是 page.goto），percent 非空时在选歌页里把滑块改到那个值，再开局读第一个连击色。 */
  async function sessionColour(percent: number | null): Promise<{ r: number; g: number; b: number }> {
    await gotoSongSelect(page)
    await disableBreakLighten(page) // `pauseOnce` 等 dim 到 0.7：首个物件在 12000 ms，开场之前算间奏（0.4）
    if (percent !== null) {
      await openSettings(page)
      const slider = page.getByTestId('settings-combo-colour-normalisation')
      await slider.fill(String(percent))
      await expect(slider, '滑块读回刚填的值（范围 0–100，对应 0–1）').toHaveValue(String(percent))
      await closeSettings(page)
    }
    await startWithMods(page, m.osz, m.name, [])
    await pauseOnce(page)
    return comboColourAt(page, E3_COMBO_INDEX)
  }

  // 原连击色：这张谱面没有自带连击色、玩家也没导入皮肤，所以是内置默认色表的第 E3_COLOUR_INDEX 个（`src/skin/colours.ts`）。归一化前的值。
  const raw = defaultComboColourAt(E3_COLOUR_INDEX)
  const target = 0.6 // 官方 HSPA 的目标感知亮度（`DrawableHitObject.cs:577-582`）

  const colourDefault = await sessionColour(null) // 0.2
  const colourZero = await sessionColour(0)
  const colourOne = await sessionColour(100)

  const pRaw = perceivedBrightness(raw)
  expect(colourZero, '归一化设成 0：读到的就是原连击色').toEqual(raw)
  expect(Math.abs(pRaw - target), '夹具前提：原色的感知亮度离 0.6 要够远，否则下面的方向判断没有区分力').toBeGreaterThan(0.05)
  const pDefault = perceivedBrightness(colourDefault)
  const pOne = perceivedBrightness(colourOne)
  expect(Math.abs(pOne - target), `设成 1：感知亮度 ${pOne.toFixed(3)} 应在 0.6 ± 0.01`).toBeLessThanOrEqual(0.01)
  // 默认 0.2 在原色与目标之间：离目标比原色近，且没有到达。
  expect(Math.abs(pDefault - target), '默认 0.2 比原色更靠近 0.6').toBeLessThan(Math.abs(pRaw - target))
  expect(Math.abs(pDefault - target), '默认 0.2 还没到 0.6').toBeGreaterThan(Math.abs(pOne - target))
  expect(errors).toEqual([])
  // 拔线（E3 红）：`src/skin/currentSkin.ts` 里 `subscribeSetting(SETTINGS_SCHEMA.comboColourNormalisation, …)` 那一行删掉
  //   ⇒ 会话 B 改值后，当前皮肤仍是开局前的 0.2（工厂创建时同步的值），两次读数相同，E3 红。
})

// ───────────────────────────────────────────────────────────────────────────────
// E4 首个物件增强可见（开关，默认开）：HD 下第一个圆保留 approach circle；关掉后它和别的圆一样不显示。
// 官方出处：`ModWithVisibilityAdjustment.cs:76-85`（增强态只对第一个物件）；本仓 `OsuPlayfieldRenderer.ts:613、631`。
// 读数时刻 11700 ms 与 `22h4-hd-alpha.spec.ts` 的 E1 相同（第一个圆 S = 12000）。
// ───────────────────────────────────────────────────────────────────────────────

test('E4a 首个物件增强可见（默认开）：HD 下第一个圆 approachVisible 为 true', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page)
  const m = osuMap(-32906)
  await startWithMods(page, m.osz, m.name, ['hd'])
  await pauseOnce(page)
  const snap = await readAt(page, 11700)
  expect(snap.hidden, '钩子回报 hidden 应为真（HD 真的传进了渲染器）').toBe(true)
  expect(findObject(snap, 'circle', OSU.firstMs)?.approachVisible).toBe(true)
  expect(errors).toEqual([])
  // 拔线（E4a 红）：无，这是 E4b 的对照；若它也红，先查 HD 本身（22h4-hd-alpha 的 E1 同一读数）。
})

test('E4b 首个物件增强可见（关）：HD 下第一个圆 approachVisible 为 false', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page)
  await openSettings(page)
  await page.getByTestId('settings-first-object-visibility-toggle').uncheck()
  await closeSettings(page)
  const m = osuMap(-32907)
  await startWithMods(page, m.osz, m.name, ['hd'])
  await pauseOnce(page)
  const snap = await readAt(page, 11700)
  expect(snap.hidden, '钩子回报 hidden 应为真').toBe(true)
  expect(findObject(snap, 'circle', OSU.firstMs)?.approachVisible, '关掉后第一个圆不应保留 approach circle').toBe(false)
  expect(errors).toEqual([])
  // 拔线（E4b 红）：`src/screens/Gameplay.svelte` 里 `visibilityConfigFor(…)` 的第四个参数（`increaseFirstObjectVisibility`，约 :250 起）
  //   改成 `{}` 或 `{ increaseFirstObjectVisibility: true }` ⇒ 关掉后 approachVisible 仍为 true，E4b 红。
})

// ───────────────────────────────────────────────────────────────────────────────
// E5 帧率上限（下拉，默认 2 倍刷新率）：五档按官方顺序（VSync、2x、4x、8x、Unlimited）；改值后刷新页面读回新值；搜「帧率」「fps」都能找到它。
// 票面「第一阶段审查」裁定 1 的验收条款：从真实入口找到这一项；5 档按官方顺序，默认 2x；改值后刷新页面，读到的是新值；搜「fps」「帧率」能找到它。
// 注意：brief 第 9 条写的是「搜「帧率」「fps」只剩帧率上限一项」，比票面严。FPS 表的标签也含 fps/帧率（官方 FilterTerms 含标签），所以这里按票面断言「能找到」。
// ───────────────────────────────────────────────────────────────────────────────

test('E5 帧率上限：五档按官方顺序、默认 2x；改值后刷新读回新值；搜「帧率」「fps」能找到它', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const select = page.getByTestId('settings-frame-limit-select')
  const options = await dropdownOptions(select)
  expect(options.map((o) => o.value), '五档按官方 FrameSync.cs:11-26 的顺序').toEqual(['vsync', 'limit2x', 'limit4x', 'limit8x', 'unlimited'])
  expect(options.map((o) => o.label)).toEqual(['垂直同步', '2 倍刷新率', '4 倍刷新率', '8 倍刷新率', '基本不限制'])
  await expect(select, '默认 2x（FrameworkConfigManager.cs:42）').toHaveAttribute('data-value', 'limit2x')

  await selectOption(select, 'limit4x')
  await expect(select).toHaveAttribute('data-value', 'limit4x')
  await page.waitForTimeout(PERSIST_WAIT_MS)
  await closeSettings(page)
  await reloadToSongSelect(page)
  await openSettings(page)
  await expect(page.getByTestId('settings-frame-limit-select'), '刷新后读回改过的值').toHaveAttribute('data-value', 'limit4x')

  for (const q of ['帧率', 'fps']) {
    await page.getByTestId('settings-search').fill(q)
    await expect(page.getByTestId('settings-frame-limit-select'), `搜「${q}」应能找到帧率上限`).toBeVisible()
    // 2a 审查裁定 2：官方搜 fps 时帧率上限（关键词 fps）与「Show FPS」（标签含 FPS）都在；其余条目隐藏。
    await expect(page.getByTestId('settings-fps-toggle'), `搜「${q}」FPS 表也在`).toBeVisible()
    const visibleControls: string[] = []
    for (const el of await page.locator('.settings-screen :is(input, button[role="combobox"])[data-testid^="settings-"]').all()) {
      const id = (await el.getAttribute('data-testid')) ?? ''
      if (id === 'settings-search' || id.startsWith('settings-keybinds-subpanel')) continue
      if (await el.isVisible()) visibleControls.push(id)
    }
    expect(visibleControls.sort(), `搜「${q}」：除搜索框外只剩帧率上限与 FPS 表`).toEqual(['settings-fps-toggle', 'settings-frame-limit-select'])
  }
  expect(errors).toEqual([])
  // 拔线（E5 红）：`src/settings/SettingsScreen.svelte` 的 `onFrameSyncChange` 里 `setSetting(SETTINGS_SCHEMA.frameSync, frameSync)`（约 :120）删掉
  //   ⇒ 改值只改了控件，刷新后读回默认 limit2x，断言「读回 limit4x」红。
})

// E7 选歌页背景模糊（43q 交来的设置项）：官方 `SongSelectSettings.cs:54-58`（界面分区的「选歌」小节，Caption「Background blur」，
// `OsuSetting.SongSelectBackgroundBlur`，默认关，`OsuConfigManager.cs:68`）；开着时选歌页背景固定模糊 20（`SongSelect.cs:853`）。
// 读数是选歌页背景的只读钩子 `__owSongSelectBackground().blurPx`（43q 的钩子，不改产品状态）；开关本身用控件操作，不走 `__owSetSongSelectBackgroundBlur`。
test('E7 选歌页背景模糊：设置页「用户界面 > 选歌」里默认关；打开后选歌页背景模糊为 20，关掉恢复 0；刷新后读回；搜「模糊」「blur」「选歌」找得到它', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await openLibrary(page, [bgOsz(SET_A)], 1)
  await waitForSettledImage(page, SET_A.bg!.file)
  expect((await readBackground(page)).blurPx, '默认关：背景不糊').toBe(0)

  await openSettings(page)
  const sub = page.getByTestId('settings-subsection-interface-song-select')
  await expect(sub.locator('h3'), '小节标题照官方 Song Select').toHaveText('选歌')
  const toggle = page.getByTestId('settings-song-select-background-blur-toggle')
  await expect(sub.getByTestId('settings-song-select-background-blur-toggle'), '开关在选歌小节下').toHaveCount(1)
  await expect(
    page.getByTestId('settings-section-interface').locator('[data-testid^="settings-subsection-"]'),
    '用户界面分区：通用、主菜单、选歌（官方 UserInterfaceSection.cs:26-28；通用小节由 16d 的「按住确认的激活时长」建）',
  ).toHaveCount(3)
  await expect(toggle, '默认关（OsuConfigManager.cs:68）').not.toBeChecked()

  await toggle.check()
  await expect.poll(async () => (await readBackground(page)).blurPx, { message: '打开后选歌页背景模糊 20（SongSelect.cs:853）', timeout: 5000 }).toBe(20)
  await toggle.uncheck()
  await expect.poll(async () => (await readBackground(page)).blurPx, { message: '关掉恢复 0', timeout: 5000 }).toBe(0)

  // 刷新后读回：打开、等落盘、刷新，设置页里仍是开，背景是糊的。
  await toggle.check()
  await page.waitForTimeout(PERSIST_WAIT_MS)
  await closeSettings(page)
  await reloadToSongSelect(page)
  await waitForSettledImage(page, SET_A.bg!.file)
  await expect.poll(async () => (await readBackground(page)).blurPx, { message: '刷新后仍是 20', timeout: 5000 }).toBe(20)
  await openSettings(page)
  await expect(page.getByTestId('settings-song-select-background-blur-toggle'), '刷新后读回开').toBeChecked()

  // 搜索：官方标题 Song Select、Caption Background blur 与中文别名都能找到它；别的开关（主菜单提示）不在。
  for (const q of ['模糊', 'blur', '选歌']) {
    await page.getByTestId('settings-search').fill(q)
    await expect(page.getByTestId('settings-song-select-background-blur-toggle'), `搜「${q}」应能找到背景模糊`).toBeVisible()
    await expect(page.getByTestId('settings-menu-tips-toggle'), `搜「${q}」主菜单提示不在`).toBeHidden()
  }
  expect(errors).toEqual([])
  // 拔线（E7 红，由先红后绿满足）：`src/screens/SongSelect.svelte` 的 `backgroundBlurEnabled` 不订阅 `SETTINGS_SCHEMA.songSelectBackgroundBlur`
  //   ⇒ 勾上开关背景仍是 0，「打开后模糊 20」红；`SettingsScreen.svelte` 的 `toggleSongSelectBackgroundBlur` 里 `setSetting` 删掉 ⇒ 同红。
})

// ───────────────────────────────────────────────────────────────────────────────
// S1 分区结构：分区与小节按官方顺序出现（DOM 与导航一致）。官方分区顺序见 `SettingsOverlay.cs:37-47`（General、Skin、Input、UserInterface、Gameplay、Ruleset、Audio、Graphics…），
// 本仓只建有条目的分区，所以是官方顺序的子序列。
// ───────────────────────────────────────────────────────────────────────────────

test('S1 分区结构：分区、导航、小节都按官方顺序出现', async ({ page }) => {
  test.setTimeout(120_000)
  await gotoSongSelect(page)
  await openSettings(page)

  const sections = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('section[data-section]')).map((el) => el.dataset.section))
  expect(sections, 'DOM 里分区的顺序').toEqual(['general', 'skin', 'input', 'interface', 'gameplay', 'ruleset', 'audio', 'graphics', 'maintenance'])

  const nav = await page
    .locator('[data-testid^="settings-nav-"]')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace('settings-nav-', '')))
  expect(nav, '导航的顺序与 DOM 一致').toEqual(['general', 'skin', 'input', 'interface', 'gameplay', 'ruleset', 'audio', 'graphics', 'maintenance'])

  const subsections = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="settings-subsection-"]')).map((el) =>
      (el.dataset.testid ?? '').replace('settings-subsection-', ''),
    ),
  )
  expect(subsections, '小节的顺序：界面内 通用、主菜单、选歌（UserInterfaceSection.cs:26-28）；维护内 谱面、皮肤、成绩、模组预设（300；MaintenanceSection.cs:22-33，通用与收藏夹不做）；游玩内 通用、音频、谱面、背景、HUD、输入、Mods 与官方 GameplaySection.cs:24-32 一致（37b 起有背景，05c 起有通用）；规则集按 osu、taiko、mania；音频内 音量、偏移调整（AudioSection.cs:28-33，09b 起有偏移调整，音频设备小节不建）；皮肤分区没有小节（SkinSection.cs 控件直接放在分区下）；33 段 A 起最前是通用 > 语言（GeneralSection.cs:25-26）；41 起语言之前多一个快捷操作（GeneralSection.cs:24 → QuickActionSettings.cs:24）').toEqual([
    'general-quick-actions',
    'general-language',
    'input-binding',
    'input-mouse',
    'interface-general',
    'interface-main-menu',
    'interface-song-select',
    'gameplay-general',
    'gameplay-audio',
    'gameplay-beatmap',
    'gameplay-background',
    'gameplay-hud',
    'gameplay-input',
    'gameplay-mods',
    'ruleset-osu',
    'ruleset-taiko',
    'ruleset-mania',
    'audio-volume',
    'audio-offset',
    'graphics-renderer',
    'maintenance-beatmaps',
    'maintenance-skins',
    'maintenance-scores',
    'maintenance-mod-presets',
  ])
  // 拔线（S1 红）：`src/settings/SettingsScreen.svelte` 里 `settings-section-graphics` 那一段挪到 `audio` 之前 ⇒ DOM 顺序变了，S1 红。
})

// ───────────────────────────────────────────────────────────────────────────────
// E6 改键子面板（D304，官方 `SettingsOverlay.cs:107-132`、`BindingSettings.cs:18-28`、`KeyBindingPanel.cs`、`SettingsSubPanel.cs`）：
// 输入分区放一个「配置」按钮；点开子面板，侧栏收到 70、主内容左移 400、子面板在 70 处出现；返回钮或 Esc 关；焦点进、出；
// 子面板自带搜索框，按动作名与键位文字过滤；主面板的搜索找到的是「配置」按钮，不是一行行键位。
// ───────────────────────────────────────────────────────────────────────────────

const SIDEBAR_WIDE = 170 // SettingsSidebar.cs:23
const SIDEBAR_NARROW = 70 // SettingsSidebar.cs:22
const PANEL_WIDTH = 400 // SettingsPanel.cs:44

/** 46c：设置面板在屏幕层之外的外层缩放里（官方 `leftFloatingOverlayContent`，`OsuGame.cs:1147`、`:1227`），一个官方单位 = s1 = min(W/1024, H/768) 个像素；
 *  侧栏 170 / 70、内容 400 都是单位数，量到的像素要乘 s1（1280×720 下 170 → 159.4、70 → 65.6、−330 → −309.4）。 */
function outerUnit(page: Page): number {
  const vp = page.viewportSize()!
  return Math.min(vp.width / 1024, vp.height / 768)
}

interface DrawerGeometry {
  /** 侧栏宽。 */
  navWidth: number
  /** 主内容左边缘，相对设置屏左边缘。 */
  bodyLeft: number
  /** 子面板左边缘，相对设置屏左边缘（子面板没挂载时为 null）。 */
  subLeft: number | null
}

async function readGeometry(page: Page): Promise<DrawerGeometry> {
  return page.evaluate(() => {
    const rect = (id: string): DOMRect | null => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect() ?? null
    const screen = rect('settings-screen')!
    const nav = rect('settings-nav')!
    const body = rect('settings-body')!
    const sub = rect('settings-keybinds-subpanel')
    return { navWidth: nav.width, bodyLeft: body.left - screen.left, subLeft: sub ? sub.left - screen.left : null }
  })
}

/** 动效结束后几何稳定在目标值（OutQuint 500 ms，留余量）。`want` 是官方单位数，这里乘 s1 再与像素比。 */
async function expectGeometry(page: Page, want: { navWidth: number; bodyLeft: number }, what: string): Promise<void> {
  const s1 = outerUnit(page)
  await expect
    .poll(async () => {
      const g = await readGeometry(page)
      return [Math.round(g.navWidth), Math.round(g.bodyLeft)]
    }, { message: what, timeout: 3000 })
    .toEqual([Math.round(want.navWidth * s1), Math.round(want.bodyLeft * s1)])
}

/** 焦点现在在哪个元素里：返回它的 testid（沿祖先找最近的带 testid 的），没有则 null。 */
async function focusedTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest('[data-testid]')?.getAttribute('data-testid') ?? null)
}

async function openKeybindsSubPanel(page: Page): Promise<void> {
  await page.getByTestId('settings-keybinds-configure').click()
  await expect(page.getByTestId('settings-keybinds-subpanel')).toBeVisible()
  await expectGeometry(page, { navWidth: SIDEBAR_NARROW, bodyLeft: SIDEBAR_NARROW - PANEL_WIDTH }, '子面板打开后几何稳定')
}

test('E6a 打开：「配置」按钮在输入分区；点开后侧栏收到 70、主内容左移 400、子面板出现在 70；改键界面在子面板里；焦点进子面板搜索框', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)

  const configure = page.getByTestId('settings-keybinds-configure')
  await expect(configure, '「配置」按钮').toBeVisible()
  await expect(page.getByTestId('settings-section-input').getByTestId('settings-keybinds-configure'), '按钮在输入分区里').toHaveCount(1)
  await expect(page.getByTestId('keybinds-panel'), '主面板里不再常驻改键界面').not.toBeVisible()
  await expectGeometry(page, { navWidth: SIDEBAR_WIDE, bodyLeft: SIDEBAR_WIDE }, '子面板没开时：侧栏 170、主内容紧贴侧栏')

  // 动效：点击的同一帧起每帧采样侧栏宽，要看到过渡的中间值（不是一步跳到 70），并且单调不增。
  const samples = await page.evaluate(async () => {
    const nav = document.querySelector('[data-testid="settings-nav"]') as HTMLElement
    const button = document.querySelector('[data-testid="settings-keybinds-configure"]') as HTMLElement
    const out: number[] = [nav.getBoundingClientRect().width]
    button.click()
    const start = performance.now()
    while (performance.now() - start < 900) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      out.push(nav.getBoundingClientRect().width)
    }
    return out
  })
  const s1 = outerUnit(page)
  const between = samples.filter((w) => w > (SIDEBAR_NARROW + 1) * s1 && w < (SIDEBAR_WIDE - 1) * s1)
  expect(between.length, `侧栏宽的过渡要有中间帧（不是一步跳变）：${samples.map((w) => w.toFixed(0)).join(',')}`).toBeGreaterThanOrEqual(3)
  for (let i = 1; i < samples.length; i++) expect(samples[i]!, '侧栏宽单调不增（OutQuint）').toBeLessThanOrEqual(samples[i - 1]! + 0.5)

  await expectGeometry(page, { navWidth: SIDEBAR_NARROW, bodyLeft: SIDEBAR_NARROW - PANEL_WIDTH }, '侧栏 70、主内容左移 400（左边缘 70 − 400）')
  const g = await readGeometry(page)
  expect(Math.round(g.subLeft ?? -1), '子面板左边缘在收起后的侧栏右侧（70 单位）').toBe(Math.round(SIDEBAR_NARROW * s1))
  await expect(page.getByTestId('keybinds-panel'), '改键界面搬进了子面板').toBeVisible()
  await expect(page.getByTestId('settings-keybinds-subpanel').getByTestId('keybinds-panel')).toHaveCount(1)
  expect(await focusedTestId(page), '焦点落到子面板的搜索框（SettingsPanel.PopIn → SearchTextBox.TakeFocus）').toBe('settings-keybinds-subpanel-search')
  expect(errors).toEqual([])
  // 拔线（E6a 红）：`SettingsScreen.svelte` 里 `.settings-screen.subpanel-open .settings-nav` 的 `width` 改成 170px ⇒ 侧栏不收起，读数 170，红；
  //   同处 `.settings-body` 的 `transform: translateX(…)` 删掉 ⇒ 主内容不左移，红。
})

// 89：收起态（70 宽）侧栏里分区名不在单词内部折行。官方的文字从 x=60 开始画（`SidebarIconButton.cs:75-92`），收起宽 70 下只剩一小截；本仓没有分区图标，
// 收起态得让文字自己放得下：英文每个单词完整留在一行内（多词名只在空格处折行）；300 起的 `Maintenance` 在收起态放不下，截成省略号（`.settings-nav-item:lang(en) .settings-nav-label`），不溢出按钮、也不拆词；中 / 日文无空格，可以在字间折行，但不得横向溢出按钮。
// 先红：89 之前 `.settings-nav-item` 带 `overflow-wrap: anywhere`，英文 Gameplay 被拆成「Gamepla / y」（折行数 2 > 单词数 1）。
// 拔线：把 `overflow-wrap: anywhere` 加回 `.settings-nav-item` 的共用规则 ⇒ 英文一条红。
for (const [lang, locale] of [['en', 'en-US'], ['zh', 'zh-CN'], ['ja', 'ja-JP'], ['ko', 'ko-KR']] as const) {
  test.describe(`E6a2 收起态侧栏分区名 ${lang}`, () => {
    test.use({ locale })

    test(`${lang}：每个分区名不横向溢出${lang === 'en' ? '，折行数不超过空格分词数' : ''}`, async ({ page }) => {
      test.setTimeout(120_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await openSettings(page)
      await openKeybindsSubPanel(page)
      const rows = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.settings-nav-item')).map((btn) => {
          const label = btn.querySelector('.settings-nav-label')!
          const range = document.createRange()
          range.selectNodeContents(label)
          const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top)))
          const text = label.textContent!.trim()
          return {
            id: btn.getAttribute('data-testid'),
            text,
            overflow: btn.scrollWidth - btn.clientWidth,
            lines: tops.size,
            words: text.split(/\s+/).filter(Boolean).length,
          }
        }),
      )
      expect(rows.length, '九个分区（300 起含维护）').toBe(9)
      for (const r of rows) {
        expect(r.overflow, `${lang}「${r.text}」横向溢出按钮 ${r.overflow} px`).toBeLessThanOrEqual(0)
        if (lang === 'en') expect(r.lines, `${lang}「${r.text}」折成 ${r.lines} 行，空格分词 ${r.words} 个：单词被拆开`).toBeLessThanOrEqual(r.words)
      }
      expect(errors).toEqual([])
    })
  })
}

test('E6b 返回钮关闭：侧栏回到 170、主内容回到原位、焦点回到「配置」按钮；再开一次状态没丢', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click() // 在子面板里改过的状态（切到全局快捷键标签）

  await page.getByTestId('settings-keybinds-subpanel-back').click()
  await expectGeometry(page, { navWidth: SIDEBAR_WIDE, bodyLeft: SIDEBAR_WIDE }, '子面板关闭后几何回到原位')
  await expect(page.getByTestId('keybinds-panel'), '关闭后改键界面不可见').not.toBeVisible()
  expect(await focusedTestId(page), '焦点回到「配置」按钮').toBe('settings-keybinds-configure')

  await openKeybindsSubPanel(page)
  await expect(page.getByTestId('keybinds-tab-global'), '再打开时标签页还是上次的').toHaveClass(/active/)
  expect(errors).toEqual([])
  // 拔线（E6b 红）：关闭时不把焦点还给「配置」按钮（`closeKeybindsSubPanel` 里的 `configureEl?.focus()` 删掉）⇒ 焦点落在 body，红。
})

test('E6c Esc：第一下只关子面板、主面板不动；第二下关抽屉', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await openKeybindsSubPanel(page)

  await page.keyboard.press('Escape')
  await expectGeometry(page, { navWidth: SIDEBAR_WIDE, bodyLeft: SIDEBAR_WIDE }, 'Esc 关掉子面板')
  await expect(page.getByTestId('settings-screen'), '第一下 Esc 之后设置抽屉还在').toBeVisible()
  expect(await focusedTestId(page), '焦点回到「配置」按钮').toBe('settings-keybinds-configure')

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen'), '第二下 Esc 关掉抽屉').toBeHidden()
  expect(errors).toEqual([])
  // 拔线（E6c 红）：`onDrawerKeydown` 里子面板开着时的 Esc 分支删掉 ⇒ 第一下 Esc 直接关抽屉，`settings-screen` 消失，红。
})

test('E6d 子面板搜索：按动作名与键位文字过滤；没有匹配时给空状态；清空后回到全部', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click() // 全局快捷键标签下行多，过滤才看得出

  interface Row {
    description: string
    keyTexts: string[]
  }
  const readRows = (): Promise<Row[]> =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="keybinds-action-row"]')).map((row) => ({
        description: row.querySelector('.action-name')?.textContent?.trim() ?? '',
        keyTexts: Array.from(row.querySelectorAll('[data-testid="keybinds-slot"]'))
          .map((b) => b.textContent?.trim() ?? '')
          .filter((t) => t !== '' && t !== '(空)'),
      })),
    )
  const search = page.getByTestId('settings-keybinds-subpanel-search')
  const all = await readRows()
  expect(all.length, '全局快捷键标签下至少有几行，过滤才有区分力').toBeGreaterThanOrEqual(3)

  // 1) 按动作名：用第一行的完整描述当关键词，剩下的行里只有描述也含这几个字的才留。
  const wanted = all[0]!.description
  await search.fill(wanted)
  const byName = await readRows()
  expect(byName.map((r) => r.description), `按动作名「${wanted}」过滤`).toEqual(
    all.filter((r) => r.description.toLowerCase().includes(wanted.toLowerCase()) || r.keyTexts.some((k) => k.toLowerCase().includes(wanted.toLowerCase()))).map((r) => r.description),
  )
  expect(byName.length).toBeGreaterThanOrEqual(1)
  expect(byName.length, '过滤确实去掉了一些行').toBeLessThan(all.length)

  // 2) 按键位文字：取某一行第一个键位文字，留下的行都得有一个键位含它，或动作名含它。
  const withKey = all.find((r) => r.keyTexts.length > 0)!
  const keyText = withKey.keyTexts[0]!
  await search.fill(keyText)
  const byKey = await readRows()
  expect(byKey.map((r) => r.description)).toContain(withKey.description)
  for (const r of byKey) {
    const hay = [r.description, ...r.keyTexts].join(' ').toLowerCase()
    expect(hay.includes(keyText.toLowerCase()), `行「${r.description}」应含「${keyText}」`).toBe(true)
  }

  // 3) 没有匹配：行数 0，空状态可见。
  await search.fill('zzqq不存在的词')
  expect(await readRows()).toEqual([])
  await expect(page.getByTestId('settings-keybinds-subpanel-empty')).toBeVisible()

  // 4) 清空：回到全部，空状态消失。
  await search.fill('')
  expect((await readRows()).map((r) => r.description)).toEqual(all.map((r) => r.description))
  await expect(page.getByTestId('settings-keybinds-subpanel-empty')).toHaveCount(0)
  expect(errors).toEqual([])
  // 拔线（E6d 红）：`KeybindsPanel.svelte` 里按 `query` 过滤 `actionIds` 的那一步去掉 ⇒ 搜索后行数不变，第 1 步红。
})

test('E6e 主面板搜索找到的是「配置」按钮，不是一行行键位', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)

  for (const q of ['键位', 'keyboard', '配置']) {
    await page.getByTestId('settings-search').fill(q)
    await expect(page.getByTestId('settings-keybinds-configure'), `搜「${q}」找到「配置」按钮`).toBeVisible()
    await expect(page.getByTestId('settings-body').getByTestId('keybinds-action-row'), '主面板里没有一行行键位（253 起改键子面板预挂在 DOM 里，只数主面板内容区）').toHaveCount(0)
  }
  await page.getByTestId('settings-search').fill('声像')
  await expect(page.getByTestId('settings-keybinds-configure'), '搜别的词时「配置」按钮隐藏').not.toBeVisible()
  expect(errors).toEqual([])
  // 拔线（E6e 红）：`settingsSearch.ts` 里 `keybinds-configure` 条目的 `label` 从 '配置' 改成 '设定' ⇒ 搜「配置」命不中（小节与分区的词里都没有它），按钮隐藏，红。
})
