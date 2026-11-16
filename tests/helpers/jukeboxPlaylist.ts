// 132：点唱机浮层的播放列表默认收着（官方 `NowPlayingOverlay` 的 `PlaylistOverlay` 要点列表钮才展开，`NowPlayingOverlay.cs:195-202`、`:250-271`）。
// 需要读 / 点队列项的用例先经这里展开，并等它的 600 ms 展开动画走完（高度停稳），不在半开的列表上取位置。
import { expect, type Locator } from '@playwright/test'

/** 展开浮层里的播放列表（已经开着就不动），等到高度停稳；返回列表元素。 */
export async function openJukeboxPlaylist(popover: Locator): Promise<Locator> {
  const list = popover.getByTestId('jukebox-playlist')
  if ((await list.count()) === 0 || (await list.getAttribute('data-open')) !== 'true') await popover.getByTestId('jukebox-playlist-toggle').click()
  await expect(list).toHaveAttribute('data-open', 'true')
  await settled(list)
  return list
}

/** 相隔 100 ms 的两次包围盒高度相同且大于 0。 */
async function settled(list: Locator): Promise<void> {
  let prev = -1
  await expect
    .poll(
      async () => {
        const h = (await list.boundingBox())?.height ?? 0
        const still = h > 0 && Math.abs(h - prev) < 0.5
        prev = h
        await list.page().waitForTimeout(100)
        return still
      },
      { message: '播放列表展开走完（高度停稳）', timeout: 5000 },
    )
    .toBe(true)
}
