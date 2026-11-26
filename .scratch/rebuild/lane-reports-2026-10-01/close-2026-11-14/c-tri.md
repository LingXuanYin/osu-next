# c-tri（234）：三角纹去逐个蒙版

分支 `impl/c-tri`（基于集成分支 `45608af4`，交付前并入 `b913366a`）。证据在 `c-tri/234/`。读数全部来自远端（Linux + RTX 4090 D，DPR 2，1280×720），本机只跑了 234 + 43n。

## 结论（先说坏消息）

1. **票面的 GPU 目标达到了。** 共享 logo 露面后 5 帧内，GPU 主线程忙时中位 114.7 → 81.0 ms，与 231 的「去 clip-path」组同级（同批改前 81.1）；5 帧跨度中位 116.6 → 83.4 ms。
2. **204 结算页 ×40 好转了，但没到「藏 logo」的水平。** 红轮 3/40 → 2/40，暖档里有超 2 帧间隔的轮次 6/80 → 2/80，藏 logo 是 0/40、1/80。logo 在露面时剩下的那份 GPU 工作（81 对 61 ms）主要是频谱环、球、冲击环；231 已经量过，那是次要的一份。
3. **223：三角形层按 leader 裁定单列计数（2026-11-18）。** SVG 三角形是要光栅的内容层：交接期间 24 个三角形各按新比例重光栅约 3 次。改前三角形是纯色层，不光栅，光栅只落在 clip-path 的蒙版上，代价在 GPU 的 render pass。
   - 试过给三角形加 `will-change: transform` 来固定光栅比例，没有用：三角形自己在跑 transform 动画，光栅任务仍是 72 / 48（临时分支 `tmp/c-tri-wc`，没并入）。
   - 裁定：总上限 8 不放宽；三角形层（`svg.shape`）照 `.plane.ramp` 的做法不进总帧数，另设上限：主菜单 → 选歌页 8、结算页 → 选歌页 6。
   - 取值依据：改后读数（远端，223-new、223-wc 与回归批共 11 次）三角形层有光栅的帧是主菜单 3–5（窗口 86–146 帧）、结算页 2–3（窗口 56–59 帧）。「最大值 + 2」是 7 / 5；取裁定的 8 / 6，多留一帧，仍远低于逐帧（窗口帧数）。注释写在 `tests/223-shared-logo-handoff-raster.spec.ts` 的 `MAX_SHAPE_RASTER_FRAMES` 上。
   - **要留意：单列不会让那一次读到 9 的红变绿。** 那次（回归批 `reg-1-m`）三角形有光栅的帧里，同一帧都还有球或冲击环在光栅，没有「只有三角形」的帧，所以去掉三角形层后总帧数仍是 9。那一轮窗口里有 146 帧（其余各次 84–107），球与冲击环的光栅被摊进更多帧，另外还有两次节拍 ripple。改前 5 次是 6–7，改后去掉三角形层是 5–8。多出来的帧在时间线上是 ripple（如 14 ms、706 ms、1346 ms），都与三角纹无关（`runs/raster223.txt`；逐帧时间线见 223 注解的 `timeline`）。所以总上限 8 仍可能偶发红，来源是 ripple 与帧数，不在本票。
   - 单列后的 spec（`37d511db`）远端 223 ×5：10/10 绿（`runs/raster223-final.txt`）。
     - 主菜单 → 选歌页：总帧数 6–8，三角形帧 4；
     - 结算页 → 选歌页：总帧数 2（与改前相同），三角形帧 2。

     同一提交 234 ×3：3/3 绿。
4. **暂停「退出」那条（leader 追加的读数）没变。** 去掉 fixme 跑 ×10，改前、改后都是 10/10 红；r1+r2 里超 2 帧的个数改前 5–8（中位 6），改后 5–8（中位 6）。露面后第 2 个间隔：改前中位 66.6 ms，20 个里有 16 个超 40 ms；改后中位 50 ms，15/20。**这个 50 ms 不是三角纹蒙版造成的**，去掉蒙版后它还在（leader 另开 236）。

## 核对（brief 对当前代码）

- `Triangles.svelte` 改前 `.shape { clip-path: var(--tri-shape) }`，`--tri-shape` 写在层根上：v1 是 `fillPolygon()`，v2 是 `ringPolygon()` 的 evenodd 多边形。说法成立。
- 实际用到 `Triangles` 的有：`MenuLogo`（共享 logo）、`SongSelect` 难度面板、`SkipOverlay`、`GameplayMenu`（暂停 / 失败按钮）、`DrawableRank`（结算页小牌；选歌页的面板也挂它）。
- **票面的使用者列表有误**：brief 列的另外几处不用它：`LeaderboardPanel:931` 和 `LoadingSpinner:32` 写明「不做」；`Intro` 自己用 canvas 画 GlitchTriangles；`App` 里只在注释中出现 `IntroTriangles`。

## 改了什么

- `src/shell/triangles.ts`：`fillPolygon` / `ringPolygon`（clip-path 多边形串）换成 `fillPath` / `ringPath`（SVG 路径数据）。坐标仍是元素盒的百分比，点逐个相同；v2 是外三角加内三角两条子路径。
- `src/shell/Triangles.svelte`：`<i class="shape">` 改成 `<svg class="shape" viewBox="0 0 100 100" preserveAspectRatio="none"><path d=…/></svg>`。
  - 颜色用 `fill`：v2 取 `var(--tri-colour)`，v1 用行内的 `color-mix`，配 `fill-rule: evenodd`；删掉 `--tri-shape`。
  - 颜色仍由 CSS 给，不写进 SVG 字面量，所以无彩色 / tint 规则不变；没有 data URI，也没有二进制文件。
  - 位置、尺寸、上升动画（仍是外层元素的 `transform`，196 合成器守卫 2/2 绿）、层序、上平面的 `mask-image` 渐变、`ClampAxes` 都没动。
  - 不并成一张 SVG：SVG 内部元素的 transform 动画不走合成器。
- `tests/234-triangles-no-per-shape-mask.spec.ts`（选歌页，共享 logo 加难度面板）：
  - 三角纹层里没有任何元素带 `clip-path`；
  - 蒙版只在渐变的上平面上，每层至多一份；
  - 每个三角形用 `isPointInFill` 按盒比例取点：底边中点在填充里，左上、右上两个盒角在填充外，v2 的重心是空的、v1 的是实的。只删 clip-path、不换画法的「修法」会在这一条上红。
- 跟着改的：`tests/43n-triangles.spec.ts` 读三角形颜色从 `backgroundColor` 改为 `fill`（另有 3 处注释）；`src/designTokenUsage.test.mts` 删掉 `--tri-shape`；`triangles.test.mts` 的形状断言改成路径串（点不变）。

## 先红 / 改后

- 先红：远端 `c-tri-red-2`，临时分支 `tmp/c-tri-red` 的 `67012faf`（改前代码加新 spec）。红在两项：`i.shape` 带 clip-path（难度面板 13 个、logo 24 个），以及「没有几何元素」（`c-tri/234/runs/red-2.txt`）。第一次红（`red-1`）是 spec 认错了宿主，已修正，不算数。
- 改后：远端 `c-tri-green-1`，234 1/1、43n 5/5、196 2/2（`runs/green-1.txt`）。
  - 审计注解：难度面板 13 个、logo 24 个，clipped 0，蒙版只有 `span.plane.ramp[plane=top]`，形状全部通过。
  - 同一批里的截图诊断 spec 失败了 5 条：那是旧写法，`locator.screenshot` 等不到元素稳定，与产品无关。
- 本机：`node tools/local/e2e.mjs c-tri 42881 --gpu tests/234-triangles-no-per-shape-mask.spec.ts tests/43n-triangles.spec.ts`，6 passed（`runs/local-e2e.txt`）。
- 单测：`triangles.test.mts` 先红（导入的 `fillPath` 还不存在），改后 19/19。

## 204 结算页 ×40，与「藏 logo」同时段成对（`runs/pair204-*.txt`）

| 提交 | 说明 | 红 | 暖档 80 轮里有超 2 帧间隔的 | 最大间隔前 5（ms） |
| --- | --- | --- | --- | --- |
| `45608af4` | 改前 | 3/40 | 6 | 116.7 100 66.7 50 50 |
| `7a9f6eb9` | 改后 | 2/40 | 2 | 100 66.7 66.6 33.4 33.4 |
| `703d20c0` | 改后，204 setup 里藏掉共享 logo | 0/40 | 1 | 66.6 33.4 33.4 33.4 33.3 |

## GPU 进程读数（231 的读法，`tools/234-gpu-diag.spec.ts.txt`，每变体 ×10，暖档 r1 和 r2 共 20 轮；`runs/gpu-window-*.txt`）

| 代码 | 变体 | GPU 主线程忙（中位 / 最大 ms） | 光栅任务（中位） | 5 帧跨度（中位 / 最大 ms） |
| --- | --- | --- | --- | --- |
| 改前 `7211a1db` | base | 114.7 / 214.6 | 91 | 116.6 / 216.7 |
| 改前 | trinomask（231 去 clip-path） | 81.1 / 113.6 | 29 | 83.4 / 116.6 |
| 改后 `08e5e8e8` | base | **81.0** / 163.8 | 52 | **83.4** / 166.7 |
| 改后 | nl（藏 logo） | 60.9 / 68.3 | 18 | 83.3 / 83.4 |

改后的渲染进程光栅任务多了 23 个（52 对 29），就是 SVG 三角形的录制。GPU 侧没有因此变重：蒙版的 render pass 没了。

## 暂停「退出」（leader 追加；临时分支去掉 fixme，不并入；`runs/pause204-*.txt`）

两边都基于 `45608af4`，没有 224 的改动，同批成对跑。

| 代码 | 红 | r1+r2 超 2 帧的个数（10 次） | 露面后第 2 个间隔（20 个暖档） |
| --- | --- | --- | --- |
| 改前 | 10/10 | 6 6 6 8 5 7 5 6 6 5 | 中位 66.6，超 40 ms 的 16 个 |
| 改后 | 10/10 | 8 5 6 7 6 6 5 7 6 6 | 中位 50，超 40 ms 的 15 个 |

第 2 个间隔从 66 往 50 收了一档，但 50 ms 那一档还在，几乎每遍都有。233 / c-ssraster 看到的「50 ms 残余」不来自三角纹蒙版。

## 视觉对照（`c-tri/234/shots/`）

做法：每个使用者冻住相位后截元件图（三角纹动画全部停在 currentTime 7000 ms，频谱环与节拍冻住），改前、改后各跑一遍，逐像素比（`shots/pixdiff.txt`，脚本 `tools/234-shots-diag.spec.ts.txt`、`tools/pixdiff.mts.txt`）。每处两张：`ctx` 是原样，`iso` 是只留三角纹、底色黑。

| 使用者 | ctx：差 > 16 的像素 / 最大差 | iso：差 > 16 的像素 / 最大差 |
| --- | --- | --- |
| 主菜单 logo | 0.15% / 31 | 3.04% / 104 |
| 选歌页 logo | 2.85% / 26 | 4.62% / 102 |
| 难度面板 | 0.00% / 18 | 0.20% / 24 |
| 暂停按钮 ×3 | 0 / 5–12 | 0.45–0.74% / 88–106 |
| 评级小牌 ×6 | 0 / ≤11 | 0–5.98% / 0–84 |
| 跳过按钮 | 0.52% / 24 | 1.13% / 75 |

- 差值只出现在三角形的边缘（`shots/menu-logo-iso-diff.png`）。
- 放大看（`shots/zoom-logo.png`、`zoom-pause.png` 与 `tools/crop.mts.txt` 的扫描线）：环宽完全相同，边缘整体错开 0.3–0.5 个设备像素（0.15–0.25 CSS px）。这是 SVG 内容光栅与 clip-path 蒙版的抗锯齿、亚像素落点不同，不是几何变了。
- 亲眼看了改后各处的原样截图（logo ×2、难度面板、暂停按钮、评级小牌、跳过按钮）：与改前看不出差别。

三轮：
1. 截原样图看观感；
2. iso 加差值图，定位到边缘；
3. 放大加扫描线确认是错位不是变粗，并重截跳过按钮（第一次截图时按钮闲置淡出了，读数作废）。

## 回归（远端，`runs/gate-*.txt`）

| 批 | 提交 | 结果 |
| --- | --- | --- |
| reg-1-m（223、43j、05b-r11 ×2、05e、05d ×2、155、224） | `d8305956`（已并入集成分支） | 31 passed，1 failed：223 主菜单 → 选歌页 `rasterFrames 9 > 8`（结论 3） |
| 223 ×5 | `d8305956` 对 `b913366a` | 10/10 对 10/10 绿；读数见 `runs/raster223.txt` |
| 223 ×5（三角形层单列后） / 234 ×3 | `37d511db` | 10/10、3/3 绿（`runs/gate-223-final.txt`、`gate-234-final.txt`） |
| reg-2（117、05f、22h4-flashlight、43v、46g、46e、22h4-silver、43p、46j） | `7a9f6eb9` | 107 passed，2 skipped |
| reg-3-m（21b-1、21e、16c、gameplay-pause-fail、46a、186、139、40、43n） | `d8305956` | 95 passed |
| reg-4-m（234、196、204、121、16d） | `d8305956` | 25 passed，1 skipped（204 暂停用例的 fixme） |

## 门禁

- `npm run check`：223 改动后（`37d511db`，含集成分支 `cc9cfef3`）退出 0，9826/9826（`c-tri/234/check-tail.txt`）。
- impeccable `detect --json src/shell/Triangles.svelte`：`[]`（`c-tri/234/impeccable.json`）。

## 临时分支（都不并入）

| 分支 | 用途 |
| --- | --- |
| `tmp/c-tri-red` | 先红；改前截图 |
| `tmp/c-tri-new` | 改后截图 |
| `tmp/c-tri-nl` | 204 藏 logo |
| `tmp/c-tri-diag-old` / `-new` | GPU 诊断，加 204 暂停用例去 fixme |
| `tmp/c-tri-wc` | will-change 试验 |

原始 trace 与 artifacts 在 `<repo>/<gate-dir>/c-tri-*-art/`，没有入库。

---

# c-tri（196）：三角纹「不走合成器」的核对

分支 `impl/c-tri`。**票面前提核对不成立，没有改产品代码**，只加了一条守卫 spec `tests/196-triangles-compositor.spec.ts`（2 条用例）。

## 结论

票面的说法：`Triangles.svelte` 的 CSS 动画不是合成器动画；177 的 trace 里 13 条动画 2 s 约 1586 次样式失效，所以要改成「只动 transform / opacity 的合成器动画」。核对结果：

1. **动画已经是合成器动画。** 关键帧只有 `transform: translateY()`。trace 里选歌页每条三角纹动画（37 条）的 `Animation` 事件 `compositeFailed` 全是 0（guard 用例远端 ×3：6547 个事件，非 0 个数 0）。
2. **「样式失效」这个数不是合成失败的症状，是 Chromium 对每条在跑动画的固有记账：主线程有帧时，每条在跑的动画每帧记一次 `Animation` 失效。**
   - 孤立页面里放 12 条同款动画（`c-tri-196-diag6`，远端）：无主线程帧时 2 s 内失效 **0** 次；同一页面加一个每帧改文字的 rAF，失效 **1170–1183** 次（12 条 × 约 90 帧）。
   - 写法全部一样（`diag6` / `diag6b`）：关键帧写 `var()` 或字面量、有无 `clip-path`、有无 `mask-image`、`will-change: transform`、CSS 动画或 WAAPI `element.animate()`、`infinite` 或 1000000 次循环，读数都是 1183。
   - 把动画暂停则降为 0（`diag5` 的 `allPaused`）。
   - 选歌页上，选中后的 13 条（难度面板）= 1170–1183 / 1.5 s，正好每帧每条一次；主菜单球那层 24 条 = 2278–2370 / 1.5 s，同样是 24 × 约 90 帧，外加节拍里写 `playbackRate`。
3. **所以没有「只动 transform」之外还能再改的写法。** 我试过两种改法，都没有改变读数，已撤销：
   - 关键帧与 `animation-duration / -delay` 全部字面量，起点与行程改成靠几何（外层 `top:100%`、高 = 三角形高 + 层高、`translateY(-100%)`）：远端读数与旧代码逐项相同。旧代码 `diag5-old`：row-tri 1183、logo-tri 2370；新代码 `diag5`：row-tri 1170–1183（`diag5` 是改后的第一次读数，`diag5b` 是再加上 MenuLogo 缓存之后）。
   - `MenuLogo.setMotion` 里每帧 `getAnimations()` 改成缓存动画对象：row-tri 仍是 1183，logo-tri 2320。
   - 原先猜测「var() 让 Chromium 每帧重新求值关键帧」或「`getAnimations()` 把整份文档的动画都失效一遍」都被这些读数否定。
4. **实际成本很小。** 选歌页在场，三角纹动画在跑与暂停，各录 3 s、两轮（`c-tri-196-diag7`，远端）：`UpdateLayoutTree` 总时长 171.6 / 114.8 ms（在跑）对 84.0 / 92.0 ms（暂停），差 22–88 ms / 3 s，约 1–3% 的主线程；`UpdateLayoutTree` 次数 375 / 376 两边相同（这些失效记账没有额外引出整树重算）；Paint、Layout、Layerize、Commit 无差别。选歌页主线程的忙碌不在三角纹。

## 按票面验收条逐条

- 「先红：2 s 内三角纹子树样式失效 > 0 红，改后 ≈ 0」：**无法达成，且这条判据本身是错的**——任何在跑的 CSS / WAAPI 动画在有主线程帧的页面里都 > 0，只有暂停才 = 0（上面 2）。要做到 ≈ 0 只能不动画（暂停，177 已在挂起期间做了）或不用 DOM 动画。
- 「运动观感照官方」：没改运动，官方 `Triangles.cs:126-165`（`Update`：每帧 `Position.Y -= elapsed × velocity × 50 / (DrawHeight × TriangleScale) × max(0.5, scale)`，越过顶边重生）与 `triangles.ts` 的折算保持不变。
- 「截图三轮」：没有可见改动，没有截图；旧 / 新（已撤销的几何改法）的定帧对照截图脚本跑过（`tests/196-shots.tmp.spec.ts`，临时分支），因改法撤销，未作为证据使用。
- 票面写的「恢复门」没有三角纹（`ResumeGate.svelte` 不用 `Triangles`）；用到 `Triangles` 的是：难度面板（`SongSelect.svelte`）、主菜单球（`MenuLogo.svelte`）、暂停 / 失败层按钮（`GameplayMenu.svelte`）、跳过按钮（`SkipOverlay.svelte`）、评级小牌（`DrawableRank.svelte`）。

## 加了什么

`tests/196-triangles-compositor.spec.ts`（守卫，保护它真正能保护的东西：三角纹动画不会因为以后改了写法而退出合成器）：

1. 选歌页在场：暂停三角纹以外的动画后录 1.5 s trace，`Animation` 事件的 `compositeFailed` 必须全是 0，且读得到至少 37 条。
2. 判据抓得到真问题：往页面里注入 `@keyframes { margin-top }` 并把 `.shape` 的 `animation-name` 换成它，同一读法必须读到非 0。

远端（`c-tri-196-guard`，提交 `7cf6a687`，RTX 4090 D）×3：**6 passed**。读数：用例 1 events 2164–2193、nonZero 0；用例 2 events 1377–1425、nonZero 1368–1416。

## 回归与门禁

- 受影响面：产品代码没改，没有存量 spec 受影响。（撤销前的几何改法跑过 43n、117、177、129、46g、43v、22h4、46j 共 58 passed，`gate/c-tri-196-reg.log`，那是被撤销的改法，仅作留档。）
- `npm run check`：见末尾。
- impeccable：没有改 `.svelte` / CSS。

## 证据

- `c-tri/gate/`：远端日志。`diag5`、`diag5b`、`diag5-old`（row-tri / logo-tri 读数）、`diag6`、`diag6b`（孤立页面各写法）、`diag7`（成本）、`guard`、`green`（几何改法的 196 旧 spec，读数 4685 / 2 s 不为 0，证明改法无效）、`reg`；`local-red2-old-spec.log`（本机 32 Hz 下旧代码、旧判据：2733）。
- `c-tri/diag/`：三份诊断 spec 副本（`.txt`），临时分支 `tmp/c-tri-*` 不并入。

## 旁支

- 票面 196 应关闭 / 重写：前提不成立（见上）。若仍要降这笔记账，唯一的办法是少跑动画：例如离屏（滚出视口）的难度面板三角纹暂停，或把三角纹整层换成 OffscreenCanvas worker 驱动。成本只有约 1–3% 主线程，我不建议做。
- 177 / 129 报告里「选歌页子树样式失效 1586 / 2 s」这一读数不能当成本指标：它与动画是否在合成器上无关，只与「在跑的动画条数 × 帧数」成正比。
- 主菜单球 `MenuLogo.svelte:120-122`：节拍期间速度每帧变，每帧给 24 条动画写 `playbackRate`。官方 `OsuLogo.cs` 的三角纹速度随节拍变（`Velocity`），所以语义对；若要省，可以让 `playbackRate` 以更低频率写（例如量化到 0.05 一档），这是外观取舍，没动。

## check（末尾 20 行见 `c-tri/check-tail.txt`）

`npm run check` 退出 0，9781 / 9781。

# c-tri（285）：三角纹与 logo 频谱环各一个绘制面

分支 `impl/c-tri`（基于集成分支 `a8fd9b47`；最终合并提交 `a6e0b588`）。证据在 `c-tri/285/`：远端读数在 `runs/`（逐条注解汇总在 `readings.txt`），截图在 `shots/`。远端环境：Linux + RTX 4090 D，DPR 1.5，1280×720。

## 结论（先说坏消息）

1. **视觉上有一处看得出的变化：主菜单球上的三角纹，上半部变淡了。** 我判断新的样子才对，旧的偏了：
   - 官方 `OsuLogo.cs:193-202` 给三角纹的颜色是整层竖直渐变 `#ff66ab → #b6346f`。`TrianglesV2.cs:279` 按每个三角形在层里的位置取色（`DrawColourInfo.Colour.Interpolate(triangleQuad)`），所以三角形动、渐变不动。
   - 同一处球的底色是 `#ff66ab → #cc5289`。两条渐变的上端是同一种颜色，所以照官方画，球顶的三角纹几乎看不见，越往下越深。
   - 新画法在画布上用整层的 `createLinearGradient` 填充，画出来就是这样（`shots/r2-logo-after.png`）。
   - 旧画法（`shots/r2-logo-before.png`）在球顶也是深色线，而且每个三角形都是顶角浅、底边深，看上去是蒙版按单个三角形算了。旧写法用两个平面叠出渐变，上平面带 `mask-image`，每个三角形各自成一个合成层。这一点是从截图推出来的，没有单独量。
   - 环宽两边是同一份几何（`ringPath`，Thickness 0.009 × 高）。旧图的线看起来更粗，也是同一个原因：下平面的深色从边缘透出来。
2. **判据 B 换成了结构性计数（leader 复核要求）。** 主判据是：环在动的 2 s 里，频谱环子树上的样式 / 布局失效记录数 ≤ 10。
   - 改前远端每次都是 1210 条，落在 5 个 `path` 上；改后每次都是 0。
   - 毫秒份额只当宽上限，定为 240 ms / 2 s。
   - 第一版的毫秒判据（上限先定 40、后放宽到 120）是两组中位数相减，本身抖约 ±50，会偶发红，已经不用作主判据。
3. **263 的 `::before` 留着，没撤。**
   - 撤掉后远端 ×5：4 绿 1 红，比值 0.82 / 0.828 / 0.842 / 0.795 / 0.875，门槛 0.80。
   - 保留时同一份 spec ×5 全绿，比值 1 / 1 / 1 / 1 / 0.984。
   - 三角纹改成画布后，撤掉 `::before` 时的比值从 c-perf2 的 0.60–0.74 升到了 0.80 上下，但还不能稳定过线。按 brief 的规则，红了就保留，读数记在这里。
4. **主菜单的主线程总忙时也降了，不只频谱环那一份。** 同一个 spec 的「冻住」组（三角纹照跑、频谱环停）改前 651–699 ms / 2 s，改后 442–555。原因是 logo 三角纹不再是 24 条 CSS 动画、每帧记样式失效（277 读到的那份）。

## 核对（brief 对当前代码）

- 用到 `Triangles` 的地方与 234 节列的一致：`MenuLogo`、`SongSelect` 难度面板、`SkipOverlay`、`GameplayMenu`（暂停 / 失败按钮）、`DrawableRank`。另有 `BootPrecompile`：启动期预编译用的副本里也挂了一份。
- 频谱环改前每帧重建 5 条 SVG `path` 的 `d`（`.logo-visualiser-round`），brief 的说法成立。

## 改了什么

### 三角纹

- `src/shell/trianglesPainter.ts`（新）是三角纹的画布绘制器。每个实例一个 `<canvas>`，全站一条逐帧循环。
- 颜色在 `frameReads` 的读取段解析：读两个 `display:none` 探针 span 的 `color` 计算值，`var()`、`color-mix()` 和相对颜色都能解析，不在每帧强制算样式。
- 取色截到 0–1，与官方 `Color4Extensions.Multiply` 的 `Math.Min(1, …)` 一致。不截的话，评级小牌 `rgb(from … calc(r * 1.1) …)` 的计算值会落在色域外。
- 只画看得见、并且变了的实例：
  - 尺寸由共享的 `ResizeObserver`（`device-pixel-content-box`）给出。
  - 离屏和 `display:none` 的实例由共享的 `IntersectionObserver` 跳过。
  - `visibility` 不是 `visible` 的实例清空一次，之后不再画。
  - 时钟停着、尺寸和颜色都没变时不重画。
- v1：每个三角形按 shade 在 ColourDark 与 ColourLight 之间取色。
- v2：外三角加内三角，evenodd 填充，颜色是整层的竖直渐变。两端都不透明、或下端透明时，渐变用两点；其余情况用 9 点折线逼近。
- `src/shell/Triangles.svelte`：props 和 `data-*` 不变，层里换成一个画布加两个颜色探针。
  - 时钟是 `canvas.animate([], { duration: 1000, iterations: Infinity })`，一条不带关键帧的动画。这样三样照旧有效：SongSelect 挂起时的暂停、MenuLogo `setMotion` 改的 `playbackRate`、测试把 `currentTime` 拨回 0 的做法。
  - ClampAxes Y 时画布左右各多出 `padUnits` 个单位，横向溢出仍交给父级裁剪。
  - 测试读数挂在根元素的 `__owTriangles()` 上。
- `src/shell/triangles.ts` 新增两个函数，单测先红后绿：
  - `triangleTopAt`：某一时刻三角形的顶边，与原 CSS 动画的位置逐点相同。
  - `ringInset`：内三角相对外三角的缩放比例，v2 环的内边从它算出。

### 频谱环

- `src/screens/menu/LogoVisualiser.svelte` 改成一个画布，每帧只更新振幅再画。
  - 5 轮各转 72° × j，白色、不透明度 0.2，用 `lighter` 相加。元素上的 `mix-blend-mode: plus-lighter` 保留。
  - 每根条只描中线：线宽 = 条宽，平头端。平头描边的轮廓就是 46b 的那个矩形（`traceVisualiserRound`），单测与 46b 的 `d` 逐角对拍。`__owVisualiserRound()` 留给 46b / 05b 读数用。
  - 为什么用描中线：第一版填充四边形，远端份额 149–190。本机基准在同一页面里交替跑各画法（`runs/bench-canvas.json`，ms / 2 s）：

    | 画法 | 主线程忙时 |
    | --- | --- |
    | 不画 | 17–19 |
    | 填充四边形 | 55–59 |
    | 描中线 | 32–34 |
    | 离屏贴图 | 50–60 |

- `src/boot/BootPrecompile.svelte`：频谱环副本跟着改成画布，画法相同。
- `MenuLogo.svelte`：改了频谱环元素的选择器和注释。

### 跟着改的 spec

- `43n-triangles`：颜色从 `__owTriangles` 读，形状从画布像素读，动画读时钟。
- `234`：判据换成「没有蒙版、每层一个画布、在画布像素上取点验形状」。
- `196`：三角纹子树里只有不带关键帧的时钟；trace 的失效追踪里，落在画布上、原因为 `Animation` 的样式失效为 0。拔线臂两种读数都要读到。
- `05b-menu-kiai-visualiser`、`05b-r11-d28-arms`、`helpers/visualiserBars46b`：改成读画布。
- `223`、`73`、`43n-songselect-panel-motion`：只改注释。

### 修复轮（`reg-1` 的两条红）

- **234**：原先要求整个三角形落在层里，但三角形比层大是常态：logo 260 / 460，难度面板 90 / 39，远端一个都没量到。
  - 改成逐个取样点：点要在层里，并离别的三角形 ≥ 2 px。停住的时钟拨到 12 个时刻各量一遍。
  - 本机量到 26 个。把 v2 改成实心填充时，8 个时刻读出重心有墨。
- **43n 评级小牌**：ColourLight 高出 9–13。产品侧的修法就是上面的取色截断。

## 先红 / 改后（`tests/285-triangles-visualiser-surfaces.spec.ts`，DPR 1.5，Playwright trace 关）

### 判据的读法

- **A**：选歌页静置（合成重库）时，用 CDP `LayerTree` 读层树，每层按 `backendNodeId` 归到元素，数落在三角纹层里的合成层；要求每个三角纹实例至多一层。
- **B**（主判据，结构性）：主菜单宽带噪声在播。取环在动的第一个 2 s 窗口，trace 开 `disabled-by-default-devtools.timeline.invalidationTracking`，数落在频谱环子树（`.logo-visualiser` 及其后代）上的失效记录。
  - 计入的事件：`StyleRecalcInvalidationTracking`、`StyleInvalidatorInvalidationTracking`、`LayoutInvalidationTracking`。
  - 每条记录按 `nodeId` 用 CDP 归到元素，与 177 / 284 同一读法；产品代码里没有加打点。
  - 不计根元素上原因为「Inline CSS style declaration was mutated」的那一类。那是 `MenuLogo` 逐帧写的 transform / 不透明度，改前改后都有，冻住环时也有（远端约 120 / 2 s）。
  - spec 另外断言这一类读数 > 0，用来自检失效追踪和归因在工作。
  - 上限 10，留给偶发的尺寸变化（画布换 backing store 时会写 `width` / `height` 属性）。
- **B 宽上限**：同一段 trace 里，先量 3 个 2 s 窗口（环在动），再用 `__owVisualiserFreeze` 冻住环量 3 个窗口，主线程忙时中位数之差 ≤ 240 ms。
  - 240 是改前最小读数 352 的七成。这里的读数与 spec 用的是同一套 trace 分类，含失效追踪。
  - 先定过 200（按第一版 301 的三分之二），但远端改后读到过 184，离 200 太近，所以改按同一套分类的改前读数取。只用来兜底。
- **本机诊断**（`runs/local-inval-before.json` / `-after.json`，脚本 `runs/inval285.mjs.txt`）：
  - 改前，环在动的 2 s 里：`path.logo-visualiser-round` 上 325 条 `Attribute` 样式失效、325 条 `SVG resource invalidated` 布局失效，另有根元素行内样式 65 条。冻住后只剩根元素行内样式 64 条。
  - 改后：环在动、冻住两种状态下都只有根元素行内样式（63 / 64 条）。

### 读数

| 判据 | 改前产品代码 + 新判据 `f3879e31`（`redB-1` ×3） | 改后 `47f877fe`（`greenB-1` ×3） | 并入 `<pruned>` 后 `9736aaff`（×3） | 最终 `ea8af8b8`（`greenB-2` ×3） |
| --- | --- | --- | --- | --- |
| A：三角纹层上的合成层数 / 实例数 | 41 / 2、86 / 5、56 / 3（`svg.shape`、`span.plane`），红 | 7 / 7、7 / 7、2 / 2，绿 | 9 / 9、7 / 7、5 / 5，绿 | 3 / 3、2 / 2、9 / 9，绿 |
| B：频谱环子树失效记录（2 s） | 1210、1210、1210（5 个 `path`，各一半 `Attribute`、一半 `SVG resource invalidated`），红 | 0、0、0，绿 | 0、0、0，绿 | 0、0、0，绿 |
| B 宽上限：主线程份额（ms / 2 s） | 440.3、405.6、352.4（超 240） | 102.8、85.3、97.9 | 25.5、96.3、183.7 | 52.6、97.5、85.9 |

根元素行内样式（不计入，自检用）在改后每次都读到 120–121 条。

- `f3879e31` 是临时提交：在并入后的树上，把 285 改过的产品文件放回 `a8fd9b47`，删掉 `trianglesPainter.ts`，只留新 spec。放在分支 `tmp/c-tri-285-redB`，不并入。之所以不用原先的红提交 `055ef759`，是因为现在远端的 GPU 探针要读 `tools/local/chromium-gpu-args.mjs`，那个提交里还没有这个文件。
- 这一轮宽上限的读数比上一版高（改后 25–184，上一版 28–87），因为 trace 多开了失效追踪，而且两组中位数相减本身抖得大。宽上限 240 只兜底，结构性的主判据不受这种抖动影响。
- 汇总在 `runs/readings-B-structural.txt`。

### 第一版判据（毫秒份额为主，已改；留档）

| 判据 | 改前 `055ef759`（`red-1` ×3） | 中间版 `b488a090`（填充，`green-1` ×3） | `7d7ff830` / `1e6b6b1a`（`green-2` / `green-3` 各 ×3） |
| --- | --- | --- | --- |
| A | 86 / 5、41 / 2、146 / 9，红 | 5 / 5、5 / 5、2 / 2，绿 | 5 / 5、7 / 7、2 / 2；5 / 5、9 / 9、7 / 7，绿 |
| B（ms / 2 s） | 337.2、307.1、301.3，红 | 162.7、189.5、149.4 | 47.0、48.9、28.1；32.4、58.3、71.2 |

- 当时的上限是 40，`green-2` 里两次（47.0、48.9）红；放宽到 120 后，`green-3` 和 `f868c0c8` ×5（80.3、55.8、87.4、64.2、81.1）全绿。
- 离上限只剩 33，所以按 leader 要求改成了上面的结构性判据。逐条读数在 `runs/readings.txt`。

## 视觉三轮（DPR 2；`shots/`，脚本是 `shot285*.mjs.txt`；旧图取自 `a8fd9b47` 的构建）

1. **第一轮（`b488a090`）：选歌页难度面板与右下 logo、主菜单大 logo（宽带噪声在播）。**
   - 难度面板的三角纹是同色相细环，上 0.25 下透明，与旧图同一观感（`r1-songselect-after.png`）。
   - 频谱环的条形与 5 轮叠加的灰度与旧图相同（`r2-logo-fill.png` 对 `r2-logo-before.png`）。
   - logo 三角纹上半部变淡，查明的原因见结论 1。
2. **第二轮（`1e6b6b1a`，频谱环改描中线后）：同一组画面。**
   - 频谱环条宽、条长、明暗与填充版一致（`r2-logo-after.png`）。
   - 选歌页右下小 logo 的三角纹与大 logo 一样上淡下深（`r1-logo-after.png` 对 `r1-logo-before.png`）。
3. **第三轮：暂停层按钮（v1，TriangleScale 4，ClampAxes Y，反向斜切）。**
   - 新旧两张（`r3-pause-after.png` / `r3-pause-before.png`）的布局、深浅、斜切边界的裁剪一致，只有三角形位置因截图时刻不同而不同。

impeccable `detect --json`：`Triangles.svelte`、`LogoVisualiser.svelte`、`MenuLogo.svelte`、`BootPrecompile.svelte` 全部 `[]`（`impeccable.txt`）。`SongSelect.svelte` 没改。

## 263 `::before` 复核（`runs/gate-eval263-1.txt`、`runs/gate-final263-2.txt`）

| 提交 | `::before` | 263 ×5 | 滚轮期帧数 ÷ 静置帧数（门槛 0.80） |
| --- | --- | --- | --- |
| `987e7ad8`（临时提交，删掉 `.ss-group-header::before, .ss-set::before, .ss-row::before` 规则；分支 `c-tri-eval-263`，不并入） | 撤 | 4/5 | 0.82、0.828、0.842、0.795（红）、0.875 |
| `1e6b6b1a` | 留 | 5/5 | 1、1、1、1、0.984 |

结论：保留。

## 回归

### 交付前并入 `<pruned>`（`a6e0b588`）

- 295 只改了回放、过渡屏、游玩屏，以及 `tests/helpers/loader16b.ts`、`watch27.ts`，没有碰本票的文件。
- 回归清单里用到这些 helper 或界面的 6 份（43i、43m、43n、43q、43s、43y）加 285，远端各跑 1 次：88/88 绿（`runs/gate-post295.txt`）。
- `npm run check` 退出 0：9590 项，9589 过、1 跳过。

### 并入 `<pruned>` 之后（`9736aaff`）

- 285 ×3（`9736aaff`）与 285 ×3（最终 `ea8af8b8`）：都是 6/6 绿，读数见「先红 / 改后」。`ea8af8b8` 相对 `9736aaff` 只改了 B 的宽上限常量。
- 263 ×5（`runs/gate-final263-4.txt`）：5/5 绿，比值 0.975、0.984、1、1、1。
- 本机，`9736aaff` 上跑 `node tools/local/e2e.mjs c-tri 42874 --gpu`，覆盖 285、234、43n-triangles、196、05b-menu-kiai-visualiser、267、223：30 passed（`runs/local-e2e.txt`）。

### 并入 `9c71c7bb` 之后（`47f877fe`）

- 回归 44 项（`runs/gate-final-reg-3.txt`）：473 过、1 红。
  - 红的是 `43n-triangles.spec.ts:393`（评级小牌）：6 个小牌里有 5 个读到空画布。
  - 原因在 spec：结算页的小牌刚挂上就读。画布要等尺寸观察回调、交叉观察回调和下一帧之后才画第一帧，读早了就是空的。同一条在 `1e6b6b1a` 的回归和本机都是绿的。
  - 改法（`<pruned>`）：43n 读层之前先等每层画出第一帧，最多等 5 s。真画不出来的，仍由 `expectPainting` 报红。远端 43n ×5（`<pruned>`，`runs/gate-43n5-1.txt`）：25/25 绿。
  - 43m 的 TR17、TR20 这一轮是绿的。260 这一轮也是绿的。
- 263 ×5（`runs/gate-final263-3.txt`）：5/5 绿，比值 1、1、0.983、1.008、1。
- 本机，`47f877fe` 上跑同一组 spec：30 passed。改 43n 之后又在本机单跑 43n：5 passed。

### 上一轮（并入 `<pruned>` 前后）

- `reg-1`（`b488a090`，13 个 spec，51 项）：红 2 条，即 234 量不到三角形、43n 评级小牌取色没截断，都已修好（`runs/gate-reg-1.txt`）。
- **260 成对对照**（`runs/gate-r260-base.txt`、`runs/gate-r260-head.txt`）：260:243 ×5，两个提交在同一时段各投一次。
  - 集成分支 `<pruned>`（不含本票）：4/5 绿。
  - 本票 `f868c0c8`：4/5 绿。
  - 第二次打开的片头时刻中位数（预编过的 / 从来不预编的，ms）：base 是 1075/1219、1132/1093、1062/1381、1151/1278、1301/1144（红）；head 是 1324/1274、1099/1034、1205/1069、1310/1086（红）、1129/1355。
  - 同一组内的抖动约 ±150，与容差 150 同一量级。片头挂上的时刻早于三角纹和频谱环第一次画，本票的改动碰不到它。
  - 结论：这是集成分支上已有的偶发红，不在本票范围，记进旁支。
- 收尾提交 `f868c0c8`，263 ×5 + 285 ×5：15/15 绿（`runs/gate-final-head-1.txt`）：263 的比值 0.984、1、1、1、0.983；285 A 每层一个画布，B 读 80.3、55.8、87.4、64.2、81.1。
- 本机：`6e469046`（并入 `<pruned>` 之后）上跑 `node tools/local/e2e.mjs c-tri 42874 --gpu`，覆盖 285、234、43n-triangles、196、05b-menu-kiai-visualiser、267、223，30 passed。

## 旁支

下面两条已由 leader 开票（304、305），删临时分支 `c-tri-eval-263` 也由 leader 处理。另有一个临时分支 `tmp/c-tri-285-redB`（先红用，不并入），可以一起删。

- 频谱环画布的半边长按 `diameter × (0.5 + BAR_RATIO)` 取（`LogoVisualiser.svelte:111` 的 `EXTENT`），振幅大于 1 的条会被画布边裁掉。
  - 改前的 SVG 是 `overflow: visible`，不裁。
  - 官方 `LogoVisualisation.cs:104-117` 把各来源的振幅相加，没有钳到 1。本仓的振幅会不会超过 1，我没有核实。
  - 改前改后的 05b / 267 读数都没有碰到这种情况。
- `260-boot-precompile.spec.ts:243`（普通 profile 第二次打开、片头时刻成对比）在集成分支 `<pruned>` 上 ×5 红 1 次，本票提交也是 ×5 红 1 次。
  - 两组读数本身的抖动约 ±150，与 `PAIRED_TOLERANCE_MS = 150`（`tests/260-boot-precompile.spec.ts:36`）同一量级。
  - 要稳，可以增加对数，或改为每对之差的中位数与 0 比。这条归 260 的 owner。
