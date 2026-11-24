# c-meter342：误差条判定线改成一张画布绘制

结论：判定线改成每侧一张 canvas、每帧 JS 绘制后，游玩中不再有每条线一个 DOM 元素。曲线、截图、性能三项都过了验收线。一项回归没有闭合：327 C（稳态游玩时悬停检测不每帧扫描动画）偶发红，原因在测试窗口的时机，不在画布。是否改它的前提，要 leader 定（见「谁来定」）。

## 核对

- A（红测）：`tests/342-hit-error-canvas.spec.ts:240`，「A. 游玩中判定线不产生每条一个的 DOM 元素，线在模型里照常有」。DOM 基线上红（误差条里有 `hit-error-line` 元素），画布上绿，模型里的线数照常大于 0。
- B（曲线，DPR 2）：`:257`，「B. 一条线的宽度与透明度：rAF 逐帧采样，与 CSS 同一组关键帧在同一时刻的值一致」。取 204 个强透明度点（α ≥ 0.2）。画布与改前的逐点差：墨量最大差 0.0858（容差 0.12），透明度最大差 0.0035，强点上的缩放最大差 0.0041（后两项容差 0.01）。改前的参照曲线是浏览器对 var() 关键帧的实际取值，即线性（见旁支 2）。
- C1 / C2（截图，DPR 2，元件级）：`:321` 稀疏谱的「刚出现、中段、即将消失」三个时刻；`:336` 密集谱的「堆叠时刻（屏上攒满 51 条）」。左右两侧，改前改后共 16 张（`c-meter342/`），放大三倍的对照在 `c-meter342/zoom/`。16 张全部并排看过：结构、颜色、圆角、淡入淡出、加色叠加都一致。两边的线落在不同的瞬间，所以位置有差，是取样时刻不同，画法没有差。
- 性能（mania 7K，五段，第 D 段 60 Hz 密集；3 轮 × 2 变体；改前改后各一对，带 CDP 主线程忙碌时间）：
  - 主线程忙碌（CDP `TaskDuration` 占墙钟，同一测量窗口前后各读一次）：DOM 基线 69.5%，隐藏误差条 55.7%，降 19.8%。诊断给的是 −19% 到 −26%，落在里面。canvas 57.2%，隐藏误差条 52.4%。也就是说，误差条自身的主线程成本：DOM 13.7 个点，canvas 4.8 个点。
  - 丢帧（整体）：DOM 1.34%，canvas 0.17%；隐藏误差条的对照 0.08% 与 0.21%。第 D 段（60 Hz）：DOM 2.46%，canvas 0.11%；对照 0.06% 与 0.17%。canvas 的丢帧已经落在对照水平。
  - 分项（占墙钟）：样式计算 DOM 9.2% → canvas 4.1%；脚本 29.7% → 29.3%；布局 3.0% → 3.7%（canvas 多约 0.7 个点，原因未查明，见旁支 6）。
  - rAF 回调里的 JS 时间：canvas 比 DOM 多约 0.16 ms 每帧，即画线本身的成本。
  - 诊断的「隐藏误差线丢帧比 0.48% → 0.09%」：方向一致，隐藏后丢帧几乎清零。幅度不同：我们的 DOM 基线在 60 Hz 段是 1.2%–2.5%，高于诊断的 0.48%。两对之间这个量散布很大，不宜拿来对幅度。
  - 只跑了一对主线程忙碌（每对约 7 分钟）。要更紧的数，多跑几对即可。
- 327 C（`tests/327-seek-catchup-hud.spec.ts:127`）：偶发红。canvas 34 次里红 3 次，DOM 27 次里红 0 次；超几何双侧 p 约 0.25，两边差异不显著。失败那次在前 40 次调用里录到的在动动画：误差条自己的入场动画 `meter-grow`（transform，800 ms，`src/screens/hud/HitErrorMeter.svelte:230`）和 `marker-scale`（scale，1000 ms，`:307`），设置页导航指示条的 height 过渡，song-select 的退场位移。DOM 那边的同一窗口里，这些入场动画也出现。canvas 的代码里没有 `animate()` 调用，没有新增动画。机制是：测试在自动游玩开始后等 1.5 秒，再量 2 秒；入场动画有时正好压在窗口里。悬停监测把 transform、translate、scale 当成在动（`src/shell/hoverWatch.ts:29` 的 PAINT_ONLY_PROPS 不含这几个，宁多报不漏报），于是每帧调一次 `getAnimations`，超过阈值就红。阈值没动，327 文件没动。
- 回归：指名的五个文件（07b、39i、127、327 HUD、327 perf）共 40 个用例，39 过，1 个红即上面的 327 C（reg1）。HUD 相关 13 个文件共 49 个用例，全过（reg2）。342 自己的用例，canvas 4/4 过（s7）；DOM 基线上 A 红、其余 3 过，是预期。
- `npm run check`：c95d18ff7 上 exit 0。unit 9840 个，9839 过，0 失败，1 个跳过（8b3142fc 上的检查也是跳过 1 个）；tools 9/9；svelte-check 0 错误、0 警告。
- 设计检测（impeccable detect）：`src/screens/hud/HitErrorMeter.svelte` 0 条（`impeccable-detect-final.json` 为空列表）。

## 改动

- `src/screens/hud/HitErrorMeter.svelte`：每侧一张 canvas（`hud-hit-error-<side>-canvas`），`mix-blend-mode: plus-lighter`；画布内 `globalCompositeOperation = 'lighter'`。每帧按线的年龄算 scaleX 与 alpha，画圆角矩形，半径为半个线宽。画布像素尺寸 `ceil(css × dpr)`，线宽按 `css × dpr` 个设备像素。逐行 `span` 和三组 CSS 关键帧删掉；入场动画和 `marker-scale` 保留。
- `src/screens/hud/hitErrorLineCurves.ts`（新）与 `hitErrorLineCurves.test.mts`：线性曲线，与改前浏览器的实际取值一致。
- `src/screens/hud/hitErrorLinesHook.ts`、`tests/helpers/hitErrorLines.ts`、`tests/07b-hud-argon.spec.ts`：测试改读 `window.__owHitErrorLines()`（组件把模型里的线登记给它），不读 DOM 元素。
- `tests/342-hit-error-canvas.spec.ts`（新）、`tests/342-hit-error-perf.spec.ts`（新；c95d18ff7 加了 CDP 忙碌时间）。
- 提交（按顺序）：7eeb67740、2f127430、0de836b1、d99148af、7262e3f4、463dfe36、8965c7a01、1759e100、8b3142fc9（合并 lanes 至 b5ba6fd19）、c95d18ff7。

## 验证

- 远端跑（工作机不起浏览器）。批次、代码版本与结果逐条见 `c-meter342/runs-summary.txt`；截图、曲线、时刻、性能 JSON 与汇总都在 `c-meter342/`。
- `TaskDuration` 的定义：指标名按 CDP `Performance.getMetrics` 理解为主线程任务时长。协议文档原文没能核对（文档页是前端路由，抓不到），这一点没查证。
- `npm run check` 与设计检测的结果见上。

## 旁支

1. 快速淡出的重开。改前 `src/screens/hud/HitErrorMeter.svelte`（d99148af 的版本，`.line.quick` 约在 L192–194）从 0.6 与满宽重开。官方是 `ClearTransforms` 之后从当前状态 `FadeOut(100)`（`BarHitErrorMeter.cs:417-418`，b11b274）。画布照改前保留，没有改。
2. 关键帧里 `var()` 缓动在本机 Chromium 被当成 linear：`getKeyframes()` 的 easing 为 linear，取值与 DOM 逐点一致。Chromium 里的原因没查。官方是 OutQuint（进）、InQuint（退）（`BarHitErrorMeter.cs:479-483`）；`src/app.css` 的 `--ease-out-quint`、`--ease-in-quint`（L1460、L1470）意图也是 quint，但实际没有生效。改成 quint 的偏差：out-quint 进度差 0.0167（14 px 上约 0.23 px），in-quint 在 x≈0.88 处差 0.1007（约 1.41 px）。
3. 332 相关。新增的 `__owHitErrorLines` 在生产构建里注册（`src/screens/hud/hitErrorLinesHook.ts`，`registerHook(HIT_ERROR_LINES_HOOK, …)`）。332 票（`.scratch/rebuild/issues/332-production-test-hooks-writable.md`）要把 `__ow*` 收进 `__OW_TEST_HOOKS__` 编译开关，它的盘点（105 个）不含这一个。332 收口时要把它算进去。
4. 票面写 127、39i 读 `hit-error-line`。实际读的是 `hud-hit-error-*` 根和截图，没有读线元素。
5. `src/shell/hoverWatch.ts:90-92` 的注释还提 `span.line`，本次改动后已经过时（只是注释，没动）。
6. 画布的布局时间比 DOM 基线多约 0.7 个点（两对一致）。没有查明。怀疑是 `HitErrorMeter.svelte:99` 的 `getComputedStyle(c)`，它在 `draw()` 里每帧执行；没有验证。

## 谁来定

1. 曲线：保持线性（改前浏览器的实际取值，本票的做法），还是改成官方的 OutQuint、InQuint。后者改画面节奏（入场更快，退场尾部更慢），是口味的事。我的建议：本票保持线性，另开一票做 quint。
2. 327 C 的前提：建议 327 的所有者让 C 等入场动画收完再开窗（只改测试前提，阈值不动）。327 是指名的回归文件，不在本票范围，我没动。也可以接受它偶发红。
3. 快速淡出的重开（旁支 1）：保留改前，还是改成官方。我的建议是按官方改，但这会改画面，需要所有者定。
