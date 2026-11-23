// 300：设置页「维护」分区的五个动作，在真实流程里看效果。
//
// 数据用真实流程造（选歌页的 .osz 文件输入、隐藏菜单、设置页的皮肤导入、Mods 浮层里新建预设），动作从抽屉里点（抽屉开在选歌页上）。
// 然后看三样东西：存储是否清空（IndexedDB 里的条数）、选歌页列表是否照新的读（不重挂载：选歌页根节点上的记号还在）、提示是否出现。
// 危险钮：短按不到 500 ms 什么都不发生、框还开着；按满才执行（`ConfirmDialog` 的 `dangerous`，与皮肤删除、选歌页删除同一个组件）。
// 「恢复全部隐藏难度」不弹确认、不提示（官方 `BeatmapSettings.cs:69-74`），所以它的用例只看结果。
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSettings, openSettings } from './helpers/skin39c-manage'
import { hideRowViaMenu } from './helpers/panelMenu293'
import { expandSet } from './helpers/songSelect43o'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { importSkinFileInSettingsNoSwitch } from './helpers/skinImport'
import { buildOsz as buildSliderOsz, playSliderRound } from './helpers/results46'
import { storedScoreIds } from './helpers/libraryFacts'
import { installTrackTimeCapture } from './helpers/trackTime'
import { pause } from './helpers/skin39j'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'

const SET_TITLE = '300 维护分区 谱面集'

function buildOsu(opts: { version: string; setId: number; x?: number; title?: string }): string {
  const x = opts.x ?? 100
  const title = opts.title ?? SET_TITLE
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:maintenance-test
ArtistUnicode:maintenance-test
Creator:maintenance-test
Version:${opts.version}
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${x},100,300,5,0,0:0:0:0:
`
}

/** 最小合成 WAV：44 字节头加静音，够 `loadOszNarrow` 解析出 `audioFilename`。 */
function silentWav(): Uint8Array {
  const bytes = new Uint8Array(44 + 100)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true)
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true)
  view.setUint32(12, 0x20746d66, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, 44100 * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x61746164, true)
  view.setUint32(40, 100, true)
  return bytes
}

function buildOsz(entries: Record<string, string>): Buffer {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav() }
  for (const [filename, osuText] of Object.entries(entries)) files[filename] = new TextEncoder().encode(osuText)
  return Buffer.from(zipSync(files))
}

/** 最小 .osk：只有 skin.ini（名字与作者），导入即可进库。 */
function buildOsk(name: string): Buffer {
  const ini = `[General]\nName: ${name}\nAuthor: maintenance-test\n\n[Colours]\nCombo1: 1,2,3\n`
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(ini) }))
}

/** 读一个 IndexedDB 对象库的条数；库或对象库不存在就是 0。只读。
 *  库不存在时不去 open：`indexedDB.open(name)` 会建出一个没有对象库的空库，应用之后再要建对象库就对不上了。 */
async function idbCount(page: Page, dbName: string, storeName: string): Promise<number> {
  return page.evaluate(
    ({ db, store }: { db: string; store: string }) =>
      indexedDB.databases().then((all) =>
        all.some((info) => info.name === db)
          ? new Promise<number>((resolve, reject) => {
              const open = indexedDB.open(db)
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const handle = open.result
                if (!handle.objectStoreNames.contains(store)) {
                  handle.close()
                  resolve(0)
                  return
                }
                const req = handle.transaction(store, 'readonly').objectStore(store).count()
                req.onsuccess = () => {
                  handle.close()
                  resolve(req.result)
                }
                req.onerror = () => reject(req.error)
              }
            })
          : 0,
      ),
    { db: dbName, store: storeName },
  )
}

/** 维护动作会碰的对象库（库名 / 对象库名），连同它们旁边不该被动的：隐藏、已玩、收藏、旧版皮肤记录。前后各数一遍，证明每个动作只动它该动的库。 */
const MAINTENANCE_STORES = [
  ['osu-web-library', 'beatmapsets'],
  ['osu-web-library-meta', 'meta'],
  ['osu-web-library-hidden', 'hidden'],
  ['osu-web-library-lastplayed', 'lastplayed'],
  ['osu-web-favorites', 'favorites'],
  ['osu-web-scores', 'records'],
  ['osu-web-scores-replays', 'replays'],
  ['osu-web-mod-presets', 'presets'],
  ['osu-web-skin-library', 'skins'],
  ['osu-web-skin-library-meta', 'meta'],
  ['osu-web-skin', 'imported'],
] as const

type StoreCounts = Record<string, number>

/** 键是 `库名/对象库名`。 */
async function countStores(page: Page): Promise<StoreCounts> {
  const counts: StoreCounts = {}
  for (const [db, store] of MAINTENANCE_STORES) counts[`${db}/${store}`] = await idbCount(page, db, store)
  return counts
}

/** 前后两次计数里条数不同的库，按 `MAINTENANCE_STORES` 的顺序。 */
function changedStores(before: StoreCounts, after: StoreCounts): string[] {
  return Object.keys(before).filter((key) => before[key] !== after[key])
}

/** 把一个对象库握在一条读写事务里（`count()` 接力，事务不结束），直到 `releaseStore`。维护动作要读写同一个库，会排在它后面等，
 *  于是「动作进行中」的状态能停在屏上被看见。只在测试里用。 */
async function holdStore(page: Page, dbName: string, storeName: string): Promise<void> {
  await page.evaluate(
    ({ db, store }: { db: string; store: string }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(db)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const handle = open.result
          const tx = handle.transaction(store, 'readwrite')
          const objects = tx.objectStore(store)
          let released = false
          const pump = (): void => {
            if (released) return
            objects.count().onsuccess = pump
          }
          ;(window as Window & { __maint300Release?: () => void }).__maint300Release = () => {
            released = true
          }
          tx.oncomplete = () => handle.close()
          pump()
          resolve()
        }
      }),
    { db: dbName, store: storeName },
  )
}

async function releaseStore(page: Page): Promise<void> {
  await page.evaluate(() => (window as Window & { __maint300Release?: () => void }).__maint300Release?.())
}

/** 直接写一条「已游玩」记录（`lastplayed` 的值是时间戳，键是 md5；idb-keyval 的 `put(value, key)`）。删谱面不该动它。不走游玩流程。 */
async function seedLastPlayed(page: Page, md5: string): Promise<void> {
  await page.evaluate(
    ({ key }: { key: string }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('osu-web-library-lastplayed')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const handle = open.result
          const tx = handle.transaction('lastplayed', 'readwrite')
          tx.objectStore('lastplayed').put(Date.now(), key)
          tx.oncomplete = () => {
            handle.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { key: md5 },
  )
}

/** 选歌页根节点上打一个记号：整屏重挂载时记号会丢，列表照新的读而不重挂载时记号还在。 */
async function markSongSelectNode(page: Page): Promise<void> {
  await page.getByTestId('song-select').evaluate((el) => el.setAttribute('data-maint300-mark', 'kept'))
}

async function expectSongSelectNodeKept(page: Page): Promise<void> {
  await expect(page.getByTestId('song-select'), '选歌页没有重挂载（根节点上的记号还在）').toHaveAttribute('data-maint300-mark', 'kept')
}

/** 轮播（选歌页的集合列表 `beatmap-sets`）上的记号：列表节点被换掉（重挂载或整块换成空状态）记号就没了。只用在列表还在的场景。 */
async function markCarouselNode(page: Page): Promise<void> {
  await page.getByTestId('beatmap-sets').evaluate((el) => el.setAttribute('data-maint300-carousel', 'kept'))
}

async function expectCarouselNodeKept(page: Page): Promise<void> {
  await expect(page.getByTestId('beatmap-sets'), '轮播（集合列表）没有重挂载（节点上的记号还在）').toHaveAttribute('data-maint300-carousel', 'kept')
}

/** 危险钮：先等确认框的入场动画停稳（按着时按钮会被动移出），再按住 `holdMs` 毫秒。 */
async function holdConfirm(page: Page, holdMs: number): Promise<void> {
  await waitForConfirmDialogSettled(page)
  await page.getByTestId('confirm-dialog-confirm').click({ delay: holdMs })
}

/**
 * 暂停后继续。暂停那一刻指针在游玩区里、光标可见时，官方出恢复门（`resumeGateSkipped`，`gameplayPlayState.ts`）：
 * 门上点橙色光标放行（同 128 道）。门不出时（光标不可见或不在游玩区）Esc 直接继续。
 */
async function resumeFromPause(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect.poll(() => page.getByTestId('gameplay').getAttribute('data-play-state'), { timeout: 10000 }).toMatch(/^(playing|resumeGate)$/)
  if ((await page.getByTestId('gameplay').getAttribute('data-play-state')) === 'resumeGate') {
    const cursor = page.getByTestId('resume-cursor')
    await cursor.hover()
    await expect(cursor).toHaveAttribute('data-hovered', 'true')
    await cursor.click()
  }
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })
}

async function importSingleSet(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'maint300-single.osz',
    mimeType: 'application/octet-stream',
    buffer: buildOsz({ 'only.osu': buildOsu({ version: 'Only', setId: 830001 }) }),
  })
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1) // 唯一的集合自动选中并展开
}

test('维护分区：位于图形之后，四个小节、五个动作都在；搜「delete」命中四个删除动作，搜「restore」命中恢复全部隐藏难度', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)

  await expect(page.getByTestId('settings-section-maintenance')).toBeVisible()
  for (const id of ['restore-hidden', 'delete-beatmaps', 'delete-skins', 'delete-scores', 'delete-mod-presets']) {
    await expect(page.getByTestId(`settings-maintenance-${id}`)).toBeVisible()
  }

  await page.getByTestId('settings-search').fill('delete')
  for (const id of ['delete-beatmaps', 'delete-skins', 'delete-scores', 'delete-mod-presets']) {
    await expect(page.getByTestId(`settings-maintenance-${id}`)).toBeVisible()
  }
  await expect(page.getByTestId('settings-maintenance-restore-hidden')).toBeHidden()

  await page.getByTestId('settings-search').fill('restore')
  await expect(page.getByTestId('settings-maintenance-restore-hidden')).toBeVisible()
  await expect(page.getByTestId('settings-maintenance-delete-beatmaps')).toBeHidden()

  await page.getByTestId('settings-search').fill('')
  await closeSettings(page)
  expect(errors).toEqual([])
})

test('恢复全部隐藏难度：抽屉开在选歌页上点它，隐藏的难度回到列表，隐藏记录清空，选歌页不重挂载', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'maint300-double.osz',
    mimeType: 'application/octet-stream',
    buffer: buildOsz({
      'a.osu': buildOsu({ version: 'AlphaDiff', setId: 830002 }),
      'b.osu': buildOsu({ version: 'BetaDiff', setId: 830002, x: 200 }),
    }),
  })
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expandSet(page, SET_TITLE)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(2)
  await hideRowViaMenu(page, 'BetaDiff')
  await expect(page.getByTestId('beatmap-row').filter({ hasText: 'BetaDiff' })).toHaveCount(0)
  expect(await idbCount(page, 'osu-web-library-hidden', 'hidden')).toBe(1)

  await markSongSelectNode(page)
  await markCarouselNode(page)
  await openSettings(page)
  const before = await countStores(page)
  await page.getByTestId('settings-maintenance-restore-hidden').click()
  await expect.poll(() => idbCount(page, 'osu-web-library-hidden', 'hidden')).toBe(0)
  expect(changedStores(before, await countStores(page)), '恢复全部隐藏只动隐藏记录').toEqual(['osu-web-library-hidden/hidden'])
  await closeSettings(page)

  await expect(page.getByTestId('beatmap-row').filter({ hasText: 'BetaDiff' })).toHaveCount(1)
  await expectSongSelectNodeKept(page)
  await expectCarouselNodeKept(page)
  expect(errors).toEqual([])
})

test('删除全部谱面：短按确认钮无效、框还开着；按满才删，列表清空、谱面库与索引库都清空；隐藏与已玩记录保留，只动谱面库，选歌页不重挂载', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 一个集合两个难度：隐藏其中一个，再种一条已玩记录。删谱面之后两者都要留着（票面：删谱面不清隐藏和已玩）。
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'maint300-delete.osz',
    mimeType: 'application/octet-stream',
    buffer: buildOsz({
      'a.osu': buildOsu({ version: 'AlphaDiff', setId: 830004 }),
      'b.osu': buildOsu({ version: 'BetaDiff', setId: 830004, x: 200 }),
    }),
  })
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expandSet(page, SET_TITLE)
  await hideRowViaMenu(page, 'BetaDiff')
  await expect(page.getByTestId('beatmap-row').filter({ hasText: 'BetaDiff' })).toHaveCount(0)
  await seedLastPlayed(page, 'maint300-played')
  expect(await idbCount(page, 'osu-web-library', 'beatmapsets')).toBe(1)
  expect(await idbCount(page, 'osu-web-library-hidden', 'hidden')).toBe(1)
  expect(await idbCount(page, 'osu-web-library-lastplayed', 'lastplayed')).toBe(1)

  await markSongSelectNode(page)
  await openSettings(page)
  const before = await countStores(page)
  await page.getByTestId('settings-maintenance-delete-beatmaps').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()

  await holdConfirm(page, 120)
  await expect(page.getByTestId('confirm-dialog'), '短按不执行，框还开着').toBeVisible()
  expect(await idbCount(page, 'osu-web-library', 'beatmapsets')).toBe(1)

  await holdConfirm(page, 900)
  await expect(page.getByText('已删除全部谱面！')).toBeVisible()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect.poll(() => idbCount(page, 'osu-web-library', 'beatmapsets')).toBe(0)
  expect(await idbCount(page, 'osu-web-library-meta', 'meta')).toBe(0)
  expect(changedStores(before, await countStores(page)), '删谱面只动谱面库与索引库').toEqual(['osu-web-library/beatmapsets', 'osu-web-library-meta/meta'])
  expect(await idbCount(page, 'osu-web-library-hidden', 'hidden'), '隐藏记录保留').toBe(1)
  expect(await idbCount(page, 'osu-web-library-lastplayed', 'lastplayed'), '已玩记录保留').toBe(1)

  // 库已经是空的：再删一次，给「没有可删」的提示。
  await page.getByTestId('settings-maintenance-delete-beatmaps').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('没有可删除的谱面！')).toBeVisible()

  await closeSettings(page)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(0)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await expectSongSelectNodeKept(page)
  expect(errors).toEqual([])
})

test('删除全部皮肤：导入一套，删除全部后皮肤库与索引都清空，提示「已删除」；再删一次提示「没有可删」；只动皮肤库', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await importSkinFileInSettingsNoSwitch(page, buildOsk('Maint300 Skin'), 'maint300.osk')
  await expect.poll(() => idbCount(page, 'osu-web-skin-library-meta', 'meta')).toBe(1)

  const before = await countStores(page)
  await page.getByTestId('settings-maintenance-delete-skins').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('已删除全部皮肤！')).toBeVisible()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect.poll(() => idbCount(page, 'osu-web-skin-library-meta', 'meta')).toBe(0)
  expect(await idbCount(page, 'osu-web-skin-library', 'skins')).toBe(0)
  expect(changedStores(before, await countStores(page)), '删皮肤只动皮肤库').toEqual(['osu-web-skin-library/skins', 'osu-web-skin-library-meta/meta'])

  await page.getByTestId('settings-maintenance-delete-skins').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('没有可删除的皮肤！')).toBeVisible()

  await closeSettings(page)
  expect(errors).toEqual([])
})

test('删除全部模组预设：没有预设时给「没有可删」提示；有预设时删光，提示「已删除」，Mods 浮层里的预设卡同时消失；选歌页与轮播不重挂载', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSingleSet(page) // Mods 浮层要有选中的谱面才能打开（与 22j 同一前提）
  await openSettings(page)
  await page.getByTestId('settings-maintenance-delete-mod-presets').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('没有可删除的模组预设！')).toBeVisible()
  await closeSettings(page)

  // 真实流程建一份预设：Mods 浮层 → 「+」→ 填名字 → 保存。浮层保持打开，之后在它上面开设置页删除。
  await page.getByTestId('footer-mods').click()
  await page.getByTestId('mod-chip-hd').click() // 「+」要求当前至少选中一个 mod（`ModPresetColumn.svelte` 的 `addDisabled`）
  await expect(page.getByTestId('mod-chip-hd')).toHaveClass(/active/)
  await page.getByTestId('mod-preset-add').click()
  await expect(page.getByTestId('mod-preset-popover')).toBeVisible()
  await page.getByTestId('mod-preset-name').fill('Maint300 Preset')
  await page.getByTestId('mod-preset-submit').click()
  await expect(page.getByTestId('mod-preset-card')).toHaveCount(1)
  expect(await idbCount(page, 'osu-web-mod-presets', 'presets')).toBe(1)

  // 记号只在最后这一次删除前打：预设的建立（Mods 浮层）不算在被测的动作里。
  await markSongSelectNode(page)
  await markCarouselNode(page)
  await openSettings(page)
  const before = await countStores(page)
  await page.getByTestId('settings-maintenance-delete-mod-presets').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('已删除全部模组预设！')).toBeVisible()
  await expect.poll(() => idbCount(page, 'osu-web-mod-presets', 'presets')).toBe(0)
  expect(changedStores(before, await countStores(page)), '删模组预设只动预设库').toEqual(['osu-web-mod-presets/presets'])
  await closeSettings(page)
  await expect(page.getByTestId('mod-preset-card')).toHaveCount(0)
  // 预设与谱面库无关：选歌页不整体刷新，轮播不重挂载（只通知 ModPresetColumn）。
  await expectSongSelectNodeKept(page)
  await expectCarouselNodeKept(page)
  expect(errors).toEqual([])
})

test('删除全部成绩：真实打一局到结算页、回选歌页，然后删全部成绩：成绩记录与回放都清空，选歌页不重挂载', async ({ page }) => {
  // 打一局要读判定视角的音轨时间（`playSliderRound` → `waitUntilTrackTime`），钩子只在导航前装好才有。
  await installTrackTimeCapture(page)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'maint300-score.osz', mimeType: 'application/octet-stream', buffer: buildSliderOsz(830003) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'hold')
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => storedScoreIds(page)).toHaveLength(1)
  expect(await idbCount(page, 'osu-web-scores-replays', 'replays')).toBe(1)

  await markSongSelectNode(page)
  await markCarouselNode(page)
  await openSettings(page)
  const before = await countStores(page)
  await page.getByTestId('settings-maintenance-delete-scores').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('已删除全部成绩！')).toBeVisible()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect.poll(() => storedScoreIds(page)).toHaveLength(0)
  expect(await idbCount(page, 'osu-web-scores-replays', 'replays')).toBe(0)
  expect(changedStores(before, await countStores(page)), '删成绩只动成绩记录与回放').toEqual(['osu-web-scores/records', 'osu-web-scores-replays/replays'])

  await page.getByTestId('settings-maintenance-delete-scores').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('没有可删除的成绩！')).toBeVisible()

  await closeSettings(page)
  await expectSongSelectNodeKept(page)
  await expectCarouselNodeKept(page)
  expect(errors).toEqual([])
})

test('维护动作进行中：五个按钮全部置灰，动作跑完再恢复（官方 BeatmapSettings.cs:30-34）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSingleSet(page)
  await openSettings(page)
  // 删除要读谱面库；把它握在一条读写事务里，动作会停在「读库」这一步，置灰的状态才停得住、看得见。
  await holdStore(page, 'osu-web-library', 'beatmapsets')
  await page.getByTestId('settings-maintenance-delete-beatmaps').click()
  await holdConfirm(page, 900)
  const buttons = ['restore-hidden', 'delete-beatmaps', 'delete-skins', 'delete-scores', 'delete-mod-presets'] as const
  for (const id of buttons) await expect(page.getByTestId(`settings-maintenance-${id}`), `动作进行中「${id}」应当置灰`).toBeDisabled()
  await releaseStore(page)
  await expect(page.getByText('已删除全部谱面！')).toBeVisible()
  for (const id of buttons) await expect(page.getByTestId(`settings-maintenance-${id}`), `动作跑完「${id}」应当恢复`).toBeEnabled()
  await closeSettings(page)
  expect(errors).toEqual([])
})

test('暂停中删全部谱面：从工具栏打开设置删谱面；继续、打完一局，成绩照常写入，结算页与选歌页都正常', async ({ page }) => {
  // 打一局要读判定视角的音轨时间（`playSliderRound` → `waitUntilTrackTime`），钩子只在导航前装好才有。
  await installTrackTimeCapture(page)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'maint300-pause.osz', mimeType: 'application/octet-stream', buffer: buildSliderOsz(830005) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.getByTestId('start-difficulty').first().click()
  await waitForGameplayPlaying(page)
  await waitUntilTrackTime(page, 1000)
  // 门上的橙色光标取的是游玩光标最后记下的位置（`Gameplay.svelte` 的 `showResumeGate` 取 `lastCursorX/Y`，由 `stagePointerMoveHandler` 在游玩区的指针移动里记）。
  // 暂停之后挪指针，光标没有跟过去：远端 a73834 的单条门禁里，挪到中间后光标仍在工具栏「设置」下面。所以先在游玩中把指针挪到游玩区中间，再暂停。
  const box = await page.getByTestId('playfield-stage').boundingBox()
  if (box === null) throw new Error('看不到游玩区')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
  await pause(page)
  // 暂停时工具栏是收着的；Ctrl+T 照常（只有判定中工具栏快捷键才禁用，官方 Toolbar.cs:301-303），再从工具栏打开设置。
  await page.keyboard.press('Control+t')
  await openSettings(page)
  await page.getByTestId('settings-maintenance-delete-beatmaps').click()
  await holdConfirm(page, 900)
  await expect.poll(() => idbCount(page, 'osu-web-library', 'beatmapsets')).toBe(0)
  // 暂停中不在选歌页：`closeSettings` 会等选歌页出现，这里只关抽屉，等它收起来。
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await resumeFromPause(page)
  await playSliderRound(page, 'hold')
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => storedScoreIds(page)).toHaveLength(1)
  expect(errors).toEqual([])
})

test('删除全部谱面失败（存储报配额错误）：谱面还在、弹出存储失败提示，五个按钮全部恢复可点；修好以后再点一次能删掉', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSingleSet(page)
  await openSettings(page)
  // 只让谱面库的删除失败（配额类错误走正常的存储失败提示）；数一下失败了几次，好知道动作真的跑到了失败那一步。
  await page.evaluate(() => {
    const w = window as Window & { __maint300Failures?: number; __maint300RestoreDelete?: () => void }
    w.__maint300Failures = 0
    const proto = IDBObjectStore.prototype
    const original = proto.delete
    proto.delete = function (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange): IDBRequest<undefined> {
      if (this.name === 'beatmapsets') {
        w.__maint300Failures = (w.__maint300Failures ?? 0) + 1
        throw new DOMException('injected quota failure', 'QuotaExceededError')
      }
      return original.call(this, query)
    }
    w.__maint300RestoreDelete = () => {
      proto.delete = original
    }
  })
  await page.getByTestId('settings-maintenance-delete-beatmaps').click()
  await holdConfirm(page, 900)
  await expect.poll(() => page.evaluate(() => (window as Window & { __maint300Failures?: number }).__maint300Failures ?? 0)).toBeGreaterThan(0)
  await expect(page.getByText('存储空间不足，数据没有保存下来')).toBeVisible()
  expect(await idbCount(page, 'osu-web-library', 'beatmapsets'), '失败时一条都没删掉').toBe(1)
  const buttons = ['restore-hidden', 'delete-beatmaps', 'delete-skins', 'delete-scores', 'delete-mod-presets'] as const
  for (const id of buttons) await expect(page.getByTestId(`settings-maintenance-${id}`), `失败后「${id}」应当恢复可点`).toBeEnabled()

  await page.evaluate(() => (window as Window & { __maint300RestoreDelete?: () => void }).__maint300RestoreDelete?.())
  await page.getByTestId('settings-maintenance-delete-beatmaps').click()
  await holdConfirm(page, 900)
  await expect(page.getByText('已删除全部谱面！')).toBeVisible()
  await expect.poll(() => idbCount(page, 'osu-web-library', 'beatmapsets')).toBe(0)
  await closeSettings(page)
  expect(errors).toEqual([])
})
