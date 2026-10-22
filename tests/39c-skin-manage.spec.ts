// 39c-manage 号票：导入的皮肤没有任何管理入口——`.scratch/rebuild/issues/39c-skin-reaches-everywhere.md`
// 第三节。设置页要能看出当前生效的皮肤名（刷新后仍正确），并提供「恢复默认外观」入口，点完当场
// 生效（不需要刷新）。
//
// 断言纪律（CLAUDE.md 硬规则，36b/39b 都在这上面栽过）：纹理断言走真实截图像素，不读 DOM/CSS/
// 提示文案；文案断言（当前皮肤名）只用来验证"刷新后设置页看得出在用哪份皮肤"这一条本身就是文案
// 需求，不是拿文案替代像素断言。
//
// 修复轮 1（leader 裁定 2026-09-23 item 2）：核实方 v-39cs 的 R2 抓到存活变异——原第 6 步只断言
// "不等于夹具色"，拔掉 `skinTextureBridge.ts` 的纹理缓存失效（`cache.clear()`/`resolved.clear()`）
// 后仍然绿（连击色是实时读的、没有缓存，只要连击色变了断言就过，测不出纹理是否真的失效）。改成
// "等于同一 spec 里未导入任何皮肤时现场实测的纯默认像素"（±6 容差，不写死常量）；每次采样都额外
// 量一个远离命中圈的背景点，证明采样时刻命中圈确实渲染在预期位置——真实播放时钟一直在走，不能
// 靠挪时间余量假设物件还在场。
//
// 修复轮 2（leader 裁定 2026-09-23 item 2）：R1（皮肤恢复与进游玩之间的竞态）此前只有 `.tmp` 里的
// 一次性探针，仓库没有回归用例——核实方复核第 1 轮指出「恢复慢于 3000ms 超时兜底」这个子情形修复轮
// 1 并没有关掉（`App.svelte` 超时后照样放行进游玩，晚到的 `notifySkinChanged()` 原样触发，游玩中
// 抛 `not preloaded` 或纹理/连击色各读到一套皮肤的半态）。补两条回归用例（`installSkinRestoreHold`
// 系列手法复刻自 `.tmp/v-39cs-verify/v39cs-r1.spec.ts`）：
//   (a) 恢复快于超时——游玩第一帧就应该是玩家皮肤像素；
//   (b) 恢复慢于超时——游玩中应该零 pageerror、第一个圈纹理与连击色全程一致地来自默认皮肤（等值
//       断言），回到选歌页后设置页显示玩家皮肤名（挂起的结果这时候才套用），再进一局第一帧是玩家
//       皮肤。
//
// 修复轮 3（leader 裁定 2026-09-23）：核实方复核第 2 轮 R3——挂起开关只包住了修复轮 2 的"用户皮肤"
// 那一半，`restoreCurrentSkin` 读三个合成开关那一段完全不看挂起。连击色实时读开关、不经过缓存，
// 开关一旦在游玩中途生效，同一个物件立刻换一套颜色来源（不需要任何 `notifySkinChanged()` 就能
// 看见）。补一条 D4 回归用例（手法复刻自 `.tmp/v-39cs-verify/v39cs-r2.spec.ts` 的 D4）：关掉「谱面
// 连击色」、打一份带自己 `[Colours]` 的谱面、扣住 `'switches'` store 的读取，在同一张截图里读多个
// 点（避免真实播放时钟跨相位），比较放行前后是否变色。
//
// 修复轮 5（leader 裁定 2026-09-23，02b 提交进 HEAD 3295295 之后复跑发现的偶发红，非生产缺陷）：
// D4 用例的"放行前"/"放行后"两次采样各自可能撞上"命中圈那一刻其实还没画出来"的渲染落后窗口——
// `seekToTrackTime()` 只同步写状态，画布要等下一帧才真正画出新位置，`page.screenshot()` 本身又耗
// 真实墙钟时间，云端并发抢 GPU 时这段窗口会被放大。一次实测（`<leader-scratch>`）："放
// 行前"采样到 [15,14,17,255]（约等于背景色，圈根本没画出来）vs "放行后" [26,5,5,255]（圈真的在
// 场）——断言其实是拿"空场"和"有圈"比，不是拿两个真实的颜色来源比。与
// `tests/39b-imported-skin-gameplay.spec.ts` 曾经栽过的同一类问题，修法照搬该文件的
// `seekAndScreenshotBeforeJudged`（先证明"命中圈真的已经画出来"再采样，判据与探针位置见
// `tests/helpers/skin39c-manage.ts` 对应段落头注释）——本文件所有直接截图采样颜色的调用点
// （`seekAndSample`/D4 的 `ringAtSamePhase`）都改走这条路径，不再各自裸调 `page.screenshot()`。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { normaliseComboColour } from '../src/skin/import/hspaColour.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../src/skin/import/ComposedSkin.ts'
import {
  MANAGE_FIXTURE_COMBO1,
  MANAGE_CIRCLE,
  importManageFixtureSkin,
  openSettings,
  closeSettings,
  startManageFixtureBeatmap,
  seekAndSampleRingBeforeJudged,
  installSkinRestoreHold,
  armSkinRestoreHold,
  releaseSkinRestoreHold,
  skinRestoreHoldState,
  prepareManageFixtureStartButton,
  prepareManageFixtureColourStartButton,
} from './helpers/skin39c-manage.ts'

type Px = [number, number, number, number]

/** 远离命中圈 300 物理像素的采样点视为「背景」——与核实方探针 `v39cs-probe.spec.ts` 的
 *  `sampleAt(page, 300)` 同一取值，足够远离命中圈本体与它的判定环。 */
const BACKGROUND_DX = 300

async function seekAndSample(page: Page): Promise<{ circle: Px; background: Px }> {
  // 修复轮 5：改走 seekAndSampleRingBeforeJudged——加一层在场探针，先证明命中圈真的已经画出来
  // 再从同一张截图里读圈上的点与背景点（见文件头注释「修复轮 5」）。
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    return { width: el.clientWidth, height: el.clientHeight }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const [circle, background] = await seekAndSampleRingBeforeJudged(page, transform, MANAGE_CIRCLE.timeMs - 150, [20, BACKGROUND_DX], test.info())
  return { circle, background }
}

/** 打一局、在命中圈附近采样（含背景对照点）、退回选歌页（不刷新）。 */
async function playAndSample(page: Page): Promise<{ circle: Px; background: Px }> {
  // 每次调用都是新的一局（同一页面里可能连打多局）：按 02b 的约定在开局点击之前重置音轨捕获，
  // 否则 `tests/helpers/trackTime.ts` 的跨局防线会在第二局起播时明确抛错。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await startManageFixtureBeatmap(page)
  await waitForGameplayPlaying(page)
  const sample = await seekAndSample(page)
  // `Escape` 只会打开暂停菜单（`Gameplay.svelte` 的 `onGlobalKeydown`），真正退出要点暂停菜单的
  // 「退出」（`PauseMenu.svelte` 的 `pause-quit`）——与原版同一条既有理由。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })
  return sample
}

const EXPECTED_FIXTURE_PX = normaliseComboColour(
  { r: MANAGE_FIXTURE_COMBO1[0], g: MANAGE_FIXTURE_COMBO1[1], b: MANAGE_FIXTURE_COMBO1[2] },
  DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT,
)

function near(a: Px, b: Px | { r: number; g: number; b: number }, tol = 6): boolean {
  const [r, g, bb] = Array.isArray(b) ? b : [b.r, b.g, b.b]
  return Math.abs(a[0] - r) <= tol && Math.abs(a[1] - g) <= tol && Math.abs(a[2] - bb) <= tol
}

test('设置页显示当前皮肤名，刷新后仍正确；导入过的皮肤可以撤掉', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 0. 未导入任何皮肤时先打一局，现场量出「纯默认」像素与背景像素——见文件头注释「修复轮 1」。
  //    命中圈采样点必须明显不同于背景，否则说明这次采样根本没打在命中圈上，这一轮作废，不能只看
  //    「没报错」就当它测到了东西。
  const pureDefault = await playAndSample(page)
  expect(
    near(pureDefault.circle, pureDefault.background),
    `纯默认采样点与背景像素几乎相同，说明采样时刻命中圈未渲染在预期位置：circle=${JSON.stringify(pureDefault.circle)} background=${JSON.stringify(pureDefault.background)}`,
  ).toBe(false)

  // 1. 初始：内置默认外观，没有「恢复默认外观」按钮。
  await openSettings(page)
  await expect(page.getByTestId('settings-skin-import-label')).toHaveText('当前皮肤：内置默认外观')
  await expect(page.getByTestId('settings-skin-restore-default')).toHaveCount(0)
  await closeSettings(page)

  // 2. 导入夹具皮肤：文案更新为皮肤名，按钮出现。
  await importManageFixtureSkin(page)
  await openSettings(page)
  await expect(page.getByTestId('settings-skin-import-label')).toHaveText('当前皮肤：39c-manage Fixture Skin')
  await expect(page.getByTestId('settings-skin-restore-default')).toBeVisible()
  await closeSettings(page)

  // 3. 刷新页面：`getImportedSkinName()` 从 IndexedDB 恢复，文案不靠组件局部 state，刷新后仍正确
  //    （验收条件——票面第三节第一条）。必须等 `__owSkinRestored()` 为真，否则会撞上
  //    `restoreCurrentSkin` 的竞态窗口（`currentSkin.ts` 头注释）——修复轮 1 item 1 已经让真实
  //    游玩入口自己等这个 promise，这里的显式等待是测试自己要用的信号，不依赖那条接线也成立。
  await reloadToSongSelect(page)
  await page.waitForFunction(() => {
    const w = window as unknown as { __owSkinRestored?: () => boolean }
    return typeof w.__owSkinRestored === 'function' && w.__owSkinRestored()
  }, undefined, { timeout: 10000 })
  await expect(page.getByTestId('song-select')).toBeVisible()
  await openSettings(page)
  await expect(page.getByTestId('settings-skin-import-label')).toHaveText('当前皮肤：39c-manage Fixture Skin')
  await expect(page.getByTestId('settings-skin-restore-default')).toBeVisible()

  // 4. 进游玩验证纹理确实是导入的夹具皮肤（真实像素，不是文案）。
  await closeSettings(page)
  const fixture = await playAndSample(page)
  expect(
    near(fixture.circle, EXPECTED_FIXTURE_PX),
    `命中圈中心像素应该是夹具皮肤纹理(纯白) × 夹具 Combo1 连击色 = ${JSON.stringify(EXPECTED_FIXTURE_PX)}，实际截图像素 ${JSON.stringify(fixture.circle)}`,
  ).toBe(true)

  // 5. 点「删除」（42 第二段起的危险样式入口）→ 确认框 → 按住确认：文案与按钮当场消失（不刷新页面）。
  //    `click({ delay })` 是按住 650 ms 再松开，过了危险钮的 500 ms 按住确认。
  await openSettings(page)
  await page.getByTestId('settings-skin-restore-default').click()
  await page.getByTestId('confirm-dialog-confirm').click({ delay: 650 })
  await expect(page.getByTestId('settings-skin-import-label')).toHaveText('当前皮肤：内置默认外观')
  await expect(page.getByTestId('settings-skin-restore-default')).toHaveCount(0)
  await closeSettings(page)

  // 6. 纹理真的当场变回默认——同一页面会话（不刷新）再打一局，断真实像素**等于**第 0 步现场实测
  //    的纯默认像素（±6 容差，不写死常量）。这是一条等值断言，不是「不等于夹具色」这种任何非夹具
  //    值都能通过的弱断言（核实方 R2：拔掉 `skinTextureBridge.ts` 的缓存失效后旧断言仍然绿，因为
  //    连击色单独变化就足够让它过）。背景对照同第 0 步，证明这次采样也确实打在命中圈上。
  const afterRestore = await playAndSample(page)
  expect(
    near(afterRestore.circle, afterRestore.background),
    `恢复默认后采样点与背景像素几乎相同，说明采样时刻命中圈未渲染在预期位置：circle=${JSON.stringify(afterRestore.circle)} background=${JSON.stringify(afterRestore.background)}`,
  ).toBe(false)
  expect(
    near(afterRestore.circle, pureDefault.circle),
    `恢复默认外观之后应该等于纯默认像素 ${JSON.stringify(pureDefault.circle)}，实际截图像素 ${JSON.stringify(afterRestore.circle)}——如果不等，说明 clearImportedSkin 没有真正让纹理当场失效`,
  ).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('R1 回归 (a)：恢复快于 3000ms 超时——游玩第一帧就是玩家皮肤像素', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installSkinRestoreHold(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importManageFixtureSkin(page)
  await armSkinRestoreHold(page)
  await reloadToSongSelect(page)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

  const start = await prepareManageFixtureStartButton(page)
  await start.click()
  // 1000ms——明显在 `App.svelte` `SKIN_RESTORE_AWAIT_TIMEOUT_MS`（3000ms）之内放行，与核实方复核
  // 第 1 轮探针的「C：点开始后 1000ms 放行」同一时机，验证的是"恢复快于超时"这条主路径。
  await page.waitForTimeout(1000)
  await releaseSkinRestoreHold(page)
  await page.getByTestId('playfield-stage').waitFor({ state: 'visible', timeout: 20000 })
  await waitForGameplayPlaying(page)

  const holdState = await skinRestoreHoldState(page)
  const sample = await seekAndSample(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })

  expect(holdState.intercepted, 'IndexedDB 拦截没生效——本条用例没测到东西').toBeGreaterThan(0)
  expect(holdState.restored, '恢复应该在进游玩之前就已经完成').toBe(true)
  expect(
    near(sample.circle, EXPECTED_FIXTURE_PX),
    `恢复快于超时时，游玩第一帧就应该是玩家皮肤像素 ${JSON.stringify(EXPECTED_FIXTURE_PX)}，实际 ${JSON.stringify(sample.circle)}`,
  ).toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('R1 回归 (b)：恢复慢于 3000ms 超时——游玩中全程默认皮肤、零错误，离开游玩后才套用玩家皮肤', async ({ page }) => {
  test.setTimeout(90000)
  const errors = collectPageErrors(page)
  await installSkinRestoreHold(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 0. 未导入任何皮肤时先打一局，现场量出「纯默认」像素——本条用例独立的 page/context，不能复用
  //    上一条 test 的 `pureDefault`。这时候拦截逻辑虽然已经装上但还没 `armSkinRestoreHold`，是
  //    休眠态，不影响这次正常读取。
  const pureDefault = await playAndSample(page)

  await importManageFixtureSkin(page)
  await armSkinRestoreHold(page)
  await reloadToSongSelect(page)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

  const start = await prepareManageFixtureStartButton(page)
  await start.click()
  // 不放行——`App.svelte` 的 3000ms 超时兜底会自己放行进游玩，恢复本身仍然被拦住。
  await page.getByTestId('playfield-stage').waitFor({ state: 'visible', timeout: 20000 })
  await waitForGameplayPlaying(page)

  const beforeRelease = await skinRestoreHoldState(page)
  const duringHold = await seekAndSample(page)
  expect(beforeRelease.intercepted, 'IndexedDB 拦截没生效——本条用例没测到东西').toBeGreaterThan(0)
  expect(beforeRelease.restored, '超时兜底应该已经放行进游玩,但恢复本身还没完成').toBe(false)
  expect(
    near(duringHold.circle, duringHold.background),
    `游玩中采样点与背景像素几乎相同，说明采样时刻命中圈未渲染在预期位置：circle=${JSON.stringify(duringHold.circle)} background=${JSON.stringify(duringHold.background)}`,
  ).toBe(false)
  expect(
    near(duringHold.circle, pureDefault.circle),
    `超时之后、恢复完成之前，游玩中应该看到纯默认像素 ${JSON.stringify(pureDefault.circle)}，实际 ${JSON.stringify(duringHold.circle)}`,
  ).toBe(true)
  expect(errors, `超时之后、恢复完成之前不应该有任何页面错误:\n${errors.join('\n')}`).toEqual([])

  // 模拟"迟到的 IndexedDB 终于返回"——挂起开关生效的话，这个结果不会在游玩中套用/通知。
  await releaseSkinRestoreHold(page)
  await page.waitForFunction(() => (window as unknown as { __owSkinRestored: () => boolean }).__owSkinRestored(), undefined, { timeout: 10000 })
  for (let i = 0; i < 5; i++) await waitForNextRenderFrame(page)
  await page.waitForTimeout(300)

  const afterLateRestore = await seekAndSample(page)
  expect(
    near(afterLateRestore.circle, pureDefault.circle),
    `恢复结果迟到、在游玩中真正 resolve 之后，画面仍应该保持纯默认像素 ${JSON.stringify(pureDefault.circle)}（挂起到离开游玩屏才套用），实际 ${JSON.stringify(afterLateRestore.circle)}——如果不等，说明挂起开关没有真正拦住晚到的套用`,
  ).toBe(true)
  expect(errors, `恢复结果迟到 resolve 之后，游玩中仍不应该有任何页面错误:\n${errors.join('\n')}`).toEqual([])

  // 离开游玩屏——挂起的恢复结果这时候才套用 + 通知。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })

  await openSettings(page)
  await expect(page.getByTestId('settings-skin-import-label')).toHaveText('当前皮肤：39c-manage Fixture Skin')
  await expect(page.getByTestId('settings-skin-restore-default')).toBeVisible()
  await closeSettings(page)

  // 再进一局——第一帧应该已经是玩家皮肤（挂起的结果已经在上面套用过了）。同页第二局，开局前重置音轨捕获（02b 约定）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await startManageFixtureBeatmap(page)
  await waitForGameplayPlaying(page)
  const nextRun = await seekAndSample(page)
  expect(
    near(nextRun.circle, EXPECTED_FIXTURE_PX),
    `离开游玩屏套用之后，再进一局第一帧应该是玩家皮肤像素 ${JSON.stringify(EXPECTED_FIXTURE_PX)}，实际 ${JSON.stringify(nextRun.circle)}`,
  ).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('R3 回归 (D4)：三个合成开关恢复慢于超时——游玩中途不该换连击色来源', async ({ page }) => {
  test.setTimeout(90000)
  const errors = collectPageErrors(page)
  await installSkinRestoreHold(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 关掉「谱面连击色」（持久化）——只有关掉之后，谱面自带的 [Colours] Combo1 才不该继续生效，
  // 连击色应该改读默认/玩家皮肤。开着的话谱面颜色本来就该显示，测不出"开关挂起没挂起"这回事。
  await openSettings(page)
  await page.getByTestId('settings-beatmap-colours-toggle').click()
  await expect(page.getByTestId('settings-beatmap-colours-toggle')).not.toBeChecked()
  await closeSettings(page)
  // `setSkinSwitches` 写 IndexedDB 是 fire-and-forget（生产代码本来就不等它）——这里等一下只是
  // 确保接下来 `armSkinRestoreHold` 之前这次写入已经落盘，不是在测试里新增什么等待逻辑。
  await page.waitForTimeout(500)

  await armSkinRestoreHold(page, ['switches'])
  await reloadToSongSelect(page)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

  const BEATMAP_COMBO1: [number, number, number] = [200, 40, 40]
  const start = await prepareManageFixtureColourStartButton(page, BEATMAP_COMBO1)
  await start.click()
  // 不放行——`App.svelte` 的 3000ms 超时兜底会自己放行进游玩，开关恢复本身仍然被拦住。
  await page.getByTestId('playfield-stage').waitFor({ state: 'visible', timeout: 20000 })
  await waitForGameplayPlaying(page)

  const RING_DXS = [20, 26, 32, 38, 44] as const

  // 同一张截图里读多个点——见文件头注释「修复轮 3」：游戏时钟一直在走，逐点各截一张图会让两组
  // 采样跨了好几帧的相位差，读到的不是同一个瞬间（核实方复核第 2 轮 D4 第一版就是这样翻车的）。
  // 修复轮 5：改走 seekAndSampleRingBeforeJudged——多加一层在场探针，先证明命中圈真的已经画出来
  // 再截这张同帧多点图，避免拿"空场"和"有圈"比出假的变色（见文件头注释「修复轮 5」）。
  async function ringAtSamePhase(): Promise<Px[]> {
    const stageBox = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      return { width: el.clientWidth, height: el.clientHeight }
    })
    const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
    return seekAndSampleRingBeforeJudged(page, transform, MANAGE_CIRCLE.timeMs - 150, RING_DXS, test.info())
  }

  const beforeState = await skinRestoreHoldState(page)
  const ringBefore = await ringAtSamePhase()
  expect(beforeState.intercepted, "'switches' store 没被拦到——本条用例没测到东西").toBeGreaterThan(0)
  expect(beforeState.restored, '超时兜底应该已经放行进游玩,但开关恢复本身还没完成').toBe(false)

  // 模拟"迟到的 IndexedDB 终于返回"——挂起开关生效的话，这次恢复不会在游玩中套用/通知,
  // 同一个圈应该继续显示谱面自己的颜色（放行前的状态），不会突然换成默认/玩家皮肤的颜色。
  await releaseSkinRestoreHold(page)
  await page.waitForFunction(() => (window as unknown as { __owSkinRestored: () => boolean }).__owSkinRestored(), undefined, { timeout: 10000 })
  for (let i = 0; i < 5; i++) await waitForNextRenderFrame(page)

  const ringAfter = await ringAtSamePhase()

  RING_DXS.forEach((dx, i) => {
    expect(
      near(ringAfter[i], ringBefore[i]),
      `开关恢复真正 resolve 之后（游玩中途），同一个圈（dx=${dx}）的颜色不该变：放行前 ${JSON.stringify(ringBefore[i])} 放行后 ${JSON.stringify(ringAfter[i])}——如果变了，说明开关在游玩中途生效，换了一套连击色来源（挂起开关没有真正拦住这一半）`,
    ).toBe(true)
  })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })
})

// 修复轮 4（附带，leader 裁定 2026-09-23，复核第 3 轮观察）：`restoreCurrentSkin` 套用三个合成开关
// 的"非挂起"分支（不在游玩中时）此前不调用 `notifySkinChanged()`，设置页的三个勾选框只在组件
// 挂载时读一次——如果设置页在恢复完成**之前**就已经打开，看到的是挂载时的旧值，恢复完成后也不会
// 自动刷新。跟这条本身与「游玩中挂起」无关（不进游玩，不碰修复轮 2/3 的挂起逻辑），只测"恢复比
// 设置页打开慢"这一种时序。
test('R4 回归：三个合成开关恢复慢于设置页打开——勾选框应该自动刷新成持久化的值', async ({ page }) => {
  test.setTimeout(60000)
  const errors = collectPageErrors(page)
  await installSkinRestoreHold(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 关掉「谱面连击色」（持久化）——刷新后应该恢复回 false，这是本条用例要验证的"最终值"。
  await openSettings(page)
  await page.getByTestId('settings-beatmap-colours-toggle').click()
  await expect(page.getByTestId('settings-beatmap-colours-toggle')).not.toBeChecked()
  await closeSettings(page)
  await page.waitForTimeout(500)

  await armSkinRestoreHold(page, ['switches'])
  await reloadToSongSelect(page)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

  // 恢复被拦住——这时候打开设置页，应该看到 `ComposedSkin` 构造时的默认值（true），不是持久化的
  // false（还没读到）。
  await openSettings(page)
  const holdState = await skinRestoreHoldState(page)
  expect(holdState.intercepted, "'switches' store 没被拦到——本条用例没测到东西").toBeGreaterThan(0)
  expect(holdState.restored, '此刻恢复应该还没完成').toBe(false)
  await expect(page.getByTestId('settings-beatmap-colours-toggle')).toBeChecked()

  // 放行——不关闭设置页，勾选框应该自动刷新成持久化的 false，不需要用户手动刷新整个页面。
  await releaseSkinRestoreHold(page)
  await page.waitForFunction(() => (window as unknown as { __owSkinRestored: () => boolean }).__owSkinRestored(), undefined, { timeout: 10000 })
  await expect(page.getByTestId('settings-beatmap-colours-toggle')).not.toBeChecked({ timeout: 10000 })

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  await closeSettings(page)
})
