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
// 点（避免真实播放时钟跨相位），比较放行前后是否变色。（51 R2：开关改存设置单例后没有 `'switches'` store，R3 / R4 改扣皮肤库，见用例前注释。）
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
  MANAGE_FIXTURE_SKIN_NAME,
  MANAGE_CIRCLE,
  currentSkinOption,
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
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

type Px = [number, number, number, number]

/** 远离命中圈 300 物理像素的采样点视为「背景」——与核实方探针 `v39cs-probe.spec.ts` 的
 *  `sampleAt(page, 300)` 同一取值，足够远离命中圈本体与它的判定环。 */
const BACKGROUND_DX = 300

async function seekAndSample(page: Page): Promise<{ circle: Px; background: Px }> {
  // 修复轮 5：改走 seekAndSampleRingBeforeJudged——加一层在场探针，先证明命中圈真的已经画出来
  // 再从同一张截图里读圈上的点与背景点（见文件头注释「修复轮 5」）。
  const stageBox = await test.step('P5a 读舞台尺寸', () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      return { width: el.clientWidth, height: el.clientHeight }
    }),
  )
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const [circle, background] = await test.step('P5b seek+等帧+截图+解码取样', () =>
    seekAndSampleRingBeforeJudged(page, transform, MANAGE_CIRCLE.timeMs - 150, [20, BACKGROUND_DX], test.info()),
  )
  return { circle, background }
}

/** 打一局、在命中圈附近采样（含背景对照点）、退回选歌页（不刷新）。 */
async function playAndSample(page: Page): Promise<{ circle: Px; background: Px }> {
  return test.step('PLAY 打一局', async () => {
    // 每次调用都是新的一局（同一页面里可能连打多局）：按 02b 的约定在开局点击之前重置音轨捕获，
    // 否则 `tests/helpers/trackTime.ts` 的跨局防线会在第二局起播时明确抛错。
    await test.step('P1 重置音轨捕获', () =>
      page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture()),
    )
    // `startManageFixtureBeatmap` 拆成它的三段（02k 段 C 打点：逐段读用时；行为与原函数逐行相同）。
    const startButton = await test.step('P2 导入谱面+等开始可点', () => prepareManageFixtureStartButton(page))
    await test.step('P3 点开始', async () => {
      await startButton.click()
      await parkPointerOffLoaderColumn(page)
    })
    await test.step('P3b 游玩屏可见', () => page.getByTestId('playfield-stage').waitFor({ state: 'visible', timeout: 20000 }))
    await test.step('P4 等 playing+渲染帧', () => waitForGameplayPlaying(page))
    const sample = await test.step('P5 seek+截图取样', () => seekAndSample(page))
    // `Escape` 只会打开暂停菜单（`Gameplay.svelte` 的 `onGlobalKeydown`），真正退出要点暂停菜单的
    // 「退出」（`PauseMenu.svelte` 的 `pause-quit`）——与原版同一条既有理由。
    await test.step('P6 Esc→暂停菜单', async () => {
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
    })
    await test.step('P7 退出→选歌页', async () => {
      await page.getByTestId('pause-quit').click()
      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })
    })
    return sample
  })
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
  // 预算（02k 段 C，D350；D47 的算法：各档位实测最大值 × 1.35）。这条用例一次走完三局游玩（第 0、4、6 步）、两次整页导航（Intro 不可跳过，每次真实等 3.4 s）、
  // 四次开合设置抽屉（每次约 1–2 s）和一次 650 ms 按住确认，没有墙钟判据：每一步（见用例里的 T0–T7 与 playAndSample 里的 P1–P7 分段）都随机器忙闲变长，
  // 没有哪一步在无负载时卡住；总用时在无负载时就有 21–26 s，默认 30 s 的余量只有 13–31%，慢时段一超就红，而且红在最后一局的不同位置
  //（2026-10-29 的三次超时里，screenshot-retry 注解都只有 2 条，即前两局的取样已完成、停在第 6 步那一局里；票面记的停点是 setInputFiles 与游玩中的 evaluate）。
  // 无负载下比 10-24 门禁的 14.8 s 多出来的部分，主要是设置抽屉的 600 ms 滑入滑出（32c 第一阶段，10-28 才有，照官方常数）：在拔线副本里把它改成 1 ms，无负载总用时降到 15.9–17.0 s（n = 3，`c2p.json`）。
  // 放开测得的真实用时（证据 `.scratch/rebuild/lane-reports-2026-10-01/02k-evidence/segC/c{0a,0f,0h,8a,16b,16f,16h}.json`，每次运行的分段在同目录 `*.phases.txt`）：
  // 无负载 20.7–26.1 s（n = 25）、8 个忙等进程 26.3–28.3 s（n = 5）、16 个忙等进程 25.8–33.6 s（n = 30，全部通过；其中 10 次用 `--timeout 120000` 读出，另 20 次是本预算下的定稿批次）。
  // 同样的 16 个进程在默认 30 s 下 5 次里超时 3 次（`c16a.json`，读数被 30 s 截断，只当下界，都停在第 6 步那一局里）。
  // 最大 33.6 s × 1.35 = 45.3 s，取 46 s。
  test.setTimeout(46_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await test.step('T0 gotoSongSelect', () => gotoSongSelect(page))

  // 0. 未导入任何皮肤时先打一局，现场量出「纯默认」像素与背景像素——见文件头注释「修复轮 1」。
  //    命中圈采样点必须明显不同于背景，否则说明这次采样根本没打在命中圈上，这一轮作废，不能只看
  //    「没报错」就当它测到了东西。
  const pureDefault = await test.step('T1 第0步 打一局(纯默认)', async () => {
    const s = await playAndSample(page)
    expect(
      near(s.circle, s.background),
      `纯默认采样点与背景像素几乎相同，说明采样时刻命中圈未渲染在预期位置：circle=${JSON.stringify(s.circle)} background=${JSON.stringify(s.background)}`,
    ).toBe(false)
    return s
  })

  // 1. 初始：内置默认外观，没有「恢复默认外观」按钮。
  await test.step('T2 第1步 设置页文案(默认)', async () => {
    await openSettings(page)
    await expect(currentSkinOption(page)).toHaveText('内置默认外观')
    await expect(page.getByTestId('settings-skin-restore-default'), '内置皮肤不能删：「删除」钮禁用（官方 SkinSection.cs:232）').toBeDisabled()
    await closeSettings(page)
  })

  // 2. 导入夹具皮肤：文案更新为皮肤名，按钮出现。
  await test.step('T3 第2步 导入皮肤+文案', async () => {
    await importManageFixtureSkin(page)
    await openSettings(page)
    await expect(currentSkinOption(page)).toHaveText(MANAGE_FIXTURE_SKIN_NAME)
    await expect(page.getByTestId('settings-skin-restore-default')).toBeEnabled()
    await closeSettings(page)
  })

  // 3. 刷新页面：`getImportedSkinName()` 从 IndexedDB 恢复，文案不靠组件局部 state，刷新后仍正确
  //    （验收条件——票面第三节第一条）。必须等 `__owSkinRestored()` 为真，否则会撞上
  //    `restoreCurrentSkin` 的竞态窗口（`currentSkin.ts` 头注释）——修复轮 1 item 1 已经让真实
  //    游玩入口自己等这个 promise，这里的显式等待是测试自己要用的信号，不依赖那条接线也成立。
  await test.step('T4 第3步 刷新+等 __owSkinRestored+文案', async () => {
    await test.step('T4a reloadToSongSelect', () => reloadToSongSelect(page))
    await test.step('T4b 等 __owSkinRestored', () =>
      page.waitForFunction(() => {
        const w = window as unknown as { __owSkinRestored?: () => boolean }
        return typeof w.__owSkinRestored === 'function' && w.__owSkinRestored()
      }, undefined, { timeout: 10000 }),
    )
    await expect(page.getByTestId('song-select')).toBeVisible()
    await openSettings(page)
    await expect(currentSkinOption(page)).toHaveText(MANAGE_FIXTURE_SKIN_NAME)
    await expect(page.getByTestId('settings-skin-restore-default')).toBeEnabled()
  })

  // 4. 进游玩验证纹理确实是导入的夹具皮肤（真实像素，不是文案）。
  await test.step('T5 第4步 打一局(夹具皮肤)', async () => {
    await closeSettings(page)
    const fixture = await playAndSample(page)
    expect(
      near(fixture.circle, EXPECTED_FIXTURE_PX),
      `命中圈中心像素应该是夹具皮肤纹理(纯白) × 夹具 Combo1 连击色 = ${JSON.stringify(EXPECTED_FIXTURE_PX)}，实际截图像素 ${JSON.stringify(fixture.circle)}`,
    ).toBe(true)
  })

  // 5. 点「删除」（42 第二段起的危险样式入口）→ 确认框 → 按住确认：文案与按钮当场消失（不刷新页面）。
  //    `click({ delay })` 是按住 650 ms 再松开，过了危险钮的 500 ms 按住确认。
  await test.step('T6 第5步 删除皮肤(按住650ms)', async () => {
    await openSettings(page)
    await page.getByTestId('settings-skin-restore-default').click()
    await page.getByTestId('confirm-dialog-confirm').click({ delay: 650 })
    await expect(currentSkinOption(page)).toHaveText('内置默认外观')
    await expect(page.getByTestId('settings-skin-restore-default'), '内置皮肤不能删：「删除」钮禁用（官方 SkinSection.cs:232）').toBeDisabled()
    await closeSettings(page)
  })

  // 6. 纹理真的当场变回默认——同一页面会话（不刷新）再打一局，断真实像素**等于**第 0 步现场实测
  //    的纯默认像素（±6 容差，不写死常量）。这是一条等值断言，不是「不等于夹具色」这种任何非夹具
  //    值都能通过的弱断言（核实方 R2：拔掉 `skinTextureBridge.ts` 的缓存失效后旧断言仍然绿，因为
  //    连击色单独变化就足够让它过）。背景对照同第 0 步，证明这次采样也确实打在命中圈上。
  const afterRestore = await test.step('T7 第6步 打一局(恢复默认)', () => playAndSample(page))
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
  await parkPointerOffLoaderColumn(page)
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
  await parkPointerOffLoaderColumn(page)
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
  await expect(currentSkinOption(page)).toHaveText(MANAGE_FIXTURE_SKIN_NAME)
  await expect(page.getByTestId('settings-skin-restore-default')).toBeEnabled()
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

// 51 R2（P2-44）：三个合成开关不再是皮肤库自己的 IndexedDB 库（`osu-web-skin-switches`），而是设置单例里的键，随设置在挂载前灌入，没有「开关恢复慢于超时」这个窗口。
// 本条与下面的 R4 因此不再扣 `'switches'`，改扣皮肤库的读取（`'imported'`、`'skins'`，默认值）：开关已经按持久化的值生效，皮肤那一半的迟到恢复不能在游玩中途换连击色来源。
test('R3 回归 (D4)：三个合成开关随设置持久化，皮肤库恢复慢于超时——游玩中途不该换连击色来源', async ({ page }) => {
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
  // 设置单例的写入有 300 ms 去抖再落 IndexedDB——这里等一下只是确保接下来刷新之前这次写入已经落盘，不是在测试里新增什么等待逻辑。
  await page.waitForTimeout(500)

  await armSkinRestoreHold(page)
  await reloadToSongSelect(page)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

  const BEATMAP_COMBO1: [number, number, number] = [200, 40, 40]
  const start = await prepareManageFixtureColourStartButton(page, BEATMAP_COMBO1)
  await start.click()
  await parkPointerOffLoaderColumn(page)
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
  expect(beforeState.intercepted, '皮肤库的读取没被拦到——本条用例没测到东西').toBeGreaterThan(0)
  expect(beforeState.restored, '超时兜底应该已经放行进游玩,但皮肤库恢复本身还没完成').toBe(false)

  // 模拟"迟到的 IndexedDB 终于返回"——挂起生效的话，这次恢复不会在游玩中套用/通知，
  // 同一个圈颜色来源保持放行前的状态（「谱面连击色」关着，已按持久化的值生效），不会突然换一套。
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
// 51 R2（P2-44）：开关来自设置单例，设置页挂载时读到的就是持久化的值，不会有「先看到默认值、恢复后才刷新」的时序；本条改成：皮肤库恢复被扣住时，设置页第一眼就是持久化的值。
test('R4 回归：三个合成开关随设置持久化——皮肤库恢复被扣住时，设置页勾选框第一眼就是持久化的值', async ({ page }) => {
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

  await armSkinRestoreHold(page)
  await reloadToSongSelect(page)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

  // 皮肤库恢复被拦住——这时候打开设置页，勾选框第一眼就是持久化的 false（开关在设置单例里，挂载前已灌入）。
  await openSettings(page)
  const holdState = await skinRestoreHoldState(page)
  expect(holdState.intercepted, '皮肤库的读取没被拦到——本条用例没测到东西').toBeGreaterThan(0)
  expect(holdState.restored, '此刻恢复应该还没完成').toBe(false)
  await expect(page.getByTestId('settings-beatmap-colours-toggle')).not.toBeChecked()

  // 放行之后仍然是 false，不闪回。
  await releaseSkinRestoreHold(page)
  await page.waitForFunction(() => (window as unknown as { __owSkinRestored: () => boolean }).__owSkinRestored(), undefined, { timeout: 10000 })
  await expect(page.getByTestId('settings-beatmap-colours-toggle')).not.toBeChecked()

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  await closeSettings(page)
})
