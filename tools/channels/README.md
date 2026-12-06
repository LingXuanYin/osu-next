# 渠道构建（小红书小工具、Reddit Devvit）

`channels/integration` 在同一份游戏代码上加了几个离线渠道的构建目标，各渠道分支（`rednote`、`channel/*`）从它派生。
运行期开关在 `src/channel/platform.ts`（`CHANNEL` 与按渠道逐项填写的能力表 `CHANNEL_CAPS`：谱面列表、服务端代理、漫游、账号、文件选择、IndexedDB、宿主存储、内置谱面、blob 媒体、首次运行向导），构建期差异在 `vite.config.ts` 的渠道模式里。

## 构建

```
npm run build:rednote    # 生成内置谱面 → vite build --mode rednote → 自检并打成 dist-rednote.zip
npm run build:devvit     # 生成内置谱面 → vite build --mode devvit → dist-devvit/（由 channel/reddit-devvit 的 Devvit 工程接走）
```

产物 `dist-<渠道>/`、`dist-rednote.zip` 都不进 git，交付一律先发 GitHub Release。
第一次构建会从 OutFox Serenity 仓库下载内置谱面（《Halcyon》，Akako Hinami）的原始素材到 `.tmp/channel-src-halcyon/`（要能访问 GitHub），需要本机有 `ffmpeg`。

## 与网页版的差异

构建期（两个渠道相同）：

- 只出经典脚本：IIFE 单文件 `assets/app.js`、ES2017、相对路径，CSS 由脚本注入；不产出 worker 分包与 source map。
- 不打包网页字体（Manrope / Noto Sans SC / KR），界面用系统字体。
- 引入 `pixi.js/unsafe-eval`：容器的 CSP 不允许 eval。
- 入口 HTML 去掉站点的 SEO 元数据与内联 JSON-LD，脚本放 body 末尾。

运行期：

- 存储：IndexedDB 换成内存 + 宿主存储（`src/channel/hostKvStore.ts`）。小红书用 `xhs.miniTool.setStorage`，Devvit 用 localStorage（应用更新后会清空）。持久化设置、成绩记录、收藏、Mod 预设、已游玩与隐藏标记；谱面库与回放只在内存里。
- Worker：全部走各模块已有的同线程回退（变速的时间伸缩补了一条同线程路径）。
- 点唱机：改用 Web Audio 播（`src/channel/webAudioJukeboxHost.ts`），不用 blob 媒体。
- 内置谱面：启动时导入一首（`src/channel/bundledBeatmap.ts`），四个模式都有难度。素材与授权见 `THIRD-PARTY-NOTICES.md`。
- 隐藏要联网的入口：谱面列表（镜像站）、漫游、osu! 账号、首次运行向导。小红书另外隐藏导入 `.osz` / 皮肤（文件选择器只能选图片与视频）。
- 主菜单的 LICENSE 归属块照常显示；渠道构建不显示「第三方部署」提示（由本项目自己发布到宿主平台）。

## 已知偏离

- catch 模式的随机数用 BigInt，降不到小红书规范要求的 Chrome 61 基线；容器要求 Android 10+，实际 WebView 远高于此。
- 回放不保存。
- 只在本机浏览器里模拟过（严格 CSP、无 IndexedDB / Worker、fetch 全拒），没有在各平台的模拟器与真机上验证过。
