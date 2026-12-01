// 21b-2：失败层的「保存成绩」横栏与按钮、F1（saveReplay）、保存后的失败成绩入库与观看（端到端）。
//
// 全部从真实入口开始：导入谱面 → 选难度 → 开始 → 游玩到失败 → 失败层。夹具 `failerOsz()`（`tests/helpers/failFixtures.ts`）HP 10、12 个圆，
// 本文件在开局之后先在空处点一下（录下 down / up 两帧）：没有帧的回放永不失败（`src/replay/failGate.ts`，官方 `ReplayPlayer.cs:66`），
// 一个输入都没有的失败局，保存下来再看是看不到失败的。
//
// 运行：node tools/local/e2e.mjs 21b 42122 --gpu --trace off tests/21b-2-save-failed-score.spec.ts
//
// 拔线：先红后绿（CLAUDE.md「计划与流程」），用例在接线之前就写好，接线之前整份是红的（没有保存横栏）。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { failerOsz } from './helpers/failFixtures'
import { clickEmptySpotOnce } from './helpers/saveFailed21b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

interface StoredRecord {
  id: string
  beatmapMd5: string
  rank: number
  mods: string[]
  totalScore: number
  accuracy: number
  highestCombo: number
  title: string
  version: string
}

async function importAndStart(page: Page, osz: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(osz)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

/** 开局、点一下空处、等到失败层。 */
async function startAndFail(page: Page): Promise<void> {
  await importAndStart(page, failerOsz())
  await clickEmptySpotOnce(page)
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
}

async function readRecords(page: Page): Promise<StoredRecord[]> {
  return page.evaluate(
    () =>
      new Promise<StoredRecord[]>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('records')) req.result.createObjectStore('records')
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const all = db.transaction('records', 'readonly').objectStore('records').getAll()
          all.onerror = () => reject(all.error)
          all.onsuccess = () => {
            db.close()
            resolve(all.result as StoredRecord[])
          }
        }
      }),
  )
}

/** 已经进入了回放观看（回放横幅在，游玩屏在）。 */
async function expectWatching(page: Page): Promise<void> {
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('watch-banner')).toBeVisible({ timeout: 30_000 })
}

test.describe('21b-2：失败层的保存成绩', () => {
  test.setTimeout(150_000)

  test('F1 与按钮同效：保存；再按 F1 是观看，库里仍是一条', { tag: '@core' }, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)
    const button = page.getByTestId('fail-save-button')
    await page.keyboard.press('F1')
    await expect(button).toHaveAttribute('data-state', 'saved')
    expect(await readRecords(page)).toHaveLength(1)
    await page.keyboard.press('F1')
    await expectWatching(page)
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })

})
