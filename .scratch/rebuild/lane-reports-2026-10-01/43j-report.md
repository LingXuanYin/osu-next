# 43j 报告：选歌页 Mods 浮层内部外观、Unranked、Options 弹层、logo 淡出

**状态**：✅ 2026-10-15 关闭，核销 D75、D79、D152、D171。实现用 sonnet xhigh，起点 `0872806`，分三段：
- 第一阶段：不跑浏览器。
- 第二阶段：实现与验证。
- 第三阶段：返工滚动结构与 Options 分组，并加上 leader 追加的颜色项。

**证据**：[`43j-evidence/`](43j-evidence/)
- `runs/`：端到端、变异、回归的日志。第三阶段的文件以 `phase3-` 开头。
- `visual/`：每轮视觉验证先写预测、再写复盘；截图在 `png/round-1` 到 `round-6`，另有 `round-3b`。
- `phase3-tools/`：变异定义、驱动、汇总与截图脚本，可以照着复现。
- `leader/`：leader 的复跑。

**裁定**：见票面的三节裁定：「裁定（2026-10-14）」「裁定（2026-10-15，审第一阶段报告后）」「裁定（2026-10-15，审第二阶段报告后）」。本报告不重述。

## 交付

| 区块 | 做法 | 位置 |
| --- | --- | --- |
| 控件语言（D75） | 卡片（开关区 + 标题 + 说明行）、斜切按钮、搜索框、热键风格行。尺寸与字号都写成 N × `--ss-u`，每个数都标了官方出处 | `src/screens/SongSelect.svelte` 的 `<style>` 里「43j 官方 file:line 规则表」 |
| 滚动结构（第三阶段） | 标题、热键风格行、搜索框固定，只有卡片网格滚动。Ranked 盒在网格下方。滚动区左内边距为 14u，保证最高的卡斜切后左下角不被裁掉 | 同上 |
| Unranked（D152：故事 188） | `MOD_RANKED` 按 (mod, 模式) 查，条件式写成接收设置的函数。页脚有 Unranked 徽标，浮层页脚显示 Ranked / Unranked。徽标出现时 Mods 按钮拉宽 `5u + 徽标宽`，Random、Options 跟着右移；没有 mod 时延迟 240 ms 再缩回（`FooterButtonMods.cs:216-227`） | `src/mods/catalogue.ts` |
| Options 弹层（D171） | 尺寸随 u 缩放。分三组：通用、所有难度（删除）、当前难度（开始 · 10u 间隔 · 标记 · 清空 · 隐藏）。所有难度一组的说明文字是谱面集显示名，当前难度一组是难度名。数字键 1–9 按顺序触发动作按钮：标题与间隔不计序号，禁用的按钮计序号但不触发，按住 Ctrl 或按键重复时不处理。破坏性动作用 `--danger`，禁用时整颗按钮 × 0.5（`OsuButton.cs:132-136`） | `src/screens/optionsPanelModel.ts` |
| logo 淡出（D79） | Mods 浮层打开时，球与频谱环各自用 200 ms OutQuint 淡到 0，包裹层的不透明度始终是 1 | `SongSelect.svelte` 的 `.ss-logo-facade` |

## 关键实测

- **logo 加法混合**（D3D11，dpr 4）：
  - 把 opacity 写在包裹层时，中间帧 Δ = 19.0。这与「隔离组」的预测 18.96 吻合，与加法的预测 46.34 不吻合，说明加法混合丢了。
  - 改为写在球与频谱环各自身上后，Δ = 46.0，与加法预测吻合。
  - 日志：`runs/blend-wrapper-variant.log.txt`、`runs/blend-children-variant.log.txt`。
  - 守护：`tests/43j-logo-fade-additive.spec.ts`。
- **变异**：每组一个 `mut-copy` 副本，每条新用例至少被一组打红。
  - 第二阶段 25 组，m1–m25，对照表在 `runs/mut-red-by-test.log.txt`。
  - 第三阶段 33 组，汇总在 `runs/phase3-mut-summary.log.txt`：
    - 滚动 S1–S8
    - Options 分组 O1–O6
    - 数字键 K1–K9
    - 显示名 U1–U4
    - 颜色 D1–D6
  - S、O、K、U 四组是在 leader 追加颜色改动之前跑的，两者改的行不重叠。D1–D6 和 K9 是在追加之后跑的。
- **回归**：40 个文件，282 条。
  - 范围共 40 份：`43d-report.md:157` 的核心 32 份，加 `43d` 与 43f/g/h/i/p 各自的 spec、`43s`、`22c`。
  - 基线：在 `5cee306` 上撤掉本票文件。
  - 终稿跑了两次，第二阶段一次、第三阶段一次，都是 282/282、0 flaky，逐文件与基线一致（`runs/reg-per-file.log.txt`、`runs/phase3-reg-per-file.log.txt`）。
  - 基线之后 HEAD 上只多了账本提交，没有动 `src/` 与 `tests/`。
- **`npm run check`**：终稿退出 0，单测 2480/2480。

## 改了的既有断言（原值 → 新值 + 理由）

- 本票自己的 spec，第三阶段改了这些：
  - OPTIONS-U 的动作顺序从 `[导入, 开始, 已游玩, 隐藏, 清空, 删除]` 改为 `[导入, 删除, 开始, 已游玩, 清空, 隐藏]`，相邻间距的配对跟着改，并新增「开始 → 已游玩 = 3 + 10 + 3」。
  - 标题块从 2 个改为 3 个。
  - 第二阶段的 PINNED 用例删掉，换成 SCROLL（三档视口）与 SCROLL-OSU。
  - 斜切余量的判据从「按最矮的卡算」改为「逐张卡算」。原判据漏了高卡，第 4 轮看图时发现了竖直切口。

## 视觉循环

- 共 6 轮：第 1–3 轮在第二阶段，另有 3b 重拍；第 4–6 轮在第三阶段。三档视口都拍，每轮先写预测再截图。
- 实现方看图找出并修掉的问题：
  - 卡片说明行的孤字，用 `text-wrap: balance` 修；
  - mania 的 Ranked 盒滚出可视区；
  - sticky 偏移多算了 12u；
  - 最高的卡斜切后左下角在滚动区左缘被裁成竖直切口。
- leader 亲眼看过的截图：
  - round-3b：1920 档的 A、B2、C、E、G，1024 档的 A、B、E，2560 档的 F；
  - round-5：1024 档 B4，1920 档 E；
  - round-6：1920 档 I，1024 档 E，2560 档 B3a。
- leader 看出并退回的问题：
  - Mods 浮层整体滚动，标题与搜索框会滚走；
  - 「删除整份谱面集」被归进了「当前难度」；
  - 破坏性动作的文字几乎是白色，第二阶段沿用了 43d 的 `--danger-subtle`。

## 偏离、边界与已知现象

- **转给别的票的：**
  - Mods 浮层不是官方的全屏覆盖层，这是 43d 的范围锁。页脚与浮层的联动（D172）、两个浮层的进出动效（D173）、Options 里「隐藏」和「清空」何时出现（D174），都转 43u。
  - `Ranked` 的条件式要接上真实的 mod 设置，转 22i（D175）。
- **照官方，不放宽：** 禁用时的破坏性动作是暗红色。按令牌值算，对比度约 1.43:1，这是官方 × 0.5 的忠实结果。
- **与官方一致，不登记：** 在 1024 档，导入通知会盖住 Options 弹层右上角的关闭钮（`r6-1024x768-E-options.png`）。官方的通知层同样在内容之上，锚在右上角（`OsuGame.cs:1203-1207`）。通知停留多久由 D85 → 38b 处理。
- **只读码、没有实测：**
  - 2560 档大部分场景只目视核对，没有逐项量；
  - 悬停与按下态的颜色没有测，本票也没有改它们。

## 第一阶段的一次违规

实现方对三个新文件跑过一次 `git add -A`，随即 `git restore --staged`。leader 核过：暂存区为空，没有影响其他文件（票面「裁定（2026-10-15，审第一阶段报告后）」第 5 条）。

## leader 复核

- **回源头核过的官方行为：**
  - `FooterButtonMods.cs:211-252`：延迟属于「没有 mod」那一支。leader 自己裁定第 1 条写错了，已在票面订正。
  - `Ranked` 的取值核了 9 处：`Mod.cs:117`、`ModEasy`、`ModHalfTime`、`ModDaycore`、`ModHardRock`、`ManiaModHardRock`、`ModNightcore`、`OsuModAlternate`、`ModAccuracyChallenge`。
  - 滚动结构：`ModSelectOverlay.cs:162,183-189`、`ModSelectColumn.cs:160-165`。
  - Options：`FooterButtonOptions.Popover.cs:60-67,76-83,146-164`、`SoloSongSelect.cs:63-95`。
  - 禁用态 × 0.5：`OsuButton.cs:132-136`。
  - 通知层的位置：`OsuGame.cs:1203-1207`。
- **读过的 diff：** 终稿 diff 的脚本与模板部分全部读过，CSS 部分抽读。
- **复跑**：都是新构建、`--gpu`，详见 `leader/README.md`。
  - 第二阶段代码 54/54；
  - 终稿 73/73，含本票两份 spec 共 29 条，以及 22c、43d、43h、43s；
  - 两次 `npm run check` 都退出 0。
