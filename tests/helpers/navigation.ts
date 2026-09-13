import { expect, type Page } from '@playwright/test'

// 端到端"进到选歌页"的唯一入口（2026-09-13 leader，第 5 批前置）。
//
// 背景：05b 号票要把应用首屏从选歌页换成主菜单（加载 → Intro → 主菜单 → 开始游玩 → 选歌页）。
// 在此之前全部既有 spec 都是 `page.goto('/')` 之后直接当自己站在选歌页上——首屏一换，每一条都会断，
// 而第 5 批另外四张票还会同时新写 spec。收成一个 helper 之后，首屏怎么变只改这一处。
//
// 契约：返回时选歌页已经可见（`data-testid="song-select"`）。调用前装的 `addInitScript` / 控制台收集器照常生效。
// 需要停在主菜单或别的首屏状态的用例不要用它，直接写自己的导航。

export async function gotoSongSelect(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('song-select')).toBeVisible()
}
