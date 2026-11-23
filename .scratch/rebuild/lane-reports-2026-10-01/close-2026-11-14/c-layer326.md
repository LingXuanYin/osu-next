# 326 报告：osu 物件层序与 approach circle 淡出

分支 `impl/c-layer326`（基线 `e0f09f52a`，已并入集成分支 `<pruned>`，再并入 `3646bc61f`（325））。证据目录：`c-layer326/`。

## 结论

- 票面要求全部实现：物件层序照官方（开始时刻早的在上，同一时刻先写的在上）；approach circle 单独一层（`osu-approach`）；approach 在物件时刻 S 起 50 ms 线性淡到 0，内置外观与导入皮肤两路都做。判定、计分、命中特效没动。
- 组长审查的改动已做（见「审查修改」）。39m 在修前的 `cb2e3c48b` 上确实是红的（11 个里 10 过、1 红）：approach 的 zIndex 让圆的 `shakeBox` 变成可排序，闪光不再是最后一个子元素。现在 approach 的先后改用 `RenderLayer` 的 `sortFunction`（WeakMap 存谱面顺序），不再设 zIndex。
- `npm run check` 在最终提交 `3ac1ae287`（并入 325 之后）上 rc=0：svelte-check 0 错 0 警告；单测 9692 个，9691 通过、0 失败、1 跳过（既有用例）；tools 测试 9/9。
- 远端 GPU 门禁：合并前 `71534bca5` 上 39m 加原清单 14 项共 15 项，113 通过、0 失败；合并后 `3ac1ae287` 上 39m、326、325、17b 四项，22 通过、0 失败。
- 没有需要重拍的截图基线：这些 spec 没有 `toHaveScreenshot` 基线。approach 之间的先后与修前相同，视觉证据不用重拍。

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
| `19cf25d9d` | 审查修改：approach 的先后改用 RenderLayer 的 `sortFunction`（WeakMap 存谱面顺序），不再设 zIndex；滑条与转盘的 `drawIndex` 读数删掉；`:706` 注释照实写 |
| `71534bca5` | 审查修改：池化回收单测真的回收（第 3 个圆取到第 1 个圆的容器），中途往回 render |
| `3ac1ae287` | 并入集成分支 `3646bc61f`（325 已关票，含 325 滑条蛇形）：自动合并，无文本冲突；重叠的两个文件逐处核对（见「审查修改」5） |
| `144559375` | 证据目录：合并后的 check、单测、远端门禁，以及修前 39m 红、回收弄坏版本红 |
| `bb1874f0d` | 326 spec 头注释：`drawIndex` 只是圆的容器的下标（只改注释） |
| `<pruned>` | 证据：check 在 `bb1874f0d` 上重跑；变体 B（只跳过 approachOrder 重设）的红 |
| 本报告提交 | 本报告 |

## 审查修改

1. approach 的 zIndex 副作用：`approach.zIndex` 让圆的 `shakeBox` 可排序（Pixi 的 zIndex setter 设 `parent.sortableChildren`），`shakeBox` 的子节点顺序被改，39m 的闪光不再是最后一个。在 `cb2e3c48b` 上 39m 确实红（见「红」）。修法见「票面处置」3。
2. 回收单测：原「回收几轮」没有真的回收，也没有往回 render。新版先断言池复用了同一个容器（第 3 个圆取到第 1 个圆的容器），再在中途往回 render，每一帧可见圆与 approach 的顺序都要对。弄坏版本（取出时不重设顺序）红于这一条（见「红」）。
3. 证据：`check-final.txt` 里的 svelte-check 工作区路径改成 `<repo>`；整个证据目录按大小写不敏感重扫（盘符路径、主机、账号、私有地址），见「检查与证据」。
4. `:706` 的注释改成照实写：官方 approach 代理按池实例首次加载的顺序加入，这里按谱面顺序是确定性的近似。滑条与转盘的 `drawIndex` 读数删掉（没人读），只留圆的（e2e T1 读）。326 spec 头注释里的 `drawIndex` 说明也改成只有圆的（`bb1874f0d`，只改注释）。
5. 并入 `3646bc61f`（325 已关票）：自动合并，没有文本冲突。两处重叠的文件（`OsuPlayfieldRenderer.ts`、`OsuPlayfieldRenderer.feedback.test.mts`）逐处核对：approach 排序键与 `sortRenderLayerChildren` 仍在；滑条与转盘的 `drawIndex` 仍删着，圆的读数仍在；feedback 单测里的 `osu-approach` 标签仍在；325 的滑条读数字段（`snakeStart`、`snakeEnd`）并存。`tests` 项目类型检查通过。合并后重跑了 `npm run check`、39m、326、325、17b（见「远端 GPU 结果」「检查与证据」）。

## 票面处置

1. 物件层序：圆与整条滑条（体、头圈、部件）按开始时刻（谱面顺序）排，早的在上；转盘在最底（见旁支 2）。实现：`objectsLayer.sortableChildren` 加各容器的 `zIndex`，键由 `objectLayerZ` 给出（`src/modes/osu/OsuPlayfieldRenderer.ts`）。
2. 同一时刻：谱面里先写的（先加入）在上，即官方 `CompareReverseChildID`（`CompositeDrawable.cs:412-420`，出处写在单测头注释里）。回退 seek 之后，同一时刻两圆的先后不复现官方（官方 approach 按池实例首次加载的顺序加入），本实现固定按谱面顺序；组长已接受。
3. approach circle 单独一层：`approachLayer = new RenderLayer({ sortableChildren: true, sortFunction })`，label `osu-approach`，在判定层之上。`sortFunction` 读 `approachOrder`（WeakMap，approach → 谱面顺序），取出时写入；渲染时 `approachLayer.sortRenderLayerChildren()` 排一次。不用 zIndex：给 approach 设 zIndex 会让圆的 `shakeBox` 变成可排序，它的子节点顺序就被改了。`attach` 不改逻辑父子，位置、摇晃、失败掉落照旧。
4. approach 淡出：`approachStartFadeAt(t, S) = 1 − clamp01((t − S) / 50)`，乘在淡入之后的 alpha 上（官方 `DrawableHitCircle.cs:195-201`）。内置与导入两路都乘。

## 红（先红）

- 单测（基线树 `2f263b2`，`src/modes/osu/OsuPlayfieldRenderer.objectLayering.test.mts`）：7 个里 6 失败、1 通过（「approach 未判定时不隐藏」本来就对）。后补的同一时刻用例在基线树上失败（`red-unit-tie.txt`）。证据：`red-unit.txt`、`red-unit-tie.txt`。
- e2e 旧版 T1（倒带读数）在基线树上失败于 drawIndex：期望 > 1，实际 0（`red1-e2e-chunk.txt`）。T2 失败于 S+25：期望 0.45，实际 0.9。
- e2e 最终版（同一个 spec 内容，基线树上的悬空提交 `327f0aec`，不在分支上）：两条都失败，失败的断言相同（`red3-e2e-chunk.txt`）。T1 的命中断言先通过，说明基线树上 c1 确实是命中，失败的只是层序。
- 39m（修前，`cb2e3c48b`）：11 个里 10 过、1 红：kiai 闪的「闪光是圈内最后一个子元素」，期望 4、实际 3（`tests/39m-osu-legacy-feedback.spec.ts:311`）。证据：`red4-39m-summary.txt`、`red4-39m-chunk.txt`。
- 回收单测的弄坏版本 A（取出时不重设顺序，即圆的 zIndex 与 approach 排序键只在新建时写一次，其余同 `3ac1ae287`，`red5-recycle-mutant.txt`）：8 个里 7 过、1 红，红在「池化复用」用例，先红在对象层断言：t=3835 时可见圆的谱面顺序为 1,2，应从大到小。
- 变体 B（只跳过 approachOrder 的取出时重设，圆的 zIndex 照常重设，`red5-approach-key-mutant.txt`）：同一用例红在 approach 断言：t=3835 时可见 approach 的顺序为 2,1，应当后出现的在上；对象层断言仍过。这一条证明 approach 断言本身会红。

## 远端 GPU 结果

远端 GPU 机（RTX 4090 D），WebGL 正常（`PASS-NVIDIA-WEBGL`）。

- 39m 在修前的 `cb2e3c48b` 上：红（见「红」，`red4-39m-*`）。
- 合并前 `71534bca5`，15 项（39m 加原清单 14 项：326 spec 与 13 个既有 spec，清单与原 `green-list` 一致加 39m）：113 通过、0 失败（77 + 36，`green4-regression-*.txt`）。其中 39m 11 通过，原 14 项 102 通过，与 `a465f48e6` 的数字相同。
- 合并后 `3ac1ae287`，4 项（组长指定：39m、326、325、17b）：22 通过、0 失败（39m 11、326 2、325 1、17b 8，`green5-merge4-*.txt`）。合并后没有重跑原清单里的其余 12 项，它们的结果只在合并前的 `71534bca5` 上有；要不要在合并后补跑，你定。
- 历史：`fff592963` 上 326 spec 2 通过，用时 28.3 s（`green3-e2e-*.txt`）；`a465f48e6` 上原 14 项 102 通过（70 + 32，`green1-regression-*.txt`）。之后的改动是 326 spec 的读数与注释、单测、approach 排序键的实现（zIndex 换成 `sortFunction`，先后不变）。

## 视觉验证（三轮）

approach 之间的先后修前修后相同（修前 zIndex = 谱面顺序，修后排序键 = 谱面顺序），修 approach 排序时没有重拍。

- R1，本机 `shot.mjs`，倒带取帧（`shots/r1-local-seek/`）：2600 帧里 c1 显示 MISS。原因：倒带重算时没有按键输入，命中丢了，不是渲染问题。据此把 T1 改成实时读数，并断言命中仍在。
- R2，本机 `shot.mjs`，实时帧（`shots/r2-local-live/`）：命中后的实时帧读到 judged=true、result=5（命中）。出图时已过约 2250 ms（c2 的 approach 已淡完，c2 显示 MISS），所以这一轮看的是命中状态与 1800 ms 的对照帧。
- R3，远端最终提交的产物（`shots/r3-remote-final/`）：
  - 1800 ms（命中前）：c1 压在 c2 上；c2 的大 approach 圈压在 c1 圈身上。
  - 2091 ms（c1 已命中）：c1 是紫色命中盘加光晕，压在 c2 左缘上。c2 的 approach 按公式约 1.27 倍圈径，在 220 px 的裁图里和圈边框合在一起，看不清，层序以 drawIndex 断言为准。
  - late 圆：S-25 与 S 时外圈细环可见，S+25 变淡，S+50 消失，淡出过程在帧上可以看到。

## 影响的 spec 面

- 读数钩子 `__owVisibility`：圆多了 `drawIndex`（`src/modes/shared/visibilityHook.ts`，e2e T1 读）。滑条与转盘不加（先前加过，没人读，已删）。
- 远端回归通过：17f（转盘与滑条的像素层序）、21e（失败掉落）、22h4、22i、32d、173、`gameplay-osu-slider-spinner-pooling`。
- 单测钉子（原值 → 新值 + 理由）：
  - `OsuPlayfieldRenderer.failDrop.test.mts` 层序：原 `[滑条体, A, B, 头圈, 球, 转盘]`（创建顺序）→ 新 `[转盘, 滑条体, 头圈, 球, B, A]`（谱面顺序，转盘最底）。圆的叶子数 9 不变，approach 仍是圆的子节点。掉落与返回键里的圆改按谱面顺序找。
  - `OsuPlayfieldRenderer.feedback.test.mts` 的 stage 子层标签：加入 `osu-approach`，在 `osu-judgement-above` 与 `osu-cursor` 之间（官方 `OsuPlayfield.cs:60-74`）。
  - `OsuPlayfieldRenderer.hitCircleNumber.test.mts`：圆按 zIndex 倒序取（原按创建顺序下标）；「缺个别字形」断言改比字形宽度（原比 Sprite 对象，失败时 diff 撑爆内存，跑了 214 s 后 OOM）。

## 旁支（票面之外，请决定是否开票）

1. 发现（不在本票）：转盘与跟随点的层序不符官方。我们的 `osu-follow-points` 层先加（`src/modes/osu/OsuPlayfieldRenderer.ts:603-604`），物件层后加（`:609-611`），转盘在物件层里，所以转盘画在跟随点之上。官方 `OsuPlayfield.cs:60-74` 的 `spinnerProxies` 在 `FollowPoints` 之下。影响：转盘与跟随点重叠时的顺序。要修需要另开一层。组长会另开一张票，本票不改。
2. 票面只写了圆与滑条参与开始时刻排序。转盘我按官方 `Drawable.CreateProxy`（`osu.Framework/Graphics/Drawable.cs:1557-1561`，代理之后原件不再渲染）留在物件层最底（`SPINNER_LAYER_Z`，`OsuPlayfieldRenderer.ts:2683`）。这是我的判断，请确认。
3. `seekPaused` 倒带后不回放按键，命中状态会丢（R1 实测）。读判定状态的 spec 不要在按下之后倒带；326 spec 已避开。其它 spec 有没有同样问题，我没查。
4. `tools/local/shot.mjs` 构建到 `.tmp/<槽位>-dist`，而 `tests/helpers/firstRunStorage41.ts` 读 `dist/index.html`，所以每次运行都打印「预置的预编记录对不上构建」，每个浏览器走首访预编。不影响结果，但拖慢本机截图。

## 检查与证据

- `npm run check`（`bb1874f0d`；`3ac1ae287` 之后代码只改了 326 spec 的注释）：rc=0。svelte-check 0 错 0 警告；单测 9692 个，9691 通过、0 失败、1 跳过（「真实谱面 801165」，需 `OW_NET_FIXTURES=1`，既有用例）；tools 测试 9/9。日志：`check-final.txt`。
- `src/modes/osu/*.test.mts` 全部单测（含 legacyFeedback 的两个文件，以及 325 的蛇形单测）：755/755（`osu-unit.txt`，在 `3ac1ae287` 上跑）。326 单测 8/8（`green5-layer-unit.txt`）；弄坏版本 A 红（`red5-recycle-mutant.txt`），变体 B 红（`red5-approach-key-mutant.txt`）。
- 证据目录 `c-layer326/` 共 43 个文件（含截图）。扩展扫描（盘符路径、仓库路径、主机、账号、私有地址、裸 IPv4、user@host、其它绝对根；覆盖证据目录、本报告、本分支的提交说明与新增行；模式先用已知坏样本验证过）：无命中。仅余构建警告里的公开文档链接（rolldown.rs，出现在几个 e2e 与远端日志里），不是私有地址。`git ls-files -o -i --exclude-standard -- <证据目录>` 的输出为空。
