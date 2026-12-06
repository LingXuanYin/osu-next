# 小红书（rednote）小工具版

分支 `rednote` 在同一份游戏代码上加了一个构建目标：把 su!webo 打成小红书「小工具」的离线 zip 包。
小工具是离线 H5 容器，规则见小红书的小工具开发文档；下面只记本仓为了满足这些规则做了什么。

## 构建

```
npm run build:rednote    # 生成内置谱面 → vite build --mode rednote → 自检并打包
```

产物：`dist-rednote/`（解包后的目录）与 `dist-rednote.zip`（上传用，`index.html` 在 zip 根）。两者都不进 git。
第一次构建会从 OutFox Serenity 仓库下载内置谱面的原始素材到 `.tmp/rednote-src/`（要能访问 GitHub），需要本机有 `ffmpeg`。

## 与网页版的差异

构建期（`vite.config.ts` 里挂在 `mode === 'rednote'` 上的几个插件）：

- 只出经典脚本：IIFE 单文件 `assets/app.js`、ES2017、相对路径，CSS 由脚本注入；不产出 worker 分包与 source map。
- 不打包网页字体（Manrope / Noto Sans SC / KR），界面用系统字体。
- 引入 `pixi.js/unsafe-eval`：容器的 CSP 不允许 eval。
- 入口 HTML 去掉站点的 SEO 元数据与内联 JSON-LD，脚本放 body 末尾。

运行期（`src/rednote/platform.ts` 的 `IS_REDNOTE`）：

- 存储：IndexedDB 换成内存 + `xhs.miniTool.setStorage`（`src/rednote/rednoteKvStore.ts`）。持久化设置、成绩记录、收藏、Mod 预设、已游玩与隐藏标记；谱面库与回放只在内存里。
- Worker：全部走各模块已有的同线程回退（变速的时间伸缩补了一条同线程路径）。
- 点唱机：容器不允许 `<audio>` 播 blob 媒体，改用 Web Audio 播（`src/rednote/webAudioJukeboxHost.ts`）。
- 内置谱面：启动时导入一首（`src/rednote/bundledBeatmap.ts`），四个模式都有难度。素材与授权见 `THIRD-PARTY-NOTICES.md`。
- 隐藏的入口：导入 `.osz` / 皮肤、谱面列表（镜像站）、漫游、osu! 账号、首次运行向导、站外链接。

## 已知偏离

- catch 模式的随机数用 BigInt，降不到规范要求的 Chrome 61 基线；容器要求 Android 10+，实际 WebView 远高于此。
- 回放不保存（容器本地缓存单 key 1 MB、总共 10 MB）。
- 只做过本机浏览器模拟（严格 CSP、无 IndexedDB / Worker、fetch 全拒），没有在创服平台模拟器与真机上验证过。
