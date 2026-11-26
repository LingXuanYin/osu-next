# 286：转开源前在集成分支上整理当前代码（MIT、声明、README、脚本路径）

**Status:** done

**类别**：enhancement（发布） · **区域**：仓库根、tools/、少量 src 与 tests
**来源**：所有者 2026-11-19 裁定：保留迭代历史，新开公开仓库，改用 MIT，转为开源项目继续开发。依据是 2026-11-19 的开源就绪审计；审计结果在 leader 本地 `.tmp/oss-audit/result.json`，下文已摘出要点。产品改名另开票，本票不碰名字。

## Agent Brief

**Category:** enhancement
**Summary:** 逐项完成以下改动，每项单独提交，提交信息以 `286` 开头。

1. **授权改为 MIT**
   - 根目录 `LICENSE` 换成标准 MIT 全文，版权行写 `Copyright (c) 2026 LingXuanYin`。
   - `package.json` 的 `license` 改为 `"MIT"`。
   - 用 `git grep -n -i "polyform\|source-available\|SEE LICENSE"` 找出所有说「PolyForm / source-available / 不是开源」的文字，逐处改写，覆盖 README、CLAUDE.md、THIRD-PARTY-NOTICES.md、docs。
   - CLAUDE.md 的「本项目自己的许可证」一节改写为 MIT 版：保留「禁止引入 copyleft 依赖」这条规则，理由改为「保持与 MIT 和上游 ppy/osu 一致的宽松授权」。
2. **补全 THIRD-PARTY-NOTICES.md**
   - dotnet/runtime（MIT，`Copyright (c) .NET Foundation and Contributors`），对应 `src/mods/dotnetRandom.ts` 与 `src/modes/mania/columnTransforms.ts`。
   - mattpocock/skills（MIT），对应 `.claude/skills/`，并入正文，不再只靠另一个文件指过去。
   - 打包进产物的传递依赖若有需要随附的授权文本（OFL 字体、Apache 等），一并核对补齐。
3. **整理 `tools/` 下的脚本路径**
   - 相关 `.gitignore` 规则同时按下面第 6 项整理。
4. **网络单测改成手动开启**：`src/difficulty/osu/calculator.test.mts:237-250` 现在会在单测里下载真实社区谱面（osu.ppy.sh/osu/801165）。改为只有设置环境变量（例如 `OW_NET_FIXTURES=1`）才跑，默认跳过并说明原因；`npm run check` 不再联网。
5. **ppy 夹具与规则对齐**：`src/beatmap/stacking.test.mts:73-75` 的注释写「不得使用真实谱面」，但仓库里有几份 ppy 测试夹具是真实谱面的极小片段（MIT 随 ppy 仓库分发）。把注释改成实际规则：允许 ppy 随 MIT 分发的测试夹具原样使用，不得加入其他真实谱面。
6. **`.gitignore` 整理**：补上 `.env`（保留 `!.env.pages`）、`coverage/`、`.impeccable/` 下的本地缓存文件、`.claude/settings.local.json`、`.claude/worktrees/`。说明性注释改成中性措辞，不写内部流程叙述。
8. **README.md** 重写，取代现在的 Vite 模板文字。中文为主，附简短英文段，内容包括：
   - 项目是什么：浏览器里的 osu!lazer 逻辑移植，四模式，本地导入 `.osz`，无后端；
   - 非官方声明：与 ppy Pty Ltd 无关，「osu!」是 ppy 的商标；
   - 怎么跑：`npm ci`、`npm run dev`、`npm run check`、e2e 入口指向 `tools/local/README.md`；
   - 授权：MIT，以及第三方声明的位置；
   - 开发流程：票与 spec 放在 `.scratch/rebuild/`，以 `CLAUDE.md` 为准。

   产品名暂时沿用现名，等改名票统一改。

**不做**：产品改名与 logo、`src/settings/projectLinks.ts` 与 `tools/check-pages-dist.mjs` 的公开仓库链接逻辑（取决于新仓库名，归改名票）。

**Acceptance criteria:**
- [ ] `git grep -n -i "polyform\|source-available"` 只剩写明历史沿革的那一处，或者为 0。
- [ ] 断网（或不设开关）时 `npm run check` 退出 0。
- [ ] 报告写明每一项改了什么。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `999ea15c`。报告 close-2026-11-14/c-oss.md；八项全做，合并后 check 退出 0（9943 passed、1 skipped，跳过的是联网用例）。
