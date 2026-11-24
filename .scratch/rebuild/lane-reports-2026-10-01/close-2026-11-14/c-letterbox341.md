# 341 休息段黑边（LetterboxInBreaks）

谱面 `[General]` 写 `LetterboxInBreaks: 1` 时，休息段在游玩画面上下各加 12.5% 屏高的黑边，不透明度跟休息段淡入淡出（进 6000→6325 ms，出 11675→12000 ms，线性）。

核对：解析器已读出标志（`src/beatmap/parser.ts`，与官方 `LegacyBeatmapDecoder.cs:280-281` 一致），补了 1/0 的断言。官方 `LetterboxOverlay.cs` 的 `:24` 高 0.125、`:32-47` 两个黑色 Box、`:71-73` 淡入淡出；`Player.cs:449-452` 挂载与 Alpha，与票面 Brief 一致。

层级：官方底层组（`Player.cs:438-458`，故事板、letterbox、喷泉）整体在失败演出的内容层里（`Player.cs:311-318`）。本仓的黑边在 `src/engine/storyboardStage/GameplayScene.ts` 的 `contentRoot` 里，夹在 `under.root` 与 `fountainRoot` 之间。CN 局官方 `ModCinema.cs:48` 只藏 `BreakOverlay`，黑边保留，这里一致。

实现：`GameplayScene` 选项 `letterboxInBreaks`，为真时建一个 Graphics（上下两块全宽黑矩形，高 0.125 × 屏高），不透明度由 `setLetterboxAlpha` 给；为假时不建节点，场景树与钩子表不变。只读钩子 `__owBreakLetterboxState` 在标志开时挂。`src/screens/Gameplay.svelte` 用 `breakPeriodsOf`、`displayPeriodAt`、`stateAt(...).fadeAlpha` 算不透明度，与休息段覆盖层同一份时间表。标志为 0 时每帧只多一次判空。

验证：
- 单测：`GameplayScene.test.mts`（层序两种、几何与 resize、不透明度与钩子、销毁）、`parser.test.mts`（标志 1/0，这条没有先红，解析器本来就对）。
- e2e：`tests/341-break-letterbox.spec.ts`。休息段中间截图的上下黑边下缘与上缘在 90 px 与 630 px（图高 720，±2 px）；逐帧采样与官方时间表误差在四位小数内为 0；600 ms 短休息段不加黑边；标志为 0 时没有节点、上下带不黑。
- 回归：`tests/100-break-overlay.spec.ts`、`tests/05c-gameplay-kiai-fountains.spec.ts`、`tests/21e-fail-visuals.spec.ts` 全绿。
- 远端标签：`c-letterbox341-red2`（先红，47fd3b3f3：标志开的两条红，黑边节点为 null；标志为 0 那条过）、`c-letterbox341-green3`（37448b3ea 全绿）、`c-letterbox341-final1`（<pruned>，29 通过：341×3、100×4、05c×9、21e×13）、`c-letterbox341-x10`（6604ccc14，341×10，30 通过）。
- 证据目录：`c-letterbox341/`（A01 标志开、A02 标志关、A03/A04 淡入淡出中途，截图跨过渐变，数值以 `fade-*.json` 为准）。
- impeccable：`detect --json` 对 `Gameplay.svelte` 修改前后都是 `[]`。

未完成：视觉「改-看」循环只有两批，第二批画面没有要改的，未达三轮。全仓回归未跑，标志为 0 时路径不变，受影响面留给 leader 的全量回归：`36b 36c 37b 37c 50h 19e 19h 39c 39g 154 173 185`。

范围外发现：`tests/05c-gameplay-kiai-fountains.spec.ts:10` 的注释说本仓没有 letterbox 层，现在标志开时已经有了，「喷泉在 letterbox 之上」这半层可以补测。

（本报告由 leader 根据实现方的返回存入。）
