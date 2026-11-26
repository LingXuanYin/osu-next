# su!webo

在浏览器里运行的 osu!lazer 逻辑移植：把 [ppy/osu](https://github.com/ppy/osu)（MIT）的代码逻辑与算法
搬到纯前端，四个模式（osu!standard / taiko / catch / mania）全部覆盖。

- 纯前端静态站：`vite build` 的产物可以直接放到任何静态托管上，**没有后端、没有账号、没有联机**。
- 谱面由你在本地导入 `.osz`；成绩、回放、皮肤、设置全部存在浏览器的 IndexedDB 里，不上传。
- 判定窗口、难度计算、掉血、计分等数值照官方实现移植，并用 ppy 自己的测试向量核对；界面照官方的版式、
  时序与缓动曲线重做，具体图形与素材自绘（官方 `osu-resources` 不是 MIT，本项目不使用）。
- 技术栈：Svelte 5（runes）+ TypeScript + Vite，PixiJS 8（WebGL），Web Audio。

> **非官方项目。** 本项目与 ppy Pty Ltd 无关，也没有得到它的认可。「osu!」是 ppy Pty Ltd 的商标。

## 运行

需要 Node.js（建议 24）。

```
npm ci
npm run dev        # 开发服务器 http://localhost:5173
npm run build      # 产物在 dist/
npm run check      # 检查链：风格、类型、单元测试
```

浏览器端到端测试与截图的入口在 [`tools/local/README.md`](tools/local/README.md)（每个会话用自己的槽位与端口，
浏览器整机同一时刻只跑一个）。`npm run check` 不联网；要跑需要联网的用例，设置 `OW_NET_FIXTURES=1`。

## 授权

本项目的代码以 [MIT](LICENSE) 发布。移植自 ppy/osu、ppy/osu-framework、dotnet/runtime 的部分，
以及打包进产物的依赖、字体、图标，各自的版权与授权文本见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## 开发流程

范围、设计与任务拆分放在 `.scratch/rebuild/`：`spec.md` 是功能范围，`issues/NN-*.md` 是逐票的任务与验收。
协作约定、参照实现的读法、素材版权边界与常用命令以 [`CLAUDE.md`](CLAUDE.md) 为准，动手前先读它。

## English summary

su!webo is a browser port of the osu!lazer game logic and algorithms (all four rulesets: standard, taiko,
catch, mania). It is a static front-end only: no backend, no accounts, no multiplayer. You import `.osz`
beatmaps locally; scores, replays, skins and settings live in IndexedDB and are never uploaded. Timing windows,
difficulty calculation, health drain and scoring are ported from ppy/osu and checked against ppy's own test
vectors; the UI follows the official layout, timing and easing, with original artwork (the official
`osu-resources` assets are not MIT and are not used).

This is an unofficial project: it is not affiliated with or endorsed by ppy Pty Ltd, and "osu!" is a trademark of
ppy Pty Ltd.

Run it with `npm ci`, `npm run dev` (dev server on port 5173), `npm run check`. End-to-end test tooling is described
in [`tools/local/README.md`](tools/local/README.md). Code is MIT-licensed ([LICENSE](LICENSE)); third-party notices
are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Development is organised around
tickets and a spec under `.scratch/rebuild/`; `CLAUDE.md` is the source of truth for project conventions.
