# osu!web — 项目规格（Source of Truth）

> 本文件是本项目所有子任务/子智能体的共识基线。任何架构决策、模块契约、验收标准的变更都应先改这里，再落实到代码。冲突以本文件为准。

## 0. 项目定位与边界（已与用户锁定的决策）

- **目标**：将 osu!（官方开源客户端 osu!lazer，ppy/osu + ppy/osu-framework，MIT 协议）移植为**纯前端静态站**（构建产物为纯 HTML/JS/CSS/静态资源，`vite build` 后可直接扔进任何静态托管，无需任何自建后端/数据库）。
- **游戏模式范围**：osu!standard、osu!taiko、osu!catch、osu!mania **四种模式全部覆盖**，外加**谱面编辑器**。
- **明确排除**：联机对战、全球排行榜、聊天室、账号系统等一切依赖后端的在线功能。本项目是**单机版**——谱面来源是用户本地导入 `.osz`（真实社区谱面版权上没问题，因为是用户自己的本地文件，项目不打包/不分发）；成绩/回放/谱面库落地在浏览器 **IndexedDB**，不上传、不分发。（四模式各一张原创演示谱面只作自动化测试夹具，在测试运行时合成，不是面向用户的功能。）
- **素材版权边界**：官方 `osu-resources`（默认皮肤图片/音效/字体）不是 MIT 协议，**不得**照搬其二进制资源到本仓库。默认皮肤素材必须是本项目原创或 CC0 素材。移植的是**代码逻辑与算法**（MIT 协议部分），不是资产文件。
- **保真度目标**：核心玩法判定、难度计算（星级/pp）、皮肤系统、回放系统在第一阶段就要做到贴近官方精度，而不是占位实现。编辑器覆盖谱面创作核心工作流（摆放物件、编辑时间点、试听、保存 `.osu`），不强求 100% 复刻官方编辑器的每个高级工具（如storyboard 脚本编辑器可后续迭代）。
- **难度计算器版本策略**（研究发现官方算法在2026年年中经历重大重构，与多数第三方复刻依据的"经典版"差异巨大，详见 `docs/ALGORITHMS.md` Part 5 的重要提示）：做两套可切换实现——经典版（Aim/Speed/Flashlight三技能，可与第三方实现交叉校验数值）与当前版（Snap/Agility/Flow混合评估器+Reading技能，最贴近当前官方客户端但无外部实现可比对）。`difficulty/DifficultyCalculator.ts` 统一接口，UI 层可切换查看两种结果。
- **UI 布局/交互风格贴近官方（2026-07-20 新增决策）**：此前阶段7做的UI外壳是纯原创的深色主题布局（不参照官方结构）。用户反馈后明确：**不要求照搬官方图标/字体/像素级视觉资产**（这些是 `osu-resources` 的版权资产，本节"素材版权边界"条目依然适用），但希望**布局结构、信息组织方式、交互流程**更贴近官方 osu!lazer 当前release的实际样子。已核对官方2025年中"SSv2"选歌页重做等公开讨论（GitHub Discussions/官方wiki/论坛，纯文字性布局描述，无版权图像），要贴近的结构要点：
  - **选歌页**（2026-07-20 修正：原"右侧排行榜风格面板"的位置描述与官方真实结构不符，已核对 `SongSelect.cs`/`BeatmapDetailsArea.cs` 订正）：**左列**（约40-50%宽）= 谱面标题信息 wedge（曲名/艺术家/来源/时长/BPM/难度参数）+ 可切换的"详情/本地成绩"tab 区（默认显示详情，切换后显示本地历史成绩，对应官方 `BeatmapDetailsArea` 的 Details/Ranking tab 切换机制，两者不是同时常驻的两块，是同一坑位下的互斥切换）；**右列** = 搜索筛选控件 + 谱面/难度列表(carousel)；**底部 footer** = 返回 + **mod 选择入口（必须实现，不是可选项，当前仍缺失）** + 开始游玩。进入选歌页默认预览播放当前谱面音频("点唱机"式体验)。难度列表每行信息保持精简（图标+星级+谱师+本地rank），不重复堆砌已在上方 wedge 显示过的 CS/AR/OD/HP/时长/BPM。
  - **主菜单**（2026-07-20 三次修正：二次修正里的"对角线错落(wedge)展开"仍不准确，已由独立复核 agent 直接核对 `ButtonArea.cs` 源码订正）：中央一个常驻的大型 idle logo/wordmark 图标（官方代码内部俗称"cookie"），点击后才从 `Initial` 状态展开为 `TopLevel` 状态，按钮以**水平单行**、围绕 logo **居中**排列展开（`FillDirection.Horizontal`，不是纵向堆叠、也不是对角线错位）；设置按钮与主按钮流同属一个容器，只是不受展开状态门控、始终可见，不应脱离主按钮流的布局树单独绝对定位到屏幕角落；右下角常驻音乐播放面板（上一首/播放暂停/下一首/**随机播放**/**播放列表**，标题艺术家跑马灯，悬停展开进度条，**无音量控件**）；底部一条操作提示（官方 `MenuTipDisplay`）。
  - **结算页**：判定明细(各档位数量)占主要视觉权重，而不是被挤到边角；扩展统计(准确率/pp/星级等)整合进设计而非事后补丁感；底部有清晰的返回选歌导航。
  - 视觉语言（配色/字体/图标/几何装饰元素）保持完全原创，不使用官方"Argon"/"Triangle"皮肤的具体设计资产，只是"结构性布局"参考官方，"视觉呈现"是我们自己的设计。
  - **主题色与几何风格（2026-07-20 四次新增决策）**：整站主题色改为以**蓝色系**为主（替换此前默认的粉色 `--accent`），具体色值原创选取，不精确复制官方任何已知蓝色系 hex 值。（**2026-11-16 所有者裁定的例外**：判定色照官方 `OsuColour.ForHitResult` 取值，见票 127；全站主题色、底色、强调色仍按本条自选。）
    风格元素贴近官方"基本几何图形"语言——独立审计已确认官方当前视觉语言的标志性特征是大量使用**斜切(shear/skew)平行四边形**造型贴布局（wedge/面板/按钮普遍做倾斜处理），
    这是一种版面**技巧**（CSS transform: skew，不是具体的图片/图标资产），可以采用；圆形/胶囊形状用于血条、评级环、按钮等元素同样可以延续。
    边界不变：只借用"斜切/基本几何形状"这类构图技巧，不照搬官方任何具体图标矢量路径、字体文件、贴图纹理。
  - **设计系统落地位置（2026-07-21）**：上述主题色/几何/动效决策全部固化在 `src/app.css`，它是全站**唯一**的视觉语言来源——
    色板（`--accent` 电光蓝 `#3d9dff` + 语义色 cyan/mint/amber/rose/violet）、底色层次（`--bg-deep`/`--surface-1..4`）、
    间距刻度（`--s1..--s8`）、圆角（`--r1..--r4`，整体偏小以配合斜切的硬朗感）、斜切角度（`--shear: -6deg` + `.shear`/`.unshear` 工具类）、
    动效曲线与时长（`--ease-out`/`--ease-spring`/`--t-fast|base|slow`）、阴影与发光。
    **组件只允许应用这些 token，不得再各自硬编码颜色/间距/缓动**——此前"每个组件各写各的"正是整站视觉不统一（粉紫橙绿四色打架、圆角深浅随机）的根因。
  - **界面必须"跟着音乐活"（2026-07-21 用户明确强调"这是游戏uiux，动态很重要"）**：节奏游戏的静态界面等同于失败的界面。
    为此新增 `src/ui/beatSync.svelte.ts` 全站节拍同步层：从 `previewPlayer` 当前曲目的 timing points 实时推算节拍相位，
    暴露 `pulse`（每拍冲到 1 再指数衰减）/`kiai`（高潮段增强）/`bpm`/`scale()`/`active`。
    界面中适合有心跳感的元素（logo、强调边框、选中项、进度条、发光）应绑定 `pulse` 随节拍呼吸，kiai 段加大幅度；
    无音乐播放时须回退到极轻微的静息呼吸动画，不允许彻底静止。
    实现上刻意**不做 FFT/onset 分析**——谱面文件已包含权威节拍信息，信号分析既费算力又不如原始数据准。

### 0.1 视觉验证循环（方法论，2026-07-21 新增）

归档时期的交接记录（未随公开仓发布）记下过一次真实失败：连续两轮 UI 改造后用户仍评价"很差"，根因是**所有 agent 都只"读官方源码文字 + 读代码"，从没真正把渲染结果截出来看过**。
这条纯文本链路能验证"结构对不对"，无法验证"好不好看、动效顺不顺"——后者本质上必须"看到"才能判断。

因此本项目固定要求：**任何 UI/动效改动，必须走"改 → 截图 → 亲眼看图 → 再改"的循环，最少三轮。**

工具：`tools/uishot.mjs`（打 vite dev server 5173，HMR 即时生效，无需 rebuild）
```
npm run dev                                    # 先确保 dev server 在跑
node tools/uishot.mjs all ./shots              # 截全部屏
node tools/uishot.mjs mainmenu-idle ./shots    # 截单屏
```
截完必须用具备读图能力的模型**实际查看 PNG**再评判。只写代码不截图、或截了图不看就宣称完成，一律视为未完成。

### 0.2 开发机没有 GPU —— 哪些结论不能在本机得出（2026-07-21 新增，重要）

开发工作站**不允许图形渲染**，Chromium 落到纯 CPU 软件光栅化。实测：

```
renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)
rafFps  : 61   ← 且这只是空白页；Pixi 实际渲染时远低于此
```

**本机可信的**：DOM 结构与交互功能是否正确、静态版面与配色、几何构成、
以及任何由 `AudioClock` 时间驱动的**时序计算结果**（例如某时刻 approach circle 应有多大）。

**本机不可信、不得据此下结论的**：
- 任何**帧率**数字与帧率上限功能是否生效
- 动效的**流畅度/顺滑感**（"看起来卡"是环境，不是代码）
- **性能判断**（不得因本机卡顿就削减动画复杂度——那是为不存在的问题做优化，会损害真实设备效果）
- 输入延迟的**绝对毫秒数/像素偏差量**（低帧率会放大偏差；机制的存在与否仍可证实，但数值失真）

**因此**：`tests/gameplay-judgement*.spec.ts`、`tests/hitsound.spec.ts`、`tests/perf.spec.ts` 这类
timing 敏感测试在本机**天然不稳定**——它们用 rAF 轮询音频时钟驱动输入，软件渲染下掉帧会把点击推出
判定窗口。（此前一度把这类失败归因为"多 agent 并行的 CPU 竞争"，那个描述不完整：**更根本的原因是
本机没有 GPU**。并行负载只是雪上加霜。）判据不变：真实逻辑回归会稳定输出同一个错值，
环境导致的失败数字会大幅摆动。

**验收路径**：用户在**另一台有 GPU 的机器**上经局域网访问 `npm run preview -- --host 0.0.0.0` 实测。
凡是本机测不了的（帧率、手感、动效流畅度），实现方的责任是**把可验证的手段交付到那台机器上**
（例如游玩内实时 FPS + 帧时间 + 当前生效档位的读数），而不是在本机编造结论。
报告中凡引用本机数字之处，必须标注"软件渲染环境，仅证明机制存在，不代表真实设备"。

## 1. 技术栈

| 层 | 选择 | 理由 |
|---|---|---|
| 构建 | Vite + TypeScript | 产物为纯静态文件，`npm run build` → `dist/` |
| UI 外壳 | Svelte 5 | 组件天然文件隔离，利于多 agent 并行开发互不冲突 |
| 游戏渲染 | PixiJS 8（WebGL） | 大量精灵/粒子/动画场景的成熟方案，MIT 协议 |
| 音频 | Web Audio API（`AudioContext.currentTime`） | 精确同步计时，避免 `<audio>` 元素时钟漂移 |
| 压缩包 | fflate | 浏览器端解压 `.osz`（本质是 zip），纯前端无需服务器 |
| 本地存储 | IndexedDB（经 idb-keyval 封装） | 存谱面库（含二进制音频/图片）、成绩、回放、设置 |

## 2. 目录结构与模块契约

```
src/
  engine/     核心游戏循环、音频时钟（AudioClock）、场景管理、输入层
  beatmap/    .osu 解析器、.osz 加载器（fflate）、Beatmap 数据模型、物件叠放(stacking)算法
  modes/
    osu/      standard 模式：圆圈/滑条(贝塞尔/圆弧/折线/Catmull)/转盘 渲染与判定
    taiko/    taiko 模式：don/kat 判定、鼓卷、大物件
    catch/    catch 模式：果盘移动、接水果判定、banana/droplet
    mania/    mania 模式：多押判定、长条(hold note)
  difficulty/ 各模式星级(star rating)与 pp 计算器（strain 算法移植）
  skin/       skin.ini 解析、默认 CC0 皮肤、皮肤资源覆盖与渲染钩子
  replay/     .osr 读写、按帧录制、回放播放（含 LZMA 帧数据编解码）
  storage/    IndexedDB 封装：谱面库 / 成绩 / 回放 / 用户设置
  ui/         Svelte 画面：主菜单、选歌、结算、设置、编辑器外壳
  audio/      音乐/打击音效播放调度
  editor/     谱面编辑器：时间轴、物件摆放、时间点编辑、试听、导出 .osu
docs/
  SPEC.md         本文件
  FORMATS.md      .osu/.osz/skin.ini/.osr 格式研究结果
  ALGORITHMS.md   判定窗口/连击/HP/星级/pp 公式研究结果
```

### 关键数据契约（后续实现必须遵守，改动需先改本节）

```ts
// beatmap/types.ts —（2026-07-19 更新：本节此前的字段名与实现落地时的实际形状有出入，
// 已按阶段9验收核对结果同步为真实代码的样子；接口本身工作正常，只是文档曾经滞后）
interface Beatmap {
  formatVersion: number; // .osu file format version, e.g. 14
  general: GeneralSection; // general.mode: 'osu' | 'taiko' | 'catch' | 'mania' — 注意 mode 嵌套在这里，不是 Beatmap 顶层字段
  metadata: MetadataSection;
  difficulty: DifficultySection; // HP, CS, OD, AR, SliderMultiplier, SliderTickRate
  timingPoints: TimingPoint[];
  hitObjects: HitObject[];
}

type HitObject = HitCircle | Slider | Spinner | ManiaHold;
```

- 时间单位统一用 **毫秒（number）**，音频时钟以 `AudioContext.currentTime`（秒）为底，二者转换集中在 `engine/AudioClock.ts` 一处，不允许其他模块各自换算。
- 每个模式的判定器实现统一接口 `ModeRuleset`（`modes/shared/Ruleset.ts`），暴露 `loadBeatmap / update(time) / applyInput(event) / getScoreState()`，UI 与回放系统只依赖这个接口，不关心模式内部细节。
- 难度计算器统一接口 `DifficultyCalculator.calculate(beatmap, mods): DifficultyAttributes`，`DifficultyAttributes` 里必须含 `starRating`，各模式可扩展自己的分项（如 standard 的 aim/speed）。

## 3. 性能指标（硬性验收项，非"尽量快"）

音游的核心玩法就是时间精度，性能不是锦上添花的优化项，是判定正确性的前提。以下指标进入每个相关阶段的验收清单：

| 项 | 目标 | 落地方式 |
|---|---|---|
| 判定时钟基准 | 判定/物件位置必须以 `AudioContext.currentTime` 为唯一时间源，**不得**以 `requestAnimationFrame` 时间戳或帧计数作为判定依据 | `engine/AudioClock.ts` 是唯一读时钟的地方；渲染帧可掉帧，判定不能因此偏移 |
| 渲染帧率 | 稳定 60 FPS 起步，不人为锁帧，跟随显示器刷新率（支持120/240Hz高刷屏）；单帧渲染预算 < 16.6ms（60Hz基准） | PixiJS + `requestAnimationFrame`，渲染与判定解耦（判定用音频时钟推进，渲染只负责按当前时间画出对应状态） |
| 输入延迟 | 按键事件用 `performance.now()` 打时间戳，与音频时钟做统一偏移校准后再判定，避免事件队列/节流引入额外延迟 | keydown/keyup 直接监听，不经节流层；输入事件与判定逻辑之间不得有 Promise/setTimeout 等异步排队 |
| 音频延迟校准 | 启动时读取 `audioContext.outputLatency`/`baseLatency` 做初始偏移估算，并提供用户可调的"音频偏移"设置（对齐官方 Universal Offset 概念） | `audio/` 模块统一暴露 offset，所有模式判定引用同一份 offset |
| 物件渲染开销 | Hit object 精灵/粒子必须对象池复用，稳态下每帧新增对象分配为 0（避免 GC 抖动导致的掉帧/输入抖动） | PixiJS 对象池（`engine/ObjectPool.ts`），滑条网格仅在谱面加载时计算一次，不逐帧重算 |
| 首屏加载 | 进入"开始游玩"路径不应加载编辑器/回放查看器等非必要代码 | 按阶段目录做 `import()` 动态代码分包，`vite build` 产物检查各 chunk 体积 |
| 资源加载 | 音频用 `decodeAudioData` 异步解码不阻塞主线程；大谱面资源懒加载 | `.osz` 内文件按需解压/解码，不一次性同步处理整包 |
| 内存 | 离开游玩/编辑场景后必须释放对应 `AudioBuffer`/PIXI 纹理/贴图缓存，反复进出不应造成内存单调增长 | 场景生命周期钩子里做显式 dispose，用 Chrome Performance/Memory 面板抽样验证 |

验收方式：阶段2完成后必须能在 DevTools Performance 面板量出稳态帧时间与内存曲线；阶段9集成验收里要跑一次"连续进出选歌/游玩5轮"的内存曲线检查，异常增长视为未通过。

## 4. 阶段计划与验收标准

每阶段完成后必须对照本文件做验收（跑得起来 + 关键路径手动 playtest + 无 TS 类型错误 + 无 console 报错），在阶段记录里写明实际完成度与已知缺口，**不允许**把未验证的实现标记为完成。

1. **研究**：核对格式与算法规格（→ FORMATS.md / ALGORITHMS.md）
2. **核心引擎**：AudioClock、.osu 解析器、.osz 加载、场景/输入基座、IndexedDB 存储层
3. **四模式玩法**：物件渲染 + 判定 + 连击/HP/计分
4. **难度计算器**：四模式星级 + pp
5. **皮肤系统**：skin.ini 解析 + 默认 CC0 皮肤 + 自定义皮肤导入
6. **回放系统**：录制 + .osr 兼容序列化 + 回放播放
7. **UI 外壳**：主菜单/选歌(含本地导入.osz)/结算/设置
8. **编辑器**：时间轴、物件摆放、时间点编辑、保存 .osu
9. **集成与验收**：全链路 playtest，对照第 0 节边界与本节验收标准逐项核查
