# osu!next Community Roadmap · 社区路线图

> **osu!next** is an independent, unofficial community project and is **not** affiliated with or endorsed by ppy Pty Ltd.
>
> **osu!next** 是独立的非官方社区项目，与 ppy Pty Ltd 无关联、亦未获其认可。

---

## Overview · 全景演进路线

```mermaid
flowchart LR
  subgraph P1["Phase 1 · Multi-Platform Official Launch"]
    direction TB
    A1["Domestic Web Containers<br/>Bilibili Toy / Xiaohongshu Mini-Tool<br/>Neta Studio / Cohub"]
    A2["Global Community Launch<br/>itch.io / Discord Activities<br/>Reddit Devvit"]
    A3["Attribution & Credits<br/>First-Glance 4 Links + OsuRoam"]
  end

  subgraph P2["Phase 2 · Mobile Adaptation"]
    direction TB
    B1["Multi-Touch & Low-Latency Input<br/>Mobile Web Audio Unlock & Offset"]
    B2["Responsive & Orientation UX<br/>Container Bridges / Douyin Mini-Game SDK"]
    B3["PWA Offline Support<br/>Compact HUD & Touch Roam UI"]
  end

  subgraph P3["Phase 3 · Mobile-Native Gameplay"]
    direction TB
    C1["Touch-First Ruleset Controls<br/>Mania Multi-Finger / Taiko Zones<br/>Catch Direct Drag / Std Touch"]
    C2["Portrait Quick-Play & Roam Feed<br/>Gesture Skip & One-Hand Casual Mode"]
    C3["Mobile Social Distribution<br/>Telegram Mini Apps & Score Cards"]
  end

  subgraph P4["Phase 4 · Generative Gameplay & Creator Ecosystem"]
    direction TB
    D1["Generative Music<br/>Copyright-Clean Original Tracks"]
    D2["Generative Beatmapping<br/>Beat-Aligned 4-Mode Auto-Mapping"]
    D3["Generative Visuals & Storyboards<br/>Auto Storyboard & Live Effects"]
    D4["Open Creator APIs & Agent Skills<br/>Auto-Create Music, Charts & Visuals on AI Platforms"]
  end

  subgraph PARITY["Continuous Track · osu!lazer Upstream Parity"]
    direction LR
    E1["4-Mode Feel, Timing & Rendering Parity"]
    E2["Mod, Skin & Storyboard Compatibility"]
    E3["OAuth & Official Ecosystem Integration"]
  end

  P1 --> P2 --> P3 --> P4
  PARITY -. Ongoing across all phases .-> P1
  PARITY -. Ongoing across all phases .-> P2
  PARITY -. Ongoing across all phases .-> P3
  PARITY -. Ongoing across all phases .-> P4
```

---

## 1. Platform Distribution · 上架与分发平台

### Domestic Channels · 国内渠道

| Platform · 平台 | Format · 形态 | Plan · 推进计划 | Priority |
| --- | --- | --- | --- |
| **Bilibili Toy** | B 站站内网页互动玩具（视频一键挂载） | 首批官方正版上架，配合视频内容与 UP 主生态导流 | **P0** |
| **小红书小工具 (Rednote Mini-Tool)** | 笔记 / 评论区挂载，站内离线容器即点即玩 | 轻量单包构建、横屏与触屏引导、漫游电台快速试玩 | **P0** |
| **Neta Studio / Cohub** | 泛二次元互动创作生态与 Web Works 托管 | 已原样上线，后续探索开放创作接口与 Agent Skills 联动 | **P1** |
| **抖音 · 抖音小游戏** | 字节开放平台标准小游戏（视频/直播挂载） | 移动端适配与渲染优化成熟后评估接入（注：抖音 AI 兴趣卡因禁 WebView/DOM 无法原样运行 `osu!next`，已放弃） | **P2** |

### Global Channels · 海外渠道

| Platform · 平台 | Why · 推荐理由 | Notes · 备注 | Priority |
| --- | --- | --- | --- |
| **itch.io** | Zero-gate HTML5 indie hub; no forced ad SDK, no exclusivity; natural fit for open-source web games | Supports full CI/CD publishing via official `butler` CLI | **P0** |
| **Discord Activities** | Core overseas osu! community lives in Discord voice channels & servers; ideal for Roam radio & future social/multiplayer features | Runs via Discord URL Mapping pointing to our web origin | **P1** |
| **Reddit Devvit** | Playable interactive posts directly inside subreddits for zero-friction discovery | Full-capability Devvit Web app: server-proxied beatmap search & no-video `.osz` download, Redis score persistence, and per-post/subreddit leaderboards | **P1** |
| **Newgrounds** | Classic browser/rhythm-game community with low publishing friction | Community showcase & archival presence | **P2** |
| **Telegram Mini Apps** | Instant mobile launch inside chats once mobile touch controls are ready | Zero-install mobile sharing backed by our web origin | **P2** |
| **Game Jolt** | Additional indie HTML5 web-game community mirror | Optional secondary mirror | **P2** |

> *Commercial ad-network / exclusivity portals (such as Poki, CrazyGames, or invite-only YouTube Playables) are intentionally deferred because mandatory ad SDKs, web exclusivity clauses, or strict third-party music/IP policies conflict with our non-commercial community positioning.*

---

## 2. Core Engineering Tracks · 核心研发主线

### Track 1: Mobile Adaptation · 移动端适配
- Multi-touch (`PointerEvent` / `TouchEvent`) low-latency input pipeline and mobile WebView audio-unlock + offset calibration.
- Safe-area handling, orientation guidance/lock, container storage compatibility, and compact touch-friendly HUD / Song Select / Roam layouts.
- Progressive Web App (PWA) installability and offline local-library play.

### Track 2: Mobile-Native Gameplay · 移动端原生玩法开发
- Touch-tailored controls for all four rulesets: multi-finger `osu!mania` lanes, drum-zone `osu!taiko`, direct-drag `osu!catch`, and touch-friendly `osu!standard` options.
- Bite-sized mobile Roam Radio flow: swipe-to-skip songs, seamless mid-song jump-in, and shareable result cards.

### Track 3: Generative Gameplay & Creator Ecosystem · 生成式玩法与创作生态（曲 · 谱 · 演出 · 开放接口）
- **Music (曲):** Explore AI-generated original tracks to provide a copyright-clean built-in music library usable on every platform without external beatmap dependencies.
- **Beatmaps (谱):** Beat/onset-aligned procedural & AI-assisted chart generation across all four rulesets with controllable star rating and density.
- **Staging & Visuals (演出):** Automated Storyboard (`.osb`) and reactive visual effect generation synced to track energy and structure.
- **Creator APIs & Agent Skills (开放创作接口与 Skill):** On platforms that provide built-in generative capabilities (such as Neta Studio, Xiaohongshu, and other AI-native creative hubs), expose standardized import/generation interfaces and Agent Skills so creators and AI agents can automatically compose music, generate playable beatmaps, design backgrounds/storyboards, and publish custom playable packs straight into osu!next.

### Track 4: osu!lazer Upstream Parity · 官方功能追赶（持续主线）
- Ongoing alignment with [ppy/osu](https://github.com/ppy/osu) across gameplay feel, visual polish, mod edge cases, `.osk` skins, and `.osb` storyboards.
- Deeper integration with official osu! OAuth search, leaderboards, and Roam taste profiling, plus future community modes (daily challenges, replay sharing, lightweight multiplayer).

---

## 3. Attribution & Updates · 归属与动态

- **Attribution First · 归属与导流:** Every official release retains verbatim links to [osu!next](https://osu-next.anti-entropy.link/), [LingXuanYin/osu-next](https://github.com/LingXuanYin/osu-next), [ppy/osu](https://github.com/ppy/osu), [osu.ppy.sh](https://osu.ppy.sh/), and [lEttEr93/OsuRoam](https://github.com/lEttEr93/OsuRoam).
- **Author Updates · 作者动态:** Follow project updates on X: https://x.com/YGNC232031/status/2127267299203960899
