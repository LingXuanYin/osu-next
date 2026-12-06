# 抖音兴趣卡：su!webo 节奏点圈（`channel/douyin-ai`）

抖音的兴趣卡要求用 Taro + React + Lynx 写，不允许 WebView / iframe，也不允许请求外站，所以没法直接嵌整个 su!webo。这里是另写的一个轻量 Canvas 2D 小游戏：只有点圈一种玩法，曲子是现场合成的（「脉冲跑者」，128 BPM，约 36 秒），品牌只用 su!webo。

- 卡片在 `opencard/`，落地页在 `src/`，服务端在 `server/`。游戏逻辑在 `opencard/src/game/`，`src/game/` 是同一份代码的副本。
- 工程骨架由平台的 `interest-card-cli` 生成。本目录同步自本机工作区 `_private/tools/release/workspaces/douyin-ai-card`，不含 `node_modules/`、`.dycard/`（平台登录态与项目绑定）、`.env*`，也不含平台随工程下发的 agent skills。
- 平台的 `verify`、预览和送审都要先 `interest-card-cli push` 到云端沙箱再做，由发布会话负责。
- `feed/feed-card.json` 里的背景乐、背景图和 `PageURL` 要用平台工具生成，目前还是模板值或空值。
- 第一版的交付报告（本地单测、截图、已知问题）不进仓库。
