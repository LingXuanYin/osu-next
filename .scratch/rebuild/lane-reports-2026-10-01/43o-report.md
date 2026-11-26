# 43o 报告：轮播的谱面集面板与分组折叠（D108；并入 D161、D192、D193；D162）

**状态**：✅ 2026-10-17 关闭。
- 核销 D108、D161、D192、D193、D162。
- 新登记三条：
  - D198：9 星以上文字渐变，交 43n；
  - D199：页面错误收集器把第三方内嵌资源算进来，交新票 02i；
  - D200：搜索里同一个数值键写两次只剩后一个条件，交 34d。
- 实现用 sonnet xhigh，同一个实现方分四段：
  1. 第一阶段：只读设计；
  2. 2a：在 HEAD 副本里写纯函数模块；
  3. 2b：接线与验证，起点 `13be3e5`；
  4. 2b 交付后补 D162，并补视觉记录、加第 5 轮。

**证据**：[`43o-evidence/`](43o-evidence/)。
- 实现方交付原文：
  - 设计 `phase1-design.md`；
  - 2a `phase2a-report.md`；
  - 2b `phase2b-report.md`；
  - D162 与第 5 轮 `phase2b-d162-report.md`。
- 红绿：`new-spec-red-on-head.*`、`new-spec-green-x3.*`、`d162-spec-green-x3.*`。
- 变异：
  - 浏览器 `browser-mutations-*`（M01–M32，B1–B4，含 B3b）与 `d162-browser-*`（MD1–MD4）；
  - 单测 `unit-mutations-*` 与 `d162-unit-mutations-*`。
- 回归：
  - 基线 `baseline-{A,B}.*`，终稿 `regression-final-{A,B}.*`，逐文件对照 `regression-final-per-file.txt`；
  - D162 之后 `d162-regression.*`，逐文件对照 `d162-regression-per-file.txt`。
- 测试改动：`spec-change-sites.txt`，逐处「文件:行 + 原因码」，由 `git diff` 机械生成。
- 视觉：`visual-predictions.md`（预测在前，观察记录追加在末尾）与 `shots/`。
- leader 的复跑与核对：`leader/`。

**裁定**：本报告不重述，见票面以下各节：
- 「裁定（2026-10-16，leader，审第一阶段报告后）」；
- 「2a 交付与 2b 补充裁定」；
- 2b 中途的三节「裁定追加」：排序方向标签、43e 对比度回退、星级胶囊字色；
- 交付后的一节「裁定追加」：D162。

## 结论

- 轮播按官方结构重建，分成分组标题、集合面板、集内难度、单独难度四种面板，展开状态由选中派生。
- 排序比较器与分组语义照官方（D192、D193）。1024×768 下星级不再被省略号吃掉（D161）。删除集合、导入替换之后，解析缓存按内容身份回收（D162）。
- 直接证据：
  - 新 spec 18 条，HEAD 上全红，终稿 ×3 全绿；
  - 浏览器变异 M01–M32、B1–B4、MD1–MD3，单测变异 52 + 9 条，全部打红；
  - leader 在新构建上复跑了 72 份回归，与实现方逐文件一致；D162 之后又复跑 6 份，37/37 通过；
  - leader 自己跑的 `npm run check` 退出 0。
- 有一处要如实说：视觉循环只有「一轮四组场景」加交付后补做的第 5 轮，见「偏离」第 5 条。

## 偏离与有意差异

1. **星级胶囊与 ruleset 图标的字色**按对比度取纯黑或纯白，分界由 `app.css` 的色板推出（3.06、3.34、7.85 星）。
   - 官方是三档：6.5 星以下黑 75%，6.5 到 9 星 `Orange1`，9 星以上文字渐变（`osu.Game/Graphics/OsuColour.cs:26,67-76`）。
   - 理由：本仓色板是 03 号票原创的，明暗走向与官方不同。照搬官方分界时，最低读数是 1.02:1（6.6 星）。
   - 按对比度取档后，全星级最低 4.5829:1，即 √21。
   - 9 星以上的文字渐变登记为 D198，交 43n。
2. **排序方向标签按键的实际方向显示**。添加日期、最近游玩默认显示「↓ 降序」，开关仍是整体反转官方顺序。官方没有方向开关（D193），这一条只要求标签与顺序一致。
3. **StarCounter 的颜色等于星级色**，与官方 `PanelBeatmap.cs:271` 的 `starCounter.Colour = diffColour` 一致。8.5 星以上本仓色板收尾是深紫，星星几乎看不见；官方收尾是黑色，同样如此。不改。
4. **R26**：焦点落在不可见项上时，官方给出的 y 值不复刻，单测里写明了。依据是实现方的推理，没有跑过官方实现。键盘遍历归 43m。
5. **视觉循环不是三轮「改 → 截图 → 看 → 再改」**（CLAUDE.md「本机 GPU 与视觉验证循环」）。
   - 实际做的：第 1–4 轮是一次截完的四组场景，中间没有改动；第 5 轮是交付后 leader 要求补的，针对白字档。第 5 轮没有看出要改的，所以没有后续轮次。
   - 代价：只有迭代才会暴露的视觉缺陷，没有被排除。
   - 补救：leader 亲眼看了 15 张；第 5 轮把浏览器里从没渲染过的那一档补上了。
   - 同一组件的视觉迭代还会在 43n 发生：选中位移、间距、过渡都改这几块面板。

## 用例与红绿

- 新 spec `tests/43o-songselect-set-panels-group-folding.spec.ts` 共 18 条，覆盖 N1–N13，另含 N5b、N9b、N11b、N11c 和夹具前提。
  - 在 HEAD 副本上 18/18 红。其中 10 条是断言失败，8 条是临时压到 25 s 的超时；那个副本只改了 `test.setTimeout`，用完已删。
  - 在工作树上 `--repeat-each 3`：54 条全部通过（`new-spec-green-x3.log.txt`）。
- 43e 新增 4 条：
  - 仪器校准：合成色对截图像素，最大差 0.87 级（1920）、1.87 级（1280）；
  - 单独成行的面板；
  - 胶囊；
  - 新旧仪器对照：在 HEAD 页面的 4 个旧测点上读数逐位相同，见 `instrument-compare-head.log.txt`。
- 43l 新增 2 条。
- 43g 的计时敏感用例 ×4：8 条全部通过。

## 变异

- **浏览器变异 M01–M32**：全部变红（`browser-mutations-run1.log.txt`，脚本与定义 `browser-mutations-runner.mjs.txt`、`browser-mutations-defs.mjs.txt`）。每条变异都配一条应当保持绿的对照用例。
  - M21、M25 第一轮存活。加强 N11c、N8 之后重跑，分别被打红（`browser-mutations-rerun-M13-M21-M25.log.txt`）。
  - M13 第一轮的对照选了 N12，可 N12 自己也测「标题上按 Enter 收起」，所以对照跟着红（记为 `CONTROL-RED`）。改用 N13 作对照重跑：N4 红，N13 绿。
- **2b 中途追加 B1–B4（含 B3b）**：全部变红。包括胶囊字色改回琥珀或黑 75%、方向文案写死、`--text-muted` 改回。
- **单测变异 52 条**：全部变红。D192 由 R6a、R6e 守，D193 由 R6b、R6c、R6d、R6f、R6g、R6h 守。
- **对比度全星级单测**自带一条对照：谱师名改用 `--text-muted` 时，确实有星级低于 4.5:1。这说明合成函数分得出对错。
- D162 的变异见下一节。

## D162（2b 交付后补做）

- **接线**：
  - 删除路径：`confirmDeleteSet` 在 `await deleteBeatmapSet` 成功之后，调用 `forget(被删集合的 contentHash)`；
  - 替换路径：`handleFiles` 在 `refresh()` 之前调用 `forgetReplacedBeatmaps(outcomes)`；
  - 旧内容身份由 `ImportOutcome` 的 `replaced` 新增的必填字段 `replacedContentHash` 提供。选这个而不在页面里留快照，理由写在 `import.ts` 该字段的注释里：只有 `importOszFiles` 同时握着碰撞判定和旧 meta。
- **顺带修的竞态**：`get()` 原先在 `await` 之后无条件落缓存，在途读取会把 `forget` 撤销。现在按内容身份记代次：
  - `forget` 把代次加一，并摘掉这个身份的在途读取；
  - 读取完工、落缓存之前，比较代次，不一致就不写回；
  - 旧读取的 `finally` 只摘自己那一条在途记录。
- **单测**：`songSelectRawBeatmap.test.mts` 新增 5 条，用可控的 `yieldToEventLoop` 和 store 闸门把读取卡在 await 上，不靠挂钟。单测变异 L1–L7、I1–I2 共 9 条全红（`d162-unit-mutations-result.txt`）。
- **端到端**：新 spec `tests/43o-d162-raw-loader-forget.spec.ts` 共 2 条，×3 共 6 条通过。读的是只读钩子 `__ow43oRawBeatmapCache`，它只返回条目数和内容身份摘要。
  - 删除用例：被删身份从 ≥ 1 归零，另一个集合的条目还在；
  - 替换用例：旧身份归零，新身份 ≥ 1。
- **浏览器拔线**（`d162-browser-mutations-result.txt`）：
  - MD1（删除路径不调）、MD2（替换路径不调）、MD3（传成新身份）都红，读数都是 Expected 0、Received 2，落在 `forget` 的那条断言上；
  - MD4（`forget` 不递增代次）在浏览器里存活。这是预期的：端到端造不出在途读取的竞态，由单测变异 L2 打红。
- **回归**：13 份 149/149 通过（`d162-regression.log.txt`）。其中有 D162 之前读数的 11 份，逐文件计数与之前相同。清单的挑法和 grep 词见 `phase2b-d162-report.md`；43d、43i、43p 是 loader 的消费者，按调用路径加入。
- **leader 复跑**（新构建，D162 之后的工作树）：6 份 37/37 通过，4.9 分钟（`leader/rerun-C-d162.log.txt`）。这 6 份是：
  - D162 spec、`library-management`、`35b`、`35c`、`local-scores`；
  - 43o 新 spec。

## 回归

### 范围

`regression-file-list.txt` 共 73 份。其中 `tests/_visual-capture.tmp.spec.ts` 不入库、不属于任何票，所以实际是 72 份。按 A、B 两段跑：A 段是选歌页、点唱机、gen 线，36 份；B 段是游玩与皮肤，36 份。

### 实现方的结果（`regression-final-per-file.txt`）

- **A 段**：基线 296/5/1，终稿 301/6/1。逐文件有两处不同：
  - 43e：2 → 6，新增用例；
  - 43l：24 → 26，新增用例；
- **B 段**：基线 204/0，终稿 204/0。

### leader 复跑（新构建、2b 终稿工作树）

实现方的日志我不拿来复用：自己写了 `rerun-43o.sh`（在 `leader/` 下），从 72 份清单里机械分出 A、B 两段。每段都由 `tools/local/e2e.mjs` 重新构建再跑，用 `--reporter=line,json` 留下 JSON。

- **A 段**（37 份 = 43o 新 spec + 选歌页 / 点唱机 / gen 线）：**319 通过、6 失败、1 跳过**，40.9 分钟（`rerun-A.log.txt`）。
- **B 段**（36 份 = 游玩与皮肤）：**204 通过、0 失败、0 跳过**，29.4 分钟（`rerun-B.log.txt`）。
- **逐文件对照**（结果 `perfile-compare.txt`，脚本 `perfile-43o.mjs.txt`）：拿我复跑的 JSON 逐文件比，**72 份全部一致**。另有两份对不上，都是口径差别：43o 新 spec 在实现方的表里不参与对照（它是单独跑 ×3 的）；`_visual-capture.tmp.spec.ts` 不入库，我没跑。
- 范围：两段各在段首构建（18:29:38Z、19:10:33Z），跑的是 D162 之前的工作树。D162 之后的复跑见上一节。
- `npm run check`（D162 之后的工作树）：退出 0，svelte-check 1123 个文件 0 错误，两个 tsc 都过，单测 2933/2933（`leader/npm-check-final-leader.log.txt`）。

## 视觉

### 实现方的循环：一轮四组场景，加补做的第 5 轮

- 第 1–4 轮是 2026-10-16T16:41:54Z–16:45:39Z 一口气截完的四组场景（`shot-r1`–`r4.log.txt`，脚本 `shot-rounds.mjs.txt` 按 `ROUND=1..4` 切换场景）。
  - 四轮之间产品代码没有改动（据实现方 transcript 里的 Edit / Write 记录）。之后唯一的改动是 17:08:51Z 的 `design/_tokens.css`，应用不加载它，只有 `designTokensSync` 单测读。
  - 实现方在 16:42:21Z–16:46:51Z 之间看过其中 15 张。
  - ⇒ 实际是**一轮、四组场景**，不满足 CLAUDE.md「改 → 截图 → 看 → 再改，最少三轮」。登记为偏离，见「偏离与有意差异」第 5 条。
- `visual-predictions.md` 做到了先落预测再截图，但文件头承诺的每轮「看到的 / 改了什么」，2b 交付时一条都没写。
  - 实现方在 2b 报告里说，居中线方向的预测错误「已如实记在 `visual-predictions.md`」，当时文件里并没有这条。
  - 预测 #3、#16 写的还是被星级胶囊字色裁定取代的「深色 / 暖黄」字色。
- leader 要求补「观察记录」一节（只追加，不改原预测），并加第 5 轮（消息码 43O-VISUAL-6037）。
  - **观察记录已补**，在文件末尾。文中写明：前四轮当时看过的图没有记，记录是在同一棵树上用同一份脚本重截、重看之后写的，重截的那批不入库。#5 的方向写错已订正（选中行在中点上方约 40u）；#3、#16 注明已被取代。
  - **第 5 轮**针对 3.06–3.34 星的白字档，此前浏览器里一次都没渲染过。
    - 实现方用 HR、DT 把 F07 推到 3.21★、F12 推到 3.16★，两处都是纯白字，读数分别为 4.762、4.706。
    - 档边两侧是 F07 2.92★ 与 F09（显示 3.34★，取色用 3.35），都是纯黑字，读数 4.713、4.676。
    - ≥ 7.85★ 一侧：D Fast 8.86★ 与 HR 9.25★ 都是纯白字，读数 12.836、17.566。
    - 全部样本的读数等于黑白两档里高的那一档。
    - 实现方没看出要改的，第 5 轮之后没有再改、再截。
  - **leader 核读数**：用独立算法逐点重算这 11 个星级（色值从 `app.css` 读，对比度与混色自己写，`leader/pill-points.mts.txt`）。档的选择全部一致，数值差 ≤ 0.03，在 8 位量化的范围内（`leader/pill-points-r5.out.txt`）。

### leader 读图

28 张里我亲眼看了 15 张：
- r1：`default-1280-full`；
- r2：`group-1280-n-expanded`、`default-1280-foxtrot-star-filter`；
- r3：`flat-1024-full`；
- r4：`sets-1280-{alpha,bravo,charlie,delta,echo,foxtrot}`、`sel-1280-{f09,f11}`、`sel-1920-f09`；
- r5：`1920-flat-hr-star2.5`、`1920-dt-f12-selected`。

逐项对照预期：
- **结构**：集合面板（标题、艺术家、色块条）、展开时的 chevron 与强调色渐变、集内难度面板（星级色带加 ruleset 图标、胶囊、StarCounter），与 N1、N7 断言的结构一致。
- **弧形横移与居中**：离居中线越远的行越往右（`sel-1280-f09`、`sel-1920-f09`）；选中行在列表中点上方。方向与官方出血 136 / 55 推出的居中线一致（`Carousel.cs:1017`，`SongSelect.cs:276-277`）。
- **色块条**：
  - Foxtrot 有 13 个难度，色块条只显示 ruleset 图标加数字 `13`。官方 `PanelBeatmapSet.SpreadDisplay.cs` 也是超过 12 个就折叠。
  - 星级筛选后，色块条显示通过的 8 块，没通过的 5 块折成 `+5`。集合总数 13 > 12，官方在这种情况下同样不画没通过的块（`showHidden` 为假）。没通过的块变小、变淡只在总数 ≤ 12 时出现，由 N9 与变异 M29 守，我没在截图里看过。
  - 单独成行时，副行末尾有一个以当前难度为中心的窗口和 `+N`，与官方 `PanelBeatmapStandalone.SpreadDisplay.cs` 的 11 块窗口一致。
- **D161**：1024×768 下副行文字被省略号截断，星级胶囊完整。
- **胶囊字色**：白字档内的 3.16★、3.21★ 是纯白字；档外 1.01–7.47 星都是黑字；D Fast 8.86★ 是白字。都清楚可读。
- **≥ 8.5 星**：难度色条与 StarCounter 几乎看不见。官方色板收尾也是黑色，同样如此（偏离第 3 条）。
- **顺带看到**：右下的 logo 盖住最后一行。这是 43c 已知的几何，D70 为此加了尾部留白，末行能滚出 logo 的范围，不是本票引入的。

没有发现要改的地方。

## 没有直接证明的

- R26，见「偏离」第 4 条。

## 交出去的

- **D198**：9 星以上文字渐变，交 43n。
- **D199**：页面错误收集器把第三方内嵌资源的加载失败算成页面错误，交新票 02i。
- **D200**：搜索里同一个数值键写两次，只剩后一个条件生效，交 34d。
  - 实现方在第 5 轮截图时碰到，但报成了「只有第一个生效」。
  - leader 直接调 `parseSearchQuery('star>2.5 star<5')`，得到的是 `{op:'lt', value:5}`：前一个条件被后一个覆盖（`leader/range-probe.out.txt`）。
  - 官方 `StarDifficulty` 是 `OptionalRange<double>`（`osu.Game/Screens/Select/FilterCriteria.cs:27`）。每个条件只改它的一端：`>` 写 `Min`，`<` 写 `Max`，所以两个条件同时生效（`osu.Game/Screens/Select/FilterQueryParser.cs:334-379`）。
- **43n**：展开、收起时的位置跳变，以及选中面板位移、点击闪光、三角纹（D107、D195）。
