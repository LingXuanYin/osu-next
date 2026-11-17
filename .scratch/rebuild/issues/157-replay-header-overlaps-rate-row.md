# 157：回放观看面板的「正在观看」标题行叠在「播放速度」一行上

**Status:** wontfix

**类别**：bug（版式） · **区域**：回放观看 / 游玩设置面板
**来源**：107（c-play4，2026-11-17）截图里看到的范围外发现，见 `close-2026-11-14/c-play4.md`「补充」。

## 现象

回放观看时，右上「正在观看 你 游玩 …」的标题行在 1280×720、1366×768、1920×1080 三个视口里都叠在「播放速度 1.00x」那一行上，换皮肤前后一样。证据：`close-2026-11-14/c-play4/shots-107/107-1280x720-dpr2-2a-beatmap-skin-off-swap-frame-screen.png`。

## Agent Brief

**Category:** bug
**Summary:** 照官方回放界面的版式排开标题与游玩设置面板。依据：`ReplayPlayer` 的观看标题（`ReplayPlayer.cs` 及其 HUD 元件）和 `PlayerSettingsOverlay` / `PlaybackSettings` 的位置与间距，先找到官方两者的相对位置再改。
**Acceptance criteria:**
- [ ] 先红：断言标题行与播放速度行的包围盒不相交（三个视口）。
- [ ] 元件级 DPR 2 截图三轮，亲眼看。
- [ ] `npm run check` 退出 0；回放相关 spec（27-*、22g、48u）在远端全绿；改过的 `.svelte` 跑 impeccable。

## Comments

- 2026-11-17 leader 关票（wontfix，官方即如此）：c-replayui 核对（并入 `7db389c7`，报告 close-2026-11-14/c-replayui.md）。官方回放标题是 Y=96 的走马灯（`ReplayPlayer.cs:122-127`、`ScrollingMessage.cs`），画在回放设置面板后面（`ReplayOverlay.cs:30-43`），面板只有 0→0.8 渐变底与 0.1 组背景，文字从面板下穿过；播放速度行顶在 97 单位，与标题同行。本仓三视口实测一致，按观感 parity 不改。
