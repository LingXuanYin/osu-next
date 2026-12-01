import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

// 冒烟：站点能被构建、被服务、被打开，且**没有任何东西被静默忽略**。
//
// 「凡是打开页面的 spec 都必须收集 console error / pageerror 并断言为空」是 spec 的硬要求
// （.scratch/rebuild/spec.md · Testing Decisions）。归档做得不彻底——22 个会打开页面的 spec 里
// 只有 16 个装了收集器，那个缺口不再重演。收集器本身是共享 helper（tests/helpers/pageErrors.ts，
// 02 号票），全部会打开页面的 spec 都从那里 import，不再各自就地写一份。
//
// 16 号票把 01 号票留下的占位空壳（`data-testid="shell"`）换成了真正的路由入口——首屏是选歌页
// （`data-testid="song-select"`，见 src/screens/SongSelect.svelte）。这是"下一步往这里加功能"
// 的自然结果，不是回归：01 号票 App.svelte 的头注释本就写着"下一步不是往这里加功能，而是按
// issues/ 的票依次建"。

test('the app builds, serves, and opens clean on the song select screen', { tag: '@core' }, async ({ page }) => {
  const errors = collectPageErrors(page)

  await gotoSongSelect(page)

  const songSelect = page.getByTestId('song-select')
  await expect(songSelect).toBeVisible()
  await expect(songSelect.getByRole('heading', { level: 1 })).toHaveText('选歌')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})
