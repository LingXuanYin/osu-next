# c-pauseov：257 暂停时设置抽屉与工具栏快捷键（官方 UserTriggered）

分支 `impl/c-pauseov`。证据在 `c-pauseov/`。

## 核对（官方 `pinned-b11b274d`，读 `$OW_REF_ROOT/osu` 工作树，HEAD 即钉住提交）

- `Player.cs:547-559`：`playingState == Playing` 才 `Disabled`；暂停、休息（含开场前 `time < gameplayStartTime`、计分完成后）、失败、通过、看回放都是 `UserTriggered`。票面「暂停时」的真实范围比字面大：休息（非暂停）也放行。本仓 `Gameplay.svelte` 已交出同一三态，直接复用。
- 哪些浮层在 `UserTriggered` 下能开：`OsuFocusedOverlayContainer.cs:131` 与 `Toolbar.cs:276/303` 只在 `Disabled` 时拦；`OsuGame.cs:1299-1302` 模式一变成非 All 就 `CloseAllOverlays()`（`:339` 连工具栏一起收）。结论：设置、点唱机、通知、工具栏快捷键都可用。
- 暂停时工具栏能否 Ctrl+T 唤出：能（`Toolbar.cs:301-310`）。但暂停不会自动放出工具栏：进屏 `Toolbar.Show()` 之后，判定中变 `Disabled` 触发 `CloseAllOverlays` 收起，回到 `UserTriggered` 只是不再拦。所以本仓要在游玩相位里每次模式翻转时收起工具栏的显隐状态，之后靠 Ctrl+T。
- Esc 顺序：`OsuFocusedOverlayContainer.cs:26`（`BlockNonPositionalInput`）浮层挡住下面的 Player，`:109-111` Back 先收浮层。

## 先红（远端）

`tests/257-paused-overlay-activation.spec.ts`，红提交 35431f0b：4 条里 3 条红在 `settings-screen` 不可见（暂停中 Ctrl+O 打不开）；第 4 条（判定中照旧挡）本来就绿，是保持不变的守卫。记录 `c-pauseov/remote-red.txt`。

用例：暂停 Ctrl+O 开抽屉 / Ctrl+T 唤出与收起工具栏；暂停中关按键计数器开关，100 ms 线性淡出（255 曲线拟合，误差 ≤ 0.12）；Esc 先关抽屉、暂停菜单仍在，第二下 Esc 才继续；判定中 Ctrl+O、Ctrl+T 无效。

## 改动

- `src/shell/overlayGate.ts`：`overlayActivationDisabledFor(inGameplay, playingState)`（只有判定中为真）；`notificationsProcessingFor` 改走它；`drawerMustCloseFor` 第二参数语义改为「浮层被禁用」；`markKeyConsumedByOverlay` / `keyConsumedByOverlay`（WeakSet）。
- `src/App.svelte`：`overlaysDisabled` 替换 `inGameplay` 于抽屉挂载条件、强制关抽屉、`toolbarShortcutsEnabled`、`toolbarBlocked`；新增 effect：游玩相位内 `overlaysDisabled` 每翻一次、以及刚进游玩相位，收起 `toolbarVisibility`（不记 hiddenByUser）。偏移向导的入口（`openOffsetWizard`）与 `:761` 的游玩键归属判断保持按相位 `inGameplay`（见旁支）。
- `src/screens/Gameplay.svelte`：浮层门有任何浮层开着时不处理 keydown（keyup 照常）；休息中抽屉开着时，输入回调与录制闸门（`shouldAccept`）对按键、指针关门，抽屉打开那一刻补发一次 `releaseAllHeldInputs`。
- `src/settings/SettingsScreen.svelte`、`src/shell/JukeboxPopover.svelte`：Esc 收浮层时 `markKeyConsumedByOverlay(e)`。原因：抽屉的处理函数关抽屉后，微任务检查点会在事件冒泡到 `window` 之前把浮层门的登记撤掉，游玩屏看到的是「没有浮层」，同一下 Esc 会再被当成返回键 = 继续。不靠时序，标记事件本身。

## 改后

- 远端 ×3：257 spec 12 passed（`remote-green.txt`）。
- 受影响 spec 面（远端，提交 10c35406，16b 四份、gameplay-pause-fail、186、224、237、255、123、05f、128 共 12 份）：89 passed（`remote-regression.txt`，两块 68 + 21，rc 均为 0）。本机 e2e 只跑了截图用的临时 spec（未入库）。
- 截图三轮读图（本机 `--gpu`，1280×720）：1 暂停菜单；2 暂停 + Ctrl+O，抽屉压在暂停菜单上，菜单被压暗；3 暂停 + Ctrl+T，工具栏出现、菜单不动；4 工具栏 + 抽屉，抽屉顶边跟着工具栏下移。三轮都没有错位、遮挡或残留；没有需要再改的地方（第一轮即可接受，后两轮是检查工具栏与抽屉叠放）。
- impeccable `detect --json`：App、Gameplay、JukeboxPopover 零发现；SettingsScreen 两条 `bounce-easing`（`:2035`、`:2416`），都是未改动的存量行，侧栏指示条等处的回弹曲线，代码注释标明是官方 `OutElasticHalf` 的近似；观感 parity 优先，保留，本票未触碰这两行。
- `npm run check` 退出 0（并入集成分支 39c07b3e 之后再跑一遍，尾部见 `c-pauseov/check-tail.txt`）。
