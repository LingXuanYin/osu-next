# 267：主菜单 logo 可视化每帧在主线程自算 DFT（8–18 ms）

**Status:** done

**类别**：bug（性能 / parity） · **区域**：主菜单 logo 可视化
**来源**：247（c-loader，2026-11-19）旁支，见 `close-2026-11-14/c-loader.md`「旁支」一节，证据在 `c-loader/247/`。

## 现象

`src/screens/menu/logoVisualiser.ts:198` 每帧自己算 DFT，耗时 8–18 ms。官方直接读音轨现成的频谱，见 `osu.Game/Screens/Menu/LogoVisualisation.cs:153`。

## Agent Brief

**Category:** bug
**Summary:** 改为从 Web Audio 的 `AnalyserNode`（浏览器原生 FFT）取频谱。分箱数、归一化、衰减与平滑照官方 `LogoVisualisation.cs`，可视化的输出与现在在数值上等价，或者更接近官方。先红：主菜单播放时，每帧可视化的脚本耗时有上限，判据依据改前读数；另加单测，对比同一段信号两种做法的分箱幅值。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿。
- [ ] 05b、117、142 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `4b95a635`。报告 close-2026-11-14/c-logoviz.md；Hann 窗 FFT，与改前 DFT 误差 2.4e-15；先红改前 8.00 ms、改后 0.20 ms；回归 96 passed。
