# c-oss：286 转开源前整理

分支 `impl/c-oss`，基于集成分支 <pruned>，交付前并入 2eefffca。不改产品行为；没有 e2e 行为改动，所以没有先红用例。

## 逐项

1. **授权改 MIT**（9248b6e3）：`LICENSE` 换标准 MIT 全文，`Copyright (c) 2026 LingXuanYin`；`package.json` 与 `package-lock.json` 的 `license` 改 `"MIT"`；
   `CLAUDE.md` 「本项目自己的许可证」一节改写（保留禁 copyleft 依赖，理由改为与 MIT 及上游 ppy/osu 一致），`PRODUCT.md:42` 同步；
   `src/mods/pitchPreservation.ts:34` 与 `tests/helpers/pngTools.ts:55` 两处注释里的 PolyForm 说法改掉。
   `git grep -n -i "polyform\|source-available"`（排除 `.scratch`）只剩 `CLAUDE.md:78` 一处历史沿革。
   `.scratch/` 下的历史票面、报告里的旧说法没动（历史记录）。
2. **THIRD-PARTY-NOTICES.md**（<pruned>）：新增 dotnet/runtime（`Copyright (c) .NET Foundation and Contributors`，对应 `src/mods/dotnetRandom.ts`，
   `columnTransforms.ts` 经它间接使用）；mattpocock/skills（MIT，`Copyright (c) 2026 Matt Pocock`，并入正文）；
   ppy 测试夹具一节；运行时依赖表扩到全部会进产物的传递依赖（`package-lock.json` 里的非 dev 项，版权行逐个读自 `node_modules/*/LICENSE`，
   无 LICENSE 文件的 `@pixi/colord`、`lzma-js-simple-v2` 等用 package.json author 或上游说明）；
   Apache-2.0、ISC、BSD-3 的文本出处。
   - 字体（Poppins、Noto Sans SC）与 Font Awesome 的声明原有且完整，未改。
3. **脚本路径整理**（892d2c25）：GPU 启动参数模块 `chromium-gpu-args.mjs` 与 `.d.mts` 放在 `tools/local/`；
   `playwright.isolated.config.ts:9` 等 import 更新；
   `tools/local/e2e.mjs`、`shot.mjs`、`README.md`、`tests/20h-mania-judgements.spec.ts` 里的路径引用同步；
   相关注释同步（不动代码）。
4. **网络单测手动开启**（1090080f）：`src/difficulty/osu/calculator.test.mts` 的 801165 用例在 `OW_NET_FIXTURES !== '1'` 时 `t.skip` 并写明原因；
   设 `OW_NET_FIXTURES=1` 才联网（缓存目录与无网跳过逻辑不变）。该文件 26 条：25 通过、1 跳过、0 失败。
   全仓单测里没有别的 `fetch('http…')`。
5. **夹具规则**（ffc89347）：`src/beatmap/stacking.test.mts:73-75` 注释、`CLAUDE.md:76`、`PRODUCT.md:43` 改成实际规则
   （ppy 随 MIT 分发的测试夹具可原样使用，不得加入其他真实谱面）。
   注：`TestStackingEdgeCaseTwo` 的内嵌三行摘录本身在 ppy 的 MIT 源码里；本仓不照搬它是因为结果取决于 float32 AR，用整数边界场景更清楚（原有设计，没改用例）。
6. **`.gitignore`**（892d2c25）：补 `.env`、`.env.*`（保留 `!.env.pages`）、`coverage/`、`.impeccable/hook.cache.json`、`.claude/settings.local.json`、`.claude/worktrees/`；
   旧的本地环境文件规则删除；各段注释改中性措辞。已用 `git check-ignore -v` 核对新规则生效，`.env.pages` 仍被跟踪。
   `.impeccable/live/`、`config.local.json` 原有；`critique/` 仍入库。
7. **design/README.md**（<pruned>）：把两处 `<repo>/design` 换成 `<仓库根>/design`。
8. **README.md**（本批最后一次提交）：替换 Vite 模板文字；中文为主，含项目简介、非官方声明、`npm ci / dev / build / check`、e2e 入口指向 `tools/local/README.md`、
   `OW_NET_FIXTURES`、MIT 与第三方声明位置、开发流程指向 `.scratch/rebuild/` 与 `CLAUDE.md`、简短英文段。产品名仍是 osu!web。

## 验证

- `npx playwright test -c playwright.isolated.config.ts --list`：改过 import 的 spec 正常加载。
- `npm run check`：见文末。
- 没有 `.svelte` / CSS 改动，所以不跑 impeccable、不截图。

## 未动（票面「不做」与范围外）

- 产品改名与 logo、`src/settings/projectLinks.ts`、`tools/check-pages-dist.mjs`。
- 范围外发现见返回消息。

## check 末尾 20 行

`npm run check` 退出 0（含并入 2eefffca 之后）：单测 9944 条，9943 通过、1 跳过（801165 联网用例）、0 失败；`test:tools` 9/9。末尾：

```
✔ 缓存里已有本次开机的 LUID：直接用，不再探测 (514.7803ms)
✔ 父进程已交接结果（HANDOFF_ENV）：直接用，不探测、不写缓存；空串就是没有独显 (1.6924ms)
✔ HANDOFF_ENV 不是 LUID：报错，不静默退回探测 (4.9105ms)
✔ 运行开头的说明：找到独显写 LUID；没用上独显是醒目的警告，写明读数不是独显读数 (2.0678ms)
ℹ tests 9
ℹ suites 0
ℹ pass 9
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 7591.9747
```
