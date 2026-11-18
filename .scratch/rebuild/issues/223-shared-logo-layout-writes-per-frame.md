# 223：共享 logo 交接期间逐帧写 left / top / width / height，十几个子层每帧重光栅

**Status:** done

**类别**：bug（性能 / 观感 parity） · **区域**：共享 logo（主菜单 ⇄ 选歌页 ⇄ 结算页交接）
**来源**：219（c-ssraster，2026-11-18）的诊断与范围外发现，见 `close-2026-11-14/c-ssraster.md` 与 `c-ssraster/219/`。

## 现象

`src/screens/sharedLogo/SharedLogo.svelte:7-9`、`:323-326` 每帧把 logo 的圆心、直径写成 `left / top / width / height`，交接期间球、频谱、冲击环等十几个子层每帧重光栅，GPU 主线程被占满（219 读到 133 ms 的一帧里光栅开头一步 25 次共 69.7 ms）。219 证明结算页回选歌页露面后的残余 50–133 ms 长帧来自这里：藏掉 logo 后 21 个暖档轮次一个长帧都没有，改前同仪器 30 个里有 7 个。官方 `osu.Game/Screens/Select/SongSelect.cs:768-785` 的 `LogoArriving` 用 `ScaleTo(logo_scale, 240, OutQuint)` 加页脚 400 ms 位置跟踪，都是变换，不重排。

**约束**（文件头 `:7-9`，D28 结案）：本层与祖先不得成为层叠上下文，频谱环靠 `mix-blend-mode: plus-lighter` 对页面做加法；`05b-r11-blend-additive.spec.ts` 守。

## Agent Brief

**Category:** bug
**Summary:** 照官方「位置与缩放是变换」改，同时守住 D28：变换不放在共同祖先上，而是落到各个叶子图层自身（混合元素自身带 transform 仍对其父层叠上下文的背景做加法，只有祖先成为层叠上下文才会把加法隔在组内）；或用其他不让祖先成为层叠上下文、又不逐帧重排的做法。先用 `05b-r11-blend-additive` 与像素读数证明加法仍对页面生效，再量交接期间的光栅。交接时序与曲线（`logoHandoff.ts`、官方 `SongSelect.cs:768-785`、`MainMenu.cs` 的对应段）不变。
**Acceptance criteria:**
- [ ] 先红：交接期间（主菜单 → 选歌页、结算页 → 选歌页）每帧光栅 / 布局计数断言，改前红。
- [ ] `05b-r11-blend-additive` 绿；204 结算页用例远端 ×20 全绿；05b 系、129、177、182、187 远端全绿；DPR 1 / DPR 2 交接中途截图三轮（与改前对照）；impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `71759507`。c-logo 做完，并入 71759507（check 9814/9814）。交接期间写布局量与每帧重光栅已修（结算页→选歌页光栅帧 42–46/55 → 2–3）；204 ×20 由 3/20 红降到 1/20，残余疑为露面帧 visibility 切换整组重画，转 228（leader 裁定：本票主体达标，残余单独开票按官方 Alpha=0 做）。05f:530 单跑必红与本票无关，转 229。报告 close-2026-11-14/c-logo.md。
