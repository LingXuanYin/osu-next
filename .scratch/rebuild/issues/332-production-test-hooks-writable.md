# 332：线上构建带着可写的测试钩子

**Status:** ready-for-agent

**类别**：bug（发布质量） · **区域**：构建 / 测试钩子
**来源**：2026-11-23，输入时序诊断的旁支发现。

## 现象

- 线上 Pages 主包 `index-C0l5kpna.js`（构建自 `e24398720`）含 97 个不同的 `__ow*` 名字，其中有可写的 `__owRequestSeek`（`src/screens/Gameplay.svelte:2679`）和 `__owSetBackdropVisual`（`src/engine/backdrop/hooks.ts:33`）。
- 玩家可以在控制台调用它们改游戏状态，本地成绩的可信度受影响。

## 待定

1. 列出全部钩子，分成只读和可写。
2. e2e 跑的是生产构建，直接剥掉钩子会让测试失效。要定的是怎么分：单独的测试构建模式，还是只在 Pages 构建里去掉可写钩子。
3. 要不要挡公开发布，由 leader 看完清单后定。

## Agent Brief（2026-11-24 leader 分诊）

**Category:** bug（发布质量）
**排期：** 排在 301 合入之后。301 新增了一个钩子，改动又紧贴 `SongSelect.svelte`、`Toolbar.svelte` 里现有的钩子。
**不挡公开发布：** 成绩只存在玩家自己的 IndexedDB 里，开发者工具本来就能改，也没有后端，这些钩子没有带来新的能力。产物静态扫描没有发现本机路径、机器名或私有服务。

**盘点（`4acdc89e2` 的主包）：** 105 个 `__ow*` 钩子，其中 26 个可写（15 个可调用写入、4 个返回活对象、7 个注入口）。直接影响成绩的是 `__owRequestSeek`、`__owGameplayRuleset`，间接影响的是 `__owReplayFailAudioCtx`。

**方案：** 编译期开关 `__OW_TEST_HOOKS__`。`npm run build` 和 Pages 构建都去掉钩子（README 让别人自行托管默认构建，只改 Pages 不够），e2e 改用 `--mode e2e`，产物与今天的默认构建逐字节相同，所以现有 spec 不用改。内存构建原型：发布包的 `__ow` 名字从 105 降到 0，JS 少 15,341 字节。

### T1：钩子进编译开关，发布产物不含 `__ow`

**范围：**
- `vite.config.ts`：`testHooks = command === 'serve' || mode === 'e2e'`，define `__OW_TEST_HOOKS__`；e2e 模式钉住 `import.meta.env.MODE`。
- `tools/local/lib.mjs:94-95`：两条构建命令都加 `--mode e2e`。
- `package.json`：新增 `build:e2e`，`test:smoke` 改用它，`build:pages` 串上产物检查。
- Node 全局：`src/i18n/unitTestLocale.mts`、`playwright.config.ts` 各设 `globalThis.__OW_TEST_HOOKS__ = true`（能否覆盖 worker 进程没有实测，先验证）。
- app、tests、unit 三份 tsconfig 都能看到类型声明。
- 全部钩子的安装、卸载、注入口读取放进守卫（约 155 处，38 个模块）。不抽新模块，不改钩子行为。
- 改掉 `__owGameplayRuleset`「只读」的错误注释。
- `tools/check-pages-dist.mjs`：产物 JS、HTML 里出现 `__ow` 就失败。
- `tools/local/README.md`、`CLAUDE.md`、`playwright.isolated.config.ts` 的手动构建命令改成 e2e 模式，并写明新钩子必须在守卫内。

**Acceptance criteria:**
- [ ] `npm run build` 和 `npm run build:pages` 的全部 JS、HTML 里 `__ow` 出现 0 次。
- [ ] 红绿：去掉一处守卫，`build:pages` 必须失败。
- [ ] `vite build --mode e2e` 的全部 JS 与改动前同一基线提交的默认构建逐字节相同（比 SHA-256），不一致要逐处解释。
- [ ] 不压缩比较开关 true 与 false：有变化的模块全部是带守卫的文件。
- [ ] `npm run check` 通过；远端全量门禁与基线一致；`tests/` 没有改动。
- [ ] `npm run dev` 下钩子仍然存在（抽查一个）。

### T2：对去钩子的发布包跑真实流程

**范围：**
- `tools/local/e2e.mjs`、`lib.mjs` 增加可选参数 `--release`（用默认构建），构建来源记录要区分它，防止 `--no-build` 混用。不带这个参数时行为不变。
- 新增 `tests/332-release-no-hooks.spec.ts`，只在该参数下运行：启动、主菜单、导入短谱面、选歌、autoplay 打完、结算页，全程只靠 DOM。每个屏幕断言 `window` 上没有 `__ow` 开头的属性，全程没有 pageerror。
- 真实 Pages 字节：用 `tools/local/pages-serve.mjs` 带 `/suwebo/` 前缀起服务，启动到主菜单，断言同样两条。

**Acceptance criteria:**
- [ ] 新 spec 在 `--release` 包上通过（远端）。
- [ ] 不依赖产品钩子的 15 个 spec 在 `--release` 包上通过：`02i-page-errors-third-party`、`125-intro-logo-flash`、`126-intro-cold-frames`、`163-toolbar-first-show-layout`、`169-toolbar-always-mounted`、`170-toolbar-slide-single-layout`、`182-menu-expand-single-layout`、`182-toolbar-clock-idle-when-hidden`、`187-menu-button-layout-space`、`200-event-frame-phase`、`239-closed-drawer-no-top-writes`、`265-boot-loading-spinner`、`282-intro-cold-start`、`46d2b-tip-wrap`、`87-restart-sound-probe`。有失败先分清是 spec 依赖了别的东西，还是去钩子弄坏了产品。
- [ ] Pages 字节在 `/suwebo/` 下启动到主菜单，没有 pageerror，`window` 上没有 `__ow`。
- [ ] 不带 `--release` 时，构建命令和产物与 T1 之后一致。

## Comments

- 2026-11-25 leader：342 新加的测试钩子 `__owHitErrorLines`（`src/screens/hud/hitErrorLinesHook.ts`）在生产构建里注册，收口时一并纳入。
