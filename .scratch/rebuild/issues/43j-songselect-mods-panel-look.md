# 43j：选歌页 Mods 面板内部外观随缩放 → 官方 ModSelectOverlay 的控件语言（追加票）

**Status:** done

**阻塞**：**43s**（同一文件 `src/screens/SongSelect.svelte`，必须串行；2026-10-15 前为 43p，43p 已关 `ca5652f`；更早为 43i，43i 已关 `d7c8d70`）。
**性质**：观感 parity（外观层）。**起因**：DEBTS **D75**（2026-10-07 43d 视觉第 2 轮看图，leader）。

## 现象

43d 把 Mods 面板从详情列搬进页脚浮层（D66）。浮层外框与标题随两层缩放 `--ss-u` 放大，面板**内部**的 chip、热键风格下拉、
「隐藏搜索」按钮、搜索框仍是固定 px / rem：1920×1080 下与左列楔形、页脚按钮比例明显失调
（`<remote-share>/evidence/43d/r2/r2-v1920-07-mods-open.png`）。chip 本身也还是浏览器默认按钮样式。

## 官方（实现方开工时先亲读并列规则表）

`osu.Game/Overlays/Mods/ModSelectOverlay.cs`、`ModColumn.cs`、`ModPanel.cs`（`pinned-b11b274d`）：按类型分列、面板式 mod 卡片、
列头与搜索框，全部随 UI 缩放。本仓的 Mods 面板是页脚浮层（43d 范围锁，固定三槽），**不**改成官方全屏覆盖层；
本票只把官方的**控件语言**（字号、控件高度、间距、卡片外观）移植到现有浮层里。

## 要建什么

1. 规则表：官方 mod 卡片 / 列 / 搜索框的尺寸、字号、间距、颜色角色，逐行带 `file:line`；本仓浮层与官方结构的差异逐条写理由。
2. 面板内部所有字号与关键尺寸接 `--ss-u`（与 43d 对本地排行面板的做法相同，回退值保证面板外不变）。
3. 不改 mod 目录、互斥、热键、持久化；`mods-*`、`24*` 系列保持绿。
4. 素材边界照 `CLAUDE.md`：不引用 `ppy.osu.Game.Resources` 的任何名字；色值本仓自选。

## 验收条件

1. 规则表逐行带出处。
2. 视觉循环 ≥ 3 轮（至少 1024×768、1920×1080、2560×1080），预测先落盘，每轮写看图记录，PNG 入 `<remote-share>/evidence/43j/`。
3. 回归：43d 报告里的核心 32 份清单；改动的既有断言列「原值 → 新值 + 理由」。
4. `npm run check` 退出 0。关票核销 D75。

## 范围追加（2026-10-07，DEBTS D79，由 43d 对抗性核实转来）

Mods 浮层可见时 logo 照官方淡出：浮层打开 ⇒ logo 200ms OutQuint 淡到 0，关闭 ⇒ 淡回 1（`osu.Game/Screens/Select/SongSelect.cs:392-399`）。43d 已让 logo 在页脚面板打开时 `disabled`（`canStartSelected`），本条只补观感，不改开始条件。端到端：打开 Mods 后 logo 的计算透明度到 0、关闭后回 1，拔掉淡出必红；视觉循环里看一张浮层打开时的页脚图。关票核销 D79。

## 范围追加（2026-10-14，45 号对账）

本票的原范围是「Mods 面板内部外观」。45 号对账查出 spec 故事 **188** 没有承接票，它落在 Mods 面板里，因此并入本票。

### 1. 故事 188 的 Unranked 徽标

**裁定原文见 [`45-spec-coverage-audit.md`](45-spec-coverage-audit.md) 的「裁定（2026-10-14，leader）」第 4 条**——三条官方出处（页脚 Mods 按钮的 Unranked 徽标 `FooterButtonMods.cs:63,101,223-231`、Mods 浮层页脚的 Ranked / Unranked 文字 `RankingInformationDisplay.cs:136-150`、由各 mod 的 `Ranked` 标志驱动、有的带条件如 `ModEasy.Ranked => UsesDefaultConfiguration`）与「本地成绩行不另加标记」这条都在那里，**本票不重复**。

本票要做的两件事（其余照裁定原文）：

- 落地官方那两处 UI（页脚按钮徽标 + 浮层页脚文字），由各 mod 的 `Ranked` 标志驱动，**逐 mod 照搬官方取值（含条件式）**。
- 删掉 `src/screens/SongSelect.svelte:2578` 那句没有理由也没登记的「不做官方的 Unranked 徽标」（注释）——它现在是「不做的理由缺失」的样例。

### 验收条件（本条）

1. 页脚 Unranked 徽标与浮层页脚的 Ranked/Unranked 文字按官方结构出现，由 mod 的 `Ranked` 驱动。
2. 回归：43 系列全部选歌页 spec、`tests/22c-mod-composition.spec.ts`；`npm run check` 退出 0。
3. 视觉循环 ≥3 轮（本条是观感）：三档视口下的 Unranked 徽标。

## 裁定（2026-10-14，leader，开工前）

本节优先于上文与它冲突的写法。

1. **本机执行**。证据入 `.scratch/rebuild/lane-reports-2026-10-01/43j-evidence/`。上文的 `<remote-share>/evidence/43j/` 是云端时期的路径，作废。截图用 `tools/local/shot.mjs`，端到端用 `tools/local/e2e.mjs`，都加 `--gpu`。
2. **行号以开工时的 HEAD 为准**。上文写的 `SongSelect.svelte:1335`（`availableMods`）在 `d7c8d70` 上是 `:1460`，`:2578`（「不做官方的 Unranked 徽标」那句注释）在 `:2725`。43p 落地后还会再漂，开工时用 grep 定位。
3. **`Ranked` 标志由本票加**。`src/mods/catalogue.ts` 目前没有这个字段：文件头第 9 行写明当初刻意不收 `settings/ranked/scoreMultiplier`。
   - 逐 mod 照官方取值。
   - 条件式写成接收该 mod 设置的函数，不写成常量。例：`osu.Game/Rulesets/Mods/ModEasy.cs:18` 的 `Ranked => UsesDefaultConfiguration`。
   - 本仓的 mod 目前没有可编辑设置，所以函数的结果恒等于默认配置下的取值。
   - 接上真实设置属于 22i（mod 设置模型）。关票时 leader 按实际落法给 22i 登记交接行。
4. **回归面**：上文「43d 报告里的核心 32 份清单」改为以下几项。
   - `lane-reports-2026-10-01/43d-report.md:157` 列出的核心 32 份；
   - 43f、43g、43h、43i、43p 各自的 spec；
   - `tests/43s-songselect-return-jukebox.spec.ts`（2026-10-15 追加：43s 改了同一文件的 `start()` 与 `onMount`）；
   - `tests/22c-mod-composition.spec.ts`。

   基线用改动前的副本跑同一批，逐文件对照通过数。
5. **关票核销 D75、D79、D152**。D152 一行覆盖了「范围追加（2026-10-14，45 号对账）」里的故事 188。

## 裁定（2026-10-15，leader，审第一阶段报告后）

本节优先于上文与它冲突的写法。

1. **Unranked 徽标照官方拉宽 Mods 按钮。**
   - 依据 `FooterButtonMods.cs:225-252`：
     - 徽标出现时 `ResizeWidthTo(BUTTON_WIDTH + 5 + unrankedBadge.DrawWidth, duration, easing)`；
     - 徽标消失时先藏徽标、再缩回；
     - 浮层打开时延迟一段再缩回。
   - 43d 的「固定 0/1/2 三槽」（`lane-reports-2026-10-01/43d-cloud/official-rules.md:9`、`:97-98`）定的是有哪几个按钮、基准几何是什么，并不禁止官方的拉宽。三槽的基准位置不变，只在徽标出现时，后面的按钮按官方的横向排列一起右移。
   - 端到端要断言两件事：按钮宽度的增量等于 `5 + 徽标宽`；Random、Options 右移了同样的距离，取消后复原。时序照官方。
2. **Options 弹层并入本票（DEBTS D171）。**
   - 第一阶段报告指出：43d 的 Options 页脚面板外框随 `--ss-u` 缩放，但内部的动作按钮（`.ss-options-action`）和关闭按钮仍是固定的字号与尺寸，账本里也没有对应的行。
   - 它与 Mods 浮层同属页脚浮层，同一文件，同一套缩放手法。
   - 尺寸照官方 `osu.Game/Screens/Select/FooterButtonOptions.Popover.cs`，并随 `--ss-u` 缩放。按钮尺寸、圆角、内边距、间距、图标与说明字号逐项核实，进规则表。
   - 动作集合不变。
3. **logo 淡出过渡期的加法混合，第二阶段实测。**
   - 实现方指出：200 ms 过渡里，facade 的 `opacity < 1` 会建立层叠上下文，频谱环的 `plus-lighter` 只在 facade 内部相加。官方 osu-framework 的透明度是逐个乘到子绘制上的，加法混合照常对背景生效。
   - 第二阶段在过渡中取样核实（像素读数或截图）。确认混合丢了，就把透明度放到各个子元素上，不放在包裹层上。
4. **`Ranked` 取值：认可。**
   - leader 抽查了 `Mod.cs`（基类 `Ranked => false`）、`ManiaModHardRock.cs:13`（`false`）、`ModMuted.cs:28`（`true`）、`ModDoubleTime.cs:22`（`SpeedChange.IsDefault`），以及 WU / WD / TimeRamp / AS / Autoplay / Autopilot 都没有覆写。与实现方一致。
   - 「按模式 + mod 查表」的做法认可，理由是 mania 的 HR 与其他模式不同。
5. **第一阶段里的一次违规。** 实现方对三个新文件跑过一次 `git add -A`，随即 `git restore --staged`。leader 核过：暂存区为空，三个文件仍未跟踪，没有其他文件受影响。记入报告。
6. **浏览器道排在 24f 之后，由 leader 放行。** 放行之前不再改工作树，因为 24f 的回归基线与终稿要从同一份树构建。

## 裁定（2026-10-15，leader，审第二阶段报告后）

本节优先于上文与它冲突的写法。

1. **订正上一节第 1 条（leader 的错）。**
   - 上一节第 1 条写「浮层打开时延迟一段再缩回」，官方没有这一支。
   - 官方的延迟属于「没有 mod」那一支（`FooterButtonMods.cs:216-227`）：先藏摘要条与徽标，再 `this.Delay(duration).ResizeWidthTo(BUTTON_WIDTH, duration, easing)`。官方注释：「add delay to let unranked indicator hide first before resizing the button back to its original width」。
   - 有 mod 而且全部 Ranked 时立即缩回（`:243`）。
   - 实现方是照官方代码实现的，认可。
2. **第二阶段认可的部分。**
   - 范围：卡片化、`Ranked` 表与徽标拉宽、Options 尺寸，以及 logo 淡出时把透明度分别写在各个子元素上。
   - leader 在工作树上新构建，复跑本票两份 spec 与受影响的选歌页 spec（`22c-mod-composition`、`43d-songselect-details`、`43h-songselect-random` 等），结果 54/54。
   - `npm run check` 退出 0，单测 2473/2473。
3. **Mods 浮层的滚动结构照官方（第三阶段做）。**
   - 现象：
     - 浮层内容在 1024×768 与 1920×1080 下溢出。
     - 现在滚动的是整个浮层（43d 的 `.ss-footer-panel { overflow-y: auto }`）。滚到底时，标题、关闭钮、热键风格行和搜索框都离开可视区（`43j-evidence/visual/png/round-3b/r3b-1024x768-B-mania-scrolled-bottom.png`）。
     - sticky 的 Ranked 盒压在最后一排卡上，见同目录 `r3b-1920x1080-B2-mania-hr-unranked.png`，压住了最后一排卡的右端。
   - 官方：
     - 搜索框在列的上方，不随列滚动（`ModSelectOverlay.cs:183-189` 的 `aboveColumnsContent`）。
     - 每一列自己纵向滚动（`ModSelectColumn.cs:160-165`）。
     - Ranked / Unranked 在浮层页脚（`ModSelectFooterContent`），也不随列滚动。
   - 要求：
     - 标题行、热键风格行、搜索框固定，只有卡片网格滚动。
     - Ranked 盒固定在网格下方，不与任何卡重叠；去掉 sticky。
     - osu 模式不溢出时，版面与第二阶段的读数一致。
   - 端到端：
     - mania、三档视口下，网格滚到底时：标题、关闭钮、搜索框和 Ranked 盒都在浮层的可视框内；最后一张卡完整可见；Ranked 盒不与任何卡相交。
     - 把滚动放回整个浮层的变异必须红。
4. **Options 弹层的分组、顺序、间隔与数字键照官方（第三阶段做）。**
   - 现象：
     - 第二阶段新加了「当前难度」标题，「删除整份谱面集」排在它下面，于是删除整组被标成了当前难度的动作。
     - HEAD 上这一组只用难度名做标签，所以这个误标是本票引入的。
   - 官方从上到下的顺序（`FooterButtonOptions.Popover.cs:60-67`、`SoloSongSelect.cs:63-95`）：
     - 「通用」（`:60`）：官方放的是「管理收藏」。本仓放「导入 .osz」，不变。
     - 「所有难度」（`:64`）：上下文是谱面集的显示名，即「艺术家 - 标题 (谱师)」，出处链为 `BeatmapSetInfo.cs:99` → `ModelExtensions.cs:51-52` → `BeatmapMetadataInfoExtensions.cs:57-64`。这一组只有「删除整份谱面集」。
     - 「当前难度」（`:67`）：上下文只有难度名（`beatmap.DifficultyName`）。动作依次为：
       1. 开始；
       2. 10 单位间隔（`SoloSongSelect.cs:68`、`Popover.cs:77-83`）；
       3. 标记为已游玩 / 未游玩（`:84-86`）；
       4. 清空本地成绩（`:88`）；
       5. 隐藏（`:93-94`）。
     - 官方的「编辑」、在线「详情 / 复制链接」、「收藏」子菜单，本仓都没有，不加。
     - 数字键 1–9 触发第 N 个动作按钮（`Popover.cs:146-164`）：
       - 标题与间隔不计数（`:155` 的 `OfType<OptionButton>()`）；
       - 按住 Ctrl 不处理（`:149`）；
       - 按键重复不处理（`:151`）；
       - 禁用的按钮不触发。
   - 「隐藏」与「清空成绩」的显示条件保持 43d 的写法：不能隐藏时禁用，没有成绩时禁用。与官方的差异登记为 D174，承接方 43u。
   - 端到端：
     - 断言标题与动作按钮的 DOM 顺序、两个上下文文字，以及间隔等于 10u。
     - 数字键：按 N 触发第 N 个动作，挑一个可观察、无破坏性的，例如「标记为已游玩」；按到禁用项无反应；Ctrl+N 无反应。
     - 三个变异必须各自打红：顺序错位、数字键偏一位、不忽略 Ctrl。
     - `43d-songselect-details.spec.ts` 保持绿。有断言依赖旧顺序的，照「原值 → 新值 + 理由」改。
5. **小修。**
   - `catalogue.ts:84` 与 `:161` 说守护测试在 `catalogue.test.mts`，实际在 `modRanked.test.mts`，改正注释。
   - `SongSelect.svelte` 规则表注释说官方浮层页脚有 `SelectAll` / `DeselectAll` 两个按钮。单人选歌只有 `DeselectAllModsButton`（`ModSelectFooterContent.cs:166-169`），改正注释。
6. **第三阶段的验证。**
   - 视觉循环再走至少 3 轮，预测先落盘，三档视口。只拍受影响的场景：
     - mania 溢出的 B、B2、B3、G；
     - Options 的 E；
     - osu 的 A，作对照。
   - B3 要滚到网格中段，确认卡片在滚动区上下边缘被干净地裁掉，标题与搜索框仍在原位。
   - 新增或改动的端到端用例，每条至少被一个变异打红。变异只在 `mut-copy` 副本里做。
   - 回归：第二阶段的 40 个文件在终稿上再跑一遍，逐文件对照第二阶段基线（`runs/reg-per-file.log.txt`）。HEAD 没变，基线不重跑。
   - `npm run check` 退出 0。
   - 证据放进 `43j-evidence/`：第三阶段的文件名带 `phase3-` 前缀，截图从 `visual/png/round-4` 起放。
7. **不在本票做的，已登记：**
   - D172 → 43u：打开页脚浮层时，页脚没有照官方联动。官方会把后面的按钮暂时藏下去，把浮层的页脚内容放进页脚行，并把页脚画在浮层之上，所以摘要条与徽标始终可见。
   - D173 → 43u：Mods 浮层与 Options 弹层没有开关动效。
   - D174 → 43u：Options 里「隐藏」与「清空成绩」的显示条件与官方不同。
   - D175 → 22i：`Ranked` 的条件式还没有接上真实的 mod 设置。
   - 右上角的导入通知盖住筛选栏右端，这一点与官方一致，不登记。官方的通知层位于屏幕内容之上，锚在右上角（`OsuGame.cs:1203-1207` 把它放进 `rightFloatingOverlayContent`）。

## 关票（2026-10-15）

[报告](../lane-reports-2026-10-01/43j-report.md)、[证据](../lane-reports-2026-10-01/43j-evidence/)。D75、D79、D152、D171 核销。

- 原验收 1–4：规则表逐行带出处（`SongSelect.svelte` 的 `<style>`）；视觉 6 轮（含 3b 重拍），三档视口，预测先落盘；40 份回归 282/282，与基线逐文件一致；`npm run check` 退出 0。
- D79：logo 淡出的端到端与像素读数通过，拔掉淡出或把透明度写回包裹层都会红。
- 45 号对账的追加：Unranked 徽标与浮层 Ranked / Unranked 由 `Ranked` 驱动。
- 审第二阶段后的返工：滚动结构、Options 分组与数字键、两处注释、破坏性动作颜色（leader 追加），都有端到端与变异。
- leader 新构建复跑终稿 73/73（`43j-evidence/leader/`），`npm run check` 退出 0。
