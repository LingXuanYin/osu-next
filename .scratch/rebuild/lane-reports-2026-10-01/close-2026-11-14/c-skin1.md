# c-skin1：48s → 48t → 58 报告

分支 `impl/c-skin1`（基于集成分支 `rebuild/lanes-2026-10-01`，已并入其最新提交 `e92f3848`，与本段文件没有重叠）。逐票提交，提交信息以票号开头，没有署名行。证据在同名子目录 `c-skin1/`。

## 48s：皮肤按名取图对任何名字都不抛错（提交 `d79f6e17`）

**核对**：brief 的说法与代码相符。`DefaultSkin.ts` 按名查 `TEXTURE_CATALOGUE`、`LegacySkinLayer.ts` 取单张与取帧序列两处查 `LEGACY_TEXTURE_CANDIDATES`，都是带原型的 `Object.freeze` 字面量。mania 入口的行号已漂移：brief 写的 `ManiaPlayfieldRenderer.ts:1608、:1656` 现在是 `:1647`（`layerHasAnimation`）与 `:1694`（`pickManiaColumnTexture(..., hasSkinTexture)`）。

**先红**：`src/skin/protoNames.test.mts`（新）+ `ManiaPlayfieldRenderer.skinColumns.test.mts` 两条，修之前 9 条红，报错是 `candidates is not iterable`（旧版层）与 `entry.build is not a function`（内置默认），证据 `48s-red.txt`。
- 三种皮肤源（内置默认、旧版层、组合皮肤含谱面层 + 玩家层）对 `constructor`、`__proto__`、`toString`、`hasOwnProperty`、`valueOf`、`isPrototypeOf`、大写变体与带空白变体，`getTextureUrl` / `getTextureScale` / `getAnimationFrameUrls`（含空分隔符）/ `layerHasAnimation` 都不抛，返回 null / undefined / 空数组。
- 旧版层里真有 `constructor.png`、`__proto__.png`、逐帧 `constructor-0/1.png`：照常命中；组合皮肤由玩家层作答。
- mania `[Mania]` 段 `NoteImage0: constructor`、`NoteImage1: __proto__`、`KeyImage2: toString`（皮肤里没有这些图）：渲染器装配与渲染不抛，该列画官方的空（声明了但缺失，不回落）；皮肤里真有 `constructor.png` 时该列取它。

**改后**：`DefaultSkin.getTextureUrl` 用 `Object.hasOwn` 判自有键；`LegacySkinLayer` 新增 `candidateNamesOf(key)`（取单张、取帧序列共用）；故事板适配器 `createSkinSpriteSource` 里的 try/catch 删除（皮肤链本身已保证不抛），其原测试改成只断言真实皮肤链不抛。

## 48t：谱面皮肤层按完整相对路径匹配；故事板只读主故事板文件名的 .osb（提交 `7bbe371f`）

**核对**：brief 的说法与代码相符，官方依据逐条读过：`RealmBackedResourceStore.cs:48-72`（键 = 完整相对路径小写；`initialiseFileCache` 同键后写的覆盖先写的）、`WorkingBeatmapCache.cs:306-312`、`:354-361`、`ModelExtensions.cs:158-162`、`:179-184`、`BeatmapSetInfo.cs:41`。本仓 `skinLibrary.ts` 已有 `GetValidFilename` 的移植（`validFilename`），导出复用。

**先红**：`beatmapSkinLayer.test.mts` 里三条路径匹配用例红（`SB/hitcircle.png` 被当成 `hitcircle`；根目录与 `sb/` 同名 `hit300.png` 取错；反斜杠分隔的归档条目），新文件 `mainStoryboardFile.test.mts` 因模块不存在整文件红，证据 `48t-red.txt`。
- 单测覆盖 brief 验收的全部情形：只有 `SB/hitcircle.png` 时 `hitcircle` 为 null、根目录 `HitCircle.PNG` 命中、`sb/x` 命中 `SB/x.png`；根目录与 `sb/` 各一张 `hit300.png` 分别取各自那张；选 `.osb`（`other.osb` 排前面时选相符的、大小写不同也选中、只有不相符的返回 null、艺术家为空用音频文件名、谱师为空没有括号、标题含 `?` `:` `"` 按官方删字符）；玩家 `.osk` 层包一层目录的压缩包照旧按文件名命中。
- 主故事板文件名按 C# `Path.GetFileNameWithoutExtension` 取音频文件名（只去最后一个扩展名、去掉目录部分）。

**改后**：
- `LegacySkinLayer` 加 `fileIndex: 'basename' | 'path'`（缺省 `basename`，玩家 `.osk` 层不变）；`buildBeatmapSkinLayer` 传 `'path'`。`path` 模式键为小写、`\` 统一成 `/` 的完整相对路径，同键后到的覆盖先到的（照官方 `initialiseFileCache`）。
- 新文件 `src/storyboard/mainStoryboardFile.ts`：纯函数 `mainStoryboardFilename(元数据)` 与 `pickMainStoryboardFile(文件名列表, 元数据)`。`Gameplay.svelte` 的故事板装配那一步改用它，元数据取 `archive.difficulties` 里第一个难度的 `meta`（官方取集内第一个难度），没有难度表时退回本局谱面的元数据。
- 四处 e2e 夹具原来把独立故事板叫 `fixture.osb`，在官方规则下不再被读，改名为「艺术家 - 标题 (谱师).osb」：`tests/16c-gameplay-start-time.spec.ts`、`tests/helpers/skipIntroFixtures.ts`（`16c-skip-intro` 等共用）、`tests/36b-storyboard-gameplay.spec.ts`、`tests/37c-storyboard-outro-skip-and-skin-sprites.spec.ts`。
- `spriteFrames.ts` 头注释里「已知简化」一条更新（谱面皮肤层现在按完整路径，玩家层仍按文件名）。

## 58：谱面皮肤层的配置改为解码本局 .osu（提交 `44fa9c8e`）

**核对**：brief 的说法与代码相符（`beatmapSkinLayer.ts` 原来取归档里第一个以 `skin.ini` 结尾的文件；`.osu` 的 `SliderBorder` / `SliderTrackOverride` 没有任何一层读取）。官方依据读过：`LegacyBeatmapSkin.cs:36-41`、`LegacySkin.cs:55`、`Skin.cs:100-107`、`:173-177`、`LegacySkinDecoder.cs:54-56`。查了所有 `getConfig` 的调用键（`AnimationFramerate`、`ScorePrefix`、`Cursor*`、`Spinner*`、`HyperDash*` 等），没有与 `.osu` 自带键（`AudioFilename`、`Mode`、`SampleSet`……）重名的，把 `.osu` 当配置解码不会串键。

**先红**：`beatmapSkinLayer.test.mts` 6 条红，证据 `58-red.txt`：`SliderBorder` / `SliderTrackOverride` 由谱面层作答；归档里的 `skin.ini`（含子目录里的）写了 `CursorExpand` / `SliderBorder` / `HyperDash` 谱面层都不答；多难度取本局那份；「谱面皮肤」开时取谱面 9,9,9、关时取玩家 1,1,1；`.osu` 的 `[Events]` / `[TimingPoints]` / `[HitObjects]` 行不进配置表；`HyperDash` 写在 `.osu` 的 `[CatchTheBeat]` 里由谱面层作答。
- 不变的几条（连击色、无连击色返回 null、不探测 `@2x`、不答 mania、不答 Version、合成后 Version 取玩家皮肤）全部保留；原来靠内嵌 `skin.ini` 注入键的 Version / HyperDash 用例改写成写在 `.osu` 里。
- 找不到本局 `.osu` 字节时：不答任何配置键，贴图照常，连击色按已解析谱面给出（单测覆盖）。

**改后**：
- `buildBeatmapSkinLayer(archive, beatmap, difficultyFilename)`：第三个参数必填（漏传过不了 `tsc`）；用 `getArchiveFile` 取该 `.osu` 的字节（忽略大小写与斜杠方向），UTF-8 解码后交给 `parseSkinIni`。
- `parseSkinIni` 加 `skipSections` 选项，谱面层解码时跳过 `[Events]`、`[TimingPoints]`、`[HitObjects]`（brief 允许的取舍：免去大谱面开局多一次整文件逐行处理）。段头照常识别，下一个段头起恢复解析；`legacySkinDecoder.test.mts` 加了一条覆盖它。
- `Gameplay.svelte` 构造谱面层那一处传 `difficultyFilename ?? ''`（该 prop 可选，没有时这一层不答配置、贴图照常）。
- 注释同步：`ComposedSkin.getFontsConfig` 里「本仓谱面层会解析归档里的 skin.ini」的说法（58 之后不成立）与 `LegacySkinLayerOptions.ini` 的说明。

## 门禁与回归

- `npm run check`：48s 后 9256/9256、48t 后 9269/9269、58 后 9276/9276（`check-exit=0`），末尾 20 行见 `48s-check-tail.txt` / `48t-check-tail.txt` / `58-check-tail.txt`。合并集成分支最新提交（只含票面改动）后的 check 见下节。
- impeccable `detect --json`：只有 `Gameplay.svelte` 一个 `.svelte` 被改动，输出 `[]`（`impeccable-gameplay.json`）。没有 CSS / 版式 / 文案改动，所以没有走截图三轮。
- 受影响的存量 spec（用 `git grep` 找用到 `.osb` 夹具名、`beatmapSkins`、谱面皮肤层的）：`16c-gameplay-start-time`、`16c-skip-intro`（经 `skipIntroFixtures`，另有 `16c-skip-intro` 之外一批 spec 也 import 这个 helper，但只用它的 `.osz` 构造，没有 `osbEvents`，不受影响）、`36b-storyboard-gameplay`、`37c-storyboard-outro-skip-and-skin-sprites`、`39b-imported-skin-gameplay`、`39e-skin-number-fonts`、`05c-gameplay-kiai-fountains`。

## e2e

本机浏览器锁排了 8–10 个会话，我在本机排了 28 次（每次 45 秒，退出码 75）一次也没轮到；leader 通知后撤掉本机排队（杀掉重试循环，`ps -ef` 核过没有残留），全部改投远端（Linux + RTX 4090 D，`PASS-NVIDIA-WEBGL`）。**所以本段没有本机 `--gpu` 的 e2e 读数。**本段的改动没有用户可见的渲染 / 版式变化，不需要截图三轮。

- `c-skin1-48t-1`（提交 `7bbe371f`，48t 落地时）与 `c-skin1-head-1`（合并集成分支后的 `18658d9f`，含 58）：同一份清单 7 个 spec——`16c-gameplay-start-time`、`16c-skip-intro`、`36b-storyboard-gameplay`、`37c-storyboard-outro-skip-and-skin-sprites`、`39b-imported-skin-gameplay`、`39e-skin-number-fonts`、`05c-gameplay-kiai-fountains`。两次读数相同：**71 passed、4 skipped、1 failed**，那一条失败是 `39e-skin-number-fonts.spec.ts:508`（catch 接盘区连击数跟着 HUD 的淡入淡出时长，`expect(|upMs - 300|) <= 53.x`，读到 69–71 ms）。4 skipped 是 39e 里该失败用例之后的同文件用例（Playwright 串行模式下前一条失败后跳过），与本段无关。
- **39e:508 不是本段引入的**：`c-skin1-39e-base`（集成分支 `74757b15`，我的改动之前）×3 与 `c-skin1-39e-new`（`18658d9f`）×3 都是 3/3 红，两边读数落在同一量级（base 读到 193 / 192 / 102 ms 的偏差；new 读到 54 / 142 / 另一断言 0.60 < 0.75），是墙钟计时断言在负载下的常红，与故事板 / 皮肤层无关。远端 6 槽并行时负载偏高，本机读数未取到。建议 leader 把它归入已有的「依赖墙钟的单测 / spec 常红」那一类（76 号票或新开）。
- 16c / 36b / 37c 里的 `.osb` 夹具改名（48t）是这次回归的重点：三个 spec 的故事板精灵、采样、尾声跳过用例全部通过，说明按主故事板文件名读取在真实入口下成立。39b 里谱面皮肤覆盖玩家皮肤（`hitcircle.png` 与 `.osu` 的 `Combo1`）通过，说明 58 的配置来源改动没有伤到贴图与连击色。

## 合并与门禁终态

- 交付前把集成分支并入过四次（`e92f3848`、`6e46cfc7`、`ce605eb0`、`6eca6bbc`），都与本段文件没有重叠。前三次只有票面与 e2e 测试仪器 / helper；最后一次带来 c-vol 的音量浮层（`src/shell/VolumeOverlay.svelte`、`volumeControl.ts`），与皮肤 / 故事板无关。
- 最终交付的合并提交 `d720d36e` 上的完整 `npm run check`：9277/9277，`check-exit=0`，末尾 20 行见 `final-check-tail.txt`。（此前并入 `ce605eb0` 后的 `039e09a5` 上同样 9276/9276。）
- 上一节的两次远端 e2e 跑在并入 `e92f3848` 的 `18658d9f` 上。之后并入的 `f550dbc7`（c-ins5）与 `ce605eb0`（c-ins2）改了 `tests/helpers/gameplayReady.ts`（本段七个 spec 里五个 import 它），所以最终提交 `039e09a5` 上把同一份清单再投远端跑了一次（标签 `c-skin1-final-1`）：**71 passed、4 skipped、1 failed**，失败仍是同一条 `39e:508`（读到 68.4 ms，上限 53.4），其余与上一节相同。三次读数（48t 落地时 / 并入 `e92f3848` 后 / 最终提交）一致，没有因后两次并入引入新的红。

## 范围外发现（不新开票文件，交 leader 开票）

1. `tests/39e-skin-number-fonts.spec.ts:508`（catch 接盘区连击数跟着 HUD 的淡入淡出时长，`|upMs - 300| <= tolerance + 20`）在集成分支 `74757b15` 上远端 ×3 全红、在 `18658d9f` 上远端 ×3 / ×1 也红，读数 54–193 ms 偏差，是墙钟计时断言的常红，与本段无关。证据 `<repo>/<gate-dir>/c-skin1-39e-base-1.log`、`c-skin1-39e-new-1.log`、`c-skin1-head-1-1.log`。官方依据：淡入淡出时长 300 ms OutQuint（用例自身注释所引），问题在测量方式不在产品。
2. `src/beatmap/osz.ts:275`、`:330`：`hasOsb` 是「归档里有任何 `.osb`」，据此给 `DifficultyMeta.hasStoryboard` 置位（`:246`）。48t 之后游玩只读主故事板文件名的那一份，所以只带一份不相符的 `.osb` 的集会显示「有故事板」而游玩时不播（只用 `.osu` 自带事件）。官方的 `HasStoryboard` 是联网 API 字段（`APIBeatmapSet.cs:50`），本地没有对应的文件判断，没有官方依据能说该怎么算，低优先级；要对齐的话让 `hasOsb` 也走 `pickMainStoryboardFile`（`src/storyboard/mainStoryboardFile.ts`）。
3. 玩家 `.osk` 层仍按「小写文件名、忽略目录」索引（`src/skin/import/LegacySkinLayer.ts` 的 `fileIndex: 'basename'`），官方是完整相对路径（`RealmBackedResourceStore.cs:48-72`）。48t brief 明确划为范围外（社区 `.osk` 常见多包一层目录），这里只是记一条已知偏差，要对齐需要先查官方皮肤导入对「压缩包多包一层目录」怎么处理（本段没有核这一点），再决定本仓是否继续宽松匹配。
