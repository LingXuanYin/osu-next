<script lang="ts">
  // 348 / #153：主菜单常驻的归属块。`LICENSE` 第 2、3 节要求部署出来的站点在首屏第一眼、不滚动、不展开就能看到归属块：
  // 项目名、免责句，以及四条规范地址（官网、源码仓、上游 osu! 源码仓、osu! 官网），地址原样显示、可直接点击、不得遮挡或用 CSS 隐藏。
  // 官方主菜单没有对应物（开源发布时加的，见 `PRODUCT.md` 偏离登记），所以版式不是照官方搬的，只有单位与字号照本屏的既有元素取。常驻、不设关闭钮。
  //
  // 不是官方部署（`isOfficialDeployment`，白名单在 `settings/projectLinks.ts`）时，归属块上方多一块第三方部署提示，导流到官网。
  // 这块提示没有任何开关：不读 query、不读环境变量、不读设置，只看页面的主机名、路径与嵌入它的页面（`currentDeployment`）。
  //
  // 挂在 `.mm-content` 里、排在按钮行之后（按钮行整屏 `inset: 0`，排在它前面就会被盖住，点不到链接）。进场淡入随 `.mm-content`。
  // 两层：外层 `.mm-notice` 只跟退场的整组底部元素走（`--mm-bottom-scale` / `--mm-bottom-alpha`，与提示卡同一组变量、同一帧、不带过渡）；
  // 里层 `.mm-notice-body` 管悬停、聚焦时底色的过渡。过渡只能放在里层：放在外层的话，退场时每帧写入的 alpha 会被过渡再插值，归属块会比提示卡淡得慢。
  //
  // 位置的历史：348 起放在底边正中、提示卡正下方的一行（只有一句说明和 osu! 官网一条链接，底边距 7u、行高 14u，框顶与提示卡下沿之间 2.8 px / 4.2 px）。
  // 当时左下角做过两版：zh 一行贴着提示卡的左下角，英文一行按宽度推算会压到提示卡下面；收窄宽度后 CJK 字中间折行。右下角是 FPS 计数器。
  // #153 要放四条完整地址，一行放不下，改成左下角的多行块：宽度由最长的那条地址（源码仓）定，免责句按这个宽度折行（`contain: inline-size`），
  // 所以块宽不随语言变，始终落在提示卡（宽 620u、居中）左边的空当里；读数见 `tests/117-main-menu-ux.spec.ts` 的归属块用例。
  import { t } from '../../i18n/index.ts'
  import { MenuStrings } from '../../i18n/strings/menu.ts'
  import { APP_NAME } from '../../settings/buildInfo.ts'
  import { CHANNEL } from '../../channel/platform.ts'
  import { currentDeployment, isOfficialDeployment, OSU_WEBSITE_URL, PROJECT_URL, SITE_URL, UPSTREAM_OSU_REPO_URL } from '../../settings/projectLinks.ts'

  // 渠道构建（小红书、Reddit Devvit 等，`channel/platform.ts`）由本项目自己发布到宿主平台，页面跑在平台的域名上，不算第三方部署。
  const thirdParty = CHANNEL === 'web' && !isOfficialDeployment(currentDeployment())

  /** 两组：本项目（官网、源码仓）与上游 osu!（源码仓、官网）。组名是专名，不翻译。 */
  const GROUPS: readonly { readonly name: string; readonly urls: readonly string[] }[] = [
    { name: APP_NAME, urls: [SITE_URL, PROJECT_URL] },
    { name: 'osu!', urls: [UPSTREAM_OSU_REPO_URL, OSU_WEBSITE_URL] },
  ]
</script>

<div class="mm-notice" data-testid="menu-unofficial-notice">
  <div class="mm-notice-body" data-testid="menu-unofficial-notice-body">
    {#if thirdParty}
      <div class="mm-third-party" role="note" data-testid="menu-third-party-notice">
        <p class="mm-third-party-title">{t(MenuStrings.thirdPartyTitle)}</p>
        <p class="mm-third-party-text">{t(MenuStrings.thirdPartyBody, { name: APP_NAME })}</p>
        <p class="mm-third-party-text">
          {t(MenuStrings.thirdPartyOfficial)}
          <a class="mm-third-party-link" href={SITE_URL} target="_blank" rel="noopener noreferrer" data-testid="menu-third-party-link">{SITE_URL}</a>
        </p>
      </div>
    {/if}
    <div class="mm-attribution">
      <p class="mm-notice-text" data-testid="menu-unofficial-disclaimer">{t(MenuStrings.disclaimer, { name: APP_NAME })}</p>
      <ul class="mm-notice-links" aria-label={t(MenuStrings.linksLabel)}>
        {#each GROUPS as group (group.name)}
          {#each group.urls as url, i (url)}
            <li class="mm-notice-row" class:is-group-start={i === 0}>
              <span class="mm-notice-group" aria-hidden={i > 0 ? 'true' : undefined}>{i === 0 ? group.name : ''}</span>
              <a class="mm-notice-link" href={url} target="_blank" rel="noopener noreferrer" data-testid="menu-attribution-link">{url}</a>
            </li>
          {/each}
        {/each}
      </ul>
    </div>
  </div>
</div>

<style>
  /* 位置：左下角，左、下边距各 12u（与提示卡、FPS 计数器错开：提示卡居中宽 620u，FPS 计数器在右下角）。
   * 块宽由最长的地址定（13u 字号下约 345u），提示卡左边的空当在 16:9 视口里约 390u；免责句不撑宽（`contain: inline-size`），只折行。
   * 视口更窄时 `max-width` 兜底：块不越过提示卡左沿之外 16u，地址在任意字符处折行（`overflow-wrap: anywhere`），只变高不变宽。
   * 字号 13u（比 348 那一行的 12u 大一档：这里是多行小字，要在 1280×720 下也清楚可读）；行高 17u。 */
  .mm-notice {
    position: absolute;
    left: calc(var(--u) * 12);
    bottom: calc(var(--u) * 12);
    width: max-content;
    max-width: max(calc(var(--u) * 200), calc(50% - var(--u) * 338));
    margin: 0;
    font-size: calc(var(--u) * 13);
    line-height: calc(var(--u) * 17);
    text-align: start;
    color: var(--text-secondary);
    transform-origin: 0 100%;
    transform: scale(var(--mm-bottom-scale, 1));
    opacity: var(--mm-bottom-alpha, 1);
  }
  /* #159：手机视口里归属块进了 `MainMenu.svelte` 的底部弹性盒（`.mm-bottom`），不再自己绝对定位。字号、行高、不透明度、底色都不变（全局单位排字，
   * 见 `.mm-bottom` 的 `--u`）：竖屏占满宽、叠在提示卡上方，四条地址各占一行原样可见；横屏在底部条左侧，同一组的两条地址并排（两行四条），
   * 免责句按地址行的宽折行，块高约 104 单位（`menuLogoLayout.ts` 的 `landscapeBottomReserveUnits` 按它预留），地址照旧在任意字符处折行。 */
  :global(.menu-stage[data-phone-layout]) .mm-notice {
    position: relative;
    left: auto;
    bottom: auto;
    width: auto;
    max-width: none;
  }
  :global(.menu-stage[data-phone-layout='landscape']) .mm-notice {
    flex: 0 1 auto;
    width: max-content;
    max-width: calc(100% - var(--u) * 240);
  }
  /* 竖屏块占满宽：多出来的宽给地址列，组名列只取自身宽（两列都是 auto 时多余的宽会平分，组名与地址之间空出一大截）。 */
  :global(.menu-stage[data-phone-layout='portrait']) .mm-notice-links {
    grid-template-columns: auto minmax(0, 1fr);
  }
  /* 横屏、非官方域名：第三方部署提示与归属块并排（归属块在左、提示在右吃掉剩下的宽），底部条不加高；提示卡挪到底部条之上（`MenuTipDisplay.svelte`）。 */
  :global(.menu-stage[data-phone-layout='landscape']) .mm-notice:has(.mm-third-party) {
    flex: 1 1 auto;
    width: auto;
    max-width: none;
  }
  :global(.menu-stage[data-phone-layout='landscape']) .mm-notice:has(.mm-third-party) .mm-notice-body {
    flex-direction: row-reverse;
    align-items: stretch;
  }
  :global(.menu-stage[data-phone-layout='landscape']) .mm-third-party {
    flex: 1 1 0;
    min-width: 0;
  }
  :global(.menu-stage[data-phone-layout='landscape']) .mm-notice-links {
    grid-template-columns: auto auto auto;
  }
  /* 第二条地址前的空组名格（`aria-hidden`、没有文字）在并排时不占格，同组的两条地址落在同一行。 */
  :global(.menu-stage[data-phone-layout='landscape']) .mm-notice-row:not(.is-group-start) > .mm-notice-group {
    display: none;
  }
  /* 韩文按空格词界折行（同 `app.css` 的 #76 规则；地址仍由 `overflow-wrap: anywhere` 兜底）。日文的按文节折行是全局规则。 */
  .mm-notice:lang(ko) {
    word-break: keep-all;
  }
  /* 底：与提示卡同一个中性阶（`--surface-2`），但不透明度 90%（提示卡 75%）：块里是正文字号的小字，背景是任意的皮肤或谱面背景，
   * 叠在纯白上时底色仍有约 #2a2b32，`--text-secondary` 与链接色对它都约 6:1，满足 WCAG AA 的 4.5:1（`tests/117-…` 按纯白最坏情形逐语言核对）。描边同提示卡。
   * 常态就是不透明的文字（348 原来平时 0.5 透明，#153 去掉：LICENSE 要求归属块清楚可读、不得遮掩）。悬停或键盘聚焦时描边提亮。 */
  .mm-notice-body {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 8);
  }
  .mm-attribution {
    padding: calc(var(--u) * 8) calc(var(--u) * 10);
    border-radius: calc(var(--u) * 8);
    border: 1px solid var(--border-strong);
    background: color-mix(in srgb, var(--surface-2) 90%, transparent);
    transition: border-color var(--duration-fast) linear;
  }
  .mm-attribution:hover,
  .mm-attribution:focus-within {
    border-color: var(--text-muted);
  }
  /* 免责句不参与块宽（宽度由下面的地址列表定），按那个宽度折行。 */
  .mm-notice-text {
    margin: 0 0 calc(var(--u) * 6);
    contain: inline-size;
    text-wrap: pretty;
  }
  .mm-notice-links {
    display: grid;
    grid-template-columns: auto auto;
    column-gap: calc(var(--u) * 8);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .mm-notice-row {
    display: contents;
  }
  /* 两组之间空出半行。`li` 是 `display: contents`，间距只能落在格子里的两个子元素上。 */
  .mm-notice-row.is-group-start:not(:first-child) > * {
    margin-top: calc(var(--u) * 4);
  }
  .mm-notice-group {
    color: var(--text-muted);
    font-weight: var(--font-weight-semibold);
  }
  /* 链接保留下划线，颜色之外另有标记（WCAG 1.4.1）。地址是原文，不截断、不省略。 */
  .mm-notice-link {
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 0.15em;
    overflow-wrap: anywhere;
  }
  /* 第三方部署提示：警示色描边与左侧色条，标题加粗、字号比归属块大一档；同样不透明到正文对比度达标。 */
  .mm-third-party {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 2);
    padding: calc(var(--u) * 8) calc(var(--u) * 10);
    border-radius: calc(var(--u) * 8);
    border: 1px solid var(--warning);
    border-inline-start-width: calc(var(--u) * 4);
    background: color-mix(in srgb, color-mix(in srgb, var(--warning-strong) 22%, var(--surface-2)) 94%, transparent);
    color: var(--text-primary);
    contain: inline-size;
  }
  .mm-third-party p {
    margin: 0;
  }
  .mm-third-party-title {
    color: var(--warning-subtle);
    font-size: calc(var(--u) * 14);
    line-height: calc(var(--u) * 18);
    font-weight: var(--font-weight-semibold);
  }
  .mm-third-party-link {
    color: var(--warning-subtle);
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
    text-underline-offset: 0.15em;
    overflow-wrap: anywhere;
  }
</style>
