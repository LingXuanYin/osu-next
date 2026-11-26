# 审计：端到端用例里「第二次导入后开局，开的是不是刚导入的那张」（审计方原文）

审计方：本会话派出的 haiku max 子 agent，2026-10-27 约 21:58Z 派发（[brief](2026-10-28-import-selection-brief.md)），约 22:37Z 交回。只读，没跑浏览器。下面是它返回文本的原样。leader 的结论：受影响的只有 `tests/32b-settings-reach-game.spec.ts:353`，第二局开错了谱，但断言只比同一局滚轮前后的音量，与开哪张谱无关，所以测的性质仍然成立；登记 D299 → 32c。审计途中它往工作树根写过一个临时文件 `.tmp-audit-none`，已由它自己删除。

---

## 审计结果（只读，未改任何文件）

文件路径前缀统一是 `<repo>/.claude/worktrees/leader-16c-s2s3/`，下文 `tests/…`、`src/…` 都在它下面。

- **受影响 1 个**：`tests/32b-settings-reach-game.spec.ts:353`（滚轮锁音量），该 spec 最后改动提交 `3295295`。
- **不明 0 个**。
- **安全 8 个**，文本上符合模式，但各有理由（见用例表）。

## 1. helper 表

**共享 helper（`tests/helpers/`，逐个读过）**

| helper | 文件:行（导入行） | 导入后选中刚导入的？ | 开局？ |
|---|---|---|---|
| importOszAndStart | catch19f-page.ts:24（:26） | 否，只等第一行难度可见 | 是，:30 直接开局 |
| startFixture | framebuffer36c.ts:93（:96） | 否 | 是，:99 |
| startFixtureNoWait | framebuffer36c.ts:288（:291） | 否 | 是，:294，不等 playfield |
| gotoGameplayWithHitchFixture | hitch19cDrive.ts:20（:34） | 否 | 是，:40 |
| importSets | jukeboxFlow.ts:35（:36） | 否，只等 beatmap-set 行数 | 否 |
| openLibraryWith | loader16b.ts:505（:507） | 否 | 否，调用方用 startFromSelect（:512–513）开 |
| startManageFixtureBeatmap | skin39c-manage.ts:264（经 :275） | 否 | 是，:266 |
| prepareManageFixtureStartButton | skin39c-manage.ts:273（:275） | 否 | 否，返回按钮由调用方点 |
| prepareManageFixtureColourStartButton | skin39c-manage.ts:283（:285） | 否 | 否，同上 |
| importSkipFixture | skipIntroFixtures.ts:197（:198） | 否 | 否；startSkipGameplay（:190）经 :209 开 |
| songSelectWithLibrary | songSelect43l.ts:14（:16） | 否，只等 beatmap-set 数为 3 | 否 |
| openLibrary | songSelect43m.ts:195（:198） | 否，`.ss-row.active` 唯一行是自动选中，不按标题选 | 否 |
| importOszProgressCard | toast38b.ts:182（:184） | 否 | 否 |
| startWithMods | visibility22h4.ts:34（:36） | 否 | 是，:46 |
| importOnly | visibility22h4.ts:376（:378） | 否 | 否 |
| beginPlay | visibility22h4.ts:396（经 startWithMods） | 否 | 是 |

只导入 `.osk` 的不计入：skin39c-manage.ts:257、toast38b.ts:132/145、catch19f-page.ts:35。

**spec 内本地导入 helper（约 72 个，自动扫描，未逐个读）**

- 同形 importOszAndStart（导入后直接开局，无选中）：19b:519、19d:41、19e:116、18d:251、18e:201、19b:checkHyperTrailColours:647、19f:startHyper:109、19h:openAnchor:87、39b:359、39c:407、39c-mania:63、39d×4（默认/mania/osu/taiko）。
- 导入后、开局前有点击（未核是什么）：18e:startWithMods:145、19h:52、21d:83、22d:90、24c:125、24e:161、24f:301 和 :637、24d:1458 和 :1751。
- 导入后直接开局：16c:382、32b:101、22h4:playToResults:29（if/else 两处 beginPlay，只执行一处）、22h4:playSGrade:82、36b:273、36c:335、46d2b:73、gameplay-hitsound-loops:126 和 :456、gameplay-pause-fail:29、19c:runCase:69、39b:playManiaLayeredNoteAndCheckSamples:910、39c-skin-manage:playAndSample:91。
- 只导入不开局：05b（openDeleteSetConfirm:74、uploadAndSelect:80、setupArmPage:626）、16b（openFixture:49、setup:51/45/43、setupListLoading:378）、22h4 openFor:26、27-2 importFixture:108、28e:52、35c（166、173）、38c:252、42:189、43c:40、43d（importFixture:38、importTwoDifficultySet:282）、43f（232、342）、43g:187、43h:202、43i:243、43j:130、43m（startLibrary:53、watchWhileGlobalMoves:603）、43o:196、43p（138、openRanking:215）、46a:113、46d2b:155、46e:104、46f:160、gameplay-rate-wiring:83。

## 2. 用例表（文本上 ≥2 次导入、且开局前没有选中）

| spec:行 | 用例 | 顺序 | 判断 | 理由 | 读数相同是否照样绿 |
|---|---|---|---|---|---|
| 32b-settings-reach-game.spec.ts:353 | 滚轮锁音量：…关闭后真的调音量 | 导入 sl.osz → 开局（363）→ 暂停「退出」回选歌（383，不刷新）→ 导入 sl2.osz（391）→ 开局（391），中间无选中 | **受影响** | sl2 是专门造的（`scroll-unlock`，832007），注释写「再开一局新的」，意图是玩刚导入的那张。开局不看选中，选中仍是 sl（推断，见第 4 节），实际开的是 sl | **会照样绿**：断言只比同一局内滚轮前后的 master 音量，与谱面无关，开错的 sl 也绿 |
| 39b-imported-skin-gameplay.spec.ts:699 | 同一页面会话内切换到导入皮肤 | 导入（708）→ 开局 → results-back（741）→ 导入 .osk → 导入同一构建器的 .osz（753）→ 开局 | 安全 | 两次是同一份 .osu 与音频（synthSoundDataUri 确定性生成），开的谱内容与刚导入的一致 | — |
| 39b-imported-skin-gameplay.spec.ts:956 | mania 旧版导入皮肤静音 layered 采样 | 导入+开局（963）→ results-back（969）→ 导入 .osk → 导入同一构建器的 .osz（976）→ 开局 | 安全 | 同上（buildManiaLayeredOsz） | — |
| 39c-catch-gameplay.spec.ts:1039 | 默认皮肤下落果实画 Argon 外观… | 导入（1050）→ 开局 → results-back（1066）→ 导入 .osk → 导入同一构建器的 .osz（1074）→ 开局 | 安全 | 同一谱内容 | — |
| 39c-catch-gameplay.spec.ts:1881 | 果汁流 droplet 比 fruit 小 | gotoSongSelect 整页刷新（1913）→ clearLibrary 删空（1916）→ 导入 JuiceStream（1917）→ 开局 | 安全 | 文本上两次导入，但第二次前整页刷新且删空库，导入后只剩一个集合，补位选中它 | — |
| 39c-catch-gameplay.spec.ts:1996 | droplet 导入贴图尺寸带 0.8 系数 | 同 1881 结构：刷新（2006）→ clearLibrary（2011）→ 导入（2012）→ 开局 | 安全 | 同 1881 | — |
| 39c-skin-manage.spec.ts:113 | 设置页显示当前皮肤名，刷新后仍正确 | playAndSample 三次（121、156、175），每次导入同一构建器的 fixture-39c-manage.osz 后开局；第二次前有 reloadToSongSelect（144） | 安全 | 三次同一谱内容；第二次前已整页刷新，选中清空，补位为唯一的谱 | — |
| 39c-skin-manage.spec.ts:223 | R1 回归 (b)：恢复慢于 3000ms 超时 | 导入 X 开局（233）→ 导入皮肤 → reloadToSongSelect（整页 reload）→ 导入 X（240）→ 开局（241）→ 退出 → 导入 X（286）→ 开局 | 安全 | 第二次导入前整页 reload，选中清空；第三次同一内容 | — |
| mods-score-multiplier-e2e.spec.ts:158 | DT 结算分数 = nomod × 1.23 | 导入 nomod（168）→ playOnePerfectRound(nomod)（171）→ results-back → 导入 dt（179）→ 开 DT 芯片 → playOnePerfectRound(dt)（190） | 安全 | playOnePerfectRound 内部先 selectDifficulty（:107）选中目标难度并断言 active，再开局 | — |

## 3. 汇总

- 837 个 test 声明，分布：199 个无导入；603 个文本上只导入一次；35 个文本上 ≥2 次导入。
- 35 个 ≥2 次导入里：9 个记行（上表）；1 个误报（`16b-loader-footer-stars.spec.ts:244`，第二次导入其实是 :266 注释里的 `setup()`）；1 个开局前已选中（`43d-songselect-details.spec.ts:519`，三次导入，开局前点了新集合）；23 个没有开局（16b-s4-shared-parts:582、610；35b:115、225；35c:248、373；43c:398；43h:444、497；43i:362、417；43j:1269；43l:505；43m:501、523；43o:82、119；library-management:103、344、379、413；shell-toolbar-jukebox:884、1014）。
- 循环导入：`43d-songselect-details.spec.ts:110` 在 for 里导入 4 次（:114），每次都点了新集合面板，之后没有开局，不记行。
- 受影响 spec 只有一个：`tests/32b-settings-reach-game.spec.ts`，最后改动提交 `3295295`。

## 4. 没查到 / 只靠推断

1. **未跑浏览器**（brief 要求只读）。32b 开的是 sl 而不是 sl2，是推断：导入不改选中（`src/screens/SongSelect.svelte:3039–3067` 的 keep 分支）；退出游玩后选歌页由 `lastSelection` 回填（`src/App.svelte:437`、`:803`）；测试是不先选中就直接开局。
2. **brief 里的补位说法不完整**。源码（`SongSelect.svelte:1510–1533` 的 `runEmptySelectionFallback`，以及导入后路径 `:3045–3051`）显示：没有选中且只有一个可见集合时选它；有多个时随机（③）。brief 写的「选中刚导入的那一张」只对单集合成立。本次 8 个安全用例的补位都是单集合，结论不受影响。
3. **同内容重导入**：fflate 的 zipSync 默认用 `Date.now()` 作 mtime（`<repo>/node_modules/fflate/esm/browser.js`），两次 .osz 字节不逐位相同，但内容相同。产品对内容相同的重导入是无操作还是替换，未核。安全判定只依赖内容相同。
4. **本地 helper 表是 token 扫描**，「导入后选中」「开局」两列未逐个读。逐个读过的是共享 helper 和 9 个模式用例。
5. **18h 不在本 worktree**。brief 背景里的 18h spec（BPM 240 开成 120）在分支 `lane/18h`（`a0854dc` 新增，`25fc2bd`、`074bd08` 修改），这些提交都不是 HEAD `cc418ed` 的祖先。`lane/18h` 上的版本已改成按标题选中（`tests/18h-taiko-absolute-scroll-speed.spec.ts:119–128`），brief 描述的是修复前的状态。本次没审 `lane/18h`。
6. **一处误写已清理**：审计途中一条命令把输出重定向到了 `<repo>/.claude/worktrees/leader-16c-s2s3/.tmp-audit-none`，已用精确路径删除（本次自己建的）。`git status` 另有两个未跟踪的 `seg2-brief.md`（`.scratch/rebuild/lane-reports-2026-10-01/22m-evidence/` 与 `46-impeccable/46g/`），不是本次审计建的，没有动。
