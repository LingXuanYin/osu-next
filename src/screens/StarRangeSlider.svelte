<script lang="ts">
  // 34d 第二阶段：选歌页筛选栏的星级范围滑块（官方 `FilterControl.DifficultyRangeSlider`，`Screens/Select/FilterControl.DifficultyRangeSlider.cs`，
  // 基类 `Graphics/UserInterface/ShearedRangeSlider.cs`，`pinned-b11b274d`）。数值规则（取整、联动、「∞」、颜色）全在 `songSelectStarRange.ts`，这里只管 DOM、指针与样式。
  //
  // 结构照官方：左边一块标签（`ShearedRangeSlider.cs:105-130`），右边是轨道（`:131-165`）——底色是星级色谱（`DifficultyRangeSlider.cs:57-72`），选中区间以外压暗、
  // 选中区间带一圈描边（`:73-90`），两个斜切的端点（`ShearedNub`）带着当前值的字，上界在默认值时写「∞」。全部形状斜切（`OsuGame.SHEAR`），文字正立。
  // 点按落在两个端点中点的哪一侧，就是哪一个端点接手（`ShearedRangeSlider.cs:252-256`）；点在端点上按相对位移拖，点在轨道上直接跳到指针处再拖（`ShearedSliderBar.cs:164-165`，`ShouldHandleAsRelativeDrag`）。
  // 双击端点复位到默认值（49s，`ShearedSliderBar.cs:107-111`、`ShearedNub.cs:216-221`）：下端 0、上端 10.1（「∞」），另一端不动，禁用时不响应。
  //
  // 键盘与读屏：每个端点背后各有一个原生 `<input type="range">`（`step=0.1` 即官方 `KeyboardStep`，`ShearedRangeSlider.cs:140`、`:148`）：方向键、Home / End、读屏的名称与当前值都是它的，
  // 视觉上透明、不接指针。选歌页的键盘路由（`textBoxKeys.ts` 的 `classifyKeyTarget`）把 `<input type="range">` 归为原生部件，方向键让路，不会同时去翻轮播。
  // 与官方的差异：官方两个端点 `AcceptsFocus => false`（`ShearedRangeSlider.cs:195`），键盘只在悬停时可用；DOM 里需要 Tab 能到，所以每个端点可聚焦。
  import FixedWidthText from '../shell/FixedWidthText.svelte'
  import { t } from '../i18n/index.ts'
  import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
  // 44 C4：官方 `ShearedSliderBar` 是 `OsuSliderBar`（用户改值时的刻度音，`OsuSliderBar.cs:52-84`）加 `HoverClickSounds`（`ShearedSliderBar.cs:114`；禁用时点击播禁用样本）。
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverSounds } from '../audio/ui/uiSoundActions.ts'
  import { createSongSelectSounds } from './songSelectSounds.ts'
  import {
    boundFraction,
    pickBound,
    resetBound,
    setLower,
    setUpper,
    starRangeNubFillCss,
    starRangeNubText,
    starRangeNubTextBand,
    starRangeSpectrumCss,
    starRangeValueText,
    valueFromFraction,
    STAR_RANGE_MAX_LOWER,
    STAR_RANGE_MAX_UPPER,
    STAR_RANGE_STEP,
    type StarRange,
    type StarRangeBound,
  } from './songSelectStarRange.ts'

  let { range, disabled = false, onchange }: { range: StarRange; disabled?: boolean; onchange: (next: StarRange) => void } = $props()

  const BOUNDS: readonly StarRangeBound[] = ['lower', 'upper']
  // 33 段 B：读屏名称随界面语言（getter：模板里每次读都按当前语言）。
  const LABELS: Readonly<Record<StarRangeBound, string>> = {
    get lower() {
      return t(SongSelectStrings.starRangeLower)
    },
    get upper() {
      return t(SongSelectStrings.starRangeUpper)
    },
  }
  const MAXIMA: Readonly<Record<StarRangeBound, number>> = { lower: STAR_RANGE_MAX_LOWER, upper: STAR_RANGE_MAX_UPPER }
  const SPECTRUM = starRangeSpectrumCss()

  // 一个官方单位 = `--ss-u` 像素（选歌页根节点写的，见 `songSelectLayout.ts`）；下面三个长度都是「官方单位数 × u」，单位数在 `app.css` 的 `--star-range-*` 里。
  const NUB_W = 'calc(var(--ss-u) * var(--star-range-nub-width))'
  const RADIUS = 'calc(var(--ss-u) * var(--star-range-radius))'
  /** 端点中心可走的行程（官方 `RangePadding = Nub.Width / 2`，`ShearedSliderBar.cs:68`）：轨道宽减去一个端点宽。 */
  const TRAVEL = `(100% - ${NUB_W})`

  const lowerFraction = $derived(boundFraction(range, 'lower'))
  const upperFraction = $derived(boundFraction(range, 'upper'))

  let trackEl: HTMLDivElement | undefined = $state()
  const inputs: Record<StarRangeBound, HTMLInputElement | undefined> = $state({ lower: undefined, upper: undefined })
  let drag: { bound: StarRangeBound; pointerId: number; grab: number } | null = $state(null)

  // 刻度音：每个端点自己的采样器（官方 `lastSampleTime` / `lastSampleValue` 是每个滑条的字段，上下界各是一个滑条）。
  const sounds = createSongSelectSounds(uiSounds)
  const notch = { lower: sounds.notchSampler('star-range-notch'), upper: sounds.notchSampler('star-range-notch') }
  /** 按下的位置与按住期间走过的最远水平距离：官方拖动之后不触发点击，点击音同样只在没拖动（不到 10 px）时响。 */
  let pressX = 0
  let pressMoved = 0

  function apply(bound: StarRangeBound, value: number): void {
    const next = bound === 'lower' ? setLower(range, value) : setUpper(range, value)
    if (next === range) return
    notch[bound].change(next[bound], boundFraction(next, bound))
    onchange(next)
  }

  /** 轨道与端点的当前屏幕几何（像素）：端点宽读自 DOM，这样不必在 JS 里重算 `calc(var(--ss-u) * …)`。 */
  function geometry(): { left: number; travel: number; nubWidth: number } | null {
    const nub = trackEl?.querySelector<HTMLElement>('[data-bound]')
    if (!trackEl || !nub) return null
    const rect = trackEl.getBoundingClientRect()
    const nubWidth = nub.getBoundingClientRect().width
    return { left: rect.left + nubWidth / 2, travel: rect.width - nubWidth, nubWidth }
  }

  function centreOf(bound: StarRangeBound, g: { left: number; travel: number }): number {
    return g.left + g.travel * boundFraction(range, bound)
  }

  function moveDragTo(clientX: number): void {
    const g = geometry()
    if (!g || !drag || g.travel <= 0) return
    apply(drag.bound, valueFromFraction(drag.bound, (clientX - drag.grab - g.left) / g.travel))
  }

  function onPointerDown(event: PointerEvent): void {
    if (disabled && event.button === 0) uiSounds.playClick('default', { button: 0, enabled: false, tag: 'star-range-click' })
    if (disabled || event.button !== 0 || !trackEl) return
    pressX = event.clientX
    pressMoved = 0
    const g = geometry()
    if (!g) return
    const bound = pickBound(event.clientX, centreOf('lower', g), centreOf('upper', g))
    const offset = event.clientX - centreOf(bound, g)
    // 落在端点身上：相对拖动，不跳；落在轨道上：跳到指针处（grab = 0）。
    drag = { bound, pointerId: event.pointerId, grab: Math.abs(offset) <= g.nubWidth / 2 ? offset : 0 }
    trackEl.setPointerCapture(event.pointerId)
    inputs[bound]?.focus({ preventScroll: true })
    event.preventDefault()
    moveDragTo(event.clientX)
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return
    pressMoved = Math.max(pressMoved, Math.abs(event.clientX - pressX))
    moveDragTo(event.clientX)
  }

  /** 抬起：没拖动（走过的距离不到 10 px）才是一次点击，响点击音。 */
  function onPointerUp(event: PointerEvent): void {
    if (drag && event.pointerId === drag.pointerId && pressMoved < 10) uiSounds.playClick('default', { button: 0, enabled: true, tag: 'star-range-click' })
    endDrag(event)
  }

  function endDrag(event: PointerEvent): void {
    if (drag && event.pointerId === drag.pointerId) drag = null
  }

  function onInput(bound: StarRangeBound, event: Event): void {
    apply(bound, Number((event.currentTarget as HTMLInputElement).value))
  }

  /**
   * 49s：双击端点复位（官方 `ShearedSliderBar.cs:107-111` 端点的 `OnDoubleClicked`：`Current.Disabled` 为假才 `SetDefault()`；`ShearedNub.cs:216-221`）。
   * 只认落在端点身上的双击，而「端点身上」指端点此刻**画出来**的位置（官方 `ShearedNub.OnDoubleClick` 是 drawable 自己收的，命中测试用的就是它此刻的位置）：
   * 轨道上空处的第一下点按会把最近的端点跳过去，端点要 250 ms 才滑到指针下（`ShearedSliderBar.cs:202`），紧接着的第二下落在它滑过去之前的位置上，不算双击在端点上；
   * 若按「值」算出的位置判断，第一下点按之后端点的值已经在指针下，同一下双击会被当成双击在端点上、把它复位。所以读 DOM 里端点的屏幕矩形，不读值。
   * 落点按 `onPointerDown` 同一套规则归到某一个端点（两端点的中点及其左侧归下界），再看指针是否在那个端点的矩形之内；
   * 不用 `event.target` 判断，因为按下时轨道已经 `setPointerCapture`，抬起与随后的 `click` / `dblclick` 都以轨道为目标。
   * 双击的前两下仍各是一次点按（相对拖动，点在端点上不跳），所以到这里值还在原处。复位走与拖动、键盘同一条出口（`onchange`）：筛选、持久化、端点上的字都随之更新；
   * 不响刻度音——官方只有用户拖动 / 按键改值（`OnUserChange`）才响，`SetDefault()` 不经过它。
   */
  function onDoubleClick(event: MouseEvent): void {
    if (disabled || event.button !== 0 || !trackEl) return
    const lower = trackEl.querySelector<HTMLElement>('[data-bound="lower"]')?.getBoundingClientRect()
    const upper = trackEl.querySelector<HTMLElement>('[data-bound="upper"]')?.getBoundingClientRect()
    if (!lower || !upper) return
    const bound = pickBound(event.clientX, (lower.left + lower.right) / 2, (upper.left + upper.right) / 2)
    const drawn = bound === 'lower' ? lower : upper
    if (event.clientX < drawn.left || event.clientX > drawn.right) return
    const next = resetBound(range, bound)
    if (next !== range) onchange(next)
  }
</script>

<div class="ss-star-range" class:is-disabled={disabled} role="group" aria-label={t(SongSelectStrings.starRangeGroup)} data-testid="star-range">
  <span class="ss-star-range-label">{t(SongSelectStrings.starRangeLabel)}</span>
  <!-- 轨道只代指针收事件（拖动、点按）；能聚焦、能读的控件是下面的原生 range，所以这里是 presentation。 -->
  <div
    class="ss-star-range-track"
    class:is-dragging={drag !== null}
    role="presentation"
    bind:this={trackEl}
    data-testid="star-range-track"
    use:hoverSounds={{ enabled: !disabled, tag: 'star-range' }}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={endDrag}
    onlostpointercapture={endDrag}
    ondblclick={onDoubleClick}
  >
    <!-- 斜切的底：底色色谱 + 选中区间以外压暗 + 选中区间的描边。形状整体斜切，端点在它上面、自己斜切。 -->
    <div class="ss-star-range-shape" aria-hidden="true">
      <div class="ss-star-range-spectrum" style:background={SPECTRUM}>
        <div class="ss-star-range-dim ss-star-range-dim--lower" style:width="calc({lowerFraction} * {TRAVEL} + {RADIUS})"></div>
        <div class="ss-star-range-dim ss-star-range-dim--upper" style:width="calc({1 - upperFraction} * {TRAVEL} + {RADIUS})"></div>
      </div>
      <div class="ss-star-range-frame" style:left="calc({lowerFraction} * {TRAVEL})" style:width="calc(({upperFraction} - {lowerFraction}) * {TRAVEL} + {NUB_W})"></div>
    </div>

    {#each BOUNDS as bound (bound)}
      {@const fraction = bound === 'lower' ? lowerFraction : upperFraction}
      <div class="ss-star-range-nub" data-bound={bound} style:left="calc({fraction} * {TRAVEL})">
        <span class="ss-star-range-nub-shape" style:background={starRangeNubFillCss(range[bound])}></span>
        <span class="ss-star-range-nub-text" class:is-light={starRangeNubTextBand(range[bound]) === 'light'} aria-hidden="true">
          <FixedWidthText text={starRangeNubText(range, bound)} />
        </span>
        <input
          class="ss-star-range-input"
          type="range"
          min="0"
          max={MAXIMA[bound]}
          step={STAR_RANGE_STEP}
          value={range[bound]}
          {disabled}
          aria-label={LABELS[bound]}
          aria-valuetext={starRangeValueText(range, bound)}
          data-testid={`star-range-${bound}`}
          bind:this={inputs[bound]}
          oninput={(event) => onInput(bound, event)}
        />
      </div>
    {/each}
  </div>
</div>

<style>
  /* 一整行 30 单位高（`ShearedNub.HEIGHT`）。`--ss-u` 与 `--ss-filter-*` 是选歌页根节点与 `.ss-controls` 写下的变量，这里在它们的作用域里。 */
  .ss-star-range {
    display: flex;
    align-items: stretch;
    flex: 1 1 auto;
    min-width: 0;
    height: calc(var(--ss-u) * var(--star-range-height));
    font-size: var(--ss-filter-font-size);
    line-height: 1;
    user-select: none;
  }

  /* 标签块（官方 `Background3` 底、圆角 5、斜切，`ShearedRangeSlider.cs:105-130`）：形状层做法同筛选栏其它控件——`::before` 斜切、文字正立；
   * 右内边距多留 `高 × 0.2`，让文字落在斜切形状的中线上。 */
  .ss-star-range-label {
    position: relative;
    z-index: 0;
    display: flex;
    flex: none;
    align-items: center;
    box-sizing: border-box;
    padding: 0 calc(var(--ss-u) * var(--star-range-label-pad) + var(--ss-u) * var(--star-range-height) * 0.2) 0 calc(var(--ss-u) * var(--star-range-label-pad));
    white-space: nowrap;
    font-weight: 600;
  }

  .ss-star-range-label::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: calc(var(--ss-u) * var(--star-range-radius));
    background: var(--surface-3);
    transform: skewX(var(--ss-filter-skew));
    transform-origin: right top;
  }

  /* 轨道：向标签那边缩进 10 单位（`ShearedRangeSlider.cs:135`，`Padding.Left = -10`），盖在标签右端之上。 */
  .ss-star-range-track {
    position: relative;
    z-index: 1;
    flex: 1 1 auto;
    min-width: 0;
    margin-left: calc(var(--ss-u) * var(--star-range-track-overlap) * -1);
    cursor: pointer;
    touch-action: none;
  }

  .ss-star-range.is-disabled .ss-star-range-track {
    cursor: not-allowed;
  }

  .ss-star-range-shape {
    position: absolute;
    inset: 0;
    transform: skewX(var(--ss-filter-skew));
    transform-origin: right top;
    pointer-events: none;
  }

  .ss-star-range-spectrum {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: calc(var(--ss-u) * var(--star-range-radius));
  }

  /* 选中区间以外压暗（官方 `Gray(0.05)` 70%，`DifficultyRangeSlider.cs:156`、`:160`）：到端点圆角之下为止（`ShearedSliderBar.cs:179-180` 的 `+ CORNER_RADIUS`）。 */
  .ss-star-range-dim {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--star-range-dim);
    transition: width var(--star-range-move) var(--ease-out-quint);
  }

  .ss-star-range-dim--lower {
    left: 0;
  }

  .ss-star-range-dim--upper {
    right: 0;
  }

  /* 选中区间的描边（官方 `Highlight1` 2 宽，`DifficultyRangeSlider.cs:73-90`），区间之内再罩一层淡亮（`Gray(0.4)` 20%，`:155`、`:161`）；两端各跟着端点走，250 ms OutQuint（`:117-118`）。 */
  .ss-star-range-frame {
    position: absolute;
    top: 0;
    bottom: 0;
    box-sizing: border-box;
    border: calc(var(--ss-u) * var(--star-range-border)) solid var(--accent);
    border-radius: calc(var(--ss-u) * var(--star-range-radius));
    background: var(--star-range-lit);
    transition:
      left var(--star-range-move) var(--ease-out-quint),
      width var(--star-range-move) var(--ease-out-quint);
  }

  /* 端点：一个正立的盒子（位置、宽、命中区），形状层在里面斜切，字正立。 */
  .ss-star-range-nub {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: calc(var(--ss-u) * var(--star-range-nub-width));
    padding-right: calc(var(--ss-u) * var(--star-range-height) * 0.2);
    transition: left var(--star-range-move) var(--ease-out-quint);
  }

  /* 上界压在下界之上：两个端点挨着时，指针归谁由 `pickBound` 按中点定，不由谁在上面定。 */
  .ss-star-range-nub[data-bound='upper'] {
    z-index: 2;
  }

  .ss-star-range-nub-shape {
    position: absolute;
    inset: 0;
    border-radius: calc(var(--ss-u) * var(--star-range-radius));
    transform: skewX(var(--ss-filter-skew));
    transform-origin: right top;
    box-shadow: 0 calc(var(--ss-u) * 2) calc(var(--ss-u) * 6) hsl(0 0% 0% / 0.3);
    transition: filter 800ms var(--ease-out-quint);
  }

  /* 悬停 / 拖动时亮一点（官方 `Glowing`，`GlowingAccentColour = 底色.Lighten(0.1)`，`DifficultyRangeSlider.cs:176`；`ShearedSliderBar.cs:151-153`）。
   * 时序同官方 `ShearedNub.updateDisplay`（`ShearedNub.cs:196-212`）：40 ms 提亮、800 ms OutQuint 回落（设置页滑块 `SettingsScreen.svelte` 的 nub 同一做法）。 */
  .ss-star-range-nub:hover .ss-star-range-nub-shape,
  .ss-star-range-track.is-dragging .ss-star-range-nub-shape {
    filter: brightness(1.12);
    transition-duration: 40ms;
  }

  .ss-star-range-nub-text {
    position: relative;
    z-index: 1;
    font-weight: 600;
    color: var(--star-text-dark);
    pointer-events: none;
  }

  .ss-star-range-nub-text.is-light {
    color: var(--star-text-light);
  }

  /* 原生 range：透明、不接指针，只负责键盘与读屏。焦点环画在斜切的形状层上（与筛选栏其它控件同一套，`SongSelect.svelte` 的 `.ss-controls` 焦点规则）。 */
  .ss-star-range-input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    pointer-events: none;
  }

  .ss-star-range-input:focus-visible {
    outline: none;
  }

  .ss-star-range-nub:has(.ss-star-range-input:focus-visible) .ss-star-range-nub-shape {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
