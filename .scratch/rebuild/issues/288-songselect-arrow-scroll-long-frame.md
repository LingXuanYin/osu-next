# 288：选歌页按 ← 后约 200 ms 处 164–265 ms 的渲染长帧（轮播滚动触发）

**Status:** ready-for-agent

**类别**：bug（性能） · **区域**：选歌页轮播滚动 / 合成层
**来源**：287（c-e8，2026-11-19）范围外发现，见 `close-2026-11-14/c-e8.md` 与 `c-e8/probe-3-loaf-rel.txt`。

## 现象

- 按 ← 切换选中后约 200 ms，出现一个 164–265 ms 的长帧，由轮播滚动（`DIV.onscroll`）触发。
- 这一帧里脚本合计约 20 ms，其余都是渲染。
- 远端 4090 上同样出现，与本机 GPU 无关。
- 官方轮播在 `UpdateAfterChildren` 里逐帧插值滚动（`Carousel.cs:1010-1020`），没有这类整帧渲染尖峰。

## 待定

- 先分冷暖（见 `tools/local/README.md`「量长帧先分冷暖」），确认是不是首次着色器编译。
- 关掉 tracing 再量。
- 如果是稳态成本，再定位是哪一层失效：面板合成层、滚动容器重绘，还是背景模糊。

## Comments

- 2026-11-22 leader 分诊：并入 270 一段做，合同见 `270-songselect-reshow-cold-compile.md` 的 Agent Brief。
