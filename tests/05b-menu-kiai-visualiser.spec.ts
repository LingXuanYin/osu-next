// 05b 号追加票：logo 频谱环（票面故事 390/391）+ kiai 侧翼闪光/星幕喷泉（故事 392）的端到端
// 机制存在性证明。数值核心的精确断言已经在 `src/screens/menu/logoVisualiser.test.mts` /
// `menuKiai.test.mts` 里用可注入时钟/可注入分析器数据离线覆盖（见 05b 报告），本文件只证明
// 真实入口下的接线确实工作——按 CLAUDE.md「无 GPU 开发机」条款：只验证机制存在，不对动效流畅度
// 或真实频谱观感下结论。
//
// **kiai 触发的"恰好一次"这条精确语义不在本文件重复验证**——DOM 粒子计数会被喷发窗口（800ms）
// 与粒子寿命（300-1000ms）的重叠层层稀释，靠截图/DOM 计数反推"精确一次"是脆弱断言（数值本身
// 已经在 `menuKiai.test.mts` 的 `stepFountainTrigger` 单测里用注入时钟精确覆盖）。本文件只证明
// 两件事：① 真实进入 kiai 附近确实会喷发（正例，机制存在）；② 从 kiai 区间中段起播确实不喷发
// （负例，机制没有"逢kiai就喷"这种更粗暴的误实现）。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { collapseMainMenu, gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { waitForLogoSettled } from './helpers/sharedLogo05e'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav, stereoToneWav, broadbandNoiseWav } from './helpers/menu05b'
import { installVisualiserBarReader, type VisualiserBarWindow } from './helpers/visualiserBars46b'
import { SIDE_FLASH_BOX_FADE_IN_MS } from '../src/screens/menu/menuKiai.ts'
import { holdLogoMotion, readInitialScreenUnit } from './helpers/screenUnit117'

// 46b：频谱环每轮一条路径（`.logo-visualiser-round`，5 条 × 200 根条），不再是 1000 个 rect。量条形几何的用例经
// `installVisualiserBarReader`（`tests/helpers/visualiserBars46b.ts`）把路径拆回每根条，再用路径的 `getScreenCTM()` 换到屏幕——
// 判据与原先读 rect 时一字不改，量的仍是浏览器画出来的几何。

declare global {
  interface Window extends VisualiserBarWindow {
    __owMenuChannelAmplitudes?: () => { left: number; right: number }
    __owMenuTrackTimeMs?: () => number | null
    __owMenuSeekTrackMs?: (ms: number) => void
  }
}

async function flashAlpha(page: import('@playwright/test').Page, testId: 'menu-flash-left' | 'menu-flash-right'): Promise<number> {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
    return el ? Number(el.style.getPropertyValue('--flash-alpha').trim() || '0') : 0
  }, testId)
}

interface FlashSample {
  /** `performance.now()`——页面内挂钟，采样全程在同一个 `page.evaluate()` 里跑，不受 IPC
   *  往返延迟污染（核实方 p5 探针同款手法，见 `.tmp/v-05b-shots/p5.tmp.mjs`）。 */
  w: number
  tt: number | null
  alpha: number
}

/**
 * 修复轮 4 item 2（核实方核实第 3 轮 N2）：在页面内部用 `requestAnimationFrame` 连续采样一侧闪光
 * 的 `--flash-alpha` 与 `window.__owMenuTrackTimeMs()`，直到音轨时刻越过 `stopTrackTimeMs` 或
 * 4 秒挂钟超时。整个采样循环跑在页面里（不是 Node 侧每帧一次 `page.evaluate()` 往返），帧间隔
 * 只受真实渲染节奏影响，不叠加 IPC 抖动——这是下面两条测试回推真实触发时刻要成立的前提。
 */
async function sampleFlashUntil(
  page: import('@playwright/test').Page,
  testId: 'menu-flash-left' | 'menu-flash-right',
  stopTrackTimeMs: number,
): Promise<FlashSample[]> {
  return page.evaluate(
    ({ testId, stopTrackTimeMs }) => {
      return new Promise<FlashSample[]>((resolve) => {
        const el = document.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null
        const out: FlashSample[] = []
        const t0 = performance.now()
        const tick = (): void => {
          const tt = window.__owMenuTrackTimeMs ? window.__owMenuTrackTimeMs() : null
          const alpha = el ? Number(el.style.getPropertyValue('--flash-alpha').trim() || '0') : 0
          out.push({ w: performance.now(), tt, alpha })
          if ((tt !== null && tt > stopTrackTimeMs) || performance.now() - t0 > 4000) resolve(out)
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
    },
    { testId, stopTrackTimeMs },
  )
}

async function uploadAndSelect(
  page: import('@playwright/test').Page,
  osuText: string,
  audioSeconds: number,
  audio: Uint8Array = toneWav(audioSeconds),
): Promise<void> {
  const osz = buildMenuTestOsz({ 'fixture.osu': osuText }, audio)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'menu05b.osz', mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：导入后唯一的一行已被自动选中，再点它 = 开局；未选中时点它走 `selectRow()` → `jukebox.ensurePlaying()`，见 SongSelect.svelte
}

test('logo 频谱环在选歌页与主菜单都渲染满官方 5 轮（1000 根条形，200×5）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({ setId: 820001, version: 'Baseline', previewTimeMs: 500, lastObjectTimeMs: 6000 })
  await uploadAndSelect(page, osuText, 8)

  // 选歌页挂件：`visualiser_rounds=5` × `bars_per_visualiser=200`（5 条路径，每条 200 根）。
  const scope = '[data-testid="shared-logo"]'
  const shape = () => page.evaluate((s) => {
    const bars = window.__owTestVisualiserBars?.(s) ?? []
    return { rounds: new Set(bars.map((b) => b.j)).size, bars: bars.length }
  }, scope)
  await expect(page.locator(`${scope} .logo-visualiser-round`)).toHaveCount(5)
  expect(await shape()).toEqual({ rounds: 5, bars: 1000 })

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.locator(`${scope} .logo-visualiser-round`)).toHaveCount(5)
  expect(await shape()).toEqual({ rounds: 5, bars: 1000 })

  expect(errors).toEqual([])
})

test('真实进入 kiai 附近：星幕喷泉确实喷发，侧翼闪光强度确实随节拍变化', async ({ page }) => {
  // 预算（DEBTS D47，2026-10-04 05b 关票）：原值 15 s 是 `gotoSongSelect` 还约 0.4 s 时定的；05b 换首屏
  // 后导航实测约 5.0 s（300 次：4.66–5.24 s，`.tmp/05b-full/REPORT.md` §3.2），本用例当天 5 次 13.9–14.2 s，
  // 余量不足 1 s。拆解（`batch1-steps.jsonl` 本用例 14178 ms）：导航 5043 + 导入/选中/回主菜单 ≈1100（同文件
  // :84 用例 6083−5010）+ seek 后等喷泉 ≈1000 + 下面两段采样**各自跑满**4000 / 3000+ ms。
  // 本轮改法：两段采样在判据一满足就提前结束（判据与窗口一字不改，见各自注释），绿路径预计 ≈8 s（待云端实测）。
  // 预算按**每一处有界等待都耗尽**的最坏判决路径定，保证红的时候报的是断言而不是笼统的超时：
  // 导航 5.3 + 前置 1.1 + 喷泉 expect 5.0 + 闪光采样 4.0 + 声道采样 3.0（+末轮 0.15）≈ 18.6 s，
  // 再留约 35% 给云端负载（全量回归时远端 load 11–27）⇒ 25 s。
  test.setTimeout(25_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 60 BPM（beatLength=1000，同静息心跳）、kiai 从 8000ms 开始，预览从 500ms 起播——留出
  // 充裕的"导航到主菜单"缓冲（哪怕云端跑得慢也不会在到达主菜单前就已经越过 8000+500=8500ms 窗口），
  // 真正的"距效果点<500ms"判定发生在音频连续播放、自然跨过 8000ms 那一刻，与导航耗时无关
  // （见 05b 报告对这条时序设计的说明）。
  const osuText = buildMenuTestOsu({
    setId: 820002,
    version: 'KiaiEnter',
    previewTimeMs: 500,
    lastObjectTimeMs: 15000,
    kiaiPoints: [[8000, true]],
  })
  // 真正的双声道音频——见 `stereoToneWav()` 头注释：单声道夹具经浏览器上混后左右恒等，
  // 测不出声道分离对不对。
  await uploadAndSelect(page, osuText, 16, stereoToneWav(16))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 修复轮 3（leader 裁定 2026-09-23 item 8，撤回"不使用任何测试专用的快进时钟钩子"这条此前的
  // 说法）：kiai 起点在 8000ms、预览从 500ms 起播，若让测试真的原地等待这 7.5 秒真实播放时间
  // 流逝，生产代码里驱动 kiai 判定的 `requestAnimationFrame` 循环要在这整整 7.5 秒内不出现任何一次
  // 超过 500ms 的停顿——单机单进程下几乎不可能撞上，但云端 4 道并发共享 CPU 时主线程可能被其它道
  // 抢占导致 rAF 停顿变长，一旦某次停顿跨过了 `[7500,8500]` 这个 1 秒宽的触发窗口两端，喷泉的
  // 一次性边缘检测（`stepFountainTrigger`）就会永久错过这次 kiai（本 fixture 只有一段 kiai），
  // 测试等满 12 秒后超时——这不是产品缺陷（这个"错过窗口就不再补发"的语义完全照抄官方
  // `KiaiMenuFountains.Update()`），而是测试自己制造了一段过长的、对 rAF 停顿零容忍的真实等待。
  //
  // 用 `seekToMs()` 把播放位置直接跳到 7600ms（仍在 8000ms 效果点之前，`kiaiNow` 此刻还是
  // `false`，边缘检测的意义没有被绕过）——之后只需要真实播放推进约 400ms 就能越过效果点、落进
  // 触发窗口，把"裸奔窗口"从 7.5 秒压到不到 1 秒，大幅降低并发负载下撞上停顿的概率，同时仍然是
  // 真实点唱机播放位置在推进、真实 `kiaiTick`/`stepFountainTrigger` 在跑——不是伪造触发。
  await page.evaluate(() => window.__owMenuSeekTrackMs?.(7600))

  // 轮询等待星幕喷泉粒子出现——seek 之后只需要约 900ms 真实播放时间就能穿过触发窗口，5 秒足够
  // 覆盖并发负载下的额外抖动。
  await expect(page.locator('[data-testid="main-menu"] .star-fountain-particle').first()).toBeVisible({ timeout: 5000 })

  // 侧翼闪光：kiai 期间每拍都会给左右其中一侧重新赋一个 >= 0.1 的 alpha（见 `sideFlashAlpha`
  // 的 clamp 下界），静息时初值是 0——只要出现过一次非 "0" 就证明这条链路被真实驱动过。
  //
  // 修复轮 1（leader 裁定 2026-09-23 item 3）：只看"出现过非零"不够——此前的实现把同一个整体
  // 响度喂给左右两侧，永远读到相同的数，同样会让这条断言通过。这里额外采集左右两侧在观察窗口内
  // 出现过的全部取值，断言**至少有一次左右不同**——本夹具的合成音频是单声道 WAV
  // （`toneWav()`），经 `ChannelSplitterNode(2)` 拆分后，右声道输出天生是静音（Web Audio 规范：
  // 输入声道数少于分离器输出数时，多出的输出补静音），左声道则有真实振幅——这恰好是最直接的
  // "左右分离确实生效"证明：如果左右仍然共用同一个分析器，两侧会永远相等，不会出现这种分化。
  //
  // D47（2026-10-04）：采到第一帧满足判据就提前结束，不再固定跑满 4 s。判据是「存在某一帧」（`some`），
  // 提前结束前已采到的那一帧在跑满时同样会被采到，所以判决与跑满完全等价；判据始终不满足时照旧跑满
  // 4 s 再判红。页内的 `nonZero` 与下面 Node 侧的 `isNonZeroFlash` 是同一条判据，改一处必须同改另一处。
  const isNonZeroFlash = (s: { left: string; right: string }): boolean =>
    Boolean((s.left && s.left !== '0') || (s.right && s.right !== '0'))
  const flashSamples = await page.evaluate(() => {
    return new Promise<Array<{ left: string; right: string }>>((resolve) => {
      const samples: Array<{ left: string; right: string }> = []
      const deadline = Date.now() + 4000
      const check = (): void => {
        const left = document.querySelector('[data-testid="menu-flash-left"]') as HTMLElement | null
        const right = document.querySelector('[data-testid="menu-flash-right"]') as HTMLElement | null
        const s = {
          left: left?.style.getPropertyValue('--flash-alpha')?.trim() ?? '',
          right: right?.style.getPropertyValue('--flash-alpha')?.trim() ?? '',
        }
        samples.push(s)
        const nonZero = Boolean((s.left && s.left !== '0') || (s.right && s.right !== '0'))
        if (nonZero || Date.now() > deadline) {
          resolve(samples)
          return
        }
        requestAnimationFrame(check)
      }
      check()
    })
  })
  const sawNonZeroFlash = flashSamples.some(isNonZeroFlash)
  expect(sawNonZeroFlash).toBe(true)

  // 精确断言"左右声道确实各自独立"本身——`sideFlashAlpha` 自带 0.1 的 clamp 下界，clamp 之后
  // 两侧可能巧合相等（即使 clamp 之前的原始振幅明显不同），所以在 clamp 之前的原始读数上比对
  // （`__owMenuChannelAmplitudes`，见 `MainMenu.svelte` 头注释）：本用例的夹具音频是真正的双声道
  // WAV（`stereoToneWav()`，左声道振幅 0.9、右声道 0.05），只要接线正确，两侧原始振幅应该
  // 明显不同——不是巧合的浮点误差级别的差异。
  //
  // D47：同上一段，判据一满足就停，判据与 3 s 窗口不变（`isClearlyDiffering` 就是下面断言用的那条判据）。
  const isClearlyDiffering = (s: { left: number; right: number }): boolean =>
    s.left > 0.001 && s.right > 0.001 && s.left / s.right > 1.3
  const channelAmplitudeSamples: Array<{ left: number; right: number }> = []
  const deadline2 = Date.now() + 3000
  while (Date.now() < deadline2) {
    const sample = await page.evaluate(() => window.__owMenuChannelAmplitudes?.() ?? { left: 0, right: 0 })
    channelAmplitudeSamples.push(sample)
    if (isClearlyDiffering(sample)) break
    await page.waitForTimeout(100)
  }
  // 阈值用比例而不是绝对差。修复轮 2（leader 裁定 2026-09-23 item 2，撤回"频谱字节均值"近似）：
  // 现在读的是 `getFloatTimeDomainData()` 的时域峰值绝对值（`analyserPeakAmplitude()`），440Hz
  // 单音的峰值应当直接逼近注入夹具的真实振幅本身（左 0.9、右 0.05），比旧的频谱均值近似（实测
  // 约 0.003~0.01 量级、比例约 2.4~2.5 倍）贴近得多——`> 1.3` 的阈值仍然留足余量继续沿用，
  // 不随这次算法替换收紧（收紧是"锁死具体实现细节"，不是本轮要修的产品缺陷），只是现在的裕量
  // 应该比此前更宽松地被满足。
  const sawClearlyDifferingChannels = channelAmplitudeSamples.some(isClearlyDiffering)
  expect(sawClearlyDifferingChannels).toBe(true)

  expect(errors).toEqual([])
})

test('修复轮 2（item 3）：宽带音频下频谱环各条形长度明显起伏，不叠成一圈实心', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({ setId: 820004, version: 'Broadband', previewTimeMs: 500, lastObjectTimeMs: 6000 })
  await uploadAndSelect(page, osuText, 8, broadbandNoiseWav(8))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 播放几百毫秒让振幅有机会真正抬升（`TIME_BETWEEN_UPDATES=50ms` 一轮更新，多等几轮）。
  await page.waitForTimeout(600)

  const readHeights = (): Promise<number[]> =>
    page.evaluate(() =>
      (window.__owTestVisualiserBars?.('[data-testid="shared-logo"]') ?? [])
        .filter((b) => b.j === 0) // 只取第一圈（200 根），5 圈是同一份 amplitudes 的重复，取一圈即可看出起伏
        .map((b) => b.length),
    )

  // "叠成一圈实心"的可观察特征是几乎所有条形都逼近同一个（接近最大）长度——宽带白噪声下
  // 200 个频段的真实振幅应该有明显差异。
  //
  // 修复轮 7 item 2/3（核实第 6 轮 leader 裁定）：下面这段历史记录里提到的 `dbToLinearAmplitude`/
  // `(dB+100)/70`/`smoothingTimeConstant` 都已经被替换——振幅数据源从
  // `AnalyserNode.getFloatFrequencyData()`+dB 换算，改成对 `getFloatTimeDomainData()` 原始
  // 采样读原生 FFT（`logoVisualiser.ts` `analyserDbToAmplitudes()`，改前是自算 DFT）。**判据本身（多帧轮询
  // `nearMaxCount`/`aboveHalfCount` 都是相对当帧自身最大值的比例，不依赖具体实现）继续适用**，
  // 不需要跟着改；本轮新增的等效变异见 `.tmp/05b-r7-mut.sh` 的 M10b（在 `analyserDbToAmplitudes()` 的
  // 归一化后加一层 `Math.sqrt()` 压缩动态范围，模拟同一类"数值上界对但压缩了原本该有的
  // 起伏对比"的缺陷）。
  //
  // 修复轮 3（leader 裁定 2026-09-23 item 6）：核实方证伪第 2 轮 M10——把 `dbToLinearAmplitude`
  // 改回一个"看起来也在做归一化"的错误公式（`(dB+100)/70`，线性拉伸而不是指数压缩）时，原来
  // `<180` 的阈值仍然 4/4 全绿，抓不住这类"形状错但也不是全饱和成一片"的映射错误。
  //
  // 修复轮 4（核实方核实第 3 轮 N3：8kHz 夹具测不出映射公式，改 44.1kHz）+ 本轮云端实测发现的
  // 新问题：改到 44.1kHz 之后单帧快照本身不稳定——同一份**正确**实现（`Math.pow(10, dB/20)`）
  // 连续 4 次独立运行里 `nearMaxCount` 稳定在 2~5（`.tmp/05b-report.md` 记录的实测区间），但
  // `aboveHalfCount` 在单帧快照下摆动很大（观察到 60~159 都出现过）——这是 `AnalyserNode` 内部
  // `smoothingTimeConstant` 平滑窗口演化中，某个瞬间恰好动态范围偏窄的正常噪声，不是映射公式的
  // 问题：同一批变异对照（把公式改回 `(dB+100)/70`）连续 4 次运行 `nearMaxCount` 稳定在
  // 172~191、`aboveHalfCount` 稳定在 190+（`minHeight`/`maxHeight` 比值 0.86~0.89，几乎所有桶
  // 都挤在峰值附近）——与正确实现的差距是数量级的，只是"只读一帧"这个采样方式本身对正确实现
  // 不够稳定。改成多帧轮询：`nearMaxCount<50` 单独就已经是可靠到零重叠的判据（2~5 对 172~191），
  // 只要求「连续采样的若干帧里，至少有一帧两条阈值同时满足」——错误的线性拉伸公式在任何一帧都
  // 达不到这个动态范围（不会因为多给几次机会就蒙混过关），只是给正确实现多几次命中有代表性瞬间
  // 的机会，消除采样时机本身带来的假阴性。
  let passingFrame: { nearMaxCount: number; aboveHalfCount: number; maxHeight: number; minHeight: number } | null = null
  let lastFrame: { nearMaxCount: number; aboveHalfCount: number; maxHeight: number; minHeight: number } | null = null
  for (let attempt = 0; attempt < 10; attempt++) {
    const heights = await readHeights()
    expect(heights.length).toBe(200)
    const maxHeight = Math.max(...heights)
    const minHeight = Math.min(...heights)
    const nearMaxCount = heights.filter((h) => h > maxHeight * 0.9).length
    const aboveHalfCount = heights.filter((h) => h > maxHeight * 0.5).length
    lastFrame = { nearMaxCount, aboveHalfCount, maxHeight, minHeight }
    if (nearMaxCount < 50 && aboveHalfCount < 100) {
      passingFrame = lastFrame
      break
    }
    await page.waitForTimeout(100)
  }

  expect(passingFrame, `10 次采样（每次相隔 100ms 墙钟，共约 1 s，不是 10 个渲染帧）内没有一次同时满足 nearMaxCount<50 且 aboveHalfCount<100，最后一次=${JSON.stringify(lastFrame)}`).not.toBeNull()
  expect(passingFrame!.maxHeight - passingFrame!.minHeight).toBeGreaterThan(0)

  expect(errors).toEqual([])
})

// 修复轮 8 item 2（核实第 6 轮二·1/三·1，取代修复轮 7 item 2/3 那条已被证明是假护栏的测试）：
// 核实方 MutCss 变异（把 `.logo-visualiser` 的 CSS 盒子从 200% 缩到 60%，制造与本轮 item 1 修复前
// 同一类"SVG 用户单位≠CSS 像素"的几何缺陷）能让旧测试 13/13 全绿通过——因为旧测试直接读
// `<rect height>` 这个 SVG 属性值，那是用户单位，从头到尾不受 viewBox/CSS 盒子缩放比例影响，
// 缩放 bug 本身根本进不了那条断言的视野。这里改用 `getScreenCTM()` 把 bar 的本地几何点（根部/
// 尖端）变换到真实屏幕坐标（CSS px），量出的是"人眼在屏幕上真正看到的像素"，缩放 bug 会直接
// 反映在这两个数字上。
//
// 取"当前振幅最大的那根 bar"而不是固定取 angle=0 的那根：`indexOffset` 每次 amplitude 更新
// 前进 `INDEX_CHANGE=5`、`gcd(5,200)=5`，angle=0（i=0）那根只会轮到 `indexOffset ≡ 0 (mod 5)`
// 的时间片去采样固定频率音源的峰值 bin，不保证命中；改成全局取最大后用 `getScreenCTM()` 量，
// 不管该 bar 最终转到哪个角度都一样精确（半径方向的距离与旋转角无关）。
function measureVisualiserGeometryPx(
  page: import('@playwright/test').Page,
  scopeSelector: string,
): Promise<{ ballRadiusPx: number; rootDistPx: number; tipDistPx: number } | null> {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope)
    if (!root) return null
    const logo = root.querySelector('[data-testid="menu-logo"]') as HTMLElement | null
    const bars = window.__owTestVisualiserBars?.(scope) ?? []
    if (!logo || bars.length === 0) return null

    let best = bars[0]!
    for (const bar of bars) if (bar.length > best.length) best = bar

    // 46b：条在路径里，根部中点贴着球边缘、尖端中点远离圆心；经路径的 `getScreenCTM()` 换到屏幕（读法见 `tests/helpers/visualiserBars46b.ts`）。
    const screen = window.__owTestVisualiserBarScreen?.(scope, best.j, best.i)
    if (!screen) return null

    const logoRect = logo.getBoundingClientRect()
    const centerX = logoRect.x + logoRect.width / 2
    const centerY = logoRect.y + logoRect.height / 2
    const dist = (p: { x: number; y: number }): number => Math.hypot(p.x - centerX, p.y - centerY)

    return {
      ballRadiusPx: logoRect.width / 2,
      rootDistPx: dist(screen.root),
      tipDistPx: dist(screen.tip),
    }
  }, scopeSelector)
}

// `maxBarLength = diameter(200px) * BAR_RATIO(600/(0.94*460)) ≈ 277.5px`（主菜单大 logo，
// 修复轮 10 item 4 更正了 BAR_RATIO 的分母，见 LogoVisualiser.svelte 头注释）。`toneWav()`
// 振幅 0.5，`analyserDbToAmplitudes()` 对振幅线性，理论峰值 bin ≈0.5：
//   非 kiai（`kiaiMultiplier=0.5`）理论条长 ≈ 277.5 * 0.5 * 0.5 ≈ 69.4px，断言 > 40px。
//   kiai（`kiaiMultiplier=1`）理论条长 ≈ 277.5 * 0.5 ≈ 138.8px，断言 > 100px。
// 两条阈值都留了"440Hz 不一定恰好落在某个 bin 中心"的窗函数主瓣扩散损耗余量，同时远高于
// MutCss 变异（`.logo-visualiser` 的 CSS 盒子 `200%`→`60%`）之后能达到的数值——`.menu-logo-wrap`
// 自己的尺寸固定是 `diameter`px（`MenuLogo.svelte`），所以修复后的原始 scale = `(200%×diameter)
// / (2×diameter 用户单位)` = 1.0（这正是本轮 item 1 要修的那个 1:1 关系）；MutCss 后 scale =
// `(60%×diameter) / (2×diameter)` = 0.3。变异后：`rootDistPx ≈ innerRadius×0.3 = 30px`（球半径
// 100px，偏差 70px，远超 ±6px 容差）；`excessPx` 用真实条长换算是负数（`root+tip` 两段一起被
// 压扁进球心方向，尖端反而比球边缘更靠内）——两条阈值、根部容差都会同时判红，判别力有余量。
// （root/tip 数值分析：全部基于本文件顶部实测确认过的 `.menu-logo-wrap{width:diameter}`
// 这一具体尺寸链路，不是凭直觉估的。）
// ⚠️ 修复轮 12：这两条的 >40px / >100px 只是**量级护栏**，**分不开条长比**——M3 拔线（`BAR_RATIO`
// 改回 `600/460`）下理论值 65.2 / 130.4px 照样过线，云端实测 16/16 绿（`.tmp/05b-acc/` D3）。
// 也没法在这两条上收紧：440Hz 不落 bin 中心（扇贝损耗随 AudioContext 采样率在 0.94–0.99 间变）、
// 每 100ms 一次的 `page.evaluate` 轮询读到的是衰减了不定帧数的值（每帧衰减约 4%），这两项不确定度
// 都大于两种比值之间 6.4% 的差。判别条长比的是下面「修复轮 12：条长比 BAR_RATIO」那条。
test('修复轮 8 item 2：非 kiai 段响亮音频下，条形根部落在球边缘、尖端在真实屏幕像素上明显探出球外', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({ setId: 880001, version: 'R8GeomNonKiai', previewTimeMs: 500, lastObjectTimeMs: 10000 })
  await uploadAndSelect(page, osuText, 12, toneWav(12, 44100))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  // 49x：返回的主菜单是 TopLevel，logo 缩在展开位（D=100）；本条按 Initial 的大 logo（D=200）量，先 Esc 收起、等 logo 停稳。
  await collapseMainMenu(page)
  await waitForLogoSettled(page)

  let best: { ballRadiusPx: number; rootDistPx: number; tipDistPx: number } | null = null
  for (let attempt = 0; attempt < 15; attempt++) {
    const m = await measureVisualiserGeometryPx(page, '[data-testid="shared-logo"]')
    if (m && (!best || m.tipDistPx - m.ballRadiusPx > best.tipDistPx - best.ballRadiusPx)) best = m
    if (best && best.tipDistPx - best.ballRadiusPx > 40) break
    await page.waitForTimeout(100)
  }

  expect(best, '15 次采样（每次相隔 100ms 墙钟，共约 1.5 s，不是 15 个渲染帧）内没有量到任何一根 bar 的几何数据').not.toBeNull()
  const excessPx = best!.tipDistPx - best!.ballRadiusPx
  expect(
    Math.abs(best!.rootDistPx - best!.ballRadiusPx),
    `条形根部到球心的距离=${best!.rootDistPx}px，球半径=${best!.ballRadiusPx}px，应几乎重合（±6px）`,
  ).toBeLessThan(6)
  expect(excessPx, `条形尖端超出球边缘=${excessPx}px，预期 > 40px（理论峰值约 65px）`).toBeGreaterThan(40)

  expect(errors).toEqual([])
})

test('修复轮 8 item 2：kiai 段响亮音频下，条形尖端在真实屏幕像素上探出球外的量级明显高于非 kiai（kiaiMultiplier 1 vs 0.5）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({
    setId: 880002,
    version: 'R8GeomKiai',
    previewTimeMs: 500,
    lastObjectTimeMs: 20000,
    kiaiPoints: [[8000, true]],
  })
  await uploadAndSelect(page, osuText, 22, toneWav(22, 44100))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.evaluate(() => window.__owMenuSeekTrackMs?.(8800))

  // 修复轮 10 item 5（核实第 7 轮 verify-r7.md 三·"条宽"节记录的偶发现象：高并发负载下这条
  // 用例偶尔只量到非 kiai 量级的尖端值，疑为 seek 与 kiai 判定生效之间的竞态）。根因拆成两段
  // 分别用带清晰超时诊断的轮询等到"真"，不是把手写的固定 15 次×100ms 预算再调大掩盖过去：
  //   1) 先确认 `currentTime` 赋值已经真正反映到 `trackTimeMs` 读数上（`seekToMs()` 对
  //      `HTMLMediaElement.currentTime` 的赋值本身是同步的，但留一个显式等待点，把"seek 有没有
  //      落地"与下面"振幅有没有追上"两件事分开诊断，哪一段慢了报错信息里看得出来）。
  //   2) 再等振幅引擎自己的更新节奏（`TIME_BETWEEN_UPDATES=50ms`）追上新的 `kiaiMode`——
  //      `LogoVisualiserEngine.step()` 的累加器逻辑不依赖帧率是否稳定，理论上不会因为高负载下
  //      `requestAnimationFrame` 变稀疏而失效，但给足够长的真实等待窗口（8s）而不是短促的
  //      1.5s，避免把"还没等到"误判成"永远等不到"。
  await expect
    .poll(() => page.evaluate(() => window.__owMenuTrackTimeMs?.() ?? null), {
      message: '等待 seekToMs(8800) 落地到 trackTimeMs 读数超时',
      timeout: 5000,
    })
    .toBeGreaterThanOrEqual(8000)

  let lastMeasurement: { ballRadiusPx: number; rootDistPx: number; tipDistPx: number } | null = null
  // 修复轮 12（类型检查顺手修，断言不变）：`expect.poll` 的 `message` 只收字符串（Playwright 1.61
  // 的类型如此，运行时也只是 `customMessage + "\n\n"` 拼接）——旧写法传箭头函数，报错里拼进去的是
  // 函数源码，最后一次实测值从来没被打印过。改成超时时补打一行、原样抛出 Playwright 的错误。
  try {
    await expect
      .poll(
        async () => {
          const m = await measureVisualiserGeometryPx(page, '[data-testid="shared-logo"]')
          lastMeasurement = m
          return m ? m.tipDistPx - m.ballRadiusPx : Number.NEGATIVE_INFINITY
        },
        {
          message: '等待 kiai 条形尖端超出球边缘 > 100px 超时（最后一次实测见上一行 [kiai 尖端] 日志）',
          timeout: 8000,
        },
      )
      .toBeGreaterThan(100)
  } catch (err) {
    console.log(`[kiai 尖端] 轮询超时，最后一次实测=${JSON.stringify(lastMeasurement)}`)
    throw err
  }

  expect(
    Math.abs(lastMeasurement!.rootDistPx - lastMeasurement!.ballRadiusPx),
    `条形根部到球心的距离=${lastMeasurement!.rootDistPx}px，球半径=${lastMeasurement!.ballRadiusPx}px，应几乎重合（±6px）`,
  ).toBeLessThan(6)

  expect(errors).toEqual([])
})

// ─────────────────────────────────────────────────────────────────────────────
// 修复轮 12：条长比 `BAR_RATIO` 的判别用例（拔线 M3 = `LogoVisualiser.svelte` 的
// `600 / (0.94 * 460)` 改成 `600 / 460`，旧套件 16/16 仍绿 ⇒ 判别力不足）。
//
// 为什么旧套件抓不住 M3（两条路径各有一处把比值「约掉」或「淹掉」）：
//   · 探针路径 `__owVisualiserProbeBars(lengthsPx)` 写的是 `amplitude = len / maxBarLength`，渲染再乘回
//     `maxBarLength` ⇒ 屏幕条长 ≡ len，`BAR_RATIO` 在构造上被约掉（`05b-r11-*` 两份 spec 都走这条）。
//   · 真实音频路径的两条几何用例只断言 >40 / >100px（见上方注释），比值差淹没在振幅不确定度里。
//
// 本用例的做法：走**真实音频 → DFT → 引擎 → `height = maxBarLength × amplitude`** 这条不经归一化的
// 渲染路径，并把 amplitude 做成**可精确预知**的量：
//   1) 纯音频率 13781.25 Hz 在 44.1k 与 48k 两种采样率下都**恰好落在 DFT bin 中心**
//      （`44100/512 × 160 = 48000/512 × 147`），WAV 按页面 AudioContext 的实际采样率生成（不重采样）。
//      bin 对齐时窗函数（Blackman，`AnalyserNode` 规范；改前是 Hann）在峰值 bin 上只剩 `W[0]` 一项（`analyserDbToAmplitudes()` 头注释的推导），
//      `analyserDbToAmplitudes()` 的峰值 bin **恰好等于**时域振幅 A——没有扇贝损耗，与相位无关。
//   2) 引擎更新帧上 `target = A × kiaiMultiplier`，「只上不下」把恰好轮到峰值 bin 的那根条**精确**
//      抬到 target（`LogoVisualiserEngine.step()`：先衰减、再抬升）；下一帧才开始衰减。⇒ 在页面里用
//      rAF **逐帧**记录所有条形的最大高度，全程最大值就是 `maxBarLength × A × 0.5`，且每次更新
//      （50ms 一次）都会**精确复现**——`framesAtMax` 计的就是它复现了几次，是「读到的是精确
//      target、不是某个衰减中间值」的自检。（窗口里混进静音/拼接只会让峰值 bin 变小：
//      `|ΣA·w·e^{iφ}| ≤ A·Σw`，所以全程最大值不可能高估。）
//   3) 振幅链路自检：`__owMenuChannelAmplitudes().left` 是**同一个 media source** 上左声道分析器的
//      时域峰值（单声道 WAV 经 discrete splitter ⇒ 左 = 原信号），必须 ≈ WAV 写入的 A——排除增益/
//      重采样意外，免得把振幅链路的偏差误记到 `BAR_RATIO` 头上。
//
// 预期条长（屏幕 CSS px；`D` = 球直径 = `diameter`，svg 用户单位 = CSS px，由下方前提断言保证）：
//   `L = D × 600/(0.94×460) × 0.5 × A`
// 判据：`|L_实测 − L_预期| ≤ tol`，`tol = gap/3`，`gap = L(600/(0.94×460)) − L(600/460)
//   = D × 0.5 × A × (600/460) × (1/0.94 − 1)`。代入 D=200、A=29490/32768≈0.89996：
//   L_预期 ≈ 124.88px，L_M3 ≈ 117.39px，gap ≈ 7.49px，tol ≈ 2.50px。
//   · 为什么是 gap/3：gap/2 是两假设的中点（越过即被判成另一方）；取 gap/3 给两侧各留 ≥ gap/6≈1.25px。
//   · 实测噪声上界：int16 量化在 512 点 DFT 峰值 bin 上的相对误差 ~1e-5（≈1e-3px）、`getScreenCTM`
//     浮点 ~1e-4px、引擎无随机项 ⇒ 比 tol 小三个数量级 ⇒ 1.3876 与 1.3043 **必然**分开
//     （M3 下 |117.39 − 124.88| = 7.49 > 2.50 ⇒ 红；干净树偏差 ~1e-3 ⇒ 绿）。
//   · 运行期再自检一次噪声：所有「到达全程最大值」的帧彼此相差 ≤ 0.05px（`framesAtMax` 的口径）。
//
// 常量出处（参照树 `$OW_REF_ROOT/osu` @ tag `pinned-b11b274d` = b11b274d1cb5，均用
// `git show pinned-b11b274d:<path>` 读，未 checkout）：
//   · `600`  = `osu.Game/Screens/Menu/LogoVisualisation.cs:36` `private const float bar_length = 600;`
//     ——`:220` `barSize.Y = bar_length * audioData[i]`，与 `:189` `size = Source.DrawSize.X` 同一坐标系。
//   · `0.94` = `osu.Game/Screens/Menu/OsuLogo.cs:42` `SCALE_ADJUST = new Vector2(0.94f)`——
//     `:165` `v.Size = SCALE_ADJUST`（频谱环）、`:177` `Scale = SCALE_ADJUST`（彩球 logoContainer）。
//   · `460`  = `osu.Game/Screens/Menu/IntroSequence.cs:21` `private const float logo_size = 460;
//     //todo: this should probably be 480`——**代理值**（`OsuLogo` 原生贴图尺寸不可得），与
//     `LogoVisualiser.svelte` 头注释记录的取舍相同；本用例锁的是「产品用 600/(0.94×460)」这件事，
//     不替 460 本身背书。
//   · `0.5`  = `osu.Game/Screens/Menu/LogoVisualisation.cs:109`
//     `kiaiMultiplier = beatSyncProvider.CheckIsKiaiTime() ? 1 : 0.5f`（本用例夹具无 kiai 点）。
// 比值由测试自己按上述常量重推，**不 import** 组件常量（同 `BAR_WIDTH_FACTOR` 的 oracle 惯例）。
// ─────────────────────────────────────────────────────────────────────────────
const OFFICIAL_BAR_LENGTH = 600
const OFFICIAL_SCALE_ADJUST = 0.94
const PROXY_LOGO_SIZE = 460
const OFFICIAL_NON_KIAI_MULTIPLIER = 0.5
/** 产品应有的条长比（修复轮 10 起）。 */
const EXPECTED_BAR_RATIO = OFFICIAL_BAR_LENGTH / (OFFICIAL_SCALE_ADJUST * PROXY_LOGO_SIZE) // ≈1.387604
/** 对立假设：M3 拔线（也是修复轮 10 之前）的条长比。 */
const RIVAL_BAR_RATIO = OFFICIAL_BAR_LENGTH / PROXY_LOGO_SIZE // ≈1.304348
/** 在 44.1k（bin 160）与 48k（bin 147）下都恰好落在 bin 中心的频率；两个 bin 都 < 200，引擎读得到。 */
const BIN_ALIGNED_TONE_HZ = 13781.25
const BAR_RATIO_TONE_AMPLITUDE = 0.9
/** 主菜单大 logo 的直径（屏幕单位）。134：贴图 460 × 0.94 = 432.4（`OsuLogo.cs:42`、`IntroSequence.cs:21`），此前是 200。 */
const MAIN_MENU_LOGO_DIAMETER = 460 * 0.94

/** 单声道 16-bit PCM 纯音 WAV（`toneWav()` 的频率/振幅是写死的 440Hz/0.5，这里需要可控的两者）。
 *  返回解码后（int16/32768）的**实际**峰值振幅 A，预测值用它，不用名义的 0.9。 */
function binAlignedToneWav(
  durationSeconds: number,
  sampleRate: number,
  freqHz: number,
  amplitude: number,
): { wav: Uint8Array; peakFloat: number } {
  const numSamples = Math.ceil(durationSeconds * sampleRate)
  const bytes = new Uint8Array(44 + numSamples * 2)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true) // 'RIFF'
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true) // 'WAVE'
  view.setUint32(12, 0x20746d66, true) // 'fmt '
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  view.setUint32(36, 0x61746164, true) // 'data'
  view.setUint32(40, numSamples * 2, true)
  const peakInt16 = Math.round(amplitude * 0x7fff)
  for (let i = 0; i < numSamples; i++) {
    view.setInt16(44 + i * 2, Math.round(peakInt16 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)), true)
  }
  return { wav: bytes, peakFloat: peakInt16 / 32768 }
}

interface MaxBarObservation {
  /** 全程最大的条长（svg 用户单位；46b 前读 `<rect height>`，现从路径拆出，见 `tests/helpers/visualiserBars46b.ts`）。 */
  maxHeightAttr: number
  /** 那一根条在屏幕上的长度：尖端到根部的 `getScreenCTM()` 距离（CSS px）。 */
  lengthPx: number
  /** 根部到球心（CSS px）——应 ≈ D/2。 */
  rootRadiusPx: number
  /** 尖端到球心 = 条尖半径（CSS px）——应 ≈ D/2 + L。 */
  tipRadiusPx: number
  /** `menu-logo` 的 `getBoundingClientRect().width`。 */
  ballDiameterPx: number
  /** 该条 CTM 的线性缩放（`hypot(a, b)`）——svg 用户单位 = CSS px 时为 1。 */
  ctmScale: number
  frames: number
  /** 帧内最大高度落在全程最大值 0.05 以内的帧数（= 精确 target 复现了几次）。 */
  framesAtMax: number
}

/** 在页面里用 rAF **逐帧**扫一遍 `scope` 下全部条形，记录全程最大高度那一帧那一根条的屏幕几何。
 *  每帧都扫（而不是 Node 侧每 100ms 一次 `page.evaluate`）是为了一定读到「引擎更新帧」本身——
 *  只有那一帧的高度是精确的 `maxBarLength × target`，下一帧起就在衰减。观察者排在引擎回调前或后都
 *  一样：DOM 上的每个状态都会保持到引擎的下一帧，观察者每帧都会看到它。 */
function observeMaxBar(
  page: import('@playwright/test').Page,
  scopeSelector: string,
  durationMs: number,
): Promise<MaxBarObservation | null> {
  return page.evaluate(
    ({ scope, durationMs }) =>
      new Promise<MaxBarObservation | null>((resolve) => {
        const root = document.querySelector(scope)
        const logo = root?.querySelector('[data-testid="menu-logo"]') as HTMLElement | null
        const readBars = () => window.__owTestVisualiserBars?.(scope) ?? []
        if (!logo || readBars().length === 0) {
          resolve(null)
          return
        }
        const frameMax: number[] = []
        let best: Omit<MaxBarObservation, 'frames' | 'framesAtMax'> | null = null
        const t0 = performance.now()
        const tick = (): void => {
          let fm = -1
          let fb: { j: number; i: number } | null = null
          for (const bar of readBars()) {
            if (bar.length > fm) {
              fm = bar.length
              fb = bar
            }
          }
          frameMax.push(fm)
          if (fb && (best === null || fm > best.maxHeightAttr)) {
            // 根部中点、尖端中点经路径的 `getScreenCTM()` 换到屏幕（同 `measureVisualiserGeometryPx`）。
            const screen = window.__owTestVisualiserBarScreen?.(scope, fb.j, fb.i)
            if (screen) {
              const rootP = screen.root
              const tipP = screen.tip
              const lr = logo.getBoundingClientRect()
              const cx = lr.x + lr.width / 2
              const cy = lr.y + lr.height / 2
              best = {
                maxHeightAttr: fm,
                lengthPx: Math.hypot(tipP.x - rootP.x, tipP.y - rootP.y),
                rootRadiusPx: Math.hypot(rootP.x - cx, rootP.y - cy),
                tipRadiusPx: Math.hypot(tipP.x - cx, tipP.y - cy),
                ballDiameterPx: lr.width,
                ctmScale: screen.ctmScale,
              }
            }
          }
          if (performance.now() - t0 < durationMs) {
            requestAnimationFrame(tick)
            return
          }
          const b = best
          if (b === null) {
            resolve(null)
            return
          }
          resolve({
            ...b,
            frames: frameMax.length,
            framesAtMax: frameMax.filter((v) => v >= b.maxHeightAttr - 0.05).length,
          })
        }
        requestAnimationFrame(tick)
      }),
    { scope: scopeSelector, durationMs },
  )
}

test('修复轮 12：条长比 BAR_RATIO 在真实渲染路径上可判别——bin 对齐纯音 + 逐帧观测，非 kiai 条长 = D×600/(0.94×460)×0.5×A（M3 的 600/460 必红）', async ({
  page,
}) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  await gotoSongSelect(page)

  // WAV 按页面 AudioContext 的默认采样率生成（产品的 `AudioManager` 同样是 `new AudioContext()` 默认值）
  // ⇒ 不经重采样，分析器看到的就是 WAV 里的 int16 样本。先点一下无交互的元素拿到用户激活，
  // 免得探测用的 AudioContext 在无手势时触发 autoplay 告警。
  // 43c 号追加票：原值 `getByRole('heading', { level: 1, name: '选歌' })` → 新值 `getByTestId('empty-library')`。
  // 出处：官方选歌页没有页面标题元素（`osu.Game/Screens/Select/SongSelect.cs:183-299` 的整棵树里没有），43c 把
  // `<h1>` 改为视觉隐藏（1×1 裁切），Playwright 点不到它；此刻新上下文的曲库必然是空的，空库提示是纯文字、
  // 无点击处理，同样只提供用户激活、不触发任何产品动作（它在右列，logo 的 `pointer-events: none` 不拦截）。
  await page.getByTestId('empty-library').click()
  const sampleRate = await page.evaluate(async () => {
    const ctx = new AudioContext()
    const rate = ctx.sampleRate
    await ctx.close()
    return rate
  })
  expect([44100, 48000], `AudioContext 采样率 ${sampleRate} 不在本用例 bin 对齐设计的两档（44.1k/48k）之内`).toContain(
    sampleRate,
  )

  const { wav, peakFloat } = binAlignedToneWav(16, sampleRate, BIN_ALIGNED_TONE_HZ, BAR_RATIO_TONE_AMPLITUDE)
  const osuText = buildMenuTestOsu({ setId: 880012, version: 'R12BarRatio', previewTimeMs: 500, lastObjectTimeMs: 14000 })
  await uploadAndSelect(page, osuText, 16, wav)

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await collapseMainMenu(page) // 49x：返回的主菜单是 TopLevel（logo D=100），本条按 Initial 的 D=200 量，先 Esc 收起
  // 门禁修复 05b：05e 之后 logo 是共享层里的那一颗，从选歌页回到主菜单要走一段交接（`select>menu:resume`，释放 120 ms + 缩放 200 ms OutQuint），
  // 途中直径 = 每单位 scale 的直径（选歌页基准 → 主菜单 200）按 scale 进度混合 × scale，会先冲过 200 再落回（约 201 px）。
  // 下面 ② 取「全程最大条高」那一帧的几何，观测窗口一旦压到这段交接上，最大值那一帧就落在 D≈200.6–201 的途中，③ 的 D = 200 前提读成红，
  // 精确峰值又只在那一帧复现（framesAtMax = 1）。等交接停稳再观测，与同文件修复轮 9 两条一致。
  await waitForLogoSettled(page)

  // ① 振幅链路自检：分析器输入端的时域峰值 = WAV 写入的 A（下界 0.97：44.1k 下 13781.25Hz 的采样相位
  //    每 16 个样本循环一遍、只有 16 个相位，采样峰值最低 A·cos(π/16)≈0.981A；48k 下 147/512 互素、
  //    相位铺满，≈A。上界 1.01：int16 解码不会放大）。
  await expect
    .poll(() => page.evaluate(() => window.__owMenuChannelAmplitudes?.().left ?? 0), {
      message: `等待分析器输入端出现纯音（期望时域峰值 ≈ ${peakFloat.toFixed(5)}）超时`,
      timeout: 8000,
    })
    .toBeGreaterThan(peakFloat * 0.97)
  const leftPeak = await page.evaluate(() => window.__owMenuChannelAmplitudes?.().left ?? 0)
  expect(leftPeak, `分析器输入端时域峰值 ${leftPeak} 高于 WAV 振幅 ${peakFloat} 的 1.01 倍 ⇒ 振幅链路有意外增益`).toBeLessThanOrEqual(
    peakFloat * 1.01,
  )

  // ② 逐帧观测 2.5s（≈50 次引擎更新）。117：官方频谱环在振幅层与节拍层里随拍缩放（`OsuLogo.cs:149-165`），量几何前让 logo 的变换停在恒等，
  //    否则 CTM ≠ 1、条长里混进节拍缩放。
  await holdLogoMotion(page)
  const u = await readInitialScreenUnit(page) // 131：Initial 态工具栏收起，屏幕单位是 s1
  const obs = await observeMaxBar(page, '[data-testid="shared-logo"]', 2500)
  expect(obs, '主菜单下取不到 logo 或频谱条').not.toBeNull()
  const o = obs!

  const target = OFFICIAL_NON_KIAI_MULTIPLIER * peakFloat
  const expectedLen = o.ballDiameterPx * EXPECTED_BAR_RATIO * target
  const rivalLen = o.ballDiameterPx * RIVAL_BAR_RATIO * target
  const gap = expectedLen - rivalLen
  const tol = gap / 3
  console.log(
    `\n[修复轮 12 条长比] 采样率=${sampleRate}  A=${peakFloat.toFixed(5)}  左声道峰值=${leftPeak.toFixed(5)}  ` +
      `D=${o.ballDiameterPx.toFixed(3)}  CTM 缩放=${o.ctmScale.toFixed(5)}  帧数=${o.frames}  复现最大值的帧=${o.framesAtMax}\n` +
      `    实测条长 L=${o.lengthPx.toFixed(3)}px（height 属性 ${o.maxHeightAttr.toFixed(3)}）  根部半径=${o.rootRadiusPx.toFixed(3)}  条尖半径=${o.tipRadiusPx.toFixed(3)}\n` +
      `    预期 L(600/(0.94×460))=${expectedLen.toFixed(3)}px  对立 L(600/460)=${rivalLen.toFixed(3)}px  gap=${gap.toFixed(3)}  tol=gap/3=${tol.toFixed(3)}\n` +
      `    实测/预期=${(o.lengthPx / expectedLen).toFixed(5)}  ⇒ 反推 BAR_RATIO=${(o.lengthPx / (o.ballDiameterPx * target)).toFixed(5)}`,
  )

  // ③ 前提（任一不成立，下面的预期式就不适用——先报前提，不让它伪装成比值错）。
  expect(
    Math.abs(o.ballDiameterPx - MAIN_MENU_LOGO_DIAMETER * u),
    `主菜单 logo 直径 ${o.ballDiameterPx}px ≠ ${MAIN_MENU_LOGO_DIAMETER}u = ${MAIN_MENU_LOGO_DIAMETER * u}（logo 被缩放了？应处于 Initial 态；117 起按屏幕单位）`,
  ).toBeLessThan(0.5)
  expect(Math.abs(o.ctmScale - 1), `频谱条 CTM 缩放 ${o.ctmScale} ≠ 1 ⇒ svg 用户单位不再等于 CSS px`).toBeLessThan(0.01)
  expect(
    Math.abs(o.rootRadiusPx - o.ballDiameterPx / 2),
    `条形根部半径 ${o.rootRadiusPx}px 不在球边缘 ${o.ballDiameterPx / 2}px 上 ⇒ 「条尖半径 = R + L」不成立`,
  ).toBeLessThan(0.5)
  expect(
    o.framesAtMax,
    `全程最大值只复现了 ${o.framesAtMax} 帧（${o.frames} 帧里）——读到的可能是某个衰减中间值而非精确 target，` +
      '或纯音没有稳定落在峰值 bin 上',
  ).toBeGreaterThanOrEqual(10)

  // ④ 判据：落在 600/(0.94×460) 的预期 ± gap/3 内（M3 的 600/460 落在 gap 之外）。
  expect(
    Math.abs(o.lengthPx - expectedLen),
    `实测条长 ${o.lengthPx.toFixed(3)}px，官方式 D×600/(0.94×460)×0.5×A = ${expectedLen.toFixed(3)}px，` +
      `容差 gap/3 = ${tol.toFixed(3)}px；若 ≈ ${rivalLen.toFixed(3)}px 则条长比被改回了 600/460（M3）`,
  ).toBeLessThanOrEqual(tol)

  expect(errors).toEqual([])
})

// 修复轮 9（leader 2026-09-26 裁定，读源码核实修复轮 8 范围外观察"条宽固定 5px 不随直径缩放"
// 成立）：官方 `LogoVisualisation.cs:220`（`$OW_REF_ROOT/osu` @ pinned-b11b274d）
// `barSize.X = size * sqrt(2*(1-cos(360°/bars_per_visualiser))) / 2`——`bars_per_visualiser=200`
// 时 `factor = sqrt(2*(1-cos(1.8°)))/2 ≈ 0.0157073`，与 `diameter` 同尺度相乘。条宽与振幅无关
// （不依赖 `amplitudes[i]`），不需要真实音频——200×5=1000 根条形恒在 DOM 里（见上面"logo 频谱环
// …恒在 DOM"那条用例），任取一根量宽度即可，不需要挑"当前振幅最大"的那根（那是量长度专属的
// 讲究，见 item 2 的 `measureVisualiserGeometryPx`）。
function measureBarWidthPx(page: import('@playwright/test').Page, scopeSelector: string): Promise<number | null> {
  return page.evaluate((scope) => {
    // 46b：条在路径里（每轮一条 `.logo-visualiser-round`）。取第一轮第一根条的根边（根左 → 根右），经路径的 `getScreenCTM()`
    // 换到屏幕后量欧氏距离——这一轮的 `rotate()` 只做旋转，保长度，不管这根条转到哪个角度，量出来的都是真实屏幕像素宽度。
    const screen = window.__owTestVisualiserBarScreen?.(scope, 0, 0)
    if (!screen) return null
    return Math.hypot(screen.rootRight.x - screen.rootLeft.x, screen.rootRight.y - screen.rootLeft.y)
  }, scopeSelector)
}

// 这里的公式独立于 `LogoVisualiser.svelte` 自己的 `BAR_WIDTH_FACTOR` 常量重新按官方公式算一遍
// （字面量 200 = `bars_per_visualiser`，故意不 import 组件那份常量）——测试自己是一个独立的
// oracle，从同一份官方公式重新推导出期望值，而不是拿组件用来算的同一个常量去验证组件本身
// （那样任何算错都会两边一起错、测不出来）。若以后 `bars_per_visualiser` 改了，两处都要跟着改。
const BAR_WIDTH_FACTOR = Math.sqrt(2 * (1 - Math.cos((2 * Math.PI) / 200))) / 2 // ≈0.0157073

test('修复轮 9：主菜单大 logo（D=200）条形宽度按官方公式随尺寸缩放，不是写死的 5px（官方 ≈3.14px）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await collapseMainMenu(page) // 49x：返回的主菜单是 TopLevel（logo D=100），本条量的是 Initial 的大 logo（D=200），先 Esc 收起
  // 05e：logo 是共享层里全站唯一的那一个，从选歌页回到主菜单要走一段交接（H4），直径在途中；等它停稳再量。
  await waitForLogoSettled(page)
  await holdLogoMotion(page) // 117：同修复轮 12，量几何前让随拍缩放停在恒等

  const widthPx = await measureBarWidthPx(page, '[data-testid="shared-logo"]')
  const u = await readInitialScreenUnit(page) // 117（A-01）：主菜单直径按官方屏幕单位；131：Initial 态工具栏收起，单位是 s1
  const expected = MAIN_MENU_LOGO_DIAMETER * u * BAR_WIDTH_FACTOR
  expect(widthPx, '主菜单 logo 的频谱条（.logo-visualiser-round）未找到或 getScreenCTM 取不到').not.toBeNull()
  expect(
    Math.abs(widthPx! - expected),
    `条形真实屏幕像素宽度=${widthPx}px，官方公式 432.4u(${(MAIN_MENU_LOGO_DIAMETER * u).toFixed(2)})×${BAR_WIDTH_FACTOR.toFixed(7)}≈${expected.toFixed(3)}px`,
  ).toBeLessThan(0.3)

  expect(errors).toEqual([])
})

// 43c 号追加票：选歌页 logo 直径 原值 48px（本仓自定的头部小挂件）→ 新值 = 官方尺寸
// `logo_scale(0.4) × SCALE_ADJUST(0.94) × 460 × u`，期望条宽随之 原值 48×0.0157073 ≈ 0.754px → 新值 ≈ 2.414px
// （1280×720 默认视口：u = 0.888672，D ≈ 153.70）。出处：`SongSelect.cs:78`（`logo_scale = 0.4f`）、`:785`
// （`logo.ScaleTo(logo_scale, …)`）、`OsuLogo.cs:42`（`SCALE_ADJUST = 0.94f`）；460 = `IntroSequence.cs:21`
// `logo_size`，**代用值**：logo 贴图边长不在代码里、不可核验（若是 480，D 偏小 4.3%），与产品
// `src/screens/songSelectLayout.ts` 的 `LOGO_BALL_UNITS` 同一个代用值。u = 选歌页单位（px）= 两层缩放链
// `min(W/1024, (H − 40·s1)/768)`、s1 = min(W/1024, H/768)（`OsuGame.cs:940,1108,1722` + `Toolbar.cs:26`；
// 推导见 `songSelectLayout.ts` 头注释）。这里按公式独立重算，不 import 产品常量（同上面 `BAR_WIDTH_FACTOR` 的理由）。
function officialSongSelectLogoDiameterPx(viewport: { width: number; height: number }): number {
  const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
  const u = Math.min(viewport.width / 1024, (viewport.height - 40 * s1) / 768)
  const LOGO_SPRITE_PROXY = 460 // `IntroSequence.cs:21`，代用值（见上）
  return 0.4 * 0.94 * LOGO_SPRITE_PROXY * u
}

test('修复轮 9：选歌页 logo 条形宽度同样按公式随直径缩放（43c 起为官方尺寸：1280×720 下 D≈153.70、条宽≈2.414px）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  await gotoSongSelect(page)

  const viewport = page.viewportSize()
  expect(viewport, '取不到视口尺寸').not.toBeNull()
  const diameter = officialSongSelectLogoDiameterPx(viewport!)
  await waitForLogoSettled(page)
  const widthPx = await measureBarWidthPx(page, '[data-testid="shared-logo"]')
  const expected = diameter * BAR_WIDTH_FACTOR
  expect(widthPx, '选歌页 logo 的频谱条（.logo-visualiser-round）未找到或 getScreenCTM 取不到').not.toBeNull()
  expect(
    Math.abs(widthPx! - expected),
    `条形真实屏幕像素宽度=${widthPx}px，官方公式 D(${diameter.toFixed(2)})×${BAR_WIDTH_FACTOR.toFixed(7)}≈${expected.toFixed(3)}px`,
  ).toBeLessThan(0.15)

  expect(errors).toEqual([])
})

test('从 kiai 区间中段起播（距效果点远超 500ms）：不发射星幕喷泉', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // kiai 从 t=0 就开始（效果点 time=0），预览从 5000ms 起播——起播瞬间已经身处 kiai 区间正中，
  // 与效果点相距 5000ms，远超官方 `KiaiMenuFountains` 的 500ms 判定窗（等价于官方语义里"用户
  // seek 到 kiai 中间才开始观察"）。
  const osuText = buildMenuTestOsu({
    setId: 820003,
    version: 'KiaiMidway',
    previewTimeMs: 5000,
    lastObjectTimeMs: 12000,
    kiaiPoints: [[0, true]],
  })
  await uploadAndSelect(page, osuText, 12)

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 观察窗口——若实现错误地"逢 kiai 就喷"，粒子几乎会立刻出现；正确实现应该在这段时间里始终为 0。
  await page.waitForTimeout(3500)
  await expect(page.locator('[data-testid="main-menu"] .star-fountain-particle')).toHaveCount(0)

  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 3 item 3：MainMenu 接线的端到端守护——核实方证伪第 2 轮 M5 一次性改动四处（包络常量
// target、particleCount={192}、+65ms 提前、60BPM 回退）而 kiai spec 全绿，说明这四处此前都没有
// 独立、精确的端到端断言。下面四条各自只覆盖一处，任何一处被改回去都应该只让对应这一条变红。
// -------------------------------------------------------------------------------------------

test('修复轮 3 item 3a：喷泉粒子数对齐官方 192（同屏峰值明显高于 60 颗一次喷发才会达到的量级）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({
    setId: 820005,
    version: 'ParticleCountGuard',
    previewTimeMs: 500,
    lastObjectTimeMs: 20000,
    kiaiPoints: [[2500, true]],
  })
  await uploadAndSelect(page, osuText, 20, stereoToneWav(20))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await page.locator('[data-testid="main-menu"] .star-fountain-particle').first().waitFor({ state: 'visible', timeout: 12000 })

  // 官方 240/s × 800ms ≈ 192 颗/次喷发，左右两座喷泉同时喷发；particleCount 传得比 192 小时
  // 同屏峰值明显更低（51 R3 起 StarFountain 没有默认值，必须传）。持续采样 1.5 秒找同屏峰值。
  let peak = 0
  const deadline = Date.now() + 1500
  while (Date.now() < deadline) {
    const count = await page.evaluate(
      () => document.querySelectorAll('[data-testid="main-menu"] .star-fountain-particle').length,
    )
    if (count > peak) peak = count
    await page.waitForTimeout(50)
  }
  expect(peak).toBeGreaterThan(150)

  expect(errors).toEqual([])
})

test('修复轮 3 item 3d：响亮双声道音频下侧翼闪光 target 明显高于 0.1 下限（包络常量真的在读振幅）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({
    setId: 820006,
    version: 'FlashTargetGuard',
    previewTimeMs: 500,
    lastObjectTimeMs: 20000,
    kiaiPoints: [[2500, true]],
  })
  await uploadAndSelect(page, osuText, 20, stereoToneWav(20))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 持续采样 4 秒找左右两侧各自出现过的峰值——响亮的 440Hz 双声道音频，kiai 期间的 target
  // 应该明显超过 0.1 的 clamp 下限（若包络常量被改成恒定 0.1，峰值会牢牢钉在 0.1 附近）。
  let peakLeft = 0
  let peakRight = 0
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const left = await flashAlpha(page, 'menu-flash-left')
    const right = await flashAlpha(page, 'menu-flash-right')
    if (left > peakLeft) peakLeft = left
    if (right > peakRight) peakRight = right
    await page.waitForTimeout(40)
  }
  expect(Math.max(peakLeft, peakRight)).toBeGreaterThan(0.25)

  expect(errors).toEqual([])
})

test('修复轮 3 item 3c：无曲目播放时侧翼闪光仍按 60BPM 默认节奏循环（不是彻底停摆）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15000 })

  // 全新会话、从未上传/选中过任何曲目——`jukebox.beatSyncSource()` 应为 null，侧翼闪光退回
  // 官方 `TimingControlPoint.DEFAULT`（60BPM）驱动的闲置动画，而不是永远停在 0。
  let sawNonZero = false
  const deadline = Date.now() + 2600
  while (Date.now() < deadline) {
    const left = await flashAlpha(page, 'menu-flash-left')
    const right = await flashAlpha(page, 'menu-flash-right')
    if (left > 0.05 || right > 0.05) {
      sawNonZero = true
      break
    }
    await page.waitForTimeout(50)
  }
  expect(sawNonZero).toBe(true)

  expect(errors).toEqual([])
})

test('修复轮 4 item 2（原 3b/4，核实方核实第 3 轮 N2 修正）：kiai 起点前 65ms 内越过的那个拍子已经按 kiai 公式触发（EffectPoint 也用偏移后的时刻查），观察窗严格限定在音轨时刻 < 15935 内', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 60BPM（beatLength=1000ms），拍点落在 0/1000/2000/.../15000/16000/...；kiai 效果点定在
  // 15000ms 整——恰好是"拍 15"（奇数）的起点本身：
  //   - 未偏移查询（旧实现）：拍 15 时 EffectPoint.KiaiMode 仍是 false（trackTime=15000 那一刻
  //     还没跨过"提前 65ms"的查询窗口），非 kiai 公式只在 beatIndex%4===0 时触发——15%4=3≠0，
  //     左右都不触发。
  //   - 偏移后查询（本轮修复）：trackTime 到 14935（=15000-65）时用 trackTime+65=15000 查
  //     EffectPoint，已经命中——kiai 公式下奇数 beatIndex 触发右侧（15%2=1），左侧不触发。
  //
  // 核实方核实第 3 轮 N2（`.tmp/05b-report.md`「核实（第 3 轮）」二·N2）：上一版在这里用 3 秒
  // 挂钟轮询窗——这个窗口宽到足以覆盖到拍 17（16935ms，同样是奇数拍、按 kiai 公式也该闪右）
  // 自己的合法提前触发，哪怕拍 15 本身的偏移查询坏掉，测试仍会在等到拍 17 时看到右侧亮起而
  // 误判为绿（"任何一处被撤回都会让右侧在这一拍保持原样"这句此前的注释因此不成立，予以撤回）。
  // 改成严格按**音轨时刻**界定观察窗：只在 trackTime < 15935（= 拍 16 自己的提前触发窗口
  // `16000-65` 开始之前）内找"右侧越过 0.2"，窗口内没等到就是真失败——这段窗口里唯一能让右侧
  // 越过 0.2 的合法诱因只有拍 15 自己的提前触发。
  //
  // previewTimeMs 选得离边界很远（500 vs 边界 15000）——不是为了让真实播放慢慢爬过去（那正是
  // item 8 要避免的长真实等待窗口），而是反过来：**保证从落到主菜单到调用 seek 之间的这段建立
  // 页面的时间，无论多慢都不可能提前撞进边界附近**，下面读 `rightBeforeSeekSettles` 时不会读到
  // "seek 之前音轨已经自然播过边界"留下的陈旧触发状态（这条踩坑记录：previewTime 与边界只差
  // 440ms 时，`uploadAndSelect`+导航本身的开销就足以在调用 seek 前吃光这点余量，`before` 读到的
  // 其实是 seek 之前那次真实触发的衰减值，不是"确实没触发"）。
  const osuText = buildMenuTestOsu({
    setId: 820007,
    version: 'KiaiBoundaryGuard',
    previewTimeMs: 500,
    lastObjectTimeMs: 20000,
    kiaiPoints: [[15000, true]],
  })
  // 不能用 `toneWav()`（单声道）：`ChannelSplitterNode` 的 `channelInterpretation` 恒为
  // `'discrete'`，单声道输入只有 1 路，分离器右侧输出天生静音（见 `menu05b.ts` 的
  // `stereoToneWav` 头注释，这条踩坑记录也更正了那份注释此前说反的"上混"说法）——用 `toneWav()`
  // 会让右声道读到 0，`sideFlashAlpha` 直接 clamp 到地板值 0.1，比 `stereoToneWav` 默认参数
  // （右声道 0.05）更糟。也不能用 `stereoToneWav(20)` 的默认参数——右声道 0.05 仍然低于
  // `SIDE_FLASH_AMPLITUDE_DEAD_ZONE`(0.25)，同样会被 clamp 死在 0.1（这是本用例最初的真实
  // bug：先后被 item 8 式的 seek 修复、单声道误改两次掩盖，用 `.tmp/05b-kiai-diag.tmp.mjs`
  // 逐帧打印 trackTime/左右 alpha 才定位到）。改成 `stereoToneWav(20, 8000, 0.5, 0.5)`——两个
  // 声道都明显高于 dead zone，右侧目标值可以算出约 0.36（`0.1 + (0.5-0.25)/0.953125`），留足裕量。
  await uploadAndSelect(page, osuText, 22, stereoToneWav(22, 8000, 0.5, 0.5))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 踩坑记录（第二条）：侧翼闪光的包络（攻击/衰减）读的是**挂钟时间**（`kiaiTick()` 里的
  // `nowMs = now()`），不是音轨播放位置——这是对官方语义的正确移植（官方 `.FadeTo().Then().
  // FadeOut()` 是 Drawable 自己的变换序列，挂在屏幕时钟上，音频只负责"什么时候触发"，不负责
  // "触发之后这段变换播多快"）。这意味着 `seekToMs()` 只能影响"下一次判定用哪个 trackTime"，
  // 不能倒带任何一次已经发生的挂钟触发——previewTime=500 一开局，拍 0（`0%4===0`，非 kiai 公式
  // 左右同闪）几乎立刻会真实触发一次，它的衰减跟着挂钟走，跟后面 seek 到哪里无关。如果不等这次
  // 初始触发的挂钟衰减跑完就去读"seek 后、越过边界前"的基线，读到的其实是这次初始触发还没衰减完
  // 的残留值（非 kiai target ≈0.283，与下面 `< 0.2` 的断言假阳性冲突）。beatLength=1000ms 是
  // 衰减总时长，这里等 1200ms 挂钟时间留出余量，确保拍 0 的触发确实衰减到底之后再 seek。
  await page.waitForTimeout(1200)

  // seek 到 14860ms（仍在"提前 65ms 查"越过 14935ms/15000ms 边界之前，留出安全余量，边缘检测
  // 意义没有被绕过）。
  await page.evaluate(() => window.__owMenuSeekTrackMs?.(14860))

  const rightBeforeSeekSettles = await flashAlpha(page, 'menu-flash-right')
  expect(rightBeforeSeekSettles).toBeLessThan(0.2)

  // 只在 trackTime < 15935 内轮询"右侧越过 0.2"——超过这个时刻仍未触发就是真失败,不靠下面数值
  // 断言泛泛地红,直接说明失败原因（拍 15 自己的提前触发没有发生,而不是"等得不够久"）。
  let rightDuringWindow = 0
  let windowExpiredWithoutTrigger = false
  const wallDeadline = Date.now() + 5000
  for (;;) {
    if (Date.now() > wallDeadline) {
      windowExpiredWithoutTrigger = true
      break
    }
    const trackTimeMs = await page.evaluate(() => window.__owMenuTrackTimeMs?.() ?? null)
    if (trackTimeMs !== null && trackTimeMs >= 15935) {
      windowExpiredWithoutTrigger = true
      break
    }
    rightDuringWindow = await flashAlpha(page, 'menu-flash-right')
    if (rightDuringWindow > 0.2) break
    await page.waitForTimeout(15)
  }

  expect(windowExpiredWithoutTrigger, 'trackTime 越过 15935（下一拍自己的提前触发窗口）仍未观察到右侧触发').toBe(false)
  expect(rightDuringWindow).toBeGreaterThan(0.2)

  expect(errors).toEqual([])
})

test('修复轮 4 item 2（核实方核实第 3 轮 N2 新增）：+65ms 提前触发对非 kiai 小节首拍同样生效——用线性攻击段回推真实触发时刻，逐一早于拍点 20ms 以上', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 60BPM、4/4、全程非 kiai（不传 kiaiPoints，`buildMenuTestOsu` 默认只有一个非继承起始点）：
  // 小节首拍落在 0/4000/8000/12000/...（`beatIndex % 4 === 0`，非 kiai 公式左右同闪，见
  // `shouldFlashLeft`/`shouldFlashRight` 头注释）。取 4000/8000/12000 三个远离开局触发的小节
  // 首拍逐一验证。
  const osuText = buildMenuTestOsu({ setId: 820011, version: 'EarlyActivationGuard', previewTimeMs: 500, lastObjectTimeMs: 16000 })
  await uploadAndSelect(page, osuText, 20, stereoToneWav(20, 8000, 0.5, 0.5))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await page.waitForTimeout(1200) // 同上一条用例：等开局那次触发的挂钟衰减跑完，见其头注释。

  const offsets: number[] = []
  for (const beatMs of [4000, 8000, 12000]) {
    await page.evaluate((ms) => window.__owMenuSeekTrackMs?.(ms), beatMs - 400)
    const samples = await sampleFlashUntil(page, 'menu-flash-left', beatMs + 300)

    // 找攻击段起点：第一次从 ~0 跳到 >0 的那一帧，且该帧的音轨时刻已经落在这次目标拍的邻域
    // （排除采到上一拍衰减尾巴的误判）。
    const i1 = samples.findIndex(
      (s, i) => i > 0 && s.alpha > 0.0005 && samples[i - 1].alpha <= 0.0005 && s.tt !== null && s.tt > beatMs - 300,
    )
    expect(i1, `beatMs=${beatMs} 没能采到攻击段起点，samples 尾部=${JSON.stringify(samples.slice(-5))}`).toBeGreaterThan(0)

    let peak = 0
    for (let j = i1; j < Math.min(samples.length, i1 + 30); j++) peak = Math.max(peak, samples[j].alpha)
    const a1 = samples[i1].alpha
    const w1 = samples[i1].w
    const tt1 = samples[i1].tt as number

    // 线性攻击段（`SIDE_FLASH_BOX_FADE_IN_MS`=65ms）从 0 涨到 peak；这一帧的 alpha 已经涨到
    // a1，说明距离攻击段真正起点已经过去了 `65 * (a1/peak)` 毫秒——用这个挂钟差值回推真实
    // 触发时刻对应的音轨时刻（这一小段内没有 seek 干扰，trackTime 与挂钟以相同速率推进）。
    const elapsedSinceRealTrigger = SIDE_FLASH_BOX_FADE_IN_MS * (a1 / peak)
    const triggerTrackTimeMs = tt1 - elapsedSinceRealTrigger
    void w1 // 仅用于上面的推导说明，数值计算不直接使用挂钟绝对值。
    offsets.push(triggerTrackTimeMs - beatMs)
  }

  // 断言至少 2 个 < 拍点 −20ms——核实方 p5 探针（`.tmp/v-05b-shots/p5.tmp.mjs`）实测基线（本轮
  // 修复后的生产代码）约 −59/−57/−58ms，MA 变异（撤掉 +65ms 提前）约 +8/+17/+23ms；−20ms 是能
  // 稳定区分两者、同时留够帧采样噪声余量的分界线。
  const earlyCount = offsets.filter((o) => o < -20).length
  expect(earlyCount, `offsets=${JSON.stringify(offsets)}`).toBeGreaterThanOrEqual(2)

  expect(errors).toEqual([])
})

test('修复轮 3 item 2：刷新后点唱机队列为空，主菜单进场从曲库垫底并起播（menu-ticker 显示曲库那首标题）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({
    setId: 820009,
    version: 'AutoplayFromLibraryGuard',
    previewTimeMs: 500,
    lastObjectTimeMs: 6000,
  })
  await uploadAndSelect(page, osuText, 8)

  // 刷新——`jukebox` 是纯内存单例，刷新后队列清空回到"从没选过任何曲目"的状态，只有 IndexedDB
  // 曲库本身（导入的谱面）是跨刷新持续的。
  await reloadToSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 一次真实手势——覆盖"首次加载时自动播放被浏览器拦截，第一次真实手势后再启动"这条路径
  // （`onGestureActivity`），即使这次测试环境本身允许自动播放，多这一次点击也无副作用。
  await page.mouse.move(700, 500)
  await page.mouse.down()
  await page.mouse.up()

  await expect(page.getByTestId('menu-ticker')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('menu-ticker')).toContainText('05b menu kiai fixture')

  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 6 item 2（核实第 5 轮一·5/二·2）：频谱环 kiai 拍 alpha 脉冲的接线链
// （MainMenu kiaiTick → visualiserAlpha → MenuLogo → LogoVisualiser style:opacity）此前只有
// 纯函数单测覆盖，没有端到端守护——MutPulse（MenuLogo.svelte 不再往下传 alpha）能让
// kiai + routing 两份 spec 17/17 全绿。补两条：kiai 拍确实触发 + 非 kiai 拍确实不触发。
// -------------------------------------------------------------------------------------------

test('修复轮 6 item 2：kiai 拍触发后 logo-visualiser 的 opacity 明显高于基准 0.5（频谱环 alpha 脉冲接线端到端守护）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({
    setId: 850010,
    version: 'PulseWiringGuard',
    previewTimeMs: 500,
    lastObjectTimeMs: 20000,
    kiaiPoints: [[8000, true]],
  })
  await uploadAndSelect(page, osuText, 22, stereoToneWav(22, 8000, 0.9, 0.9))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.evaluate(() => window.__owMenuSeekTrackMs?.(8800))

  const readOpacity = (): Promise<number | null> =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="logo-visualiser"]')
      return el ? Number(getComputedStyle(el).opacity) : null
    })

  let peak: number | null = null
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const v = await readOpacity()
    if (v !== null && v > 0.5) {
      peak = v
      break
    }
    await page.waitForTimeout(15)
  }
  expect(peak, 'kiai 拍触发后应该观察到 logo-visualiser opacity 明显高于基准 0.5').not.toBeNull()
  expect(peak as number).toBeGreaterThan(0.5)

  expect(errors).toEqual([])
})

test('修复轮 6 item 2：非 kiai 拍不脉冲——响亮音频但不在 kiai 区间时 logo-visualiser 的 opacity 恒等于基准 0.5', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 不传 kiaiPoints——整首曲目都不是 kiai 段。
  const osuText = buildMenuTestOsu({ setId: 850011, version: 'PulseWiringNonKiai', previewTimeMs: 500, lastObjectTimeMs: 6000 })
  await uploadAndSelect(page, osuText, 8, stereoToneWav(8, 8000, 0.9, 0.9))

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  const readOpacity = (): Promise<number | null> =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="logo-visualiser"]')
      return el ? Number(getComputedStyle(el).opacity) : null
    })

  // 05e：选歌页 → 主菜单是 logo 的返回交接（H4，约 320 ms），期间 logo 的整体透明度在爬升，环的透明度 = 脉冲基准 0.5 × 当前 alpha；
  // 等交接走完（alpha 到 1）再采样，才是在测「非 kiai 拍不脉冲」。
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __owLogoFrame?: () => { alpha: number } | null }).__owLogoFrame?.()?.alpha ?? 0), { timeout: 5000 })
    .toBe(1) // OutQuint 的尾巴到不了 1 就差 1e-5，环的读数是 0.5 × alpha，所以要等到交接计划走完（alpha 恰为 1）
  // 采样若干帧、跨过几个拍点（beatLength 默认 1000ms），全程应恒为基准——没有 kiai 就不该脉冲。
  for (let i = 0; i < 8; i++) {
    const v = await readOpacity()
    expect(v).toBe(0.5)
    await page.waitForTimeout(300)
  }

  expect(errors).toEqual([])
})
