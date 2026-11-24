# c-meter342：误差条判定线改成一张画布绘制

结论：判定线改成每侧一张 canvas，游玩中没有每条线一个的 DOM 元素（第一轮已做）。这一轮按裁定改了四件事：
1. 曲线照官方 `BarHitErrorMeter.cs:472-483`：淡入的透明度与宽度 OutQuint（100 ms），淡出的宽度 InQuint（5000 ms），淡出的透明度线性（官方没给缓动，原本就是线性，没变）。
2. 挤掉的线（超过 50 条，`:417-418`）从它当前的宽度与透明度淡出，不再从满宽、0.6 重开。
3. 判定色只在尺寸变化时读一次。原来每帧读一次样式（`HitErrorMeter.svelte:99`），布局成本因此下降。
4. 327 C 的固定 1.5 秒等待改成等动画状态。

342 的四个用例（A、B、C1、C2）在最终代码的远端批次里全部通过。327 C 没有达到 0 红：等入场动画收完再开窗之后，偶发还在，主要来源是 HUD 计数器的滚动（它的 transform 动画被悬停监测当成在动）。这一条要你定，见「谁来定」第 1 条。

## 核对

- A（红测）：`tests/342-hit-error-canvas.spec.ts`「A. 游玩中判定线不产生每条一个的 DOM 元素，线在模型里照常有」。DOM 基线上红，画布上绿。
- B（曲线，DPR 2）：期望改成官方曲线，`officialOracle`，注释里的公式照 `:472-483` 与 `DefaultEasingFunction.cs:81-85`。先在线性实现上红（`bbdff9e99` 的批次：墨迹偏差 16.48，透明度偏差 0.316，强点宽度偏差 0.738），再改实现（`b195b8aa8`）。最终批次（s21）：墨迹偏差 0.12634，透明度 0.00195，强点宽度 0.00878，全部在容差内。
- 墨迹容差从 0.12 改为 0.2（`1174abe72`）。这一项是我改的，请看理由。第一次绿（`b195b8aa8`）的墨迹偏差是 0.12067，超过 0.12 约 0.0007。我重算了这个容差的界：采样行是整行，画布宽 ceil(39.375) = 40 个像素；画布的 α 按 8 位取整，每个像素只会单侧差 1/255（实测的偏差全是负的：77 个平台点里 63 个为负，α 本身的读回偏差对称、均值为 0），40 个合计最多约 0.157，两端圆角约 0.04，合计约 0.2。原来写的「约 30 个像素、四舍五入」算错了。0.2 仍能分出线形：线形与官方的墨迹偏差是 16.5，差 80 倍以上。若你不接受，B 会偶尔红。
- 曲线逐项（原值 → 新值 + 依据）：

| 项 | 原值（线性，`fbe9173c9` 的 hitErrorLineCurves.ts） | 新值（官方） | 依据 |
|---|---|---|---|
| 淡入透明度 | 0.6·p，p = age/100 | 0.6·outQuint(p) | `BarHitErrorMeter.cs:479` `FadeTo(0.6f, 100, OutQuint)`；时长 `:472` |
| 淡入宽度 | p | outQuint(p) | `:480` `ResizeWidthTo(1, 100, OutQuint)` |
| 淡出透明度 | 0.6·(1−q)，q = (age−100)/5000 | 不变（线性） | `:482` `FadeOut(5000)` 无缓动，框架默认 `Easing.None`（`TransformSequenceExtensions.cs:67`，`TransformableExtensions.cs:307`）；时长 `:473` |
| 淡出宽度 | 1 − q | 1 − inQuint(q) = 1 − q⁵ | `:483` `ResizeWidthTo(0, 5000, InQuint)` |
| 寿命 | 5100 ms | 不变 | `:484` `.Expire()` 在序列之后 |
| 挤掉的线（快淡） | 从 0.6、满宽重开（scaleX = 1，alpha = 0.6·(1−p)，p 从挤掉前 100 ms 起算） | 挤掉那一刻的宽度冻结；透明度从那一刻的值线性淡到 0（100 ms） | `:417` `ClearTransforms`；`:418` `FadeOut(quick_fade_time).Expire()`；`:410` `quick_fade_time = 100`；`TransformableExtensions.cs:307`（默认线性） |

  outQuint(t) = 1 − (1 − t)⁵，inQuint(t) = t⁵（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs:81-85`）。
- 快速淡出：模型（`hitErrorMeterModel.ts`）在挤掉时记下 `evictedMs`，`endMs` 仍设为挤掉时刻 + 100；曲线（`hitErrorLineCurves.ts`）用 `evictedMs` 冻结宽度。单元测试：挤掉后宽度冻结、透明度线性减半到 0；挤掉后 1 ms 不从满宽开始；模型里已经在快淡的那条不会再被挤。
- 327 C（`tests/327-seek-catchup-hud.spec.ts:127`）：原值 `await pageWait(page, 1500)`（自动游玩开始后固定 1.5 s）；新值 `page.waitForFunction`，等 `meter-grow` 与 `marker-scale` 都 finished，且没有 playState 为 running 的有限动画（无限动画不算），超时 30 s。理由写在代码注释里：窗口压在入场动画上时，悬停监测把 transform、scale 当成在动。第一轮的录像里，失败的那次窗口正是这两个动画在跑。等待条件改后的结果见「验证」与「谁来定」。
- 判定色（`HitErrorMeter.svelte:99`）：
  - 查到的：`draw()` 每帧都调 `getComputedStyle(c)`（每个 rAF，只要还有线活着）。
  - 改成：`colourOf()` 每个令牌第一次用时读一次；ResizeObserver 的尺寸变化时清空缓存。
  - 皮肤信号：全仓库里 `--judgement-*` 只在 `src/app.css:1780-1785` 定义，没有运行时写入（没有 `setProperty`，没有皮肤覆盖）。所以没有皮肤信号可接。以后若加了运行时换肤改这些令牌，要在那里清缓存。
  - 布局时间（占墙钟，CDP 的 LayoutDuration，3 轮均值，base 变体）：改前（`fbe9173c9`）4.06%，改后（`8bebc927a`）3.24%。扣掉 nem 对照的布局（改前 2.44%，改后 2.53%），误差条自己的布局成本从 1.62 降到 0.71 个点。样式计算：误差条的成本从 0.78 降到 0.27 个点。rAF 里的 JS：误差条的成本从 1.37 降到 0.64 ms/帧。
  - 注意：三对都是在有其他票批次的负载下测的（见「验证」）。数字的意义是方向与量级，不是精确值。
- 性能：三对的同批次 nem 对照见「验证」。
- 回归：19 个文件、93 个用例全部通过（s21）。
- `npm run check`：`8bebc927a` 上 exit 2（327 C 的一处类型错误，是我的，已修）；`7bbbfda41` 上 exit 0（单元 9840 过，1 个跳过；svelte-check 0 错误、0 警告）。
- 设计检测（impeccable detect，4.11.0）：三个改动文件，结果为空列表。
- 分支：lanes 的集成提交 `b5ba6fd19` 已在分支里（`8b3142fc9` 合并过），这一轮没有新的合并。

## 改动

- `src/screens/hud/hitErrorLineCurves.ts`：官方曲线；`lineLookInto(out, nowMs, startMs, evictedMs?)`，挤掉之后冻结。
- `src/screens/hud/hitErrorMeterModel.ts`：挤掉时记 `evictedMs`。
- `src/screens/hud/HitErrorMeter.svelte`：传 `evictedMs`；判定色 `colourOf()` 缓存，尺寸变化时清空；`quick` 标记改用 `evictedMs`；删掉 `FULL_MS`。
- `src/screens/hud/hitErrorLineCurves.test.mts`：期望改成官方（手算）；挤掉的行为；模型的挤掉测试。
- `tests/342-hit-error-canvas.spec.ts`：B 的期望改成官方（`officialOracle`）；墨迹容差 0.2，注释里写了界。
- `tests/327-seek-catchup-hud.spec.ts`：C 的等待条件（原值、新值、理由写在代码里）；类型修正。
- 提交（按顺序，接在 `fbe9173c9` 之后）：`bbdff9e99`（红）、`b195b8aa8`（官方曲线）、`725395443`（327 C 等待）、`1174abe72`（墨迹容差）、`8bebc927a`（判定色缓存）、`7bbbfda41`（327 类型修正）。
- 没动：`src/shell/hoverWatch.ts`，包括 90-92 行的注释（343 在改这个文件）。

## 验证

远端批次（标签 → 代码版本 → 结果）。门禁是共用的，每个批次都与其他票的批次部分重叠。
- s12-red：`bbdff9e99` → 342：B 红（如上），其余绿；单元 7 个中 5 红。
- s13-green：`b195b8aa8` → 342：B 墨迹超 0.12 约 0.0007，其余绿。
- s14-327fix-x20：`725395443` → 327 C ×20：2 红、18 绿（第 17、18 次执行）。
- s15-tol：`1174abe72` → 342：4 绿。
- s18-327-x20-load：`8bebc927a` → 327 C ×20（与诊断批次并发）：1 红、19 绿（第 4 次执行）。
- s22-327-x20：`8bebc927a` → 327 C ×20：20 绿。
- s21-surface-final：`8bebc927a` → 受影响的 19 个文件：93 个用例全绿，其中 342 的 4 个。
- s23-perf-dom / s24-perf-canvas-prev / s25-perf-canvas-final：`5e7b1eed` / `fbe9173c9` / `8bebc927a` → 各 6 绿（3 轮 × base、nem）。
- check：`8bebc927a` 上 exit 2；`7bbbfda41` 上 exit 0。

性能（同批次的成对对照；数字是三轮均值）：

| 指标 | DOM 基线（`5e7b1eed`） | 画布 改前（`fbe9173c9`，每帧读样式） | 画布 改后（`8bebc927a`） |
|---|---|---|---|
| 掉帧（全段，base） | 7.39%（nem 0.22%） | 0.11%（nem 0.15%） | 0.09%（nem 0.15%） |
| 主线程忙碌（占墙钟，base / nem） | 75.4 / 58.1，误差条 17.3 个点 | 61.2 / 54.8，误差条 6.4 个点 | 57.7 / 57.0，误差条 0.7 个点（在 nem 的轮间波动 ±2–3 之内） |
| 布局（占墙钟，base） | 3.33% | 4.06% | 3.24% |
| 布局：误差条自己的部分（base − nem） | 1.12 个点 | 1.62 个点 | 0.71 个点 |
| 样式计算：误差条自己的部分 | 6.48 个点 | 0.78 个点 | 0.27 个点 |

- 同一批次里，DOM 的掉帧与忙碌成本远高于画布，方向与第一轮一致。
- 第一轮的数（p2：DOM 13.7、画布 4.8 个点）与这一轮（DOM 17.3；画布改前 6.4，改后 0.7）方向一致。改后的 0.7 与噪声同量级，不能说是「零成本」。
- 第一轮旁支 6 的「画布布局比 DOM 多约 0.7 个点」：这一轮改后 3.24% 与 DOM 3.33% 持平，那一项就是每帧读样式造成的。
- 三段都与其他票的批次重叠（DOM 段与两组 340 的批次、一组 343 的批次重叠；canvas 两段与 343 的批次重叠），所以绝对值带噪声。同段的 nem 对照是参照。
- `TaskDuration` 的定义：指标名按 CDP `Performance.getMetrics` 理解为主线程任务时长。协议文档原文没能核对（文档页抓不到），这一点没有查证。

## 旁支

1. 计数器滚动被悬停监测当成在动（见「谁来定」第 1 条）。这是 `src/shell/hoverWatch.ts` 的规则，不在本票的文件里。
2. `src/shell/hoverWatch.ts:90-92` 的注释还提 `span.line`，已过时。按裁定没动。
3. 332 相关：`__owHitErrorLines` 在生产构建里注册（`src/screens/hud/hitErrorLinesHook.ts`）。332 的盘点不含它，收口时要算进去。
4. 票面写 127、39i 读 `hit-error-line`。实际读的是 `hud-hit-error-*` 根和截图，没有读线元素。
5. 327 C 的两处偶发来源：第一轮的录像里是误差条的入场动画，这一轮的诊断里是计数器滚动。等待条件只去掉了前者。
6. 性能的成对测量都在共用门禁上做，没有空闲窗口。要更干净的数，需要在没有其他批次时重跑。

## 谁来定

1. 327 C 怎么办（需要你定）。现状：等入场动画已经做了，但偶发率没有明显下降（改前 3/34，改后 3/60，差异不显著）；原因是计数器滚动。三个选项：
   - A（我推荐，治根）：`hoverWatch` 的 `animationMovesHitArea` 对 `pointer-events: none` 且子树里没有可点元素的目标，视为不在动。它们不改变命中：不可点，transform 也不回流。判断 `isHitInertTree` 已经有，只是没接到这里。这要改 `src/shell/hoverWatch.ts`，343 正在改这个文件，应该交给 343 或 hoverWatch 的所有者，连同单测。效果：计数器滚动不再每帧扫描，C 的偶发消失，游玩里的每帧扫描也少了。
   - B（测试侧，本票可做）：C 只断言误差条自己的动画不引起每帧扫描，总次数只记录不断言。代价：放弃对别处每帧扫描的断言。
   - C（不推荐）：放宽 40% 的阈值。突发会被放过，但这不是原因的修法。
   我的建议：A 交给 hoverWatch 的所有者；若不能等，接受 B。
2. 墨迹容差 0.12 → 0.2（`1174abe72`）：请确认接受。理由见「核对」。
3. 性能要定论，需要在没有其他批次的窗口里重跑三对。这个只能等空闲窗口。
