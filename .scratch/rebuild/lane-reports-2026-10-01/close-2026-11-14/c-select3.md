# c-select3 报告（85、104、150、99、105）

分支 `impl/c-select3`，已并入集成分支 e77563d8（无冲突）。证据在同名子目录 `c-select3/`。

## 逐票

| 票 | 处置 | 先红 | 改后 |
| --- | --- | --- | --- |
| 85 | 做了。`hasStoryboard` = 内联事件 或 存在与主故事板文件名相符的 .osb（`hasMainOsbOf`，集内第一份 .osu 取元数据，`pickMainStoryboardFile`）；完整 / 窄 / 惰性三条路径共用，无 .osb 时不解析。 | `osz.test.mts` 新增 4 条，不相符 .osb 一条红（`85-red.txt`）；窄解压旧夹具 `story.osb` 改成相符名字 | 15/15（`85-green.txt`） |
| 104 | 做了。实测：未选中面板谱师名墨迹顶 m = 0.81（DPR 2 元件截图逐行找字色像素，`104-geometry.txt`）；`--text-secondary` 在三角纹交叉最坏相位下静止 3.38、悬停 3.23；改官方 Content2（`PanelBeatmap.cs:160`，`--ov-content2`）后 4.77 / 4.51。单测加 idle / hover × 谱师名 / 副行 / 难度名 的交叉格与对照（secondary 红、无交叉 secondary 绿）。73 头注释矛盾已更正（c-ss4 冻在无交叉相位，两份证据不矛盾）。 | `104-unit-red.txt`（4 红） | 单测 25/25；远端 73、43e、43n 30 过；截图 4 个星级 idle / hover 亲眼看过（`104-shots/`） |
| 150 | 做了。`scopeFilterSignature` 读实时值；`FilterInputs` 新增 `scopedSetId`，`filteredRows` 读防抖快照。新 `tests/150-scope-exit-timing.spec.ts`（rAF 采样）。 | 单测 3 红（`150-unit-red.txt`）；e2e 2 红：退出 275 ms 才可点、进入 15.5 ms 就收窄（`150-e2e-red.txt`） | 远端 129 条里 128 过，1 红是 `44b:830` 悬停音，同一提交重跑 ×5 全过（判为偶发，见下） |
| 99 | 做了。`Results` 新增 `background`，`BackgroundImageLayer`（instant + 兜底渐变，挂视差，testid `results-background`），模糊 10 / 亮度 0.5 / 250 ms；放在 `<main>` 外、`z-index:-1`（main 入场动画带 transform）；`App` 的 handleFinish 与 handleOpenScore 传图。采样确认 0 → 10 / 0.3 → 0.5 在 ~320 ms 内到位。 | 远端 2 红（`99-e2e-red.txt`） | 远端 56 过（99、46e、46g、46h、30、results-screen、121、50h、43q）；截图 1280×720、1024×768 看过（`99-shots/`） |
| 105 | 做了。缓存键改为 `{ source: archive.files, name: 音频文件名 }`（调用方给稳定键）；`Gameplay` 通关进结算页不释放（`finishedToResults`），离开结算页由 `App` 既有两处出口释放。 | 单测 2 红（`105-unit-red.txt`）；49f 新增 describe 远端 4 红（`105-e2e-red.txt`）。第一版用 `archive` 对象本身做键仍红：它经 `screen` 的 `$state` 传入，每次赋值是新代理，身份对不上，改取 `archive.files`（Map，不被代理） | 远端 49f 15/15（含结算页重试 dt / ht / 无 mod、快速重试、回选歌页后重新解码、回选歌页后可回收）；16d、46e、121、44c 在 `105-green` 里过（除上述 4 条已修） |

内存（105）：缓存只持有当前这一首已解码的 AudioBuffer（3 分钟立体声约 60 MB，DT / HT 再加伸缩的一份），回选歌页 / 主菜单即释放（49f 的回收用例锁住）。

## 150 对既有 spec 的影响
没有需要改的既有断言：43v、49n、49p、44b、137、120、43f、34d、43y 都过（44b:830 偶发红见上）。进入限定后列表收窄比横幅晚 250 ms，既有用例都带 `toHaveCount` 自动重试，没有受影响。

## 检查
`npm run check` 退出 0，9608/9608（`check-tail.txt`）。impeccable detect 对 Results.svelte、LeaderboardPanel.svelte、SongSelect.svelte 均 `[]`。
远端汇总见 `remote-green-summary.txt`。本机 e2e 只跑了一次性截图（浏览器锁排队），门禁与回归读数都来自远端 Linux + NVIDIA。

## 范围外 / 旁支
- 99：官方展开成绩面板时背景再压到 Gray(0.4)（`ResultsScreen.cs:465`），本仓成绩卡没有「展开」，未做。进场起点取游玩背景的默认外观（亮度 0.3、不模糊），不是官方「同一实例连续」的真实起点。
- 44b:830（色块条悬停音）在 150 的 129 条回归里红 1 次，同提交 ×5 全绿；未查根因，疑为悬停音采样时序偶发。
