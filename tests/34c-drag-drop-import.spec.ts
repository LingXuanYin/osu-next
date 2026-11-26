// 34c 段 B + 段 C：把 .osz / .osk 拖进窗口、整文件夹导入、游玩中排队——从真实入口出发的端到端。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）与票面「第一阶段审查」裁定：
//   - 拖放是全窗口的：`OsuGame.cs:370`、`:374-406`；按扩展名分发，没人认领的静默忽略（`OsuGameBase.Importing.cs:28-43`，不通知）；
//   - 目录：顶层归档按扩展名、直接含 `.osu` 的子目录整个算一个集合、更深层的归档不收（`FileImportScreen.cs:160-163`、`:193-197`，`LegacyBeatmapImporter.cs`）；
//   - 游玩中排队：本地游玩状态不是 NotPlaying（含 break）时导入暂停（`OsuGame.cs:448-453`，`RealmArchiveModelImporter.cs:619-640`）；
//   - 拖入文件夹照官方忽略（裁定 7）；
//   - 皮肤（段 C，裁定 5）：`.osk` 另成一批进皮肤库（`importFlow.ts` → `currentSkin.ts` 的 `importSkin`，设置页同一条路径），多个全部进库；导入不切换，点完成通知才切；`.zip` 静默忽略； // zip-negative
//     官方导入不切换当前皮肤，完成通知被点了才切到第一个（`RealmArchiveModelImporter.cs:181-188`、`OsuGame.cs:1069`、`:677-688`）；
//     皮肤批次同样在游玩中排队（`OsuGame.cs:450-452` 三个导入器一起暂停，文案 `RealmArchiveModelImporter.cs:626`）。
//
// 拖放事件怎么派发见 `tests/helpers/dragDrop34c.ts` 头注释：主路径是 CDP `Input.dispatchDragEvent`（可信事件、磁盘上的真实文件与目录，
// drop 没被 preventDefault 时浏览器真的会导航走）；文字拖动与子元素之间的 dragenter / dragleave 成对计数用脚本合成的 DragEvent。
// 目录导入走真实的 `<input type="file" webkitdirectory>`：`setInputFiles(<目录路径>)`，Playwright 为它带上每个文件的 `webkitRelativePath`。
// 夹具全部是本文件现造的合成 `.osz` / 文件夹，生成在 `.tmp/34c-fixtures/` 下，用完删掉；不用社区谱面。
//
// 先红后绿：分类、规划、打包、闸门、一次只读一份、通知文案的先红证据在单测接缝上（`src/storage/importFlow.test.mts`、`importSources.test.mts`、
// `importGate.test.mts`、`src/shell/fileDrag.test.mts`）；本文件守接线：`window` 的监听、覆盖层、`App` 把游玩状态交给闸门、选歌页的两个文件输入。
import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { dropdownLabels, selectedLabelOf } from './helpers/dropdown'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, buildSolidColorPng, toneWav } from './helpers/menu05b'
import { waitForGameplayPlaying, seekToTrackTime } from './helpers/gameplayReady'
import { closeSongSelectMods } from './helpers/songSelect43d'
import {
  cdpDrag,
  cdpDropPaths,
  fireDrag,
  installProgressRecorder,
  installReadMeter,
  readLibrary,
  readProgressLog,
  readReadMeter,
} from './helpers/dragDrop34c'

const FIXTURE_ROOT = path.resolve('.tmp/34c-fixtures')

function osuText(setId: number, version: string, title: string): string {
  return buildMenuTestOsu({ setId, version, title, previewTimeMs: 0, lastObjectTimeMs: 1500 })
}

/** 一份合成 .osz（一个难度，难度文件名 = 去掉扩展名的文件名 + .osu）。`setId`、标题互异，入库后是互不替换的独立集合。 */
function oszFile(name: string, setId: number, title: string): { name: string; buffer: Buffer } {
  const stem = name.replace(/\.[^.]+$/, '')
  return { name, buffer: buildMenuTestOsz({ [`${stem}.osu`]: osuText(setId, `v${setId}`, title) }, toneWav(2)) }
}

/** 把文件写到 `.tmp/34c-fixtures/<group>/`，返回绝对路径（CDP 拖放要磁盘上的真实路径）。 */
function writeFixtures(group: string, files: readonly { name: string; buffer: Buffer }[]): string[] {
  const dir = path.join(FIXTURE_ROOT, group)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  return files.map((f) => {
    fs.writeFileSync(path.join(dir, f.name), f.buffer)
    return path.join(dir, f.name)
  })
}

const notificationCards = (page: Page) => page.getByTestId('notification-item')
const overlay = (page: Page) => page.getByTestId('file-drop-overlay')

/** 一份合成的皮肤包（skin.ini + 一张 16×16 的 hitcircle），名字、文件名同源：文件名去掉扩展名 = skin.ini 的名字 = 皮肤库里的名字（显示名另带作者，见 `shown`）。
 */
function oskFile(name: string, combo: string): { name: string; buffer: Buffer } {
  const ini = `[General]\nName: ${name}\nAuthor: 34c-tester\n\n[Colours]\nCombo1: ${combo}\n`
  const zip = zipSync({ 'skin.ini': new TextEncoder().encode(ini), 'hitcircle.png': buildSolidColorPng(16, 16, [255, 255, 255]) })
  return { name: `${name}.osk`, buffer: Buffer.from(zip) }
}

/** 48x：设置页下拉的条目与只导入一套时的完成通知用显示名 = 官方 `SkinInfo.ToString`「名字 (作者)」（SkinSection.cs:134、RealmArchiveModelImporter.cs:179）；
 *  `__owSkinProbe` 的 `list` / `appliedName` 与多套时「点击使用「…」」里的仍是名字。夹具的作者都是 `34c-tester`。 */
const shown = (name: string): string => `${name} (34c-tester)`

interface SkinProbe {
  selectedId: string
  appliedName: string | null
  list: string[]
}
/** `App.svelte` 的 `window.__owSkinProbe`：游玩画面真正取皮肤的那个对象与皮肤库列表（内存里的，不是设置页的状态）。 */
const skinProbe = (page: Page): Promise<SkinProbe> => page.evaluate(() => (window as unknown as { __owSkinProbe: () => SkinProbe }).__owSkinProbe())

/** 设置里存下来的当前皮肤 id（真实 IndexedDB `settings/kv`，由 `bindPersistence` 防抖写回；同 `tests/39l-skin-library.spec.ts` 的 `storedSkinId`）。 */
const storedSkinId = (page: Page): Promise<unknown> =>
  page.evaluate(
    (key) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('kv')) {
            db.close()
            resolve(undefined)
            return
          }
          const req = db.transaction('kv', 'readonly').objectStore('kv').get(key)
          req.onsuccess = () => {
            db.close()
            resolve(req.result)
          }
          req.onerror = () => {
            db.close()
            reject(req.error)
          }
        }
      }),
    SETTINGS_SCHEMA.currentSkinId.key,
  )

async function openSettingsDrawer(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}
/** 设置页「当前皮肤」下拉（46i 起是共用下拉组件，读法见 `tests/helpers/dropdown.ts`）里的各项文字与当前显示的那一项（读界面上的下拉，不读存储）。 */
const skinSelect = (page: Page) => page.getByTestId('settings-skin-select')
const skinListTexts = (page: Page): Promise<string[]> => dropdownLabels(skinSelect(page))
const selectedSkinText = async (page: Page): Promise<string> => ((await selectedLabelOf(skinSelect(page)).textContent()) ?? '').trim()

/** 12 秒的合成歌，休息段 [1000, 3000]，圆在 4000–11000 每秒一个（HP 0，不会失败）：游玩中拖入用它开一局。
 *  57：开场时刻是首个圆 − 2000 = 2000，E7 / E9e 要在判定区间（3000，开场之后、休息段之外）里等 1.5 s 以上，所以圆铺到 11000，不能像 `38h` 的 `buildGateOsz` 那样只有一个。 */
function playableOsz(setId: number): { name: string; mimeType: string; buffer: Buffer } {
  const wavDataUri = synthSoundDataUri({ durationMs: 12_000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:34c play set
TitleUnicode:34c play set
Artist:34c-agent
ArtistUnicode:34c-agent
Creator:34c-agent
Version:play
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,1000,3000

[HitObjects]
200,150,4000,5,0,0:0:0:0:
200,150,5000,1,0,0:0:0:0:
200,150,6000,1,0,0:0:0:0:
200,150,7000,1,0,0:0:0:0:
200,150,8000,1,0,0:0:0:0:
200,150,9000,1,0,0:0:0:0:
200,150,10000,1,0,0:0:0:0:
200,150,11000,1,0,0:0:0:0:
`
  return { name: 'play34c.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync({ 'play.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes })) }
}

test.describe('34c 窗口级拖放（整窗接受，.osz / .olz 进库）', () => {
  test('E1 选歌页：拖入一份 .osz → 进库（重载仍在）、进度卡走到完成；dragenter / dragover / drop 都被 preventDefault', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    expect(await readLibrary(page), '前提：库是空的').toEqual([])
    await page.evaluate(() => ((window as unknown as { __ow34cMarker?: string }).__ow34cMarker = 'still-here'))

    await cdpDropPaths(page, writeFixtures('e1', [oszFile('e1.osz', 934_101, '34c E1 set')]))

    const done = notificationCards(page).filter({ hasText: '导入完成' })
    await expect(done, '进度卡走到完成').toHaveCount(1, { timeout: 20_000 })
    expect(await readLibrary(page)).toEqual([{ filename: 'e1.osz', difficulties: ['e1.osu'] }])
    await expect(page.getByTestId('beatmap-sets'), '选歌页此刻挂着，订阅了导入结果：列表直接刷新').toContainText('34c E1 set', { timeout: 10_000 })
    expect(await page.evaluate(() => (window as unknown as { __ow34cMarker?: string }).__ow34cMarker), '页面没有被导航走（标记还在）：drop 被 preventDefault，浏览器没去打开那个文件').toBe('still-here')

    await page.reload()
    expect(await readLibrary(page), '重载之后谱面还在库里').toEqual([{ filename: 'e1.osz', difficulties: ['e1.osu'] }])
    expect(errors).toEqual([])
    // 拔线：`FileDropOverlay.svelte` 去掉 `drop` 的监听 ⇒ 谱面不进库，这一条红；`onDrop` 里去掉 `event.preventDefault()` ⇒ 浏览器把 .osz 当文件打开 / 下载，页面标记没了（可信事件才有这个默认动作）。
  })

  test('E1b 主菜单上拖入：整窗都接受，不只是选歌页；之后进选歌页能看到它', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await cdpDropPaths(page, writeFixtures('e1b', [oszFile('menu.osz', 934_102, '34c menu drop')]))
    await expect(notificationCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    expect((await readLibrary(page)).map((e) => e.filename)).toEqual(['menu.osz'])
    await page.getByTestId('menu-logo').click()
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('beatmap-sets')).toContainText('34c menu drop', { timeout: 10_000 })
    expect(errors).toEqual([])
    // 拔线：把监听改成只在选歌页挂（`FileDropOverlay` 从 `App.svelte` 挪进 `SongSelect.svelte`）⇒ 主菜单上拖入不进库，这一条红。
  })

  test('E1c .olz 与大写扩展名（.OSZ）同样进库；一次拖多个，按给定顺序逐个处理', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await cdpDropPaths(page, writeFixtures('e1c', [oszFile('a.olz', 934_111, '34c olz'), oszFile('B.OSZ', 934_112, '34c upper')]))
    await expect(notificationCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    expect((await readLibrary(page)).map((e) => e.filename)).toEqual(['B.OSZ', 'a.olz'])
    expect(errors).toEqual([])
    // 拔线：`classifyImportName` 不认 `.olz` / 不转小写 ⇒ 对应的那一份不进库，这一条红（单测 `importSources.test.mts` 同时红）。
  })

  test('E2 拖入 .txt（连同成绩与别的格式）：不崩、不出通知、不进库；drop 同样被 preventDefault（浏览器不会去打开它）', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.evaluate(() => ((window as unknown as { __ow34cMarker?: string }).__ow34cMarker = 'still-here'))
    const url = page.url()
    await cdpDropPaths(
      page,
      writeFixtures('e2', [
        { name: 'notes.txt', buffer: Buffer.from('hello') },
        { name: 'archive.rar', buffer: Buffer.from('not really an archive') },
        { name: 'replay.osr', buffer: Buffer.from('not really a replay') },
      ]),
    )
    await page.waitForTimeout(800)
    await expect(notificationCards(page), '静默（裁定 1）：不出任何通知').toHaveCount(0)
    expect(await readLibrary(page)).toEqual([])
    expect((await skinProbe(page)).list, '皮肤库也没有动').toEqual(['内置默认外观', '随机皮肤'])
    expect(await page.evaluate(() => (window as unknown as { __ow34cMarker?: string }).__ow34cMarker), '页面没有被导航走：不认的文件也要拦下默认动作，否则浏览器会打开 / 下载它').toBe('still-here')
    expect(page.url()).toBe(url)
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(overlay(page), '放下之后覆盖层已收起').toHaveCount(0)
    expect(errors).toEqual([])
    // 拔线：`importDroppedFiles` 里对不认的文件 `pushInfo` ⇒ 出通知，这一条红；`classifyImportName` 把一切都当谱面 ⇒ 坏文件失败卡出现 / 不是 0 张卡，这一条红；
    // `onDrop` 不 preventDefault ⇒ 浏览器去打开 notes.txt，页面标记没了，这一条红。
  })

  test('E3 拖入文件夹：照官方忽略（名字以 .osz 结尾的文件夹也不当归档去读，里面的东西也不收）；同一次拖进来的文件照常导入', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const [file] = writeFixtures('e3', [oszFile('with-folder.osz', 934_131, '34c E3 set')])
    const folder = path.join(FIXTURE_ROOT, 'e3', 'Songs.osz') // 一个真实的目录，名字以 .osz 结尾
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'inner.osz'), oszFile('inner.osz', 934_132, '34c E3 inner').buffer)
    await cdpDropPaths(page, [folder, file])
    await expect(notificationCards(page).filter({ hasText: '导入完成' }), '只有文件那一份').toHaveCount(1, { timeout: 20_000 })
    await expect(notificationCards(page).filter({ hasText: '失败' }), '目录没有被当成归档去读（读失败会出「1 个文件导入失败」）').toHaveCount(0)
    expect((await readLibrary(page)).map((e) => e.filename)).toEqual(['with-folder.osz'])
    expect(errors).toEqual([])
    // 拔线：`filesFromDrop` 不看 `isDirectory`（真实目录条目的 `webkitGetAsEntry().isDirectory` 为真，探针读到过）⇒ `Songs.osz` 进了导入、读失败，出「1 个文件导入失败」的错误卡，这一条红（单测 `fileDrag.test.mts` 同时红）。
  })
})

test.describe('34c 拖入时的覆盖层', () => {
  test('E4 dragenter（带文件）出现；子元素之间进出不闪；dragleave 回到 0 收起；drop 收起；只拖文字不出现', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const payload = { files: [oszFile('ov-fake.osz', 934_122, '34c overlay fake')] }

    await expect(overlay(page), '前提：平时没有').toHaveCount(0)
    await fireDrag(page, ['dragenter'], { text: 'just some text' })
    await page.waitForTimeout(300)
    await expect(overlay(page), '只拖文字（types 里没有 Files）不出现').toHaveCount(0)

    const [real] = writeFixtures('e4', [oszFile('ov.osz', 934_121, '34c overlay')])
    await cdpDrag(page, 'dragEnter', [real])
    await expect(overlay(page), '真实拖入：dragenter 之后出现').toBeVisible()
    await expect(overlay(page)).toContainText('松开以导入谱面')
    await cdpDrag(page, 'dragOver', [real])

    // 此刻计数 = 1。进入第二层元素：浏览器先对子元素发 dragenter、再对父元素发 dragleave——1 → 2 → 1，不能收起。
    // （CDP 的 dragCancel 在页面里不产生任何事件，探针读到 0 条；离开用合成的 dragleave 验。）
    await fireDrag(page, ['dragenter', 'dragleave'], payload)
    await page.waitForTimeout(400)
    await expect(overlay(page), '计数 1 → 2 → 1：仍在').toBeVisible()
    await fireDrag(page, ['dragleave'], payload)
    await expect(overlay(page), '计数回到 0：收起').toHaveCount(0)

    // 再拖进来（合成 dragenter 记 1，CDP 的 dragEnter 再记 1），放下：不论计数是几都归零。
    await fireDrag(page, ['dragenter', 'dragover'], payload)
    await expect(overlay(page)).toBeVisible()
    await cdpDropPaths(page, [real])
    await expect(overlay(page), 'drop 之后收起（计数归零）').toHaveCount(0)
    await expect(notificationCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    expect(errors).toEqual([])
    // 拔线：`drop` 里不把计数归零（`nextDragDepth` 的 drop 分支去掉）⇒ 放下之后覆盖层还在，这一条红；去掉 `hasFiles` 判断 ⇒ 只拖文字也出现，这一条红。
  })
})

/** 在 `.tmp/34c-fixtures/<name>/` 下造一份目录夹具，返回所选目录的路径：
 *  顶层 `top1.osz`、`top2.osz`（合成）、`broken.osz`（不是 zip）、`readme.txt`、`34c Dir Skin.osk`（合成皮肤，顶层的皮肤包也导入）；
 *  `Group/deep.osz`（合成，更深层，不该收）；`SetA/`（直接含两个 .osu 与音频，`img/bg.png` 在下一层）＝ 一个集合文件夹。 */
function writeDirectoryFixture(name: string): string {
  const dir = path.join(FIXTURE_ROOT, name, 'Songs34c')
  fs.rmSync(path.join(FIXTURE_ROOT, name), { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'Group'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'SetA', 'img'), { recursive: true })
  for (const [file, setId] of [['top1', 934_201], ['top2', 934_202]] as const) {
    fs.writeFileSync(path.join(dir, `${file}.osz`), buildMenuTestOsz({ [`${file}.osu`]: osuText(setId, `v${setId}`, `34c ${file}`) }, toneWav(2)))
  }
  fs.writeFileSync(path.join(dir, 'broken.osz'), 'this is not a zip archive')
  fs.writeFileSync(path.join(dir, 'readme.txt'), 'ignored')
  const skin = oskFile('34c Dir Skin', '10,200,90')
  fs.writeFileSync(path.join(dir, skin.name), skin.buffer)
  fs.writeFileSync(path.join(dir, 'Group', 'deep.osz'), buildMenuTestOsz({ 'deep.osu': osuText(934_299, 'deep', '34c deep') }, toneWav(2)))
  fs.writeFileSync(path.join(dir, 'SetA', 'easy.osu'), osuText(934_210, 'Easy', '34c SetA'))
  fs.writeFileSync(path.join(dir, 'SetA', 'hard.osu'), osuText(934_210, 'Hard', '34c SetA'))
  fs.writeFileSync(path.join(dir, 'SetA', 'audio.wav'), toneWav(2))
  fs.writeFileSync(path.join(dir, 'SetA', 'img', 'bg.png'), buildSolidColorPng(4, 4, [10, 20, 30]))
  return dir
}

test.afterAll(() => {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true })
})

test.describe('34c 目录导入（webkitdirectory）', () => {
  test('E5 选一个目录：顶层归档与集合文件夹进库，坏文件跳过其余完成，深层归档没进，进度逐个出现', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const dir = writeDirectoryFixture('e5')
    await gotoSongSelect(page)
    await installProgressRecorder(page)
    await page.getByTestId('osz-directory-input').setInputFiles(dir)

    await expect(notificationCards(page).filter({ hasText: '导入完成，1 个失败' }), '4 个单元（3 个顶层归档 + 1 个集合文件夹），1 个坏的').toHaveCount(1, { timeout: 30_000 })
    expect(await readLibrary(page)).toEqual([
      { filename: 'SetA.osz', difficulties: ['easy.osu', 'hard.osu'] },
      { filename: 'top1.osz', difficulties: ['top1.osu'] },
      { filename: 'top2.osz', difficulties: ['top2.osu'] },
    ])
    const messages = (await readProgressLog(page)).map((s) => s.message)
    // 118 E-16：进度文案照官方形状改了（RealmArchiveModelImporter.cs:116 准备中、:139 已完成 k/N），原值「正在导入 k/共 N 个」。
    for (const expected of ['正在导入谱面：准备中…', '正在导入谱面：已完成 1/4', '正在导入谱面：已完成 2/4', '正在导入谱面：已完成 3/4']) {
      expect(messages, `进度逐个出现：${expected}`).toContain(expected)
    }
    await expect(notificationCards(page).filter({ hasText: '1 个文件导入失败' }), '坏文件的汇总在错误卡里').toHaveCount(1)
    await expect(page.getByTestId('import-error')).toContainText('1 个文件导入失败')
    await expect(page.getByTestId('beatmap-sets')).toContainText('34c SetA', { timeout: 10_000 })
    await expect(notificationCards(page).filter({ hasText: `已导入皮肤「${shown('34c Dir Skin')}」` }), '顶层的皮肤包按扩展名走皮肤批次').toHaveCount(1, { timeout: 20_000 })
    expect((await skinProbe(page)).list).toContain('34c Dir Skin')
    expect(errors).toEqual([])
    // 拔线：`importDirectory` 去掉集合文件夹分支 ⇒ `SetA.osz` 不在库里；`planDirectoryImport` 改成递归全收 ⇒ `deep.osz` 进库；去掉坏文件的 catch ⇒ 其余不完成。三条都红在上面的库内容断言上。
  })

  test('E5b 点「选项」里的「导入文件夹」：打开的文件选择器是目录选择（webkitdirectory）', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('footer-options').click()
    await expect(page.getByTestId('footer-import-directory')).toBeVisible()
    const chooserPromise = page.waitForEvent('filechooser')
    await page.getByTestId('footer-import-directory').click()
    const chooser = await chooserPromise
    expect(await chooser.element().evaluate((el) => (el as HTMLInputElement).webkitdirectory), '它点开的是带 webkitdirectory 的那个输入').toBe(true)
    expect(errors).toEqual([])
    // 拔线：按钮的 `onclick` 改成点 `fileInput`（普通多选） ⇒ `webkitdirectory` 为假，这一条红。
  })

  test('E6 目录里什么谱面都没有（只有说明文件与更深层的归档）：给一句「没有找到可导入的谱面」，不出进度卡', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const dir = path.join(FIXTURE_ROOT, 'e6', 'Empty34c')
    fs.rmSync(path.join(FIXTURE_ROOT, 'e6'), { recursive: true, force: true })
    fs.mkdirSync(path.join(dir, 'Group'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'readme.txt'), 'nothing to import here')
    fs.writeFileSync(path.join(dir, 'Group', 'deep.osz'), buildMenuTestOsz({ 'deep.osu': osuText(934_399, 'deep', '34c deep') }, toneWav(2)))
    await gotoSongSelect(page)
    await page.getByTestId('osz-directory-input').setInputFiles(dir)
    await expect(notificationCards(page).filter({ hasText: '没有找到可导入的谱面' })).toHaveCount(1, { timeout: 10_000 })
    await expect(notificationCards(page).filter({ hasText: '正在导入' }), '没有进度卡').toHaveCount(0)
    expect(await readLibrary(page)).toEqual([])
    expect(errors).toEqual([])
    // 拔线：`importDirectory` 去掉空结果的 `pushInfo` ⇒ 没有这句，这一条红。
  })
})

test.describe('34c 一次只读一份字节', () => {
  test('E8 目录导入全程：同一时刻在读的文件数最多 1；第一条进度出现时只发起了不多于 1 次读', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const dir = writeDirectoryFixture('e8')
    await gotoSongSelect(page)
    await installReadMeter(page)
    await installProgressRecorder(page)
    await page.getByTestId('osz-directory-input').setInputFiles(dir)
    await expect(notificationCards(page).filter({ hasText: '导入完成，1 个失败' })).toHaveCount(1, { timeout: 30_000 })
    await expect(notificationCards(page).filter({ hasText: `已导入皮肤「${shown('34c Dir Skin')}」` }), '皮肤批排在谱面批后面，读完它才算全程').toHaveCount(1, { timeout: 30_000 })
    const meter = await readReadMeter(page)
    // 读的次数：3 个顶层归档各 1 次 + 集合文件夹 4 个文件各 1 次（easy.osu、hard.osu、audio.wav、img/bg.png）+ 顶层的皮肤包 1 次 = 8；深层归档、readme 一次都不读。
    expect(meter.started, '只读该读的：3 个顶层归档 + 集合文件夹的 4 个文件 + 1 个皮肤包').toBe(8)
    expect(meter.max, '同一时刻最多一份在读').toBe(1)
    const first = (await readProgressLog(page)).find((s) => s.message === '正在导入谱面：准备中…')
    expect(first, '前提：录到了第一条进度').toBeTruthy()
    expect(first!.readsStarted, '第一条进度出现时没有把整批都发起读（并行读入会是 8）').toBeLessThanOrEqual(1)
    expect(errors).toEqual([])
    // 拔线：`importDirectory` / `run` 改回 `Promise.all` 先读完整批再导入 ⇒ `meter.max` 大于 1，这一条红（单测 `importFlow.test.mts` 的并发计数同时红）。
  })
})

test.describe('34c 游玩中拖入：排队，退出游玩后才导入', () => {
  test('E7 局内拖入 .osz：局内不进库；进暂停后进度卡写因游玩暂停；退出到选歌页后才进库', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(playableOsz(934_401))
    await expect(notificationCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    await page.getByTestId('notification-dismiss').first().click()
    await expect(notificationCards(page)).toHaveCount(0)
    expect((await readLibrary(page)).map((e) => e.filename)).toEqual(['play34c.osz'])

    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').click()
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await waitForGameplayPlaying(page)
    // 57：夹具首物件在 4000，开场时刻 2000，之前是 break；先 seek 进判定区间（开场之后、间奏 [1000, 2675] 之外）再断言 playing。
    await seekToTrackTime(page, 3000)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')

    await cdpDropPaths(page, writeFixtures('e7', [oszFile('queued.osz', 934_402, '34c queued set')]))
    await page.waitForTimeout(1500)
    expect((await readLibrary(page)).map((e) => e.filename), '局内（正在判定）：不进库').toEqual(['play34c.osz'])

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    const waiting = notificationCards(page).filter({ hasText: '因游玩暂停' })
    await expect(waiting, '暂停时托盘挂回来，进度卡写明因游玩暂停').toHaveCount(1, { timeout: 8000 })
    await expect(waiting).toHaveAttribute('data-state', 'ongoing')
    await page.waitForTimeout(1000)
    expect((await readLibrary(page)).map((e) => e.filename), '暂停（break 也算在游玩）：仍然不进库').toEqual(['play34c.osz'])

    await page.keyboard.press('ArrowUp') // 无选中时上键落到最后一个（退出）
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await expect(notificationCards(page).filter({ hasText: '导入完成' }), '退出之后才导入并走到完成').toHaveCount(1, { timeout: 20_000 })
    expect((await readLibrary(page)).map((e) => e.filename)).toEqual(['play34c.osz', 'queued.osz'])
    await expect(page.getByTestId('beatmap-sets'), '选歌页的列表也刷新了：新进库的那一套在里面').toContainText('34c queued set', { timeout: 10_000 })
    expect(errors).toEqual([])
    // 拔线：`createImportFlow` 的 `run` 去掉 `gate.whenIdle()` 的等待（或 `App.svelte` 不把游玩状态交给闸门）⇒ 局内就进库，局内那条库内容断言红。
  })
})

test.describe('34c 皮肤拖入（.osk 进皮肤库；导入不切换，点完成通知才切到成功导入的第一个）', () => {
  test('E9 拖入一份 .osk：出现在设置页「当前皮肤」列表里；不点完成卡仍是内置皮肤；点卡才切到它（重载仍在）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    expect((await skinProbe(page)).list, '前提：皮肤库里没有用户皮肤').toEqual(['内置默认外观', '随机皮肤'])

    await cdpDropPaths(page, writeFixtures('e9', [oskFile('34c Alpha', '200,40,40')]))
    const card = notificationCards(page).filter({ hasText: `已导入皮肤「${shown('34c Alpha')}」` })
    await expect(card, '完成通知写明显示名「名字 (作者)」（48x）').toHaveCount(1, { timeout: 20_000 })
    await expect(card).toContainText('点击使用')

    await openSettingsDrawer(page)
    expect(await skinListTexts(page), '设置页的列表里有它（读界面上的下拉，不读存储）').toEqual(['内置默认外观', '随机皮肤', shown('34c Alpha')])
    await page.waitForTimeout(500)
    expect(await selectedSkinText(page), '没点完成卡：下拉仍是内置皮肤（官方：导入不切换）').toBe('内置默认外观')
    expect((await skinProbe(page)).appliedName, '没点完成卡：游玩画面用的也不是它').not.toBe('34c Alpha')

    await card.click()
    await expect.poll(() => selectedSkinText(page), '点了完成卡：下拉切到它').toBe(shown('34c Alpha'))
    await expect.poll(async () => (await skinProbe(page)).appliedName, '游玩画面用的皮肤也是它').toBe('34c Alpha')

    await expect.poll(() => storedSkinId(page), '选中的皮肤 id 落了盘（设置的持久化有防抖，重载前要等它）').toBe((await skinProbe(page)).selectedId)
    await reloadToSongSelect(page)
    await openSettingsDrawer(page)
    expect(await skinListTexts(page), '重载之后列表还在').toEqual(['内置默认外观', '随机皮肤', shown('34c Alpha')])
    expect(await selectedSkinText(page)).toBe(shown('34c Alpha'))
    expect(errors).toEqual([])
    // 拔线：`FileDropOverlay` / `importDroppedFiles` 不认 `.osk`（`classifyImportName` 回到 null、或分发里去掉皮肤批）⇒ 通知不出、列表里没有它，第一条断言红；
    // `runSkins` 批末又调 `presentSkin` ⇒ 没点卡时下拉就已是 34c Alpha，「没点完成卡：下拉仍是内置皮肤」红。
  })

  test('E9b 拖入 .zip：静默忽略（官方只认 .osk）', async ({ page }) => { // zip-negative
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await cdpDropPaths(page, writeFixtures('e9b', [{ name: '34c Zeta.zip', buffer: oskFile('34c Zeta', '40,90,220').buffer }])) // zip-negative
    await page.waitForTimeout(2000)
    await expect(notificationCards(page), '没有任何通知卡（官方：没有导入器认领的扩展名直接略过）').toHaveCount(0)
    expect(await readLibrary(page), '没进谱面库').toEqual([])
    expect((await skinProbe(page)).list, '皮肤库仍然只有内置与随机').toEqual(['内置默认外观', '随机皮肤'])
    expect(errors).toEqual([])
    // 拔线：`classifyImportName` 把 `.zip` 归成 'skin' ⇒ 出现完成通知、皮肤库里多一套，这一条红。 // zip-negative
  })

  test('E9c 一次拖多个：多个 .osk 全部进库，坏的那个单独报错，同一次拖进来的 .osz 照常进谱面库；不点卡仍是内置，点卡切到成功导入的第一个（不是最后一个）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await cdpDropPaths(
      page,
      writeFixtures('e9c', [
        oskFile('34c M1', '200,40,40'),
        oskFile('34c M2', '40,200,40'),
        { name: 'broken.osk', buffer: Buffer.from('this is not a zip archive') },
        oszFile('mixed.osz', 934_421, '34c mixed set'),
        { name: 'notes.txt', buffer: Buffer.from('hello') },
      ]),
    )
    await expect(notificationCards(page).filter({ hasText: '导入完成' }), '谱面批的完成卡').toHaveCount(1, { timeout: 30_000 })
    expect((await readLibrary(page)).map((e) => e.filename)).toEqual(['mixed.osz'])
    await expect(notificationCards(page).filter({ hasText: '皮肤加载失败（broken.osk）' }), '坏皮肤包的错误卡带文件名').toHaveCount(1)
    // 没有全部导入时的文案不变（48x 只改只导入一套的那一种）：末尾「点击使用「…」」里仍是名字。
    const skinCard = notificationCards(page).filter({ hasText: '已导入 2 个（共 3 个），点击使用「34c M1」' })
    await expect(skinCard).toHaveCount(1)

    await openSettingsDrawer(page)
    expect(await skinListTexts(page), '两份好的都进了库').toEqual(['内置默认外观', '随机皮肤', shown('34c M1'), shown('34c M2')])
    expect(await selectedSkinText(page), '没点卡：仍是内置皮肤').toBe('内置默认外观')
    await skinCard.click()
    await expect.poll(() => selectedSkinText(page), '点卡后切到成功导入的第一个（官方 PresentSkin：items.First），不是最后一个').toBe(shown('34c M1'))
    expect(errors).toEqual([])
    // 拔线：皮肤批改成只取 `files[0]`（设置页输入框原来的做法）⇒ M2 不在列表里，列表断言红；
    // 完成卡的点击动作切到最后一个（M2）⇒ 「点卡后切到第一个」那条 poll 红。
  })

  test('E9d 落在设置页的皮肤导入框上：同样走窗口这条路（不被原生输入吃掉，也不是原生输入的单文件 change）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettingsDrawer(page)
    // 123（E-17）：导入控件不再是原生文件框，可见的是「选择文件」按钮；原生输入留在底下收文件、不占版面。落点取那颗按钮（导入控件本身）。
    const input = page.getByTestId('settings-skin-import')
    const button = page.getByTestId('settings-skin-import-button')
    await button.scrollIntoViewIfNeeded()
    const box = (await button.boundingBox())!
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'), at), '前提：落点就在导入控件的按钮上').toBe('settings-skin-import-button')

    await cdpDropPaths(page, writeFixtures('e9d', [oskFile('34c Drop A', '200,40,40'), oskFile('34c Drop B', '40,200,40')]), at)
    await expect(notificationCards(page).filter({ hasText: '已导入 2 个皮肤' }), '两个都进来了（原生输入的 change 只会取第一个）').toHaveCount(1, { timeout: 20_000 })
    expect(await skinListTexts(page)).toEqual(['内置默认外观', '随机皮肤', shown('34c Drop A'), shown('34c Drop B')])
    expect(await selectedSkinText(page), '没点卡：仍是内置皮肤').toBe('内置默认外观')
    expect(await input.evaluate((el) => (el as HTMLInputElement).files?.length ?? 0), '浏览器没有把文件塞进输入框').toBe(0)
    expect(errors).toEqual([])
    // 拔线：`onDrop` 对落在文件输入上的事件直接 return（交还给原生输入）⇒ 走 `handleSkinFileChange`，只进第一个（走输入框自己的单文件 change），「已导入 2 个皮肤」与列表那几条断言红。
  })

  test('E9e 游玩中拖入皮肤：与谱面同一个闸门——局内不进库、不切换；暂停后卡片写「皮肤导入因游玩暂停…」；退出到选歌页、导入完成后进库，点卡才切', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(playableOsz(934_431))
    await expect(notificationCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    await page.getByTestId('notification-dismiss').first().click()
    await expect(notificationCards(page)).toHaveCount(0)

    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').click()
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await waitForGameplayPlaying(page)
    // 57：同 E7，先 seek 进判定区间再断言 playing。
    await seekToTrackTime(page, 3000)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
    const initialSelectedId = (await skinProbe(page)).selectedId

    await cdpDropPaths(page, writeFixtures('e9e', [oskFile('34c Queued Skin', '200,40,40')]))
    await page.waitForTimeout(1500)
    expect((await skinProbe(page)).list, '局内（正在判定）：不进皮肤库').toEqual(['内置默认外观', '随机皮肤'])
    expect((await skinProbe(page)).selectedId, '局内：没有切换').toBe(initialSelectedId)

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    const waiting = notificationCards(page).filter({ hasText: '皮肤导入因游玩暂停…' })
    await expect(waiting, '暂停时托盘挂回来，进度卡写明因游玩暂停').toHaveCount(1, { timeout: 8000 })
    await expect(waiting).toHaveAttribute('data-state', 'ongoing')
    await page.waitForTimeout(1000)
    expect((await skinProbe(page)).list, '暂停（break 也算在游玩）：仍然不进库').toEqual(['内置默认外观', '随机皮肤'])
    expect((await skinProbe(page)).selectedId, '暂停：仍然没有切换').toBe(initialSelectedId)

    await page.keyboard.press('ArrowUp')
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    // 退出的过场走完、局内的画面卸掉之后才去碰设置抽屉：离场期间局内 HUD 的 ResizeObserver 还活着，版面一变（比如抽屉打开）就可能触发它，
    // 它读的 `mode` 属性已随 `screen` 切走而取不到 `beatmap`，抛出 pageerror「Cannot read properties of undefined (reading 'general')」
    // （栈经 `untrack` 到 `mode` 属性的取值，对应 `ArgonHud.svelte` 的 `measurePlayfield`；HUD 自己的离场时序，与皮肤导入无关，已记进范围外发现；用例不抢在离场窗口里开抽屉）。
    await expect(page.getByTestId('gameplay'), '局内的画面已卸掉').toHaveCount(0)
    await expect(notificationCards(page).filter({ hasText: `已导入皮肤「${shown('34c Queued Skin')}」` }), '退出之后才导入并走到完成').toHaveCount(1, { timeout: 20_000 })
    await openSettingsDrawer(page)
    expect(await skinListTexts(page)).toEqual(['内置默认外观', '随机皮肤', shown('34c Queued Skin')])
    expect(await selectedSkinText(page), '退出游玩、导入完成之后选中仍是原来的（不点卡不切换）').toBe('内置默认外观')
    expect((await skinProbe(page)).selectedId, '选中仍是原来的').toBe(initialSelectedId)
    await notificationCards(page).filter({ hasText: `已导入皮肤「${shown('34c Queued Skin')}」` }).click()
    await expect.poll(() => selectedSkinText(page), '点卡才切到它').toBe(shown('34c Queued Skin'))
    await expect.poll(async () => (await skinProbe(page)).appliedName).toBe('34c Queued Skin')
    expect((await skinProbe(page)).selectedId).not.toBe(initialSelectedId)
    expect(errors).toEqual([])
    // 拔线：`runSkins` 不走 `queued`（绕开闸门）⇒ 局内就进库，局内那条列表断言红；`runSkins` 在闸门之外切换 ⇒ 局内 `selectedId` 变了，「局内没有切换」红。
  })
})
