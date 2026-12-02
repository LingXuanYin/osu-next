<script lang="ts">
  // 27-3b：回放设置面板（官方 `ReplaySettingsOverlay` + `PlaybackSettings`；`pinned-b11b274d`）。
  //
  // 面板（`ReplaySettingsOverlay.cs`、`ExpandingContainer.cs`）：
  // - 贴右缘、占满高；收起宽 0，展开宽 290（270 + 2 × 10），宽度动画 500 ms OutQuint（`watchOverlay.ts` 的常量）。内容边距 10、组间距 20（`:56-63`）。
  // - 底是从左到右的黑色渐变，透明度 0 → 0.8（`:79-87`）。
  // - 齿轮：30 px 的图标按钮，挂在面板左缘外侧、外边距 5（`:70-77`），竖向贴 HUD 右上那组元素的底边（`:110-111`，由 `cogTop` 给）。点它切换展开。
  // - 展开与否不看悬停，只看指针的横坐标：落在 [齿轮左缘, 面板右缘 + 290] 内就展开，拖着滑块时保持展开（`:100-128`，纯函数 `expandedByPointerX`）。
  //   指针在齿轮左边时只有已展开才复查（`:97-98`、`:113-117`）。
  //
  // 「播放」一组（`PlaybackSettings.cs`、`SettingsToolboxGroup.cs`）：
  // - 组宽 270、标题栏高 30、圆角 5（`SettingsToolboxGroup.cs:26-30`）；标题粗体 17、大写（`:116-120`）。
  // - 组底色取令牌 `--settings-toolbox-group-bg`（官方 `colourProvider.Background4`，`:89-94`；黑色只是没有色板时的回退，Player 缓存的是 Purple 色板，`Player.cs:125-128`），与下面视觉、音频两组同色；
  //   透明度 0.1，指针在组内时 1，500 ms OutQuint；标题栏右侧的折叠钮只在指针在组内时显示（`:197-203`）。
  // - 折叠（`groupExpanded` 为假）：内容高度收到 0，250 ms OutQuint；指针在组内或正拖着组里的滑块时照样展开（`:162-191`）。标题栏变灰 0.7（`:193`）。
  //   折叠状态是持久化设置 `replayPlaybackControlsExpanded`（`ReplayPlayer.cs:103`），由调用方读写。
  // - 内容：一行七个按钮，间距 5（`PlaybackSettings.cs:61-131`）；行与滑块之间 10（`:58`）；倍速滑块与右上角的 `0.00x`（`:133-161`）。
  // - 之后是 VisualSettings、AudioSettings 两组（`ReplaySettingsOverlay.cs:56-63`），与过渡屏右栏是同一组件（16e，D400；`LoaderSettingsGroups.svelte`，`scope="replay"`），读写同一份设置。
  //
  // 「分析设置」一组（25d，只有 osu!；官方 `ReplayAnalysisSettings.cs:17-55`、`DrawableOsuRuleset.cs:50`）：四个开关（点击标记、逐帧标记、光标轨迹、隐藏游玩光标）与显示长度滑块（200–2000、步长 200），
  // 值是持久化设置（`OsuRulesetConfigManager.cs:26-30`，默认全关、800），本组件自己读写设置存储，叠层从同一份设置里读（`OsuPlayfieldRenderer`）。
  // 官方 `AddSettings` 把它追加在所有组之后（`ReplayPlayer.cs:88`、`ReplaySettingsOverlay.cs:56-63`），所以排在 VisualSettings、AudioSettings 之后；折叠状态不持久化（`PlayerSettingsGroup` 默认展开）。
  import { onMount } from 'svelte'
  import WatchIconButton from './WatchIconButton.svelte'
  import Icon from '../shell/Icon.svelte'
  import { EXPANDED_WIDTH_PX, EXPAND_DURATION_MS, expandedAfterCogActivation, expandedByPointerX } from './watchOverlay.ts'
  import { USER_RATE_MAX, USER_RATE_MIN, USER_RATE_PRECISION } from './playbackRate.ts'
  import { sliderTrackFill } from '../settings/sliderTrack.ts'
  import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { REPLAY_ANALYSIS_RULES } from '../modes/osu/replayAnalysis.ts'
  import LoaderSettingsGroups from '../screens/loader/LoaderSettingsGroups.svelte'
  import RevertToDefaultButton from '../settings/RevertToDefaultButton.svelte'
  import { atDefaultOf, revertSetting } from '../settings/revertToDefault.ts'
  import { hudUnit } from '../screens/hud/hudLayout.ts'
  // 44 段 D（C3 / C4 / C14）：本面板的复选框、滑条、折叠钮的界面音效，规则与出处在 `screens/loader/loaderControlSoundRules.ts`。
  import { playCheckSound, sliderSounds } from '../screens/loader/loaderControlSounds.ts'
  import { hoverClickSounds, hoverSounds } from '../audio/ui/uiSoundActions.ts'
  import { t } from '../i18n/index.ts'
  import { ReplayStrings } from '../i18n/strings/replay.ts'

  interface Props {
    /** 整个回放浮层是否显示（Ctrl+H）。隐藏时不响应指针，也不因指针展开。 */
    active: boolean
    /** 齿轮的上沿（CSS 长度），见上方说明。 */
    cogTop: string
    /** 要不要「分析设置」一组：只有 osu!（官方 `ReplayAnalysisOverlay` 在 osu! ruleset 里）。 */
    analysis: boolean
    paused: boolean
    userRate: number
    groupExpanded: boolean
    onToggleGroupExpanded: () => void
    onUserRateInput: (rate: number) => void
    /** ±1、±10 秒（官方 `SeekInDirection(±1 / ±10)`，按钮不乘用户倍速）。 */
    onSeekBy: (amountSeconds: number) => void
    onStep: (direction: 1 | -1) => void
    onTogglePause: () => void
    onRepeatTick: (pitch: number) => void
  }
  let {
    active,
    cogTop,
    analysis,
    paused,
    userRate,
    groupExpanded,
    onToggleGroupExpanded,
    onUserRateInput,
    onSeekBy,
    onStep,
    onTogglePause,
    onRepeatTick,
  }: Props = $props()

  let rootEl: HTMLDivElement | undefined = $state()
  let cogWrapEl: HTMLDivElement | undefined = $state()
  let expanded = $state(false)
  let groupHovered = $state(false)
  let sliderDragging = $state(false)
  /** 拖的是视觉、音频、分析设置三组里的滑条：面板同样保持展开（`ExpandingContainer` 不分是哪个组的滑块），但不影响「播放」组的折叠。 */
  let groupsDragging = $state(false)
  let lastPointerX: number | null = null
  let lastPointerType = 'mouse'

  const groupOpen = $derived(groupExpanded || groupHovered || sliderDragging)
  const rateRange = (USER_RATE_MAX - USER_RATE_MIN)

  // 25d：分析设置组的展开、悬停与五个设置值（订阅设置存储，设置页或别处改了也跟着变）。
  let analysisExpanded = $state(true)
  let analysisHovered = $state(false)
  const analysisOpen = $derived(analysisExpanded || analysisHovered || groupsDragging)
  const lengthRule = REPLAY_ANALYSIS_RULES.displayLength
  /** 四个开关（官方 `ReplayAnalysisSettings.cs:17-34` 的 `PlayerCheckbox`）。`id` 同时是 testid 与界面音效标签的后缀。 */
  const ANALYSIS_TOGGLES = [
    { id: 'click-markers', def: SETTINGS_SCHEMA.replayClickMarkersEnabled, label: () => t(ReplayStrings.showClickMarkers) },
    { id: 'frame-markers', def: SETTINGS_SCHEMA.replayFrameMarkersEnabled, label: () => t(ReplayStrings.showFrameMarkers) },
    { id: 'cursor-path', def: SETTINGS_SCHEMA.replayCursorPathEnabled, label: () => t(ReplayStrings.showCursorPath) },
    { id: 'hide-cursor', def: SETTINGS_SCHEMA.replayCursorHideEnabled, label: () => t(ReplayStrings.hideGameplayCursor) },
  ] as const
  let analysisToggles = $state<Record<string, boolean>>(Object.fromEntries(ANALYSIS_TOGGLES.map((x) => [x.id, getSetting(x.def)])))
  let displayLength = $state(getSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength))
  $effect(() => {
    const offs = ANALYSIS_TOGGLES.map((x) => subscribeSetting(x.def, (v) => (analysisToggles[x.id] = v)))
    return () => {
      for (const off of offs) off()
    }
  })
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength, (v) => (displayLength = v)))

  function onDisplayLengthInput(e: Event): void {
    setSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength, Number((e.currentTarget as HTMLInputElement).value))
  }

  /** 一个官方单位的屏幕像素（50a）：回放浮层铺满游玩屏，单位同 HUD（`hudLayout.ts` 的 `hudUnit`，CSS 里的 `--hud-u` 是同一个量）。 */
  function unitPx(): number {
    const host = rootEl?.parentElement
    return host ? hudUnit(host.clientWidth, host.clientHeight) : 1
  }

  function cogLeftX(): number {
    return cogWrapEl!.getBoundingClientRect().left
  }

  function checkExpanded(): void {
    if (lastPointerX === null || !rootEl) return
    expanded = expandedByPointerX(lastPointerX, cogLeftX(), rootEl.getBoundingClientRect().right + EXPANDED_WIDTH_PX * unitPx(), sliderDragging || groupsDragging)
  }

  /** 75：点齿轮，鼠标 / 笔（会悬停）按指针规则定；触屏（没有悬停、也没有移动事件）和键盘才切换。理由见 `expandedAfterCogActivation`。 */
  function onCogAction(): void {
    if (!rootEl) return
    const pointerX = lastInputWasPointer && lastPointerType !== 'touch' ? lastPointerX : null
    expanded = expandedAfterCogActivation(expanded, pointerX, cogLeftX(), rootEl.getBoundingClientRect().right + EXPANDED_WIDTH_PX * unitPx(), sliderDragging || groupsDragging)
  }

  function onWindowPointerMove(e: PointerEvent): void {
    if (!active) return
    lastPointerX = e.clientX
    if (expanded || e.clientX > cogLeftX()) checkExpanded()
  }

  /** 75：触屏点按不产生 `pointermove`，面板展开后点齿轮左边收不起来（官方触屏是先补一个鼠标移动，`:100-104`）：按下时补做一次展开判定。鼠标仍只看移动。 */
  function onWindowPointerDown(e: PointerEvent): void {
    if (!active || e.pointerType !== 'touch') return
    lastPointerX = e.clientX
    if (expanded) checkExpanded()
  }

  function onWindowPointerUp(): void {
    if (!sliderDragging && !groupsDragging) return
    sliderDragging = false
    groupsDragging = false
    if (expanded) checkExpanded()
  }

  function onRateInput(e: Event): void {
    onUserRateInput(Number((e.currentTarget as HTMLInputElement).value))
  }

  // 47t：官方的复选框不取键盘焦点（`osu.Framework/Graphics/UserInterface/Checkbox.cs` 没有覆盖 `AcceptsFocus`），点过之后回放键（Space、方向键、Ctrl+H，`ReplayPlayer.OnPressed`、
  // `ReplayOverlay.OnPressed`）照常生效。浏览器里点复选框会把焦点留在它上面，而 `Gameplay` 的回放键处理对任何 `<input>` 目标都让路（为的是倍速滑块有焦点时方向键归滑块）：
  // Ctrl+H 失效，Space 反而去切换复选框。所以鼠标 / 触屏点过的复选框在 `change` 之后立刻交还焦点；Tab 进来再用键盘切换的（上一次输入是按键）不动，键盘用户的焦点位置保住。
  // 面板里的复选框（分析组、视觉 / 音频组）都在这一个根节点底下，一处处理；`LoaderSettingsGroups` 在过渡屏右栏里不经过这里，那边没有回放键。
  let lastInputWasPointer = false
  function releasePointerFocus(e: Event): void {
    const el = e.target
    if (lastInputWasPointer && el instanceof HTMLInputElement && el.type === 'checkbox') el.blur()
  }

  /** 50b：鼠标按在恢复钮上不取焦点（钮留着焦点，回放键里的 Space 会去点它而不是暂停回放，同 `WatchIconButton` 的做法）；键盘（Tab + Enter）照常能点。 */
  function keepFocusOffButtons(e: MouseEvent): void {
    if (e.target instanceof Element && e.target.closest('button')) e.preventDefault()
  }

  onMount(() => {
    window.addEventListener('pointermove', onWindowPointerMove)
    window.addEventListener('pointerdown', onWindowPointerDown)
    window.addEventListener('pointerup', onWindowPointerUp)
    window.addEventListener('pointercancel', onWindowPointerUp)
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove)
      window.removeEventListener('pointerdown', onWindowPointerDown)
      window.removeEventListener('pointerup', onWindowPointerUp)
      window.removeEventListener('pointercancel', onWindowPointerUp)
    }
  })
</script>

<div
  class="watch-controls"
  role="presentation"
  data-testid="watch-controls"
  data-expanded={expanded}
  bind:this={rootEl}
  style:width={expanded ? `calc(var(--hud-u) * ${EXPANDED_WIDTH_PX})` : '0px'}
  style:transition={`width ${EXPAND_DURATION_MS}ms var(--ease-out-quint)`}
  onpointerdowncapture={(e) => {
    lastInputWasPointer = true
    lastPointerType = e.pointerType
    lastPointerX = e.clientX
  }}
  onkeydowncapture={() => (lastInputWasPointer = false)}
  onchange={releasePointerFocus}
>
  <div class="cog" style:top={cogTop} bind:this={cogWrapEl}>
    <WatchIconButton icon="cog" label={expanded ? t(ReplayStrings.panelCollapse) : t(ReplayStrings.panelExpand)} testid="watch-cog" onAction={onCogAction} />
  </div>
  <div class="scroll">
    <div class="content">
      <section
        class="group"
        data-testid="watch-playback-group"
        data-expanded={groupExpanded}
        data-open={groupOpen}
        aria-label={t(ReplayStrings.playbackTitle)}
        onpointerenter={() => (groupHovered = true)}
        onpointerleave={() => (groupHovered = false)}
      >
        <header class="group-header" class:collapsed={!groupExpanded}>
          <h3>{t(ReplayStrings.playbackTitle)}</h3>
          <button
            type="button"
            class="group-toggle"
            data-testid="watch-playback-group-toggle"
            use:hoverClickSounds={{ set: 'button', tag: 'watch-group-toggle:playback' }}
            aria-label={t(groupExpanded ? ReplayStrings.groupCollapse : ReplayStrings.groupExpand, { title: t(ReplayStrings.playbackTitle) })}
            aria-expanded={groupExpanded}
            onmousedown={(e) => e.preventDefault()}
            onclick={onToggleGroupExpanded}><Icon name="bars" /></button
          >
        </header>
        <div class="group-body" class:open={groupOpen}>
          <div class="group-inner">
            <div class="buttons">
              <WatchIconButton icon="fast-backward" label={t(ReplayStrings.seekBackward, { seconds: 10 })} testid="watch-seek-back-10" repeating onAction={() => onSeekBy(-10)} {onRepeatTick} />
              <WatchIconButton icon="backward" label={t(ReplayStrings.seekBackward, { seconds: 1 })} testid="watch-seek-back-1" repeating onAction={() => onSeekBy(-1)} {onRepeatTick} />
              <WatchIconButton icon="step-backward" label={t(ReplayStrings.stepBackward)} testid="watch-step-back" repeating onAction={() => onStep(-1)} {onRepeatTick} />
              <WatchIconButton
                icon={paused ? 'play-circle' : 'pause-circle'}
                label={paused ? t(ReplayStrings.resume) : t(ReplayStrings.pause)}
                testid="watch-toggle-pause"
                scale={1.4}
                iconScale={1.4}
                onAction={onTogglePause}
              />
              <WatchIconButton icon="step-forward" label={t(ReplayStrings.stepForward)} testid="watch-step-forward" repeating onAction={() => onStep(1)} {onRepeatTick} />
              <WatchIconButton icon="forward" label={t(ReplayStrings.seekForward, { seconds: 1 })} testid="watch-seek-forward-1" repeating onAction={() => onSeekBy(1)} {onRepeatTick} />
              <WatchIconButton icon="fast-forward" label={t(ReplayStrings.seekForward, { seconds: 10 })} testid="watch-seek-forward-10" repeating onAction={() => onSeekBy(10)} {onRepeatTick} />
            </div>
            <label class="rate">
              <span class="rate-row">
                <span class="rate-label">{t(ReplayStrings.playbackSpeed)}</span>
                <span class="rate-text" data-testid="watch-rate-text">{userRate.toFixed(2)}x</span>
              </span>
              <input
                type="range"
                data-testid="watch-rate-slider"
                min={USER_RATE_MIN}
                max={USER_RATE_MAX}
                step={USER_RATE_PRECISION}
                value={userRate}
                style:background-image={sliderTrackFill((userRate - USER_RATE_MIN) / rateRange)}
                oninput={onRateInput}
                use:sliderSounds={{ tag: 'watch-slider:rate' }}
                onpointerdown={() => (sliderDragging = true)}
              />
            </label>
          </div>
        </div>
      </section>
      <!-- D400：视觉、音频两组（官方 `ReplaySettingsOverlay.cs:56-63`），与过渡屏右栏同一组件。 -->
      <div
        class="extra-groups"
        role="presentation"
        onpointerdown={(e) => {
          if (e.target instanceof HTMLInputElement && e.target.type === 'range') groupsDragging = true
        }}
      >
        <LoaderSettingsGroups groupIds={['visual', 'audio']} scope="replay" />
      </div>
      <!-- 25d：分析设置组排在 16e 的视觉、音频两组之后（官方 `AddSettings` 追加在所有组后，`ReplayPlayer.cs:88`）。 -->
      {#if analysis}
        <section
          class="group"
          data-testid="watch-analysis-group"
          data-expanded={analysisExpanded}
          data-open={analysisOpen}
          aria-label={t(ReplayStrings.analysisTitle)}
          onpointerenter={() => (analysisHovered = true)}
          onpointerleave={() => (analysisHovered = false)}
        >
          <header class="group-header" class:collapsed={!analysisExpanded}>
            <h3>{t(ReplayStrings.analysisTitle)}</h3>
            <button
              type="button"
              class="group-toggle"
              data-testid="watch-analysis-group-toggle"
              use:hoverClickSounds={{ set: 'button', tag: 'watch-group-toggle:analysis' }}
              aria-label={t(analysisExpanded ? ReplayStrings.groupCollapse : ReplayStrings.groupExpand, { title: t(ReplayStrings.analysisTitle) })}
              aria-expanded={analysisExpanded}
              onmousedown={(e) => e.preventDefault()}
              onclick={() => (analysisExpanded = !analysisExpanded)}><Icon name="bars" /></button
            >
          </header>
          <div class="group-body" class:open={analysisOpen}>
            <div class="group-inner">
              <!-- 50b：五个条目各挂一个 player 样式的恢复默认钮（官方 `ReplayAnalysisSettings.cs:17-34` 的 `PlayerCheckbox` / `PlayerSliderBar` 都是 `SettingsItem`，自带 `RevertToDefaultButton`，`PlayerCheckbox.cs:12`、`PlayerSliderBar.cs:13`）。
                   条目版式同视觉、音频两组（`LoaderSettingsGroups.svelte`）：条目左右各让出 20 单位（左边那 20 是恢复钮的槽，`SettingsItem.cs:189-205`），条目间距 15、组内边距 上 5 / 左右 10 / 下 10（`SettingsToolboxGroup.cs:26-30`、`:42-43`）。
                   恢复钮在 `label` 外面：点它不会连带切换开关。鼠标按下不抢焦点（同 `WatchIconButton`）：焦点留在钮上，Space 就去点它而不是暂停回放。 -->
              <div class="analysis-items" role="presentation" onmousedown={keepFocusOffButtons}>
                {#each ANALYSIS_TOGGLES as item (item.id)}
                  <div class="a-item">
                    <label class="toggle-row" use:hoverSounds={{ tag: 'watch-toggle-row' }}>
                      <input
                        type="checkbox"
                        data-testid={`watch-analysis-${item.id}`}
                        checked={analysisToggles[item.id]}
                        onchange={(e) => {
                          playCheckSound(e.currentTarget.checked, `watch-toggle:${item.id}`)
                          setSetting(item.def, e.currentTarget.checked)
                        }}
                      />
                      {item.label()}
                    </label>
                    <RevertToDefaultButton
                      variant="player"
                      atDefault={atDefaultOf(analysisToggles[item.id], item.def)}
                      onRevert={() => revertSetting(item.def)}
                      testid={`watch-analysis-${item.id}-revert`}
                    />
                  </div>
                {/each}
                <div class="a-item">
                  <label class="rate">
                    <span class="rate-row">
                      <span class="rate-label">{t(ReplayStrings.displayLength)}</span>
                      <span class="rate-text" data-testid="watch-analysis-length-text">{displayLength} ms</span>
                    </span>
                    <input
                      type="range"
                      data-testid="watch-analysis-length-slider"
                      min={lengthRule.min}
                      max={lengthRule.max}
                      step={lengthRule.step}
                      value={displayLength}
                      style:background-image={sliderTrackFill((displayLength - lengthRule.min) / (lengthRule.max - lengthRule.min))}
                      oninput={onDisplayLengthInput}
                      use:sliderSounds={{ tag: 'watch-slider:analysis-length' }}
                      onpointerdown={() => (groupsDragging = true)}
                    />
                  </label>
                  <RevertToDefaultButton
                    variant="player"
                    atDefault={atDefaultOf(displayLength, SETTINGS_SCHEMA.replayAnalysisDisplayLength)}
                    onRevert={() => revertSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength)}
                    slotHeight="calc(var(--hud-u) * 14 * var(--line-height-normal))"
                    testid="watch-analysis-length-revert"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>
      {/if}
    </div>
  </div>
</div>

<style>
  /* 50a：本面板的尺寸单位。官方回放浮层在屏幕层里，随缩放链等比（`ReplaySettingsOverlay` / `SettingsToolboxGroup`：组宽 270、标题栏 30、圆角 5，`SettingsToolboxGroup.cs:26-30`；
     展开宽 270 + 10 × 2，`ReplaySettingsOverlay.cs:24-28`）：下面的长度一律是 `calc(var(--hud-u) * 官方单位数)`，`--hud-u` 由 `Gameplay.svelte` 的 `.watch-overlay` 定义，同 HUD。1–2 px 的焦点描边与悬停光晕不乘。
     面板里共用的视觉 / 音频组（`LoaderSettingsGroups`）读 `--loader-u`，开关与滑条的 nub 读设置页共用的 `--settings-nub-*` 令牌（50 × 15、边 3、轨道 5）：在本面板里把它们接到同一个单位。 */
  .watch-controls {
    --loader-u: var(--hud-u);
    --settings-nub-width: calc(var(--hud-u) * 50);
    --settings-nub-height: calc(var(--hud-u) * 15);
    --settings-nub-border: calc(var(--hud-u) * 3);
    --settings-track-height: calc(var(--hud-u) * 5);
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    /* 渐变底：黑 0 → 0.8，从左到右（`ReplaySettingsOverlay.cs:79-87`）。 */
    background: linear-gradient(to right, rgb(0 0 0 / 0), rgb(0 0 0 / 0.8));
    pointer-events: auto;
  }

  /* 齿轮挂在面板左缘外侧：原点在右上、锚在左上，外边距 5（`:70-77`）。`top` 是 HUD 右上元素组的绘制底边（`:111`，由 `cogTop` 给），按钮的外边距在绘制矩形之外，
   * 所以再往下 5（36）。 */
  .cog {
    position: absolute;
    right: calc(100% + var(--hud-u) * 5);
    margin-top: calc(var(--hud-u) * 5);
    display: flex;
  }

  .scroll {
    position: absolute;
    inset: 0;
    overflow: hidden auto;
    scrollbar-width: none;
  }

  .content {
    display: flex;
    flex-direction: column;
    gap: calc(var(--hud-u) * 20);
    margin: calc(var(--hud-u) * 10);
    width: calc(var(--hud-u) * 270);
  }

  .extra-groups {
    display: flex;
    flex-direction: column;
    gap: calc(var(--hud-u) * 20);
  }

  .group {
    width: calc(var(--hud-u) * 270);
    border-radius: calc(var(--hud-u) * 5);
    overflow: hidden;
    /* 组底色与「视觉」「音频」两组（`LoaderSettingsGroup` 的 `.lsg-bg`）同一个令牌（71）：官方四组都是 `PlayerSettingsGroup`，底 Box 取 `colourProvider.Background4`，
       黑色只是没有色板时的回退（`SettingsToolboxGroup.cs:89-94`）。静止透明度 0.1，指针在组内 1，500 ms OutQuint（`:197-203`）。 */
    background: color-mix(in srgb, var(--settings-toolbox-group-bg) 10%, transparent);
    transition: background-color var(--duration-hover) var(--ease-out-quint);
    color: var(--text-primary);
    font-family: var(--font-family-base);
  }

  .group:hover {
    background: var(--settings-toolbox-group-bg);
  }

  .group-header {
    position: relative;
    display: flex;
    align-items: center;
    height: calc(var(--hud-u) * 30);
    transition: color 200ms var(--ease-out-quint);
  }

  .group-header.collapsed {
    color: rgb(179 179 179);
  }

  h3 {
    margin: 0;
    padding: 0 calc(var(--hud-u) * 30) 0 calc(var(--hud-u) * 10);
    font-size: calc(var(--hud-u) * 17);
    font-weight: var(--font-weight-bold);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }

  /* 折叠钮：图标按钮缩到 0.75，中心在右缘内 15（`SettingsToolboxGroup.cs:122-130`）；只在指针在组内时显示（`:202`）。 */
  .group-toggle {
    position: absolute;
    right: calc(var(--hud-u) * 15);
    top: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--hud-u) * 22.5);
    height: calc(var(--hud-u) * 22.5);
    padding: 0;
    border: 0;
    border-radius: calc(var(--hud-u) * 7.5);
    background: none;
    color: inherit;
    font-size: calc(var(--hud-u) * 13.5);
    transform: translate(50%, -50%);
    opacity: 0;
    cursor: pointer;
    transition: opacity var(--duration-hover) var(--ease-out-quint), background-color var(--duration-hover) var(--ease-out-quint);
  }

  .group:hover .group-toggle,
  .group-toggle:focus-visible {
    opacity: 1;
  }

  .group-toggle:hover {
    background: rgb(255 255 255 / 0.1);
  }

  .group-toggle:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .group-body {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows 250ms var(--ease-out-quint);
  }

  .group-body.open {
    grid-template-rows: 1fr;
  }

  .group-inner {
    min-height: 0;
    overflow: hidden;
  }

  .buttons {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--hud-u) * 5);
    padding: calc(var(--hud-u) * 5) calc(var(--hud-u) * 10) 0;
  }

  .rate {
    display: flex;
    flex-direction: column;
    gap: calc(var(--hud-u) * 4);
    padding: calc(var(--hud-u) * 10);
  }

  .rate-row {
    display: flex;
    justify-content: space-between;
    font-size: calc(var(--hud-u) * 14);
  }

  .rate-label {
    color: var(--text-secondary);
  }

  .rate-text {
    margin-right: calc(var(--hud-u) * 20);
    font-weight: var(--font-weight-bold);
  }

  /* 分析设置组（50b）：版式同视觉、音频两组——组内边距 上 5 / 左右 10 / 下 10，条目间距 15（`SettingsToolboxGroup.cs:42-43`）。 */
  .analysis-items {
    display: flex;
    flex-direction: column;
    gap: calc(var(--hud-u) * 15);
    padding: calc(var(--hud-u) * 5) calc(var(--hud-u) * 10) calc(var(--hud-u) * 10);
  }

  /* 条目：左右各让出 20 单位；左边那一块是恢复钮的槽（钮绝对定位在这个条目的左上角，`SettingsItem.cs:189-205`）。 */
  .a-item {
    position: relative;
    padding: 0 calc(var(--hud-u) * 20);
  }

  .toggle-row {
    display: flex;
    flex-direction: row-reverse;
    justify-content: space-between;
    align-items: center;
    gap: calc(var(--hud-u) * 8);
    font-size: calc(var(--hud-u) * 14);
    cursor: pointer;
  }

  .toggle-row input[type='checkbox'] {
    -webkit-appearance: none;
    appearance: none;
    box-sizing: border-box;
    flex-shrink: 0;
    width: var(--settings-nub-width);
    height: var(--settings-nub-height);
    margin: 0;
    border: var(--settings-nub-border) solid var(--text-primary);
    border-radius: var(--radius-pill);
    background: transparent;
    cursor: pointer;
    transition:
      background-color 800ms var(--ease-out-quint),
      box-shadow 800ms var(--ease-out-quint);
  }

  .toggle-row input[type='checkbox']:checked {
    background: var(--accent);
  }

  .toggle-row input[type='checkbox']:hover {
    box-shadow: 0 0 8px var(--accent);
    transition-duration: 40ms;
  }

  .toggle-row input[type='checkbox']:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 分析组里的滑块行（`.rate`）自带 10 的内边距，已经在 `.a-item` 的内边距里，所以去掉。 */
  .a-item .rate {
    padding: 0;
  }

  /* 滑块照设置页的同款（`SettingsScreen.svelte` 的 `.slider-row input[type='range']`，官方 `RoundedSliderBar`）。 */
  input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: var(--settings-nub-height);
    margin: 0;
    border-radius: var(--radius-pill);
    background-repeat: no-repeat;
    background-position: center;
    background-size: 100% var(--settings-track-height);
    cursor: pointer;
  }

  input[type='range']::-webkit-slider-runnable-track {
    height: var(--settings-track-height);
    background: transparent;
  }

  input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    box-sizing: border-box;
    width: var(--settings-nub-width);
    height: var(--settings-nub-height);
    margin-top: calc((var(--settings-track-height) - var(--settings-nub-height)) / 2);
    border: var(--settings-nub-border) solid var(--text-primary);
    border-radius: var(--radius-pill);
    background: var(--accent);
    transition: box-shadow 800ms var(--ease-out-quint);
  }

  input[type='range']:hover::-webkit-slider-thumb,
  input[type='range']:active::-webkit-slider-thumb {
    box-shadow: 0 0 8px var(--accent);
    transition-duration: 40ms;
  }

  input[type='range']::-moz-range-track {
    height: var(--settings-track-height);
    background: transparent;
  }

  input[type='range']::-moz-range-thumb {
    box-sizing: border-box;
    width: var(--settings-nub-width);
    height: var(--settings-nub-height);
    border: var(--settings-nub-border) solid var(--text-primary);
    border-radius: var(--radius-pill);
    background: var(--accent);
  }

  input[type='range']:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
