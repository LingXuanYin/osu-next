# 36b：故事板真正出现在游玩里（追加票）

**Status:** done

**阻塞于**：36、26b（`Gameplay.svelte` 此刻归修复轮）、29/38 修复轮（`App.svelte` / `SongSelect.svelte`）。
**性质**：追加票，接线波（第 4.5 批）。**起因**：[2026-09-13 全仓漏接审计](../audits/2026-09-13-wiring-audit.md) U2。

## 现状（审计方证据；开工第一步对着提交后的树复核）

- `src/storyboard/`（36 号票，台账标完成）的 `loadStoryboard` / `StoryboardView` / `StoryboardSamplePlayer` / `collectStoryboardSamples` / `isPassingHealth` / `shouldDelayResultsForStoryboard`
  **在 `src/storyboard/` 之外零调用点**；`index.ts` 头注释写着"接线代码见最终报告"，从未被应用。唯一活着的输出是 `src/beatmap/osz.ts:202` 的 `hasStoryboard` 标记。
- ⇒ 导入带故事板（`.osb` 或 `.osu` 内联 `[Events]`）的谱面，游玩里只有静态背景或视频：没有故事板精灵、没有故事板音效、没有 Fail/Pass 图层切换、没有尾声延迟结算。
- `tests/` 里没有任何一条提到故事板。

## 官方出处（审计方给出，实现方复核）

| 事实 | 出处 |
| --- | --- |
| `DimmableStoryboard` 挂在 `Player` 树里，受 dim 与 mods 影响 | `osu.Game/Screens/Play/Player.cs:172`、`:445`；`osu.Game/Screens/Play/DimmableStoryboard.cs:110-113` |
| `HasStoryboardEnded` 参与 `checkScoreCompleted`（尾声延迟） | `Player.cs:412`、`:483`、`:514` |

## 要建什么

1. **数据通路**：选歌页开始游玩时手上有归档（`.osu` / `.osb` 文本与图片字节）——经 `App.svelte` 的 PlayContext 交给 `Gameplay.svelte`。实况、autoplay、重看（29）三条入口一致。
2. **挂载**：`StoryboardView` 放在背景层与游玩舞台之间，按谱面时钟驱动；Fail/Pass 图层按 `isPassingHealth` 切换；故事板音效走效果总线；结算按 `shouldDelayResultsForStoryboard` 延迟。
3. **与 seek（26b / 27）**：seek 后画面按 36 号票验收"seek 到任意时刻后画面正确"成立。
4. 视频背景（37）与故事板同时存在时的层次与 dim 按官方。

## 验收条件

1. 🔴 **端到端，从真实入口出发**：导入一个合成的带故事板 `.osz` 夹具（自造，CC0，放 `src/assets/` 或测试夹具目录，**不许用真实社区谱面**）→ 开始 → 在指定谱面时刻断言故事板精灵确实出现在 DOM / 画布（给出可观测手段），Fail 图层在低血量时可见、Pass 图层在高血量时可见。**接线拔掉时必须红。**
2. 端到端：带尾声的故事板，结算页出现时刻晚于最后一个物件，差值符合官方口径。
3. 单测：故事板音效在 seek 前后不重复触发。
4. 视觉验证循环至少三轮（带故事板的游玩画面截图对照）。
5. `npm run check` 退出 0。

## 红线

- 不许凭合理推断写官方行为。
- 不许写"怎么错都是绿"的断言（例如只断言"`hasStoryboard` 为真"）。
- 夹具自造，素材自绘。

## 关票（2026-10-07 对账补记）

已于 **2026-09-22 关闭**，提交 `5b96296`（故事板真正出现在游玩里，Overlay 层次与 dim 按官方修正）。当时票表仍写着 09-14 / 09-16 的暂停记录，2026-10-07 对账补记 ✅。
