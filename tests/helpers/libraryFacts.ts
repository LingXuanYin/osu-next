// 替换导入「落库了」的同步点，读库里的事实，不读通知。
//
// 导入完成通知的文案两次导入相同（官方成功只有「Imported …! Click to view.」，`Database/RealmArchiveModelImporter.cs:175-183`）、
// 上一次的卡可能还留在托盘里，不能拿来当信号，固定等待也不行。这里读 IndexedDB 里只在替换完成后才成立的事实：
// 某个难度的 md5 变了、某个难度出现了（写法同 48o 的 `readLibraryMd5`、16b-s4 / 43o-d162 的 `rawHashes`）；
// 以及界面一侧的：选歌页上那个集合面板换成了新集合（`data-set-id`）。
//
// 注意：这些只说明「库里写完了」。选歌页的列表随后才刷新，紧跟着的界面断言要用会重试的 `expect`（Playwright 的 web-first 断言），
// 不要在这之后立刻做一次性的点击或读数。

import { expect, type Page } from '@playwright/test'

/** 库里所有难度名为 `version` 的难度的 md5（一般只有一个；替换写入的瞬间新旧两份可能并存）。 */
export async function difficultyMd5s(page: Page, version: string): Promise<string[]> {
  return page.evaluate(
    (wanted) =>
      new Promise<string[]>((resolve) => {
        const req = indexedDB.open('osu-web-library-meta')
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains('meta')) {
            db.close()
            resolve([])
            return
          }
          const read = db.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => {
            const sets = read.result as Array<{ sets: Array<{ version: string; beatmapMd5: string }> }>
            db.close()
            resolve(sets.flatMap((s) => s.sets).filter((d) => d.version === wanted).map((d) => d.beatmapMd5))
          }
          read.onerror = () => {
            db.close()
            resolve([])
          }
        }
        req.onerror = () => resolve([])
      }),
    version,
  )
}

/** 等到库里难度 `version` 只剩新内容：至少有一份，且没有一份还是 `oldMd5`（旧集合已删、新集合已写）。 */
export async function waitForDifficultyMd5Change(page: Page, version: string, oldMd5: string, timeout = 30_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const md5s = await difficultyMd5s(page, version)
        return md5s.length > 0 && !md5s.includes(oldMd5)
      },
      { timeout, message: `替换导入写完：难度 [${version}] 的 md5 不再是 ${oldMd5}` },
    )
    .toBe(true)
}

/** 等到库里出现难度 `version`。 */
export async function waitForDifficultyInLibrary(page: Page, version: string, timeout = 30_000): Promise<void> {
  await expect
    .poll(async () => (await difficultyMd5s(page, version)).length, { timeout, message: `导入写完：库里有难度 [${version}]` })
    .toBeGreaterThan(0)
}

/** 选歌页上标题含 `title` 的集合面板的 `data-set-id`（库里集合的 id，替换导入后换成新集合的 id）。退场动画期间新旧两个面板可能并存。 */
export async function setPanelIds(page: Page, title: string): Promise<string[]> {
  return page
    .getByTestId('beatmap-set')
    .filter({ hasText: title })
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-set-id') ?? ''))
}

/** 等到选歌页已经按替换后的库刷新：标题含 `title` 的集合面板只剩一个，且它不是 `oldSetId` 那个集合。
 *  这是界面一侧的事实（`sets` 换成了新内容），比「库里写完了」更晚；紧跟着依赖列表内容的操作（随机回退之类）用它。 */
export async function waitForSetPanelReplaced(page: Page, title: string, oldSetId: string, timeout = 30_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const ids = await setPanelIds(page, title)
        return ids.length === 1 && ids[0] !== '' && ids[0] !== oldSetId
      },
      { timeout, message: `选歌页按替换后的库刷新：集合面板 [${title}] 换成了新集合` },
    )
    .toBe(true)
}

/** 成绩库（`osu-web-scores` / `records`）里所有成绩的 id——证明「不再列出」的成绩记录并没有被删。 */
export async function storedScoreIds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores')
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains('records')) {
            db.close()
            resolve([])
            return
          }
          const keys = db.transaction('records', 'readonly').objectStore('records').getAllKeys()
          keys.onsuccess = () => {
            db.close()
            resolve(keys.result.map(String))
          }
          keys.onerror = () => reject(keys.error)
        }
        req.onerror = () => reject(req.error)
      }),
  )
}
