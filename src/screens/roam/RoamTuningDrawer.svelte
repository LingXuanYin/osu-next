<script lang="ts">
  // #87 PR-C「漫游调谐」抽屉（键 T）：星级（自动 / 手动）、探索度、mania 键数与长条比例、曲目时长、标签倾向。没有数字输入框：
  // 自动开着时星级折成只读一行；关掉才出现斜切双柄区间（选歌页的 `StarRangeSlider.svelte`，同一个控件）。改动由宿主立即写进设置，之后补进来的卡用新条件。
  // 年份不在这里：漫游台不按年份筛（宿主进屏时把年份放回全范围），不留玩家看不见的过滤。官方没有漫游，有意偏离官方，见 #87。
  import { t } from '../../i18n/index.ts'
  import { RoamStrings } from '../../i18n/strings/roam.ts'
  import { ArcadeRoamStrings } from '../../i18n/strings/arcadeRoam.ts'
  import { hoverClickSounds } from '../../audio/ui/uiSoundActions.ts'
  import type { RoamFilters, RoamSource } from '../../roam/types.ts'
  import { ROAM_CACHE_LIMIT_MAX, ROAM_CACHE_LIMIT_MIN } from '../../roam/roamCache.ts'
  import StarRangeSlider from '../StarRangeSlider.svelte'
  import RoamDrawer from './RoamDrawer.svelte'
  import {
    DURATION_RANGES,
    DURATION_SEGMENTS,
    KEY_SEGMENTS,
    LN_RANGES,
    LN_SEGMENTS,
    durationSegmentOf,
    lnSegmentOf,
    sliderRangeOf,
    starsOfSliderRange,
    type DurationSegment,
    type LnSegment,
    type StarRow,
  } from './roamStageModel.ts'

  interface Props {
    filters: RoamFilters
    starRow: StarRow
    notice: string
    /** #50 D2：画像用上了官方 Best 时的一行说明（只在登录且有数据时给，否则 null）。 */
    officialNote?: string | null
    /** #87：漫游缓存上限（1–20 集；设置 `roamCacheLimit`，与设置页「维护 → 谱面」同一项）。 */
    cacheLimit: number
    onCacheLimit: (next: number) => void
    /** #87 Q10：「手打结算后自动下一首」（设置 `roamAutoNextAfterHuman`，缺省关）。 */
    autoNextAfterHuman: boolean
    onAutoNextAfterHuman: (next: boolean) => void
    /** #135：「从电台当前位置开打」（设置 `roamResumeFromRadio`，缺省开）。 */
    resumeFromRadio: boolean
    /** #160 S3：漫游台给不给电台自动。街机模式下不给：开关停用（设置值不动），下面写明原因。缺省给。 */
    radioAutoOffered?: boolean
    onResumeFromRadio: (next: boolean) => void
    onChange: (patch: Partial<RoamFilters>) => void
    onReset: () => void
    onClose: () => void
    /** #192 U2：竖屏底部抽屉开没开（宿主关上之后还留着它一会儿，收起动画走完），见 `RoamDrawer.svelte`。缺省开。 */
    open?: boolean
  }
  let { filters, starRow, notice, officialNote = null, cacheLimit, onCacheLimit, radioAutoOffered = true, autoNextAfterHuman, onAutoNextAfterHuman, resumeFromRadio, onResumeFromRadio, onChange, onReset, onClose, open = true }: Props = $props()

  /** 缓存上限拖动中的值（松手才写设置：调低会立即淘汰，不能每一格都删一次）。 */
  let limitLive = $state<number | null>(null)
  const limit = $derived(limitLive ?? cacheLimit)
  const limitFraction = $derived((limit - ROAM_CACHE_LIMIT_MIN) / (ROAM_CACHE_LIMIT_MAX - ROAM_CACHE_LIMIT_MIN))

  /** 探索度拖动中的值（指示块跟手；松手才写设置）。 */
  let exploreLive = $state<number | null>(null)
  const explore = $derived(exploreLive ?? filters.exploration)

  const DURATION_LABEL: Record<DurationSegment, () => string> = {
    short: () => t(RoamStrings.durationShort),
    mid: () => t(RoamStrings.durationMid),
    long: () => t(RoamStrings.durationLong),
    any: () => t(RoamStrings.any),
  }
  const DURATION_TITLE: Partial<Record<DurationSegment, () => string>> = {
    short: () => t(RoamStrings.durationShortHint),
    long: () => t(RoamStrings.durationLongHint),
  }
  const LN_LABEL: Record<LnSegment, () => string> = {
    any: () => t(RoamStrings.any),
    heavy: () => t(RoamStrings.lnHeavy),
    light: () => t(RoamStrings.lnLight),
  }

  const fmt = (v: number): string => v.toFixed(2)

  /** #199 谱面来源的三档（分段单选，同时长、键数那一行的控件）与每一档的一行说明。 */
  const SOURCES: readonly RoamSource[] = ['online', 'mixed', 'local']
  const SOURCE_LABEL: Record<RoamSource, () => string> = {
    online: () => t(RoamStrings.sourceOnline),
    mixed: () => t(RoamStrings.sourceMixed),
    local: () => t(RoamStrings.sourceLocal),
  }
  const SOURCE_HINT: Record<RoamSource, () => string> = {
    online: () => t(RoamStrings.sourceOnlineHint),
    mixed: () => t(RoamStrings.sourceMixedHint),
    local: () => t(RoamStrings.sourceLocalHint),
  }

  let adding = $state(false)
  let tagDraft = $state('')
  let tagInput: HTMLInputElement | null = $state(null)
  function startAdding(): void {
    adding = true
    queueMicrotask(() => tagInput?.focus())
  }
  function commitTag(): void {
    const tag = tagDraft.trim()
    tagDraft = ''
    adding = false
    if (tag !== '') onChange({ includeTags: [...filters.includeTags, tag] })
  }
  function onTagKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault()
      commitTag()
    } else if (e.key === 'Escape') {
      // 只收起输入框，不关抽屉。
      e.preventDefault()
      e.stopPropagation()
      tagDraft = ''
      adding = false
    }
  }
</script>

<RoamDrawer title={t(RoamStrings.tuning)} testid="roam-tuning" {onClose} {open}>
  {#snippet actions()}
    <button type="button" onclick={onReset} data-testid="roam-tuning-reset" use:hoverClickSounds={{ tag: 'roam-tuning-reset' }}>{t(RoamStrings.resetDefaults)}</button>
  {/snippet}

  <!-- #199：谱面来源是漫游的「频道」（同模式）：放在最上面；换档时这一档不收的卡撤下（`appRoam.ts`）。 -->
  <section class="rt-group">
    <span class="rt-label rt-label-strong" id="rt-source-label">{t(RoamStrings.source)}</span>
    <div class="rt-seg" role="radiogroup" aria-labelledby="rt-source-label" aria-describedby="rt-source-hint">
      {#each SOURCES as source (source)}
        <button type="button" role="radio" class="rt-seg-btn" class:is-on={filters.source === source} aria-checked={filters.source === source} data-testid="roam-source-{source}" onclick={() => onChange({ source })}>{SOURCE_LABEL[source]()}</button>
      {/each}
    </div>
    <p class="rt-help" id="rt-source-hint" data-testid="roam-source-hint">{SOURCE_HINT[filters.source]()}</p>
  </section>

  <section class="rt-group">
    <div class="rt-row">
      <span class="rt-label rt-label-strong" id="rt-auto-label">{t(RoamStrings.autoStars)}</span>
      <button
        type="button"
        class="rt-switch"
        class:is-on={filters.autoStars}
        role="switch"
        aria-checked={filters.autoStars}
        aria-labelledby="rt-auto-label"
        data-testid="roam-auto-stars"
        onclick={() => onChange({ autoStars: !filters.autoStars })}
        use:hoverClickSounds={{ tag: 'roam-auto-stars' }}
      ><span class="rt-switch-nub" aria-hidden="true"></span></button>
    </div>
    {#if starRow.kind === 'auto'}
      <p class="rt-stars-locked" data-testid="roam-stars-locked">
        <span class="rt-stars-value">★ {fmt(starRow.lo)} — {starRow.hi === null ? '∞' : fmt(starRow.hi)}</span>
        <span class="rt-stars-hint">{starRow.noSample ? t(RoamStrings.autoStarsNoSample) : t(RoamStrings.autoStarsHint)}</span>
      </p>
    {:else}
      <div class="rt-stars-slider" data-testid="roam-stars-slider">
        <StarRangeSlider range={sliderRangeOf(filters.stars)} onchange={(next) => onChange({ stars: starsOfSliderRange(next) })} />
      </div>
    {/if}
    <!-- #50 D2：登录且官方 Best 进了画像时的一行说明（建议星级与口味都读它）。放在星级这一组里，不挤页脚。 -->
    {#if officialNote !== null}<p class="rt-help" data-testid="roam-official-note">{officialNote}</p>{/if}
  </section>

  <section class="rt-group">
    <div class="rt-row">
      <label class="rt-label" for="rt-explore">{t(RoamStrings.filterExploration)}</label>
      <span class="rt-value">{Math.round(explore * 100)}%</span>
    </div>
    <div class="rt-range">
      <span class="rt-range-track" aria-hidden="true"><span class="rt-range-fill" style:width="{explore * 100}%"></span></span>
      <span class="rt-range-nub" aria-hidden="true" style:left="{explore * 100}%"></span>
      <input
        id="rt-explore"
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={filters.exploration}
        data-testid="roam-exploration"
        oninput={(e) => (exploreLive = Number(e.currentTarget.value))}
        onchange={(e) => {
          exploreLive = null
          onChange({ exploration: Number(e.currentTarget.value) })
        }}
      />
    </div>
    <div class="rt-ends" aria-hidden="true"><span>{t(RoamStrings.explorationClose)}</span><span>{t(RoamStrings.explorationFar)}</span></div>
  </section>

  {#if filters.mode === 'mania'}
    <section class="rt-group">
      <span class="rt-label" id="rt-keys-label">{t(RoamStrings.maniaKeys)}</span>
      <div class="rt-seg" role="radiogroup" aria-labelledby="rt-keys-label">
        {#each KEY_SEGMENTS as k (k ?? 'any')}
          <button type="button" role="radio" class="rt-seg-btn" class:is-on={filters.maniaKeys === k} aria-checked={filters.maniaKeys === k} data-testid="roam-keys-{k ?? 'any'}" onclick={() => onChange({ maniaKeys: k })}>{k === null ? t(RoamStrings.any) : `${k}K`}</button>
        {/each}
      </div>
    </section>
    <section class="rt-group">
      <span class="rt-label" id="rt-ln-label">{t(RoamStrings.lnRatio)}</span>
      <div class="rt-seg" role="radiogroup" aria-labelledby="rt-ln-label">
        {#each LN_SEGMENTS as seg (seg)}
          <button type="button" role="radio" class="rt-seg-btn" class:is-on={lnSegmentOf(filters.lnRatio) === seg} aria-checked={lnSegmentOf(filters.lnRatio) === seg} data-testid="roam-ln-{seg}" onclick={() => onChange({ lnRatio: LN_RANGES[seg] })}>{LN_LABEL[seg]()}</button>
        {/each}
      </div>
    </section>
  {/if}

  <section class="rt-group">
    <span class="rt-label" id="rt-length-label">{t(RoamStrings.duration)}</span>
    <div class="rt-seg" role="radiogroup" aria-labelledby="rt-length-label">
      {#each DURATION_SEGMENTS as seg (seg)}
        <button type="button" role="radio" class="rt-seg-btn" class:is-on={durationSegmentOf(filters.lengthSec) === seg} aria-checked={durationSegmentOf(filters.lengthSec) === seg} title={DURATION_TITLE[seg]?.()} data-testid="roam-length-{seg}" onclick={() => onChange({ lengthSec: DURATION_RANGES[seg] })}>{DURATION_LABEL[seg]()}</button>
      {/each}
    </div>
  </section>

  <section class="rt-group">
    <span class="rt-label">{t(RoamStrings.tags)}</span>
    <div class="rt-chips">
      {#each filters.includeTags as tag (tag)}
        <button type="button" class="rt-chip" aria-label={t(RoamStrings.removeTag, { tag })} data-testid="roam-tag" onclick={() => onChange({ includeTags: filters.includeTags.filter((x) => x !== tag) })}>+ {tag}</button>
      {/each}
      {#each filters.excludeTags as tag (tag)}
        <button type="button" class="rt-chip is-exclude" aria-label={t(RoamStrings.removeTag, { tag })} data-testid="roam-tag-exclude" onclick={() => onChange({ excludeTags: filters.excludeTags.filter((x) => x !== tag) })}>− {tag}</button>
      {/each}
      {#if adding}
        <input class="rt-tag-input" type="text" spellcheck="false" placeholder={t(RoamStrings.addTagPlaceholder)} bind:this={tagInput} bind:value={tagDraft} onkeydown={onTagKey} onblur={commitTag} data-testid="roam-tag-input" />
      {:else}
        <button type="button" class="rt-chip is-add" onclick={startAdding} data-testid="roam-tag-add">+ {t(RoamStrings.addTag)}</button>
      {/if}
    </div>
  </section>

  <!-- #87 Q10：真人打完的一局也倒数后自动开下一张（电台自动在手时结束的一局总会倒数）。同一个平开关（`docs/design-system.md`「开关与滑条」）。 -->
  <section class="rt-group">
    <div class="rt-row">
      <span class="rt-label" id="rt-auto-next-label">{t(RoamStrings.autoNextAfterHuman)}</span>
      <button
        type="button"
        class="rt-switch"
        class:is-on={autoNextAfterHuman}
        role="switch"
        aria-checked={autoNextAfterHuman}
        aria-labelledby="rt-auto-next-label"
        aria-describedby="rt-auto-next-hint"
        data-testid="roam-auto-next-after-human"
        onclick={() => onAutoNextAfterHuman(!autoNextAfterHuman)}
        use:hoverClickSounds={{ tag: 'roam-auto-next-after-human' }}
      ><span class="rt-switch-nub" aria-hidden="true"></span></button>
    </div>
    <p class="rt-help" id="rt-auto-next-hint">{t(RoamStrings.autoNextAfterHumanHint)}</p>
  </section>

  <!-- #135：整曲播放中开始游玩，从电台当前位置接续（开局交给电台自动，按游玩键接手；不计成绩）。同一个平开关。 -->
  <section class="rt-group">
    <div class="rt-row">
      <span class="rt-label" id="rt-resume-label">{t(RoamStrings.resumeFromRadio)}</span>
      <button
        type="button"
        class="rt-switch"
        class:is-on={resumeFromRadio && radioAutoOffered}
        role="switch"
        aria-checked={resumeFromRadio && radioAutoOffered}
        aria-labelledby="rt-resume-label"
        aria-describedby="rt-resume-hint"
        disabled={!radioAutoOffered}
        data-testid="roam-resume-from-radio"
        onclick={() => onResumeFromRadio(!resumeFromRadio)}
        use:hoverClickSounds={{ tag: 'roam-resume-from-radio', enabled: radioAutoOffered }}
      ><span class="rt-switch-nub" aria-hidden="true"></span></button>
    </div>
    {#if radioAutoOffered}
      <p class="rt-help" id="rt-resume-hint">{t(RoamStrings.resumeFromRadioHint)}</p>
    {:else}
      <p class="rt-help" id="rt-resume-hint" data-testid="roam-radio-auto-off">{t(ArcadeRoamStrings.radioAutoOff)}</p>
    {/if}
  </section>

  <section class="rt-group">
    <div class="rt-row">
      <label class="rt-label" for="rt-cache-limit">{t(RoamStrings.cacheLimit)}</label>
      <span class="rt-value" data-testid="roam-cache-limit-value">{t(RoamStrings.cacheLimitValue, { count: limit })}</span>
    </div>
    <div class="rt-range">
      <span class="rt-range-track" aria-hidden="true"><span class="rt-range-fill" style:width="{limitFraction * 100}%"></span></span>
      <span class="rt-range-nub" aria-hidden="true" style:left="{limitFraction * 100}%"></span>
      <input
        id="rt-cache-limit"
        type="range"
        min={ROAM_CACHE_LIMIT_MIN}
        max={ROAM_CACHE_LIMIT_MAX}
        step="1"
        value={cacheLimit}
        data-testid="roam-cache-limit"
        oninput={(e) => (limitLive = Number(e.currentTarget.value))}
        onchange={(e) => {
          limitLive = null
          onCacheLimit(Number(e.currentTarget.value))
        }}
      />
    </div>
    <p class="rt-help">{t(RoamStrings.cacheLimitNote)}</p>
  </section>

  {#snippet footer()}
    <p class="rt-note">{t(RoamStrings.tuningNote)}</p>
    <p class="rt-note" data-testid="roam-notice">{notice}</p>
  {/snippet}
</RoamDrawer>

<style>
  .rt-group {
    padding: calc(var(--ss-u) * 9) 0;
  }

  .rt-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--ss-u) * 12);
  }

  .rt-label {
    display: block;
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 14.5);
    font-weight: var(--font-weight-semibold);
  }

  .rt-label-strong {
    color: var(--text-primary);
    font-weight: var(--font-weight-bold);
  }

  .rt-value {
    font-size: calc(var(--ss-u) * 14);
    font-weight: var(--font-weight-bold);
  }

  /* 开关：平的石墨槽里一个斜切指示块；开着时槽填强调色、指示块走到右端换深色（`docs/design-system.md`「开关与滑条」）。 */
  .rt-switch {
    position: relative;
    flex: none;
    width: calc(var(--ss-u) * 46);
    height: calc(var(--ss-u) * 22);
    padding: 0;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-badge);
    background: var(--surface-5);
    cursor: pointer;
    transition: background-color 150ms var(--ease-out-quint);
  }

  .rt-switch-nub {
    position: absolute;
    top: calc(var(--ss-u) * 3);
    left: calc(var(--ss-u) * 5);
    width: calc(var(--ss-u) * 12);
    height: calc(100% - var(--ss-u) * 6);
    background: var(--text-primary);
    transform: var(--shear-skew);
    transition: left 200ms var(--ease-out-quint), background-color 150ms var(--ease-out-quint);
  }

  .rt-switch.is-on {
    background: var(--accent);
  }

  /* #160 S3：街机模式下没有电台自动，「从电台当前位置开打」停用（同 `.rm-mod.is-dim` 的压暗）。 */
  .rt-switch:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .rt-switch.is-on .rt-switch-nub {
    left: calc(100% - var(--ss-u) * 17);
    background: var(--surface-1);
  }

  /* 自动开着：星级区间折成只读一行（左缘斜切色条 + 平的石墨底），不出现拖动控件。 */
  .rt-stars-locked {
    position: relative;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: calc(var(--ss-u) * 10);
    margin: calc(var(--ss-u) * 12) 0 0;
    padding: calc(var(--ss-u) * 11) calc(var(--ss-u) * 14) calc(var(--ss-u) * 11) calc(var(--ss-u) * 16);
    background: var(--surface-3);
  }

  .rt-stars-locked::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: calc(var(--ss-u) * 3);
    background: var(--accent);
  }

  .rt-stars-value {
    font-size: calc(var(--ss-u) * 17);
    font-weight: var(--font-weight-bold);
    white-space: nowrap;
  }

  .rt-stars-hint {
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 11.5);
    text-align: right;
    white-space: nowrap;
  }

  .rt-stars-slider {
    margin-top: calc(var(--ss-u) * 12);
    height: calc(var(--ss-u) * 30);
  }

  /* 探索度：4 单位高的细轨道 + 8 × 18 的斜切指示块；原生 range 透明叠在上面接键盘与指针。 */
  .rt-range {
    position: relative;
    height: calc(var(--ss-u) * 26);
    margin-top: calc(var(--ss-u) * 8);
  }

  .rt-range-track {
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    height: calc(var(--ss-u) * 4);
    translate: 0 -50%;
    background: var(--surface-5);
    overflow: hidden;
  }

  .rt-range-fill {
    display: block;
    height: 100%;
    background: var(--accent);
  }

  .rt-range-nub {
    position: absolute;
    top: 50%;
    width: calc(var(--ss-u) * 8);
    height: calc(var(--ss-u) * 18);
    translate: -50% -50%;
    background: var(--text-primary);
    transform: var(--shear-skew);
    pointer-events: none;
  }

  .rt-range input {
    position: absolute;
    inset: 0;
    width: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .rt-range:has(input:focus-visible) .rt-range-nub {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .rt-ends {
    display: flex;
    justify-content: space-between;
    margin-top: calc(var(--ss-u) * 6);
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 12);
  }

  /* 无边框的下划线分段：整行一条 1px 细线，选中段压一条 2 单位的强调色。 */
  .rt-seg {
    display: flex;
    margin-top: calc(var(--ss-u) * 10);
    border-bottom: 1px solid var(--border-subtle);
  }

  .rt-seg-btn {
    flex: 1 1 0;
    min-width: 0;
    padding: calc(var(--ss-u) * 8) calc(var(--ss-u) * 2);
    border: 0;
    border-bottom: calc(var(--ss-u) * 2) solid transparent;
    margin-bottom: -1px;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: calc(var(--ss-u) * 15);
    font-weight: var(--font-weight-semibold);
    white-space: nowrap;
    cursor: pointer;
    transition: color 150ms var(--ease-out-quint), border-color 150ms var(--ease-out-quint);
  }

  .rt-seg-btn:hover {
    color: var(--text-primary);
  }

  .rt-seg-btn.is-on {
    color: var(--text-primary);
    border-bottom-color: var(--accent);
  }

  .rt-chips {
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--ss-u) * 6) calc(var(--ss-u) * 14);
    margin-top: calc(var(--ss-u) * 10);
  }

  .rt-chip {
    padding: calc(var(--ss-u) * 2) 0 calc(var(--ss-u) * 3);
    border: 0;
    border-bottom: calc(var(--ss-u) * 2) solid var(--accent);
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--ss-u) * 14);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .rt-chip.is-exclude {
    border-bottom-color: var(--danger);
    color: var(--text-secondary);
  }

  .rt-chip.is-add {
    border-bottom: 1px dashed var(--text-tertiary);
    color: var(--text-muted);
    font-weight: var(--font-weight-medium);
  }

  .rt-chip:hover {
    color: var(--text-primary);
  }

  .rt-tag-input {
    width: calc(var(--ss-u) * 130);
    padding: calc(var(--ss-u) * 2) 0;
    border: 0;
    border-bottom: 1px solid var(--accent);
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--ss-u) * 14);
    outline: none;
  }

  .rt-note {
    margin: 0 0 calc(var(--ss-u) * 4);
  }

  /* 组内的一行说明（漫游缓存上限）：同滑条两端标注的小字。 */
  .rt-help {
    margin: calc(var(--ss-u) * 8) 0 0;
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 12);
    line-height: var(--line-height-normal);
  }

  /* #192 U2：竖屏底部抽屉（`RoamDrawer.svelte` 的 `.rs-sheet`）里按手指的点按目标排：分段钮与区间条高 44；开关与标签的点击热区（`::after`）向外扩到 44 × 44。 */
  :global(.rs-sheet) .rt-seg-btn {
    min-height: 44px;
  }
  :global(.rs-sheet) .rt-range {
    height: 44px;
    margin-top: 0;
  }
  :global(.rs-sheet) .rt-chip {
    position: relative;
  }
  /* 开关所在的行至少 44 高，扩出的热区落在行内，不压到下面的星级块。 */
  :global(.rs-sheet) .rt-row:has(> .rt-switch) {
    min-height: 44px;
  }
  :global(.rs-sheet) .rt-switch::after,
  :global(.rs-sheet) .rt-chip::after {
    content: '';
    position: absolute;
    top: min(0px, calc((100% - 44px) / 2));
    bottom: min(0px, calc((100% - 44px) / 2));
    left: min(0px, calc((100% - 44px) / 2));
    right: min(0px, calc((100% - 44px) / 2));
  }
</style>
