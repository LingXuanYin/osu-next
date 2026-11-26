// 43r：成绩卡右键菜单的端到端入口（43v 的轮播面板菜单可以复用这里的导入夹具与排行榜入口）。
// 夹具是 ppy 自造的 MIT 谱面 `src/difficulty/osu/fixtures/diffcalc-test.osu`；成绩直接写进 IndexedDB，形状与 `src/scores/scoreStore.ts` 一致
// （做法同 `43p-songselect-leaderboard-look.spec.ts` 的 `seedScores`，那份是该 spec 文件内私有的，本仓惯例是各 spec 自持一份，见 `songSelect43d.ts` 的同类注释）。

// 38h：清通知的循环改点 `dismissibleButtons(page)`。进行中的进度卡现在也有关闭钮（点它是取消导入）；原来进行中的卡没有关闭钮，循环从不碰它，改后语义不变（只点已结束与非进度的卡）。
import { dismissibleButtons } from './toast38b'
import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './navigation'
import { clickUnlessSelected } from './songSelect43o'

export const VERSION = 'diffcalc-test'
const TITLE = '43r score menu'

export interface SeedScore {
  id: string
  totalScore: number
  accuracy: number
  highestCombo: number
  /** `ScoreRank`：D 0 / C 1 / B 2 / A 3 / S 4 / SH 5 / X 6 / XH 7。 */
  rank: number
  mods: string[]
  playedAt: number
}

function fixtureOsuText(setId: number): string {
  const path = fileURLToPath(new URL('../../src/difficulty/osu/fixtures/diffcalc-test.osu', import.meta.url))
  let text = readFileSync(path, 'utf8')
  text = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  text = text.replace(/\[Difficulty\]/, `[Metadata]\nTitleUnicode:${TITLE}\nTitle:${TITLE}\nArtistUnicode:ppy (diffcalc-test)\nArtist:ppy (diffcalc-test)\nCreator:43r\nVersion:${VERSION}\nTags:\nBeatmapID:0\nBeatmapSetID:${setId}\n\n[Difficulty]`)
  if (!text.includes('[Metadata]') || !text.includes('AudioFilename: audio.wav')) throw new Error('夹具结构变了，补不上 AudioFilename / [Metadata]')
  return text
}

/** 4000 字节静音 WAV：只是让导入有一条音频。 */
function silentWav(): Uint8Array {
  const wav = Buffer.alloc(44 + 4000, 0)
  wav.write('RIFF', 0, 'ascii')
  wav.writeUInt32LE(36 + 4000, 4)
  wav.write('WAVE', 8, 'ascii')
  wav.write('fmt ', 12, 'ascii')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36, 'ascii')
  wav.writeUInt32LE(4000, 40)
  return new Uint8Array(wav)
}

function buildOsz(setId = 990300): Buffer {
  return Buffer.from(zipSync({ '43r.osu': new TextEncoder().encode(fixtureOsuText(setId)), 'audio.wav': silentWav() }))
}

async function importFixture(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: '43r.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
  await expect
    .poll(async () => Number(((await page.getByTestId('search-match-count').textContent()) ?? '').replace(/[^0-9]/g, '')), { timeout: 20_000 })
    .toBe(1)
}

/** 把成绩写进 IndexedDB，全部挂在库里第一份难度上（同 `beatmapMd5`、同模式）。 */
async function seedScores(page: Page, scores: SeedScore[]): Promise<void> {
  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string } | null>((resolve) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onsuccess = () => {
          const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => {
            const sets = read.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
            resolve(sets[0]?.sets[0] ?? null)
          }
        }
        request.onerror = () => resolve(null)
      }),
  )
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, scores }) => {
      const open = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open(dbName, 1)
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await open('osu-web-scores', 'records')
      const replaysDb = await open('osu-web-scores-replays', 'replays')
      for (const score of scores) {
        const record = {
          beatmapMd5: meta.beatmapMd5,
          mode: meta.mode,
          title: meta.title,
          artist: meta.artist,
          version: meta.version,
          ...score,
        }
        await put(recordsDb, 'records', record.id, record)
        await put(replaysDb, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: record.mods, frames: [] })
      }
      recordsDb.close()
      replaysDb.close()
    },
    { meta, scores },
  )
}

/** 选中那份难度、清掉导入留下的通知托盘、切到排行榜标签。 */
export async function selectAndOpenRanking(page: Page): Promise<void> {
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：刷新后唯一的一行已被恢复为选中，再点它 = 开局
  await expect(page.getByTestId('ranking-tab')).toBeVisible()
  // 导入留下的通知托盘会盖住右上角，会拦截后面的点击。
  for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) await dismissibleButtons(page).first().click()
  await page.getByTestId('ranking-tab').click()
}

/** 进选歌页、导入夹具、写成绩、刷新、选中难度、打开排行榜标签。 */
export async function openRankingWithScores(page: Page, scores: SeedScore[]): Promise<void> {
  await gotoSongSelect(page)
  await importFixture(page)
  await seedScores(page, scores)
  await reloadToSongSelect(page)
  await selectAndOpenRanking(page)
}

/** 等所有 `lb-*` 进场 / 占位动画落定（无限循环的 `lb-spin` 不算）。Svelte 会给 `@keyframes` 名字加 `svelte-<hash>-` 前缀，所以按后缀匹配。 */
export async function settleLeaderboard(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          !(animation instanceof CSSAnimation) ||
          !/(^|-)lb-/.test(animation.animationName) ||
          animation.animationName.endsWith('lb-spin') ||
          animation.playState === 'finished',
      ),
  )
}
