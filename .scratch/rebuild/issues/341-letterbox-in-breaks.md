# 341：谱面开了 LetterboxInBreaks 时，休息段加上下黑边

**Status:** done

**类别**：缺功能（官方行为） · **区域**：游玩 / 休息段
**来源**：2026-11-25，细节盘点（对照官方源码 `pinned-b11b274d`，证据截图和逐帧采样留在 leader 暂存目录 `polish-audit/`）。所有者同日原话：「还是有各种细节不够精致，osu官方客户端在很多细节上做的很精致，我们尽可能还原（但是考虑成本，消耗太大就算了）」。

## Agent Brief（2026-11-25 leader）

谱面 `[General]` 写了 `LetterboxInBreaks: 1` 时，官方在休息段给画面上下各加 12.5% 屏高的黑边，跟着休息段淡入淡出：`osu.Game/Screens/Play/LetterboxOverlay.cs:24`（高 0.125，黑）、`:71-73`（按 `BREAK_FADE_DURATION` 淡入淡出）；`Player.cs:449-452`（`Alpha = LetterboxInBreaks ? 1 : 0`）。本仓没有，`src/engine/storyboardStage/GameplayScene.ts:13` 的注释写着还没做。这个标志默认是 0，只有少数谱面会碰到。

- 先核解析器是否已读出 `LetterboxInBreaks`，没有就补上（带单测）。
- 休息段时间轴复用 `src/screens/breakOverlay/breakOverlayModel.ts`，不另算。
- 黑边的层级照官方，放在哪一层先读 `Player.cs` 的挂载顺序再定，写进报告。
- 标志为 0 时，画面和每帧成本都不变。

**Acceptance criteria:**
- [ ] 合成谱开着标志：休息段中间帧截图上下各有 12.5% 高的黑边；进出休息段逐帧采样有淡入淡出（先红）。
- [ ] 标志为 0：休息段截图没有黑边。
- [ ] 回归：休息段相关 spec。

## Comments

- 2026-11-25 leader 关票：并入集成分支 `8ba4a3054`。check 绿；远端 6604ccc14 上 341x10 共 30 过，100、05c、21e 回归 29 过。审查通过：层级与官方 Player.cs:438-458 一致，失败演出时随 contentRoot 一起动。
