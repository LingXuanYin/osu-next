// 43v：轮播面板右键菜单 / 「仅看这一集」/ 面板上本地成绩等级的端到端入口。
// 夹具借 43m 的合成谱面（Ash 3 个难度、Birch 2 个、Cedar 1 个；星级各不相同，显示顺序 = 星级升序）；成绩直接写进 IndexedDB，
// 形状与 `src/scores/scoreStore.ts` 一致（做法同 `songSelect43m.ts` 的 `seedScore`，这里一次写多条、且可指定分数 / 评级 / mods / 时间）。
// 38h：清通知的循环改点 `dismissibleButtons(page)`。进行中的进度卡现在也有关闭钮（点它是取消导入）；原来进行中的卡没有关闭钮，循环从不碰它，改后语义不变（只点已结束与非进度的卡）。
import { dismissibleButtons } from './toast38b'
import { expect, type Locator, type Page } from '@playwright/test'
import { globalSettled, openLibrary, oszOf, setByKey, type SetDef } from './songSelect43m'
import type { SeedScore } from './songSelect43r'
import { difficultyRow, setPanel } from './songSelect43o'
import { waitForConfirmDialogSettled } from './motion118'

export type { SeedScore }

export const ASH = setByKey('Ash')
export const BIRCH = setByKey('Birch')
export const CEDAR = setByKey('Cedar')

/** 进选歌页、导入 Ash / Birch / Cedar 三个集合（共 6 个难度）。返回时 Ash 的推荐难度（Ash-E）被选中并展开，Birch、Cedar 收起。 */
export async function openPanelLibrary(page: Page): Promise<void> {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
}

/** 导入留下的通知托盘盖在右上角，会拦截后面对筛选栏的点击。 */
export async function dismissNotifications(page: Page): Promise<void> {
  for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) await dismissibleButtons(page).first().click()
}

/**
 * 等列表静止：滚动位置与每个面板的位置连续 20 帧（约 330 ms）不变。
 * 导入、刷新、通知收起之后面板还在滑入、列表还在居中；这时 Playwright 的 `click` 会先「滚动到可见」再点——它把列表滚走一次（实测 208 → 2），
 * 右键菜单恰好因任何滚动而收起（43r 的关闭条件），点到的行也会换。真实用户不会在列表还在动的时候点，所以用例先等静止、再用真实鼠标点已知坐标。
 */
export async function quiet(page: Page): Promise<void> {
  await page.getByTestId('beatmap-sets').evaluate(
    (list) =>
      new Promise<void>((resolve, reject) => {
        const read = (): string =>
          `${list.scrollTop}|${[...list.querySelectorAll('[data-panel-kind]')]
            .map((el) => {
              const r = el.getBoundingClientRect()
              return `${r.left.toFixed(1)},${r.top.toFixed(1)}`
            })
            .join(';')}`
        let last = read()
        let still = 0
        const started = performance.now()
        const step = (): void => {
          const now = read()
          if (now === last) still++
          else {
            still = 0
            last = now
          }
          if (still >= 20) resolve()
          else if (performance.now() - started > 8000) reject(new Error('列表 8 秒内没有静止'))
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
}

/**
 * 列表静止后，用真实鼠标在元素当前的中心点点击（不经过 Playwright 的「滚动到可见」）。
 * 目标不完整地落在列表可视区里（刷新后选中项可能换到别的集合，目标被滚出去了）时回到 Playwright 自己的 `click`，由它先滚到可见。
 */
export async function clickAtRest(page: Page, target: Locator, button: 'left' | 'right' = 'left'): Promise<void> {
  await quiet(page)
  const box = await target.boundingBox()
  // 136：列表带出血、上下压在筛选栏与页脚下面；「可视区」取轮播盒（占位盒 `beatmap-sets-box`），那里的面板才露在外面、点得到。
  const list = await page.getByTestId('beatmap-sets-box').boundingBox()
  if (!box || !list || box.y < list.y || box.y + box.height > list.y + list.height) {
    await target.click({ button })
    return
  }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button })
}

/** 选中某个难度（已是选中项就不点：点已选中的难度面板 = 开局）。返回时轮播选中与全局选中都已落定。 */
export async function selectAtRest(page: Page, version: string): Promise<void> {
  const row = difficultyRow(page, version).first()
  if (await row.evaluate((el) => el.classList.contains('active'))) return
  await clickAtRest(page, row.locator('.ss-row-title'))
  await expect(row).toHaveClass(/\bactive\b/)
  await globalSettled(page, (await row.getAttribute('data-diff-key')) ?? undefined)
}

/** 官方 `GetDisplayTitle`：`艺术家 - 标题 (谱师)`，提示条里写的就是它。 */
export function displayTitleOf(set: SetDef): string {
  return `${set.artist} - ${set.title} (${set.creator})`
}

/** 集合面板没展开才点它（点已展开的集合面板会再选一次推荐难度，不是本用例要的动作）。 */
export async function ensureExpanded(page: Page, title: string): Promise<void> {
  const panel = setPanel(page, title).first()
  if ((await panel.getAttribute('aria-expanded')) !== 'true') await clickAtRest(page, panel.getByTestId('set-title'))
  await expect(panel).toHaveAttribute('aria-expanded', 'true')
}

/** 给 `version` 难度写若干条本地成绩（连同空回放），写完要刷新页面才会被选歌页读到。 */
export async function seedScoresFor(page: Page, version: string, scores: readonly SeedScore[]): Promise<void> {
  await page.evaluate(
    async ([diffVersion, list]) => {
      const meta = await new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }>((resolve, reject) => {
        const req = indexedDB.open('osu-web-library-meta')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const getAll = req.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          getAll.onerror = () => reject(getAll.error)
          getAll.onsuccess = () => {
            const sets = getAll.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
            const found = sets.flatMap((s) => s.sets).find((d) => d.version === diffVersion)
            if (found) resolve(found)
            else reject(new Error(`库里没有难度 ${diffVersion}`))
          }
        }
      })
      const open = (dbName: string, storeName: string) =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(dbName, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const records = await open('osu-web-scores', 'records')
      const replays = await open('osu-web-scores-replays', 'replays')
      for (const score of list) {
        const record = { beatmapMd5: meta.beatmapMd5, mode: meta.mode, title: meta.title, artist: meta.artist, version: meta.version, ...score }
        await put(records, 'records', record.id, record)
        await put(replays, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: record.mods, frames: [] })
      }
      records.close()
      replays.close()
    },
    [version, scores] as const,
  )
}

/** 危险确认钮要按住（`ConfirmDialog` 的按住确认，官方 `HoldToConfirmContainer`）：按下 650 ms 再松开。 */
export async function holdConfirm(page: Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const box = await page.getByTestId('confirm-dialog-confirm').boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}
