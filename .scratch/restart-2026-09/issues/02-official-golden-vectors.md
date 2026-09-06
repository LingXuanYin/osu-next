# 官方自带 golden 测试向量的全貌

Type: research
Status: claimed

## Question
已知官方**自带**可直接当验收线的测试向量：

- `osu.Game.Rulesets.*.Tests/*DifficultyCalculatorTest.cs` —— 四个模式各自写死期望星级 + 期望满连，
  含 DT 变体、Classic mod 变体、以及 osu! 的逐时刻星级（`TestTimedExtended`）。
  容差 `CHECK_PRECISION = 0.00001`。
- `Resources/Testing/Beatmaps/*-expected-conversion.json` —— 跨模式**转谱**的 golden 数据。

问题：**官方还有哪些块自带 golden 数据，能被我们移植成验收夹具？**

至少要覆盖这些方向并给出结论（有 / 没有 / 有但不可移植，各附路径）：
判定窗与命中判定、计分（Standardised + Classic）、HP / 血量处理、mod 对谱面的改写
（HR/EZ/DA 的属性变换）、slider 路径几何与 stacking、`.osu` 解析（`LegacyBeatmapDecoder` 测试）、
`.osr` 回放编解码、皮肤 `skin.ini` 解析、timing point / 控制点查找、pp 计算。

同时判定**每一份夹具的版权归属**：ppy 自造的合成夹具（`diffcalc-test`、`zero-length-sliders`、
`very-fast-slider`、`nan-slider` 等）随仓库 MIT，可提交；真实社区谱面（`801165`、`1124896`、
`103019` 等）与 `test_map/` 同类，可本地用、不可提交。**逐个标注**，这直接决定夹具能不能进仓库。

答案要记录：一张表——可移植的验收面 / 官方路径 / 夹具版权 / 预计能覆盖哪一层 parity。
