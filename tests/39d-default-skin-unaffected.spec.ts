// 39d 号票「要建什么 #3」的回归守护：**没有导入皮肤时**，osu!/taiko/mania 三模式的命中圈/鼓点/
// 音符渲染尺寸必须与改动前完全一致（仍是纯几何公式：`2*radius*scale`／`diameter`／
// `TAP_HEIGHT*gameScale`），不受「贴图显示尺寸参与计算」这条新规则影响——因为这条新规则只在
// `getSkinTextureScale(name)` 返回定义值时才生效，而 `DefaultSkin`（内置默认外观，没有导入任何
// `.osk` 时的唯一来源）从不实现 `SkinSource.getTextureScale?`（`src/skin/DefaultSkin.ts` 里没有这个
// 方法），恒返回 `undefined`——分支结构上就不可能走到新公式，不是靠"默认贴图原生尺寸恰好等于
// 128"这种数值巧合（`.tmp/39d-fix-r1.md`「关键判据」一节）。
//
// 本文件全程不导入任何 `.osk`，只用内置默认皮肤——与其它三个 39d spec（各自都先 import 一份自造
// `.osk`）刻意互补。断言技巧：默认贴图都是纯色实心图形（`hitcircleBody`/`taikoDon`/
// `maniaNoteNormal` 逐个读码确认，见各自 svg 生成函数），扫描"与背景色不同"的连续游程即可量出
// 真实渲染直径/高度，不需要预测默认贴图的具体填充色（真实填充色由多层渐变叠出，预测它本身就是在
// 抄被测颜色管线，没必要——本文件只关心"尺寸"这一个量）。

import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** 视觉验证证据——不用 `test.info().attach()`（实测通过的测试不会把附件写进 `test-results/`，
 *  云端 `scp -r test-results` 拉不回本机，见 `.tmp/39d-fix-r1.md`），直接写文件，工作树里
 *  `test-results/` 本来就会被整份拉回本机。 */
function writeVisualPng(name: string, png: Buffer): void {
  const dir = 'test-results/39d-visual'
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/${name}.png`, png)
  // 远端队列只拉回 OW_ARTIFACT_DIR（185 起）：同时写一份，失败帧才看得到。
  const art = process.env.OW_ARTIFACT_DIR
  if (art) {
    mkdirSync(art, { recursive: true })
    writeFileSync(`${art}/39d-${name}.png`, png)
  }
}
import { gotoSongSelect } from './helpers/navigation'
import { setCheckboxInSettings } from './helpers/fountain05c'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { hideHudForPixels, hidePauseMenuForPixels, waitForBackdropSettled } from './helpers/pauseMenu'
import { buildMapOsz, readVis } from './helpers/skin39j'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { csToRadius } from '../src/difficulty/difficultyRanges.ts'
import { computeTaikoLayout } from '../src/modes/taiko/layout.ts'
import { TINT_BASE, hsl, type RgbColour } from '../src/skin/colours.ts'
import { buildPng } from './helpers/pngTools'
import { decodePng, scanHorizontalRun, scanHorizontalSpan, scanVerticalRun, buildOsuFixtureOsz, buildTaikoFixtureOsz, buildManiaFixtureOsz, OSU_CIRCLE, TAIKO_HIT, MANIA_TAP_TIME_MS, MANIA_KEYS } from './helpers/skin39d'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

// 50h：本文件逐像素读游玩画布（命中圈 / 鼓点的扫描线、taiko 带状区域对照入库基线）；游玩中背景栈视差把背景缩放 1.002、随光标平移约 1 px
// （`OsuScreenStack.cs:66-67`、`Player.cs:69`），基线是在无视差时截的，阶跃边缘会挪。开机即关视差（理由见 `parallaxOffAtBoot`）；不放宽容差。
test.use({ storageState: parallaxOffAtBoot })

/** 与 `tests/39b-imported-skin-gameplay.spec.ts` 同一套「HSL 字符串 → RGB」/「Pixi tint 相乘」
 *  手写实现，独立复制（那份不在本票文件所有权内）。 */
function parseHslTriplet(hslString: string): { h: number; s: number; l: number } {
  const m = hslString.match(/hsl\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)/)
  if (!m) throw new Error(`无法解析 hsl 字符串：${hslString}`)
  return { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) }
}
function multiplyTint(base: RgbColour, tint: RgbColour): RgbColour {
  return {
    r: Math.round((base.r * tint.r) / 255),
    g: Math.round((base.g * tint.g) / 255),
    b: Math.round((base.b * tint.b) / 255),
  }
}

async function importOszAndStart(page: Page, osz: Buffer, fixtureName: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: fixtureName, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  // 39d 修复：见 `tests/39d-osu-legacy-texture-sizes.spec.ts` 同名函数头注释——`ResizeObserver`
  // 追加纠正画布尺寸是异步的，不等它会读到与渲染器实际使用的旧尺寸不一致的 `el.clientWidth`。
  await page.waitForTimeout(400)
  await waitForNextRenderFrame(page)
}

async function stageBox(page: Page): Promise<{ width: number; height: number; left: number; top: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

/** 取画面右下角一点当背景色代表——HUD（进度条/分数/连击数）观察到集中在左上与底部居中一带
 *  （云端截图实测过，见 `.tmp/39d-fix-r1.md`），右下角这一点在三个夹具的最小化版式下持续保持空。
 *  左上角曾经是本函数的取样点，实测正好落在 HUD 进度条上，导致"背景色"本身就不是背景色，
 *  所有"与背景不同"的判据全盘失真——右下角改动后不再复现。 */
async function sampleBackground(decoded: { getPixel: (x: number, y: number) => [number, number, number, number]; width: number; height: number }, box: { left: number; top: number; width: number; height: number }): Promise<[number, number, number, number]> {
  return decoded.getPixel(Math.round(box.left + box.width - 10), Math.round(box.top + box.height - 10))
}

function isDifferentFromBackground(p: [number, number, number, number], bg: [number, number, number, number]): boolean {
  const dist = Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2])
  return dist > 40 && p[3] > 200
}

/** 39d 修复：见 `tests/39d-osu-legacy-texture-sizes.spec.ts` 同名函数头注释——暂停后再 seek 是
 *  确定性的，播放态下 seek 到物件自己的时刻后游戏会继续按真实时间流逝，taiko/mania 容易漂过
 *  判定/淡出窗口（云端实测过，见 `.tmp/39d-fix-r1.md`）。 */
async function pauseGameplay(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') === 'paused', undefined, { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await hideHudForPixels(page) // 玩法带哈希是整行宽：左右两侧中部的判定误差条落在带内
  await waitForBackdropSettled(page) // 玩法带半透明，背景透出来：起局后背景 dim 还在缓动时哈希随截图时刻变（t=1500 本机 8 次红 4 次）
}

test('默认皮肤（未导入任何 .osk）：osu 命中圈直径仍是改动前的纯几何公式 2*radius*scale', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildOsuFixtureOsz(), 'fixture-39d-osu-default.osz')

  const box = await stageBox(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const canvasPos = transform.toCanvas(OSU_CIRCLE.x, OSU_CIRCLE.y)
  const clientX = box.left + canvasPos.x
  const clientY = box.top + canvasPos.y

  await pauseGameplay(page)
  await seekToTrackTime(page, OSU_CIRCLE.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('default-osu', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const expectedDiameter = 2 * radius * transform.scale
  const bg = await sampleBackground(decoded, box)

  // 默认命中圈是四层同心圆渐变（`hitcircleBody()`，`src/skin/svg/osuTextures.ts`：深填充→亮渐变→
  // 暗渐变→深填充），圆心正上方还叠着连击数字——沿圆心那一行扫描会穿过好几种不同颜色（渐变本身
  // +数字），不管是「连续同色游程」还是「比对某一层的精确颜色」都会被中间的颜色切换打断，量出腰斩
  // 的假直径（云端实测过两种做法都踩过，见 `.tmp/39d-fix-r1.md`）。改成「跨度」——最左命中像素到
  // 最右命中像素，中间允许颜色不连续，圆心那一行只有命中圈这一个形状，不会跟别的东西连成假跨度。
  const y = Math.round(clientY)
  const scanMargin = Math.max(40, expectedDiameter)
  const xStart = Math.max(0, Math.round(clientX - scanMargin))
  const xEnd = Math.min(decoded.width - 1, Math.round(clientX + scanMargin))
  const run = scanHorizontalSpan(decoded, y, xStart, xEnd, (p) => isDifferentFromBackground(p, bg))

  expect(run, `y=${y} 一整行应扫到与背景 ${bg} 不同的命中圈像素，实际没扫到`).not.toBeNull()
  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, transform.scale * 4)
  expect(
    Math.abs(actualDiameter - expectedDiameter) <= tolerancePx,
    `未导入皮肤时命中圈直径应 ≈ ${expectedDiameter.toFixed(1)}px（改动前的几何公式 2*radius(${radius.toFixed(2)})*scale(${transform.scale.toFixed(3)})，不变），实际 ${actualDiameter}px（游程 ${run!.start}-${run!.end}）——说明默认皮肤路径被新公式影响了，这是回归`,
  ).toBe(true)

  // 39d 修复轮 3 核实方指出的守护缺口 N1：中心行的"跨度"量出的是外接正方形的宽，圆被裁成正方形
  // 之后中心行的量出的宽度不变，量不出"这个形状还是不是圆"——核实方拔线（两个桥接层改成
  // `crop(raw, scale ?? 1, ...)`，重现首轮的方块回归）在 39d-default 三条 + gameplay-four-modes
  // 四条上 7/7 全绿，证明这条防线是空的。改成额外探一个"在外接正方形内、但在圆外"的角点——
  // 圆心沿 45° 方向偏移 0.48*diameter：距圆心 0.48*diameter*√2≈0.679*diameter，超过半径
  // （0.5*diameter）在圆外应为背景色；若被裁成方块，这个点仍在方块范围内，会被填充。
  const cornerOffset = 0.48 * expectedDiameter
  const cornerX = Math.round(clientX + cornerOffset)
  const cornerY = Math.round(clientY + cornerOffset)
  const cornerPixel = decoded.getPixel(cornerX, cornerY)
  expect(
    isDifferentFromBackground(cornerPixel, bg),
    `圆心 45° 方向偏移 0.48*直径 的角点 (${cornerX},${cornerY}) 应是背景色（真圆在此处已经在圆外），实际 ${cornerPixel}——若与背景不同说明形状被裁成了正方形，不再是圆`,
  ).toBe(false)

  expect(errors).toEqual([])
})

test('默认皮肤（未导入任何 .osk）：taiko 鼓点直径是纯几何公式 barHeight*0.475（官方 DEFAULT_SIZE），不读贴图尺寸', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildTaikoFixtureOsz(), 'fixture-39d-taiko-default.osz')

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('default-taiko', png)
  const decoded = decodePng(png)

  // 18e（D230）改写——原值 `layout.barHeight * 0.5` → 新值 `layout.barHeight * 0.475`。理由：官方 `TaikoHitObject.DEFAULT_SIZE = 0.475f`（`TaikoHitObject.cs:17`）× playfield 高；
  // 此前的 0.5 比官方大约 5%（D230）。本用例判的性质不变：未导入皮肤时 taiko 走「纯几何」路径、不读贴图自身尺寸（容差 4 px、颜色判据、圆形角点反证原样保留）。
  const expectedDiameter = layout.barHeight * 0.475

  // 「与背景不同」这种宽判据会连带扫进左侧静态鼓面控件图（`TaikoPlayfieldRenderer.ts` 的
  // `drumBody`/`drumRim`/`drumCentre`，同样满足"与背景不同"，与鼓点游程连成一片，云端实测过测出
  // 近两倍的直径，见 `.tmp/39d-fix-r1.md`）——改成跟非默认皮肤那份 taiko spec 同一手法，比对
  // 默认贴图外圈的精确颜色（`taikoDon()` 用 `TINT_BASE[1]` 填外圈，乘固定染色常量 `DON_TINT`，
  // 见 `TaikoPlayfieldRenderer.ts:84`；静态鼓面控件图是另一套不吃这个 tint 的中性色，不会误命中）。
  // `taikoDon()` 是同心两层（外圈 `TINT_BASE[1]`、内圈 `TINT_BASE[3]`，`src/skin/svg/taikoTextures.ts`）
  // ——横向扫描线会穿过"外圈色-内圈色-外圈色"三段，只认外圈色会被内圈切成两段，两色求并集才是
  // 连续的完整直径。
  const donOuterHsl = parseHslTriplet(TINT_BASE[1])
  const donOuterRgb = multiplyTint(hsl(donOuterHsl.h, donOuterHsl.s, donOuterHsl.l), { r: 0xe0, g: 0x33, b: 0x4d })
  const donInnerHsl = parseHslTriplet(TINT_BASE[3])
  const donInnerRgb = multiplyTint(hsl(donInnerHsl.h, donInnerHsl.s, donInnerHsl.l), { r: 0xe0, g: 0x33, b: 0x4d })
  const isDonColour = (p: [number, number, number, number]) => {
    const outer = Math.abs(p[0] - donOuterRgb.r) < 12 && Math.abs(p[1] - donOuterRgb.g) < 12 && Math.abs(p[2] - donOuterRgb.b) < 12 && p[3] > 200
    const inner = Math.abs(p[0] - donInnerRgb.r) < 12 && Math.abs(p[1] - donInnerRgb.g) < 12 && Math.abs(p[2] - donInnerRgb.b) < 12 && p[3] > 200
    return outer || inner
  }

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  const scanMargin = Math.max(40, expectedDiameter)
  const xStart = Math.max(0, Math.round(centreX - scanMargin))
  const xEnd = Math.min(decoded.width - 1, Math.round(centreX + scanMargin))
  const run = scanHorizontalRun(decoded, centreY, xStart, xEnd, isDonColour)

  expect(run, `y=${centreY} 一整行应扫到默认鼓点外圈颜色 ${JSON.stringify(donOuterRgb)} 的连续游程，实际没扫到`).not.toBeNull()
  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = 4
  expect(
    Math.abs(actualDiameter - expectedDiameter) <= tolerancePx,
    `未导入皮肤时鼓点直径应 ≈ ${expectedDiameter.toFixed(1)}px（纯几何公式 barHeight*0.475，18e 起系数取官方 DEFAULT_SIZE；原 0.5），实际 ${actualDiameter}px（游程 ${run!.start}-${run!.end}）——说明默认皮肤路径被新公式影响了，这是回归`,
  ).toBe(true)

  // 39d 修复轮 3 守护缺口 N1（同 osu 用例头注释同一处道理）：中心行的游程量出的是外接正方形的宽，
  // 分辨不出方块回归——加一个"圆心 45° 方向偏移 0.48*直径"的角点，真圆在此处应该已经在圆外
  // （不是 don 色），方块会填满这个角。往右下偏移，避开画面左侧的静态鼓面控件图。
  const cornerOffset = 0.48 * expectedDiameter
  const cornerX = Math.round(centreX + cornerOffset)
  const cornerY = Math.round(centreY + cornerOffset)
  const cornerPixel = decoded.getPixel(cornerX, cornerY)
  expect(
    isDonColour(cornerPixel),
    `圆心 45° 方向偏移 0.48*直径 的角点 (${cornerX},${cornerY}) 不应是鼓点颜色（真圆在此处已经在圆外），实际 ${cornerPixel}——若命中说明形状被裁成了正方形`,
  ).toBe(false)

  expect(errors).toEqual([])
})

/**
 * 78（取代 39j 的写死哈希）：玩法带（轨道条上沿 … 下沿，整行宽，1280 × 189 像素）与入库的基线 PNG 逐像素比较，容差 T / K 见下。
 * 官方布局（barHeight = 高 × 200/768，barTop = 高 × 135/480）手写，不 import 产品里的计算。
 *
 * 为什么不再比哈希：39j 写下的四个 FNV-1a 哈希是本机 `--gpu` 在 `2c107ac7` 上截的，字节级哈希随执行环境变（远端 Linux + NVIDIA 的 ANGLE GL 在 t=1500 恒得
 * 0xac9e4961，门禁从 2026-11-11 起每次红），之后 48e / 48f / 51 R1 又有意改了内置外观，冻结在 39j 之前的值已经不是正确外观。
 *
 * 基线来源：`tests/fixtures/39d-taiko-builtin/baseline-<t>.png`（1280 × 189）是本机 `--gpu`（Windows 11、RTX 4060 Laptop、Chromium 走 D3D11）在提交 `d3f213c2`
 * 的构建上截的；那一提交已含 48e / 48f / 51 R1 对 taiko 内置外观的有意改动。截图时星星喷泉是关着的（见用例里的设置页开关），原因见该处注释。
 * 173 重截（同一台机器、`--gpu`）：画布照官方不开 MSAA，判定圈 / 鼓面 / 闪光 / 摇铃的圆与环、小节线改成自带抗锯齿的图元（`engine/smoothShapesView.ts`）。
 * 重截前不带 `OW_39D_RECAPTURE` 跑的读数：四帧的超出点全在这些图元的边缘一像素上（判定圈短条两侧列、鼓卷胶囊上下缘与 tick 字形、摇铃环与星号、小节线列），没有成块的差。
 * 185 重截（同一台机器、`--gpu`）：关 MSAA 后剩余的阶梯边也改成自带抗锯齿：鼓卷胶囊（圆角矩形图元）、首 tick 圆（图元）与 V 形 tick、摇铃中心星号（白色字形贴图，带 mipmap）、中缝外圈段（圆与矩形的交图元），鼓面右半不再转 π。
 * 重截前不带 `OW_39D_RECAPTURE` 跑的读数（`--gpu`，T=16 / K=100 不变）：t=1500 为 0 个超出（最大差 6，判定圈与小节线没动）；t=2450 为 263 个、t=4500 为 2896 个、t=7300 为 189 个，
 * 超出点包围盒分别落在鼓卷首 tick 圆 / 胶囊头、鼓卷胶囊上下缘与 V 形 tick、摇铃星号上，目视逐帧对过（基线是阶梯边，新图是抗锯齿边），没有元素位置或颜色的差。
 *
 * T / K 的取值依据（同一份基线，三种环境各跑 5 次的读数；证据在 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ins7/78-*`）：
 *  - 本机 `--gpu`：与基线逐字节相同，每个像素差 0；重截出来的 PNG 与入库的逐字节相同。
 *  - 远端（Linux、RTX 4090、ANGLE GL）：t=1500 / 2450 / 4500 各有 170 ～ 220 个零散像素差 1（偶有最大差 6）；t=7300 的摇铃随旋转取样，870 ～ 1050 个像素有差，最大差 8 ～ 9（至多 1 个像素超过 8）。
 *  - 本机默认（不加 `--gpu`，SwiftShader）：光栅化器不同。差 ≤ 1 的像素占绝大多数，另有一批边缘像素（鼓卷 / 摇铃 / 音符轮廓的抗锯齿，一像素宽）差到 59 ～ 62；
 *    这批差每次运行相同，不是随机噪声。差 > 16 的像素数：t=1500 为 35 ～ 41，2450 为 37 ～ 43，4500 为 78，7300 为 84。
 *  - T = 16：盖住远端读数（≤ 9）并留余量；必须低于最弱变异的最大差——去掉鼓卷 / 摇铃 kiai 拍闪时 t=4500 的最大差只有 25，T ≥ 25 就看不见它。
 *  - K = 100：本机默认环境在 T = 16 下的实测最大超出数是 84，取 100 留一点余量。想让 K = 0，T 要 ≥ 62（盖住 SwiftShader 的边缘差），那时拍闪（最大差 25 ～ 33）测不出，
 *    所以 K 不取 0。
 *  - 变异读数（本机 `--gpu`，差 > 16 的像素数 / 最大差；对着 K = 100）：音符右移 1 个画布像素：t=1500 为 855 / 178，t=2450 为 1096 / 178；
 *    鼓卷与摇铃的 kiai 拍闪去掉：t=2450 为 2396 / 33，t=4500 为 44064 / 25；判定圈不画：t=1500 为 6552 / 236，2450 为 3071，4500 与 7300 各 375。
 *
 * 以后有意改 taiko 内置外观（轨道条、判定圈、鼓面、音符、鼓卷、摇铃、kiai 闪光）时重截基线：
 *   `OW_39D_RECAPTURE=1 node tools/local/e2e.mjs <槽位> <端口> --gpu tests/39d-default-skin-unaffected.spec.ts -g "taiko 内置外观"`，
 * 把四张 PNG 与改动同一张票的代码一起提交，提交信息必须点名是哪张票改了外观。重截之前先在本机 `--gpu` 上不带 `OW_39D_RECAPTURE` 跑一遍，确认红的帧与那张票的改动对得上。
 * 失败信息与日志（`39d-taiko-builtin ...` 行）会打出每帧超过 T 的像素数、最大差、第一个超出点、超出点包围盒和「差 > 阶梯」分布；
 * 聚成一块的超出（某个元素有没有 / 位置不同）是外观被改，零散低幅的是渲染环境差异，换环境要重标 T / K 时看那条分布。
 */
const TAIKO_BASELINE_DIR = fileURLToPath(new URL('./fixtures/39d-taiko-builtin/', import.meta.url))
/** 基线时刻（暂停后 seek 到的谱面时刻）：1500 = kiai 空场；2450 = 两个音符逼近判定圈；4500 = 鼓卷中；7300 = 摇铃（没人打）。 */
const TAIKO_BASELINE_TIMES = [1500, 2450, 4500, 7300] as const
/** 逐像素容差 T：RGB 三个通道里最大的差 ≤ T 算相同。 */
const PIXEL_TOLERANCE = 16
/** 超过 T 的像素数上限 K。 */
const MAX_PIXELS_OVER = 100
/** 47d：玩法带取到两张一致的截图为止，最多取几张（见 `shotPlayBandStable`）。 */
const MAX_BAND_SHOTS = 4
/** 失败消息与日志里列出的容差阶梯：每一级给出「差 > 该级」的像素数，换环境、重截时靠它看噪声分布。 */
const TOLERANCE_LADDER = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64] as const

interface BandBox { left: number; top: number; width: number; height: number }
interface BandPixels { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] }

/** 页面里的玩法带的截图：行 floor(barTop) … ceil(barTop + barHeight)（含两端），整行宽。像素与整页截图裁出来的相同。 */
async function shotPlayBand(page: Page, box: BandBox): Promise<BandPixels> {
  const barHeight = box.height * (200 / 768)
  const barTop = (box.height * 135) / 480
  const y0 = Math.floor(barTop)
  const height = Math.ceil(barTop + barHeight) - y0 + 1
  const decoded = decodePng(await page.screenshot({ clip: { x: box.left, y: box.top + y0, width: box.width, height } }))
  return { width: box.width, height, getPixel: (x, y) => decoded.getPixel(x, y) }
}

/**
 * 47d：玩法带取到两张互相一致的截图才采用。原来是整页 `page.screenshot()` 取一张就比基线，交付前最后一轮远端整份里 t=7300 红过一次：
 * 读到近黑的整带（115030 个像素差 > 16，第一个超出点 (238, 0) 实得 rgb(8,7,9)，基线 rgb(131,131,132)；其余三个时刻差 <= 1），
 * 同一提交的 taiko 用例单跑 x5 与此前各批都过——47d 的截图通路偶发拿到未合成的帧。
 * 这块带有 DOM 盖在上面（`shotRegion` 的页内 GL 读回要求探针区最上层是画布，这里 60 次读数全是「无法印证」），所以不拿 GL 当参照，
 * 改用这个场景自己的性质：已暂停并 seek 到定点、喷泉关掉，画面是静止的，连着两张截图必须一致（差 > T 的像素数 <= K，与比基线用同一把尺）。
 * 与之前取到的任何一张都不一致就等一帧再取，最多 4 张；取不到一致的两张就抛错，红。
 * 不会掩盖产品问题：产品真画错时两张都是错的、彼此一致，照常拿去比基线、照常红（变异 m1 / m2 / m3 不变）。
 */
async function shotPlayBandStable(page: Page, box: BandBox, label: string): Promise<{ band: BandPixels; shots: number }> {
  const shots: BandPixels[] = []
  const notes: string[] = []
  for (let n = 1; n <= MAX_BAND_SHOTS; n++) {
    const cur = await shotPlayBand(page, box)
    for (const earlier of shots) {
      const d = diffBands(cur, earlier, PIXEL_TOLERANCE)
      if (d.over <= MAX_PIXELS_OVER) return { band: cur, shots: n }
      notes.push(`第 ${n} 张与前一张差 > ${PIXEL_TOLERANCE} 的像素 ${d.over} 个、最大差 ${d.maxDiff}`)
    }
    shots.push(cur)
    await waitForNextRenderFrame(page)
  }
  throw new Error(`${label}：连着 ${MAX_BAND_SHOTS} 张截图里没有两张互相一致（静止画面，47d）：${notes.slice(0, 8).join('；')}`)
}

interface BandDiff {
  /** 差 > T 的像素数。 */
  over: number
  /** 全带里 RGB 三通道最大差的最大值。 */
  maxDiff: number
  /** 第一个差 > T 的像素（先行后列），带两边的 RGB。 */
  first: { x: number; y: number; got: [number, number, number, number]; want: [number, number, number, number] } | null
  /** 超出点的包围盒（带内坐标）；没有超出点时为 null。聚成一块的差异（某个元素有没有、位置不同）和零散的低幅噪声靠它分辨。 */
  box: { x0: number; y0: number; x1: number; y1: number } | null
  /** `TOLERANCE_LADDER` 每一级的「差 > 该级」像素数。 */
  ladder: number[]
}

function diffBands(got: BandPixels, want: BandPixels, tolerance: number): BandDiff {
  const ladder = TOLERANCE_LADDER.map(() => 0)
  let over = 0
  let maxDiff = 0
  let first: BandDiff['first'] = null
  let box: BandDiff['box'] = null
  for (let y = 0; y < want.height; y++) {
    for (let x = 0; x < want.width; x++) {
      const g = got.getPixel(x, y)
      const w = want.getPixel(x, y)
      const d = Math.max(Math.abs(g[0] - w[0]), Math.abs(g[1] - w[1]), Math.abs(g[2] - w[2]))
      if (d > maxDiff) maxDiff = d
      for (let i = 0; i < TOLERANCE_LADDER.length; i++) if (d > TOLERANCE_LADDER[i]!) ladder[i]!++
      if (d > tolerance) {
        over++
        if (first === null) first = { x, y, got: g, want: w }
        box = box === null ? { x0: x, y0: y, x1: x, y1: y } : { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) }
      }
    }
  }
  return { over, maxDiff, first, box, ladder }
}

function describeBandDiff(t: number, d: BandDiff): string {
  const ladder = TOLERANCE_LADDER.map((l, i) => `>${l}:${d.ladder[i]}`).join(' ')
  const first = d.first ? `，第一个超出点 (${d.first.x}, ${d.first.y}) 实得 rgb(${d.first.got.slice(0, 3)}) 基线 rgb(${d.first.want.slice(0, 3)})` : ''
  const box = d.box ? `，超出点包围盒 x ${d.box.x0}..${d.box.x1} y ${d.box.y0}..${d.box.y1}` : ''
  return `t=${t} ms：差 > ${PIXEL_TOLERANCE} 的像素 ${d.over} 个（上限 ${MAX_PIXELS_OVER}），最大差 ${d.maxDiff}${first}${box}；阶梯 ${ladder}`
}

test('默认皮肤（未导入任何 .osk）：taiko 内置外观（轨道条、判定圈、鼓面、音符、鼓卷、摇铃、kiai）与入库基线逐像素一致（带容差），旧版组件一个都没挂', async ({ page }) => {
  // 本机默认环境（SwiftShader 软渲染）下这条要跑 27 ～ 33 s（开设置页、导入、暂停、四个时刻各 seek + 整页截图 + 解码），贴着全局 30 s 的超时，78 标定时 5 次里出过 1 次纯超时；
  // 给足时间，红只应该来自像素比较。
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // kiai 的星星喷泉用 Math.random 撒粒子，t=1500（kiai 刚开始 500 ms）时会有紫色粒子落进玩法带的边缘行，每次不同；基线要逐像素比，所以这个用例把喷泉关掉。
  await setCheckboxInSettings(page, 'settings-star-fountains-toggle', false)
  await importOszAndStart(
    page,
    buildMapOsz({ setId: -39301, hits: [{ t: 2500 }, { t: 3200, kat: true }], rolls: [{ t: 4200, length: 300 }], swells: [{ start: 7000, end: 9000 }], kiai: { from: 1000, to: 20000 } }),
    'fixture-39j-taiko-default.osz',
  )
  const box = await stageBox(page)
  expect(box, '基线是在 1280 × 720、舞台铺满视口的画面上截的').toMatchObject({ left: 0, top: 0, width: 1280, height: 720 })

  await pauseGameplay(page)
  const recapture = process.env.OW_39D_RECAPTURE === '1'
  const diffs: string[] = []
  const bandShots: string[] = []
  for (const t of TAIKO_BASELINE_TIMES) {
    await seekToTrackTime(page, t)
    await waitForNextRenderFrame(page)
    const stable = await shotPlayBandStable(page, box, `t=${t} ms 的玩法带`)
    const band = stable.band
    bandShots.push(`t=${t}:${stable.shots}`)
    const file = `${TAIKO_BASELINE_DIR}baseline-${t}.png`
    if (recapture) {
      mkdirSync(TAIKO_BASELINE_DIR, { recursive: true })
      writeFileSync(file, buildPng(band.width, band.height, (x, y) => band.getPixel(x, y)))
    } else {
      const want = decodePng(readFileSync(file))
      expect(want, `基线 baseline-${t}.png 的尺寸应是 ${band.width} × ${band.height}`).toMatchObject({ width: band.width, height: band.height })
      const d = diffBands(band, want, PIXEL_TOLERANCE)
      console.log(`39d-taiko-builtin ${describeBandDiff(t, d)}`)
      if (d.over > MAX_PIXELS_OVER) {
        diffs.push(describeBandDiff(t, d))
        // 失败帧存下来看形状（test-results/39d-visual/，同上面的 writeVisualPng）。
        writeVisualPng(`taiko-builtin-${t}-got`, buildPng(band.width, band.height, (x, y) => band.getPixel(x, y)))
      }
    }

    // 结构侧：没有导入皮肤时，旧版鼓面 / 卷轴 / 摇铃的旧版读数都是空的（钩子读的是真实 Pixi 节点状态）。
    const vis = await readVis(page)
    expect(vis.drum.legacy ?? null, `t=${t} ms 内置鼓面时 drum.legacy 应为 null`).toBeNull()
    expect(vis.scroller ?? null, `t=${t} ms 没有旧版卷轴`).toBeNull()
    for (const o of vis.objects) expect(o.taikoSwell?.legacy ?? null, `t=${t} ms 内置摇铃时没有旧版摇铃读数`).toBeNull()
  }
  // 47d：每个时刻取了几张截图才凑到两张一致的（2 = 第二张就一致；> 2 = 重拍过）。
  test.info().annotations.push({ type: '47d-39d-玩法带截图数', description: bandShots.join(' ') })
  expect(diffs, '内置外观被改动了：四个时刻都读完再报，每帧一条').toEqual([])

  expect(errors).toEqual([])
})

// 20j 起内置外观是官方 Argon：没有 `TAP_HEIGHT(22)` / `KEY_STRIP_HEIGHT(36)` 这两个写死的纹理尺寸了，音符高 42（`ArgonNotePiece`，`ARGON_NOTE_HEIGHT`），
// 键区高 `Stage.HIT_TARGET_POSITION + CORNER_RADIUS × 2` = 110 + 6.8 = 116.8（`ArgonKeyArea.cs:57`）；音符锚在时刻所在的底边上，判定线 = 768 − 30 − 110 = 628。
// 守护的内容不变：没有导入皮肤时，尺寸只由内置几何给出，不受「贴图显示尺寸参与计算」这条新规则影响。
// 音符高度读渲染器写进 Pixi 的显示高度（`__owManiaScroll` 的 taps[].height）：Argon 的音符带阴影与渐变，像素游程量不出 42；像素只留作「音符的底边落在判定线上」的佐证。
// 键区不再是一张贴图，它的高度读渲染器写进 Pixi 的值（`__owManiaArgon`）。
test('默认皮肤（未导入任何 .osk）：mania 音符高度与键区高度仍是内置外观自己的几何（Argon：音符 42、键区 116.8）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildManiaFixtureOsz(), 'fixture-39d-mania-default.osz')

  const box = await stageBox(page)
  const gameScale = Math.min(box.width / 1024, box.height / 768)
  const gameOffsetX = (box.width - 1024 * gameScale) / 2
  const gameOffsetY = (box.height - 768 * gameScale) / 2

  const hitLineYLogical = 768 - (30 + 110) // 628：舞台上下各留 30，判定线位置 110（`ManiaArgonSkinTransformer.cs`、`Stage.HIT_TARGET_POSITION`）
  const argon = await page.evaluate(() => {
    const reading = (window as unknown as { __owManiaArgon?: () => { stage: { columns: ReadonlyArray<{ x: number; keyBox: { top: number; bottom: number } }> } | null } }).__owManiaArgon?.()
    const c = reading?.stage?.columns[0]
    return c ? { x: c.x, keyTop: c.keyBox.top, keyBottom: c.keyBox.bottom } : null
  })
  expect(argon, '没有导入皮肤时应走内置外观（__owManiaArgon.stage 非空）').not.toBeNull()

  const centreXCanvas = Math.round(box.left + argon!.x)
  const hitLineYCanvas = Math.round(box.top + gameOffsetY + hitLineYLogical * gameScale)

  // 音符高度：整拍网格上 seek 到位后，物件精确落在判定线上（同其它 39d mania 用例）。
  await pauseGameplay(page)
  await seekToTrackTime(page, MANIA_TAP_TIME_MS)
  await waitForNextRenderFrame(page)
  const notePng = await page.screenshot()
  writeVisualPng('default-mania-note', notePng)
  const noteDecoded = decodePng(notePng)

  // 内置外观每列有自己的列背景色，参照色取这一列在音符上方 15 个逻辑单位处（此刻没有物件）的颜色，不再取舞台右下角。
  const expectedTapHeight = 42 * gameScale
  const noteBg = noteDecoded.getPixel(centreXCanvas, Math.round(hitLineYCanvas - expectedTapHeight - 15 * gameScale))
  const noteScanMargin = expectedTapHeight + 30 * gameScale
  const noteYStart = Math.max(0, Math.round(hitLineYCanvas - noteScanMargin))
  // 下边界只到判定线为止：音符的底边就在判定线上（锚在时刻所在的边上），判定线以下是键区——那里的颜色也与列背景不同，会连成一条长游程。
  const noteYEnd = Math.round(hitLineYCanvas) - 2
  const noteRun = scanVerticalRun(noteDecoded, centreXCanvas, noteYStart, noteYEnd, (p) => isDifferentFromBackground(p, noteBg))
  expect(noteRun, `x=${centreXCanvas} 一整列（判定线以上）应扫到音符（与列背景 ${noteBg} 不同的颜色）连续游程，实际没扫到`).not.toBeNull()
  expect(Math.abs(noteRun!.end - hitLineYCanvas) <= 4, `音符（锚在时刻所在的底边上）的像素游程 ${noteRun!.start}-${noteRun!.end} 应在判定线 ${hitLineYCanvas} 处收底`).toBe(true)
  const actualTapHeight = await page.evaluate(() => (window as unknown as { __owManiaScroll: () => { taps: ReadonlyArray<{ height: number }> } }).__owManiaScroll().taps[0]!.height)
  expect(
    Math.abs(actualTapHeight - expectedTapHeight) <= 0.5,
    `未导入皮肤时音符高度应 ≈ ${expectedTapHeight.toFixed(1)}px（Argon 的 42 × gameScale），实际 ${actualTapHeight}px——说明默认皮肤路径被新公式影响了，这是回归`,
  ).toBe(true)

  // 键区高度：读渲染器写进 Pixi 的键区背景矩形（`__owManiaArgon`，画布像素），应是 116.8 个逻辑单位（`ArgonKeyArea.cs:57`）。
  const expectedKeyHeight = (110 + 3.4 * 2) * gameScale
  const actualKeyHeight = argon!.keyBottom - argon!.keyTop
  const keyTolerance = Math.max(4, gameScale * 4)
  expect(
    Math.abs(actualKeyHeight - expectedKeyHeight) <= keyTolerance,
    `未导入皮肤时键区高度应 ≈ ${expectedKeyHeight.toFixed(1)}px（Argon 的 (110 + 6.8) × gameScale），实际 ${actualKeyHeight}px——说明默认皮肤路径被新公式影响了，这是回归`,
  ).toBe(true)

  expect(errors).toEqual([])
})
