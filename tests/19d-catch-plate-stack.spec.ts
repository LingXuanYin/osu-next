// 19d 号票：catch 接盘堆叠与清盘（盘上果实、掉落、命中炸开）——端到端验收。
//
// 覆盖：
//   1. 盘上堆叠计数（票面验收条 1「连续接住 N 个后暂停帧里盘上可见 N 个缩小的物件」）——结构钩子
//      （`window.__owCatchPlate()`，2026-09-30 本机续作新增，镜像既有 `__owCatchTrails` 同一条
//      "零产品调用点/只读/dispose 里删除"纪律）+ 像素双证。
//   2. 连击收尾命中 ⇒ explode、漏接 ⇒ drop（票面验收条 1 第二句），两个时刻点断言。
//   3. 2026-09-30 订正专项：谱面以 banana shower 收尾时，最后一个 banana 仍然
//      LastInCombo=true（`BananaShower.cs:14`），盘上残留必须清空；对照 fruit 收尾时不清空
//      （通用规则不适用于 banana 这条不能被订正误伤）。
//   4. tinyDroplet 修复专项：tinyDroplet 命中后应该像 droplet 一样立即弹开（explode）+ 触发
//      hit lighting——本机续作证伪了"官方 getCaughtObject 对 tinyDroplet 返回 null"这条错误
//      引用（`case Droplet:` 类型模式匹配同时匹配子类 TinyDroplet）。
//   5. hit lighting X 位置漂移修复专项：两个物件同一帧落在同一 X ⇒ `computePositionInStack`
//      必然抖动，hit lighting 的横向位置必须跟随抖动后的堆叠位置，不能是抖动前的原始候选 X。
//   6. seek 回退（票面验收条 2）：回退到"接住 K 个"那一刻，盘上数量必须精确等于 K。
//
// 本机（无 GPU/无浏览器环境）只写完这份 spec、做过 grep 级别的钩子/DOM id 核对，**没有运行过**。
// 云端恢复后按 `.tmp/19d-fix-r1.md`「待云端」小节逐条执行。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import {
  buildFixtureCatch19dStackOsz,
  buildFixtureCatch19dClearExplodeOsz,
  buildFixtureCatch19dClearDropOsz,
  buildFixtureCatch19dBananaShowerEndOsz,
  buildFixtureCatch19dFruitEndOsz,
  buildFixtureCatch19dTinyDropletOsz,
  buildFixtureCatch19dSeekOsz,
} from './helpers/catch19d-fixtures'

// ---------------------------------------------------------------------------
// 与 `tests/19b-catch-dash-afterimage.spec.ts` 同款本地 helper（各票各自复制一份，见该文件头
// 注释「文件所有权隔离，避免并发写冲突」——本票不 import 那份文件）。
// ---------------------------------------------------------------------------

async function importOszAndStart(page: Page, osz: Buffer, fixtureName: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fixtureName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

interface PlateSnapshot {
  plate: readonly { kind: string; localOffsetX: number; localOffsetY: number; isHyperDashFruit: boolean }[]
  dropped: readonly { kind: string; animation: 'drop' | 'explode'; startTimeMs: number }[]
  hitLighting: readonly { startTimeMs: number; comboColourTint: number; localOffsetX: number }[]
}

/** 读快照 + 判断 `__owCatchPlate`/`__owGameplayRuleset` 两个钩子是不是还在——banana-shower 收尾
 *  的两条测试故意不加垫场物件（见 fixtures 头注释的风险说明），`isComplete()` 可能已经把游戏切到
 *  结算页、把两个钩子都拆了。钩子缺失时返回 `null`，调用方据此判定「样本拿不到」而不是把
 *  空数组误读成「盘上确实是空的」。 */
async function readPlateSnapshot(page: Page): Promise<PlateSnapshot | null> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __owCatchPlate?: () => PlateSnapshot
      __owGameplayRuleset?: () => { objectStates: readonly { kind: string; judged: boolean }[] } | null
    }
    if (!w.__owCatchPlate || !w.__owGameplayRuleset?.()) return null
    return w.__owCatchPlate()
  })
}

async function readObjectStates(page: Page): Promise<readonly { kind: string; judged: boolean }[] | null> {
  return page.evaluate(() => {
    const w = window as unknown as { __owGameplayRuleset?: () => { objectStates: readonly { kind: string; judged: boolean }[] } | null }
    return w.__owGameplayRuleset?.()?.objectStates ?? null
  })
}

/**
 * 暂停后 seek——**把采样时刻钉死**，这是本票 2026-10-01 云端轮实测出来的必要修正。
 *
 * `seekToTrackTime()`（`tests/helpers/gameplayReady.ts`）走的是 `window.__owRequestSeek` →
 * `Gameplay.svelte` `requestSeek()` → `AudioClock.seek()`。播放中（`playState==='playing'`，
 * 即本 spec 默认的状态）那个方法走 `this.play()` 分支——**重锚 + 继续播放**，不是"停在这个时刻"。
 * 于是 seek 返回后、`waitForNextRenderFrame()` 的双 rAF 跑完时，谱面时间已经又往前走了
 * 一两帧到几十毫秒（共享 GPU 宿主上 rAF 会更抖）。实测（`19d-diag` 槽位 19d-r3，真 GPU）：
 *
 * | 目标 | 实际落点 | 后果 |
 * | --- | --- | --- |
 * | 3399 | 3430.9（+31.9ms） | 越过了第 3 个 fruit 的 3400 ⇒ 回退变成前进，盘上多一个 |
 * | 3300 | 3329.0（+29.0ms） | hit lighting 的 450ms 窗只剩 ~19ms 余量（19e 起窗口为 400ms，见用例内注释） |
 *
 * 暂停后 `AudioClock.seek()` 走另一条分支（`pausedTrackTimeMs = trackTimeMs`，不触碰
 * source/playing/rate）⇒ 时钟精确定格在目标上，采样与读数同一时刻。实测对照（同夹具同目标）：
 * 播放中 seek → 判定 3 个；暂停后 seek → 判定 2 个（第 3 个 `judged=false`，正确）。
 *
 * ⚠️ **一局只暂停一次**（`PAUSE_COOLDOWN_MS` / `ResumeGate='countdown'`，见
 * `tests/39c-catch-gameplay.spec.ts` `pauseGameplay` 头注释）：本 helper 只暂停、不恢复，
 * 调用它的用例之后所有 seek 都在暂停态下进行（仍然是精确落点，只会更准）。需要截图取像素证据的
 * 用例**不能**用它——`PauseMenu` 是 `inset:0` + `rgba(0,0,0,0.65)` 的全屏遮罩
 * （`src/screens/PauseMenu.svelte` `.pause-menu`），会把 playfield 盖掉。
 */
async function pauseGameplay(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
}

/** 暂停后 seek（见 `pauseGameplay` 头注释）。断言 `data-play-state` 仍是 `paused`——seek 不该把它
 *  恢复成 playing；若这里变红，说明"暂停态 seek"这条前提没了，依赖它的所有采样断言都不再可信。 */
async function seekToTrackTimePaused(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
}

/** 读本渲染器的六层层序（自底向上 = 绘制顺序）。见 `CatchPlayfieldRenderer.ts` 的 `__owCatchLayers`
 *  钩子头注释：它回报的是 stage 真实 children 里那六层的先后，不是源码里常量数组的副本，
 *  所以把 `addChild` 插错槽时这里会跟着变。 */
async function readLayerOrder(page: Page): Promise<readonly string[] | null> {
  return page.evaluate(() => (window as unknown as { __owCatchLayers?: () => readonly string[] }).__owCatchLayers?.() ?? null)
}

// ===========================================================================
// 1. 盘上堆叠计数（结构钩子 + 像素双证）
// ===========================================================================

test('接住 3 个同连击组 fruit 后，盘上（__owCatchPlate）精确显示 3 个条目，截图留证', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dStackOsz(-19601), 'fixture-catch19d-stack')

  // 第 3 个 fruit 判定时刻 3400ms，之后 1ms 采样，避免踩在判定边界上。
  await seekToTrackTime(page, 3401)
  await waitForNextRenderFrame(page)

  const snapshot = await readPlateSnapshot(page)
  expect(snapshot, '钩子应该还在（这份夹具后面还有 9000ms 的垫场物件，不会 isComplete）').not.toBeNull()
  expect(snapshot!.plate.length, `盘上应该恰好 3 个条目，实际：${JSON.stringify(snapshot!.plate)}`).toBe(3)
  expect(snapshot!.plate.every((e) => e.kind === 'fruit'), '3 个都应该是 fruit').toBe(true)
  expect(snapshot!.dropped.length, '还没有任何清盘事件，dropped 应该是空的').toBe(0)

  // **2026-10-01 新增断言（收紧，不改动既有断言的语义）**：防碰撞抖动真的生效了。
  //
  // 这份夹具的 3 个 fruit 全部在同一 X=256（见 `catch19d-fixtures.ts` `buildFixtureCatch19dStackOsz`
  // 头注释），上盘时 `computePositionInStack` 的候选位置与已有条目距离恒为 0 < checkDistanceSq
  // ⇒ 第 2、3 个**必然**触发抖动循环，各自被随机推开（`Catcher.cs:385-400`，本仓
  // `CatchPlayfieldRenderer.ts:389`）。⇒ 三个 `localOffsetX` 两两不等是"抖动生效"的直接观测。
  //
  // 为什么必须加这一条：在此之前本 spec **没有任何位置断言**——case 1 只断计数与 kind，case 7 的
  // `localOffsetX` 是「hit lighting 与 plate 两条都取自同一次判定的值」的**相对比较**。两者在
  // "抖动被整个关掉"时都照样绿（三个 offset 全变 0，case 7 仍然 `0 === 0`）⇒ 把
  // `computePositionInStack` 的 while 条件改成 `while(false)` 会**假绿**，票面验收条 1 的头号视觉
  // 主张（"叠在接盘上方、随机抖动错开"）就只剩单测在守。加上这条之后该变异会精确命中本用例。
  const offsetsX = snapshot!.plate.map((e) => e.localOffsetX)
  expect(
    new Set(offsetsX).size,
    `3 个同 X 的 fruit 上盘时必须被防碰撞抖动错开（Catcher.cs:385-400），localOffsetX 应两两不等，实际：${JSON.stringify(offsetsX)}`,
  ).toBe(3)

  // 像素双证：截图留存，供云端亲眼看（本机不能截图，见 CLAUDE.md 视觉验证循环硬规则）。
  // 这里**故意不暂停**——`PauseMenu` 是全屏 `rgba(0,0,0,0.65)` 遮罩（`PauseMenu.svelte`），
  // 暂停了这组像素证据就没了。盘上条目没有任何时间到期逻辑（`plateEntries` 只被清盘/回退移除，
  // 见 `CatchPlayfieldRenderer.ts:1189/1305/1343`），所以采样时刻往前走一点不影响本条断言。
  const png = await page.screenshot()
  test.info().attach('19d-plate-stack-3.png', { body: png, contentType: 'image/png' })

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 1b. 六层层序（票面验收条 1 第三句「盘上果实在落下物件之下、接盘之上」）
// ===========================================================================

test('层序：六层容器自底向上必须是 dropped < plateStack < objects < catcher < hitExplosion < trails', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dStackOsz(-19609), 'fixture-catch19d-layers')

  // 层序在构造函数里一次性定死（`addChild` 调用顺序 = Pixi 绘制顺序），与谱面时间无关，
  // 因此不需要 seek 到任何特定时刻——这一条读的是纯结构事实。
  const layers = await readLayerOrder(page)
  expect(layers, '`__owCatchLayers` 钩子应该可用（见 CatchPlayfieldRenderer.ts 该钩子头注释）').not.toBeNull()
  expect(
    layers,
    `六层顺序必须与官方 CatchPlayfield.cs:66-84 + CatcherArea.cs:55-60 + Catcher.cs:151-165 一致，实际：${JSON.stringify(layers)}`,
  ).toEqual(['catch-dropped', 'catch-plateStack', 'catch-objects', 'catch-catcher', 'catch-hitExplosion', 'catch-trails'])

  // 相对关系的单独断言（顺序数组被整体打乱时，这两条能把"哪一对错了"直接指出来，
  // 而不是只报一个整体不等的快照）。
  const idx = (label: string): number => (layers ?? []).indexOf(label)
  expect(idx('catch-plateStack'), '盘上果实在落下物件之下').toBeLessThan(idx('catch-objects'))
  expect(idx('catch-objects'), '落下物件在接盘之下').toBeLessThan(idx('catch-catcher'))
  expect(idx('catch-plateStack'), '盘上果实在接盘之下（票面原话「盘上果实在…接盘之上」）').toBeLessThan(idx('catch-catcher'))
  expect(idx('catch-catcher'), '接盘在 hit lighting 之下').toBeLessThan(idx('catch-hitExplosion'))
  expect(idx('catch-hitExplosion'), 'hit lighting 在残影之下（19b 三层相对序不变）').toBeLessThan(idx('catch-trails'))

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 2. 连击收尾：命中 explode / 漏接 drop
// ===========================================================================

test('连击收尾命中（第 3 个 fruit 在 x=256 被接住）⇒ 盘上清空、全部转入 dropped 且 animation=explode', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dClearExplodeOsz(-19602), 'fixture-catch19d-explode')

  await seekToTrackTime(page, 3401)
  await waitForNextRenderFrame(page)

  const snapshot = await readPlateSnapshot(page)
  expect(snapshot).not.toBeNull()
  expect(snapshot!.plate.length, '清盘之后盘上应该是空的').toBe(0)
  expect(snapshot!.dropped.length, `应该有 3 个条目转入 dropped（2 个之前接住的 + 触发清盘的这个自己），实际：${JSON.stringify(snapshot!.dropped)}`).toBe(3)
  expect(
    snapshot!.dropped.every((e) => e.animation === 'explode'),
    `全部应该是 explode（命中收尾），实际：${JSON.stringify(snapshot!.dropped)}`,
  ).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('连击收尾漏接（第 3 个 fruit 在 x=10，接盘留在 256 接不到）⇒ 盘上清空、全部转入 dropped 且 animation=drop', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dClearDropOsz(-19603), 'fixture-catch19d-drop')

  await seekToTrackTime(page, 3401)
  await waitForNextRenderFrame(page)

  const snapshot = await readPlateSnapshot(page)
  expect(snapshot).not.toBeNull()
  expect(snapshot!.plate.length, '清盘之后盘上应该是空的').toBe(0)
  // 只有前 2 个（被接住的）会转入 dropped——第 3 个漏接的 fruit 本身从未上盘，`isCatchable&&isHit`
  // 为 false，不会生成任何 plate/dropped 条目；它只是清盘的触发者。
  expect(snapshot!.dropped.length, `应该恰好 2 个条目转入 dropped，实际：${JSON.stringify(snapshot!.dropped)}`).toBe(2)
  expect(
    snapshot!.dropped.every((e) => e.animation === 'drop'),
    `全部应该是 drop（漏接收尾），实际：${JSON.stringify(snapshot!.dropped)}`,
  ).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 3. 2026-09-30 订正专项：banana shower 收尾 vs fruit 收尾
// ===========================================================================

test('2026-09-30 订正：谱面以 banana shower 收尾时，最后一个 banana 判定后盘上必须清空（BananaShower.cs:14 终局特判）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dBananaShowerEndOsz(-19604), 'fixture-catch19d-bananashower')

  // 两个 fruit 在 3000/3200ms 被接住，先确认它们确实上盘了（否则后面"清空"这条断言会假阳性——
  // 盘一直是空的也符合"清空"）。
  await seekToTrackTime(page, 3201)
  await waitForNextRenderFrame(page)
  const midSnapshot = await readPlateSnapshot(page)
  expect(midSnapshot, '接住两个 fruit 之后，钩子应该还在').not.toBeNull()
  expect(midSnapshot!.plate.length, `接住 2 个 fruit 后盘上应该有 2 个（还没到 shower），实际：${JSON.stringify(midSnapshot!.plate)}`).toBe(2)

  // spinner 3400-4400ms，`spacing` 从 1000 起对半到 <=100（=62.5），最后一个 banana 的 startTime
  // 精确落在 4400（3400+16*62.5）——见 fixtures 头注释推导。seek 到 4401ms，让它的判定与清盘检查
  // 都已经跑完。
  await seekToTrackTime(page, 4401)
  await waitForNextRenderFrame(page)

  const objectStates = await readObjectStates(page)
  const finalSnapshot = await readPlateSnapshot(page)

  if (objectStates === null || finalSnapshot === null) {
    // 见 fixtures 头注释与 `.tmp/19d-fix-r1.md`「待云端」小节：这份夹具故意不加垫场物件，
    // `isComplete()` 可能已经把游戏切到结算页、拆了两个钩子。这不是本条断言想验证的东西，但也不能
    // 静默跳过——用清楚的诊断信息判失败，交给云端runner看是加垫场物件还是换更早的采样点。
    throw new Error(
      `钩子在 4401ms 已经消失（objectStates=${objectStates === null ? 'null' : 'ok'}, plate=${finalSnapshot === null ? 'null' : 'ok'}）——` +
        `很可能是 isComplete() 提前把游戏切到结算页。需要云端实测确认，若确认属实，改成在 shower 之后另加一个不影响本条判据的极短占位手段` +
        `（不能是新的顶层物件——会破坏"shower 是全谱面最后一个物件"这个前提），或改用更接近判定边界的采样点。`,
    )
  }

  const lastBanana = [...objectStates].reverse().find((o) => o.kind === 'banana')
  expect(lastBanana, '这份夹具应该确实生成了 banana').toBeTruthy()
  expect(lastBanana!.judged, '最后一个 banana 到 4401ms 时应该已经判定').toBe(true)

  expect(
    finalSnapshot.plate.length,
    `2026-09-30 订正前的行为：isLastInCombo 对数组最后一个物件恒返回 false，banana 收尾时plate永远不会清空——` +
      `这条断言应该在修复后为 0，实际：${JSON.stringify(finalSnapshot.plate)}`,
  ).toBe(0)
  expect(
    finalSnapshot.dropped.length > 0 && finalSnapshot.dropped.every((e) => e.animation === 'explode'),
    `盘上原有的 fruit 应该全部转入 dropped 且 animation=explode（CatchBananaJudgement.cs:13 恒 true），实际：${JSON.stringify(finalSnapshot.dropped)}`,
  ).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('对照：谱面以 fruit 收尾时，最后一个 fruit 不是 LastInCombo，盘上不会被清空（通用规则未被订正误伤）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dFruitEndOsz(-19605), 'fixture-catch19d-fruitend')

  await seekToTrackTime(page, 3201)
  await waitForNextRenderFrame(page)

  const snapshot = await readPlateSnapshot(page)
  if (snapshot === null) {
    throw new Error('钩子在 3201ms 就消失了（两个物件都在 3000/3200ms 判定完，isComplete() 可能提前变真）——需要云端实测确认，若属实需要重新设计采样时刻。')
  }
  expect(snapshot.plate.length, `两个 fruit 都应该还在盘上（最后一个 fruit 不该触发清盘），实际：${JSON.stringify(snapshot.plate)}`).toBe(2)
  expect(snapshot.dropped.length, '不应该有任何清盘事件').toBe(0)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 4. tinyDroplet 修复专项
// ===========================================================================

test('tinyDroplet 修复：滑条生成的 tinyDroplet 命中后应该立即弹开（explode）且触发 hit lighting，不是被排除在外', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dTinyDropletOsz(-19606), 'fixture-catch19d-tinydroplet')

  // 前提自检：这份夹具的滑条确实生成了至少一个 tinyDroplet（不假设采样点/tick 密度公式，直接读真实
  // 转换结果——按 SHARED-RULES 第 8 节"弱断言放过真 bug"纪律，这个自检本身也是断言的一部分）。
  //
  // ⚠️ **2026-10-01 云端轮订正：本条改为"只向前 seek"（0 → 3300），不再先跳到 9001 再退回来。**
  //
  // 旧版是 0 → 9001（做上面这个自检）→ 3300（采样）。那个 9001 的往返会触发一条**与本条要验的
  // 东西无关的独立缺陷**：`droppedEntries`/`hitLightingEntries` 超窗后被移除时不清理
  // `processedJudgements` 标记（`CatchPlayfieldRenderer.ts:1348-1360` 的到期过滤只 `return false`，
  // 而撤销过滤 `:1197`/`:1207` 会 `delete`、新增路径 `:1241` 会 `add`），第 2 步守卫
  // （`:1239` 的 `processedJudgements.has(o)`）因此把这个物件事后整个跳过，永不重建；`:1232-1233`
  // 的 Set 清扫只删 `!o.judged` 的，恰好在"到期时仍被判定的物件"上 no-op。⇒ 前进到 9001 时两条
  // tinyDroplet 已判定、进 dropped、随即超窗移除（标记残留），退回 3300 时它们**仍 `judged`**
  // （3399 之前的 seek 不会撤销它们的判定）⇒ 第 2 步跳过 ⇒ dropped 恒空。
  //
  // **实测（槽位 19d-r3，真 GPU，`tests/19d-diag.spec.ts` 的 B2/B4 对照）**：
  //   B2 0→9001→3300（旧版走法）：dropped=[], hitLighting=[]
  //   B4 0→2900→3300（对照）    ：dropped=[2 条 tinyDroplet explode], hitLighting=[3 条]
  // 同一目标时刻、判定集合几乎相同（两者都是同样 6 个物件、同样的 kind/index，`judgedAtMs` 只因
  // 两次真实运行各自的渲染抖动略有不同，不是路径造成的差异——已逐字段比对确认），渲染状态不同。
  //
  // ⚠️ **两个空数组的结论不同，不能合并成一句 "这是 parity"。分开记：**
  //
  // **(A) `dropped=[]` 是 parity——这是对的，不要"修"它。** 官方倒放只有一条撤销机制——
  // `Playfield.Update()`（`pinned-b11b274d` 树 `osu.Game/Rulesets/UI/Playfield.cs:276-286`）从
  // `judgedEntries` 栈顶逐个弹出 **`RawTime > Time.Current`**（即判定时刻晚于目标时刻）的条目调用
  // `revertResult`；本例两个 tinyDroplet 的判定时刻（3074.7/3136.3 一类，详见上面测得的 `judgedAtMs`）
  // **早于**目标 3300，永远不落在"RawTime > Time.Current"这个集合里，不管是直接退回还是先前进再退回
  // ——官方自己的撤销机制也不会碰它们。而放盘物件的掉落贵化（`CaughtObject`）是即发即弃：
  // `RemoveWhenNotAlive => true`（`CaughtObject.cs:34`，无条件覆盖）+ `Catcher.cs:487-489`
  // 的 `d.LifetimeStart = Clock.CurrentTime; d.Expire();`（注释原文"disposed correctly when
  // rewinding replay"）——一旦过期即被框架永久移除；`Catcher.OnRevertResult`
  // （`Catcher.cs:276-277`）也只 `RemoveAll`，从不重建。⇒ 官方在同样的 9001→3300 往返下，
  // 这两个 tinyDroplet 的掉落动画**同样会消失、同样不会回来**——这是官方自己的 fire-and-forget
  // 设计，不是本仓渲染器的 bug。本票验收条 2（seek 正确性）管的是**盘上堆叠数量**这个纯状态
  // （两条路径下都是纯的——`plateEntries` 没有任何时间到期逻辑），不管短暂的掉落/炸开动效在
  // 倒放后是否"看起来还在播"——官方自己都不保证这一点。
  //
  // **(B) `hitLighting=[]` 不是 parity，是产品缺陷（19d 修复轮 1 已修）。** 官方打击发光的容器
  // `HitExplosionContainer` 与 `CaughtObject` 的机制不同：它是 `PooledDrawableWithLifetimeContainer`
  // 且 `RemoveRewoundEntry => true`，条目在向后 seek 越过其生命周期边界后会**重新物化**（这正是
  // 「官方 hit lighting 是时间窗内的瞬时视觉，不随路径消失」的实现方式）。旧实现把它按
  // 「到期即整体移除条目」处理（与掉落同款），丢掉了重新物化的可能；修复 1 改为**到期只停画、
  // 保留条目**（移除条件收敛为唯一的 `elapsed < 0`），条目因此能在 seek 回到窗口内时复活。
  // ⇒ 与 (A) 不同，这里的两条路径**应当**给出相同的 hitLighting 集合；用例 1b/9 的
  // 「pause, 0→9001→3300 的 hitLighting.length 等于同刻只向前读的值」正是在锁这条。
  //
  // 本条用例的目的是验 **B1（tinyDroplet 应当可接）**这个修复，与上面两条 parity/缺陷结论无关；
  // 旧版的 9001 往返只是顺手做的自检，改为在同一目标时刻直接读对象列表即可（`objectStates` 与盘上
  // 条目无关，任何时候都能读，不需要先遍历全谱）——这里只是换一种更直接的写法，不是在回避什么。
  await pauseGameplay(page)
  await seekToTrackTimePaused(page, 3300)
  const objectStates = await readObjectStates(page)
  expect(objectStates, '钩子应该还在（垫场物件在 9000ms）').not.toBeNull()
  const tinyDroplets = (objectStates ?? []).filter((o) => o.kind === 'tinyDroplet')
  expect(tinyDroplets.length, `这份夹具应该至少生成 1 个 tinyDroplet，实际种类分布：${JSON.stringify([...new Set((objectStates ?? []).map((o) => o.kind))])}`).toBeGreaterThan(0)

  // **2026-09-30 订正 3（核实方 §5.2b）**：旧版在 3550ms 采样、注释写「滑条 500ms 结束」——两句都错。
  // 夹具现在显式给了 `[TimingPoints]`（500ms/beat）且整条路径贴着接盘（x 256→296，全部落在
  // catchHalfWidth(CS4)=48.678 内）。按 `convert.ts` 的真实转换推得的期望值（云端必须实测复核）：
  //   滑条头 3000ms；第一个整点 tick 3062.5ms 生成 tinyDroplet（x=259.5，|Δ|=3.5 ⇒ 命中）；
  //   3125ms 再一个（x=281，|Δ|=25 ⇒ 命中）；滑条本体在约 3250ms 结束。
  // 因此采样窗口取 **3300ms**（第一个 tinyDroplet 判定 +267ms，explode 动画 1000ms 窗口内、
  // 750ms 淡出未结束）。此时期望 dropped 恰好 2 条 tinyDroplet（3062.5/3125 两个都命中），
  // 且都在 1000ms 窗内（`CatchPlayfieldRenderer.ts:1350` 的 `maxDuration`）。
  const midSnapshot = await readPlateSnapshot(page)
  expect(midSnapshot).not.toBeNull()
  const tinyInDropped = midSnapshot!.dropped.filter((e) => e.kind === 'tinyDroplet')
  expect(
    tinyInDropped.length > 0,
    `3300ms 时 dropped 里应该能看到至少一个 tinyDroplet（explode 动画），实际 dropped：${JSON.stringify(midSnapshot!.dropped)}`,
  ).toBe(true)
  expect(
    tinyInDropped.every((e) => e.animation === 'explode'),
    'tinyDroplet 与 droplet 共用 CaughtDroplet.StaysOnPlate=>false，应该恒是 explode',
  ).toBe(true)
  // 同一个修复的另一半：tinyDroplet 命中也必须触发 hit lighting（`addLighting` 不按种类过滤，
  // `Catcher.cs:223`）。修复前 tinyDroplet 被排除在 `isCatchable` 之外，这条为 0。
  expect(
    midSnapshot!.hitLighting.length > 0,
    `命中 tinyDroplet 时也应该产生 hit lighting，实际：${JSON.stringify(midSnapshot!.hitLighting)}`,
  ).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 5. hit lighting X 位置漂移修复专项
// ===========================================================================

test('hit lighting 修复：两个 fruit 同时落在同一 X（必然触发 computePositionInStack 抖动）时，hit lighting 的 localOffsetX 必须等于抖动后的盘上位置，不是抖动前的原始候选 X', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  // 复用「堆叠计数」夹具：3 个 fruit 同一时间线依次判定（3000/3200/3400），每一个都在同一个 X=256
  // 上盘——第 2、3 个入盘时，`computePositionInStack` 的 `existingPositions` 非空且候选位置与已有
  // 条目距离为 0，必定触发至少一次抖动循环（见单测「返回值从不与任何输入的已有位置发生碰撞」）。
  await importOszAndStart(page, buildFixtureCatch19dStackOsz(-19607), 'fixture-catch19d-stack')

  // **必须暂停后 seek**（见 `pauseGameplay`/`seekToTrackTimePaused` 头注释）：播放中 seek 有 ~30ms
  // overshoot（见 helper 头注释的实测表），暂停把落点钉死在目标上，此后所有 seek 都在暂停态下。
  //
  // 19e（目标 Default → Argon，「改既有断言」旧值 → 新值：采样 3401 → **3450**、预期 3 条 → **2 条**）：
  // 打击发光的可见窗口由 450ms（Default 自身 transform 末端 50+400）改为 **400ms**（Argon 自身 transform 只有
  // `FadeOutFromOne(400)`，`ArgonHitExplosion.cs:98`；寿命 = `HitExplosion.cs:51` 的 `LatestTransformEndTime`
  // = 400+1，`Transformable.cs:59-79` 只计自身 transform、取 EndTime+1；`LifetimeEntryManager.cs:364`
  // `startTime >= LifetimeEnd` 即死）。⇒ 3000/3200/3400 三次判定**不可能同时可见**：第 1 条在 3400（我方可见
  // 窗口）/3401（官方寿命）到期——旧采样点 3401 恰在这条刀刃上，余量为 0，会偶发读到 3 条。
  // 改在 **3450** 采样，两侧都有余量：第 1 条（3000）已过期 50ms；第 2 条（3200，elapsed 250）与第 3 条
  // （3400，elapsed 50）都在窗内、离到期（3600/3800）还远 ⇒ 稳定 2 条。
  // 本用例的本意不受影响：要钉的是「最后一条 glow 的 localOffsetX = 最后一个盘上位置（抖动后）」，而抖动
  // 只发生在第 2、3 个果实入盘时（第 1 个入盘时盘上没有已有位置）——第 3 条仍在窗内，判据完整保留。
  await pauseGameplay(page)

  await seekToTrackTimePaused(page, 3450)
  const snapshot = await readPlateSnapshot(page)
  expect(snapshot).not.toBeNull()
  expect(snapshot!.plate.length, '应该有 3 个盘上条目').toBe(3)
  expect(snapshot!.hitLighting.length, '3450 时应有 2 条 hit lighting 可见（3200、3400 的；3000 的已过 400ms 可见窗口——19e Argon）').toBe(2)

  // 第 3 个（最后判定的）plate 条目与最后一条 hit lighting 应该对应同一次判定——两者的 localOffsetX
  // 必须完全相等（哪怕经过了抖动）。修复前的实现里 hit lighting 会重算 `o.x - catcherX`
  // （=0，因为这份夹具的 fruit 都在 x=256，catcherX 恒 256），而 plate 条目的 localOffsetX 一旦
  // 触发过抖动就不再是 0——两者会不一致。
  const lastPlate = snapshot!.plate[snapshot!.plate.length - 1]!
  const lastLighting = snapshot!.hitLighting[snapshot!.hitLighting.length - 1]!
  expect(lastLighting.localOffsetX, `hit lighting 的 localOffsetX（${lastLighting.localOffsetX}）应该等于同一次判定在盘上的抖动后位置（${lastPlate.localOffsetX}）`).toBe(
    lastPlate.localOffsetX,
  )

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 6. seek 回退（票面验收条 2）
// ===========================================================================

test('seek 回退：回退到"接住 2 个"那一刻，盘上数量精确等于 2（不是 5、也不是残留上一次前进时的状态）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dSeekOsz(-19608), 'fixture-catch19d-seek')

  // **必须先暂停**（见 `pauseGameplay` 头注释）：本条的两处断言（回退点 3399、前进点 3801）都紧贴
  // 判定边界——第 3 个 fruit 的判定名义时刻是 **3400**，回退目标 3399 只比它早 1ms。播放中 seek 的
  // 实测 overshoot 是 **+31.9ms**（3399 → 3430.9，见 helper 头注释），会把这次"回退"送到 3400 之后，
  // 于是第 3 个也被判定、盘上读成 3 个而不是 2 个。**这是 2026-10-01 云端轮首跑该条变红的根因，
  // 与产品的回退语义无关**（撤消失效的话 3801→3399 不会精确回到 2，而暂停后它精确回到了 2）。
  // 暂停把两次 seek 的落点都钉死，本条才真正在测"回退后盘上还剩几个"。
  await pauseGameplay(page)

  // 先前进到接住全部 5 个之后。
  await seekToTrackTimePaused(page, 3801)
  const forwardSnapshot = await readPlateSnapshot(page)
  expect(forwardSnapshot).not.toBeNull()
  expect(forwardSnapshot!.plate.length, '前进到 3801ms 时应该接住全部 5 个').toBe(5)

  // 回退到只接住 2 个那一刻（第 3 个判定时刻是 3400ms，回退到 3399ms 之前）。
  await seekToTrackTimePaused(page, 3399)
  const backwardSnapshot = await readPlateSnapshot(page)
  expect(backwardSnapshot).not.toBeNull()
  expect(backwardSnapshot!.plate.length, `回退到 3399ms 时盘上应该精确是 2 个（第 3/4/5 个都还没判定），实际：${JSON.stringify(backwardSnapshot!.plate)}`).toBe(2)

  // 再前进回 3801ms，确认能重新长回 5 个（不是回退把状态搞坏、之后再也长不回去）。
  await seekToTrackTimePaused(page, 3801)
  const forwardAgainSnapshot = await readPlateSnapshot(page)
  expect(forwardAgainSnapshot).not.toBeNull()
  expect(forwardAgainSnapshot!.plate.length, '再次前进到 3801ms 应该重新变回 5 个').toBe(5)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 6. 修复轮 1：hit lighting 跨 seek 复活 / dropped 幽灵按向后 seek 移除
// ===========================================================================

test('修复 1：hit lighting 到期只停画、条目保留 ⇒ seek 前进越过窗口再退回窗口内，它必须复活到与"只向前"同刻相同的条数', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dTinyDropletOsz(-19610), 'fixture-catch19d-hitlight-revive')

  // **必须先暂停**（见 `pauseGameplay` 头注释）：本条两处读点都在 3300ms（tinyDroplet 判定后
  // 200ms 上下、贴着打击发光的可见窗口边界——19e 起为 400ms，原 450ms），播放中 seek 的 +31.9ms overshoot 会改写落点。
  await pauseGameplay(page)

  // (1) 只向前：0 → 3300，读基线。此刻这条滑条的 hit lighting 应全部在 400ms 可见窗口内（19e Argon，原 450ms）——滑条头
  //     fruit（约 3000）加两个命中 tick 生成的 tinyDroplet（约 3067/3134，见云端 dump），
  //     3300 时三者的 elapsed 分别是 300/233/166ms，都 < 400（19e 前为 < 450）。条数应为正——这正是本断言能证伪的前提。
  //     （实测基线条数为 **3**，见变异 m1 的 `Expected: 3`。）
  await seekToTrackTimePaused(page, 3300)
  const forward = await readPlateSnapshot(page)
  expect(forward).not.toBeNull()
  const forwardCount = forward!.hitLighting.length
  expect(
    forwardCount,
    `只向前到 3300ms 时 hit lighting 应至少 1 条（滑条头 + 命中 tick 的判定都在 400ms 可见窗口内），实际：${JSON.stringify(forward!.hitLighting)}`,
  ).toBeGreaterThan(0)

  // (2) 先前进越过窗口再退回 3300。**前进目标取 4000，不是更大的数**：本夹具最后一个物件在
  //     9000ms（垫场 fruit），seek 到 9000 之后会让谱面 `isComplete()` 变真、可能跳结算页并拆掉
  //     钩子（同一风险见 `buildFixtureCatch19dBananaShowerEndOsz` 头注释）。4000 足够让三条
  //     hit lighting 全部过期（最早判定 3000，4000−3000=1000 ≫ 400；两条 tinyDroplet 约
  //     3074/3136 亦然），又远在末尾物件之前。
  //     修复 1 之后：到期只停画、条目保留，退回窗口内即复活 ⇒ 条数必须回到 (1) 的基线。
  //     变异（回退修复 1）= 到期又整体移除 ⇒ 4000 那一步把它们删光（且标记不回收 ⇒ 退回后第 2 步
  //     也跳过后重建），退回后条数为 0 < 基线。
  await seekToTrackTimePaused(page, 4000)
  await seekToTrackTimePaused(page, 3300)
  const roundTrip = await readPlateSnapshot(page)
  expect(roundTrip).not.toBeNull()
  expect(
    roundTrip!.hitLighting.length,
    `4000→3300 往返后 hit lighting 应回到只向前同刻的条数 ${forwardCount}，实际：${JSON.stringify(roundTrip!.hitLighting)}`,
  ).toBe(forwardCount)

  // 同一时刻、同一份状态，盘上堆叠数量也应与只向前一致（往返不该动到 plate 这条纯状态）。
  expect(roundTrip!.plate.length, '往返后盘上堆叠数量应与只向前同刻一致').toBe(forward!.plate.length)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('修复 2：清盘产生的 dropped 幽灵在向后 seek 越过其起点后必须移除（不再残留 \'未来\' 条目）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19dClearExplodeOsz(-19611), 'fixture-catch19d-drop-ghost')

  // **必须先暂停**（见 `pauseGameplay` 头注释）：3401 只比清盘时刻 3400 晚 1ms，播放中 seek 的
  // +31.9ms overshoot 会把它送到 3400 之后很远，落点不可控。
  await pauseGameplay(page)

  // (1) 前进到 3401：清盘已发生（3400 是 LastInCombo），3 条 fruit 转入 dropped（explode）。
  await seekToTrackTimePaused(page, 3401)
  const atClear = await readPlateSnapshot(page)
  expect(atClear).not.toBeNull()
  expect(
    atClear!.plate.length,
    `3401ms 清盘后盘上应为空，实际：${JSON.stringify(atClear!.plate)}`,
  ).toBe(0)
  expect(
    atClear!.dropped.length,
    `3401ms 清盘后应有 3 条 fruit 转入 dropped，实际：${JSON.stringify(atClear!.dropped)}`,
  ).toBe(3)

  // (2) 回退到 3300（清盘之前）。三条 dropped 的 `startTimeMs` 都取自**触发清盘的那个物件**的
  //     `judgedAtMs`（约 3400），因此退回 3300 时 `elapsed ≈ -100 < 0`——"起点在未来"的幽灵条目。**三条中只有一条（source=3400）会被第 1 步撤销过滤摘掉**（3400 在 3300 尚未判定，
  //     `!judged`），另外两条的 sourceObject 仍是 3000/3200、在 3300 **依然 judged**，第 1 步不会碰
  //     它们。⇒ 该用 `dropped` 的**剩余条数**来判别：修复 2 把 `elapsed<0` 与"到期"同等处置（移除）
  //     ⇒ 0；变异（回退修复 2）= 只按 `elapsed>=maxDuration` 删除 ⇒ 这两条负数 elapsed 残留 ⇒ 2。
  //
  //     ⚠️ **判别行是 `dropped`，不是 `plate`。** `plate` 在这里恒为 0，但那与修复 2 无关：清盘时
  //     `plateEntries` 被整体置空，而官方**没有**"回退越过触发点就把盘上物件放回去"的路径
  //     （`Catcher.OnRevertResult` 只 `RemoveAll`，从不重建；见本条上面 tinyDroplet 用例的长注释
  //     (A) 段与核实方裁定）。把断言挂在 `plate` 上测不到修复 2，反而会读到一个与本次修复无关的 0。
  await seekToTrackTimePaused(page, 3300)
  const afterRewind = await readPlateSnapshot(page)
  expect(afterRewind).not.toBeNull()
  expect(
    afterRewind!.dropped.length,
    `回退到 3300（清盘之前）后 dropped 必须为空——那两条（source=3000/3200，仍在 judged）的起点在未来，不该残留；实际：${JSON.stringify(afterRewind!.dropped)}`,
  ).toBe(0)
  expect(
    afterRewind!.plate.length,
    `回退到 3300 时盘上应为空：清盘时 plateEntries 已被置空，官方无恢复路径（核实方裁定，非缺陷）。实际：${JSON.stringify(afterRewind!.plate)}`,
  ).toBe(0)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
