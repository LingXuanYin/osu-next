# c-set2 收尾批次段报告

分支 `impl/c-set2`，基于集成分支 `39653798`，交付前三次合入集成分支，都无冲突（最后一次的合并提交是 `fb4f586e`）。五张票的提交：

| 票 | 提交 |
| --- | --- |
| 48v | `b7e18019`、补 `<pruned>`（只改 e2e） |
| 50d | `e0df4943` |
| 50e | `025d93f5` |
| 49z | `776b5344`（提交信息写的是「49z WIP」，**内容就是 49z 的实现**：右栏令牌 + 新 spec；没来得及改信息，合并之后重写历史会让证据里的提交号对不上）、`<pruned>`（只改 e2e）、`71cf55f4`（窄视口的 CSS 收尾） |
| 69 | `1424485a`、补 `b0da0f7f`（只改 e2e） |

证据目录：`c-set2/`。`remote/`（远端整份日志与环境）、`local/`（本机 `--gpu` 三轮）、`shots/r1..r3/`（截图）、`check-last20.txt`（`npm run check` 末 20 行）、`impeccable-detect-*.json.txt`、各票的先红输出 `red-*`。

门禁：三次合并之后 `npm run check` 都退出 0（9262 / 9262；`check-last20.txt` 是最后一次合并 `fb4f586e` 之后的）。e2e：最终提交 `fb4f586e` 上远端 56 / 56（`remote/c-set2-final-3-1.log.txt`）；本机 `--gpu` 的读数在合并 `74757b15` 的 `bf4f51cb` 上 33 / 33，见下面「回归」。

## 48v 右栏三条百分比滑条（以及设置页的连击色归一化）键盘 ←/→ 每次 5%

**核实**：票面说法成立。官方这几条滑条没设 `KeyboardStep`，`osu-framework` 的 `SliderBar.cs:193` 步长 = (Max − Min) / 20 = 5%；本仓用的是原生 `<input type=range>`，方向键只走一格 `step`（1%）。设置页的「背景压暗」「背景模糊」官方显式设了 0.01 的键盘步长（`Sections/Gameplay/BackgroundSettings.cs:26,33`），所以只给「连击色归一化」挂。
**做法**：新增 action `sliderKeyboardStep`（`src/settings/sliderKeyboardStep.ts`）接管 ←/→：在当前值上加减 5%、夹进 [0, 100]，按 1% 精度存（37 → 42，不对齐到 5 的倍数），写回后派发 `input`、`change`，滑条的存储写入、刻度音、恢复默认钮仍走原来的 `oninput`。鼠标拖动不动，仍是 1%。挂在 `LoaderSettingsGroups.svelte`（过渡屏右栏与回放设置面板是同一个组件）与 `SettingsScreen.svelte` 的连击色归一化。
**红**：`red-48v-50d-50e-remote.log.txt`（48v 三条全红）。**后**：`remote/c-set2-final-1-1.log.txt`（合并后全过）、`local/local-r3.txt`。
**e2e 里踩的坑**：拖动一步里「拇指宽」第一版用 `getComputedStyle(el, '::-webkit-slider-thumb')` 读，Chrome 返回的是输入框自己的宽（`<pruned>`），改成用设置页令牌（`--settings-nub-width`）建探针元素量。这是用例问题，产品没改。
**impeccable**：`[]`。

## 50d 改键冲突对话框、全局快捷键分类下拉显示本地化名称

**核实**：成立。冲突对话框正文 `{action}` 是原始 id（`rightButton`、`selectNext`），分类下拉标签是原始分类 id。
**做法**：对话框用 `actionDescription(冲突方动作)`，即它在改键列表里的行标签（官方 `KeyBindingConflictPopover.cs:221` 用 `GetLocalisableDescription()`）。分类下拉用官方小节名（`InputSettingsStrings.cs:30-50`：Overlays / Audio / Song Select / In Game / Replay），官方 General 小节没有标题（`GlobalKeyBindingsSection.cs:27`），下拉需要一个名字，用本地化的 General。**已知偏离**：本仓用下拉，官方逐小节平铺。选项表改成 `$derived` 随界面语言走，新增六个文案键，zh / ja / ko 同步。`randomSkin` 两处文案官方本来就是两个来源，不动。
**红**：`red-48v-50d-50e-remote.log.txt`（对话框 ruleset / global × en / zh 4 条，下拉 en / zh / ja / ko 4 条）。**后**：`remote/c-set2-final-1-1.log.txt`（合并后全过）、`local/local-r3.txt`。
**impeccable**：`[]`。

## 50e 带单位的数值标签（ms、%、x）不放进定宽格

**核实**：成立。「200 ms」整串交给 `FixedWidthText` 时 m、s 各占一个以 0 为参考宽的格，m 的前进宽约是 0 的 1.64 倍，溢出后压在 s 上；`%`、`x` 同样被塞进格里。
**做法**：新增 `fixedValue` 片段 = `FixedWidthText` + `exclude={nonDigitCharacters(text)}`（mania 滚动速度、偏移值早就是这个写法），抽屉里 11 处值标签统一走它。显示文案照官方 `LabelFormat`「{v:N0} ms」（`GeneralSettings.cs:46-49`）不变；`FixedWidthText` 的参考字符与缺省排除表不动，抽屉以外的定宽文本不动。
**红**：`red-48v-50d-50e-remote.log.txt`（两条，逐字取 `Range` 包围盒查两两重叠、单位不在 `.fw-cell` 里、数字格宽度相等）。**后**：同上。
**impeccable**：`[]`。

## 49z 右栏随 `--loader-u` 缩放；窄视口不压 logo 与标题；背景铺满

**核实**：
- nub / 轨道不缩放：成立。`app.css` 的 `--settings-nub-*` 令牌是 px（50 × 15、边 3、轨道 5），右栏的其它长度都乘 `--loader-u`。
- 窄视口压 logo 与标题：成立，第一次远端红（`red-49z-remote.log.txt`）读数：360×640 下右栏 `{x:40, y:14, w:320, h:608}`，logo `{x:145.5, y:157.5, w:69, h:69}`，相交。
- 大视口背景只铺左上 1280×720：**没复现**。1920×1080、2560×1440 各拍装配前后两张（`shots/r2/backdrop-*`），背景都铺满整屏。测试夹具的背景图是纯色，所以只能验证「铺满」，验证不了「内容没被裁 / 放大」。票面写过「若确认是游玩画布的问题另开票」，没有确认到问题，不开。

**做法**：
- `.loader-side` 根上按本屏单位重新声明 `--settings-nub-height / -width / -border` 与 `--settings-track-height`（设置抽屉根上 49y 的同一种做法；回放面板在 `WatchControls.svelte` 里接到 `--hud-u`，不动）。
- ≤ 720 宽（与 `PlayerLoader.svelte` 同一个断点）：右栏进过渡屏的纵向流，排在内容之后、页脚之前，宽度仍是 16e 定的 320（视口不足 320 取满）并贴右（`align-self: flex-end`），高度封顶在内容区 40%，更长的部分在栏内纵向滚动，底部仍让出页脚高度（回放入口页脚预留是 0，补差额）。第一版我写成整行宽，远端 16e「窄视口：固定宽 320、贴右」红，改回 320（`71cf55f4`）。

**红**：本票的先红分两段，要分清：
- 窄视口（`red-49z-remote.log.txt` 第 2 条）：相交，上面的读数。
- 宽视口：`red-49z-remote.log.txt` 第 1 条**不是**有效的红——那时用例等「恢复钮动画走完」数的是 `getAnimations()` 总数，`fill: forwards` 的动画走完仍留在列表里，等不到 0，用例自己红在了等待上，根本没走到 nub 宽的断言。用例改成只数 `running` 之后，我补跑了一次「只带最终 spec、源码是 `39653798`」的先红：`red-49z-2-remote.log.txt`，宽视口 1280×720 红在 `开关 nub 宽 50·u = 44.43`、读到 50；窄视口同样红在 360×640 右栏与 logo 相交（`{x:40, y:14.1, w:320, h:608.4}` 对 `{x:145.5, y:157.5, w:69, h:69}`）。两条都红在该红的断言上。
**后**：`remote/c-set2-green-3-1.log.txt`（49z 2 / 2）、最终合并后 `remote/c-set2-final-1-*.log.txt`、`local/local-r3.txt`。
**e2e 里踩的坑**：边宽 3·u 在 Chrome 里取整到设备像素（≥ 1 时向下取整），期望改成 `max(1, floor(3·u))`；滑条拇指与轨道的几何同 48v 用令牌探针量（`<pruned>`）。
**impeccable**：`[]`（`LoaderSettingsColumn.svelte` 改过窄视口 CSS 之后又跑了一遍，`impeccable-detect-final.json.txt`）。

## 69 命中光效开关（leader 追加）

**核实**：brief 与官方源码一致。官方 `GeneralSettings.cs:33-37`（「Hit lighting」）排在星幕喷泉之前，缺省开（`OsuConfigManager.cs:146`）；读它的三处：osu! 判定光 `DrawableOsuJudgement.cs:75-79`、Argon 命中圈 `ArgonMainCirclePiece.cs:123,214-229,271`、catch 接盘发光 `Catcher.cs:172,223`。mania 与 taiko 官方不读。brief 写「若本仓没有 Argon 圈那一支就报」：**有**（`writeArgonHitCircle` 已经带 `hitLighting` 的两条曲线，原先硬编码传 `true`），所以三处都接了。

**做法**：
- 新键 `hitLighting`（`screen-local`、不进 OSD、不入跟踪键表），设置页「游玩 → 通用」复选框排在星幕喷泉之前，设置搜索项与 zh / ja / ko 译文。
- osu! 判定光：判定层每帧读一次，只在这条判定出生时采用（关着出生的判定不建光的精灵，之后改设置不补光、已出生的放完）；判定层的 `hitLighting` 构造选项删掉（产品里本来就不传）。
- Argon 命中圈：命中那一刻读设置。开 = 闪光常亮、发光半径 1.2 倍、整圈 800 ms 淡出；关 = 闪光 150 ms 淡入再 150 ms 淡出、发光半径 0.6 倍（新纹理 `argon-circle-flash-dim`，画布 142）、整圈 640 ms 淡出。取消命中 / 回收时复位，下一次命中再读。
- catch：命中生成打击发光条目时读设置，关着不生成；盘上堆叠不受影响。
- 读数钩子 `__owOsuFeedback().circles[].flashWidthPx` 新增，e2e 用它量闪光边长。

**红**：单测三份（`red-69-schema-unit.txt` 2 红、`red-69-osu-judgement-unit.txt` 2 红、`red-69-argon-catch-unit.txt` 5 红）、e2e `red-69-e2e-remote.log.txt`（5 条全红）。**后**：`remote/c-set2-green-69-*.log.txt`、`remote/c-set2-green-2-*.log.txt`、`local/local-r3.txt`；`npm run check` 9262 / 9262。
**e2e 里踩的坑**：第一版用 48w 夹具皮肤，它带 `hitcircle.png`，圆就不走内置 Argon 了（用例的「前提：圆走内置 Argon」红）；改成只带 `lighting.png` 的皮肤（`b0da0f7f`）。
**不在本票范围**：官方 `GeneralSettings.cs:24-32` 的「ScoreDisplayMode」本仓没有这一项，没做。
**impeccable**：`[]`（`SettingsScreen.svelte`）。

## 截图（三轮；每张都用读图模型亲眼看过）

文件在 `c-set2/shots/r1..r3/`。脚本 `tests/c-set2-shots.tmp.spec.ts`（临时，不入库）：过渡屏 1280×720 / 1920×1080 / 2560×1440 的右栏与整屏（恢复钮亮起、键盘步进后的 `42%` 提示）、1920×1080 与 2560×1440 装配前后的背景、窄视口 360×640 / 390×844 / 480×360 及右栏滚到底、50d 的冲突对话框（ruleset / global）与分类下拉（en / zh）、69 设置页「游玩 → 通用」开关开 / 关（en / zh）、50e 五行带单位的值（DSF 2）。

| 轮 | 看出什么 / 改了什么 |
| --- | --- |
| r1 | 49z WIP（`776b5344`，窄视口右栏整行宽）下的第一轮：宽视口三档、背景前后、360×640 / 390×844、50d、50e。没有看出要改的；右栏整行宽与 16e「宽 320、贴右」冲突是后来远端 16e 才红出来的（`c-set2-green-2`）→ `71cf55f4` 改成 `min(320px, 100%)` + 贴右，r2 重拍。 |
| r2 | 在 `71cf55f4` 上整轮重拍。360×640 / 390×844：右栏 320 宽贴右、在页脚之前，logo、标题、提示卡都没被压，右栏滚到底能看到「连击色归一化」「音频设置」「输入设置」；1280×720 / 1920×1080 / 2560×1440：右栏三个组随屏幕等比，nub 与轨道与标签字高协调，恢复钮亮起，`42%` 提示在滑条上方；背景在 1920 与 2560 下铺满；50d 的 ruleset / global 两个冲突对话框正文是「下一个选项」「Next selection」这类行标签，分类下拉六项是译文；69 的复选框「命中光效 / Hit lighting」在「星幕喷泉」之前，关 / 开两态正确；50e 的 `20%` 的 `%` 在格外、不叠字。**看出一处本票之外的问题**：480×360（窄而矮）下右栏压在难度名 / 星数 / 来源 / 谱师上，见末尾。 |
| r3 | 合并 `74757b15` 之后的最终源码（`bf4f51cb`），整轮重拍。读过：360×640 全图、1920×1080 右栏、69 en 关态、50d en ruleset 冲突对话框、50e「按住确认的激活时间」`200 ms`。与 r2 一致，没有要改的（合并没有碰本段的任何 svelte / CSS / spec）。 |

## 回归

- 远端（RTX 4090 D）：
  - `c-set2-green-1`（`025d93f5`：48v 50d 50e 加 32c 32d 32f 33c 33d 44e 46a 46d2b 46i 49y 09b 32e 38f）：171 过 1 红，红的是 48v 过渡屏右栏用例的「拖动一步里的拇指宽」读法（上面 48v 的坑，用例问题，`<pruned>` 已修），其余全过；
  - `c-set2-green-69`（`1424485a`：69 48v 48w 17b 19e 19d 05c 32c 32d 33c 33d 46a）：134 过 3 红，两条是 69 的 osu! 用例（夹具皮肤带 `hitcircle.png`，`b0da0f7f` 已修），一条是 17b E1「摇晃」，`c-set2-green-2` 里 17b 全过，按计时偶发处理；
  - `c-set2-green-2`（`<pruned>`：16e 16d 17b 44d 27-3-watch-controls 47t 50a 49z 48v 69 加 46c 32f）：98 过 2 红，16e「窄视口：固定宽 320」红（上面 49z 的整行宽问题，`71cf55f4` 已修）、16d `quickRetry` 红（见下）；
  - `c-set2-green-3`（`71cf55f4`：16e 49z 16d 46c）：36 过 1 红，16e、46c、49z 全过，唯一的红是 16d。
- **16d `quickRetry`（`16d-restart-loader.spec.ts:433` 的 `:452`「重开音效响一次」读到 2）不是本段引起**：基线 `39653798` 上同一条同样红（`remote/c-set2-base-16d-1.log.txt`，13 过 1 红），读数相同。该条在集成分支上是否一直红，由 leader 定。
- 合并 `74757b15` 的 `bf4f51cb`：本段五份 spec 加 16e、46c、48w、32f 共九份，远端 56 / 56 过（`remote/c-set2-final-1-1.log.txt`）。
- `15b13058`（再合 `f550dbc7`）、最终提交 `fb4f586e`（再合 `ce605eb0`）：同样九份，远端各 56 / 56 过（`remote/c-set2-final-2-1.log.txt`、`remote/c-set2-final-3-1.log.txt`）。第二次合并之后没有再排本机浏览器锁（leader 通知本机锁常排 8–10 个会话，e2e 断言一律投远端）；本机与远端的结果没有不一致的地方。
- 本机 `--gpu`（`node tools/local/e2e.mjs c-set2 42710 --gpu --reporter=line tests/c-set2-shots.tmp.spec.ts tests/49z-loader-right-column-scale.spec.ts tests/48v-slider-keyboard-step.spec.ts tests/50e-settings-unit-suffix.spec.ts tests/50d-keybind-display-names.spec.ts tests/69-hit-lighting.spec.ts`）：`71cf55f4` 上 33 / 33（r2，`local/local-r2.txt`）、合并后的 `bf4f51cb` 上 33 / 33（r3，`local/local-r3.txt`）。33 条里 13 条是截图脚本，本段五份 spec 是 20 条（49z 2、48v 3、50e 2、50d 8、69 5）。

## 受影响的 spec 面

- 本段新增 / 改：`48v-slider-keyboard-step`、`49z-loader-right-column-scale`、`50d-keybind-display-names`、`50e-settings-unit-suffix`、`69-hit-lighting`。
- 单测：`sliderKeyboardStep.test`、`schema.hitLighting.test`、`settingsSearch.test`（58 项）、`OsuPlayfieldRenderer.judgementLighting.test`、`OsuPlayfieldRenderer.feedback.test`、`CatchPlayfieldRenderer.hitLighting.test`、`skin/svg/catalogue.test`。
- 读到同一份源码的存量 spec（远端回归过的）：16e、46c、32f、48w、32c / 32d、33c / 33d、44e、46a、46i、49y。

## 本段之外的发现（不改，由 leader 开票）

1. **窄而矮的视口下，过渡屏内容与右栏相叠**（49z 的补充）：≤ 720 宽且高度 ≲ 400（如 480×360、640×360 的手机横屏）时，`.loader-content`（`PlayerLoader.svelte:1110-1116`，`flex: 1 1 auto; min-height: 0`）缩到 0，难度名 / 星数 / 来源 / 谱师 从它里面溢出，压在排在后面的右栏上（`shots/r2/loader-narrow-480x360.png`）；这行信息就算没有右栏也已经被挤出内容区。logo 与标题没被压，本票 brief 的断言（360×640、390×844）都满足。官方是桌面窗口、没有对应物，纵向版式整体是 16b2 的本仓设计，本票写明不动「≤720 宽纵向版式的整体结构」。可选做法：窄视口且 `max-height ≲ 480px` 时让整个 `.player-loader` 纵向滚动、`.loader-content` 取 `flex: 0 0 auto`。
2. **设置页折叠态侧栏的英文分区名「Gameplay」在 70·s1 宽里折成「Gamepla / y」**（`SettingsScreen.svelte:1653` 的 `overflow-wrap: anywhere` 加 `:1661-1665` 的收起态字号）：`shots/r2/50d-en-category-dropdown.png` 左栏。33 段 C 的注释只考虑了中文四字名与「User Interface」。本段没碰这块。
3. 官方 `GeneralSettings.cs:24-32` 的 ScoreDisplayMode（Standardised / Classic 计分显示）本仓没有对应设置项，设置页「游玩 → 通用」缺这一项。
