import { expect, type Locator, type Page } from '@playwright/test'
import { buildMenuBackgroundOsk, buildMenuTestOsu, buildMenuTestOsz, toneWav } from './menu05b'
import { importSkinFileInSettingsNoSwitch } from './skinImport'

// 38b 号票（DEBTS D85）：通知 toast 的到期规则与点击——端到端的共用零件。
// 官方出处（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   - 到期：`osu.Game/Overlays/NotificationOverlayToastTray.cs:114-133`（12000ms 一次检查；检查那一刻悬停就再排一次完整延时）；
//   - 点击：`osu.Game/Overlays/Notifications/Notification.cs:235-255`；进度卡：`ProgressNotification.cs:231`、`:266-281`。

/** 官方 `IsImportant` 默认 true 的检查周期（`NotificationOverlayToastTray.cs:133`）。 */
export const TOAST_PERIOD_MS = 12_000

/** 页面里钉的事件日志；时间一律是页面的 `performance.now()`，与 Node 侧的时钟无关。 */
export interface ToastLogEntry {
  t: number
  ev: 'added' | 'removed' | 'enter' | 'leave' | 'contextmenu'
  /** 卡片的 textContent（added / removed / enter / leave）。 */
  text?: string
  /** contextmenu 事件在冒泡阶段（即产品的捕获阶段监听器之后）读到的 defaultPrevented。 */
  prevented?: boolean
}

/** 在页面里装录制器：MutationObserver 记卡片进出 DOM，文档捕获阶段记 pointerenter / pointerleave（它们不冒泡，捕获才收得到），
 *  文档冒泡阶段记 contextmenu 的 defaultPrevented。必须在造卡片之前装。不改任何产品代码。 */
export async function installToastRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __owToastLog38b?: unknown[] }
    const log: unknown[] = []
    w.__owToastLog38b = log
    const isCard = (n: unknown): n is Element => n instanceof Element && n.getAttribute('data-testid') === 'notification-item'
    const cardsIn = (n: Node): Element[] => {
      if (!(n instanceof Element)) return []
      return n.matches('[data-testid="notification-item"]') ? [n] : Array.from(n.querySelectorAll('[data-testid="notification-item"]'))
    }
    // 118：卡片离场有动画（关闭淡出 100、转走 600、甩出 600，`Notification.cs:192-197` 等），离场开始时 testid 改成 `notification-item-leaving`，
    // 动画走完才从 DOM 拆掉。官方「消失」的时刻是 Close / Forward 被调用的那一刻，所以 testid 换走也记一次 removed（拆掉时它已不再匹配，不会重记）。
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of Array.from(r.addedNodes)) for (const c of cardsIn(n)) log.push({ t: performance.now(), ev: 'added', text: c.textContent ?? '' })
        for (const n of Array.from(r.removedNodes)) for (const c of cardsIn(n)) log.push({ t: performance.now(), ev: 'removed', text: c.textContent ?? '' })
        if (r.type === 'attributes' && r.target instanceof Element && r.oldValue === 'notification-item' && r.target.getAttribute('data-testid') !== 'notification-item') {
          log.push({ t: performance.now(), ev: 'removed', text: r.target.textContent ?? '' })
        }
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-testid'], attributeOldValue: true })
    for (const ev of ['pointerenter', 'pointerleave'] as const) {
      document.addEventListener(
        ev,
        (e) => {
          if (isCard(e.target)) log.push({ t: performance.now(), ev: ev === 'pointerenter' ? 'enter' : 'leave', text: e.target.textContent ?? '' })
        },
        true,
      )
    }
    document.addEventListener('contextmenu', (e) => log.push({ t: performance.now(), ev: 'contextmenu', prevented: e.defaultPrevented }))
  })
}

export async function readToastLog(page: Page): Promise<ToastLogEntry[]> {
  return page.evaluate(() => ((window as unknown as { __owToastLog38b?: unknown[] }).__owToastLog38b ?? []) as never)
}

export async function pageNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now())
}

/** 等到页面时钟走到 t0 + relMs（t0 是卡片出现的页面时刻）。 */
export async function waitUntilRel(page: Page, t0: number, relMs: number): Promise<void> {
  const remaining = t0 + relMs - (await pageNow(page))
  if (remaining > 0) await page.waitForTimeout(remaining)
}

/** 第一张文本含 `text` 的卡片出现在 DOM 里的页面时刻（= 产品排上到期计时器之后不久；前后差几毫秒）。 */
export async function cardAddedAt(page: Page, text: string): Promise<number> {
  await expect.poll(async () => (await readToastLog(page)).some((e) => e.ev === 'added' && e.text?.includes(text)), { timeout: 20_000 }).toBe(true)
  return (await readToastLog(page)).find((e) => e.ev === 'added' && e.text?.includes(text))!.t
}

/** 第一张文本含 `text` 的卡片**最后一次**从 DOM 里消失的页面时刻（收起托盘再展开会让同一张卡进出 DOM 两次，取最后一次）。 */
export async function cardRemovedAt(page: Page, text: string, timeoutMs: number): Promise<number> {
  await expect
    .poll(
      async () => {
        const log = await readToastLog(page)
        const lastAdded = log.map((e, i) => (e.ev === 'added' && e.text?.includes(text) ? i : -1)).reduce((a, b) => Math.max(a, b), -1)
        return log.slice(lastAdded + 1).some((e) => e.ev === 'removed' && e.text?.includes(text))
      },
      { timeout: timeoutMs, intervals: [200] },
    )
    .toBe(true)
  const log = await readToastLog(page)
  return log.filter((e) => e.ev === 'removed' && e.text?.includes(text)).at(-1)!.t
}

/** 指针停在某张卡上的区间 [enter, leave 或卡片被拆掉)；到记录末尾还没结束的区间右端是 Infinity。 */
export function hoverIntervals(log: readonly ToastLogEntry[], text: string): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let open: number | null = null
  for (const e of log) {
    if (!e.text?.includes(text)) continue
    if (e.ev === 'enter' && open === null) open = e.t
    if ((e.ev === 'leave' || e.ev === 'removed') && open !== null) {
      // 卡片被拆掉（收起托盘、到期）时浏览器不发 pointerleave，但卡片不在了就不可能被悬停：区间在 removed 处结束。
      out.push([open, e.t])
      open = null
    }
  }
  if (open !== null) out.push([open, Infinity])
  return out
}

/** 官方到期律的预期消失时刻：t0 + 12000×k，k 是第一个「检查那一刻指针不在卡片上」的整数
 *  （`NotificationOverlayToastTray.cs:114-133`：到点悬停就再排一次完整延时，否则 forward）。 */
export function expectedRemovalMs(t0: number, intervals: ReadonlyArray<readonly [number, number]>, period = TOAST_PERIOD_MS): number {
  for (let k = 1; k < 50; k++) {
    const check = t0 + period * k
    if (!intervals.some(([a, b]) => a <= check && check < b)) return check
  }
  throw new Error('一直悬停到 50 个检查点之后，场景不对')
}

/** 旧律（38b 之前：悬停暂停计时器、离开后重排满 12000ms）的预期消失时刻——只用来在测试里确认场景
 *  对「旧律」有判别力（两律的预期差足够大），不是被断言的值。 */
export function oldLawRemovalMs(t0: number, intervals: ReadonlyArray<readonly [number, number]>, period = TOAST_PERIOD_MS): number {
  let due = t0 + period
  for (const [a, b] of intervals) {
    if (a >= due) break // 这一段悬停开始时计时器已经触发过了
    due = b + period // 悬停暂停了计时器，离开时重排满 period
  }
  return due
}

// ---- 从真实入口造卡片 ----------------------------------------------------------------------------

/** 真实入口之一：设置页导入 `.osk` ⇒ `SettingsScreen.svelte` `handleSkinFileChange` 发一条「已导入皮肤「名字 (作者)」，点击使用」info 卡（12000ms）。
 *  导入只进库、不切换，点这张卡才切；这里要的是「这张卡一直在」，所以用 `importSkinFileInSettingsNoSwitch`，不点它。
 *  `skinNames` 是皮肤名，上传的文件名是 `名字.osk`。`.osk` 里没有 `skin.ini`，名字取文件名去掉 `.osk`（官方 `SkinImporter.cs:137`、`:143`），
 *  所以卡片文本里是「名字」、不带 `.osk`（39l 之前是带扩展名的整个文件名；2026-11 门禁 38b 8 条红的原因）；每张卡用不同的名字区分，
 *  同样的字节、不同的名字在库里也是两条（判重的键含名字，`skinIdentityKey`）。同一次打开设置页连导几个，最后关掉设置页回到选歌页
 *  （要两张卡时一次导完，两张卡的出生时刻靠得近，不会因为中间多开关一次设置页而让第一张卡接近自己的 12 秒检查点）。
 *  卡片写显示名「名字 (作者)」（48x；与拖入只导入一套时的完成通知同款，`StorageStrings.skinImportedOne`），这份 `.osk` 没有 skin.ini 作者，作者是 `Unknown`，所以下面按 `已导入皮肤「名字 (Unknown)」` 等卡。 */
export async function importSkinCards(page: Page, skinNames: readonly string[]): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await page.getByTestId('settings-screen').waitFor({ state: 'visible' })
  for (const skinName of skinNames) {
    await importSkinFileInSettingsNoSwitch(page, buildMenuBackgroundOsk(), `${skinName}.osk`)
    await expect(page.getByTestId('notification-item').filter({ hasText: `已导入皮肤「${skinName} (Unknown)」` })).toBeVisible({ timeout: 10_000 })
  }
  const close = page.getByTestId('settings-close')
  if (await close.count()) await close.click()
  else await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible()
}

export async function importSkinCard(page: Page, skinName: string): Promise<void> {
  await importSkinCards(page, [skinName])
}

/** 在页面里开一个对 `osu-web-library-meta` 库 `meta` 仓的**读写事务**并用连环请求撑住：IndexedDB 规定后建的只读事务要等它先结束，
 *  所以产品的 `.osz` 导入（`importOszFiles` 里的 `store.meta.values()`）停在那一步，进度卡就停在「进行中」，直到 `releaseLibraryMeta`。
 *  不改产品代码；与 `installSkinRestoreHold`（tests/helpers/skin39c-manage.ts）同属「慢速 IndexedDB」注入。 */
export async function holdLibraryMeta(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const w = window as unknown as { __owHold38b?: { release: () => void } }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const tx = db.transaction('meta', 'readwrite')
    const store = tx.objectStore('meta')
    let released = false
    const pump = (): void => {
      if (released) return
      store.get('__38b_hold__').onsuccess = pump
    }
    pump()
    tx.oncomplete = () => db.close()
    w.__owHold38b = {
      release: () => {
        released = true
      },
    }
  })
}

export async function releaseLibraryMeta(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owHold38b?: { release: () => void } }).__owHold38b?.release())
}

/** 真实入口之二：选歌页的 `.osz` 文件输入 ⇒ `handleFiles` 先发进度卡（进行中、无 ×），导入完成后变「导入完成」（12000ms）。 */
export async function importOszProgressCard(page: Page, title: string): Promise<void> {
  const osu = buildMenuTestOsu({ setId: 838_100, version: '38b', title, previewTimeMs: 0, lastObjectTimeMs: 1500 })
  await page.getByTestId('osz-file-input').setInputFiles({
    name: '38b-toast.osz',
    mimeType: 'application/octet-stream',
    buffer: buildMenuTestOsz({ '38b.osu': osu }, toneWav(2)),
  })
}

/**
 * 卡片左侧的一个点（落在文字上，避开右上角 1.25rem 的 ×）。
 * 96：先等卡片停稳再取位置——卡片刚出现 / 刚被挤动时还在滑入（位移动画），取到的是中途的包围盒，随后的真实鼠标点会落空（c-ux 报的 `cardBodyPoint` 竞态，别的调用方同样）。
 * 停稳 = 页内逐帧读 `getBoundingClientRect()`，连续 10 帧（本机约 310 ms）不变；上限 8 s，到点仍在动就用最后一次的读数（不新增失败路径，只是不再无条件取第一眼）。
 * 等待收在 helper 里，调用方不用改。
 */
export async function cardBodyPoint(card: Locator): Promise<{ x: number; y: number }> {
  const box = await card.evaluate(
    (el) =>
      new Promise<{ x: number; y: number; width: number; height: number }>((resolve) => {
        const read = (): { x: number; y: number; width: number; height: number } => {
          const r = el.getBoundingClientRect()
          return { x: r.x, y: r.y, width: r.width, height: r.height }
        }
        const key = (b: { x: number; y: number; width: number; height: number }): string => `${b.x.toFixed(2)},${b.y.toFixed(2)},${b.width.toFixed(2)},${b.height.toFixed(2)}`
        let last = read()
        let still = 0
        const started = performance.now()
        const step = (): void => {
          const now = read()
          if (key(now) === key(last)) still++
          else {
            still = 0
            last = now
          }
          if (still >= 10 || performance.now() - started > 8000) resolve(now)
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
  if (box.width === 0 && box.height === 0) throw new Error('卡片没有包围盒')
  return { x: box.x + 40, y: box.y + box.height / 2 }
}

// ---- 38h：多个文件的导入 ---------------------------------------------------------------------------------------

/** 撑住第 `k` 次（从 1 数）对 `osu-web-library-meta` 库 `meta` 仓的**只读**事务（R12，`holdLibraryMeta` 的变体，只增不改）。
 *
 *  `importOszFiles` 每个文件在查重时读一次 `store.meta.values()`（`import.ts` 的 `processFile`），idb-keyval 的一次 `values()` 就是一次只读 `db.transaction(…, 'readonly')`。
 *  所以撑住第 k 次读 = 撑在第 k 个文件的查重之前：前 k−1 个文件已处理完（进度 k−1/N、已写进库），第 k 个文件停在写库之前，取消检查点（写库之前）此时还没过。
 *  做法：包一层 `IDBDatabase.prototype.transaction`，数这个库的只读事务；数到 k 时，在产品的那次事务**之前**先建一个读写事务并用连环请求撑住（IndexedDB 规定后建的只读事务要等它先结束）。
 *  放行用 `releaseLibraryMeta`（两个变体共用同一个放行钩子）。必须在选文件之前装，计数从装的那一刻起。不改任何产品代码。
 *
 *  计数从装的那一刻起，所以装之前选歌页挂载时的那几次读 meta 必须已经发起完（门禁修复 38h 39b）：挂载时 `refresh()` 先 `reconcileLibrary`（`raw.keys()`、再读 meta）、
 *  再 `library.meta.values()` 一次，这两次读 meta 是在 `raw.keys()` 读完之后才发起的。`gotoSongSelect` 在选歌页出现时就返回，那两次读本机通常早 40–100 ms 发完，
 *  慢的机器上（远端门禁一次、`raw.keys()` 延迟 300 ms 的本机复现 2/3）它们晚于这里的装钩子，被数成第 1、2 次，撑住落在第 1 个文件的查重之前，进度停在 0/N。
 *  `refresh()` 读完才把 `loading` 置假、列表加载层（`list-loading`）才撤掉，所以先等它撤掉再装。 */
export async function holdLibraryMetaAtRead(page: Page, k: number): Promise<void> {
  await expect(page.getByTestId('list-loading'), '选歌页挂载时读库（自愈 + 读 meta）已读完，之后才装计数钩子').toHaveCount(0, { timeout: 15_000 })
  await page.evaluate((nth) => {
    const w = window as unknown as { __owHold38b?: { release: () => void }; __owHold38bEngaged?: boolean }
    const proto = IDBDatabase.prototype
    const original = proto.transaction
    let reads = 0
    // 放行钩子在装的时候就挂上：进度更新（UI 上看到「k−1/N」）比第 k 次读真正发起要早一个解压的时间，
    // 在撑住之前就放行的话，之后才建起来的撑住没有人放行，导入永远停着。放行在撑住之前发生就让它不再撑。
    let released = false
    w.__owHold38b = {
      release: () => {
        released = true
      },
    }
    w.__owHold38bEngaged = false
    proto.transaction = function (this: IDBDatabase, storeNames: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions): IDBTransaction {
      if (this.name === 'osu-web-library-meta' && (mode ?? 'readonly') === 'readonly') {
        reads++
        if (reads === nth) {
          proto.transaction = original // 只撑这一次
          if (!released) {
            const hold = original.call(this, 'meta', 'readwrite')
            const store = hold.objectStore('meta')
            const pump = (): void => {
              if (released) return
              store.get('__38h_hold__').onsuccess = pump
            }
            pump()
            w.__owHold38bEngaged = true
          }
        }
      }
      return original.call(this, storeNames, mode, options)
    } as typeof proto.transaction
  }, k)
}

/** 等 `holdLibraryMetaAtRead` 的撑住真正建起来（第 k 次读已经发起、被排在读写事务后面）。 */
export async function awaitLibraryMetaHeld(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __owHold38bEngaged?: boolean }).__owHold38bEngaged === true)
}

/** 合成 `.osz`：每个 `setId` 一份内容不同的谱面集（`beatmapSetId` 互异、标题互异），入库后是互不替换的独立集合。 */
export function buildImportOsz(setId: number, title: string): { name: string; mimeType: string; buffer: Buffer } {
  const osu = buildMenuTestOsu({ setId, version: `v${setId}`, title, previewTimeMs: 0, lastObjectTimeMs: 1500 })
  return { name: `38h-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ [`38h-${setId}.osu`]: osu }, toneWav(2)) }
}

/** 不是 zip 的 `.osz`：`loadOszNarrow` 抛错 ⇒ 解析失败（官方 `SingleFileArchiveReader` 之后 `CreateModel` 返回 null，计入进度）。 */
export function buildBrokenOsz(name: string): { name: string; mimeType: string; buffer: Buffer } {
  return { name, mimeType: 'application/octet-stream', buffer: Buffer.from('this is not a zip archive') }
}

/** 通知托盘里「不在进行中」的卡的关闭钮。清卡循环用它：进行中的进度卡现在也有关闭钮，点它是请求取消导入（38h），不是关掉；
 *  清卡的本意是收走已经结束的通知，所以只点这些（进度卡以外的卡没有 `data-state`，一并算在内）。 */
export function dismissibleButtons(page: Page): Locator {
  return page.locator('[data-testid="notification-item"]:not([data-state="ongoing"]) [data-testid="notification-dismiss"]')
}
