# Privacy Policy · 隐私政策

**Effective Date / 生效日期:** 2026-12-06  
**Project / 项目:** osu!next (`https://osu-next.anti-entropy.link/`, `https://github.com/LingXuanYin/osu-next`)

osu!next is an independent, unofficial open-source browser port of osu!lazer and is **not** affiliated with or endorsed by ppy Pty Ltd.

---

## 1. Data We Collect · 我们收集的数据

We do **not** run our own user-tracking servers, analytics databases, or advertising SDKs, and we do **not** sell or share personal data.

### Web & Standalone Channels (Website, itch.io, Neta Studio, Cohub, etc.)
- Game settings, imported beatmaps, skins, replays, and local scores are stored **locally in your browser** (`IndexedDB` / `localStorage`).
- If you choose to sign in with an osu! account on the official website, authentication is handled via osu! OAuth strictly to access osu! APIs on your behalf.

### Reddit App (Devvit Web — `su-webo`)
- **Saved progress (Redis):** For signed-in Reddit users, game settings, local scores, favorites, and mod presets are stored in Reddit's Devvit Redis storage keyed by your Reddit user ID strictly so your settings and scores persist across app updates. Signed-out viewers store settings locally in browser storage only.
- **Beatmap mirror requests (HTTP proxy):** When you search, preview, or download beatmaps inside the Reddit app, the Devvit server sends read-only `GET` requests to the public osu! beatmap mirror and asset hosts documented in the app (`catboy.best`, `osu.direct`, `api.sayobot.cn`, `dl.sayobot.cn`, `assets.ppy.sh`, `b.ppy.sh`). No Reddit user credentials or personal profile data are sent to these external hosts.

## 2. Data Retention & Deletion · 数据留存与删除

- Browser-stored data can be cleared at any time through your browser settings.
- If you want your Devvit Redis saved settings/scores deleted, open an issue at https://github.com/LingXuanYin/osu-next/issues or uninstall/clear app data on Reddit.

## 3. Contact · 联系方式

For privacy questions or deletion requests, please open an issue at:
- GitHub Issues: https://github.com/LingXuanYin/osu-next/issues
- Author on X: https://x.com/YGNC232031/status/2127267299203960899

---

### 中文摘要

osu!next 是独立非官方开源项目，不运营自有追踪或广告服务器，不出售或共享用户个人数据。网页端数据均保存在本地浏览器（`IndexedDB` / `localStorage`）。在 Reddit（Devvit）版本中，仅使用 Reddit 官方 Devvit Redis 按用户保存设置、本地成绩、收藏与 Mod 预设（避免应用更新后清零）；搜谱/封面/试听仅以只读 `GET` 请求访问公开谱面镜像站，不向外部站点发送任何 Reddit 账号或个人信息。如需删除数据或咨询隐私问题，请在 https://github.com/LingXuanYin/osu-next/issues 提交 Issue。
