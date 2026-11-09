# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

玩家：在本机浏览器里玩 osu!，自备谱面与皮肤。没有账号、没有联机、没有上传——成绩、回放、皮肤、设置全部留在浏览器本地的 IndexedDB。

来源：`CLAUDE.md`「项目定位」；`docs/ALGORITHMS.md`、`docs/FORMATS.md`（长期有效的格式与公式底稿）。

## Product Purpose

把 osu!lazer（ppy/osu，MIT）的代码逻辑与算法移植到浏览器，做成一个可直接静态托管的纯前端站点；四个模式（osu!standard / taiko / catch / mania）全覆盖。成功 = 三层 parity 都成立，产物是可以直接静态托管的静态站。

来源：`CLAUDE.md`「项目定位」；`docs/SPEC.md` §0（按 `CLAUDE.md`「文档的时效」，§0 只有素材边界与色值那两条仍有效）。

## Positioning

**照官方，不照搬像素。** 用户任何时候都能拿官方客户端逐项对照：判定的常数、掉血、计分、难度、皮肤查表的键、动效时序、版式与层次——这些都对照官方源码（`../ppy-osu-ref`，钉在 `b11b274d` / `framework 2026.629.0`）。像素、素材、具体色值自绘。玩家自备 `.osk` 作为原味出口。

三层 parity 是三件独立的事，都算数：功能 parity（官方有的我们有没有）、数值 parity（常数是否一致，由 ppy 自己的测试向量验证）、观感 parity（照结构不照像素）。

来源：`CLAUDE.md`「项目定位」的后半段。

## Operating Context

- **交付形态**：`vite build` 的静态产物，可直接静态托管；无后端、无账号、无联机。
- **验证环境**：本机 Windows 11 + RTX 4060 Laptop，headless Chromium 走 D3D11 硬件渲染；UI/动效改动必须走「改 → 截图 → 亲眼看 PNG → 再改」，最少三轮。
- **对照方法**：任何一处观感或行为与官方的差异，都以官方 `file:line` 为依据讨论，不用「感觉更像」。
- **工单体系**：票在 `.scratch/rebuild/`（索引 `README.md`），欠账在 `.scratch/DEBTS.md`。

来源：`tools/local/README.md`「本机 GPU 与帧率」；`CLAUDE.md`「视觉验证与界面」「文档的时效」；`.scratch/rebuild/README.md`。

## Capabilities and Constraints

- **已确认能力**：四模式可玩；谱面由用户本地导入 `.osz`；成绩 / 回放 / 皮肤 / 设置全部落在 IndexedDB。
- **硬约束——素材版权**：官方 `osu-resources`（默认皮肤图片 / 音效 / 字体）不是 MIT，**永不可抄**。判据是机械的一层：值写在 `osu.Game/*.cs` 里（常数、公式、时长、`OsuColour` 色值）→ 可照用；值是指向 `ppy.osu.Game.Resources` 的字符串名（贴图名 / 着色器名 / 字族名）→ 永不可用。默认皮肤的纹理由运行期生成的 SVG data URI 提供，打击音是手写合成的 PCM WAV。
- **硬约束——本仓许可证**：PolyForm Strict 1.0.0，source-available，**不是 open source**；禁止再分发、禁止修改、仅限非商业。因此**禁止引入任何 copyleft 依赖**（GPL / LGPL / AGPL / SSPL）。
- **硬约束——谱面**：真实社区谱面不可提交；夹具全部自造、纯 ASCII。
- **行为基准**：没导入皮肤时目标皮肤是 **Argon**（不是 Default / Triangles）。
- **未决**：全站性的无障碍标准（WCAG 目标等级）没有由所有者定过，本记录不替所有者定。

来源：`CLAUDE.md`「素材版权边界」「本项目自己的许可证」；`docs/SPEC.md` §0；Argon 一条见 `.scratch/rebuild/spec.md` 故事 309、473。

## Brand Commitments

- **颜色**：具体色值原创选取，不精确复制官方任何已知蓝色系 hex（`docs/SPEC.md` §0，`CLAUDE.md` 确认仍有效）。这条是设计规则，不是版权规则。
- **声音与图像**：官方素材不用；默认皮肤与打击音自绘 / 合成。

来源：`docs/SPEC.md` §0；`CLAUDE.md`「素材版权边界」。

## Evidence on Hand

- 官方参照树：`../ppy-osu-ref/osu`（`pinned-b11b274d`）、`../ppy-osu-ref/osu-framework`（`pinned-framework-2026.629.0`），只读。
- 功能范围：`.scratch/rebuild/spec.md`（541 条用户故事）。
- 票与欠账：`.scratch/rebuild/README.md`（票表与状态）、`.scratch/DEBTS.md`。
- 门禁基线：`.scratch/rebuild/audits/2026-10-13-local-gate-baseline.md`。
- 设计令牌：`design/_tokens.css` 与 `src/app.css`（两份要同步，见 `designTokensSync` 单测）。
- **不存在的**：没有用户研究、没有真实用户测试记录、没有社区谱面、没有任何官方素材。未来工作不得虚构这几样。

来源：仓库内路径。

## Product Principles

1. **官方是设计权威。** 已经照官方做过的部分（版式、层次、动效时序、缓动、键位、流程）不因「更好看」而改；要改先拿出官方源码里的依据。
2. **结构优先于像素。** 问「官方这里是几个元素、什么层次、什么比例、什么时候动」，而不是「颜色像不像」。像素与素材是我们自己的。
3. **自绘是硬边界，不是偏好。** 纹理、声音、色值、字族名，凡是官方的资源一律重做；能在源码里读到数值的，照数值。
4. **每一处偏离都要能被指出来。** 判「保留」的偏离写进代码注释并指向票号与官方 `file:line`；不写等于没做。
5. **验证靠眼睛与读数。** 界面改动的完成定义是「截图看过、读数对过」，不是「代码写完了」。
6. **这是游戏的界面，动态很重要。** 所有者原话「这是游戏uiux，动态很重要」（2026-07-21，记在 `docs/SPEC.md` §0）。重建期里，动效的时序与缓动照官方；不要把界面往「静止、安静」的方向优化。
