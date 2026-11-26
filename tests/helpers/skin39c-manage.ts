// 39c-manage 号票专用夹具与驱动辅助——与 `tests/39b-imported-skin-gameplay.spec.ts` 同一套手写
// PNG 编码/解码手法（**复制**，不修改原文件；39b 与 39c-manage 是不同的文件所有权，见
// `.scratch/rebuild/issues/39c-skin-reaches-everywhere.md`「文件所有权（硬约束）」一节）。
//
// 本文件只覆盖 39c 第三节「导入的皮肤没有任何管理入口」需要的最小夹具：一份自造 `.osk`
// （声明一个不等于内置默认任何色号的 Combo1、hitcircle 用不透明纯白方块）+ 一份最小 `.osz`
// （一个 hit circle，AR=9/OD=0 与 39b 同一套参数，吸收 headless rAF 抖动）。

import { expect, type Page } from '@playwright/test'
import { selectedLabelOf } from './dropdown'
import { importSkinFileInSettings } from './skinImport'
import { zipSync } from 'fflate'
import { deflateSync, inflateSync } from 'node:zlib'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { seekToTrackTime, waitForNextRenderFrame } from './gameplayReady'
import { waitForStartClickable } from './skin39c-catch'

// ---------------------------------------------------------------------
// 纯色/透明 PNG 构造与解码——逐字复用 39b/36b 同一套手写编码器
// ---------------------------------------------------------------------

function crc32(buf: Buffer): number {
  let c: number
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData), 0)
  return Buffer.concat([len, typeAndData, crc])
}

export function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill(rgba).flat())])
  const raw = Buffer.concat(Array(h).fill(row))
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([sig, ihdr, idat, iend])
}

/** Chromium 截图固定用这个形状（8-bit、色彩类型 2/6、非隔行）——与 36b/39b 同一份手写反滤镜解码器。 */
export function decodePng(buf: Buffer): { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] } {
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idatChunks: Buffer[] = []
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prevRow = Buffer.alloc(stride)
  let rawOffset = 0
  for (let y = 0; y < height; y++) {
    const filterType = raw[rawOffset]!
    rawOffset += 1
    const row = Buffer.from(raw.subarray(rawOffset, rawOffset + stride))
    rawOffset += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0
      const b = prevRow[x]!
      const c = x >= channels ? prevRow[x - channels]! : 0
      let pred = 0
      if (filterType === 1) pred = a
      else if (filterType === 2) pred = b
      else if (filterType === 3) pred = Math.floor((a + b) / 2)
      else if (filterType === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[x] = (row[x]! + pred) & 0xff
    }
    row.copy(pixels, y * stride)
    prevRow = row
  }
  return {
    width,
    height,
    getPixel: (x: number, y: number) => {
      const i = y * stride + x * channels
      return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, channels === 4 ? pixels[i + 3]! : 255]
    },
  }
}

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

// ---------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------

/** 内置默认调色板与谱面默认都不会撞到的一个色号——与 39b 的 `FIXTURE_COMBO1` 不同，避免两票
 *  夹具撞色导致「像素恰好一样」的假阳性绿。 */
export const MANAGE_FIXTURE_COMBO1: [number, number, number] = [40, 200, 90]

// 39d 号票（leader 2026-09-26 裁定，同 `tests/39b-imported-skin-gameplay.spec.ts` 的
// `HITCIRCLE_NATIVE_SIZE` 头注释）：命中圈按贴图自身显示尺寸画之后，8×8 像素的夹具会被官方公式
// 正确画成远小于旧几何直径的圆，采样点落空。改成 128（`OsuHitObject.OBJECT_DIMENSIONS`，官方默认
// 皮肤 @1x 标准原生尺寸）——新公式在这个尺寸下与旧几何公式数值完全相同（128=2×OBJECT_RADIUS），
// 本文件与 `tests/39c-skin-manage.spec.ts` 现有的全部采样点/断言不需要重新推导，被测性质不变。
const HITCIRCLE_NATIVE_SIZE = 128

export function buildManageFixtureOsk(): Buffer {
  const skinIni = `[General]\nName: 39c-manage Fixture Skin\nAuthor: 39c-manage\n\n[Colours]\nCombo1: ${MANAGE_FIXTURE_COMBO1.join(',')}\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'hitcircle.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [255, 255, 255, 255]),
    'hitcircleoverlay.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [0, 0, 0, 0]),
    'approachcircle.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [0, 0, 0, 0]),
  }
  return Buffer.from(zipSync(files))
}

export const MANAGE_CIRCLE = { x: 256, y: 192, timeMs: 800 }
const SECOND_CIRCLE_OFFSET_MS = 5000

export function buildManageFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39c-manage Fixture
TitleUnicode:39c-manage Fixture
Artist:39c-manage
ArtistUnicode:39c-manage
Creator:39c-manage
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-101

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${MANAGE_CIRCLE.x},${MANAGE_CIRCLE.y},${MANAGE_CIRCLE.timeMs},5,0,0:0:0:0:
${MANAGE_CIRCLE.x},${MANAGE_CIRCLE.y},${MANAGE_CIRCLE.timeMs + SECOND_CIRCLE_OFFSET_MS},5,0,0:0:0:0:
`
  // 第二个物件（`SECOND_CIRCLE_OFFSET_MS` 之后）纯粹是为了在退出流程里给出足够余量：只有一个物件
  // 时，第一个物件的 miss 窗口一关闭就会立刻进入 `resultsPending` → Escape 会走
  // `gameplayPlayState.ts` 里 `resultsPending --requestPause(source:'key')--> finished` 这条
  // 官方同构分支，直接跳结算页而不是打开暂停菜单（见 `Gameplay.svelte` 头注释链路），采样+断言的
  // 真实耗时很容易把这条窗口吃满。第二个物件保证 `scoreState.judgedCount < totalCount`，游玩
  // 状态机停在 `playing`，`Escape` 才会按预期打开暂停菜单。
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 8000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39c-manage.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 39c-manage 修复轮 3 的 D4 回归用例专用——同一份夹具谱面，但 `.osu` 里带自己的 `[Colours]
 *  Combo1`（关掉「谱面连击色」开关时才有东西可切换回默认皮肤色；开着的话谱面颜色本来就该生效，
 *  测不出"开关挂起没挂起"这回事）。手法复刻自核实方探针 `v39cs-r2.spec.ts` 的 D4（原版是 unzip
 *  基础夹具再文本替换注入 `[Colours]`，这里直接内联生成,省一次 unzip/rezip）。`BeatmapSetID`/
 *  `Version`/文件名都与 `buildManageFixtureOsz` 的基础夹具不同,避免两份谱面在谱面库里被当成
 *  同一份（`BeatmapSetID` 是谱面库的去重键）。 */
export function buildManageFixtureOszWithBeatmapColour(combo1: [number, number, number]): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39c-manage Fixture Colours
TitleUnicode:39c-manage Fixture Colours
Artist:39c-manage
ArtistUnicode:39c-manage
Creator:39c-manage
Version:FixtureColours
Tags:
BeatmapID:0
BeatmapSetID:-102

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Colours]
Combo1 : ${combo1.join(',')}

[HitObjects]
${MANAGE_CIRCLE.x},${MANAGE_CIRCLE.y},${MANAGE_CIRCLE.timeMs},5,0,0:0:0:0:
${MANAGE_CIRCLE.x},${MANAGE_CIRCLE.y},${MANAGE_CIRCLE.timeMs + SECOND_CIRCLE_OFFSET_MS},5,0,0:0:0:0:
`
  // 第二个物件的理由与 `buildManageFixtureOsz` 同一条头注释，逐字适用。
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 8000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39c-manage-colours.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

// ---------------------------------------------------------------------
// 驱动辅助
// ---------------------------------------------------------------------

export async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await page.getByTestId('settings-screen').waitFor({ state: 'visible' })
  // 96：同 maniaScroll20b 的 openSettings——等抽屉滑完（`transform: none`）再返回。
  await expect(page.locator('.settings-overlay'), '设置抽屉滑入停稳').toHaveCSS('transform', 'none')
}

export async function closeSettings(page: Page): Promise<void> {
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
  await page.getByTestId('song-select').waitFor({ state: 'visible' })
}

/** 夹具皮肤导入后在「当前皮肤」下拉里的显示名（39l：官方名字规则，`SkinImporter.cs:149-153`）：skin.ini 的名字是
 *  `39c-manage Fixture Skin`，文件名 `fixture-39c-manage.osk` 与它不同、也不是 lazer 导出的 `名字 (作者)`，所以名字后面加 ` [文件名]`。
 *  48x：下拉条目是显示名 = 官方 `SkinInfo.ToString`（SkinSection.cs:134），名字后面再接 ` (作者)`，作者是 skin.ini 的 `39c-manage`。 */
export const MANAGE_FIXTURE_SKIN_NAME = '39c-manage Fixture Skin [fixture-39c-manage] (39c-manage)'

/** 「当前皮肤」下拉里现在选中的那一项的显示名（39l：设置页用下拉显示当前皮肤，不再有「当前皮肤：…」那行文字）。 */
export function currentSkinOption(page: Page): import('@playwright/test').Locator {
  return selectedLabelOf(page.getByTestId('settings-skin-select'))
}

export async function importManageFixtureSkin(page: Page): Promise<void> {
  await openSettings(page)
  // 导入完成并点了完成通知：下拉里选中的已经是这套皮肤（导入只进库，点通知才切；helper 等到下拉切过去才返回）。
  await importSkinFileInSettings(page, buildManageFixtureOsk(), 'fixture-39c-manage.osk')
  await expect(currentSkinOption(page)).toHaveText(MANAGE_FIXTURE_SKIN_NAME)
  await closeSettings(page)
}

export async function startManageFixtureBeatmap(page: Page): Promise<void> {
  const startButton = await prepareManageFixtureStartButton(page)
  await startButton.click()
  await page.getByTestId('playfield-stage').waitFor({ state: 'visible', timeout: 20000 })
}

/** `startManageFixtureBeatmap` 拆出来的前半段——上传谱面、等难度行可见，但不点、不等游玩屏。
 *  39c-manage 修复轮 2 的 R1 回归用例需要在「点难度行」与「游玩屏挂载」之间精确控制 IndexedDB
 *  放行时机（见 `installSkinRestoreHold`），不能像 `startManageFixtureBeatmap` 那样一口气点完。 */
export async function prepareManageFixtureStartButton(page: Page): Promise<import('@playwright/test').Locator> {
  await page.getByTestId('song-select').waitFor({ state: 'visible' })
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39c-manage.osz', mimeType: 'application/octet-stream', buffer: buildManageFixtureOsz() })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton) // 43k/D77 → 43g：只等难度行可见（43g 起选中行居中，不再被导入通知盖住），见 skin39c-catch.ts 该函数头注释
  return startButton
}

/** 同 `prepareManageFixtureStartButton`，上传的是带自己 `[Colours]` 的谱面（R3 的 D4 用例专用，
 *  见 `buildManageFixtureOszWithBeatmapColour`）。 */
export async function prepareManageFixtureColourStartButton(page: Page, combo1: [number, number, number]): Promise<import('@playwright/test').Locator> {
  await page.getByTestId('song-select').waitFor({ state: 'visible' })
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39c-manage-colours.osz', mimeType: 'application/octet-stream', buffer: buildManageFixtureOszWithBeatmapColour(combo1) })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton) // 43k/D77：同上（R3 的 D4 用例随后立即点它）
  return startButton
}

// ---------------------------------------------------------------------
// 39c-manage 修复轮 2/3：R1/R3 回归用例用的 IndexedDB 放行手柄
// ---------------------------------------------------------------------
//
// 复刻核实方 v-39cs 复核探针（修复轮 1 用 `.tmp/v-39cs-verify/v39cs-r1.spec.ts` 只拦 `'imported'`；
// 修复轮 3 的 D4 需要拦 `'switches'`，核实方复核第 2 轮的 `v39cs-r2.spec.ts` 把拦截列表泛化成
// `sessionStorage` 一份逗号分隔的 store 名单——这里跟进同一处泛化，`armSkinRestoreHold(page)` 不传
// `stores` 时默认值仍是 `['imported']`，修复轮 2 写的 (a)/(b) 两条用例不用改）：拦截
// `IDBObjectStore.prototype.get`，只要 `this.name` 在名单里就扣住，由测试代码精确决定何时真正
// resolve，模拟"慢速 IndexedDB"。`installSkinRestoreHold` 必须在 `page.reload()` 之前调用
// （`addInitScript` 只对之后的导航生效）；拦截逻辑本身用 `sessionStorage` 挡住，装上之后不
// `armSkinRestoreHold` 就是空操作——同一个 `page` 上早于"要拦的那次刷新"调用也没关系。

/** 装上拦截逻辑（休眠态，见文件头注释）。 */
export async function installSkinRestoreHold(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const list = (sessionStorage.getItem('owSkinRestoreHoldStores') ?? '').split(',').filter(Boolean)
    if (list.length === 0) return
    const w = window as unknown as Record<string, unknown>
    const orig = IDBObjectStore.prototype.get
    const pending: Array<() => void> = []
    let released = false
    let intercepted = 0
    w.__owSkinRestoreHoldIntercepted = () => intercepted
    w.__owSkinRestoreHoldRelease = () => {
      released = true
      for (const go of pending.splice(0)) go()
    }
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      const req = orig.call(this, key)
      if (!list.includes(this.name)) return req
      intercepted++
      const fake: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null, oncomplete: null, onabort: null }
      req.onsuccess = () => {
        const r = req.result
        const go = () => {
          fake.result = r
          const h = fake.onsuccess as ((e: unknown) => void) | null
          if (h) h({ target: fake })
        }
        if (released) go()
        else pending.push(go)
      }
      req.onerror = () => {
        fake.error = req.error
        const h = fake.onerror as ((e: unknown) => void) | null
        if (h) h({ target: fake })
      }
      return fake as unknown as IDBRequest
    } as typeof IDBObjectStore.prototype.get
  })
}

/** 打开拦截开关——紧跟着的下一次 `page.reload()`/导航会真正拦住 `stores` 里列出的 store 的
 *  `get()`。默认拦皮肤库的两处读取（39l：`'imported'` 是旧版本的单条记录，恢复先读它来迁移；`'skins'` 是库里的 `.osk` 字节，
 *  恢复最后读它）。（51 R2 起三个合成开关在设置单例里，没有 `'switches'` 这个 store 可拦。） */
export async function armSkinRestoreHold(page: Page, stores: string[] = ['imported', 'skins']): Promise<void> {
  await page.evaluate((s) => sessionStorage.setItem('owSkinRestoreHoldStores', s.join(',')), stores)
}

/** 放行所有被拦住（或将来会被拦住）的读取——模拟"迟到的 IndexedDB 终于返回"。 */
export async function releaseSkinRestoreHold(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owSkinRestoreHoldRelease: () => void }).__owSkinRestoreHoldRelease())
}

/** 读 `__owSkinRestored()`（生产钩子，见 `App.svelte`）与本文件拦截逻辑自己的计数器。 */
export async function skinRestoreHoldState(page: Page): Promise<{ restored: boolean; intercepted: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { __owSkinRestored: () => boolean; __owSkinRestoreHoldIntercepted?: () => number }
    return { restored: w.__owSkinRestored(), intercepted: w.__owSkinRestoreHoldIntercepted ? w.__owSkinRestoreHoldIntercepted() : 0 }
  })
}

// ---------------------------------------------------------------------
// 39c-manage 修复轮 5（leader 裁定 2026-09-23，02b 提交后复跑 D4 偶发红）：截图前的「在场探针」，
// 逐字复刻自 `tests/39b-imported-skin-gameplay.spec.ts` 的 `seekAndScreenshotBeforeJudged` 与其
// 头注释（不同文件所有权，**复制**不改原文件——同本文件其余 PNG 编解码手法的既有做法）。
//
// 触发这次移植的失败（`<leader-scratch>`）：R3 回归 (D4) 用例偶发失败，放行前采样
// [15,14,17,255]（约等于背景色，说明命中圈那一刻根本还没画出来）vs 放行后 [26,5,5,255]（默认皮肤
// 命中圈暗填充，圈已经真的在场）——断言其实是拿"空场"和"有圈"比，不是拿两个真实的颜色来源比,
// 是测试缺陷，不是生产缺陷。根因与 39b 那条同一类：`seekToTrackTime()` 只同步写状态，画布本身要等
// 下一帧渲染才真正画出新位置（`waitForNextRenderFrame()` 的双 rAF 保证的是"JS 状态已更新"，保证
// 不了"合成器已经把新一帧提交给屏幕"）——真实播放时钟一直在走 + `page.screenshot()` 本身耗真实
// 墙钟时间，云端并发抢 GPU 时这段窗口会被放大，偶发撞上。
//
// 判据与 39b 完全一致（理由不重复抄，见该文件同名常量头注释）：(a) `judgedCount===0`（命中圈还没
// 被判定）；(b) 圆心 ±`PRESENCE_PROBE_BOX_RADIUS_PX` 内最大亮度 > `PRESENCE_PROBE_LUMINANCE_MIN`——
// 命中圈中心永远画着一个与皮肤/连击色无关的白色连击数字，这条探针与「颜色采样点」（`dxs` 偏移，
// 本文件既有调用点最小 20px，探针半径 9px，互不重叠）彻底分开，探针本身不看色相，不会把真实颜色
// 回归洗成"重试直到蒙对"。两条都过才算这张截图有效，否则按线性退避重试，每次尝试记进
// `testInfo.annotations`，用尽仍未成功就抛错带上全部尝试记录——不静默返回可能读到背景色的截图。
const SCREENSHOT_RETRY_MAX_ATTEMPTS = 8
const PRESENCE_PROBE_BOX_RADIUS_PX = 9
const PRESENCE_PROBE_LUMINANCE_MIN = 200

async function seekToTrackTimeForScreenshot(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
}

/** 见上方段落头注释。`probe` 必须是命中圈**正中心**（探针专用坐标，不是颜色采样点）。 */
export async function seekAndScreenshotBeforeJudged(
  page: Page,
  targetMs: number,
  testInfo: { annotations: { type: string; description?: string }[] },
  probe: { x: number; y: number },
): Promise<Buffer> {
  const invalidations: string[] = []
  for (let attempt = 1; attempt <= SCREENSHOT_RETRY_MAX_ATTEMPTS; attempt++) {
    await seekToTrackTimeForScreenshot(page, targetMs)
    const png = await page.screenshot()
    const judgedCount = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="hud-progress"]') as HTMLElement | null
      const text = el?.textContent ?? ''
      const match = text.match(/^(\d+)\s*\//)
      return match ? Number(match[1]) : NaN
    })
    const decoded = decodePng(png)
    let peakLuminance = -1
    let peakAt = { x: Math.round(probe.x), y: Math.round(probe.y) }
    for (let dx = -PRESENCE_PROBE_BOX_RADIUS_PX; dx <= PRESENCE_PROBE_BOX_RADIUS_PX; dx += 2) {
      for (let dy = -PRESENCE_PROBE_BOX_RADIUS_PX; dy <= PRESENCE_PROBE_BOX_RADIUS_PX; dy += 2) {
        const x = Math.round(probe.x) + dx
        const y = Math.round(probe.y) + dy
        if (x < 0 || y < 0 || x >= decoded.width || y >= decoded.height) continue
        const px = decoded.getPixel(x, y)
        const lum = (px[0] + px[1] + px[2]) / 3
        if (lum > peakLuminance) {
          peakLuminance = lum
          peakAt = { x, y }
        }
      }
    }
    const hasCircle = peakLuminance > PRESENCE_PROBE_LUMINANCE_MIN
    if (judgedCount === 0 && hasCircle) {
      testInfo.annotations.push({
        type: 'screenshot-retry',
        description: `seekAndScreenshotBeforeJudged(targetMs=${targetMs}): 第 ${attempt}/${SCREENSHOT_RETRY_MAX_ATTEMPTS} 次尝试成功（judgedCount=0 且探针峰值亮度=${peakLuminance.toFixed(1)}@(${peakAt.x},${peakAt.y})，圆圈仍在场）`,
      })
      return Buffer.from(png)
    }
    invalidations.push(
      `第 ${attempt} 次：judgedCount=${judgedCount}，探针峰值亮度=${peakLuminance.toFixed(1)}@(${peakAt.x},${peakAt.y})（阈值 ${PRESENCE_PROBE_LUMINANCE_MIN}），` +
        `探针中心=(${probe.x.toFixed(1)},${probe.y.toFixed(1)})，画布=${decoded.width}x${decoded.height}` +
        `${judgedCount !== 0 ? '——已被判定' : ''}${!hasCircle ? '——画面仍是空场（渲染落后于状态）' : ''}，作废重试`,
    )
    if (attempt < SCREENSHOT_RETRY_MAX_ATTEMPTS) await page.waitForTimeout(Math.min(40 * attempt, 150))
  }
  testInfo.annotations.push({
    type: 'screenshot-retry-exhausted',
    description: `seekAndScreenshotBeforeJudged(targetMs=${targetMs}): 连续 ${SCREENSHOT_RETRY_MAX_ATTEMPTS} 次全部作废——${invalidations.join('；')}`,
  })
  throw new Error(
    `seekAndScreenshotBeforeJudged: 连续 ${SCREENSHOT_RETRY_MAX_ATTEMPTS} 次重试圆圈都已在截图完成时被判定或画面仍是空场，` +
      `放弃（不静默返回可能读到背景色的截图）。逐次记录：${invalidations.join('；')}`,
  )
}

/** `sampleCircleColour`/`sampleCircleRing`（各自截自己一张图、不校验命中圈是否真的已经画出来）
 *  的替代——单点或多点颜色采样统一走这一个入口：先用 `seekAndScreenshotBeforeJudged` 拿一张
 *  **已证明**命中圈在场的截图,再从同一份解码结果里按 `dxs` 逐点取像素（同一张图保证同一批点
 *  确实是同一帧画面——原 `sampleCircleRing` 就是这条理由，这里延续）。探针位置固定用命中圈
 *  正中心（dx=0），与 `dxs` 里任何偏移颜色采样点（本文件既有调用点最小 20px，探针半径 9px）
 *  分开,互不干扰。传单元素数组即可当单点采样用。 */
export async function seekAndSampleRingBeforeJudged(
  page: Page,
  transform: { toCanvas: (x: number, y: number) => { x: number; y: number } },
  targetMs: number,
  dxs: readonly number[],
  testInfo: { annotations: { type: string; description?: string }[] },
): Promise<[number, number, number, number][]> {
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { left: rect.left, top: rect.top }
  })
  const canvasPos = transform.toCanvas(MANAGE_CIRCLE.x, MANAGE_CIRCLE.y)
  const centerX = stageBox.left + canvasPos.x
  const centerY = stageBox.top + canvasPos.y
  const png = await seekAndScreenshotBeforeJudged(page, targetMs, testInfo, { x: centerX, y: centerY })
  const decoded = decodePng(png)
  return dxs.map((dx) => decoded.getPixel(Math.round(centerX + dx), Math.round(centerY)))
}
