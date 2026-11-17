import type { Page } from '@playwright/test'
import { waitForNextRenderFrame } from './gameplayReady'

/**
 * 暂停之后、读游玩区像素 / 断言之前，把暂停菜单藏掉，并等游玩光标与菜单光标淡完。**调用时游戏必须已经暂停**（调用方先等到 `data-play-state === 'paused'`）：光标只在暂停叠层盖住指针之后才淡出。
 *
 * 藏菜单用 `opacity:0`，不能用 `visibility:hidden`：后者让叠层退出命中测试，17e 之后光标按「指针下的元素」判显隐，于是把指针当成还停在舞台上，游玩光标不淡出、停在原处盖住要量的像素
 * （门禁 S9b 39f 量到 circle 直径 236 而不是 281.25，正是光标盖住上缘那一列）。产品里暂停叠层整屏吃悬停（官方 `GameplayMenuOverlay.cs:44`），悬停提供者换了，旧光标 `Hide`
 * （`GlobalCursorDisplay.cs:76-91`）、`PopOut` 淡到 0.05（`OsuCursorContainer.cs:129-139`，`POP_MAX_MS` 450 ms 内走完）。`opacity:0` 保留叠层的命中，用例里的光标于是照产品行为淡出。
 *
 * 读数：游玩光标 `window.__owOsuCursorLayer().cursor.alpha`（17c，只有 osu 渲染器装这个钩子，其余模式缺钩子按 0 算），菜单光标 `window.__owMenuCursor().alpha`（17e），都要 ≤ 0.06。
 * `opacity:0` 下 Playwright 仍把叠层算作可见，点 `pause-resume` 不会超时，不用先撤销样式。
 */
export async function hidePauseMenuForPixels(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="pause-menu"] { opacity: 0 !important; }' })
  await page.waitForFunction(
    () => {
      const w = window as unknown as { __owOsuCursorLayer?: () => { cursor: { alpha: number } }; __owMenuCursor?: () => { alpha: number } }
      return (w.__owOsuCursorLayer?.().cursor.alpha ?? 0) <= 0.06 && (w.__owMenuCursor?.().alpha ?? 0) <= 0.06
    },
    undefined,
    { timeout: 5000 },
  )
  await waitForNextRenderFrame(page)
}

/**
 * 等背景的压暗 / 模糊走完（`__owBackdropState()`：tint、blurSigma、redrawCount 连续 `frames` 帧不变）。起局后背景的 dim 要缓动到用户设置的值（本机 `--gpu` 读到 0.54 → 0.70 约 1 s，tint 逐级变），
 * 玩法带半透明、背景从下面透出来，所以「逐字节哈希」与「两局各截一张逐像素比」这类对背景敏感的读数会随截图落在缓动的哪一刻而变：39d 默认皮肤 taiko 的 t=1500 哈希本机 8 次红 4 次，
 * 第一帧 tint 0x4E 对终值 0x4D，缓动一走完同一个哈希就稳定。没有这个钩子（不在游玩屏）时直接返回。
 */
export async function waitForBackdropSettled(page: Page, frames = 8): Promise<void> {
  await page.evaluate(() => {
    delete (window as unknown as { __owBackdropSettle?: unknown }).__owBackdropSettle
  })
  await page.waitForFunction(
    (need) => {
      const w = window as unknown as { __owBackdropState?: () => { tint: number; blurSigma: number; redrawCount: number }; __owBackdropSettle?: { key: string; n: number } }
      const s = w.__owBackdropState?.()
      if (!s) return true
      const key = `${s.tint}|${s.blurSigma}|${s.redrawCount}`
      w.__owBackdropSettle = w.__owBackdropSettle?.key === key ? { key, n: w.__owBackdropSettle.n + 1 } : { key, n: 1 }
      return w.__owBackdropSettle.n >= need
    },
    frames,
    { polling: 'raf', timeout: 8000 },
  )
}

/**
 * 读游玩区像素之前，让 Argon HUD 不画（07b 起 HUD 是 `src/screens/hud/ArgonHud.svelte`，根节点 `hud-root`）。官方 HUD 本来就盖在玩法区之上，
 * 所以这些用例量的像素不该含它：左右两侧中部的判定误差条（宽 26 单位）、左上的楔形与血条、底部居中的歌曲进度（时间行 + 条）、右下的按键计数器，
 * 都会落在鼓面 / 键区 / 转盘 / 接盘线的扫描范围里（门禁：18e 鼓面外圈 253.1 对 227.8，差一条误差条宽；39d-mania key 高 26 对 46.9；39f glow 直径 1250 对 468.75）。
 *
 * 用 `opacity:0`、不用 `display:none`：布局与命中不变，Playwright 仍把 HUD 算作可见（既有 helper 里 `hud-health` 的 `toBeVisible` 照常通过），文字读数（`hud-combo` / `hud-progress`）照常可读。
 * 只用于量玩法像素的用例；要看 HUD 本身的用例（39e 的 HUD 数字、07b）不要调它，所以它不并进 `hidePauseMenuForPixels`。
 */
export async function hideHudForPixels(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="hud-root"] { opacity: 0 !important; }' })
  await waitForNextRenderFrame(page)
}

/**
 * 读游玩区像素之前，让间奏覆盖层（100 起的 `BreakOverlay`）不画。官方间奏里这层也盖在玩法区之上（`BreakOverlay.cs`：中央 `EdgeEffect` 阴影 + 左右箭头 + 倒计时），
 * 覆盖本身是对的，但中央阴影正好落在画布中点，截图读数比 GL 读回高（37b 间奏减弱：截图 192、读回 120，`probeRgb` 的印证会抛「持续不一致」）。
 * 要量「背景 / 故事板被压暗后的亮度」的用例不该含它；要看覆盖层本身的用例（100）不要调。
 * 两个节点都要藏：箭头的加法混合层 `break-arrows-additive` 是 `break-overlay` 的兄弟，不在它里面。用 `opacity:0`，布局不变，`isBreakNow` 之类的状态读数不受影响。
 */
export async function hideBreakOverlayForPixels(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="break-overlay"], [data-testid="break-arrows-additive"] { opacity: 0 !important; }' })
  await waitForNextRenderFrame(page)
}
