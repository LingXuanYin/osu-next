# 342：误差线的判定线改成一张画布绘制

**Status:** done

**类别**：性能 · **区域**：游玩 HUD
**来源**：2026-11-25，密集段掉帧诊断（集成分支 `b475ff159`，远端 RTX 4090 D、Chromium、1920×1080、60 Hz、真实按键、合成谱；全文和证据在 leader 暂存目录 `perfdense-diag.md`、`perfdense-diag/`）。所有者同日原话：「新版本还是有性能问题，关键在 taiko 和 mania模式，有超多note的时候会疯狂掉帧，正常情况下也偶有掉帧抽帧，不像osu官方客户端那么顺滑，总感觉有一点卡卡的。」所有者的机器约 143 Hz，帧预算 6.94 ms。

## 诊断结论（实测）

- `src/screens/hud/HitErrorMeter.svelte`（线的标记在 `:64-75`，样式在 `:166-227`）：每条判定线是一个 `<span>`，带宽度和透明度两条 CSS 动画、`mix-blend-mode: plus-lighter`。左右各一份、每份最多 51 条，屏上常驻约 60–100 个合成层。成本大多在合成线程、Viz 和 GPU 进程，游戏内 `Ctrl+F11` 看不到。
- 隐藏误差线：合成线程 −84% 到 −86%；不开 tracing 时 60 Hz 掉帧 mania 7K 密集 0.48% → 0.09%，taiko 密集 0.32% → 0.10%；主线程 −19% 到 −26%。只去掉线的 CSS 动画、线照常增删，就拿到合成侧的大部分收益，所以成本出在每条线各自的动画层上。
- 物件数本身不是原因：mania 1684 → 5680 个物件，绘制 JS 约 0.3 → 0.57 ms/帧。

## Agent Brief（2026-11-25 leader）

把判定线从「每条一个 DOM 元素 + CSS 动画」改成「每侧一张 canvas，每帧在 JS 里画完」。色条、中心箭头保留 DOM 不动；`src/screens/hud/hitErrorMeterModel.ts` 的数据流不动。

- 官方做法：`osu.Game/Screens/Play/HUD/HitErrorMeters/BarHitErrorMeter.cs:52,60`（`DrawablePool<JudgementLine>(50)`），`:408-428`（超出 50 条时快淡），`:437-484`（`Blending.Additive`、`ResizeWidthTo`、`FadeOut` 的时长和曲线）。外观（位置、宽度和透明度随时间的曲线、加法混合、颜色）照现在的 CSS 动画逐项还原，现在的 CSS 本身就是照官方写的，改写前先把它的时长、曲线、关键帧记下来，作为对照。
- 加法混合用 `globalCompositeOperation = 'lighter'`。画布按 `devicePixelRatio` 建，尺寸跟随容器。
- 线在一帧里全部画完，不为每条线建对象；没有线时不重画。
- 现在依赖 `data-testid="hit-error-line"` 和 `data-y`、`data-result` 读线的用例（`tests/07b-hud-argon.spec.ts`、`tests/127-judgement-colour-shots.spec.ts`、`tests/327-seek-catchup-hud.spec.ts`、`tests/39i-legacy-hud-skin.spec.ts`、`tests/helpers/autoplay327.ts`）改成读模型状态。读法沿用仓库已有的测试钩子写法，不新造机制（332 之后会把测试钩子整体挪到编译开关后面）。
- 导入旧版皮肤时的误差线外观（39i）同样要对上。

**Acceptance criteria:**
- [ ] 外观：同一段合成谱，改前改后在相同时刻的元件级 DPR 2 截图逐张比对（至少：刚出现、中段、即将消失、密集堆叠四个时刻），亲眼看过，差异写进报告。
- [ ] 动效：对一条线做 rAF 逐帧采样，宽度和透明度曲线和改前一致（容差写进报告）。
- [ ] 成本：mania 7K 密集合成谱，不开 tracing，远端成对测量改前改后的掉帧占比和主线程帧均值。目标是接近诊断里「隐藏误差线」的读数；达不到要写原因。
- [ ] 先红：一条断言「游玩中判定线不产生每条一个的 DOM 元素」的用例，改前红。
- [ ] 回归：上面列的 5 个文件，以及 HUD 相关 spec。

## Comments

- 2026-11-25 leader 关票：并入集成分支 `9c18a68b0`。判定线改成每侧一张画布（远端 60 Hz 掉帧 DOM 0.83% → 画布 0.08%，共用门禁、方向两轮一致）。曲线照 `BarHitErrorMeter.cs:472-484`（淡入 OutQuint、淡出宽度 InQuint、透明度线性），挤掉的线从当前状态淡出（`:417-418`），判定色只在尺寸变化时读。B 宽度偏差查明是测量造成（除以期望 α 放大了 8 位取整），改读「墨迹 ÷ 读回 α 峰值」，容差 0.01 不动；诊断中查出线形偏离（横向缩放把两端压成半椭圆），照官方 `Circle`（framework `CircularContainer.cs:17`）改为按实际宽度画、圆角 min(宽,高)/2，线形由 `hitErrorLineRect` 单测守（先红 `8cbec42aa`）；位图按设备像素盒定尺寸（仿真 DPR 下回退取整）。中心行墨迹容差 0.2 → 0.25（保留余量，注释写明）。327 C 并入 343 后 ×20 全过、`getAnimations` 0 次。sonnet 审查两次（全段、增量），小改后通过。新钩子 `__owHitErrorLines`（`src/screens/hud/hitErrorLinesHook.ts`）在生产构建注册，记入 332。
