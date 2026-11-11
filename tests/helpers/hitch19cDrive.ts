import { expect, type Page, type TestInfo } from '@playwright/test'
import { gotoSongSelect } from './navigation'
import { installTrackTimeCapture } from './trackTime'
import { installHitchProbe, type HitchProbeOptions } from './hitch19cProbe'
import { createOsuPlayfieldTransform } from '../../src/engine/PlayfieldTransform.ts'
import { HITCH_FIRST_OBJECT_MS, type HitchMode } from './hitch19cFixtures'
import { parkPointerOffLoaderColumn } from './loaderPointer'

// 19c 号票：进入游玩 + 用真实输入驱动到「本局第一次判定发声」为止的共用驱动。
//
// 时基是测试侧唯一收口点：整段调度在**一次** `page.evaluate` 里用 rAF 轮询 `window.__owCurrentTrackTimeMs()`
// 逼近目标时刻，然后当场派发真实输入事件（osu! 用 PointerEvent，taiko/mania 用 KeyboardEvent），不跨
// Node↔浏览器往返（往返抖动实测 10~40ms），也不用 `page.waitForTimeout` 驱动判定时机。

export interface GameplayHandles {
  errors: string[]
  /** 点「开始」之前一刻页内的 `performance.now()`（与探针同一时基；Node↔页往返有几毫秒抖动）。 */
  tClickPageMs: number
}

export async function gotoGameplayWithHitchFixture(
  page: Page,
  osz: Buffer,
  opts: { probe?: HitchProbeOptions | false; fileName?: string } = {},
): Promise<GameplayHandles> {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  await installTrackTimeCapture(page)
  if (opts.probe !== false) await installHitchProbe(page, opts.probe ?? {})
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({ name: opts.fileName ?? 'hitch19c.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  // 跨局边界：起播捕获在点「开始」之前重置（trackTime.ts 的契约）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  const tClickPageMs = await page.evaluate(() => performance.now())
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  return { errors, tClickPageMs }
}

/** 直到谱面时刻越过 `targetMs` 才 resolve——页内 rAF 轮询，真实播放下逼近，不做 seek。 */
export async function waitUntilTrackTime(page: Page, targetMs: number): Promise<void> {
  await page.evaluate(async (t) => {
    await new Promise<void>((resolve) => {
      function poll() {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
  }, targetMs)
}

/**
 * 驱动本局第一次「会发打击音的判定/按键」：catch 不需要输入（接盘初始位置居中，果实在 x=256 自动接住），
 * osu! 在物件时刻派发 PointerEvent，taiko 按 centre 键（f），mania 按第 0 列键（d）——都取默认键位
 * （`src/settings/keybinds.ts`），与 `tests/gameplay-real-input.spec.ts` 的驱动同一套。
 *
 * 返回派发那一刻的 `performance.now()`（catch 返回 null）。
 */
export async function driveFirstAudibleEvent(page: Page, mode: HitchMode, firstObjectMs: number): Promise<number | null> {
  if (mode === 'catch') return null

  if (mode === 'osu') {
    const stageBox = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const rect = el.getBoundingClientRect()
      return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
    })
    const canvas = createOsuPlayfieldTransform(stageBox.width, stageBox.height).toCanvas(256, 192)
    return page.evaluate(async (t) => {
      await new Promise<void>((resolve) => {
        function poll() {
          if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t.timeMs) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const init = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
      const t0 = performance.now()
      stageEl.dispatchEvent(new PointerEvent('pointerdown', init))
      stageEl.dispatchEvent(new PointerEvent('pointerup', init))
      return t0
    }, { clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: firstObjectMs })
  }

  // taiko / mania：合成 KeyboardEvent，`e.code` 决定物理键（`physicalKeyFromKeyboardEvent` 只读 code）。
  const code = mode === 'taiko' ? 'KeyF' : 'KeyD'
  return page.evaluate(async (t) => {
    await new Promise<void>((resolve) => {
      function poll() {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t.targetMs) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
    const t0 = performance.now()
    for (const type of ['keydown', 'keyup'] as const) {
      window.dispatchEvent(new KeyboardEvent(type, { code: t.code, key: t.key, bubbles: true, cancelable: true }))
    }
    return t0
  }, { targetMs: firstObjectMs, code, key: code === 'KeyF' ? 'f' : 'd' })
}

/** 从「进入游玩」到「第一次判定已经发生、窗口（tJudge + 400ms）走完」的一条龙。 */
export async function runToFirstJudgement(
  page: Page,
  mode: HitchMode,
  opts: { osz: Buffer; firstObjectMs?: number; probe?: HitchProbeOptions | false },
): Promise<GameplayHandles> {
  const firstObjectMs = opts.firstObjectMs ?? HITCH_FIRST_OBJECT_MS
  const handles = await gotoGameplayWithHitchFixture(page, opts.osz, opts)
  await driveFirstAudibleEvent(page, mode, firstObjectMs)
  await waitUntilTrackTime(page, firstObjectMs + 900)
  return handles
}

/** 记录一条结构化结果，同时进 stdout 与 Playwright annotation（`--reporter=line` 不打印 annotation）。 */
export function logResult(testInfo: TestInfo | null, tag: string, payload: unknown): void {
  const line = `[${tag}] ${JSON.stringify(payload)}`
  console.log(line)
  testInfo?.annotations.push({ type: tag, description: line })
}
