// 129：选歌页在屏幕栈里的生命周期——游玩 / 结算期间挂起（同一个实例留着，不画、不接输入），回来时恢复，不重建。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   - `SongSelect.cs:691-695` `OnSuspending`：`this.FadeOut(fade_duration = 300, OutQuint)` + `onLeavingScreen()`；选歌页留在栈里（framework `ScreenStack.cs` 的 suspend / resume）；
//   - `SongSelect.cs:671-689` `OnResuming`：同一个实例 `this.FadeIn(fade_duration, OutQuint)` + `onArrivingAtScreen()`、刷新详情区、重新播放点唱机；
//   - 从主菜单进来每次都是新实例（`MainMenu.cs:486` `Push(new SoloSongSelect())`），回主菜单（`menu.MakeCurrent()`）选歌页退出。
//
// 走真实用户流程：导入、选中、开局、暂停「退出」/ 结算页 Esc 回来。实例身份用一个测试自己打在根节点上的标记（`data-instance-id`）认：
// 重新挂载的根节点是新元素，标记就没了。不加任何测试专用的产品分支。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { goToMenu, enterSongSelectFromMenu } from './helpers/jukeboxFlow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz as buildResultsOsz, playSliderRound } from './helpers/results46'

test.setTimeout(150_000)

const SET_COUNT = 12
const fixtures = Array.from({ length: SET_COUNT }, (_, i) => {
  const n = String(i + 1).padStart(2, '0')
  return { setId: 912900 + i, title: `129 Stack ${n}`, version: `S129-${n}` }
})
const TARGET = fixtures[8]!

function oszOf(f: (typeof fixtures)[number]) {
  const osu = buildMenuTestOsu({ setId: f.setId, title: f.title, version: f.version, previewTimeMs: 0, lastObjectTimeMs: 30_000 })
  return { name: `129-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(40)) }
}

async function openLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(fixtures.map(oszOf))
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBeGreaterThan(3)
}

/** 给当前选歌页根节点打一个标记。重新挂载的根节点是新元素，不带它。 */
async function markInstance(page: Page, id: string): Promise<void> {
  await page.getByTestId('song-select').evaluate((el, value) => el.setAttribute('data-instance-id', value), id)
}

interface SelectState {
  readonly instance: string | null
  readonly globalKey: string | null
  readonly search: string
  readonly scrollTop: number
}

async function readSelectState(page: Page): Promise<SelectState> {
  const root = page.getByTestId('song-select')
  return {
    instance: await root.getAttribute('data-instance-id'),
    globalKey: await root.getAttribute('data-global-diff-key'),
    search: await page.getByTestId('search-input').inputValue(),
    scrollTop: await page.getByTestId('beatmap-sets').evaluate((el) => Math.round(el.scrollTop)),
  }
}

/** 等选歌页的恢复淡入与楔形进场走完（600 ms 是最长的一段，`SongSelect.svelte` 的 `ss-enter-from-left`）。 */
async function settleResume(page: Page): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.waitForTimeout(800)
}

/** 页面内逐帧采样 `count` 个 rAF 时间戳，返回相邻间隔（毫秒）。 */
async function sampleFrameIntervals(page: Page, count: number): Promise<number[]> {
  return page.evaluate(
    (n) =>
      new Promise<number[]>((resolve) => {
        const times: number[] = []
        const tick = (t: number): void => {
          times.push(t)
          if (times.length > n) resolve(times.slice(1).map((x, i) => x - times[i]!))
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    count,
  )
}

function p95(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))] ?? 0
}

test('游玩往返：暂停「退出」回来是同一个实例，选中、搜索词、滚动位置不变；挂起期间不画、不接输入、选歌页的按键不生效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.getByTestId('search-input').fill('129')
  await expect.poll(async () => page.getByTestId('beatmap-set').count()).toBeGreaterThan(3)
  await selectDifficulty(page, { set: TARGET.title, version: TARGET.version })
  await expect(page.getByTestId('song-select')).toHaveAttribute('data-global-diff-key', new RegExp(`\\|`))
  await page.waitForTimeout(800) // 居中滚动动画落定
  await markInstance(page, 'probe-129')
  const before = await readSelectState(page)
  expect(before.scrollTop, '列表滚动过（不是停在顶上，否则「滚动位置不变」验不出东西）').toBeGreaterThan(0)

  await difficultyRow(page, TARGET.version).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await waitForGameplayPlaying(page)

  // 挂起：同一个根节点还在，带 data-suspended，看不见（visibility: hidden），不接输入。
  // 177 起不再给根节点设 `inert`（露面那一帧整树样式重算）：读结果——脚本聚焦搜索框不生效、读屏跳过（`aria-hidden`）；命中与 Tab 在 `177-songselect-reshow.spec.ts`。
  const root = page.getByTestId('song-select')
  await expect(root).toHaveAttribute('data-suspended', 'true')
  await expect(root).toHaveAttribute('data-instance-id', 'probe-129')
  await expect(root).toBeHidden()
  expect(
    await root.evaluate((el) => {
      el.querySelector<HTMLInputElement>('[data-testid="search-input"]')?.focus()
      return { focusInside: el.contains(document.activeElement), ariaHidden: el.getAttribute('aria-hidden') }
    }),
    '挂起的选歌页不接焦点、读屏跳过',
  ).toEqual({ focusInside: false, ariaHidden: 'true' })

  // 暂停菜单里打字：选歌页在前台时，字母键会被转进搜索框（`handleWindowKeydownForward`）；挂起时不能生效。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.keyboard.type('qj')
  await page.getByTestId('pause-quit').click()
  await settleResume(page)

  await expect(page.getByTestId('song-select')).not.toHaveAttribute('data-suspended', 'true')
  const after = await readSelectState(page)
  expect(after.instance, '回来是同一个实例（根节点上的标记还在）').toBe('probe-129')
  expect(after.globalKey, '选中的难度不变').toBe(before.globalKey)
  expect(after.search, '搜索词不变，挂起期间打的字没进搜索框').toBe(before.search)
  expect(Math.abs(after.scrollTop - before.scrollTop), `滚动位置不变（离开前 ${before.scrollTop}，回来 ${after.scrollTop}）`).toBeLessThanOrEqual(1)

  // 回主菜单：选歌页退出（卸载），再从主菜单进来是新实例。
  await goToMenu(page)
  await expect(page.getByTestId('song-select')).toHaveCount(0)
  await enterSongSelectFromMenu(page)
  await expect(page.getByTestId('song-select')).not.toHaveAttribute('data-instance-id', 'probe-129')
  expect(errors).toEqual([])
})

test('结算往返：结算页 Esc 回来是同一个实例，照官方 300 ms OutQuint 淡入；结算页上按的键不落到选歌页', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '129-results.osz', mimeType: 'application/octet-stream', buffer: buildResultsOsz(912999) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await markInstance(page, 'probe-129r')
  const keyBefore = await page.getByTestId('song-select').getAttribute('data-global-diff-key')
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'tickMiss')
  await expect(page.getByTestId('results')).toBeVisible()
  await expect(page.getByTestId('song-select')).toHaveAttribute('data-suspended', 'true')
  await page.waitForTimeout(1500)
  await page.keyboard.type('qj')

  // 恢复淡入：按 Esc 之后逐帧读选歌页根节点的不透明度与它身上的动画。
  await page.evaluate(() => {
    const w = window as unknown as { __s129: { t: number; op: number; dur: number | null; animT: number | null; ps: string | null }[]; __k129: number }
    w.__s129 = []
    window.addEventListener('keydown', () => (w.__k129 = performance.now()), { capture: true, once: true })
    const tick = (): void => {
      const el = document.querySelector<HTMLElement>('[data-testid="song-select"]')
      const anim = el?.getAnimations().find((a) => (a.effect as KeyframeEffect | null)?.target === el) ?? null
      w.__s129.push({
        t: performance.now(),
        op: el ? Number(getComputedStyle(el).opacity) : -1,
        dur: anim ? Number(anim.effect!.getTiming().duration) : null,
        animT: anim ? Number(anim.currentTime) : null,
        ps: anim ? anim.playState : null,
      })
      if (w.__s129.length < 60) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await page.keyboard.press('Escape')
  await settleResume(page)
  const { samples, keyAt } = await page.evaluate(() => {
    const w = window as unknown as { __s129: { t: number; op: number; dur: number | null; animT: number | null; ps: string | null }[]; __k129: number }
    return { samples: w.__s129, keyAt: w.__k129 }
  })
  // 只取正在跑的那一段（恢复淡入）；挂起时那段淡出走完后停在 0（`fill: forwards`，playState 为 finished），不算。
  const fading = samples.filter((s) => s.t >= keyAt && s.ps === 'running' && s.animT !== null && s.dur === 300 && s.op < 0.999)
  test.info().annotations.push({ type: '129-resume-fade', description: JSON.stringify(fading.slice(0, 12)) })
  expect(fading.length, `恢复淡入的帧（${JSON.stringify(samples.filter((s) => s.t >= keyAt).slice(0, 8))}）`).toBeGreaterThanOrEqual(2)
  // 曲线：从挂起时的不透明度（0）起，OutQuint（`SongSelect.cs:675` `FadeIn(fade_duration, Easing.OutQuint)`）。
  for (const s of fading) {
    const x = Math.min(1, s.animT! / 300)
    expect(Math.abs(s.op - (1 - (1 - x) ** 5)), `动画时间 ${s.animT!.toFixed(1)} ms 不透明度 ${s.op}`).toBeLessThan(0.04)
  }

  const root = page.getByTestId('song-select')
  await expect(root).toHaveAttribute('data-instance-id', 'probe-129r')
  await expect(root).toHaveAttribute('data-global-diff-key', keyBefore ?? '')
  expect(await page.getByTestId('search-input').inputValue(), '结算页上打的字没进选歌页的搜索框').toBe('')
  expect(errors).toEqual([])
})

test('挂起的选歌页不拖慢游玩：120 帧的帧间隔 p95 与把它整个移出渲染（display: none）相比不恶化超过 1 ms', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await selectDifficulty(page, { set: TARGET.title, version: TARGET.version })
  await difficultyRow(page, TARGET.version).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(1000) // 选歌页的退场淡出（300 ms）与过渡屏退场走完

  // 成对交替量，同一局、同一负载：A = 照产品（选歌页挂起），B = 测试把它 display: none（不算样式、不排版、不画，近似「没挂」）。
  const setBaseline = (on: boolean) =>
    page.evaluate((hide) => {
      const el = document.querySelector<HTMLElement>('[data-testid="song-select"]')
      if (el) el.style.display = hide ? 'none' : ''
    }, on)
  const a: number[] = []
  const b: number[] = []
  for (let round = 0; round < 2; round++) {
    await setBaseline(false)
    a.push(...(await sampleFrameIntervals(page, 120)))
    await setBaseline(true)
    b.push(...(await sampleFrameIntervals(page, 120)))
  }
  await setBaseline(false)
  const result = { suspendedP95: p95(a), baselineP95: p95(b), suspendedMax: Math.max(...a), baselineMax: Math.max(...b) }
  test.info().annotations.push({ type: '129-frame-p95', description: JSON.stringify(result) })
  await expect(page.getByTestId('song-select'), '游玩期间选歌页挂着（挂起），不是卸载了').toHaveAttribute('data-suspended', 'true')
  expect(result.suspendedP95 - result.baselineP95, JSON.stringify(result)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})
