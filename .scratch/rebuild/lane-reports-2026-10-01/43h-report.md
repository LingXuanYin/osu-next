# 43h 关票报告（2026-10-14）：选歌页随机照官方 `NextRandom` / `PreviousRandom`，三个入口共用一份状态；Shift / 右键 / F2 / Shift+F2

> 票面：[`issues/43h-songselect-random-behaviour.md`](../issues/43h-songselect-random-behaviour.md)（DEBTS **D71**）。
> 实现：opus 子 agent（xhigh），2026-10-14 04:55 派出，起点 `<pruned>`。一轮交付，没有发回。审查、裁定、复核、报告：leader。证据在 [`43h-evidence/`](43h-evidence/)。

## 结论

- **一份状态，三个入口**：页脚 Random、F2 / Shift+F2、35c 的空选与重导入回落，都走新文件 `src/screens/songSelectRandom.ts` 的同一份状态（官方 `previouslyVisitedRandomBeatmaps` + `randomHistory`）与同一套取样规则。旧的两条路径契约不同，现在合并了：
  - 页脚按钮原来在难度行里均匀抽，没有历史；
  - 35c 原来总按谱面集抽，记的是抽中的集合。
- **取样照官方**：
  - 按谱面集还是按难度，只看排序 / 分组条件（官方 `ShouldGroupBeatmapsTogether`）。
  - 不重复的洗牌（`RandomPermutation`）：记的是取样前、且当前可见的选中项；一轮用完后重置，重置那一次不抽回当前项（或当前集合）。
  - 抽中谱面集时选它的推荐难度：离线时官方推荐器为空，取显示顺序里的第一个难度。
- **回退照官方**：弹出历史最后一条，在当前列表里找它。找不到（被筛掉、隐藏、删除、重导入后换了新 id）就失败，这一条已被消耗，下次回退取更早的一条。找到时把当前项移出已访问。
- **输入照官方 `FooterButtonRandom`**：
  - 点击 = 下一个；Shift+点击、右键（在按钮上按下并松开）= 回退。
  - 按住 Shift 时按钮文字换成「回退」，宽度不变。
  - 回退时一份「回退」500 ms 下落淡出，常驻文字淡入，`Easing.In`。
  - F2 / Shift+F2 按 32 号票的改键表解析，修饰键要求完全一致；按住不放的自动重复吃掉、不触发。

## 官方规则（`pinned-b11b274d`；正本在 `src/screens/songSelectRandom.ts` 文件头与 `SongSelect.svelte` 的 43h 输入一节）

leader 逐段打开了下列出处，语义对得上。

| 规则 | 出处 |
| --- | --- |
| 状态、Next、失败时只撤回历史 | `osu.Game/Screens/Select/BeatmapCarousel.cs:969-1018` |
| 按难度 / 按集合的不重复与重置 | `:1020-1112`（`:1037-1045`、`:1084-1093`） |
| 推荐难度：离线为空，取第一个 | `:509-517` → `SongSelect.cs:336-340`；`osu.Game/Beatmaps/DifficultyRecommender.cs:96-118` |
| Previous | `BeatmapCarousel.cs:1114-1151` |
| 按集合还是按难度 | `BeatmapCarouselFilterGrouping.cs:154-166` |
| 默认算法 | `osu.Game/Configuration/OsuConfigManager.cs:55` |
| 空选随机、选中失效的回落 | `SongSelect.cs:596-640` |
| 按钮的点击 / Shift / 右键 / 文字 / 动画 / 热键 | `FooterButtonRandom.cs:60-161` |
| 热键与修饰键匹配 | `osu.Game/Input/Bindings/GlobalActionContainer.cs:17,22,213-214` |

## 改了什么

- **`src/screens/songSelectRandom.ts`（新）**：规则表、状态类型、`sampleSetsTogether`（排序 / 分组 → 取样单位，映射写在函数注释里）、纯函数 `nextRandom` / `previousRandom`、`matchRandomAction`（按改键表解析热键，修饰键完全一致）。
- **`src/screens/songSelectRandom.test.mts`（新，10 条单测）**：18 种按难度取样的条件组合、两种取样轴结果不同、只记可见的取样前选中项、不重复与重置、失败时的状态变化、Next×k / Previous×k 原路倒回、回退消耗失效项、改键与修饰键规则。
- **`src/screens/SongSelect.svelte`**：
  - 旧的 `randomVisitedSetIds`、`pickRandomFromNoSelection`、`pickRandom` 换成 `randomState` + `nextRandomRow` / `previousRandomRow`，三个入口都走它；
  - 新增 43h 输入一节：输入表写在注释里，`activateRandom`、右键、keydown / keyup / blur 处理；
  - 页脚 Random 按钮：两份叠放的文字、下落的「回退」、拦掉右键菜单，补对应 CSS；
  - 只动了随机代码、Random 按钮、F2 处理，筛选栏、详情列、列表几何都没碰。
- **`src/screens/songSelectFilter.ts`、`src/screens/songSelectReacquire.ts` 及其单测**：删掉旧的 `pickRandomRow`、`pickRandomSetThenFirstDifficulty` 与它们的测试。
- **`tests/43h-songselect-random.spec.ts`（新，10 条）**。

### 改动的既有断言

| 位置 | 原值 → 新值 | 理由 |
| --- | --- | --- |
| `tests/35b-selection-after-replacement.spec.ts`「无对应难度」用例 | 选中 `RenamedDiff`、CS 6、OD 6 → `DistractorDiff`、CS 7、OD 9 | 旧值编码的是 35c 自己「记抽中的集合」的口径。按官方，选中的难度在重导入后消失 → 选中项被重置为空（`SongSelect.cs:618-637`）→ 下一轮随机（`:610-616`）时 `CurrentSelectionItem` 为空，什么都不记；第一次导入时也没有选中项可记 ⇒ 已访问为空，池 = [v2 集合, 干扰集合]，随机源 0.999999 落在池尾 ⇒ 干扰集合。leader 重推一致 |

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 官方出处 | leader 逐段打开 `NextRandom` / `PreviousRandom` / 推荐器 / 回落路径 / 按钮 / 热键表，语义与规则表一致 | 直接（读源码） |
| 新 spec（实现方） | 工作树 ×2，每次 10/10 | 直接 |
| 新 spec（leader） | ×1 10/10（[`leader/spec-x1.txt`](43h-evidence/leader/spec-x1.txt)）；同一构建上 35b 2/2、35c 5/5 | 直接 |
| 拔线（实现方，全部只在副本里做；变异定义 [`runs/mutate.py.txt`](43h-evidence/runs/mutate.py.txt)） | 21 组全红，10 条用例每条至少被一组打红，见下表 | 直接 |
| 拔线（leader，查覆盖）LM1：Next 失败时不撤回刚记的历史 | 预测「单测红、端到端绿」，结果一致：单测红在「只剩当前集合 ⇒ 撤回历史」那一条（[`leader/LM1-unit.txt`](43h-evidence/leader/LM1-unit.txt)），端到端 10/10 绿（[`leader/LM1.txt`](43h-evidence/leader/LM1.txt)）。这条规则只有单测覆盖；成败两条路在页面里共用同一行写回（`randomState = step.state`），接受 | 直接 |
| 回归：实现方在改代码前的副本上录基线，终稿工作树上再跑一次，同一份 26 个 spec | 基线 182 过 1 跳，终稿 192 过 1 跳（多出 43h 的 10 条），逐 spec 相同。清单：43c 的 20 份、43c 接缝、43d、43f、43g、35b、35c。 | 直接 |
| `npm run check` | 实现方：退出 0，单测 2130/2130；leader：退出 0，单测 2130/2130 | 直接 |
| 视觉循环 | 3 轮，每轮先落预测；实现方用 Read 打开全部 46 张 PNG。三轮之间产品字节没变，所以没有要改的。leader 亲看 5 张，入 [`png/`](43h-evidence/png/)，见下 | 直接 |

实现方的 21 组拔线（m5、m6、m13 在最终 spec 上跑；其余 18 组在补 T4 / T5 检查之前的 spec 上跑，之后只在这两条用例里加了步骤）：

| 变异 | 红的用例 |
| --- | --- |
| m1 总是按难度、m3 不记已访问 | 全部 10 条 |
| m2 总是按集合 | T1 T2 |
| m4 重置时不排除当前项 | T2 |
| m5 回退不看是否可见 | T4 T5（第一版 spec 0 红，补了「回退失败期间高亮行不变」「点唱机标题不变」两种直接检查后变红；T4 ×5 全红） |
| m6 回退找不到就跳过 | T4 T5 T6 |
| m7 点击忽略 Shift | T3–T7 |
| m8 去掉右键 | T8 T10 |
| m9 去掉 F2 | T8 T9 T10 |
| m10 / m11 / m12 去掉输入法 / 自动重复 / 对话框与面板守卫 | T9 |
| m13 不可见的选中项也记 | T4 |
| m14 记抽中项（35c 旧口径） | T3–T10 |
| m15 回落用独立的空状态 | T7 |
| m16 Shift 不换文字、m21 下落动画 300 ms | T10 |
| m17 Options 打开时也不触发 | T9 |
| m18 回退不移出已访问 | T3 T8 |
| m19 修饰键不要求完全一致 | T8 T9 |
| m20 右键不要求在按钮上按下 | T8 |

### leader 看过的图（入 [`43h-evidence/png/`](43h-evidence/png/)）

- `r3-v1280x720-footer-idle` / `footer-shift`：「随机选图」与「回退」在同一格里切换，按钮宽度不变。
- `r3-v1280x720-footer-rewind-shift-t150` / `t450`：t150 时下落的那份还几乎在原位（Easing.In 起步慢），t450 时常驻文字已淡入，下方能看到淡出中的残影。按钮的紫色描边是截图脚本先按了 Shift 触发的既有 focus-visible 样式，不是 43h 引入的。
- `r3-v1280x720-full-after`：回退后选中 BbFirst，列表照 43g 居中。

## 残留与新登记

- **D109 → 32c（新登记）**：壳层浮层打开时不挡选歌页的键盘热键。设置页现在是盖在当前屏幕上的全屏页（`src/App.svelte` 的 `.settings-overlay`），选歌页仍挂载，所以它挂在 window 上的热键（F2、Delete、mod 字母键等）照样触发；点唱机浮层、通知面板同理。官方焦点浮层 `OsuFocusedOverlayContainer.cs:26` `BlockNonPositionalInput => true`。这是实现方读代码得出的，没有实测；按键分发层面的细节（`GlobalActionContainer.cs:17` 是 Prioritised）由 32c 亲验。
- **D110 → 44（新开）**：界面音效。随机的转盘声、选中声、失败提示，按钮的悬停与点击音。spec 里没有这一项；官方样本不是 MIT，只能原创合成。
- **并进已有的承接行**：
  - D106 / 43m：改键表（`src/settings/keybinds.ts:333-342`）里选歌页类的 ←/→、Shift+←/→、Shift+Enter、F1、F3 都没接线，玩家能改这些键，按下却没反应。43h 只接了 F2 / Shift+F2。
  - D107 / 43n：页脚按钮按下时的闪光（`osu.Game/Screens/Footer/ScreenFooterButton.cs:207-215`，800 ms OutQuint）。
  - D108 / 43o：谱面集内的难度顺序（`BeatmapCarouselFilterSorting.cs:40-46,134-142`）；分组可折叠后，随机只在展开的分组里取样（`BeatmapCarousel.cs:1022-1029,1068-1076`）。
- **没有直接验证的**：
  - Win 键守卫、已被 `defaultPrevented` 的按键、空库时按 F2：端到端没测；
  - 改键后热键生效：只有单测；
  - 输入法：用的是带 `isComposing` 的合成按键，不是真实输入法。
- **观察，未登记**：实现方在 m5 变异下看到，选中项不在可见列表里时，点唱机的任意一次通知会把选中拉回正在放的那一行。leader 推了一遍真实产品里可达的情形：选中项被筛掉时，点唱机放的就是它本身，没有别的行可拉；点唱机换曲时选中跟着换曲，对应官方「全局谱面变了，选歌页跟随」。没有找到与官方不符、又真实可达的情形，所以只记在这里。
