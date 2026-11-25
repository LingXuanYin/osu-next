# c-ssdetail340：340 第二轮收尾（星级胶囊滚动、分组星级与配色、斜切按钮按下）

分支 `impl/c-ssdetail340`，基于集成分支 `rebuild/lanes-2026-10-01` 的 `<pruned>`。交付前集成分支已前进到 `96073ca14`（343 段的 31 个提交，与本票改动的文件无交集），本分支已并入它（合并提交 `360ec07c9`，无冲突）。之后集成分支又前进到 `6e48f158c`（345 的一张票面，只加 `.scratch/rebuild/issues/` 下的文件，与本票无交集），本分支已并入（合并提交 `57625e1bb`，无冲突）。

- 第三轮（leader 增量审查，小改后通过）的代码末次提交：`62ed19889`，已并入集成分支 `08a8e8fac`（合并提交 `f43d1a2db`）。内容见「第三轮增量审查」。
- 第二轮的代码末次提交：`1458d4d30`（在合并提交 `04e7384bf` 上只加了一条 340 断言，见「审查后补充」B）。合并提交 `04e7384bf` 并入集成分支 `d5ffabaea`；合并前的第二轮代码是 `<pruned>`。第一轮的末次是 `57625e1bb`（并入 `6e48f158c` 后的合并提交，其中 src、tests、tools 与 `360ec07c9` 相同）。再往前是 `360ec07c9`（并入 `96073ca14` 后的合并提交），再往前是 `<pruned>`（组标题脉冲：先红 `530e15cea`，实现 `<pruned>`）。之后的提交只改 `.scratch/`。
- 远端 e2e：第二轮的最终回归跑在 `<pruned>` 上（`fa`、`fb`，结果见「远端门禁」）；并入 `d5ffabaea` 后，`fa`、`fb` 在合并提交 `04e7384bf` 上重跑（`m2-fa`、`m2-fb`，同一组文件）；第一轮的最终回归跑在 `360ec07c9` 上（`merge-a`、`merge-b`，结果见「远端门禁」）；再并入 `6e48f158c` 后，340 整文件在 `57625e1bb` 上重跑（`merge-c`，14 通过）；合并前的 `final-c-a` / `final-c-b` 跑在 `<pruned>`，结果相同；较早的 `final-a` / `final-b` 跑在 `0f5b7c6f2`；340 整文件跑在 `a7b09c463`，`a7b09c463` 到 `<pruned>` 之间 340 文件没有变化。`0f5b7c6f2` 到 `a7b09c463` 之间只改了 `src/designTokenUsage.test.mts`（白名单）和 `tests/340-songselect-polish.spec.ts`（第 5 项的 9 星用例与新增的 6 星用例）；`<pruned>` 只改 `tests/43o-songselect-set-panels-group-folding.spec.ts` 的一处断言（第 2 项的连带，见「远端门禁」）。`530e15cea` 只改 340 spec（组标题脉冲的两条断言，先红），`<pruned>` 只改 `src/screens/SongSelect.svelte` 一行（组标题的 `--pl-accent`）。
- 证据在同名子目录 `c-ssdetail340/`。

## 审查后补充（leader 第二轮审查：A 是 B-05，B 是 6 星折角，C 是审查小项）

第二轮的代码在 `<pruned>`，之后并入集成分支得到合并提交 `04e7384bf`，再加一条 340 断言得到 `1458d4d30`（前一段里 `src`、`tests`、`tools` 的改动只来自集成分支的 342 等提交，`tests/120` 没有变化；340 spec 只在 `1458d4d30` 上加了一条断言）。B-05 的远端结果跑在 `7f12792c7` 与 `<pruned>` 上，两者的 `tests/120` 相同（`b05cand2` 与 `b05final` 都是 20/20）。

- A. B-05（`tests/120-songselect-ux.spec.ts`，原 `:533`、`:535`，现为 `:537`、`:539`）
  - 结论：不是 340 引入的回归。拟合的起点上界写死为排序后的第 4 个样本（`curveError` 里的 `sorted[3]`）。排行榜起播晚于它，上界就放不下真实起点，误差超过阈值。
  - 证据：录下的 150 次采样（基线 `6e48f158c` 60 次，340 诊断 90 次，汇总在 `b05-fit-analysis.json`）。
    - 起播下标（第一个离开 0 的样本，0 起算）：基线 2 → 8 次、3 → 52 次；340 为 2 → 16 次、3 → 74 次。两边都只落在第 3、第 4 个样本，没有更晚的起播，起播延迟的分布没有变。
    - 150 次录下的误差全部可以复刻（0 处偏差）。现行口径与修后口径的最大误差都是 0.007，没有一次超过阈值 0.12。
    - 把理想 OutQuint 曲线按真实采样网格推迟起播：现行口径推迟 2 帧时 67/90 红（最大 0.249），推迟 3 帧 90/90 红；修后全部通过（最大 0.009）。整段不动的负例修后 90/90 红；线性淡入（最大 0.534）修后也抓到。
  - 那次红（`c-f2d`）的原始采样没有留下。它的误差 0.248 与推迟两帧的模型（0.249）接近，这一条是由误差形状推出的，不是直接量到的。
  - 修法：`curveError` 加可选参数 `t0Cap`。B-05 传入第一个离开起点值的样本；整段都没动就取第一个样本（淡入没发生就红）。其它调用方不变。本分支对 `tests/120` 的改动只有这一处（7 行增、3 行删）。
  - 远端：修后 `b05cand2`（`7f12792c7`）20/20 绿；最终提交 `b05final`（`<pruned>`）20/20 绿。
  - 第三轮已改：阈值 0.12 → 0.05，见「第三轮增量审查」。原值放过了 400 ms 的淡入（临时实验实测 0.073、0.074）。
- B. 6 星折角（leader 裁定 (c)，照官方结构；`d084770e5` 起，`<pruned>` 补标题左边距）
  - 色带：组标题底色的第一层背景，硬边渐变，颜色为星级色，宽度是 `--ss-strip-w`。第二轮是收起 15、展开 30 单位（10 加图标宽，10 是面板圆角内缩，`Panel.cs:31`）；第三轮改为收起 5、展开 20，即图标宽，`Panel.cs:113` 的 `X = CORNER_RADIUS` 不再加一遍（见「第三轮增量审查」）；注释里的 `:112` 已改为 `:113`；图标宽见 `PanelGroupStarDifficulty.cs:180`（500 ms OutQuint）。`--ss-strip-w` 用 `@property` 注册，只对它做过渡。没有加 DOM 元素；`.ss-group-header::before`（`background-attachment: fixed` 的合成层，第 263 项）没有动。
  - 折角：颜色沿用官方规则，≥7 星为 Content1，否则 Background5（`:158`），画在色带上。
  - 标题：有色带的组标题文字左边距 10 单位（`PanelGroupStarDifficulty.cs:96`，`Margin.Left = 10`）。
  - 底边：有色带的组标题底边设为透明（`border-bottom-color: transparent`）。e2e 断言在 `expectStripCoversChevron` 里（`1458d4d30` 补上；第二轮原稿说「同步改了」不成立，当时 340 spec 没有这条断言）：计算后的底边色为 `rgba(0, 0, 0, 0)`。其它分组不变。
  - 颜色取值不变：底色与标题颜色沿用第 5 项的规则。
  - 测试：340 的断言校验色带颜色（第一层渐变的起始色）、`--ss-group-icon`，以及 `--ss-strip-w` 与折角右缘的关系（`expectStripCoversChevron`）。无色带的分组宽为 0。新增低于 1 星的用例（前 6 个物件的短谱，分组键 0）。白名单登记了 `--ss-strip-w`（`designTokenUsage.test.mts`）。
  - 视觉三轮（6 星、9 星以上、低于 1 星，各自收起与展开）：
    - 第一轮（`vis2`，`7f12792c7`，还没有标题左边距）：色带宽、折角位置与颜色对，但标题「6 星」紧贴色带边缘。之后补了左边距。
    - 第二轮（`vis3`，`<pruned>`）：标题与色带相距约 10 单位。当时看了 6 星与低于 1 星两档的收起与展开，都对。9 星以上这一档当时没有看，这是对 leader 要求的偏离；事后补看（`item5-r2-9plus-*`）：与第三轮逐点相同，收起与展开的版式都对，收起态右侧的渐亮同样存在（见「未做到的」）。
    - 第三轮（`fa`，`<pruned>`）：6 星、低于 1 星、颜色优先（计数 8，与低于 1 星同档）的收起与展开都对：色带宽度正确，展开时折角在色带里可见，标题与色带相距 10 单位。9 星以上：色带是灰（`rgb(51, 51, 51)` 的规则），展开时折角（Content1）可见，收起时折角隐藏（官方 `:181` 的 FadeTo 0），标题同样离色带 10 单位，都对。唯一没有解决的是收起态右侧的横向渐亮，见「未做到的」。
  - 截图在「证据」里，三轮分别是 `item5-r1-*`、`item5-r2-*`、`item5-r3-*`。
- C. 审查小项
  - C.1 第 3 项：控制实验（`ctrl3`，3/3 红在 `expect(off)`）、修前 20 帧入库（`item3-dt-samples-before-fix-20frames.json`）、0.03 星过冲的解释、措辞修正，都在第 3 项。原稿的「之后一直落后」已撤回：时间差表显示两帧之后追上。
  - C.2 `rollFrame` 与 `starInitialByKey`：订阅移除时删该键（`SongSelect.svelte:2072`）；卸载时清空（`:3550`），取消 `rollFrame`（`:3553`），并置 0（`:3554`）。
  - C.3 折角颜色令牌：340 断言 `--ss-group-icon`（`tests/340-songselect-polish.spec.ts` 的 `:553`、`:686`、`:712`、`:733`）：`:553` 按星数取值（≥7 为 Content1，否则 Background5），`:686` 是 9 星以上的 Content1，`:712` 是 6 星、`:733` 是低于 1 星的 Background5。
  - C.4 `tests/43h-songselect-random.spec.ts:13-14` 的括号嵌套改为一层，340 的说明挪到括号外。`src/screens/ModPresetPopover.svelte` 的 `ELASTIC`（第 22 行）挪到最后一个 import（第 19 行）之后。`src/screens/songSelectFilter.test.mts:261` 的注释写明「原值 → 新值 + 理由」。

## 第三轮增量审查（leader 小改后通过）

leader 审查单的 4 项和 2 处注释都已做完。代码提交：先红 `6ca78b64b`（只改测试），样式 `<pruned>`，采样产物按 tier 命名 `62ed19889`（这一条是我为修自己的覆盖问题多加的，审查单上没有）。

- 色带宽改为图标区宽：`--ss-strip-w` 收起 5、展开 20 单位（第二轮是 15 / 30）。有色带的组标题左内边距为 0：官方 `Panel.cs:113` 的 `X = CORNER_RADIUS` 是 TopLevelContent 在面板里的位置偏移，本仓的 `.ss-group-header` 就是 TopLevelContent，不再加一遍。标题仍离色带右缘 10 单位（`PanelGroupStarDifficulty.cs:96`），与折角同一 500 ms OutQuint 过渡。
- 色带断言（`tests/340-songselect-polish.spec.ts` 的 `expectStripCoversChevron`）：色带宽读画出来的那一层（`background-image` 第一个色标），折角宽读布局宽。单位取自标题左边距 ÷ 10（测试里的 `unit`，已写进产物），所以绝对值断言钉住的是「色带 : 标题左边距 = 5 : 10」。一次性交叉核对：`--ss-u` 由 `src/design/screenUnits.ts` 的 `u = min(W/1024, (H − 40·s1)/768)` 算出（`s1 = min(W/1024, H/768)`，`src/screens/songSelectLayout.ts:406` 写入）；`tests/120-songselect-ux.spec.ts:232` 的 `u(page)` 读的就是它。1280×720 下公式给 0.888671875 px，与 B-05 测试实读的 `unit`（`:265`）相同；1024×768 下公式给 0.947917 px，四档产物里的 `unit`（标题左边距 ÷ 10）都是 0.947917，与 340 量到的 4.739585 px ÷ 5 一致。1024×768 下没有实读 `--ss-u`。收起、展开两个稳态各比一次（±0.5 px）。展开途中从收起态开始逐帧采样（同一个 rAF 回调里读两者）：每帧色带宽与折角宽之差 < 1 px，途中至少一帧既不是收起也不是展开的宽（只要求 ≥1）。
- 中段计数（DT）：原为 `intermediate ≥ 3`，与页面在窗口里画了几帧无关。按审查改为 `≥ min(3, 窗口 [t0, t0+duration] 内 rAF 帧数 − 2)`。页内采样器加了 rAF 时间戳（与 `t` 同一个 `performance.now()` 时钟，只记时刻，不读显示值）；窗口帧数、下限、中段计数先写进 `item3-dt-window.json`，再做断言。逐帧 ±1 帧的带不动。
- 放宽的分支没有被触发：远端两次的窗口帧数是 16（先红那次）和 18（`62ed19889` 的 inc-340x3b，末次写入的那一次），下限都是 3，与旧断言相同。没有兜底：窗口帧数 ≤ 2 时下限 ≤ 0，断言会空过，按审查的写法没有加。能不能消除 `dt3head` 那类红，没有证明：那次红的运行没有帧戳，rAF 也可能在正常跑，而显示值只更新了三次；这一改动只针对帧数不足的情况。
- B-05 阈值：`tests/120-songselect-ux.spec.ts` 的 `expect(fit.err …)` 从 0.12 改为 0.05（现在是第 534 行；审查单上的 `:528` 是修前的行号，B-05 两条现在在 `:539`、`:541`）。原值的理由：与同文件其他淡入同值，抓不到 400 ms 的淡入（审查模拟的负例读 0.07–0.116）。新值的理由：150 次实录的最大误差 0.007，0.05 落在实录与负例之间。注释里两边都写了。
- 临时实验（不并入，分支已删）：`0f17a2938` 把排行榜淡入改成 400 ms（只改 `#song-select-ranking-content` 的 `in:fade`，`.ss-ranking-controls` 没动），并把色带宽过渡改成 400 ms（与折角的 500 ms 错开；这一条是我为验证同步断言加的，审查单上没有）。远端 `inc-b05red`：两条 B-05 红在 `排行榜淡入 vs OutQuint 300`，实测 0.073 与 0.074（> 0.05）；6 星用例红在同步断言，最大差 1.389 px（> 1 px，刚过线；阈值未改）。
- 注释：`tests/340` 里写 `::before` 的一句（现在是 `:565`；审查单上的 `:552` 是修前的行号）改为现状；`SongSelect.svelte` 的几何注释整段重写，官方引用 `Panel.cs:112` 改为 `:113`。
- 先红：`6ca78b64b`（只改测试，样式仍是 15 / 30）跑 340 ×1：4 条色带用例红在收起态绝对值（期望 4.739585 px，收到 14.2188 px），DT 绿。
- 指针位置（收起图）：`62ed19889` 的四档收起图都是指针停在组标题上拍的（按代码：`expectStripCoversChevron` 最后一次点组标题之后，`shotBothStates` 直接拍），这轮我看的 6 星收起图就是这种；图里的悬停样式没有另外核。346 票引用的 `item5-r3-9plus-collapsed.png`、`item5-r3-6star-collapsed.png` 不是这批，来自 `<pruned>`（`6ca78b64b` 之前；在 `<pruned>` 与 `f43d1a2db` 之间，340 spec 只被 `1458d4d30` 改过，加了两行底边颜色断言，没有指针动作）：9plus 那张前一步是 `mouse.move(0, 0)`，指针不在标题上；6star、below1 那两张前一步是分组下拉的 `selectOption`，按代码推断指针也不在标题上，图里没核。346 自己的未悬停证据是 `item5-difficulty-header-9plus-unhovered.png`（指针在 (0,0)，等 30 帧）。没有改 spec。
- 视觉：6 星收起、展开各一张（`62ed19889`，远端 `inc-340x3b`，DPR 2）。按 leader 的要求只做了一次目视（项目规则要求三轮，这一项没有补）。我自己看了：收起时色带是左缘一条 5 单位宽的绿色细条，圆角把上下两端切掉；折角收起时透明，看不见；标题「6 星」目测在色带右缘约 10 单位处。右半边偏亮，来源未核实（指针位置见上）。展开时色带宽到 20 单位，深色的折角图标正好居中在色带里，标题移到色带右缘约 10 单位处。两张都是「色带宽 = 图标宽、标题离色带 10 单位」的样子，没有看出问题。
- 远端采样（`inc-340x3b`，四档，三次重复里末次写入的那一次；三次各自的数值没有保留）：四档的色带宽与折角宽之差最大 0.015 px（阈值 1 px）；途中采到的帧数：颜色优先 9、9 星以上 12、6 星 12、低于 1 星 12；稳态为 4.74 px（5 单位）与 18.96 px（20 单位），单位 0.9479 px。
- 其他 spec：`tests/43h` 也用难度分组，但这次没有跑它，不在清单里；它不断言组标题几何。`tests/43o` 的组标题几何断言用的是艺术家分组，不受影响。
- 与 346 的分界：收起态右侧渐亮（来源未核实）与普通组标题的 10 单位左偏移归 346 票（`.scratch/rebuild/issues/346-collapsed-group-header-right-glow.md`），本段没有碰。

## 结论

- 第 3 项（星级胶囊滚动）：绿。量到切 DT 时目标只变了一次，不是两次（分叉 A）。滚动时钟读的是 rAF 时间戳：卡顿的两帧里它落后约 45 ms（常规约 18 ms），之后追上。改为每帧读 `performance.now()`（`c90bf70d4`）。修后 DT 曲线对模型的最坏偏差 0.03 星，其中 0.01 是取整格，其余折合约 0.8 ms（见第 3 项）。中段截图的显示值是 8.61，夹在 6.52 与 9.47 之间。
- 第 4 项（斜切按钮按下）：绿，本轮没有产品改动。按住中途的截图已看：整块缩小，斜切角度保留。拍前拍后缩放读数 0.957、0.932。
- 第 5 项（分组与配色）：绿。分组照官方 `(int)stars`；9 星以上的组用灰（字面量断言）；远端合成谱面得到 10 星的组；组标题的选中层脉冲改用组色（官方 `AccentColour = ratingColour`，`<pruned>`）。6 星组的折角对比已按 leader 裁定（c）改为色带，见「审查后补充」B。收起态右侧渐亮已转 346 票（`.scratch/rebuild/issues/346-collapsed-group-header-right-glow.md`），不在本段。
- B-05（`tests/120` 的 `:537`、`:539`，原 `:533`、`:535`）：不是 340 引入的回归。根因是拟合的起点上界写死为第 4 个样本，起播晚两帧以上就放不下（见「审查后补充」A）。修后两条各 10 次，共 20/20 绿（`b05final`）。第三轮阈值收紧到 0.05，`<pruned>` 上两条 ×10 仍是 20/20 绿（`inc-b05x10`；`tests/120` 自 `6ca78b64b` 起没有再变）。
- 第 6 项（对象统计淡入淡出）：不改代码，依据见下。
- `npm run check`：合并后的 `04e7384bf` 上退出 0（单测 9896 条，9895 通过，0 失败，1 跳过（既有））；合并前的 `<pruned>` 上也是退出 0（9884 条，9883 通过）。更早的 `360ec07c9` 上也是退出 0（9884 条，9883 通过），合并前的 `<pruned>` 上也是退出 0（9865 条，9864 通过）。

## 逐张票

| 项 | 处置 | 先红 | 绿（远端） |
| --- | --- | --- | --- |
| 3 星级胶囊滚动 | 修（分叉 A）：时钟改读实时；中段截图改为页内冻结时钟判定 | 曲线：`m3-1` 红（修前）；控制 `ctrl3`（时钟改回 rAF）3/3 红在 `expect(off)`；中段截图：`m3-2` 等待超时 | `r5-1` DT 绿；`r6-1` 中段截图绿；`dt5`（`<pruned>`）DT 五次全绿；`dt3head`（`7f12792c7`）三次中有一次在中段计数上失败（见「未做到的」） |
| 4 斜切按钮按下 | 核对，实现在第一轮已完成；本轮补按住中途截图 | 无行为改动 | `r4-1` 绿 |
| 5 分组与配色 | 做：整数星分组、四语言标题、9 星以上灰、标题 Content1；同步 43h 注释；本轮补：组标题的选中层脉冲用组色；第二轮：折角改为组标题底色里的色带（照官方结构，leader 裁定 (c)），标题左边距 10 单位 | 单测 `bb9b730f9`，该提交上单跑为红（见下）；9 星 e2e 用例是实现之后加的，没有先红，补救见「未做到的」；脉冲：`530e15cea` 先红（两条用例都红在脉冲是白色） | `r5-1` 配色与 9 星用例绿（旧期望）；`full-f50` 字面量版本与 6 星用例：340 整文件 14 通过；脉冲实现后 `final-c-a`：340 的 14 条全绿，含 9 星与 6 星两条组标题用例的脉冲断言；第二轮的色带：`vis2`、`vis3` 各 4 通过，`fa`（`<pruned>`）的 B 用例 4 通过 |
| 6 对象统计淡入淡出 | 接受判断，不改代码 | — | — |

## 第 3 项：星级胶囊滚动

- 量（`7d5804aab`）：采样器用 MutationObserver 记 `data-star-target` 每次变化的时刻、旧值、新值，不靠 rAF。修前 `m3-1` 的变化记录（`item3-dt-changes-before-fix.json`）只有一次：6.5243 → 9.4678（started 2，hits 0）。所以不是两次改目标。
- 修前的 20 帧（rAF 采样，`item3-dt-samples-before-fix-20frames.json`；`time_lag_ms` 是显示值反解出的模型时刻减去变化时刻）：常规帧落后约 18 ms（采样本身滞后一帧）。+130.5 ms、+146.6 ms 两帧落后约 45 ms，比常规多约 27 ms；下一帧（+153.3 ms）回到约 18 ms。这两帧之前有一段约 44 ms 的长帧（+86.7 ms 到 +130.5 ms），rAF 给的是帧开始的时刻，与这段落后对得上。之后几帧显示已接近终值，反解出的时间不稳，不作依据。原稿「之后一直落后」的说法撤回。
- 修（`c90bf70d4`）：`stepStarRolls` 每帧读 `performance.now()`；起算时把时钟接上。`<pruned>` 只把这段注释改成实测口径。
- 修后（`r5-1`，`item3-dt-samples-after-fix.json`）：变化之后 14 个显示采样。过冲（显示 − floor2(模型)）最大 0.03 星，出在变化后 40.8 ms（显示 7.95，模型 7.9286）。0.03 里的 0.01 是取整格；模型要到 7.95 还差 0.021 星，这一段的斜率约 0.026 星/ms，折合约 0.8 ms，即显示比模型超前约 0.8 ms。对这组采样做网格拟合，滚动起点比变化记录早约 0.45 ms，最大偏差降到 0.02 星，出在起点后 0.55 ms 的那个采样，折合约 0.65 ms。DT 用例的 ±1 帧带（约 17 ms）没有放宽。
- 对照（`ctrl3`，临时提交 `502c32c08`，不合并）：采样器仍是 MutationObserver，只把 `stepStarRolls` 的时钟改回 rAF 帧时间戳。DT 用例 3 次全部红在 `expect(off)`，带外显示值见 `item3-control-clock-raf-outofband.json`。所以 `m3-1` 的红是时钟造成的。`m3-1` 本身红在 `expect(off)`，带外的显示值是 8.78、8.98（它的错误现场记的时刻是 123、140 ms，与 20 帧表的原点不同，两者是同一次运行）。
- 中段截图，两次失败的原因不同：
  - `m3-2` 红：等待挂在 DT 切换之后才开始，错过了中段，超时。
  - `r5-1` 红（`13b3f2648` 已把等待挂到切换之前）：进度判定在页内做，但从判定通过到 Node 侧截图之间的往返，慢于 335 ms 的整段滚动，截到的是终值 9.46。
  - 改为页内检测进度 0.5–0.95 的那一刻冻结 `performance.now()`（`355e4152e`），截图与读值都在冻结中做，截完还原；拍前拍后读数应当相同。`r6-1` 绿：`item3-mid-roll-capsule.png` 显示 8.61，拍前拍后都是 8.61。
- 官方依据：
  - `osu.Game/Beatmaps/Drawables/StarRatingDisplay.cs:147-153`：每次目标变化都从当前显示值补间，时长 `100 + 80 × |新 − 旧|`，`Easing.OutQuint`（:151）。
  - `osu.Game/Beatmaps/BeatmapDifficultyCache.cs:76-87`：切 mod 只排一次 `updateTrackedBindables`（:87）。
  - 帧时钟读实时：`osu.Framework/Timing/FramedClock.cs:108-109`（每帧 `LastFrameTime = CurrentTime; CurrentTime = SourceTime;`）；源时钟 `StopwatchClock.cs:30`（`CurrentTime` 由 stopwatch 的 `ElapsedTicks` 得出，:35–37）。
- 未查清：m3-1 里 +130–147 ms 那 27 ms 额外的卡顿来源没有做 profile。星级计算在 Worker 里（`src/screens/songSelectStarRating.ts` 的注释），不是它。

## 第 4 项：斜切按钮按下

- 实现在第一轮（`93f5de5a6`）。本轮只补按住中途的截图（`1a9788bc9`）：用 `page.screenshot` 配固定 clip，不用 `locator.screenshot`（它会等过渡结束）；拍前拍后各读一次缩放。
- `r4-1`：1 通过（16.1 s）。`item4-rest.png`（静止，缩放 1）、`item4-mid-press.png`（按住中途，拍前 0.957、拍后 0.932，见 `item4-press.json`）。
- 官方：`osu.Game/Graphics/UserInterface/ShearedButton.cs:161-170`：按下 `Content.ScaleTo(0.9f, 2000, OutQuint)`（:163），松开 `ScaleTo(1, 1000, OutElastic)`（:169）。

## 第 5 项：分组与配色

- 分组（`d78e65a09`）：`difficultyGroup` 照官方 `osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:369-382`：`(int)stars` 截断；0 → 低于 1 星；1–14 → N 星；≥15 → 15 星以上。标题字符串对应 `BeatmapCarouselFilterGroupingStrings.cs:75`（BelowStars）、`:80`（Stars）、`:85`（OverStars），四语言都已补。身份是星数的数字串，与语言无关。
- 旧的 `difficultyBucket`：六个分界、七个区间（0.0-1.25 / 1.25-2.0 / 2.0-2.7 / 2.7-4.0 / 4.0-5.3 / 5.3-6.5 / 6.5+），被整数星取代。
- 同步的期望：
  - `src/screens/songSelectFilter.test.mts`：原来「按星级分组 = 七个区间」的用例换成 `defineGroupByStars` 的用例：键 `['0','1','2','6','14','15']`，计数 `[3,2,1,1,1,2]`，zh 标题。
  - `tests/43h-songselect-random.spec.ts`：注释里的「< 1.25」改成整数星的一档（行为不变：九个难度都 < 1）。43h 不在工单的受影响列表里，它按难度分组，所以加入了最终运行。
  - 43o 的 `apply('title','difficulty')` 断言的是集合类型，不依赖档名，未改。
  - 全仓搜过：`tests`、`src` 里没有旧区间的字面量；`tests` 里 `'difficulty'` 字符串的全部用法是 340、43h、43o 三个文件的分组调用，以及 43m、49z 里别的概念（选中种类、加载页字段），后两者不受影响。
- 先红：`bb9b730f9` 只含两个单测文件。在该提交的源码上单跑：`songSelectFilter.test.mts` 红（分组实际键 `['0.0-1.25','1.25-2.0','2.7-4.0','6.5+']`，期望 `['0','1','2','6','14','15']`）；`songSelectStarColour.test.mts` 红（`groupStarPalette` 尚不存在）。
- 配色（`d78e65a09`、`<pruned>`）：按 `osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:150-159`：
  - 9 星以上的边框、底色、发光用 `OsuColour.Gray(0.2f)`（`groupStarPalette` 的 `GROUP_STAR_GRAY` = `rgb(51 51 51)`），否则用星级色；
  - 底色 = 星级色的 `Darken(1f)`，即 `color-mix(in srgb, <色> 50%, black)`；
  - 折角图标：≥7 用 Content1，否则 Background5（:158）；
  - 标题恒为 Content1（:159）；
  - 展开的发光与边缘强调色用星级色（:157；`--ss-edge-colour`）。
- 组标题的脉冲用组色（实现 `<pruned>`，先红 `530e15cea`）：官方 `Panel.cs:277-284` 的选中层渐变取 `AccentColour`，没有时取 `Color4.White`；组标题的 `AccentColour = ratingColour`（`PanelGroupStarDifficulty.cs:154`）。本仓组标题原先不设 `--pl-accent`，脉冲（`PanelLayers.svelte:190`）回落到白。现在 `SongSelect.svelte:5516` 把 `--pl-accent` 设为组色。只有按难度分组的组标题有这个值（`groupStarColours` 对其它分组返回 null，`SongSelect.svelte:1977-1982`）；键 `0`（低于 1 星）到 `15`（15 星以上）的组都有色，组键就是 `difficultyGroup` 的 id（`songSelectCarousel.ts:154`）。其它分组的脉冲仍是白：官方对没有强调色的面板也取 `Color4.White`（`Panel.cs:277-284`），但没有逐个核对其它组在官方的 `AccentColour`，没查。先红：`pulse-red`，9 星与 6 星两条用例断言脉冲不是白色，2 个预期的红。
- 三角纹理（`PanelGroupStarDifficulty.cs:164-169`，≥8 与 <8 两种渐变）：本仓没有对应元素，按工单没有新加，见「旁支」。
- 9 星以上的 e2e 用例（`13b3f2648` 加，`a7b09c463` 改）：合成谱面（diffcalc 夹具的物件与定时点按 0.6 压缩）在 `r5-1` 得到 10 星的组。`a7b09c463` 起断言改为字面量：边框 `rgb(51 51 51)`、底色 `color-mix(in srgb, rgb(51 51 51) 50%, black)`、标题 `var(--ov-content1)`，不再用产品的 `groupStarPalette` 算期望值。
- 6 星的组（`a7b09c463` 新增的用例）：未压缩的 diffcalc 夹具，无 mod 星级 6.52，分组键 6。折角是 Background5（< 7 星），压在减半后的底色上，这一档最容易看不清，所以单独拍一张。
- 视觉（看过的图）：
  - `item5-difficulty-header.png`、`item5-difficulty-header-9plus.png`：`r5-1` 拍的。拍摄时的鼠标位置没有核实，所以它们不能用来判断悬停。右半边偏亮的来源见「未做到的」。
  - `full-f50` 的静止图（`item5-difficulty-header-9plus-unhovered-before-pulse.png`、`item5-difficulty-header-unhovered.png`）：鼠标移到 (0,0) 后等了 30 帧再拍，右半边仍然渐亮，所以不是悬停层。`item5-header-layers-9plus.json`：`::after` 透明度为 0，`keyboardSelected` 为 null，所以也不是键盘选中层。右半边的来源见「未做到的」。
  - 6 星（改后 `item5-difficulty-header-6star.png`，改前 `item5-difficulty-header-6star-before-pulse.png`）：折角可见但弱（色带之前的图，色带之后见「审查后补充」B）。
  - 折角色带之后的三轮视觉，见「审查后补充」B。
- 已裁定（leader 选 (c)，照官方结构，已做，见「审查后补充」B）：原来 6 星组的折角压在减半后的底色上，对比弱（计算值约 1.8:1，没有读屏）。现在折角压在色带上，色带是星级色。选项 (a)、(b) 未采用。

## 第 6 项：对象统计淡入淡出

- 不改代码。官方 `osu.Game/Screens/Select/BeatmapTitleWedge.DifficultyDisplay.cs`：
  - `:241-245`：谱面为空（`beatmap.IsDefault`）时，`ratingAndNameContainer` 与 `countStatisticsDisplay` FadeOut 300（:243–244）；
  - `:260-265`：`updateCountStatistics` 在空谱面时同样 FadeOut 300（:264）；
  - `:282`：统计算好后 `countStatisticsDisplay.FadeIn(200)`。
- 已经显示的统计再 FadeIn(200) 没有可见变化；只有从空谱面切过来时才有淡入。

## 检查

- 第三轮（`62ed19889`，拿 check 锁）：`npm run check` 退出 0（单测 9896 条，9895 通过，0 失败，1 跳过（既有）；test:tools 9/9；svelte-check 1619 个文件，0 错误 0 警告），日志 15:47:55（`CHECK_RC=0`）。impeccable `detect --json` 对 `src/screens/SongSelect.svelte` 在 `<pruned>` 上（`62ed19889` 不动这个文件）是 `[]`。
- 底边断言的提交（`1458d4d30`）拿锁跑 `npm run check`：退出 0（单测 9896 条，9895 通过，0 失败，1 跳过（既有）；test:tools 9/9；svelte-check 1619 个文件，0 错误 0 警告）。
- 合并后（`04e7384bf`）拿锁跑 `npm run check`，退出 0：单测 9896 条，9895 通过，0 失败，1 跳过（既有）；test:tools 9/9；svelte-check 1619 个文件，0 错误 0 警告。比合并前多出的 12 条是并入的 342 用例。
- 最终提交 `<pruned>`（合并前）上拿锁跑，退出 0（单测 9884 条，9883 通过，0 失败，1 跳过（既有）；test:tools 9/9）。中途两次红已修：`designTokenUsage.test.mts` 没登记 `--ss-strip-w`（`<pruned>`）；`tests` 的 tsc 报两处字符串转义（`7f12792c7`）。

- 第二轮的 impeccable `detect --json`：在 `<pruned>` 上重跑 `src/screens/SongSelect.svelte` 与 `src/screens/ModPresetPopover.svelte`，都是 `[]`（rc 0，无 stderr）。
- `npm run check` 在 `57625e1bb`（并入集成分支 `6e48f158c` 后）上拿锁跑，退出 0：单测 9884 条，9883 通过，0 失败，1 跳过（既有）；test:tools 9/9。之前的 `360ec07c9`（并入 `96073ca14` 后）、`<pruned>`（9865 条，9864 通过）、`e2a2758f0`、`a7b09c463` 上也都是退出 0。
- 较早的 check 红在 `designTokenUsage.test.mts`（`--ss-group-glow`、`--ss-group-icon`、`--ss-group-title` 是第 5 项新加的组标题运行期变量，没有进 `LOCAL_VARIABLES` 白名单）。已在 `<pruned>` 补上；此后的 check 全绿。
- impeccable `detect --json`：在合并提交 `360ec07c9` 上重跑（rc 0，无 stderr）：`src/screens/SongSelect.svelte`、`src/screens/ModPresetPopover.svelte` 都是 `[]`。两个文件本票都改过（`SongSelect.svelte` 在 `<pruned>`，`ModPresetPopover.svelte` 在第 4 项的 `93f5de5a6`），结论以这次重跑为准，不沿用更早的运行。检测器有效性：同一脚本对一个探针文件（侧边色条、渐变文字、弹跳缓动）报出三条。零发现只说明静态规则没有命中，不等于无障碍或版式通过。未加忽略项。

## 远端门禁

| 标签 | 提交 | 内容 | 结果 |
| --- | --- | --- | --- |
| `m3-1` | `7d5804aab` | 340 DT 曲线（修前） | 1 失败（预期的红） |
| `m3-2` | `c90bf70d4` | DT 曲线 + 中段截图（修时钟后） | 1 失败（中段截图等待超时），1 通过（DT） |
| `r4-1` | `1a9788bc9` | 第 4 项按下中途截图 | 1 通过 |
| `r5-1` | `13b3f2648` | 第 3 项 DT、第 5 项配色、9 星 | 3 通过，1 失败（中段截图在冻结之前截到终值 9.46） |
| `r6-1` | `<pruned>` | 第 3 项中段截图（冻结） | 1 通过（8.61） |
| `final-a` | `0f5b7c6f2` | 340 整文件 + 9 个存量 spec | 1 失败、78 通过。失败是 43o N1 的谱师文字：第 2 项的「谱师」前缀让它从 `Cr-A` 变成「谱师 Cr-A」，期望已改（`<pruned>`）。340 整文件在这次运行里全绿（含 DT 与中段截图） |
| `c-f2d` | `<pruned>`（`:535` 的时间窗内，同一远端机器上另有 342、343 段各一个运行，见「B-05」） | 43o N1（`:512`）+ 252 + 120（整文件） | 1 失败、27 通过。失败是 120:535（B-05 的 midFrame 变体，拟合误差 0.248，阈值 0.12）；43o N1、252 全绿。见下面「B-05」 |
| `120base` | `<pruned>`（集成基线） | 120 整文件 | rc 0，`:533`、`:535` 都绿 |
| `120rep` | `<pruned>` | 120 整文件（重复） | rc 0，21 通过（3.3 分钟），`:535` ✓ |
| `535a` | `<pruned>` | 120:535 单跑 | rc 0，1 通过（15.1 秒） |
| `b05-base` | `<pruned>`，交替 5 次（与 `b05-tip` 交替） | 120:535 单跑 | 5 通过（13.1–14.7 秒） |
| `b05-tip` | `<pruned>`，交替 5 次 | 120:535 单跑 | 5 通过（13.0–14.5 秒） |
| `pulse-red` | `530e15cea`（先红） | 9 星与 6 星两条用例，断言组标题脉冲不是白色 | 2 失败，都是预期的红：实际 `linear-gradient(to right, rgba(0, 0, 0, 0), color(srgb 1 1 1 / 0.35))` |
| `final-c-a` | `<pruned>` | 340 整文件 + 12 个存量 spec | 75 通过、0 失败，rc 0（chunk 1：70 通过，15.7 分钟；chunk 2：5 通过，1.4 分钟） |
| `final-c-b` | `<pruned>` | 11 个存量 spec（含 43o 两个、43h、43m-keyboard、43n-motion） | 132 通过、0 失败，rc 0（chunk 1：116 通过，22.2 分钟；chunk 2：16 通过，3.2 分钟） |
| `merge-a` | `360ec07c9`（并入集成分支后） | 340 整文件 + 12 个存量 spec | 75 通过、0 失败，rc 0（chunk 1：70 通过，15.8 分钟；chunk 2：5 通过，1.4 分钟） |
| `merge-b` | `360ec07c9` | 11 个存量 spec | 132 通过、0 失败，rc 0（chunk 1：116 通过，22.3 分钟；chunk 2：16 通过，3.2 分钟） |
| `merge-c` | `57625e1bb`（并入 `6e48f158c` 后；src、tests、tools 与 `360ec07c9` 相同） | 340 整文件 | 14 通过、0 失败，rc 0（2.8 分钟） |
| `final-b` | `0f5b7c6f2` | 12 个存量 spec（分两块） | 68 通过（59 + 9），rc 0 |
| `full-f50` | `a7b09c463` | 340 整文件（字面量 9 星、6 星、冻结中段） | 14 通过，rc 0（2.5 分钟） |
| `m2b` | 临时提交 `e9ae35834`（`a7b09c463` 上拔掉灰） | 9 星用例：字面量断言应当红 | 红，符合预期：边框期望 `rgb(51, 51, 51)`，实际 `rgb(24, 9, 32)`（即 10 星的分组色） |
| `diag` | `d6507eba1`（诊断，之后已撤掉） | 9 星与 6 星两条用例，只记录层来源（不断言） | 2 通过，rc 0（21.7 秒）；层结构见 `item5-layers-deep-*.json` |
| `b05base` | `4137fa787`（临时：`6e48f158c` 加诊断，不合并） | 120:535 ×30、×30 | 60 通过；起播下标 2 → 8、3 → 52 |
| `b05diag` | `f72bf7324`（临时：340 加诊断，不合并） | 120:535 ×15、×15、×30、×30 | 90 通过；起播下标 2 → 16、3 → 74 |
| `ctrl3` | `502c32c08`（临时对照，时钟改回 rAF，不合并） | 340 DT ×3 | 3 红，全部在 `expect(off)` |
| `dt3head` | `7f12792c7` | 340 DT ×3 | 2 通过；1 红在 `intermediate.length ≥ 3`（收到 2） |
| `vis2` | `7f12792c7` | 340 的 B 用例四个（截图，第一轮） | 4 通过 |
| `b05cand2` | `7f12792c7` | 120:537、:539 各 10 次 | 20 通过 |
| `vis3` | `<pruned>` | 340 的 B 用例四个（截图，第二轮） | 4 通过 |
| `dt5` | `<pruned>`（最终） | 340 DT ×5 | 5 通过 |
| `b05final` | `<pruned>`（最终） | 120:537、:539 各 10 次 | 20 通过 |
| `fa` | `<pruned>`（最终） | 340 整文件 + 12 个存量（`list-fa`，与 `merge-a` 同一组文件） | 76 通过、0 失败，rc 0（chunk 1：69 通过，16.5 分钟；chunk 2：7 通过，2.0 分钟）。340 比 `merge-a` 多一条（新增的低于 1 星用例） |
| `fb` | `<pruned>`（最终） | 11 个存量（`list-fb`，与 `merge-b` 同一组文件） | 132 通过、0 失败，rc 0（chunk 1：73 通过，16.3 分钟；chunk 2：59 通过，10.4 分钟），与 `merge-b` 同数 |
| `m2-fa` | `04e7384bf`（并入 `d5ffabaea` 后） | 340 整文件 + 12 个存量（`list-fa`，同上） | 76 通过、0 失败，rc 0（chunk 1：69 通过，16.0 分钟；chunk 2：7 通过，1.9 分钟） |
| `m2-fb` | `04e7384bf`（并入 `d5ffabaea` 后） | 11 个存量（`list-fb`，同上） | 132 通过、0 失败，rc 0（chunk 1：73 通过，15.6 分钟；chunk 2：59 通过，10.8 分钟），与 `merge-b` 同数 |
| `m3-340` | `1458d4d30`（只加底边断言） | 340 整文件 | 15 通过、0 失败，rc 0（2.9 分钟）；含新增的底边断言 |
| `inc-red1` | `6ca78b64b`（先红，只改 340 与 120 的测试） | 340 整文件 ×1 | 4 失败、11 通过：4 条色带用例红在收起态绝对值（期望 4.739585 px，即 5 单位；收到 14.2188 px，即 15 单位）；DT 绿（窗口 16 帧，下限 3，中段 10） |
| `inc-340x3` | `<pruned>`（样式，产物名未按 tier 区分） | 340 整文件 ×3 | 45 通过、0 失败，rc 0（9.1 分钟）。这一次的采样产物还没按 tier 区分，只作为 `<pruned>` 的通过记录 |
| `inc-340x3b` | `62ed19889`（最终） | 340 整文件 ×3 | 45 通过、0 失败，rc 0（9.1 分钟）；远端 RTX 4090 D（WebGL 已确认为 NVIDIA）；以下数值取自三次重复中末次写入的那一次；DT 窗口 18 帧、下限 3、中段 12；色带四档最大差 0.015 px |
| `inc-b05x10` | `<pruned>` | 120 的两条 B-05（`:539`、`:541`）×10，阈值 0.05 | 20 通过、0 失败，rc 0（3.7 分钟） |
| `inc-b05red` | `0f17a2938`（临时实验，不并入，分支已删） | 120 的两条 B-05 + 340 的 6 星用例（`:761`）×1；排行榜淡入 400 ms，色带宽过渡 400 ms（与折角的 500 ms 错开） | 3 失败，都是预期的红：B-05 两条红在 `排行榜淡入 vs OutQuint 300`（实测 0.073、0.074，阈值 0.05，旧阈值 0.12 会放过）；6 星红在同步断言（最大差 1.389 px，阈值 1 px，刚过线，阈值未改） |

`m2b` 的 SHA 只在对象库里，不在分支上。同样只在对象库里、不在分支上、不合并的还有 `f72bf7324`、`4137fa787`、`502c32c08`（诊断与对照，见上表）。拔灰的本地单测对照：`d66df8b6c`（`<pruned>` 上）单跑 `songSelectStarColour.test.mts` 红，底色 `var(--star-11)` 对 `rgb(51 51 51)`。分组的人为缺陷 M1（`c19dfd520`：`starInt` 固定为 0）本地单跑 `songSelectFilter.test.mts` 红，实际键 `['0']`；远端没有跑它，因为 9 星用例会在前提行 `≥9` 上红，证明不了灰。

`<pruned>` 的提交信息以 `43h` 开头（它是第 5 项连带的注释改动，应当以 340 开头）。没有改写历史：报告和远端日志里引用了这个 SHA。

## 受影响的 spec 面

- 340（整文件）。
- 存量：43i、22h4（6 个文件）、250、56、46d2b（5 个）、73、43e、244、43d、43o（2 个）。
- 加上 43h（按难度分组，注释改了）。最终回归（`<pruned>`）另加 43m-songselect-keyboard-traversal 与 43n-songselect-panel-motion（两个都引用 `row-mapper`）。
- 第 2 项（第一轮实现）的连带：难度面板的谱师文字多了「谱师」前缀。`row-mapper` 的全部引用（`git grep -l "row-mapper" -- tests`，8 个文件）逐个看过：340（新断言）、43o N1（精确比对，改为 `/Cr-A$/`，`<pruned>`）、252 与 120（版式与溢出的读数）、43e（颜色对比）、43m-keyboard 与 43n-motion（文字区域的对比度，最终回归里跑）、73（层对比度）。43m-c-global-selection 与 43n-triangles 不引用它。
- 结果：`final-a`（`0f5b7c6f2`，10 个文件：340 整文件 + 9 个存量）、`final-b`（`0f5b7c6f2`，12 个存量：68 通过）。340 整文件在 `a7b09c463` 上另跑（`full-f50`）。`0f5b7c6f2` 到 `a7b09c463` 之间存量 spec 没有改动，它们的结果按 diff 推断仍然有效，没有在 `a7b09c463` 上重跑。
- 252 与 120 只在 `<pruned>` 上跑过（`c-f2d`，它的 120 是整文件），没有进最终清单。之后产品代码上的改动只有 `<pruned>` 的一行 `style:--pl-accent`（`SongSelect.svelte:5516`，只在按难度分组时有值），另外是并入的 343 改动。`tests/120`、`tests/252` 在 `<pruned>..HEAD` 与 `<pruned>..96073ca14` 里都没有改动。按 diff 推断两者的结果仍有效；343 的改动对它们的影响没有逐个核对，没有重跑。
- 并入集成分支后（`96073ca14`，343 段的 31 个提交，44 个文件；与本票的 37 个文件无交集，合并无冲突），两份清单在合并提交 `360ec07c9` 上重跑，全部通过（`merge-a`、`merge-b`）。再并入 `6e48f158c`（只加一张票面）后，src、tests、tools 与 `360ec07c9` 相同，check 与 340 spec 在 `57625e1bb` 上重跑（`merge-c`，14 通过）。
- 第二轮的最终回归（`<pruned>`）：`fa`（13 个文件，与 `merge-a` 同一组）与 `fb`（11 个存量，与 `merge-b` 同一组）。`b05final` 只跑 `tests/120` 的 `:537`、`:539`。

## 未做到的 / 未核实

- 9 星 e2e 用例没有先红：它是实现之后加的（`13b3f2648`）。补救是人为缺陷 `m2b`（上表，红在它应当红的断言上）。第 527 行的配色用例仍用产品的 `groupStarPalette` 算期望值，只验证接线；取值的判别靠单测 `songSelectStarColour.test.mts`（拿掉灰的本地单跑，`d66df8b6c`，红）。
- 视觉的截图轮次：第 3、4 项工单各要一张，已满足（`r6-1`、`r4-1`）。第 5 项看了三轮：`r5-1`、`full-f50`（两轮之间没有改动），第三轮在脉冲改成组色之后（`final-c-a`）。第三轮看到的（色带之前的图）：9 星静止图的右半边不再泛白，整条是一致的深灰（`item5-difficulty-header-9plus-unhovered.png`，改前为 `…-before-pulse.png`）；6 星的右半边也回到组色（`item5-difficulty-header-6star.png`，改前为 `…-before-pulse.png`）。低于 1 星那档（`final-c-a` 的 `item5-difficulty-header-unhovered.png`，入库为 `item5-difficulty-header-unhovered-after-pulse.png`）也看过：左深右浅的灰紫，右半边没有白色泛光。6 星折角的对比没有变，见「未决」。
- 收起态组标题右侧的横向渐亮（已转 346 票，不在本段）：色带之后的收起图（第二轮 `item5-r2-9plus-collapsed.png`，第三轮 `item5-r3-9plus-collapsed.png`）从 x400 到 x990，绿通道是 41 到 58；6 星是 103 到 120，低于 1 星是 89 到 106（用 Pillow 逐点量）。三轮的数值相同。色带之前的 9 星静止图（`item5-difficulty-header-9plus-unhovered.png`）同一段是中性的 31 到 38。展开图（点击之后拍，指针在标题上）是中性的，9 星 30 到 32。收起图是点击之前拍的，拍摄时指针的位置没有记录（`shotBothStates` 不移动鼠标），所以悬停不能排除；它也不是色带的渐变（色带的渐变在 15 单位处截止）。来源没有查清，官方对应的做法也没有核对，本轮不改。要定论需要一张移开指针之后拍的收起图；请 leader 看 `item5-r3-9plus-collapsed.png` 判定要不要处理。
- 组标题右半边偏亮：10 星静止时 `::after` 透明度为 0、没有键盘选中，移开鼠标后渐亮仍在（`item5-header-layers-9plus.json`）。来源已定位：展开的组标题被选中层点亮（`isLit = selected || expanded`，`SongSelect.svelte:1087-1090`）。`PanelLayers.svelte:190` 的 `.pl-pulse` 从透明渐变到 `--pl-accent` 的一半，右半边因此变亮；组标题没有设 `--pl-accent`（只有难度面板设，`SongSelect.svelte:7814`），脉冲回落到白色。它的不透明度会变（快照 0.40、0.47）。6 星同样有这一层（`item5-layers-deep-6star.json`）。左半边的光晕是组标题自己的渐变（`.ss-group-header.is-expanded`，灰 0.4 到 50% 透明）。部分已修（`<pruned>`）：组标题的 `--pl-accent` 设为组色，脉冲跟组色走，白色泛光没有了；剩下的横向渐亮见上面的「收起态组标题右侧的横向渐亮」。修前的证据是 `item5-layers-deep-9plus.json`；修后的结果见第 5 项。
- 第 3 项 m3-1 里 +130–147 ms 的 27 ms 额外卡顿来源未查清。
- 第 3 项的 DT（第三轮按审查改为 min(3, 窗口 rAF 帧数 − 2)：远端两次窗口帧数 16、18 时下限仍是 3，放宽的分支没有触发；能否消除 `dt3head` 那类红未证明，见「第三轮增量审查」）：修后 `dt3head`（`7f12792c7`，3 次：2 绿、1 红）与 `dt5`（`<pruned>`，5 次全绿）。那一次红在 `intermediate.length ≥ 3` 上（收到 2）。它的采样只有 5 条：变化前 1 条，变化后 4 条（6.52、8.65、9.36、9.46）。第一次显示更新在变化后 75.8 ms（修后的 `r5-1` 里约 10 ms），之后的间隔大，中间值只有两个。显示值与模型对得上，只是 240 ms 里只更新了三次。同一时段（13:30:18–13:31:45）的门禁日志里，有 20 个其它日志的时间窗与它交叠（按 start 与 end 统计；有的批次跨度很长，所以这个数不是同时在跑的数量）。远端有 6 个槽位，多批并发是常态，负载是这条断言的常态条件；原因未证实。断言未改，交 leader 定（见旁支）。中段截图（冻结版）只跑过 3 次，没有重复跑。合并后的 `m2-fa` 与 `m3-340` 各含一次 DT，都通过。
- B-05（120:535，midFrame 变体）：原因已找到，见「审查后补充」A。下面是第一轮的计数，保留作记录。
  - 整文件运行（`workers: 1`，`:533` 在前，同一个 worker 里接着跑 `:535`；c-f2d 里 `:533` 10:05:33 开始，`:535` 10:05:42 开始）：`<pruned>` 上 2 次，红 1 次（`c-f2d`，拟合误差 0.248，阈值 0.12，产物 `b05-fit-red-c-f2d.json`），绿 1 次（`120rep`）；`<pruned>` 上 1 次（`120base`），绿。
  - 单跑 `:535`：`<pruned>` 上 6 次（`535a` 1 次，`b05-tip` 交替 5 次），全绿；`<pruned>` 上 5 次（`b05-base` 交替），全绿。
  - 时间窗重叠（取自各日志首行 `start=` 与末行 `done end=`，只统计带这两个标记的日志，共 68 个，别的格式不在内）：红的那次 `:535` 的 10:05:42–10:05:50 内，342 的 `c-meter342-r3-all-x5`（10:01:19–10:06:21）与 343 的 `c-style343-rd2-calbase`（10:04:30–10:06:02）也在跑。交替的 10 次：base-1、base-2（末 1 秒）、tip-1 与 343 的 `c-style343-rd2-cursor`（10:33:26–10:41:11）重叠；base-4、base-5、tip-4、tip-5 与 343 的 `leader-343-rest13`（10:46:48–11:02:02）重叠；base-3、tip-2、tip-3 没有重叠。
  - 第一轮结论（已被第二轮取代）：整文件 1/2 对 0/1，单跑 0/6 对 0/5，样本太小，当时定不了。第二轮找到了原因（见「审查后补充」A）：150 次录下的采样复刻一致，最大误差 0.007，修后候选版与最终提交各 20/20 绿。本分支对 `tests/120` 的改动只有 B-05 的拟合起点。

## 旁支（范围外，未动）

- `src/designTokenUsage.test.mts`（`LOCAL_VARIABLES`）：`--lb-card-gap`、`--ss-filter-chevron-h`、`--ss-filter-chevron-w` 等在当前树里没有任何文件引用它们，单测打印「陈旧条目」（info，不失败）。与 340 无关，是白名单里的历史条目。
- 三角纹理（`PanelGroupStarDifficulty.cs:164-169`）未画：本仓没有对应元素。要不要加，另开票。
- 切 DT 之后约 1.9 s 目标才变化（m3-1：点击 8165.9 ms，变化 10023.0 ms）。星级计算在 Worker 里，这是计算时长，不是主线程阻塞。要不要优化，另议。
- （第三轮已处理：阈值 0.05，临时实验的 400 ms 淡入红在该条断言上，见「第三轮增量审查」）`curveError` 的阈值 0.12 放过 400 ms 的 OutQuint（模型负例最大 0.116）：排行榜淡入的时长没有被两条 B-05（现在是 `:539`、`:541`）卡到 300 ms。阈值已在第三轮收紧到 0.05（见上）；噪声底是 150 次实录的最大 0.007。
- （第三轮按审查改为 min(3, 窗口 rAF 帧数 − 2)，远端两次的下限仍是 3，效果未证明，见「第三轮增量审查」）DT 的中段计数断言（原 `intermediate.length ≥ 3`）对远端负载敏感：一次计数失败，同一时段负载高，未证实为原因。按时间窗计数的改法已在第三轮按审查做出（见上），是否消除这类失败未证明。

## 证据

子目录 `c-ssdetail340/`：

- 第 3 项：`item3-dt-changes-before-fix.json`、`item3-dt-changes-after-fix.json`、`item3-dt-samples-after-fix.json`、`item3-mid-roll-capsule.png`、`item3-mid-roll-capsule.json`
- 第 4 项：`item4-rest.png`、`item4-mid-press.png`、`item4-press.json`
- 第 5 项（脉冲改之前）：`item5-difficulty-header.png`、`item5-difficulty-header-9plus.png`、`item5-difficulty-header-unhovered.png`（`r5-1`、`full-f50`）。
- 第 5 项（脉冲改之后，`final-c-a`）：`item5-difficulty-header-9plus-unhovered.png`、`item5-difficulty-header-6star.png`、`item5-difficulty-header-unhovered-after-pulse.png`（低于 1 星，原样复制自 `final-c-a` 的 `item5-difficulty-header-unhovered.png`；同名的 `item5-difficulty-header-unhovered.png` 是 `full-f50` 的修前图，保留不动）；改前的对照：`item5-difficulty-header-9plus-unhovered-before-pulse.png`、`item5-difficulty-header-6star-before-pulse.png`。
- 第 5 项层结构：`item5-header-layers-9plus.json`、`item5-header-6star.json`、`item5-layers-deep-9plus.json`、`item5-layers-deep-6star.json`（后两个是诊断，`d6507eba1`）。
- 120 B-05 那次红的拟合产物：`b05-fit-red-c-f2d.json`。
- 第二轮：`b05-fit-analysis.json`（起播下标、误差与模型表；起播下标由原始采样重算，模型表已在 90 次运行上重算核对，口径见文件 note）、`item3-dt-samples-before-fix-20frames.json`（修前 20 帧）、`item3-control-clock-raf-outofband.json`（控制 3 次的带外采样）。
- 视觉三轮（截图）：`item5-r1-{6star,9plus,below1}-{collapsed,expanded}.png`（第一轮，`vis2`，`7f12792c7`）；`item5-r2-…`（第二轮，`vis3`，`<pruned>`）；`item5-r3-…`（第三轮，`fa`，`<pruned>`）。
- 第三轮增量审查：`inc-red1-item3-dt-window.json`（先红那次的 DT 窗口）、`inc-b05red400-B05-fit.json`（临时实验 `0f17a2938` 的第二条拟合误差）、`inc-b05red400-item5-strip-open-samples-6star.json`（同一实验的 6 星逐帧采样，最大差 1.389 px）；`inc-340x3b-item5-6star-collapsed.png`、`inc-340x3b-item5-6star-expanded.png`（`62ed19889` 的 6 星截图，DPR 2）；`inc-340x3b-item5-strip-open-samples-{colour-first,9plus,6star,below1}.json`（逐帧采样，按 tier 命名）、`inc-340x3b-item3-dt-window.json`（DT 窗口）。
