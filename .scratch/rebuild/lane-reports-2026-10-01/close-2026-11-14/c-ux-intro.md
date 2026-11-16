# c-ux-intro：票 119（片头节奏照官方 IntroTriangles）

分支 `impl/c-ux-intro`，基于集成分支 16497609。提交：`c20bbec3`（先红，只含 spec）→ `264fe35f`（实现）→ `bad0ee66`（采样读数不取整）→ `1029739f`（单测类型收窄、去 will-change）。

## 核对（A-13 逐条对官方 IntroTriangles.cs，pinned-b11b274d）

| findings 的说法 | 核对 |
|---|---|
| 欢迎文字字距恒定，官方 text_4 起 Spacing 5→50（5000 ms 线性，Light 42） | 成立。`Intro.svelte` 原来 letter-spacing 0.2em、2.5rem |
| 图标行官方 1450/1650/1850 瞬切 Scale 1/2/4、Spacing 200/30/10；外层先 1000 ms 到 0.8、再 1000 ms 到 1.3 | 成立，且补一处 findings 没写的细节：1850 的第二段 `ScaleTo(1.3, 1000)` 与第一段同成员，osu-framework `TargetGroupingTransformTracker.UpdateTransforms` 会在新段开始时把旧段截断，新段从当时的 0.92 起步（不是 0.8）。照框架源码做：1450→1850 线性 1→0.92，1850→2850 线性 0.92→1.3 |
| lazer logo「FadeIn 并 Scale 1.2」，644 ms 后 InQuint 276 ms 缩到 0.4，外层 1.2→1.0（InQuad，920 ms），Progress 0→1 | 成立。FadeIn 无时长，所以出现即满不透明；总缩放 = 内层 × 外层，出现时 1.44，收尾 0.4 × ~1.0 |
| 三角层瞬时出现和消失 | 成立。官方不是三块静态三角，是 `GlitchingTriangles`：容器 0.4×0.16 屏幕居中，每 22 ms 一个随机位置的三角（边长 (rand+0.2)×80，一半只描边），120 ms 线性淡出，加色混合；按此重做 |

## 做法

- `src/screens/menu/introTimeline.ts`：IntroFrame 加连续量 `welcomeSpacing`、`rulesetsSpacing`、`rulesetsOuterScale`、`lazerLogoScale`、`lazerLogoProgress`；`rulesetsScale` 由 0.8/2/4 改成官方的 1/2/4（0.8 是外层容器的）。
- `src/screens/menu/introGlitch.ts`（新）：故障三角的纯模型（22 ms 节拍照官方 `lastGenTime` 写法：首个生成时 lastGen=t+22，下一个要 now>t+44）。
- `src/screens/menu/Intro.svelte`：欢迎字 42 px、字距逐帧；图标行外层/内层两层变换，每个图标 30×30 槽；canvas 加色混合画故障三角；lazer logo 改成 960 见方的自绘 SVG 环（官方 logo 贴图属资源包，不抄），`stroke-dashoffset` 逐笔画出，环外径 500/960，0.4 倍时 200 px = `MAIN_MENU_LOGO_DIAMETER`，与交接给主菜单球的尺寸连续。舞台加 `data-elapsed`（未取整）供采样对回模型。

## 先红 → 改后

- 单测先红：`introTimeline.test.mts` 新增 5 个连续量用例（字距、瞬切、外层缩放、lazer 缩放、描画进度）与改后的离散表，实现前 6 条红（离散表 + 5 个连续量，字段 undefined），实现后 8/8；`introGlitch.test.mts` 2/2。
- e2e 先红：提交 `c20bbec3`（只有 spec，src 是旧实现）远端 `c-ux-intro-119-red-1`：4 failed（旧实现缺 `data-elapsed`/`intro-triangles` 等，且最后一帧离 3000 的判据抓到）。证据 `119/red-remote.log.txt`。
- 改后：远端 60 Hz ×3 共 12/12 绿，两次（`bad0ee66`、`1029739f`）；本机 `--gpu` 4/4（`node tools/local/e2e.mjs c-ux-intro 42620 --gpu tests/119-intro-rhythm.spec.ts`）。
- 判据（`tests/119-intro-rhythm.spec.ts`）：真实时钟 rAF 逐帧采样，每帧渲染值对回 `introFrameAt(el)`（字距误差 < 0.02 px，图标行内层缩放 / 间距精确相等，外层缩放 < 0.001，lazer 缩放相对 < 0.2%，进度 < 0.001）；另验证瞬切（内层只取 1/2/4、间距只取 200/30/10）、三角层第一帧就是满亮度（> 150，非 100 ms 淡入）且 1450 当帧消失、关闭后没有残留像素、logo 出现帧 > 1.3 倍。假时钟三视口（1280×720、1920×1080、1024×768）固定时刻元件级截图（DPR 2），图标行不出视口，收尾环外径换算回 470–510 个单位。
- 模型对官方公式：`introTimeline.test.mts` 里每个值用与源码同形的独立公式算（InQuint = x^5、InQuad = x^2、1.2−0.8·InQuint、1.2−0.2·InQuad）。

### 曲线与时长偏差（改前 / 改后，来源 findings A-13 实测 + 本次采样）

| 项 | 改前（findings 实测） | 改后 |
|---|---|---|
| 欢迎字距 | 恒 8 px | 5→9.95 px（1450 前最后一帧），误差 < 0.02 px |
| 图标行缩放 | 1667–1855 ms 线性 0.99→2、1886–2073 线性 2.3→4，起步 0.8 | 1450/1650/1850 瞬切 1/2/4，外层线性 |
| 间距 | 恒 24 px | 200/30/10 瞬切 |
| lazer logo | 2104 ms 以 0.75 倍淡入放大 350 ms 后静止 | 2080 起 1.44 倍，644 ms 缓缩，InQuint 276 ms 收到 0.4，与模型相对误差 < 0.2% |
| 三角层 | 淡入约 100 ms、淡出约 100 ms，3 块静态三角 | 瞬时开关，22 ms 节拍随机三角，120 ms 线性淡出 |

### 流畅度（页内 rAF 帧间隔，片头全程）

| | p50 | p95 | 最大 | >25 ms 帧数 |
|---|---|---|---|---|
| 改前 远端 60 Hz（`c20bbec3`，`119/samples/before-remote-60hz-old-code.json`） | 16.6 | 17.2 | 74.1 | 2 |
| 改后 远端 60 Hz（`1029739f`，`after-remote-60hz.json`） | 16.7 | 20.3 | 96.6 | 2 |
| 改后 本机 32 Hz（RDP vsync，`after-local-32hz.json`） | 32.7 | 34.8 | 36.6 | 90（vsync 本身 31 ms） |
| 改前 本机 32 Hz（audit A7） | 31.3 | 32.4 | 67.3 | 167 |

**不比改前差这一条没有完全达到**：远端 p95 多 3 ms、最大多 22 ms。新旧两版在同一位置各有一次大卡顿（lazer logo 首次出现后约 120 ms，改前 74 ms、改后 93–96 ms，三次改后运行位置一致，el≈2200）；去掉 `will-change` 不改变它，说明不是图层提升而是 960 见方 SVG 首次绘制的开销比原 220 px 环大。>25 ms 帧数持平（2 对 2）。没有再往下挖（试过的：去 will-change），写在这里交 leader 裁定是否值得开票预热（例如片头开头就挂载一个已画满进度、被 clip 掉的 logo）。

## 视觉三轮

`119/shots/`：`119-before-1280x720-*`（旧实现，假时钟 16 ms 步进，时刻按帧数估，±1 帧）与 `119-after-*`（1280×720 / 1920×1080 / 1024×768 × 12 个时刻）。亲眼看过：
1. 欢迎文字加宽字距、三角随机闪现、不再淡入；图标行 1500（间距 200，图标 30 px 行宽约 620）、1700、1900 三级在三个视口都不出界；lazer 环从顶端顺时针逐笔画出，大环（1280×720 里直径约 650 px）缩进。
2. 版式：1024×768 图标行最宽处 ≈ 604 px，在视口内；环起始 720 px 在 768 高内。
3. 只有 所有者 的眼睛能定的：环的样子（目前是暗底环 + 亮高光环两层、无发光，比旧版的光晕素净）。官方 logo 剪影不可抄，这是自绘的取舍。

## impeccable

`119/impeccable-detect-Intro.json`：`[]`，零发现（静态模式；渲染态未跑 `--cdp`）。

## 回归

- 本机 check：`npm run check` 退出 0（末尾 20 行 `119/check-tail20.txt`；9463 个单测，含新增的片头单测）。
- 受影响的存量 spec 远端 `264fe35f`：`05b-main-menu-routing`、`05e-shared-logo-handoff`、`17e-menu-cursor`、`38h-import-progress`、`41-first-run`、`46f-icon-fonts` 共 74/74 绿（`119/regress-remote.log.txt`）。其后只改了采样读数取整、单测类型、`will-change`，没有再投回归。
- 交互：片头本来就不可跳过（官方无跳过处理），无按键 / 点击响应；连按、Esc 无新增路径。

## 范围外发现

- 官方在 logo_2 时有 `GameWideFlash`（全屏白色加色闪光，1000 ms Out 淡出，`IntroTriangles.cs:` `logo_2` 段 `game.Add(new GameWideFlash())`，类定义在同文件 `GameWideFlash : Box`）。本仓片头结束时没有这一闪（审计 A7 JSON 的 `flash` 字段为 null）。不在 A-13 的列举里，未做。
- 官方 `welcomeText` 的 `Intro/welcome` 语音、`seeya` 与主题曲是资源包采样，本仓按版权边界不做（既有裁定，不是缺陷）。
