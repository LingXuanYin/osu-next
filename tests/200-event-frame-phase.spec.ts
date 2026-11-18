// 200：逐帧采样器里「事件时刻」与「帧时刻」的相位（仪器自检，不涉及产品行为）。
//
// 背景见 `helpers/framePhase.ts`：输入落在「一帧开始之后、同一帧的 rAF 回调之前」时，这一帧的 rAF `ts` 比事件时刻早，可是它采到的已经是事件之后的状态。
// 拿 `s.t >= event.t` 划「动作之后的帧」会把这一帧滤掉，拿事件时刻当动画原点会让起点偏出 −1 帧（118 / 131 / 132 / 151 的 `START_EARLY_MS = −20` 就是这个下限）。
// `helpers/motion118.ts` 的 `stopSampler` 因此把每个事件记上 `frameIndex`（事件之后第一条采样的下标）并把 `t` 换算到帧时钟。
//
// 本文件在一页静态 DOM 上把这个相位造出来（`eventPhaseLagMs`：事件时刻记成实际到达 + 200 ms，必然晚于事件之后第一帧的 `ts`），
// 断言：采样器认得出相位、换算后的时刻不晚于带新状态的那一帧、`frameIndex` 切出的第一帧就是带新状态的那一帧；并显示旧写法（`s.t >= rawT`）在同一相位上确实丢帧。
// 没有这条，上面几个 spec 的帧中相位只在本机远程桌面偶发时才碰得到，远端回归看不见。
import { test, expect } from '@playwright/test'
import { startSampler, stopSampler } from './helpers/motion118'

const PAGE = `<!doctype html><button id="b" style="opacity:0.2;width:80px;height:30px">b</button>
<script>document.getElementById('b').addEventListener('click', (e) => { e.currentTarget.style.opacity = '1' })</script>`

async function sampleAClick(page: import('@playwright/test').Page, eventPhaseLagMs: number) {
  await page.setContent(PAGE)
  await startSampler(page, { box: '#b' }, { eventPhaseLagMs })
  // 先让采样器走几帧，点击之前的帧都是旧状态
  await page.waitForTimeout(200)
  await page.locator('#b').click()
  await page.waitForTimeout(200)
  return stopSampler(page)
}

test('200 帧中输入相位：事件时刻晚于带新状态的那一帧时，frameIndex 切出的第一帧就是新状态，换算后的事件时刻不晚于这一帧，旧写法（按时刻筛）丢帧', async ({ page }) => {
  const r = await sampleAClick(page, 200)
  const box = r.series.box!
  const click = r.events.find((e) => e.type === 'click')
  expect(click, '采样期间录到了 click').toBeDefined()
  const first = box[click!.frameIndex]
  expect(first, '事件之后至少又采到一帧').toBeDefined()
  expect(box[click!.frameIndex - 1]?.opacity, '事件之前的最后一帧还是旧状态').toBeCloseTo(0.2, 3)
  expect(first!.opacity, '事件之后的第一帧已经是新状态（点击处理同步改了样式）').toBeCloseTo(1, 3)
  // 相位确实造出来了：原始事件时刻比这一帧的 ts 晚，旧写法 `s.t >= 事件时刻` 会把这一帧（和之后的几帧）丢掉。
  expect(click!.rawT, '原始事件时刻晚于事件之后第一帧的 ts（造出了帧中相位）').toBeGreaterThan(first!.t)
  const oldCriterion = box.filter((s) => s.t >= click!.rawT)
  expect(oldCriterion.length, '旧写法：按时刻筛丢掉了已带新状态的帧').toBeLessThan(box.length - click!.frameIndex)
  expect(oldCriterion[0]?.opacity ?? 1, '旧写法留下的头一帧不是事件之后的第一帧').toBeCloseTo(1, 3)
  // 新写法：换算到帧时钟之后，按时刻筛与按下标切一致。
  expect(click!.t, '换算后的事件时刻不晚于事件之后第一帧的 ts').toBeLessThanOrEqual(first!.t)
  expect(box.filter((s) => s.t >= click!.t).length, '换算后按时刻筛得到的帧数 = 按下标切的帧数').toBe(box.length - click!.frameIndex)
})

test('200 正常相位：事件落在两帧之间时换算不改事件时刻，frameIndex 仍是事件之后第一帧', async ({ page }) => {
  const r = await sampleAClick(page, 0)
  const box = r.series.box!
  const click = r.events.find((e) => e.type === 'click')!
  expect(click, '采样期间录到了 click').toBeDefined()
  expect(click.t, '换算后的事件时刻不晚于原始时刻').toBeLessThanOrEqual(click.rawT)
  expect(box[click.frameIndex - 1]?.opacity, '事件之前的最后一帧是旧状态').toBeCloseTo(0.2, 3)
  expect(box[click.frameIndex]?.opacity, '事件之后第一帧是新状态').toBeCloseTo(1, 3)
  // 事件之后的帧，时刻都不早于换算后的事件时刻。
  for (const s of box.slice(click.frameIndex)) expect(s.t).toBeGreaterThanOrEqual(click.t)
})
