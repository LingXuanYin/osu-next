# 37c：故事板余项：尾声跳过按钮 + UseSkinSprites（追加票）

**Status:** done

**阻塞于**：**37b**（同改 `src/screens/Gameplay.svelte` 与故事板渲染，必须串行）。
**性质**：功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 436 从未开票，故事 432 部分交付。

## 现象

- **尾声跳过按钮没有**（故事 432）：判据已经留好了——`src/storyboard/outro.ts:14` 的 `shouldDelayResultsForStoryboard(latestEventTime, trackTimeMs, skipRequested)` 在 `skipRequested` 为真时直接返回 `false`（不延迟），但在 `src/screens/Gameplay.svelte:369` 一带 `let skipOutroRequested = false` **恒为 false**，注释自陈「尾声跳过按钮的落地是 UI 范围（37/38 一类工具栏票，不在 36b 范围），这里先接好判定逻辑」。**那条票不存在**——注释把 UI 推给了一张不存在的票。
- **`UseSkinSprites` 只解析不消费**（故事 436）：`src/storyboard/parser.ts:432` 一带读到 `UseSkinSprites: 1` 时把 `useSkinSprites` 置真并收进故事板对象（`Storyboard.UseSkinSprites`），但**全仓没有消费者**。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Screens/Play/SkipOverlay.cs`：跳过按钮的形态（文字、位置、出现条件、点击与按键两种触发、淡入淡出）。它与进度条、与尾声的**时间关系**（什么时候出现、什么时候隐藏）。
   - `osu.Game/Screens/Play/Player.cs` 一侧的 `SkipOverlay` 接线（谁在什么时候把 `skipRequested` 置真）。
   - `osu.Game/Storyboards/Drawables/DrawableStoryboardSprite.cs` 与 `osu.Game/Storyboards/Storyboard.cs` 的 `UseSkinSprites`：**优先**从当前皮肤取材质的准确语义（是「皮肤里有就用皮肤、没有才用谱面目录」吗？哪些资源走这条路？）。
2. **实现**：
   - 尾声期间的跳过按钮（可点击 + 可按键），触发 `skipOutroRequested`；
   - `UseSkinSprites` 真的生效：故事板的贴图走「皮肤优先」的查找路径。
3. **与本仓既有约定一致**：`skipOutroRequested` 的判定逻辑已经在 `outro.ts` 里，本票只补 UI 与触发，**不改判定逻辑**。

## 验收条件

1. 规则表逐条带出处，含跳过按钮的出现/隐藏条件与 `UseSkinSprites` 的查找语义。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩一张带尾声的故事板谱面）：
   - 物件判完但故事板尾声还在放时，屏幕上出现跳过按钮；点它立即进结算页；**不点**则等尾声放完再进结算页（两个方向都要断言，不能只测一个）；拔线必须红。
   - 导入一份声明 `UseSkinSprites: 1` 的故事板 + 一套含同名贴图的皮肤，读故事板真的用了皮肤那份素材（读实际纹理）；拔线必须红。
3. 回归：`tests/36b-storyboard-gameplay.spec.ts`、`tests/gameplay-results-delay-focus.spec.ts`、`tests/39b-imported-skin-gameplay.spec.ts`；`npm run check` 退出 0。
4. 视觉循环 **≥3 轮**，亲眼看 PNG：跳过按钮的外观与位置、`UseSkinSprites` 的两种素材对照。

## 红线 / 约束

- port 块：**42560**。
- `src/screens/Gameplay.svelte` 排在 16b / 37b / 40 / 05c / 07b 之后串行。
- **素材边界**：`UseSkinSprites` 用的皮肤素材来自用户导入的 `.osk`，不进仓库。
- 夹具用的故事板必须是本仓自己造的合成故事板（**不得提交真实社区谱面**）。

## 范围追加（2026-10-15，DEBTS D177，由 19c 第一阶段转来）

故事板采样照官方在加载时取样，不在触发时才解码。现象与官方出处见 D177。

- 复用 19c 落地的预热写法：起播前等完，失败时 `console.warn` 后照常起播。本票排在 19c 之后。
- 规则表核实官方故事板采样的取样时刻（`StoryboardSample.cs:36`、`DrawableStoryboardSample.cs:13`、`SkinnableSound.cs`）。
- 端到端：用一份在开局 1 秒内有采样的合成故事板，断言该采样的 `decodeAudioData` 在起播前完成；拔掉预热必须红。
- 关票时核销 D177。

## 范围订正（2026-10-18，leader 审 16c 第一阶段时）

跳过按钮的组件由 16c 第四段先建（游玩开头的跳过前奏，官方 `Player.cs:510` 的 `SkipIntroOverlay`，与尾声的 `skipOutroOverlay`（`:514`）是同一个类 `SkipOverlay`）。本票的尾声跳过复用那个组件，只补尾声的出现条件与 `skipOutroRequested` 的触发，不另写一份按钮。见 16c 票面「裁定」第 7 条。

## 范围追加（2026-10-30，DEBTS D374，由 36d 转来）

- 帧数为 0 或负数的动画，官方不画：`TextureAnimation` 没有帧，精灵就没有贴图（36d 的规则表 D 节，读 framework 源码推的）。
- 本仓画第 0 帧：`src/engine/storyboardStage/math.ts:112` 的 `animationFrameIndex`，`:180` 的 `spriteFramePaths` 至少预载一帧。
- 36d 起解析层保留官方的帧数，不再夹到 1。渲染侧要在帧数 ≤ 0 时不建贴图、不画这个精灵；生命周期与命令照常求值（`DrawableStoryboardAnimation.cs:88-89`）。
- 和 `UseSkinSprites` 一样改的是故事板贴图的取法，放在同一处做。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `b49a6152`。impl/37c f44fe234；leader 在合并树上 npm run check 8171/8171。实现方：37c spec 7/7（--gpu，合并后重建）；视觉三轮（按钮显示 / 悬停 / 闲置淡出、三种素材对照）无改动；impeccable detect --json 两文件 []。先红：单测接缝取得（warm 先红 player.warm is not a function）；接线与端到端未取得先红。行为变化：通关后「故事板还在放」加了 ContentDisplayed 条件（Player.cs:839），故事板关掉时不等尾声。已知偏离列入待开 needs-triage：尾声等待中 Esc 是暂停（官方 PerformExit）；皮肤层按小写 basename 匹配（官方完整相对路径）；取归档第一个 .osb。
