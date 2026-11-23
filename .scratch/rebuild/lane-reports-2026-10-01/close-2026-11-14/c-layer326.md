# 326 报告：osu 物件层序与 approach circle 淡出

分支 `impl/c-layer326`（基线 `e0f09f52a`，已并入集成分支 `<pruned>`）。证据目录：`c-layer326/`。

## 结论

- 票面要求全部实现：物件层序照官方（开始时刻早的在上，同一时刻先写的在上）；approach circle 单独一层（`osu-approach`）；approach 在物件时刻 S 起 50 ms 线性淡到 0，内置外观与导入皮肤两路都做。判定、计分、命中特效没动。
- `npm run check` 在最后一个提交上 rc=0。
- 远端 GPU 门禁：326 spec 2/2 通过；回归清单 102/102 通过（13 个既有 spec 加 326 的旧版，在实现相同的提交上跑）。
- 没有需要重拍的截图基线：这些 spec 没有 `toHaveScreenshot` 基线。

## 提交链

| 提交 | 内容 |
|---|---|
| `2f263b2` | 326 先红：单测 `OsuPlayfieldRenderer.objectLayering.test.mts`、e2e `tests/326-osu-object-layering.spec.ts`，以及 `drawIndex` 读数（渲染器只加读数字段） |
| `0872c4fb1` | 326 实现，以及单测钉子的更新（failDrop、feedback、hitCircleNumber） |
| `a465f48e6` | 并入集成分支 `<pruned>` 的合并提交（无冲突） |
| `c55729f0f` | e2e：命中之后的读数改为实时取（不倒带），断言 c1 仍是命中；截图帧更新 |
| `fff592963` | e2e：`isHit` 的参数收窄成判定枚举（类型修正，运行时不变） |
| `141d404d2` | 单测：同一开始时刻的两个圆，谱面里先写的在上（补上平手规则） |
| `5d8734eed` | e2e：头注释里的红证据路径改成实际文件名（只改注释） |
| 本报告提交 | 报告与证据 |

## 票面处置

1. 物件层序：圆与整条滑条（体、头圈、部件）按开始时刻（谱面顺序）排，早的在上；转盘在最底（见旁支 2）。实现：`objectsLayer.sortableChildren` 加各容器的 `zIndex`，键由 `objectLayerZ` 给出（`src/modes/osu/OsuPlayfieldRenderer.ts`）。
2. 同一时刻：谱面里先写的（先加入）在上，即官方 `CompareReverseChildID`（`CompositeDrawable.cs:412-420`，出处写在单测头注释里）。
3. approach circle 单独一层：`approachLayer = new RenderLayer({ sortableChildren: true })`，label `osu-approach`，在判定层之上。`attach` 不改逻辑父子，位置、摇晃、失败掉落照旧。
4. approach 淡出：`approachStartFadeAt(t, S) = 1 − clamp01((t − S) / 50)`，乘在淡入之后的 alpha 上（官方 `DrawableHitCircle.cs:195-201`）。内置与导入两路都乘。

## 红（先红）

- 单测（基线树 `2f263b2`，`src/modes/osu/OsuPlayfieldRenderer.objectLayering.test.mts`）：7 个里 6 失败、1 通过（「approach 未判定时不隐藏」本来就对）。后补的同一时刻用例在基线树上失败（`red-unit-tie.txt`）。证据：`red-unit.txt`、`red-unit-tie.txt`。
- e2e 旧版 T1（倒带读数）在基线树上失败于 drawIndex：期望 > 1，实际 0（`red1-e2e-chunk.txt`）。T2 失败于 S+25：期望 0.45，实际 0.9。
- e2e 最终版（同一个 spec 内容，基线树上的悬空提交 `327f0aec`，不在分支上）：两条都失败，失败的断言相同（`red3-e2e-chunk.txt`）。T1 的命中断言先通过，说明基线树上 c1 确实是命中，失败的只是层序。

## 远端 GPU 结果

远端 GPU 机（RTX 4090 D），WebGL 正常（`PASS-NVIDIA-WEBGL`）。

- 最终提交 `fff592963`，326 spec：2 通过，用时 28.3 s（`green3-e2e-*.txt`）。
- 回归清单（14 个 spec 文件，在 `a465f48e6` 上跑）：`17b`、`17f`、`21e`、`22h4` 的 6 个文件、`22i`、`32d`、`173`、`gameplay-osu-slider-spinner-pooling`，外加 326 spec 的旧版：102 通过、0 失败（70 + 32，`green1-regression-*.txt`）。之后只改了 326 spec 与一个单测文件，实现没有变。

## 视觉验证（三轮）

- R1，本机 `shot.mjs`，倒带取帧（`shots/r1-local-seek/`）：2600 帧里 c1 显示 MISS。原因：倒带重算时没有按键输入，命中丢了，不是渲染问题。据此把 T1 改成实时读数，并断言命中仍在。
- R2，本机 `shot.mjs`，实时帧（`shots/r2-local-live/`）：命中后的实时帧读到 judged=true、result=5（命中）。出图时已过约 2250 ms（c2 的 approach 已淡完，c2 显示 MISS），所以这一轮看的是命中状态与 1800 ms 的对照帧。
- R3，远端最终提交的产物（`shots/r3-remote-final/`）：
  - 1800 ms（命中前）：c1 压在 c2 上；c2 的大 approach 圈压在 c1 圈身上。
  - 2091 ms（c1 已命中）：c1 是紫色命中盘加光晕，压在 c2 左缘上。c2 的 approach 按公式约 1.27 倍圈径，在 220 px 的裁图里和圈边框合在一起，看不清，层序以 drawIndex 断言为准。
  - late 圆：S-25 与 S 时外圈细环可见，S+25 变淡，S+50 消失，淡出过程在帧上可以看到。

## 影响的 spec 面

- 读数钩子 `__owVisibility`：圆、滑条、转盘多了 `drawIndex`（`src/modes/shared/visibilityHook.ts`）。
- 远端回归通过：17f（转盘与滑条的像素层序）、21e（失败掉落）、22h4、22i、32d、173、`gameplay-osu-slider-spinner-pooling`。
- 单测钉子（原值 → 新值 + 理由）：
  - `OsuPlayfieldRenderer.failDrop.test.mts` 层序：原 `[滑条体, A, B, 头圈, 球, 转盘]`（创建顺序）→ 新 `[转盘, 滑条体, 头圈, 球, B, A]`（谱面顺序，转盘最底）。圆的叶子数 9 不变，approach 仍是圆的子节点。掉落与返回键里的圆改按谱面顺序找。
  - `OsuPlayfieldRenderer.feedback.test.mts` 的 stage 子层标签：加入 `osu-approach`，在 `osu-judgement-above` 与 `osu-cursor` 之间（官方 `OsuPlayfield.cs:60-74`）。
  - `OsuPlayfieldRenderer.hitCircleNumber.test.mts`：圆按 zIndex 倒序取（原按创建顺序下标）；「缺个别字形」断言改比字形宽度（原比 Sprite 对象，失败时 diff 撑爆内存，跑了 214 s 后 OOM）。

## 旁支（票面之外，请决定是否开票）

1. 转盘与跟随点的层序不符官方。我们的 `osu-follow-points` 层先加（`src/modes/osu/OsuPlayfieldRenderer.ts:585-586`），物件层后加（`:592-593`），转盘在物件层里，所以转盘画在跟随点之上。官方 `OsuPlayfield.cs:60-74` 的 `spinnerProxies` 在 `FollowPoints` 之下。影响：转盘与跟随点重叠时的顺序。要修需要另开一层，票外。
2. 票面只写了圆与滑条参与开始时刻排序。转盘我按官方 `Drawable.CreateProxy`（`osu.Framework/Graphics/Drawable.cs:1557-1561`，代理之后原件不再渲染）留在物件层最底（`SPINNER_LAYER_Z`，`OsuPlayfieldRenderer.ts:2640`）。这是我的判断，请确认。
3. `seekPaused` 倒带后不回放按键，命中状态会丢（R1 实测）。读判定状态的 spec 不要在按下之后倒带；326 spec 已避开。其它 spec 有没有同样问题，我没查。
4. `tools/local/shot.mjs` 构建到 `.tmp/<槽位>-dist`，而 `tests/helpers/firstRunStorage41.ts` 读 `dist/index.html`，所以每次运行都打印「预置的预编记录对不上构建」，每个浏览器走首访预编。不影响结果，但拖慢本机截图。

## 检查与证据

- `npm run check`（`5d8734eed`）：rc=0。svelte-check 0 错 0 警告；单测 9666 个，9665 通过、0 失败、1 跳过（「真实谱面 801165」，需 `OW_NET_FIXTURES=1`，既有用例）；tools 测试 9/9。日志：`check-final.txt`。
- `src/modes/osu` 全部单测（修复提交时）：739/739（`osu-unit.txt`）。
- 证据目录 `c-layer326/` 共 33 个文件，已去掉主机、路径、账号；`git ls-files -o -i --exclude-standard` 对它的输出为空。
