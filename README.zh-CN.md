<div align="center">

<img src="docs/assets/hero-banner.svg" alt="osu!next — 浏览器原生 osu!lazer 移植" width="100%" />

<br />
<br />

[English](README.md) · **简体中文**

[![CI](https://github.com/LingXuanYin/osu-next/actions/workflows/ci.yml/badge.svg)](https://github.com/LingXuanYin/osu-next/actions/workflows/ci.yml)
[![License: Custom](https://img.shields.io/badge/License-Custom-ff66ab.svg)](LICENSE)
[![在线试玩](https://img.shields.io/badge/在线试玩-osu--next.anti--entropy.link-36cbe2?logo=googlechrome&logoColor=white)](https://osu-next.anti-entropy.link)
[![GitHub Pages](https://img.shields.io/badge/镜像站-GitHub%20Pages-6e5494?logo=github&logoColor=white)](https://lingxuanyin.github.io/osu-next/)
[![X](https://img.shields.io/badge/X-@YGNC232031-000000?logo=x&logoColor=white)](https://x.com/YGNC232031/status/2127267299203960899)
[![Node](https://img.shields.io/badge/Node.js-24+-339933?logo=nodedotjs&logoColor=white)](package.json)

<br />

### **[▶ 立即在线游玩（osu-next.anti-entropy.link）](https://osu-next.anti-entropy.link)** &nbsp;·&nbsp; **[GitHub Pages 镜像](https://lingxuanyin.github.io/osu-next/)** &nbsp;·&nbsp; **[作者 X (@YGNC232031)](https://x.com/YGNC232031/status/2127267299203960899)**

*在浏览器中运行的非官方 [osu!lazer](https://github.com/ppy/osu)（[osu.ppy.sh](https://osu.ppy.sh/)，`ppy/osu`，MIT）逻辑与算法移植 —— 全四模式覆盖，纯前端静态站，零后端。原名 su!webo。项目仓库：[LingXuanYin/osu-next](https://github.com/LingXuanYin/osu-next)。*

<sub>发布前预览站（待发布的改动，可能不稳定）：[osu-next-preview.anti-entropy.link](https://osu-next-preview.anti-entropy.link)。正常游玩请用上面的正式站。</sub>

</div>

---

> **非官方项目声明**
> **osu!next** 是独立的非官方开源项目，与 ppy Pty Ltd 无关，也未获得其认可。「osu!」是 ppy Pty Ltd 的商标。本项目不使用官方 `osu-resources` 中的任何皮肤贴图、音效或字体素材。

## 项目简介

**osu!next** 将 [osu!lazer](https://github.com/ppy/osu) 的核心游玩逻辑、四模式规则、难度计算、计分与血量系统、Mod、回放、故事板及 Argon 风格界面交互完整移植到现代浏览器中：

- **纯前端静态站**：`vite build` 产物可直接部署到任意静态托管平台，**无后端、无账号、无联机对战、无数据上报**。除站点自身外，唯一的网络访问是你自己打开的谱面列表：它从第三方镜像站搜索并下载谱面。
- **本地优先、隐私可控**：在本地直接导入 `.osz` 谱面、`.osk` 皮肤与 `.osr` 回放；所有曲库、成绩、回放、皮肤和设置均保存在浏览器本地 IndexedDB 中，从不上传。你也可以用应用里的谱面列表搜索并下载谱面，这是唯一会联网的地方：浏览器直接连接非官方的第三方镜像站（Mino、osu.direct，SayoBot 兜底），对方能看到你的搜索词和 IP 地址；封面与试听从官方的 `assets.ppy.sh`、`b.ppy.sh` 加载，这两个站同样能看到你的 IP 地址；这些请求都带浏览器默认的 `Referer`（写明本站来源），因为有的镜像没有它会拒绝下载。除此之外不发送任何数据，本地游玩完全离线可用。
- **三层 Parity 对齐**：
  - **数值 Parity**：判定窗口、星级难度计算、掉血、计分及随机种子算法照官方 `ppy/osu` 源码移植，并以官方测试向量核对。
  - **功能 Parity**：完整覆盖 osu!standard / taiko / catch / mania 四模式，支持 35+ Mod、Mod 参数定制与预设、回放录制与播放、故事板与背景视频。
  - **结构与动效 Parity**：界面版式、比例、层次、动效时序与缓动曲线对齐官方，具体图形贴图、打击音效与主题色板均为原创自绘/程序合成。

---

## 界面预览

<div align="center">
  <img src="docs/assets/screenshots/song-select.png" alt="osu!next 选歌界面" width="96%" />
  <br />
  <sub><em>选歌界面 —— 星级光谱筛选、谱面详情、Mod 状态与本地排行</em></sub>
</div>

<br />

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-osu.png" alt="osu!standard 游玩画面" width="100%" /><br />
      <sub><strong>osu!standard</strong> —— 打击圈、滑条、转盘与 Argon HUD</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-taiko.png" alt="osu!taiko 游玩画面" width="100%" /><br />
      <sub><strong>osu!taiko</strong> —— 红蓝音符、连打与转鼓</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-catch.png" alt="osu!catch 游玩画面" width="100%" /><br />
      <sub><strong>osu!catch</strong> —— 水果、果汁流、加速冲刺与接盘</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-mania.png" alt="osu!mania 游玩画面" width="100%" /><br />
      <sub><strong>osu!mania</strong> —— 1K–10K 键数转换、长条与 Argon 轨道</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/mod-select.png" alt="Mod 选择面板" width="100%" /><br />
      <sub><strong>Mod 选择</strong> —— 35+ Mod、实时星级/BPM 预览与个人预设</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/main-menu.png" alt="主菜单界面" width="100%" /><br />
      <sub><strong>主菜单</strong> —— 随节拍脉动的交互 Logo 与顶部工具栏</sub>
    </td>
  </tr>
</table>

---

## 核心特性

| 类别 | 功能亮点 |
| --- | --- |
| **全四模式支持** | 完整覆盖 **osu!standard**、**osu!taiko**、**osu!catch**、**osu!mania** 的游玩与跨模式转谱（支持 mania `1K`–`10K` 键数转换） |
| **35+ Mod 与参数定制** | 支持 `EZ`、`NF`、`HT`、`DC`、`NR`、`HR`、`SD`、`PF`、`DT`、`NC`、`FI`、`HD`、`CO`、`FL`、`AC`、`DA`、`RD`、`MR`、`AL`、`SG`、`SW`、`DS`、`IN`、`CS`、`HO`、`1K–10K`、`AT`、`CN`、`RX`、`AP`、`SO`、`WU`、`WD`、`MU`、`AS`、`SY` 等，支持参数微调、个人预设与变速不变调 |
| **官方测试向量核对** | 后台 Web Worker 星级与难度计算、`PathApproximator` 贝塞尔/Catmull/圆弧拟合、叠放计算、与 `.NET` `System.Random` 逐位一致的种子随机算法、判定误差条与 UR 统计 |
| **皮肤、故事板与回放** | 支持导入 `.osk` 自定义皮肤（内置原创 Argon 风格默认皮肤），完整支持 `.osb` / 内嵌故事板与背景视频，支持本地排行榜及 `.osr` 回放录制、播放、导入与导出 |
| **漫游推荐流与电台** | 全屏漫游推图台与背景电台，支持整曲中段无缝接续开打与星级/时长自适应画像；推荐算法移植自开源项目 [lEttEr93/OsuRoam](https://github.com/lEttEr93/OsuRoam)（MIT） |
| **Web Audio 音频引擎** | 多轨混音、音频偏移、打击音分层、倍速与保音高时间拉伸（Web Worker）、低通与闪避滤波 |
| **多语言界面** | 内置 **English**、**简体中文**、**日本語**、**한국어** 四种界面语言 |

---

## 快速开始（玩家）

1. 打开 **[osu-next.anti-entropy.link](https://osu-next.anti-entropy.link)**（或 [GitHub Pages 镜像站](https://lingxuanyin.github.io/osu-next/)）。
2. 将本地的 `.osz` 谱面（或 `.osk` 皮肤、`.osr` 回放）直接拖入浏览器窗口，或在选歌页 / 设置页点击导入。
3. 在顶部工具栏切换模式，按需开启 Mod，点击难度卡片即可开始游玩。

> **提示**：导入的谱面、皮肤、成绩、回放与设置全部存储在当前浏览器的 IndexedDB 中；清除浏览器站点数据会清空本地曲库。

---

## 本地开发与自托管

### 环境要求

- **Node.js 24+**（推荐）
- 支持 WebGL 的现代浏览器

### 常用命令

```bash
# 1. 克隆并安装依赖
git clone https://github.com/LingXuanYin/osu-next.git
cd osu-next
npm ci

# 2. 启动本地开发服务器（http://localhost:5173）
npm run dev

# 3. 运行完整检查链（样式块、类型检查、悬空 Promise、单元测试与工具测试）
npm run check

# 4. 构建静态生产产物（输出至 dist/）
npm run build

# 5. 构建并校验子路径静态产物（输出至 dist-pages/）
npm run build:pages
node tools/check-pages-dist.mjs
```

`dist/` 是完全独立的静态站点产物，可直接部署到 Cloudflare Pages / Workers、GitHub Pages、Vercel、Netlify 或任意静态文件服务器。

### 测试体系

`npm run check` 完全离线运行，覆盖 **760+ 组单元测试**（`src/**/*.test.mts`）、`svelte-check`、多套 `tsc` 类型检查与静态不变量检查；如需运行依赖网络的测试夹具，设置 `OW_NET_FIXTURES=1`。

浏览器端到端测试（**390+ 份 Playwright E2E 用例**，`tests/`）与独立截图工具的使用方式见 [`tools/local/README.md`](tools/local/README.md)。

---

## 技术栈与目录结构

- **界面框架**：[Svelte 5](https://svelte.dev/)（runes）+ TypeScript + [Vite](https://vite.dev/)
- **图形渲染**：[PixiJS 8](https://pixijs.com/)（WebGL）
- **音频与存储**：Web Audio API、Web Workers、IndexedDB（`idb-keyval`）、`fflate`（ZIP 解压）、`lzma-js-simple-v2`（`.osr` 编解码）

```text
src/
├── audio/        # Web Audio 音频引擎、打击音、保音高变速、滤波
├── beatmap/      # .osu/.osz 解析、滑条路径近似、叠放与时间点
├── difficulty/   # 四模式难度与星级计算 + Web Worker + 官方测试向量核对
├── engine/       # 音频时钟、PixiJS 生命周期、背景与故事板舞台
├── i18n/         # 多语言（en / zh / ja / ko）
├── modes/        # 四模式规则逻辑与 WebGL 渲染器（osu / taiko / catch / mania）
├── mods/         # Mod 目录、自定义设置、个人预设、.NET 种子随机
├── replay/       # .osr 编解码、回放录制/播放、Autoplay 生成器
├── roam/         # 漫游推荐流与电台（推荐算法移植自 lEttEr93/OsuRoam，MIT）
├── scores/       # 本地成绩持久化与排行榜
├── scoring/      # 计分器、血量衰减、评级与 UR
├── screens/      # 片头、主菜单、选歌、开局过渡、游玩与结算屏
├── settings/     # 设置项 Schema、持久化与设置面板
├── shell/        # 顶部工具栏、通知、点唱机、浮层与图标
├── skin/         # .osk 皮肤加载器 + 原创 SVG 与合成 PCM 默认皮肤
├── storage/      # IndexedDB 曲库与导入流程
└── storyboard/   # .osb / 内嵌故事板解析与求值引擎
```

延伸技术文档：
- [`docs/ALGORITHMS.md`](docs/ALGORITHMS.md) —— 规则、难度、计分与判定算法笔记
- [`docs/FORMATS.md`](docs/FORMATS.md) —— `.osu` / `.osz` / `.osb` / `.osr` / `.osk` 格式文档
- [`CLAUDE.md`](CLAUDE.md) —— 工程约定、参照树读法与素材版权不变量

---

## 参与贡献

欢迎提交 Issue、Parity 差异报告与 Pull Request！动手前请阅读：

- [`CONTRIBUTING.md`](CONTRIBUTING.md) —— 开发环境、Parity 协作流程、硬性版权/许可证边界与[分支约定](CONTRIBUTING.md#branches)
- [`ROADMAP.md`](ROADMAP.md) —— 社区路线图（海内外平台规划、移动端适配与玩法、生成式曲/谱/演出玩法、官方功能追赶，以及「所有收益公开并全额支持 osu! 官方 ppy」承诺）
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) —— 社区行为准则
- [`SECURITY.md`](SECURITY.md) —— 安全模型与漏洞私密报告方式

---

## 许可证与第三方声明

本项目源代码受 **[osu!next 源代码许可协议](LICENSE)**（强制原样归属、禁止换皮重命名与非商业授权）约束。

- **强制原样归属要求**：任何针对本代码库（或其任意部分）的使用、Fork、修改、再分发、封装或部署/托管行为，均必须在打开其源码主页、构建产物及任何后续产物的第一眼可见位置原样保留 `osu!next` 项目标识及以下四条链接，且不得删改、隐藏或换皮重命名：
  - 项目仓库：<https://github.com/LingXuanYin/osu-next>
  - 项目官网：<https://osu-next.anti-entropy.link/>
  - 上游 osu! 仓库：<https://github.com/ppy/osu>
  - 上游 osu! 官网：<https://osu.ppy.sh/>
  - 若包含或部署漫游推荐流功能（`src/roam/`），亦须同步原样保留上游仓库链接：<https://github.com/lEttEr93/OsuRoam>（MIT）。
- **非商业；上架收益全额支持 ppy**：未经 LingXuanYin 事先书面明确许可，禁止用于广告变现、付费墙、收费托管等商业用途。上架第三方应用商店或小游戏/小程序平台须公示由此产生的全部收益，扣除税费、平台抽成与支付手续费后 100% 用于支持 ppy。
- 核心逻辑与算法移植自 [ppy/osu](https://github.com/ppy/osu)（MIT）、[ppy/osu-framework](https://github.com/ppy/osu-framework)（MIT）、[dotnet/runtime](https://github.com/dotnet/runtime)（MIT）与 [lEttEr93/OsuRoam](https://github.com/lEttEr93/OsuRoam)（MIT）。
- 完整的上游版权声明、打包依赖许可证、字体许可（SIL OFL 1.1）与图标署名（CC BY 4.0）均详见 [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)。
- **素材版权边界**：官方 `osu-resources` 并非 MIT 授权，本项目**永不使用**。内置默认皮肤贴图均由运行期纯 ASCII SVG 生成，默认打击音均为手写合成的 16-bit PCM WAV。
