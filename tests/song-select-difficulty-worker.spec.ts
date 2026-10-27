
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
