// 34b 号票（U12 漏接修复）：星级计算从"选歌页直接调 `getDifficultyCalculator(mode).calculate()`
// 在主线程同步跑"改成"经 `workerClient.ts` 派发给 `worker.ts` 后台线程"——见
// `.scratch/rebuild/audits/2026-09-13-wiring-audit.md` U12。全仓唯一的 `new Worker(...)`
// 调用点在 `workerClient.ts` 内部（`grep -rn "new Worker(" src` 核实过），本文件从真实入口
// （选歌页导入 `.osz`）触发星级计算，用三条互相独立的断言堵住"看起来对，其实没接"：
//
//   1. **可观测手段**：Playwright 的 `page.on('worker', ...)` 断言确实有 Worker 线程被构造。
//      接线被拔掉（改回主线程同步计算）时，页面上不会出现任何 Worker，这条断言会确定性地红——
//      不依赖任何计时窗口，不会因为无 GPU/软件渲染环境跑得慢而偶发。
//   2. **绝对值**：每个难度显示的 ★ 星级与 Node 侧直接调用同一份 `calculateOsuDifficulty` 算出的
//      golden 值逐位一致。只断言①的话堵不住"worker 抛错被 `calculateStarRating` 的 catch 吞掉、
//      界面悄悄显示 0.00"这类同样能通过①却错误的情形（two SR 均不为 0 且互不相同，排除退化）。
//   3. **消息层面的往返计数**（核实方 34b 复核指出①②仍能被两种回归绕过后补上）：
//      - 断言①只证明"页面上出现过某个 Worker"，不证明是**难度计算的**那个 worker——`Pixi`
//        （`webworkerAll-*.js`）与别的功能线（时间拉伸、界面音效预合成等）都会在页面上起别的 worker，如果它们恰好
//        在选歌页导入时机启动，拔线之后①也可能误判为绿。
//      - 断言②可以被"worker 请求全部失败、又在 `.catch()` 里悄悄回退到主线程同步计算"这种回归
//        绕过：这种回归下①依然有 Worker 被构造（构造之后才失败），②依然能算出正确星级（只是从
//        主线程算的），单靠①②看不出区别，界面表现与真的接好完全一样，只是又冻回了主线程。
//      这里用 `page.addInitScript` 在应用代码跑之前包一层 `Worker`：只统计**结构上匹配
//      `DifficultyWorkerRequest`/`DifficultyWorkerResponse` 形状的消息**（请求含 `mode` +
//      `controlPointSnapshot` 字段、响应含显式 `ok:true` 字段——见 `src/difficulty/worker.ts` 的
//      类型定义），而不是"页面上出现过随便什么 worker"。断言"成功发出的请求数"与"收到 `ok:true`
//      的响应数"都 ≥ 难度数（2）：
//        - 接线被完全拔掉（mutation A，改回主线程同步）：`workerUrls`/请求数/响应数三者都是 0。
//        - 接线"看起来在"但请求全部失败又静默回退主线程算（mutation B）：`postMessage` 本身会
//          因为消息体不可结构化克隆而同步抛错，我们的包装只在 `postMessage` **调用成功返回之后**
//          才计数"请求已发出"，所以失败的 `postMessage` 不计入请求数，`ok:true` 响应数也保持 0——
//          即便①②被绕过，这条依然会红。

import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parseBeatmap } from '../src/beatmap/parser.ts'
import { calculateOsuDifficulty } from '../src/difficulty/osu/calculator.ts'

function buildDifficultyOsu(version: string, objects: string): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Worker Wiring Fixture
TitleUnicode:Worker Wiring Fixture
Artist:34b 号票
ArtistUnicode:34b 号票
Creator:34b 号票
Version:${version}
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${objects}
`
}

/** 稀疏难度：五个圆圈，间隔 2 秒，跳跃距离很小——星级应明显低于下面的密集难度（Node 侧实测
 *  0.1635，非零但很低，用来排除"worker 出错回退 0"与"密集/稀疏算出同一个数"两种退化情形）。 */
const SPARSE_OBJECTS = [
  '100,100,0,5,0,0:0:0:0:',
  '120,100,2000,1,0,0:0:0:0:',
  '100,120,4000,1,0,0:0:0:0:',
  '120,120,6000,1,0,0:0:0:0:',
  '100,100,8000,1,0,0:0:0:0:',
].join('\n')

/** 密集难度：十个圆圈，1080ms 内塞满跨屏跳跃——星级应明显更高（Node 侧实测 2.857）。 */
const DENSE_OBJECTS = [
  '126,112,0,5,0,0:0:0:0:',
  '450,60,120,1,0,0:0:0:0:',
  '60,300,240,1,0,0:0:0:0:',
  '470,340,360,1,0,0:0:0:0:',
  '30,50,480,1,0,0:0:0:0:',
  '480,470,600,1,0,0:0:0:0:',
  '20,420,720,1,0,0:0:0:0:',
  '460,120,840,1,0,0:0:0:0:',
  '80,460,960,1,0,0:0:0:0:',
  '440,30,1080,1,0,0:0:0:0:',
].join('\n')

function buildFixtureOsz(): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const zipped = zipSync({
    'sparse.osu': new TextEncoder().encode(buildDifficultyOsu('Sparse', SPARSE_OBJECTS)),
    'dense.osu': new TextEncoder().encode(buildDifficultyOsu('Dense', DENSE_OBJECTS)),
    'audio.wav': wavBytes,
  })
  return Buffer.from(zipped)
}

/** 在应用代码跑之前包一层全局 `Worker`：只统计结构上匹配 `DifficultyWorkerRequest`/
 *  `DifficultyWorkerResponse` 形状的消息，把统计结果挂在 `window.__difficultyWorkerStats__`
 *  上供测试读取。`postMessage` 抛错（例如消息体不可结构化克隆）时故意不计入"已发出的请求"——
 *  这正是用来分辨"真的经 worker 往返算出结果"与"worker 建了、但每条请求都失败"的关键。 */
async function installDifficultyWorkerStatsProbe(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(() => {
    const stats = { workerUrls: [] as string[], requestsSent: 0, okResponses: 0 }
    ;(window as unknown as { __difficultyWorkerStats__: typeof stats }).__difficultyWorkerStats__ = stats

    const OriginalWorker = window.Worker
    class ProbedWorker extends OriginalWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options)
        stats.workerUrls.push(String(scriptURL))

        const originalPostMessage = this.postMessage.bind(this)
        this.postMessage = ((message: unknown, ...rest: unknown[]) => {
          // 先调用原始 postMessage——如果消息体不可结构化克隆，这里会同步抛错，下面的计数行
          // 就不会被执行到，"请求已发出"因此不会被错误地计入一次不可能成功的请求。
          // @ts-expect-error -- rest 的类型跟随 postMessage 重载，测试探针不需要精确对齐
          const result = originalPostMessage(message, ...rest)
          if (message && typeof message === 'object' && 'mode' in message && 'controlPointSnapshot' in message) {
            stats.requestsSent++
          }
          return result
        }) as typeof this.postMessage

        this.addEventListener('message', (event: MessageEvent) => {
          const data = event.data as unknown
          if (data && typeof data === 'object' && (data as { ok?: unknown }).ok === true) {
            stats.okResponses++
          }
        })
      }
    }
    window.Worker = ProbedWorker
  })
}

test('导入多难度 .osz 时星级经由 worker 计算，且数值与直接调用同一份算法一致', async ({ page }) => {
  const errors = collectPageErrors(page)
  const workerUrls: string[] = []
  // 必须在 `gotoSongSelect` 之前订阅——否则会漏掉导入触发的那次 Worker 构造。
  page.on('worker', (worker) => workerUrls.push(worker.url()))
  await installDifficultyWorkerStatsProbe(page)

  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'worker-wiring.osz', mimeType: 'application/octet-stream', buffer: buildFixtureOsz() })

  const rows = page.getByTestId('beatmap-row')
  await expect(rows).toHaveCount(2, { timeout: 20000 })

  // ---- 断言 1：真的有 Worker 线程被构造 --------------------------------------------------------
  expect(
    workerUrls.length,
    `没有观测到任何 Worker 被构造——星级计算没有走 workerClient.ts（整仓唯一的 new Worker(...) 调用点）。观测到的 worker URL：${JSON.stringify(workerUrls)}`,
  ).toBeGreaterThan(0)

  // ---- 断言 1.5：结构化匹配 DifficultyWorkerRequest/Response 的消息确实有 ≥2 次成功往返 -------------
  // 堵住"①②都能通过、但其实是 worker 请求全失败后静默回退主线程算"与"①数的是别的 worker（Pixi/
  // 其余功能线）不是难度计算的 worker"这两种回归——见文件头注释。两份难度（Sparse/Dense）各自的
  // `(beatmap, mode, mods)` 组合不同，`workerClient.ts` 的去重缓存不会合并它们，所以至少各发一次。
  const workerStats = await page.evaluate(
    () => (window as unknown as { __difficultyWorkerStats__?: { workerUrls: string[]; requestsSent: number; okResponses: number } }).__difficultyWorkerStats__,
  )
  expect(workerStats, '测试探针没有挂上 window.__difficultyWorkerStats__——addInitScript 没有在应用代码之前执行').toBeDefined()
  expect(
    workerStats!.requestsSent,
    `成功发出的难度 worker 请求数应该 ≥ 2（Sparse + Dense 各一次），实际：${workerStats!.requestsSent}（探针记录：${JSON.stringify(workerStats)}）`,
  ).toBeGreaterThanOrEqual(2)
  expect(
    workerStats!.okResponses,
    `收到 ok:true 的难度 worker 响应数应该 ≥ 2，实际：${workerStats!.okResponses}——如果请求数达标但这里是 0，说明 worker 建了、请求也发出去了，但结果不是从 worker 算回来的（探针记录：${JSON.stringify(workerStats)}）`,
  ).toBeGreaterThanOrEqual(2)

  // ---- 断言 2：星级绝对值与 Node 侧直接调用同一份算法一致 ----------------------------------------
  const sparseGolden = (await calculateOsuDifficulty(parseBeatmap(buildDifficultyOsu('Sparse', SPARSE_OBJECTS), { onWarning: () => {} }))).starRating
  const denseGolden = (await calculateOsuDifficulty(parseBeatmap(buildDifficultyOsu('Dense', DENSE_OBJECTS), { onWarning: () => {} }))).starRating
  expect(sparseGolden, '前提不成立：稀疏难度的 golden 星级不是正数，这条用例分不出"算对了"与"回退成 0"').toBeGreaterThan(0)
  expect(Math.abs(sparseGolden - denseGolden), '前提不成立：稀疏与密集难度算出几乎相同的星级，这条用例分不出对错').toBeGreaterThan(0.1)

  const rowTexts = await rows.allTextContents()
  const sparseRow = rowTexts.find((t) => t.includes('Sparse'))
  const denseRow = rowTexts.find((t) => t.includes('Dense'))
  expect(sparseRow, `没有找到 Sparse 难度行，实际行内容：${JSON.stringify(rowTexts)}`).toBeDefined()
  expect(denseRow, `没有找到 Dense 难度行，实际行内容：${JSON.stringify(rowTexts)}`).toBeDefined()
  // 期望文本照官方 `FormatUtils.FormatStarRating`（FormatUtils.cs:46-53）：先 FloorToDecimalDigits(2) 向下取整，
  // 再两位小数。这里独立写一遍、不 import 产品的 formatStarRating，否则测不出格式函数本身写错。
  // 46f：星号不再是文字，星级胶囊的文字恰好是 golden 值，胶囊里另有星形图标（`Icon` 的 star）。两处都核：Sparse 与 Dense 各一个胶囊。
  const sparseText = (Math.floor(sparseGolden * 100) / 100).toFixed(2)
  const denseText = (Math.floor(denseGolden * 100) / 100).toFixed(2)
  const sparsePill = rows.filter({ hasText: 'Sparse' }).getByTestId('row-star')
  const densePill = rows.filter({ hasText: 'Dense' }).getByTestId('row-star')
  await expect(sparsePill, `Sparse 星级胶囊的文字应恰好是 golden 值 ${sparseText}`).toHaveText(sparseText)
  await expect(densePill, `Dense 星级胶囊的文字应恰好是 golden 值 ${denseText}`).toHaveText(denseText)
  await expect(sparsePill.locator('svg[data-icon="star"]'), 'Sparse 星级胶囊里有星形图标').toHaveCount(1)
  await expect(densePill.locator('svg[data-icon="star"]'), 'Dense 星级胶囊里有星形图标').toHaveCount(1)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
