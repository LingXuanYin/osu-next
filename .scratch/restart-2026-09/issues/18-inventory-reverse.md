# 反向盘点：归档里有而官方没有的东西

Type: research
Status: resolved
Blocked by: 01

## Question
「照着官方过一遍」的框架天然会漏掉一类东西：**本项目自创、官方没有对应物的功能**。
它们同样是 keep/drop 决策，而且因为无处对照，最容易被默默丢掉或默默继承。

已知的几个例子（不完整，仅示范类型）：
- mania 判定线随谱面节拍/kiai 呼吸的常驻光效（官方判定线是静态的）
- 长条按住时的正弦呼吸高光
- classic / current 难度计算器的 UI 切换（现已判定只做 current，但切换这个**交互**本身是自创）
- 默认打开的 FPS 表（为「从唯一有 GPU 的机器拿真实帧数」而开，代码里没标临时）
- 「界面不允许彻底静止」这条全局设计原则（五个屏幕都挂了 beatSync 呼吸动画）
- 运行期生成 SVG 纹理 / 手写合成 WAV 打击音（版权边界的产物，官方无此概念）

扫描归档 `bd291d0` 的 `src/`，找出全部此类自创物，按与盘点票相同的格式产出
（ID 用 `R-<AREA>-NNN`），每条判定 `默认保留` / `默认不做` / `需要拍板` 并给理由。
特别注意区分：**版权边界逼出来的必要自创**（必须保留）与**纯粹的自由发挥**（可议）。

## Answer

**产出：[inventory/18-inventory-reverse.json](../inventory/18-inventory-reverse.json)**

盘点 **24 条功能点**（针对 `pinned-b11b274d`）：**10 默认保留 / 3 默认不做 / 11 需要拍板**，
另有 0 条反向发现（本项目自创、官方无对应物）。

待拍板项自报的分组：

- `gameplay-ambient-fx`
- `mania-visual-departure`
- `music-visualizer`
- `product-defaults`
- `visual-identity`

**注意**：这 11 条**不是**你要回答的问题数。十四个盘点 agent 彼此隔离，跨区域重复严重
（触屏支持被 7 个区域各自升级过一次、跨模式转谱 5 次、Classic 兼容 4 次）。全部 212 条待拍板与
反向发现已交给一次合并裁决，产出 [decision-sheet.md](../decision-sheet.md)——**那份才是给所有者
过目的清单**，本文件是它的底稿与证据来源。
