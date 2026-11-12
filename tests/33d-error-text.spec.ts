// 33 段 D 补丁：游玩屏装配失败时，经「谱面加载失败」通知显示给用户的异常文案跟界面语言走（zh 逐字等于 d6a19616 之前的中文，en 取英文）。
// 触发的是两条真实路径，读的是页面上的通知托盘：
//   · 回放的模式与谱面不一致（`Gameplay.svelte` 装配时抛）：从排行榜右键「观看回放」，回放的 mode 事先改成 taiko，谱面是 osu!；
//   · 时间伸缩的 worker 出错（`stretchTrack.ts`）：带 DT 的回放，起播前要把音轨伸缩，worker 构造成一个一加载就抛错的脚本。
//
//   node tools/local/e2e.mjs 33d 42136 --gpu tests/33d-error-text.spec.ts
//
// 拔线（先红后绿满足）：
//   · `Gameplay.svelte` 装配失败的 catch 里 `loadError` 改回 `err.message` ⇒ 四条里 zh 两条红（通知里是英文）；
//   · `stretchTrack.ts` 的 reject 改回 `new Error(...)` ⇒ zh 的时间伸缩那条红。

import { test, expect, type Page } from '@playwright/test'
import { openRankingWithScores, settleLeaderboard, type SeedScore } from './helpers/songSelect43r'

const NOW = Date.parse('2026-03-15T12:34:00')

function score(id: string, mods: string[]): SeedScore {
  return { id, totalScore: 900_000, accuracy: 0.95, highestCombo: 300, rank: 3, mods, playedAt: NOW }
}

/** 把一条已写进回放库的回放换成另一个 mode（其余字段不动）。 */
async function setReplayMode(page: Page, id: string, mode: string): Promise<void> {
  await page.evaluate(
    ({ id, mode }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('osu-web-scores-replays', 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('replays', 'readwrite')
          const store = tx.objectStore('replays')
          const read = store.get(id)
          read.onsuccess = () => store.put({ ...(read.result as object), mode }, id)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { id, mode },
  )
}

/** 排行榜第一条右键 → 观看回放。 */
async function watchFirstScore(page: Page): Promise<void> {
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  await settleLeaderboard(page)
  await page.getByTestId('score-row').first().click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.getByTestId('context-menu-item-watch-replay').click()
}

/** 一加载就抛错的 worker：只替换时间伸缩那一个，别的 worker 照旧。 */
async function breakTimeStretchWorker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (String(url).includes('timeStretchWorker')) {
          super(URL.createObjectURL(new Blob(['throw new Error("boom")'], { type: 'text/javascript' })))
        } else {
          super(url, options)
        }
      }
    }
  })
}

const CASES = [
  { locale: 'zh-CN', mismatch: '谱面加载失败：replay.mode (taiko) 与 beatmap.general.mode (osu) 不一致', stretch: /谱面加载失败：时间伸缩的 worker 出错：.*boom/, other: /Time-stretch|does not match/ },
  { locale: 'en-US', mismatch: 'Failed to load the beatmap: replay.mode (taiko) does not match beatmap.general.mode (osu)', stretch: /Failed to load the beatmap: Time-stretch worker error: .*boom/, other: /[㐀-鿿]/ },
] as const

for (const c of CASES) {
  test.describe(`33d 错误文案 ${c.locale}`, () => {
    test.use({ locale: c.locale })

    test('回放的模式与谱面不一致：通知里是本语言的文案', async ({ page }) => {
      test.setTimeout(120_000)
      await openRankingWithScores(page, [score('mismatch-1', [])])
      await setReplayMode(page, 'mismatch-1', 'taiko')
      await watchFirstScore(page)
      const tray = page.getByTestId('notification-tray')
      await expect(tray).toContainText(c.mismatch, { timeout: 30_000 })
      expect(await tray.innerText()).not.toMatch(c.other)
    })

    test('时间伸缩的 worker 出错：通知里是本语言的文案，细节原样附在后面', async ({ page }) => {
      test.setTimeout(120_000)
      await breakTimeStretchWorker(page)
      await openRankingWithScores(page, [score('stretch-1', ['DT'])])
      await watchFirstScore(page)
      const tray = page.getByTestId('notification-tray')
      await expect(tray).toContainText(c.stretch, { timeout: 30_000 })
      expect(await tray.innerText()).not.toMatch(c.other)
    })
  })
}
