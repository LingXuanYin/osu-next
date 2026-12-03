<script lang="ts">
  // 16e：游玩前设置组的内容（官方 `VisualSettings` / `AudioSettings` / `InputSettings` 三组，条目与顺序在 `loaderSettingsRules.ts` 的 `LOADER_SETTINGS_GROUPS`，出处写在那里）。
  // 过渡屏右栏（`LoaderSettingsColumn.svelte`）挂全部三组；回放设置面板（`WatchControls.svelte`，官方 `ReplaySettingsOverlay.cs:56-63`）只挂视觉、音频两组：`groupIds` 选组，
  // `scope` 是测试号前缀（两处可能同时在 DOM 里：游玩屏装配时回放面板已经挂着，过渡屏还盖在上面）。
  //
  // 条目读写的是设置页同一份存储：设置键走 `store.ts`，三个皮肤开关走 `currentSkin.ts` 的 `getDesiredSkinSwitches` / `setSkinSwitches`（游玩屏挂着时开关的改动挂起到离开游玩屏，`getDesired…` 读的是最后一次设的）。写入一律经存储，值再经订阅流回来
  // （设置页在过渡屏上打开时改了什么，这里也跟着变；回放面板与过渡屏右栏之间同理），所以这里没有第二份本地真值。
  //
  // 滑条与开关的外观照设置页（`SettingsScreen.svelte` 的 `.slider-row`、`.toggle-row`，官方 `RoundedSliderBar` / `OsuCheckbox` 的几何），强调色换成 `--warning`
  // （官方游玩前设置组的控件用的是黄色，`PlayerSliderBar.cs:30-33`、`PlayerCheckbox.cs:21-23`；取我方的暖色令牌，不取官方 hex）。滑条的数值与官方一样只在悬停 / 拖动时以提示显示
  // （`OsuSliderBar.cs:28`、`:86`，百分比）。每个条目左侧 20 px 的槽里是官方「恢复默认」钮（`SettingsItem.cs:197-200`，32f）：官方右栏的滑条与开关继承旧的 `SettingsItem`，
  // 用的是 `RevertToDefaultButton`（圆钮，`player` 样式），判定与点击和设置页是同一份（`revertToDefault.ts`），同一个组件（`RevertToDefaultButton.svelte`）。
  // 「等于缺省」读存储里的值（官方 `Current.IsDefault`；「禁用鼠标按键」只是显示取反，缺省仍按存储值比）。
  import { getSetting, setSetting, subscribeSetting } from '../../settings/store.ts'
  import { sliderTrackFill } from '../../settings/sliderTrack.ts'
  // 48v：方向键每次 5%（官方这三条滑条没设 `KeyboardStep`，`SliderBar.cs:193`），拖动仍是 1%。
  import { sliderKeyboardStep } from '../../settings/sliderKeyboardStep.ts'
  import { atDefaultOf, revertSetting } from '../../settings/revertToDefault.ts'
  import RevertToDefaultButton from '../../settings/RevertToDefaultButton.svelte'
  import { DEFAULT_COMPOSED_SKIN_SWITCHES } from '../../skin/import/ComposedSkin.ts'
  import { getDesiredSkinSwitches, onSkinSwitchesChanged, setSkinSwitches } from '../../skin/currentSkin.ts'
  import LoaderSettingsGroup from './LoaderSettingsGroup.svelte'
  import { LOADER_SETTINGS_GROUPS, type LoaderSettingItem, type LoaderSettingsGroupSpec } from './loaderSettingsRules.ts'
  // 44 段 D（C3 / C4）：滑条的悬停 / 点击 / 刻度音、复选框行的悬停音与用户改值的开关音（官方 `PlayerSliderBar` / `PlayerCheckbox`，规则在 `loaderControlSoundRules.ts`）。
  import { playCheckSound, sliderSounds } from './loaderControlSounds.ts'
  import { hoverSounds } from '../../audio/ui/uiSoundActions.ts'

  interface Props {
    groupIds?: readonly LoaderSettingsGroupSpec['id'][]
    scope?: string
  }

  let { groupIds = ['visual', 'audio', 'input'], scope = 'loader' }: Props = $props()

  const ITEMS: readonly LoaderSettingItem[] = LOADER_SETTINGS_GROUPS.flatMap((g) => g.items)
  const GROUPS = $derived(LOADER_SETTINGS_GROUPS.filter((g) => groupIds.includes(g.id)))

  function read(item: LoaderSettingItem): number | boolean {
    if (item.kind === 'slider') return getSetting(item.def)
    const binding = item.binding
    if (binding.type === 'setting') {
      const stored = getSetting(binding.def)
      return binding.invert ? !stored : stored
    }
    return getDesiredSkinSwitches()[binding.field]
  }

  let values = $state<Record<string, number | boolean>>(Object.fromEntries(ITEMS.map((i) => [i.id, read(i)])))

  function refresh(): void {
    for (const item of ITEMS) values[item.id] = read(item)
  }

  $effect(() => {
    const offs: Array<() => void> = []
    for (const item of ITEMS) {
      if (item.kind === 'slider') offs.push(subscribeSetting(item.def, refresh))
      else if (item.binding.type === 'setting') offs.push(subscribeSetting(item.binding.def, refresh))
    }
    offs.push(onSkinSwitchesChanged(refresh))
    // 订阅之前设置页或皮肤恢复可能已经改过值：挂上后再读一次。
    refresh()
    return () => {
      for (const off of offs) off()
    }
  })

  function writeSlider(item: Extract<LoaderSettingItem, { kind: 'slider' }>, e: Event): void {
    setSetting(item.def, Number((e.currentTarget as HTMLInputElement).value) / 100)
  }

  function writeToggle(item: Extract<LoaderSettingItem, { kind: 'toggle' }>, e: Event): void {
    const checked = (e.currentTarget as HTMLInputElement).checked
    playCheckSound(checked, `${scope}-toggle:${item.id}`)
    const binding = item.binding
    if (binding.type === 'setting') setSetting(binding.def, binding.invert ? !checked : checked)
    else setSkinSwitches({ [binding.field]: checked })
  }

  /** 这个条目现在的值等于缺省吗（读 `values`，它由存储订阅刷新）。 */
  function itemAtDefault(item: LoaderSettingItem): boolean {
    if (item.kind === 'slider') return atDefaultOf(Number(values[item.id]), item.def)
    const binding = item.binding
    if (binding.type === 'setting') return atDefaultOf(binding.invert ? !values[item.id] : values[item.id], binding.def)
    return values[item.id] === DEFAULT_COMPOSED_SKIN_SWITCHES[binding.field]
  }

  /** 点「恢复默认」：缺省写回存储，`values` 经订阅流回来（与拖滑条同一条路）。 */
  function revertItem(item: LoaderSettingItem): void {
    if (item.kind === 'slider') revertSetting(item.def)
    else if (item.binding.type === 'setting') revertSetting(item.binding.def)
    else setSkinSwitches({ [item.binding.field]: DEFAULT_COMPOSED_SKIN_SWITCHES[item.binding.field] })
  }
</script>

{#each GROUPS as group (group.id)}
  <LoaderSettingsGroup id={group.id} title={group.title} {scope}>
    {#each group.items as item (item.id)}
      <div class="lsi-wrap">
      {#if item.kind === 'slider'}
        {@const value = Number(values[item.id])}
        <div class="lsi lsi-slider" data-testid={`${scope}-setting-${item.id}`}>
          <label class="lsi-label" for={`${scope}-setting-${item.id}-input`}>{item.label}</label>
          <div class="lsi-track">
            <input
              id={`${scope}-setting-${item.id}-input`}
              type="range"
              min="0"
              max="100"
              step="1"
              value={Math.round(value * 100)}
              style:background-image={sliderTrackFill(value)}
              oninput={(e) => writeSlider(item, e)}
              use:sliderSounds={{ tag: `${scope}-slider:${item.id}` }}
              use:sliderKeyboardStep
              data-testid={`${scope}-setting-${item.id}-input`}
            />
            <span class="lsi-tip" style:--lsi-v={value} data-testid={`${scope}-setting-${item.id}-value`}>{Math.round(value * 100)}%</span>
          </div>
        </div>
      {:else}
        <label class="lsi lsi-toggle" data-testid={`${scope}-setting-${item.id}`} use:hoverSounds={{ tag: `${scope}-toggle:${item.id}` }}>
          <span class="lsi-label">{item.label}</span>
          <input type="checkbox" checked={values[item.id] === true} onchange={(e) => writeToggle(item, e)} data-testid={`${scope}-setting-${item.id}-input`} />
        </label>
      {/if}
      <!-- 槽高：滑条取标签行的高（官方槽高 = 标签高，`SettingsItem.cs:240-243`），开关取整行。标签字号是 16·`--loader-u`（`.lsi`），槽高跟它走。 -->
      <RevertToDefaultButton
        variant="player"
        atDefault={itemAtDefault(item)}
        onRevert={() => revertItem(item)}
        slotHeight={item.kind === 'slider' ? 'calc(var(--loader-u, 1px) * 16 * var(--line-height-normal))' : undefined}
        testid={`${scope}-setting-${item.id}-revert`}
      />
      </div>
    {/each}
  </LoaderSettingsGroup>
{/each}

<style>
  /* 条目的包装：只给「恢复默认」钮定位用（钮挂在左边 20 px 的槽里，绝对定位，不占版面），不带任何几何。 */
  .lsi-wrap {
    position: relative;
  }

  /* 条目：右留白 20，左边 20 px 是「恢复默认」钮的槽（`SettingsItem.cs:189-205`）；标签与控件间距 5（`:210`）。字号 16 = `OsuFont.DEFAULT_FONT_SIZE`。
     尺寸单位（46c）：同 `LoaderSettingsGroup.svelte` 的注释——过渡屏里乘 `--loader-u`，回放设置面板回落 1 px。开关与滑条的 nub 读设置页共用的 `--settings-nub-*` 令牌（49z：过渡屏的栏根 `LoaderSettingsColumn.svelte` 与回放面板
     的 `WatchControls.svelte` 各自把它们接到本处的单位），这里不重复声明。 */
  .lsi {
    display: flex;
    flex-direction: column;
    gap: calc(var(--loader-u, 1px) * 5);
    padding: 0 calc(var(--loader-u, 1px) * 20);
    font-size: calc(var(--loader-u, 1px) * 16);
  }

  .lsi-label {
    overflow-wrap: anywhere;
  }

  /* 33 段 D（视觉第 2–3 轮）：右栏很窄，日文、韩文的标签折行时从词中间断开（「マウ／スボタン」「버／튼」）。定案同 33 段 A 的语言小节（`SettingsScreen.svelte`）：
   * 韩文 `keep-all` 只在空格处断（过长的词仍由上面的 `overflow-wrap: anywhere` 兜底）；日文的 `auto-phrase` 按文节断已经是全局规则（`app.css` 的 `:root:lang(ja)`，50f）。
   * 回放设置面板里的同名组件同样受益。 */
  .lsi-label:lang(ko) {
    word-break: keep-all;
  }

  /* 开关：标签在左、开关在右（`OsuCheckbox.cs:50-70` 的版式）。外观照设置抽屉的石墨语言（`SettingsScreen.svelte`、design-system「圆角」「斜切」「反 AI 味硬禁令」）：
     平的石墨槽（`--surface-5`、1 px 细边、`--radius-badge`），里面一个斜切的指示块（`--shear-skew`，文字不转只斜块）；开着时槽填黄（官方游玩前设置组的控件是黄色，`PlayerCheckbox.cs:21-23`）、
     指示块走到右端换成深色。取代官方 `Nub` 的 50 × 15 白边胶囊（`Nub.cs:21-25`）与悬停光晕：几何单位仍是过渡屏的 `--loader-u`（回放面板里回落 1 px）。 */
  .lsi-toggle input[type='checkbox'] {
    -webkit-appearance: none;
    appearance: none;
    position: relative;
    box-sizing: border-box;
    flex-shrink: 0;
    width: calc(var(--loader-u, 1px) * 40);
    height: calc(var(--loader-u, 1px) * 16);
    margin: 0;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-badge);
    background: var(--surface-5);
    cursor: pointer;
    transition:
      background-color 250ms var(--ease-out-quint),
      border-color 250ms var(--ease-out-quint);
  }

  .lsi-toggle input[type='checkbox']::before {
    content: '';
    position: absolute;
    top: calc(var(--loader-u, 1px) * 2);
    bottom: calc(var(--loader-u, 1px) * 2);
    left: calc(var(--loader-u, 1px) * 3);
    width: calc(var(--loader-u, 1px) * 8);
    border-radius: 1px;
    background: var(--text-secondary);
    transform: var(--shear-skew);
    transition:
      left 250ms var(--ease-out-quint),
      background-color 250ms var(--ease-out-quint);
  }

  .lsi-toggle input[type='checkbox']:checked {
    border-color: transparent;
    background: var(--warning);
  }

  .lsi-toggle input[type='checkbox']:checked::before {
    left: calc(100% - var(--loader-u, 1px) * 11);
    background: var(--surface-1);
  }

  .lsi-toggle input[type='checkbox']:hover {
    border-color: var(--border-strong);
  }

  .lsi-toggle input[type='checkbox']:checked:hover {
    background: color-mix(in srgb, var(--warning), white 18%);
  }

  .lsi-toggle input[type='checkbox']:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 滑条：细轨道加斜切指示块，同设置抽屉的 `.slider-row`（轨道 4 高，指示块 8 × 18、`--shear-skew`、`--text-primary`；输入框自己 26 高，是点击与拖动的热区）。
     官方是 5 高的轨道加 50 × 15 的白边 nub（`RoundedSliderBar.cs:64-65`、`:82-104`）；交互（键盘、`input` 事件、分界算法）不变。
     轨道分界由 `sliderTrackFill` 写成 input 自己的 `background-image`：它读 `--accent`（左段）、`--surface-4`（右段）与 `--settings-nub-width`（指示块宽，算分界行程），
     这三个在本组件作用域内重定义——左段黄（同开关），右段 `--surface-5`（组底是 `--surface-2`），指示块宽 8。 */
  .lsi-track {
    --accent: var(--warning);
    --surface-4: var(--surface-5);
    --settings-nub-width: calc(var(--loader-u, 1px) * 8);
    position: relative;
  }

  .lsi-track input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    display: block;
    width: 100%;
    height: calc(var(--loader-u, 1px) * 26);
    margin: 0;
    border-radius: calc(var(--loader-u, 1px) * 2);
    background-color: transparent;
    background-repeat: no-repeat;
    background-position: center;
    background-size: 100% calc(var(--loader-u, 1px) * 4);
    cursor: pointer;
  }

  .lsi-track input[type='range']::-webkit-slider-runnable-track {
    height: calc(var(--loader-u, 1px) * 4);
    background: transparent;
  }

  .lsi-track input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    box-sizing: border-box;
    width: var(--settings-nub-width);
    height: calc(var(--loader-u, 1px) * 18);
    margin-top: calc(var(--loader-u, 1px) * -7);
    border: 0;
    border-radius: 1px;
    transform: var(--shear-skew);
    background: var(--text-primary);
    transition: background-color 250ms var(--ease-out-quint);
  }

  .lsi-track input[type='range']:hover::-webkit-slider-thumb,
  .lsi-track input[type='range']:focus-visible::-webkit-slider-thumb,
  .lsi-track input[type='range']:active::-webkit-slider-thumb {
    background: var(--warning-subtle);
  }

  .lsi-track input[type='range']::-moz-range-track {
    height: calc(var(--loader-u, 1px) * 4);
    background: transparent;
  }

  .lsi-track input[type='range']::-moz-range-progress {
    height: calc(var(--loader-u, 1px) * 4);
    background: transparent;
  }

  .lsi-track input[type='range']::-moz-range-thumb {
    box-sizing: border-box;
    width: var(--settings-nub-width);
    height: calc(var(--loader-u, 1px) * 18);
    border: 0;
    border-radius: 1px;
    transform: var(--shear-skew);
    background: var(--text-primary);
    transition: background-color 250ms var(--ease-out-quint);
  }

  .lsi-track input[type='range']:hover::-moz-range-thumb,
  .lsi-track input[type='range']:focus-visible::-moz-range-thumb,
  .lsi-track input[type='range']:active::-moz-range-thumb {
    background: var(--warning-subtle);
  }

  .lsi-track input[type='range']:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 3px;
  }

  /* 数值提示：悬停、拖动、键盘聚焦时浮在 nub 上方（官方 `OsuSliderBar.TooltipText`，只在悬停 / 拖动时显示）。nub 中心从半个 nub 宽走到右端减半个 nub 宽。 */
  .lsi-tip {
    position: absolute;
    bottom: calc(100% + var(--loader-u, 1px) * 4);
    left: calc(var(--settings-nub-width) / 2 + (100% - var(--settings-nub-width)) * var(--lsi-v, 0));
    transform: translateX(-50%);
    padding: calc(var(--loader-u, 1px) * 1) calc(var(--loader-u, 1px) * 6);
    border-radius: calc(var(--loader-u, 1px) * 4);
    background: var(--surface-0);
    font-size: calc(var(--loader-u, 1px) * 13);
    line-height: 1.3;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition: opacity 100ms linear;
  }

  .lsi-track:hover .lsi-tip,
  .lsi-track:focus-within .lsi-tip,
  .lsi-track:has(input:active) .lsi-tip {
    opacity: 1;
  }
</style>
