# 05b：主菜单屏实现（追加票）

**Status:** done

**阻塞于**：05（主菜单静态稿）、34（选歌页）、38（全局工具栏、点唱机、beatSync）。
**性质**：追加票。**spec 里「主菜单结构与装饰」一整节（故事 385–395）没有任何实现票认领**——05 号票只交付了
静态设计稿 `design/screen-main-menu.html`，42 张实现票里没有一张去建这个屏，`App.svelte` 路由里也没有它。
38（工具栏首页入口、beatSync 挂载）与 41（首次引导"首次到达主菜单时"弹出）都隐含依赖它。
2026-09-13 leader 在准备第 5 批时发现。

## 权威来源（冲突时的优先级：本票 > spec > 草稿 > 设计稿注释）

- spec `.scratch/rebuild/spec.md`「主菜单 / 导航 / 全局壳 / 首次引导」节 **A 小节（故事 385–395）**，以及 H 小节（beatSync）
- 草稿 `.scratch/rebuild/drafts/12-shell-navigation.md` **§2.1、§2.2、§2.8 与 §3 的搬运判断表**
- 决策地图 `.scratch/restart-2026-09/decision-sheet.md` 的 Q14 裁定（"主菜单整体向官方结构收拢"）
- 设计稿 `design/screen-main-menu.html`（闲置态 / 展开态 / kiai 态）与 `design/screen-main-menu.tone.md`（令牌基调，**必须沿用**）
- 05 号票面末尾 leader 记录的两点（上半舞台留白的根因、按钮只有两个的原因）
- `.scratch/rebuild/drafts/delivery-standard-motion-and-depth.md`（稿子必须会动、必须有立体感）

## leader 已核实的官方事实（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，可直接用，行号供你复核）

| 事实 | 出处 |
| --- | --- |
| 两态之外官方还有 Play/Multi/Edit 子态；本项目只有 `Initial` ↔ `TopLevel` | `osu.Game/Screens/Menu/ButtonSystem.cs` |
| 闲置时回到 `Initial`（`ReturnToTopOnIdle` 默认 true；`Exit`/`EnteringMode` 态除外） | `ButtonSystem.cs:98`、`:270-277` |
| **闲置时长 6000 ms**，且只在"没有获得焦点的控件"时才算闲置（`AllowIdle => FocusedDrawable == null`） | `osu.Game/OsuGame.cs:1088` `new GameIdleTracker(6000)`；`osu.Game/Input/GameIdleTracker.cs` |
| 频谱环常量：`bars_per_visualiser = 200`、`visualiser_rounds = 5`、`bar_length = 600`、`time_between_updates = 50`、`decay_per_millisecond = 0.0024f`、`index_change = 5`、`amplitude_dead_zone = 1f / bar_length`；kiai 倍数 `CheckIsKiaiTime() ? 1 : 0.5f`；衰减式 `a -= decayFactor * (a + 0.03f)` | `osu.Game/Screens/Menu/LogoVisualisation.cs:31-139` |
| 侧翼闪光常量：`amplitude_dead_zone = 0.25f`、`box_max_alpha = 200`、`box_fade_in_time = 65`、`box_width = 200`，按 `OnNewBeat` 触发 | `osu.Game/Screens/Menu/MenuSideFlashes.cs:36-42`、`:101` |
| 菜单喷泉：左右各一个 `StarFountain`，`X = ±250`；**进入 kiai 且距效果点 < 500 ms 时发射一次**；方向 `RNG.Next(-1, 2)` 三选一 | `osu.Game/Screens/Menu/KiaiMenuFountains.cs` |
| 喷泉粒子：`particle_duration_min = 300`、`particle_duration_max = 1000`、`ShootDuration = 800`、`x_velocity_from_direction = 500`、`x_velocity_random_variance = 60` | `osu.Game/Screens/Menu/StarFountain.cs:37-100` |
| 🔴 **主菜单的侧翼闪光与喷泉不受任何设置门控**（`OsuSetting.StarFountains` 全树只有 `KiaiGameplayFountains` 与设置页读取，那是**游玩内**喷泉，归 05c） | `git grep 'OsuSetting\.StarFountains'` |
| Intro 风格设置 `IntroSequence` 默认 `Triangles` | `OsuConfigManager.cs:193`；`osu.Game/Screens/Menu/IntroTriangles.cs` |
| 主菜单背景 `BackgroundScreenDefault` | `osu.Game/Screens/Menu/MainMenu.cs:93` |

## 要建什么

1. **两态状态机**（草稿 §2.2）：`Initial`（只有 logo）↔ `TopLevel`（展开的目的地按钮）。
   点击 logo 或回车展开；Esc、**闲置 6000 ms** 收起；**展开态再点 logo = 触发第一个按钮「开始游玩」**（2026-09-23 leader 更正：原文「再点 logo 收起」与官方 `ButtonSystem.cs:390-402` onOsuLogo 不符）（输入框获得焦点时不算闲置，照 `GameIdleTracker`）。
   展开态下方向键横向移动焦点、回车触发。按钮只有「开始游玩」「设置」两个——**这是范围裁剪的结果，不是漏做**（05 号票面有推理）。
2. **启动 Intro**（故事 389）：只做一种，**做官方默认的 Triangles 那一种的结构**（形状与时序照 `IntroTriangles.cs`，图形自绘）。
   草稿把"客户端每次启动播放"等价成"**每次会话首次加载页面**播放"，并**自己标注了这是推论**——沿用它，注释里保留"推论"字样。
   能不能跳过、时长多少，看 `IntroScreen.cs` / `IntroTriangles.cs`，不要自己定。
   **不做 `IntroSequence` 设置项**（Q14：只做一种）。
3. **logo 频谱环是共享挂件**（故事 390–391）：挂在 logo 组件本身，主菜单与选歌页各自实例化、共用同一份分析逻辑；
   数据源是**点唱机当前播放的预览音轨**（38 号票交付的单一播放状态源），经 `AnalyserNode` 读取。常量见上表。
   05 号静态稿只画了 5 轮里的 1 轮——实现画满 5 轮。选歌页那一侧的挂载写进报告交给 leader（选歌页不归你）。
4. **kiai 侧翼闪光 + 星幕喷泉**（故事 392）：信号源是预览曲目 timing points 里的 kiai 区间，**与 beatSync 共用同一个
   "谱面 → 节拍/kiai 区间"推算模块**，不另解析一遍。触发规则与粒子常量照上表。
   **喷泉粒子做成可复用组件**（05c 的游玩内喷泉会用同一个组件、换一组参数）。
   粒子密度照官方，**不要因为本机软件渲染卡就削减**（CLAUDE.md：不得因本机卡顿削减动画复杂度）。
   🔴 **不做 `StarFountains` 门控**——spec 故事 393 / 479 与草稿 §2.2 说它门控主菜单特效，**与官方不符**
   （见 spec「裁定措辞与官方实现不符，按官方写」一节）。
5. **曲名跑马灯**（故事 394）：显示点唱机当前曲目，切歌时更新。结构看 `osu.Game/Screens/Menu/SongTicker.cs`。
7. **背景**：05 号票面记录——展开/kiai 态上半舞台留白偏大，根因是背景图与 Triangles 层被推迟接入，
   "**不要为了填满而加装饰元素**"。按 `BackgroundScreenDefault` 的结构接入。
8. **路由**：主菜单成为应用首屏；「开始游玩」进选歌页；「设置」进设置页；工具栏首页入口回到主菜单。
   主菜单挂 beatSync（38 号票交付的 `attach()` 模型），无预览曲目时退回 60 BPM 静息心跳。

## 明确不在范围内

- 游玩前过渡屏与通用加载指示——16b 号票。
- 游玩内 kiai 喷泉与 `StarFountains` 设置项——05c 号票。
- 首次运行引导——41 号票（它会在"首次到达主菜单时"弹出，你只需保证这个时机有一个清晰的挂点）。
- 草稿 §2.1 提到的"其余屏幕走动态 `import()`"——归档时期的旧约定，与 16b 的 LoadingScreen 绑定，本票不做。

## 验收条件

1. 首次加载先放 Intro，然后落到只有 logo 的 `Initial` 态；**同一会话里再回主菜单不再放 Intro**；刷新页面会再放。
2. 点击 logo / 回车展开；Esc 收起；展开态再点 logo 进选歌页（同「开始游玩」）；展开后无操作 6000 ms 自动收起、5999 ms 时仍展开——**用可注入的时钟测，不要真等**。
3. 展开态方向键移动焦点、回车触发，与鼠标点击到达同一个目的地（端到端）。
4. 频谱环：给分析器喂一段已知的非零频谱数据，条长**确实按 `decay_per_millisecond` 衰减、按 `time_between_updates` 刷新**
   （断言具体数值，不是断言"动了"）；kiai 内外同一输入的目标振幅恰为 2 倍关系；喂全零数据时环保持静息。
5. kiai：预览曲目进入 kiai 区间、且当前时刻距效果点 < 500 ms 时喷泉发射**恰好一次**；从 kiai 中间 seek 进来（距效果点 ≥ 500 ms）不发射；
   区间外不发射；侧翼闪光在 kiai 与非 kiai 时强度不同（按 `MenuSideFlashes` 的公式断言数值）。
7. 跑马灯显示当前曲目名，点唱机切到下一首后更新。
8. 端到端：加载 → Intro → 主菜单 → 开始游玩 → 选歌页 → 工具栏首页 → 回到主菜单（且不再放 Intro）。
   **既有端到端里凡是"打开页面就直接在选歌页"的，改成先过主菜单，不许删用例或放宽断言。**
9. **视觉验证循环至少三轮**，三态（闲置 / 展开 / kiai）逐一截图并亲眼对照设计稿；报告写出每一轮看到的问题与改动。
10. `npm run check` 退出 0。

## 三条红线

- **不许把"合理推断"的官方行为写进注释当依据、再用测试把它锁死。** 上表之外的官方行为一律回
  `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 查（`git show pinned-b11b274d:<path>`，**只读，不许 checkout/switch/reset/stash**）。
  草稿**自己标了"推论"的地方**，注释里保留"推论"二字。
- **不许写"怎么错都是绿"的断言。**
- **素材版权**：logo、按钮图标、闪光、粒子一律自绘（运行期 SVG / CSS / Canvas），不得使用 `ppy.osu.Game.Resources` 下的任何资源名或二进制
  （`StarFountain` 的贴图名、`StarFountainSounds` 的音效名都属于这一类）。

## 2026-10-04 证据指针与未结缺口（leader，据只读审计 `audit-05b`）

**本票尚未关闭。** 05b 道的代码已作为「道提交」落在分支 `rebuild/lanes-2026-10-01`，但下列验收缺口未结：

- **验收 9（视觉循环 ≥3 轮 × 三态）只剩文字证据**：全文 `.tmp/05b-report.md`（同文副本 `.scratch/handoff-2026-09-28/tmp-snapshot/05b-report.md`）。
  ⚠️ 所有 05b 视觉轮的 PNG 与 predictions.txt 已不存在（09-28 迁移只拷 `*.md`），无法复看。
  - 实现方 r1–r3（09-23，`:23-26`）：r1 闲置/展开/kiai/选歌页 logo；r2 焦点与闲置收起；r3 跑马灯遮挡（修复轮 1 改判为工具栏遮挡，`:79-83`）。
  - 实现方 r4–r12（09-23…09-26；`:98 :227 :345 :475 :612 :734 :795 :926 :1088`）：r7 起预测先落盘；r9/r10 频谱环不可见 → 修复轮 8 改几何 → r11 可见；r11 条宽写死 5px → 修复轮 9；r12 无缺陷。
  - 核实方三态轮：核实 1（09-23，`05b-report.md:154`）、核实 4（09-24，`05b-verify-r4.md:105-109`）、核实 5（09-24，`05b-verify-r5.md:70-76`，逐项对照设计稿行号）。
  - **缺口**：① 实现方同一轮拍全三态的只有 r1 与被核实 5 质疑的 r8；② 最后一次展开态截图在 09-24，此后频谱环几何、条宽、浮层输入与修复轮 10–12 都改过；③ 修复轮 11 计划的 r13 未做；
    ④ **没有任何视觉轮晚于 10-02 加 `.app-shell` 或 10-04 撤层**——撤层后选歌页 `<main>` 布局（按内容收缩、内容短时垂直居中，即 HEAD 行为）未经视觉轮。
- **验收 7 后半句「点唱机切到下一首后跑马灯更新」无任何证据**（测试与报告里都没有；实现方报告的第 7 条写的是「背景」，本条从未被认领）。
- 其余验收（1–5、8、10）的最近绿证据：`.tmp/05b-acc/`（10-04）、`.tmp/05b-fix-r12/`（10-04）、`npm run check` 2017/2017（10-04）；代价是每次 `gotoSongSelect` +4.6 s、套件约翻倍，`:101` 余量不足 1 s——见 DEBTS D47。

**关票前要做**：在当前树上重做视觉循环 ≥3 轮（三态 + 撤层后的选歌页，预测先落盘、PNG **入库或存到不会被迁移丢掉的位置**）；补验收 7 后半句的测试；核销 DEBTS D46、D47。

## 2026-10-04 关票说明（leader）

**本票关闭。** 上一节列出的两条缺口（视觉循环只剩文字证据、验收 7 后半句无证据）本期补齐，证据如下。

### 验收 9：在当前树上重做视觉循环（≥3 轮 + 拔线对照轮）

预测**先落盘**（`.tmp/05b-close/visual/predictions.md`，13:31 +08:00，早于本轮任何 PNG），随后四轮截图，
PNG 与逐帧 JSON 入库 **`<shared-evidence>>/`**（不随 `.tmp` 迁移丢失），
带 `SHA256SUMS` 与 `RETAINED.txt`。

| 轮 | 视口 | 用途 | 结果 |
| --- | --- | --- | --- |
| r1 | 1280×720 @1 | 与 09-23…09-26 旧轮同视口，可比 | 全部检查 PASS |
| r2 | 1920×1080 @1 | 换视口，看居中布局下的表现 | C1/C2/C5/W PASS；**C3 见下**；C4 该视口下不断言 |
| r3 | 1280×720 @2 | 同 r1 的 CSS 几何，看细节（条宽/描边/字形） | 全部检查 PASS |
| **ptw** | 1280×720 @1 | **拔线轮**：`overlay` 去掉 `SongSelect.svelte` ⇒ 槽位取 HEAD | **C1/C2/C3/C5 全红** |

- **三轮跑的是同一棵树**：五份 overlay 文件（`SongSelect.svelte`、`menu/{MainMenu,MenuLogo,LogoVisualiser}.svelte`、
  `menu/logoVisualiser.ts`）每轮的 `local` 与 `slot` 哈希逐位相同且 `SLOT=WORKTREE`。
  r1/r2/r3 是同一实现的三种视口/DPR，**不是三次修修补补**。
- **拔线轮证明检查有判别力**：去掉 `SongSelect.svelte` 的 overlay 后（该文件 `slot=119abc3640ff20b9` =
  HEAD，`local` 是工作树版本，`SLOT=HEAD`；其余四份 overlay 仍是 `SLOT=WORKTREE`），C1 `topGap` 0（期望 36）、
  C2 `minOverMax=0.006`（期望 ≈1，顶扇区几乎读到 0）、C3 `innerComplete:false`、C5 上/下光晕不对称
  （`sumUp −98.16` vs `sumDown +202.45`，`relDiff 1.4849`）。**同一轮里 W / BASE@1set / BASE@12set / C5lr
  仍绿**——即红的正是「让位量、环可见、被压住的行为、上下对称」这四件与本次变更相关的事，不是整轮崩掉。
  ⇒ 检查确实在测「这个变更」，不是恒真断言。

#### 客观检查（脚本算，不靠肉眼判读）

- **C1（让位量）**：`topGap`（环外沿到工具栏下沿）≥ E 且 `left` ≥ E；实测 `topGap=36`，`left` 视场景为 36 或 148.6
  （后者是 1 份谱面集下 `#app` 居中、`main` 按内容收缩所致）。E = `logoRingEnvelopePx(48)` = 33.302 px。
- **C2（环可见，条长 = E）**：球顶扇区 `minOverMax=0.981`、`upOverDown=1`，条确实长到 E。
- **C3（kiai 满幅 2E 条被工具栏压住时的行为）**：脚本加了**前提判定** `preconditionMet = (环外沿到工具栏下沿 < 0)`。
  r1/r3 前提成立（`outerTopGapToToolbar = −28.6`）⇒ 检查有判别力，PASS；**r2 前提不成立**（见下）⇒ 该视口
  对 C3 **零覆盖**，脚本打 INFO 并写明原因（`note: '零覆盖：此视口下外环离工具栏太远，遮挡不可能发生'`）。
  **不许把 FAIL 静默降成 INFO**：脚本改的是「前提不成立时打 INFO + 打印距离」，前提成立时仍是硬判定。
- **C4（列表位移）**：相对 HEAD 基准，位移 ≤ E + 8。基准按情形分（1 份谱面集 `listTop=193`、12 份 `153`；
  见 `HEAD_BASELINE`）。**实测 shift = 0**（1 份 193→193、12 份 153→153）。r2 因 `#app` 垂直居中致 `main`
  整体位移，该视口下 C4 不做断言（`roundKey === 'r2'` 时跳过）。
  ⚠️ **2026-10-04 后话（35c 承接 DEBTS D54 时改动）**：35c 给 `main` 加了 `width: 100%` 修掉「库小反而换行」，
  ⇒ **1 份谱面集的列表顶从 193 变成 153**（与 12 份一致），`HEAD_BASELINE` 的 `'1set'` 那一格与本节引用的
  `193` 随之作废。**本票的验收结论不受影响**：这里的不变量是**相对的**（同一份库、B 相对同时期 HEAD 位移 0，
  E+8 的上界也一样），变的只是被参照的 HEAD 本身。此数字仍留在本票是因为它是当时的证据；**不要**再拿它当
  现行基准。
- **C5（光晕中心 = 画出的中心）**：DOM 中心与像素重心之差，上/下与左/右各一。实测 `offset=[0.383,−0.025]`、
  `relDiff=0.0091`（阈值内），且**用 r1/r3 两种 DPR 分别验**，排除「DOM 坐标对、画出来的偏了」这类伪通过。
- **W（筛选栏不换行 / 不新增换行）**：1 份谱面集在 HEAD 上**本来就换行**（DEBTS D54），故检查语义是
  「相对 HEAD 不**新增**换行」；实测 1 份 2 行（= HEAD）、12 份 1 行（= HEAD）。

#### r2 的 C3 判为「场景前提失败」，不是产品缺陷（leader 2026-10-04 判定）

1920×1080 下 `#app` 的 `place-items: center` 把 `main` 垂直居中 ⇒ `main` y=147.5/167.5，球顶 y=223.5/243.5，
环外沿最上点 y≈190.2，而工具栏下沿 y=40 ⇒ **相距约 150 px，遮挡在这个视口根本不可能发生**。
`outerTopOccluded:false` 是该几何的必然结果，不是行为变化。r1/r3（`main` 顶到 y=0、球顶 76、外沿紧贴 40）
前提成立，C3 有判别力。

### 验收 7 后半句「点唱机切到下一首后跑马灯更新」

新增 `tests/05b-marquee-next-track.spec.ts`：真实 UI 走一遍「下一首」，断言跑马灯文案等于**新**曲目的标题与
艺术家。云端 5/5 绿；三条拔线（撤订阅 / 不重现 / 只更标题）分别在期望行 `:134`/`:136`/`:135` 红。

### D50「从曲库垫底一首」选哪首

新增 `tests/05b-menu-bootstrap-pick.spec.ts`：3 个集合 + 打桩随机数，断言队列是**整库**、当前曲目/高亮/跑马灯
都是第 2 个集合；拔线 M1（取 `tracks[0]`）红于 `:100`、M2（只排一首）红于 `:97`。实现改为按官方
`MusicController` 语义（`NextTrack` 的洗牌/历史）建整库队列并随机起播。

### 其余验收与门禁

- 验收 1–5、8、10：`npm run check` 退出 0（`npm run check` 全绿）；云端本轮 spec 套件 **83 passed**（05b-* 含
  D28 六臂 / blend-additive、35b-selection-after-replacement、library-management、local-scores），rc=0。

### 一并处理

- **D52（小 logo 位置）**：leader 永久裁定——**不放 Footer**，保持在「选歌」标题旁；官方守的不变量是
  「环不压在可见的 UI 条下面」，本实现以 36 px 让位守住它（kiai 超出 E 的部分是有意接受的例外）。裁定文本已入 DEBTS。
- **D54（1 份谱面集时筛选栏换行）**：**HEAD 即如此，非本票引入**。
  本票用「列表位移最小」的 B 几何使两种情形位移都为 0；换行本身顺延 **35c**。
- **D46 / D47 / D50** 已核销（见 DEBTS）。

### 2026-10-04 补记：四轮的脚本版本与一处证据更正（leader 核证）

- **四轮用了两个脚本摘要**：r1 / r2 = `914cc2724e267772`，r3 / ptw = `c4735b70777bb075`（后者新增 C3 的
  `preconditionMet` 前提判定与分情形 `HEAD_BASELINE`）。摘要记录在各轮的 `run-meta.txt`（= 归档时的
  `V-<轮>.meta`，其中 `script=` 一行是本轮**实际运行**的脚本）。
- **一处更正**：`r2/` 目录里的 `05b-vis-r2.tmp.mjs`（`c4735b70…`）**不是**产出 r2 结果的那份——r2 的
  `r2-checks.json` 里 C3 条目**没有** `preconditionMet` 字段，而该字段是 `c4735b70` 才有的。根因是
  `retain.sh:27` 拷的是「归档那一刻」的工作区副本，而 13:54 改脚本时把 r1/r2 副本一并覆盖。
  实际运行脚本已按原文补入 `r2/05b-vis-r2.RUNSCRIPT-914cc272.tmp.mjs`（与 r1 保留副本逐字节相同），
  并附 `r2/ADDENDUM-2026-10-04.txt` 说明。**原 `SHA256SUMS` 未被改动**，追加文件另记
  `SHA256SUMS.addendum`。
- **结论不受影响**：r1 与 r2 用的是同一份脚本；r2 视口下 C4 本就判 `pass=null`；r3 与 r1 的 CSS 几何相同。
  四轮的 C1/C2/C5/W 读数与结论在两种脚本下一致。
- `retain.sh` 已加自校验：归档时把「本轮运行摘要」与「拷进来的副本摘要」比对，不一致就在 stderr 告警
  并写进 `RETAINED.txt` 的 `script copy vs run:` 一行。
