// 42 号票第二段：确认框的键盘路径、危险钮的按住曲线、指针与焦点、inert、层叠、设置页与排行榜的删除入口。
// 裁定见 `.scratch/rebuild/issues/42-safety-prompts.md`「裁定（2026-10-22）」与「第一段审查」的「第二段要改的」。
// 每条用例的标题里点名它守的是哪条裁定。拔线（M1–M9）在 `.tmp/42-m*-mut/` 的副本里做，工作树源码不为变异而改。
//
// 帧长：本次运行页内 rAF 间隔的中位数（`measureFrameMs`），写进 annotation `frame-ms`。阈值都从它推，16.7 ms 与 31.3 ms 都不写死。
// 进度曲线：不读屏幕像素，改用 MutationObserver 记下进度条每次被写入的时刻与百分比（`installRecorder`）。写入时刻与
// 组件 rAF 里的 `performance.now()` 只差微秒，所以可以把每次写入和模型曲线逐点对。
//
// 命中测试跳过 inert 子树，确认框打开时 `#app` 是 inert 的：问层叠顺序时临时撤掉它（`topmostAt`），问完原样恢复（同 05b 的探针）。

import { expect, test, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { importSkinFileInSettings, importSkinFileInSettingsNoSwitch } from './helpers/skinImport'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { activeTestId, songSelectWithLibrary } from './helpers/songSelect43l'
import { DEFAULT_FIXTURE, loaderOsz, openLibraryWith, reloadAndSelectFirst, seedReplayScore } from './helpers/loader16b'
import { buildManageFixtureOsk, currentSkinOption } from './helpers/skin39c-manage'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { deleteSetViaMenu } from './helpers/panelMenu293'

test.setTimeout(120_000)

const DIALOG = '[data-testid="confirm-dialog"]'
const DANGER_ID = 'confirm-dialog-confirm'
const CANCEL_ID = 'confirm-dialog-cancel'

// ---------------------------------------------------------------------------------------------
// 录音机（页内）
// ---------------------------------------------------------------------------------------------

interface Recorder {
  downs: number[]
  ups: number[]
  enters: number[]
  leaves: number[]
  /** 进度条宽度每次被写入：[写入时的 performance.now()，百分比]。 */
  bar: Array<[number, number]>
  /** 每帧 rAF 的时间戳（测帧长）。 */
  frames: number[]
}

/** 装录音机：危险钮的指针事件、进度条写入、rAF 时间戳。在确认框打开之后调用。 */
async function installRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const rec: Recorder = { downs: [], ups: [], enters: [], leaves: [], bar: [], frames: [] }
    ;(window as unknown as { __ow42: Recorder }).__ow42 = rec
    const onDanger = (target: EventTarget | null): boolean =>
      target instanceof Element && target.closest('[data-testid="confirm-dialog-confirm"]') !== null
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button === 0 && onDanger(e.target)) rec.downs.push(performance.now())
      },
      true,
    )
    window.addEventListener(
      'pointerup',
      () => {
        if (rec.downs.length > rec.ups.length) rec.ups.push(performance.now())
      },
      true,
    )
    // 只认危险钮本身：子元素（标签、进度条）上的 enter/leave 也会对危险钮派发，不算「移入 / 移出按钮」。
    const isDangerButton = (target: EventTarget | null): boolean =>
      target instanceof Element && target.matches('[data-testid="confirm-dialog-confirm"]')
    document.addEventListener(
      'pointerenter',
      (e) => {
        if (isDangerButton(e.target)) rec.enters.push(performance.now())
      },
      true,
    )
    document.addEventListener(
      'pointerleave',
      (e) => {
        if (isDangerButton(e.target)) rec.leaves.push(performance.now())
      },
      true,
    )
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target
        if (el instanceof HTMLElement && el.classList.contains('progress') && onDanger(el)) {
          rec.bar.push([performance.now(), parseFloat(el.style.width) || 0])
        }
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'] })
    const tick = (t: number): void => {
      rec.frames.push(t)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function readRecorder(page: Page): Promise<Recorder> {
  return page.evaluate(() => (window as unknown as { __ow42: Recorder }).__ow42)
}

/** 页内 rAF 间隔的中位数（ms）。 */
async function measureFrameMs(page: Page): Promise<number> {
  await page.waitForFunction(() => ((window as unknown as { __ow42?: Recorder }).__ow42?.frames.length ?? 0) >= 60)
  return page.evaluate(() => {
    const f = (window as unknown as { __ow42: Recorder }).__ow42.frames.slice(-60)
    const gaps: number[] = []
    for (let i = 1; i < f.length; i++) gaps.push(f[i]! - f[i - 1]!)
    gaps.sort((a, b) => a - b)
    return gaps[Math.floor(gaps.length / 2)]!
  })
}

// 模型曲线（单位：比例 0..1；与 `src/scores/holdToConfirm.ts` 同一式，单测 `holdToConfirm.test.mts` 已逐点核过）。
/** `Easing.Out`：1 − (1 − t)²，t ∈ [0, 1]。 */
const outCurve = (t: number): number => 1 - (1 - Math.min(Math.max(t, 0), 1)) ** 2
/**
 * 松开之后的回落（16d 起照官方 `AbortConfirm`，`HoldToConfirmContainer.cs:103-114`）：先停住 200 ms（`.Delay(200)`），再 200 ms `Easing.InSine` 回到 0：
 * p0 · cos(π/2 · (dt − 200)/200)。`dt` 是松开以来的毫秒数（不是比例）。
 */
const RELEASE_PAUSE_MS = 200
const FALL_MS = 200
const fallCurve = (p0: number, dtMs: number): number => p0 * Math.cos((Math.PI / 2) * Math.min(Math.max((dtMs - RELEASE_PAUSE_MS) / FALL_MS, 0), 1))

/** 每次写入都落在模型曲线上（±tol 个百分点）。返回第一条不符的描述，全符合返回 null。 */
function firstOffCurve(writes: Array<[number, number]>, model: (t: number) => number, tol = 3): string | null {
  for (const [t, p] of writes) {
    const want = model(t) * 100
    if (Math.abs(p - want) > tol) return `t=${t.toFixed(1)} ms 实际 ${p.toFixed(2)}%，模型 ${want.toFixed(2)}%`
  }
  return null
}

async function centerOf(loc: Locator): Promise<{ x: number; y: number }> {
  const box = await loc.boundingBox()
  if (!box) throw new Error('没有 bounding box')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 按钮的焦点环读数（`getComputedStyle`）。样式为 none 时宽度记 0：Chromium 对 none 的 outline-width 仍报 3px（medium），不能拿它判断。 */
async function ringOf(loc: Locator): Promise<{ style: string; width: number }> {
  return loc.evaluate((el) => {
    const s = getComputedStyle(el)
    return { style: s.outlineStyle, width: s.outlineStyle === 'none' ? 0 : parseFloat(s.outlineWidth) }
  })
}

/** 返回 `selector` 中心点最上层的元素描述。命中测试跳过 inert 子树，而确认框打开时 inert 可能落在 `#app` 本身，
 *  也可能落在它的兄弟上（`ConfirmDialog` 的 `inertOutside` 从遮罩往上逐层设，遮罩挂 body 时只有 `#app`；挂回屏内时工具栏自己会被设）。
 *  所以问层叠顺序时要把页面上**所有** inert 临时撤掉，问完逐个原样恢复。只撤 `#app` 会让拔线 M5（遮罩困在屏内）也读出「框在最上层」，
 *  测不出回归（2026-10-23 诊断：`.tmp/42-tmp/diag-m5.log`）。 */
async function topmostAt(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const target = document.querySelector(sel)
    if (!target) throw new Error(`${sel} 不在 DOM 里`)
    const lifted = [...document.querySelectorAll('[inert]')]
    const values = lifted.map((el) => el.getAttribute('inert') ?? '')
    for (const el of lifted) el.removeAttribute('inert')
    try {
      const r = target.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (!hit) return '(none)'
      if (hit.closest('[data-testid="confirm-dialog"]')) return 'confirm-dialog'
      return `${hit.tagName.toLowerCase()}[${hit.getAttribute('data-testid') ?? hit.className}]`
    } finally {
      lifted.forEach((el, i) => el.setAttribute('inert', values[i]!))
    }
  }, selector)
}

async function appInert(page: Page): Promise<boolean> {
  return page.evaluate(() => document.getElementById('app')?.hasAttribute('inert') ?? false)
}

// ---------------------------------------------------------------------------------------------
// 进入各个删除入口
// ---------------------------------------------------------------------------------------------

/** 选歌页已有三份谱面（`songSelectWithLibrary`）。选中第一份，Shift+Delete 开删除谱面集的框；焦点落在取消钮上。 */
async function selectAndOpenDeleteByKeyboard(page: Page): Promise<void> {
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.keyboard.press('Shift+Delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId(CANCEL_ID), '焦点在取消钮上（43l 初始焦点）').toBeFocused()
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
}

/** 设置页导入一份夹具皮肤（39c 的 `.osk`）。返回时设置页开着，「删除」钮可点。
 *  39l 之后「删除」钮一直在、只是内置皮肤下禁用（官方 `SkinSection.cs:232`：`Enabled = !Protected`），所以「钮可见」不再说明导入完成；
 *  导入完成的信号是钮变成可点（当前选中换成了刚导入的这套）。 */
async function settingsWithSkin(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await importSkinFileInSettings(page, buildManageFixtureOsk(), 'fixture-42.osk')
  await expect(page.getByTestId('settings-skin-restore-default')).toBeEnabled()
}

/** 排行榜里有一条成绩（写进库，不真打一局）。切到排行榜标签，返回时排行榜里列着这一条。 */
async function rankingWithOneScore(page: Page): Promise<void> {
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await seedReplayScore(page, [])
  await reloadAndSelectFirst(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })
}

// ---------------------------------------------------------------------------------------------
// 键盘（D184、D231；裁定「本仓照做的」1–3 条与「偏离官方的一处」）
// ---------------------------------------------------------------------------------------------

test('D184 数字键 1 = 危险钮，立即删除谱面集（裁定「本仓照做的」1、3；D231 键盘路径）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Digit1')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set'), '数字键 1 删掉了一份谱面集').toHaveCount(2)
  // 194：框一按就收、焦点随即回到搜索框，数字键自己的字符不能跟过去（不吃默认动作时，`1` 会落进搜索框、把列表筛成一份）。
  await expect(page.getByTestId('search-input'), '数字键只确认，不往搜索框里打字').toHaveValue('')
  expect(errors).toEqual([])
})

test('D184 小键盘数字键 2 = 取消，框关掉、谱面集还在（裁定「本仓照做的」1）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Numpad2')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set'), '取消，谱面集还在').toHaveCount(3)
  expect(errors).toEqual([])
})

test('D184 焦点在取消钮上按 Enter = 取消（裁定「偏离官方的一处」：焦点在按钮上时 Enter 由那颗按钮处理）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('D184/D231 Tab 到危险钮按 Enter 立即删除；另开一次，Tab 到危险钮按 Space 同样（裁定「本仓照做的」3）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Tab')
  await expect(page.getByTestId(DANGER_ID)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('beatmap-set'), 'Enter 立即删除').toHaveCount(2)

  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Tab')
  await expect(page.getByTestId(DANGER_ID)).toBeFocused()
  await page.keyboard.press(' ')
  await expect(page.getByTestId('beatmap-set'), 'Space 立即删除').toHaveCount(1)
  expect(errors).toEqual([])
})

test('D184 焦点在框的容器上（点中框内空白）按 Enter 确认（裁定「本仓照做的」1）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  const box = await page.locator(`${DIALOG} .dialog`).boundingBox()
  if (!box) throw new Error('确认框没有 bounding box')
  await page.mouse.click(box.x + box.width / 2, box.y + 10) // 上方内边距：框的容器，不是按钮
  await expect(page.locator(`${DIALOG} .dialog`), '容器获得焦点').toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('beatmap-set'), '容器上的 Enter 确认').toHaveCount(2)
  expect(errors).toEqual([])
})

test('D184 按键重复只确认一次：同一任务里连发两次 keydown，第二次 repeat=true，通知只有一条（裁定「本仓照做的」1）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await settingsWithSkin(page)
  await page.getByTestId('settings-skin-restore-default').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId(CANCEL_ID), '焦点在框里，派发的按键才落得到框上').toBeFocused()
  // 造 repeat：`keyboard.down` 对已按下的键会发 autoRepeat，但第一次按下会关掉框（删除是同步的），第二次就落不到框上。
  // 这里在同一个任务里派两次 keydown：框还挂着（Svelte 的刷新在任务结束后），第二次带 repeat。
  // 计数器挂在 document 捕获阶段：确认第二次确实到了框的键盘处理（repeat 计数为 1）。
  const repeats = await page.evaluate(() => {
    let count = 0
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.repeat) count++
      },
      true,
    )
    const target = document.activeElement ?? document.body
    for (const repeat of [false, true]) {
      target.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1', repeat, bubbles: true, cancelable: true }))
    }
    return count
  })
  expect(repeats, '第二次 keydown 确实带 repeat').toBe(1)
  await expect(currentSkinOption(page)).toHaveText('内置默认外观')
  await page.waitForTimeout(300)
  await expect(page.getByTestId('notification-item').filter({ hasText: '已恢复默认外观' }), '只确认一次：只推了一条「已恢复默认外观」').toHaveCount(1)
  expect(errors).toEqual([])
})

test('Esc 取消（裁定「本仓照做的」，43l 既有）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('焦点循环：Tab、Shift+Tab 各 5 次，焦点始终在框内两颗按钮之间（裁定「焦点」Tab 循环）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  const forward: string[] = []
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab')
    forward.push((await activeTestId(page)) ?? '')
  }
  expect(forward, 'Tab 从取消钮起：危险钮、取消钮交替').toEqual([DANGER_ID, CANCEL_ID, DANGER_ID, CANCEL_ID, DANGER_ID])
  const backward: string[] = []
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Shift+Tab')
    backward.push((await activeTestId(page)) ?? '')
  }
  expect(backward, 'Shift+Tab 从危险钮起：取消钮、危险钮交替').toEqual([CANCEL_ID, DANGER_ID, CANCEL_ID, DANGER_ID, CANCEL_ID])
  await expect(page.getByTestId('confirm-dialog'), '循环期间框没关').toBeVisible()
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('D231 清空本地成绩纯键盘完成：页脚 Options 按 Enter 打开，Tab 到「清空本地成绩」按 Enter，数字键 1 确认，成绩没了', async ({ page }) => {
  const errors = collectPageErrors(page)
  await rankingWithOneScore(page)
  // 清空入口是 Options 弹层与难度面板右键菜单（官方 `SoloSongSelect.cs:88-91`）。
  await page.getByTestId('footer-options').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('options-clear-scores')).toBeVisible()
  for (let i = 0; i < 20 && (await activeTestId(page)) !== 'options-clear-scores'; i++) await page.keyboard.press('Tab')
  await expect(page.getByTestId('options-clear-scores'), 'Tab 走得到「清空本地成绩」').toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId(CANCEL_ID), '焦点在取消钮上').toBeFocused()
  await page.keyboard.press('Digit1')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('score-empty'), '成绩没了').toBeVisible()
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 指针：按住曲线（裁定「按住的进度照官方」与第 1 条修改）
// ---------------------------------------------------------------------------------------------

test('按住（裁定「按住的进度照官方」）：按住不到 500 − 2 帧松开不确认；松开后先停住 200 ms，再 200 ms 内回到 0，曲线 Easing.InSine；松开后焦点不在危险钮上（第 1 条修改；16d 补停住）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await installRecorder(page)
  const f = await measureFrameMs(page)
  test.info().annotations.push({ type: 'frame-ms', description: f.toFixed(2) })

  // 47f：前提是「实测按住落在 [500 − 4f, 500 − 2f) 内」，而实测按住 = 等待 + 本机此刻 down → up 的额外延迟（CDP 往返加输入事件按帧派发），
  // 额外延迟随机器与负载变（2026-11-14 本机 --gpu 实测：无负载 3–35 ms，16 个忙等进程 13–121 ms；33 段 B 报过 120–360 ms，那一次今天没有复现），所以不能用固定目标一次赌中
  // （原写法目标 500 − 5f、只按一次；一旦额外延迟大到按住超过 500 ms，框就确认、谱面集被删，同一轮无法补救）。
  // 做法照本文件「移出再移回」那条（02k 段 B）：
  //   · 起手前先点按 3 次（等待 0，按住只有额外延迟那么久，远不到 500 ms，不会确认），取中位数当此刻的额外延迟；
  //   · 每轮等待 = 瞄准点 − 额外延迟；每轮按完读实际按住时长，把「按住 − 等待」并进额外延迟的样本，下一轮按新的中位数起手；
  //   · 实测按住在 [下限, 上限) 内才判被测性质；不在的一轮作废：太短或太长但没确认，等进度回落后换一轮；已经确认（框关了、谱面集少了一份），先重建库和确认框再换一轮；
  //   · 最多 HOLD_MAX_ROUNDS 轮，用尽才红（消息里带每轮的读数）；作废轮与探测的读数写进 annotation `47f-hold-attempts`。
  // 上限 500 − 2f 是原前提（按住到 500 ms 才确认，再留 2 帧给输入派发与重绘）。下限 500 − 4f：落在阈值之下 2–4 帧（原目标 500 − 5f 的位置在这个窗口下方约一帧），用例仍在阈值附近判「不到阈值不确认」。
  // 窗口随 f 走：负载下 rAF 变慢（16 个忙等进程时 f ≈ 94 ms），窗口退到 [125, 312) ms，离阈值远了；这是「500 − 2f」这条前提本身的性质，不是本轮引入的。
  const HOLD_MAX_ROUNDS = 6
  const holdLow = 500 - 4 * f
  const holdHigh = 500 - 2 * f
  const aim = (holdLow + holdHigh) / 2 // 窗口正中，两侧各留 1 帧给额外延迟的抖动
  const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
  /** 按一次危险钮：点按住 `waitMs` 再松开，返回本轮起点与页内记录的按下 / 松开时刻。 */
  const press = async (waitMs: number): Promise<{ t0: number; down: number; up: number }> => {
    const { x, y } = await centerOf(page.getByTestId(DANGER_ID))
    await page.mouse.move(x, y)
    const t0 = await page.evaluate(() => performance.now())
    await page.mouse.down()
    await page.waitForTimeout(waitMs)
    await page.mouse.up()
    await page.waitForTimeout(650) // 停住 200 + 回落 200 + 余量：下一轮从 0 起
    const all = await readRecorder(page)
    return { t0, down: all.downs.filter((t) => t >= t0).at(-1)!, up: all.ups.filter((t) => t >= t0).at(-1)! }
  }
  const probeHolds: number[] = []
  for (let i = 0; i < 3; i++) {
    const r = await press(0)
    probeHolds.push(r.up - r.down)
  }
  const extras = [...probeHolds]
  const attempts: Array<{ round: number; wait: number; extra: number; hold: number; verdict: string }> = []
  let kept: { t0: number; down: number; up: number; wait: number } | null = null
  for (let round = 1; round <= HOLD_MAX_ROUNDS && kept === null; round++) {
    const extra = median(extras)
    const wait = Math.max(0, Math.round(aim - extra))
    const r = await press(wait)
    const hold = r.up - r.down
    extras.push(hold - wait)
    const reading = await readRecorder(page)
    const confirmed = reading.bar.some(([t, p]) => t >= r.t0 && p >= 100) || (await page.getByTestId('confirm-dialog').count()) === 0
    const verdict = confirmed ? 'void-confirmed' : hold < holdLow ? 'void-short' : hold >= holdHigh ? 'void-long' : 'valid'
    attempts.push({ round, wait, extra: Math.round(extra * 10) / 10, hold: Math.round(hold * 10) / 10, verdict })
    if (verdict === 'valid') kept = { ...r, wait }
    else if (confirmed) {
      // 已经确认：谱面集少了一份、框关了。重建库和确认框，再换一轮（页面重载，录音机重装）。
      await songSelectWithLibrary(page)
      await selectAndOpenDeleteByKeyboard(page)
      await installRecorder(page)
    }
  }
  test.info().annotations.push({
    type: '47f-hold-attempts',
    description: JSON.stringify({ frameMs: Math.round(f * 100) / 100, low: Math.round(holdLow * 10) / 10, high: Math.round(holdHigh * 10) / 10, aim: Math.round(aim * 10) / 10, probeHolds: probeHolds.map((h) => Math.round(h * 10) / 10), attempts }),
  })
  expect(kept, `前提：连续 ${HOLD_MAX_ROUNDS} 轮都没有按出落在 [${holdLow.toFixed(1)}, ${holdHigh.toFixed(1)}) ms 的实测按住（${JSON.stringify(attempts)}）`).not.toBeNull()
  const { t0, down, up, wait: target } = kept!
  // 只看被保留的这一轮：t0（本轮起手）之后的 pointer 事件与进度条写入（之前的探测与作废轮的写入不算）
  const recAll = await readRecorder(page)
  const rec: Recorder = {
    ...recAll,
    downs: recAll.downs.filter((t) => t >= t0),
    ups: recAll.ups.filter((t) => t >= t0),
    enters: recAll.enters.filter((t) => t >= t0),
    leaves: recAll.leaves.filter((t) => t >= t0),
    bar: recAll.bar.filter(([t]) => t >= t0),
  }
  const hold = up - down
  test.info().annotations.push({ type: 'hold-ms', description: `${hold.toFixed(1)} (short, wait ${target}, frame ${f.toFixed(2)})` })
  expect(hold, `前提：实测按住 ${hold.toFixed(1)} ms，要 < 500 − 2f = ${(500 - 2 * f).toFixed(1)} ms`).toBeLessThan(500 - 2 * f)
  expect(rec.bar.some(([, p]) => p >= 100), '不到阈值松开：进度从未写到 100%').toBe(false)
  await expect(page.getByTestId('confirm-dialog'), '没有确认：框还开着').toBeVisible()
  await expect(page.getByTestId('beatmap-set'), '没有删除').toHaveCount(3)

  // 按住期间：Easing.Out，从 0 起，500 ms
  expect(
    firstOffCurve(
      rec.bar.filter(([t]) => t >= down && t <= up),
      (t) => outCurve((t - down) / 500),
    ),
    '按住期间进度是 Easing.Out（从 0 起、500 ms）',
  ).toBeNull()
  // 松开后：先停住 200 ms（进度不动），再从 up 时的进度按 Easing.InSine 回落 200 ms（官方 `AbortConfirm`：`.Delay(200)` 再 `FadeTo(0, 200, InSine)`）
  const pUp = outCurve((up - down) / 500)
  const fall = rec.bar.filter(([t]) => t >= up)
  expect(
    firstOffCurve(fall, (t) => fallCurve(pUp, t - up)),
    '松开后先停住 200 ms、再 200 ms Easing.InSine 回落',
  ).toBeNull()
  const heldWrites = fall.filter(([t]) => t - up < RELEASE_PAUSE_MS - 2 * f)
  expect(
    heldWrites.every(([, p]) => Math.abs(p - pUp * 100) <= 3),
    `停住的 200 ms 里进度不动（停住前 ${(RELEASE_PAUSE_MS - 2 * f).toFixed(0)} ms 的写入都在松开时的 ${(pUp * 100).toFixed(1)}% 上下 3 个点内）`,
  ).toBe(true)
  const zeroAt = fall.find(([, p]) => p === 0)?.[0]
  expect(zeroAt, '松开后进度条回到 0').not.toBeUndefined()
  expect(zeroAt! - up, '松开后约 400 ms（停住 200 + 回落 200）回到 0（±2 帧）').toBeLessThanOrEqual(RELEASE_PAUSE_MS + FALL_MS + 2 * f)
  expect(zeroAt! - up, '回到 0 不早于停住的 200 ms 之后').toBeGreaterThanOrEqual(RELEASE_PAUSE_MS - 2 * f)

  expect(await activeTestId(page), '按住又松开之后，焦点不在危险钮上（第 1 条修改）').toBe(CANCEL_ID)
  expect(errors).toEqual([])
})

test('按住（裁定「按住的进度照官方」）：按住到 500 + 2 帧以上确认；进度按 Easing.Out；确认时刻在 500 ms 上下一帧之内', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await installRecorder(page)
  const f = await measureFrameMs(page)
  test.info().annotations.push({ type: 'frame-ms', description: f.toFixed(2) })
  const { x, y } = await centerOf(page.getByTestId(DANGER_ID))
  const target = Math.round(500 + 5 * f)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.waitForTimeout(target)
  await page.mouse.up()

  const rec = await readRecorder(page)
  const down = rec.downs[0]!
  const up = rec.ups[0]!
  test.info().annotations.push({ type: 'hold-ms', description: `${(up - down).toFixed(1)} (long, target ${target}, frame ${f.toFixed(2)})` })
  expect(up - down, '前提：实测按住超过 500 + 2f').toBeGreaterThan(500 + 2 * f)
  const fire = rec.bar.find(([, p]) => p >= 100)
  expect(fire, '超过阈值：进度写到 100%（确认）').toBeDefined()
  const fireAt = fire![0]
  expect(fireAt - down, '确认时刻在 500 ms 之后一帧之内').toBeGreaterThanOrEqual(500 - f)
  // 83：写进度条的是页内逐帧写入，补间在 down + 500 走满，写到 100% 的是其后的第一个写入帧，晚的上限是「这一帧与上一次写入的间隔 gFire」，不是固定 2f。
  // 掉帧时（忙等 / 远端负载）gFire 会大于 2f，固定 2f 间歇红（本机无负载 ×10 红 1、远端 ×20 红 1）。写法与下面「移出再移回」用例（02k D338）一致。
  // 官方 HoldToConfirmContainer.cs:27 的 500 ms 激活延迟是固定的；晚到的只是页内写进度条的那个渲染帧。
  const fireIdx = rec.bar.indexOf(fire!)
  const gFire = fire![0] - (fireIdx > 0 ? rec.bar[fireIdx - 1]![0] : down)
  const tolLate = Math.max(2 * f, gFire)
  test.info().annotations.push({ type: '42-hold-fire', description: JSON.stringify({ lateMs: Math.round((fireAt - down - 500) * 10) / 10, gFireMs: Math.round(gFire * 10) / 10, tolLate: Math.round(tolLate * 10) / 10 }) })
  expect(fireAt - down, `确认时刻不晚于 500 + max(2 帧, 确认那一帧与上一次写入的间隔 ${gFire.toFixed(1)}ms)`).toBeLessThanOrEqual(500 + tolLate)
  expect(
    firstOffCurve(
      rec.bar.filter(([t]) => t >= down && t <= fireAt),
      (t) => outCurve((t - down) / 500),
    ),
    '按住期间进度是 Easing.Out（线性会在中途偏 25 个百分点）',
  ).toBeNull()
  await expect(page.getByTestId('beatmap-set'), '确认之后真的删了一份谱面集').toHaveCount(2)
  expect(errors).toEqual([])
})

test('按住（裁定「按住的进度照官方」）：按着移出按钮进度回落；仍按着移回从当前进度继续——确认时刻 = 移回 + 500 × (1 − p)，早于从零重按', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await installRecorder(page)
  const f = await measureFrameMs(page)
  test.info().annotations.push({ type: 'frame-ms', description: f.toFixed(2) })
  const inside = await centerOf(page.getByTestId(DANGER_ID))
  const box = await page.locator(`${DIALOG} .dialog`).boundingBox()
  if (!box) throw new Error('确认框没有 bounding box')
  const outside = { x: box.x + box.width / 2, y: box.y + 10 } // 框的上方内边距：不在按钮上
  // 移出到移回的间隔 g 决定移回时进度条还剩多少：g ≤ 200 ms 时进度停住不动（16d 起照官方先停 200 ms），p0 = pLeave；g 更长才进入回落：p0 = pLeave × cos(π/2 × (g − 200)/200)（Easing.InSine）。g 太长，进度已经回落到 0，
  // 「从当前进度继续」就和「从零重按」分不开了——那时产品的行为（从 0 起、500 ms 走满）本来就对，是这一轮没有构造出被测的前提。
  // 后面「确认早于从零重按」要 续（D = 500 × (1 − p0)）与 从零（500）之间至少隔 2 个帧才分得开，即 D + 2f < 500，p0 > 2f / 500；「移回时进度条仍有读数」要 p0 > 5%，所以前提取 p0 > max(5%, 2f / 500)
  // （f 是本次运行页内 rAF 间隔的中位数，31 ms 时 12.5%，偶尔读到 62 ms 时 25%）。
  // g 由测试侧两次 CDP 鼠标调用决定，随负载变（02k 段 B 实测，原写法固定等 100 ms：无负载 p0 = 19.5–32.7%，8 个忙等进程 5.7–32.0%（5 次里 1 次红），16 个忙等进程 0.0–19.4%（5 次里 4 次红））。
  // 往返 rtt（本机此刻一次按钮内一像素鼠标移动的 CDP 往返）加上等待并不等于 g：16 个忙等进程下 20 轮里等待 51–73 ms、rtt 27–49 ms，g 却是 104–185 ms，
  // 多出的 ≈ 50 ms 是输入事件按帧派发（帧 31 ms）等页面侧的延迟。所以第一轮按 GAP_TARGET − rtt 起手，之后每一轮用已经读到的「g − 等待」的中位数当这台机器此刻的额外延迟：等待取 GAP_TARGET − 它。
  // 每一轮做完，从页内的 leave / enter 时刻读 g 算出 p0，够就往下判，不够就松手、等进度回落、换一轮，最多 6 轮，6 轮都不够才红。
  // 前提只看 p0 够不够，不看被测性质：作废的那一轮里被测性质的断言不评估（同 24f 开局几何的做法）。
  const GAP_TARGET_MS = 80
  const MAX_ATTEMPTS = 6
  const pMin = Math.max(0.05, (2 * f) / 500)
  const attempts02k: Array<{ attempt: number; rtt: number; wait: number; gap: number; p0: number; ok: boolean }> = []
  let kept: { rec: Recorder; down: number; leave: number; enterBack: number; t0: number } | null = null
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && kept === null; attempt++) {
    await page.mouse.move(outside.x, outside.y) // 每一轮都从按钮外起手：入口的 enter 算在本轮里
    const t0 = await page.evaluate(() => performance.now())
    const rtts: number[] = []
    await page.mouse.move(inside.x, inside.y)
    for (let i = 0; i < 3; i++) {
      const t = Date.now()
      await page.mouse.move(inside.x + 1 - (i % 2), inside.y)
      rtts.push(Date.now() - t)
    }
    const rtt = [...rtts].sort((a, b) => a - b)[1]!
    const extras = attempts02k.map((a) => a.gap - a.wait).sort((a, b) => a - b)
    const extra = extras.length > 0 ? extras[Math.floor(extras.length / 2)]! : rtt
    const wait = Math.max(0, GAP_TARGET_MS - extra)
    await page.mouse.move(inside.x, inside.y)
    await page.mouse.down()
    await page.waitForTimeout(150)
    // 单步移动：`steps` 每一步都是一次 CDP 往返，会把「移出到移回」拉长。
    await page.mouse.move(outside.x, outside.y) // 移出（仍按着）
    await page.waitForTimeout(wait)
    await page.mouse.move(inside.x, inside.y) // 移回（仍按着）
    const mid = await readRecorder(page)
    const down = mid.downs.filter((t) => t >= t0).at(-1)!
    const leave = mid.leaves.filter((t) => t >= down).at(0)!
    const enterBack = mid.enters.filter((t) => t >= leave).at(0)!
    const p0 = fallCurve(outCurve((leave - down) / 500), enterBack - leave)
    const ok = p0 > pMin
    attempts02k.push({ attempt, rtt, wait, gap: Math.round(enterBack - leave), p0: Math.round(p0 * 1000) / 10, ok })
    if (ok) {
      await page.waitForTimeout(700)
      await page.mouse.up()
      kept = { rec: await readRecorder(page), down, leave, enterBack, t0 }
    } else {
      await page.mouse.up()
      await page.waitForTimeout(650) // 进度停住 200 + 回落 200 到 0、框仍开着（本轮没有按满 500 ms）
    }
  }
  test.info().annotations.push({ type: '02k-hold-attempts', description: JSON.stringify({ pMinPct: Math.round(pMin * 1000) / 10, attempts: attempts02k }) })
  expect(kept, `前提：移回时进度条还剩 > ${(pMin * 100).toFixed(1)}%——连续 ${MAX_ATTEMPTS} 轮都没有构造出（${JSON.stringify(attempts02k)}）`).not.toBeNull()
  const { rec: recAll, down, leave, enterBack, t0 } = kept!
  // 只看被保留的这一轮：t0（本轮起手）之后的 pointer 事件与进度条写入。
  // 118：确认之后框走 500 ms PopOut（整层 inert、缩到 0.7），按钮从指针底下撤走时浏览器补发一次 leave——那不是「移出」，只数确认（进度写到 100%）之前的。
  const confirmedAt = recAll.bar.find(([t, p]) => t >= enterBack && p >= 100)?.[0] ?? Number.POSITIVE_INFINITY
  const rec: Recorder = {
    ...recAll,
    downs: recAll.downs.filter((t) => t >= t0),
    ups: recAll.ups.filter((t) => t >= t0),
    enters: recAll.enters.filter((t) => t >= t0 && t <= confirmedAt),
    leaves: recAll.leaves.filter((t) => t >= t0 && t <= confirmedAt),
    bar: recAll.bar.filter(([t]) => t >= t0),
  }
  expect(rec.leaves.length, '移出按钮一次').toBe(1)
  expect(rec.enters.length, '移回按钮一次（入口 + 移回；按钮内一像素的往返探测只是 pointermove，不产生 enter）').toBe(2)
  expect(enterBack).toBeGreaterThan(leave)

  // 按住到移出：Easing.Out
  const pLeave = outCurve((leave - down) / 500)
  expect(
    firstOffCurve(
      rec.bar.filter(([t]) => t >= down && t <= leave),
      (t) => outCurve((t - down) / 500),
    ),
    '移出之前按住曲线是 Easing.Out',
  ).toBeNull()
  // 移出：先停住 200 ms，再从 pLeave 按 Easing.InSine 回落 200 ms，中途是 enterBack 之前的那段
  expect(
    firstOffCurve(
      rec.bar.filter(([t]) => t >= leave && t <= enterBack),
      (t) => fallCurve(pLeave, t - leave),
    ),
    '移出后先停住 200 ms、再 Easing.InSine 回落',
  ).toBeNull()
  // 移回：从当前进度继续（p0 = 停住 / 回落到移回时刻的值），Easing.Out，时长 500 × (1 − p0)
  const p0 = fallCurve(pLeave, enterBack - leave)
  const D = 500 * (1 - p0)
  test.info().annotations.push({ type: 'resume', description: `p0=${(p0 * 100).toFixed(1)}% D=${D.toFixed(1)}ms` })
  expect(p0 * 100, '移回时进度条仍有读数（不是从零重按）').toBeGreaterThan(5)
  const back = rec.bar.filter(([t]) => t >= enterBack)
  expect(
    firstOffCurve(back, (t) => p0 + (1 - p0) * outCurve((t - enterBack) / D)),
    '移回之后从 p0 起按 Easing.Out 走，时长 500 × (1 − p0)',
  ).toBeNull()
  const fire = back.find(([, p]) => p >= 100)
  expect(fire, '按住仍在，到点确认').toBeDefined()
  // 02k 段 B（D338）：进度写入是逐帧的，补间在 T = 移回 + D 走满，写到 100% 的是 T 之后的第一帧，所以 0 ≤ 确认 − T < 这一帧与上一帧的间隔 g。
  // 原来的容差是 ±2 个标称帧（2f）；16 个忙等进程下帧会掉（rAF 间隔中位 31 ms，偶尔 62–94 ms），实测一次 g ≥ 64 ms，确认 − T = 63.8 ms > 62.8 = 2f 而红。
  // 所以晚的一侧取 max(2f, g)（g 取本次运行里确认那一帧与上一次写入的实测间隔，≥ 2f 时才大于原容差），早的一侧仍是 2f。
  const fireIdx = back.indexOf(fire!)
  const gFire = fire![0] - (fireIdx > 0 ? back[fireIdx - 1]![0] : enterBack)
  test.info().annotations.push({ type: '02k-fire', description: JSON.stringify({ lateMs: Math.round((fire![0] - (enterBack + D)) * 10) / 10, gFireMs: Math.round(gFire * 10) / 10, tolLate: Math.round(Math.max(2 * f, gFire) * 10) / 10 }) })
  expect(fire![0] - (enterBack + D), '确认时刻不早于 移回 + 500 × (1 − p0) 超过 2 帧').toBeGreaterThanOrEqual(-2 * f)
  expect(fire![0] - (enterBack + D), `确认时刻 = 移回 + 500 × (1 − p0)：晚的一侧至多 max(2 帧, 确认那一帧与上一次写入的间隔 ${gFire.toFixed(1)}ms)`).toBeLessThanOrEqual(Math.max(2 * f, gFire))
  // 「早于从零重按」：从零重按的补间时长 500 ms，写到 100% 的至少在移回之后 500 ms（同一帧量化），所以这一条的界就是 500 ms 本身。
  // 原来的界 500 − 2f 把「确认晚到至多 2 帧」预先扣在了里面；晚的一侧现在按实测的帧间隔放，这里改取 500 本身，两个假设（续 vs 从零）之间至少 2 帧的间隔由上面循环里的前提（D + 2f < 500）保证。
  expect(fire![0] - enterBack, '确认早于「从零重按」的 500 ms').toBeLessThan(500)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 焦点与 inert（裁定「焦点」与 D190）
// ---------------------------------------------------------------------------------------------

test('焦点与 inert（裁定「焦点」）：框开着时 #app 带 inert，关掉后撤掉；原本就 inert 的元素关掉后照旧', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  expect(await appInert(page), '框开着：#app 带 inert').toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  expect(await appInert(page), '框关掉：撤掉自己设的 inert').toBe(false)

  // 原本就 inert 的（裁定：「本来就 inert 的不动」）。页脚浮层开着时的 `.ss-body` 在产品里走不到：页脚面板开着时
  // `handleLibraryHotkey` 不开删除框，而面板的删除钮先关面板再开框，两者都不会让框在 `.ss-body` 还 inert 时打开。
  // 所以这里用一个 body 级探针，在框打开之前就带 inert。
  await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.id = 'ow42-inert-probe'
    probe.setAttribute('inert', '')
    document.body.append(probe)
  })
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  expect(await page.evaluate(() => document.getElementById('ow42-inert-probe')?.hasAttribute('inert')), '原本就 inert 的元素关掉后照旧').toBe(true)
  expect(await appInert(page)).toBe(false)
  await page.evaluate(() => document.getElementById('ow42-inert-probe')?.remove())
  expect(errors).toEqual([])
})

test('焦点（裁定「焦点」）：选歌页确认框关掉后焦点回到搜索框，键入的字符进了搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect.poll(() => activeTestId(page), '关掉后焦点回搜索框（选歌页的 returnFocus）').toBe('search-input')
  await page.keyboard.type('zq')
  await expect(page.getByTestId('search-input')).toHaveValue('zq')
  expect(errors).toEqual([])
})

test('D190：键盘获得焦点的按钮读得到 2px 环；鼠标按下的不读；鼠标触发打开时取消钮不带环', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  // (a) 鼠标触发：集合面板右键菜单里点「删除」（293）。框开了，焦点在取消钮上，但不是键盘焦点，不画环（票面「D190」：鼠标触发时不出现环）。
  await deleteSetViaMenu(page, page.getByTestId('beatmap-set'))
  await expect(page.getByTestId(CANCEL_ID)).toBeFocused()
  expect(await ringOf(page.getByTestId(CANCEL_ID)), '鼠标触发打开：取消钮无环').toEqual({ style: 'none', width: 0 })

  // (b) 键盘：Tab 到危险钮，Shift+Tab 回取消钮，两颗都读得到 2px 环
  await page.keyboard.press('Tab')
  await expect(page.getByTestId(DANGER_ID)).toBeFocused()
  expect(await ringOf(page.getByTestId(DANGER_ID)), '键盘获得焦点的危险钮：2px 环').toEqual({ style: 'solid', width: 2 })
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByTestId(CANCEL_ID)).toBeFocused()
  expect(await ringOf(page.getByTestId(CANCEL_ID)), '键盘获得焦点的取消钮：2px 环').toEqual({ style: 'solid', width: 2 })

  // (c) 鼠标快按危险钮（不到 500 ms）：焦点不动（第 1 条修改），危险钮不带环
  const c = await centerOf(page.getByTestId(DANGER_ID))
  await page.mouse.move(c.x, c.y)
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByTestId(CANCEL_ID), '鼠标按下危险钮不移动焦点').toBeFocused()
  expect(await ringOf(page.getByTestId(DANGER_ID)), '鼠标按下的危险钮：读不到环').toEqual({ style: 'none', width: 0 })
  expect(errors).toEqual([])
})

test('焦点（第 4 条修改）：设置页取消后回到「删除」钮；按住确认删除后焦点落到皮肤导入的控件', async ({ page }) => {
  const errors = collectPageErrors(page)
  await settingsWithSkin(page)
  await page.getByTestId('settings-skin-restore-default').click()
  await page.getByTestId(CANCEL_ID).click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect.poll(() => activeTestId(page), '取消：「删除」钮还在，回到它').toBe('settings-skin-restore-default')

  await page.getByTestId('settings-skin-restore-default').click()
  await waitForConfirmDialogSettled(page) // 118：PopIn 750 ms 期间按钮在动，按着会被动移出按钮
  await page.getByTestId(DANGER_ID).click({ delay: 650 })
  // 删完回到内置皮肤：「删除」钮还在版面里但禁用（官方 `SkinSection.cs:232`，内置皮肤 Protected；删除之后 `SetDefault()`，`:256`），不再是「随皮肤消失」。
  await expect(page.getByTestId('settings-skin-restore-default'), '确认：回到内置皮肤，「删除」钮禁用').toBeDisabled()
  await expect.poll(() => activeTestId(page), '确认：焦点交给皮肤导入的控件').toBe('settings-skin-import-button')
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 层叠（第 2 条修改）
// ---------------------------------------------------------------------------------------------

test('层叠（第 2 条修改）：设置页打开删除皮肤的框，工具栏与通知层所在的位置最上层是框的遮罩或它的后代', async ({ page }) => {
  const errors = collectPageErrors(page)
  await settingsWithSkin(page)
  // `settingsWithSkin` 点了完成卡切换，卡随之关掉；再导入一次同样的皮肤（复用，不切换），留一张卡在屏上。
  await importSkinFileInSettingsNoSwitch(page, buildManageFixtureOsk(), 'fixture-42.osk')
  // 导入皮肤时推过一条通知；先确认它在屏上，再开框。
  await expect(page.getByTestId('notification-item').first(), '前提：屏上有一条通知').toBeVisible()
  await page.getByTestId('settings-skin-restore-default').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  expect(await topmostAt(page, '[data-testid="toolbar-home"]'), '工具栏「主菜单」中心点').toBe('confirm-dialog')
  expect(await topmostAt(page, '[data-testid="notification-item"]'), '通知层所在的位置').toBe('confirm-dialog')
  await page.getByTestId(CANCEL_ID).click()
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 设置页的「删除」入口（第 3 条修改；B5）
// ---------------------------------------------------------------------------------------------

test('设置页（第 3 条修改）：入口是危险样式的「删除」；点开框；取消后皮肤还在；按住确认后皮肤撤掉、回到默认', async ({ page }) => {
  const errors = collectPageErrors(page)
  await settingsWithSkin(page)
  const del = page.getByTestId('settings-skin-restore-default')
  await expect(del, '文字是「删除」，不再是「恢复默认外观」').toHaveText(/^\s*删除\s*$/)
  const dangerColour = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--danger)'
    document.body.append(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  expect(await del.evaluate((el) => getComputedStyle(el).color), '文字色取 --danger').toBe(dangerColour)

  await del.click()
  await expect(page.getByTestId('confirm-dialog')).toContainText('删除皮肤？')
  await page.getByTestId(CANCEL_ID).click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  // 当前皮肤现在是下拉里选中的那一项（官方 `SkinSection.cs:62-68` 的 `skinDropdown`）；标签只剩「当前皮肤」。
  await expect(currentSkinOption(page), '取消后皮肤还在').not.toHaveText('内置默认外观')
  await expect(del).toBeEnabled()

  await del.click()
  await waitForConfirmDialogSettled(page) // 118：PopIn 750 ms 期间按钮在动，按着会被动移出按钮
  await page.getByTestId(DANGER_ID).click({ delay: 650 })
  await expect(currentSkinOption(page), '按住确认后回到默认').toHaveText('内置默认外观')
  await expect(del, '回到内置皮肤：「删除」钮禁用（官方 `SkinSection.cs:232`）').toBeDisabled()
  expect(errors).toEqual([])
})
