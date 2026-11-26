// 194：删除整份谱面集的确认框，按住走满的那一刻就收起，不等存储写完。
//
// 官方 `PopupDialog.cs:94-106`：按钮的 Action 被包了一层，「先 `Hide()`，再执行动作」（注释写明理由：动作里可能查对话框是否还在）。
// 本仓另外四处 `ConfirmDialog` 的调用方（清空本地成绩、删成绩、删皮肤、删预设）都是 `onConfirm` 里先收框再干活；
// 只有选歌页 `confirmDeleteSet` 把 `deleteTarget = null` 放在 `await deleteBeatmapSet(…)`、两个 flag 库的逐个写之后——
// 框在这几次 IndexedDB 事务期间一直开着、进度满着，存储慢的时候框就跟着停：玩家看到的是「按满了没反应」，e2e 看到的是 `toHaveCount(0)` 超时，
// 与远端 39c `clearLibrary` 那次的现象一致（`toHaveCount(0)` Received 1、通知栏为空；那次的存储延迟没有拿到复现，见报告 `close-2026-11-14/c-hold.md`）。
//
// 造法：页内另开一条到同一个库（`osu-web-library` / `beatmapsets`）的 readwrite 事务，用连环 `get` 把它撑住；
// 应用的 `raw.del` 排在它后面，写不进去。按住确认走满之后，框必须照常在 PopOut（500 ms）之内收起，不看存储。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { deleteSetViaMenu } from './helpers/panelMenu293'

/** 撑住 `beatmapsets` 的 readwrite 事务，直到 `window.__ow194Release()` 或 `maxMs` 到。返回时事务已经确实在跑。 */
async function blockLibraryWrites(page: Page, maxMs: number): Promise<void> {
  await page.evaluate(
    (limit) =>
      new Promise<void>((resolve, reject) => {
        const w = window as unknown as { __ow194Release?: () => void }
        const open = indexedDB.open('osu-web-library')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('beatmapsets', 'readwrite')
          const store = tx.objectStore('beatmapsets')
          const until = performance.now() + limit
          let released = false
          w.__ow194Release = () => {
            released = true
          }
          const spin = (): void => {
            const req = store.get('__ow194__')
            req.onsuccess = () => {
              if (!released && performance.now() < until) spin()
            }
          }
          spin()
          tx.oncomplete = () => db.close()
          resolve()
        }
      }),
    maxMs,
  )
}

async function releaseLibraryWrites(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __ow194Release?: () => void }).__ow194Release?.())
}

test('删除整份谱面集：按住走满框就收起，存储写慢（事务排队）也不拖着它', async ({ page }) => {
  test.setTimeout(60_000)
  await gotoSongSelect(page)
  const osz = buildMenuTestOsz({ 'fixture.osu': buildMenuTestOsu({ setId: 919402, version: 'D194', previewTimeMs: 500, lastObjectTimeMs: 2000 }) }, toneWav(3))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'd194.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)

  await deleteSetViaMenu(page, page.getByTestId('beatmap-set'))
  await waitForConfirmDialogSettled(page)

  await blockLibraryWrites(page, 6000)
  try {
    await page.getByTestId('confirm-dialog-confirm').click({ delay: 650 })
    // 确认已经发出（按满 500 ms），框在 PopOut 的 500 ms 之后撤掉；事务还被撑着，所以这里等的不是删除完成。
    await expect(page.getByTestId('confirm-dialog'), '按满即收起：框不等存储写完').toHaveCount(0, { timeout: 2000 })
  } finally {
    await releaseLibraryWrites(page)
  }
  // 事务放开之后删除照常完成。
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await expect(page.getByTestId('beatmap-row')).toHaveCount(0)
})
