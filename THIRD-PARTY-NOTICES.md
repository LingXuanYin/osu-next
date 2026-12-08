# Third-party notices

This project's own code is released under the custom osu!next Source License in [LICENSE](LICENSE).
The third-party code and assets listed below are covered by their own licences, which
are reproduced or linked here as those licences require. Nothing in `LICENSE`
removes or narrows any right you have in the third-party material under its own terms.

"osu!" is a trademark of ppy Pty Ltd. This project is not affiliated with or
endorsed by ppy.

## Ported code: ppy/osu and ppy/osu-framework

osu!next ports game logic and algorithms from osu!lazer. The upstream code is MIT
licensed; the copyright notice is retained here.

Reference revisions this project is written against:

- `ppy/osu` @ `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`
- `ppy/osu` @ `2026.1117.0-lazer` (`078f5a226368e62fd2974f8eb167303b41d71cab`): difficulty
  calculation, beatmap parsing and the official difficulty oracle's reference outputs
- `ppy/osu-framework` @ `2026.629.0` (`a0b031e`)

> Copyright (c) 2025 ppy Pty Ltd <contact@ppy.sh>. (ppy/osu)
> Copyright (c) 2024 ppy Pty Ltd <contact@ppy.sh>. (ppy/osu-framework)
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
> the Software, and to permit persons to whom the Software is furnished to do so,
> subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
> FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
> IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
> CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

The same MIT text applies verbatim to every MIT-licensed item in this file,
substituting the copyright holder named for that item.

### Test fixtures from ppy/osu

A few test fixtures are copied unmodified from the ppy/osu repository (MIT, same
notice as above); some of them are very small excerpts of real beatmaps that ppy ships
as test data. No other real community beatmap is included in this repository.

### What is deliberately NOT ported

`osu-resources` — the official skin textures, hit samples, and fonts — is **not**
MIT and is **not** used here. Every default-skin texture is generated at runtime as
an SVG data URI and every hit sample is hand-synthesised PCM. See `CLAUDE.md` for
the rule that keeps it that way.

## Ported code: dotnet/runtime (MIT)

`src/mods/dotnetRandom.ts` is a line-by-line port of the seeded `System.Random`
implementation (`Random.Net5CompatImpl.cs`, the Knuth subtractive generator) from
dotnet/runtime v8.0.0, needed so that seeded mods (Random, and the mania column
transforms in `src/modes/mania/columnTransforms.ts` that use it) produce the same
output as the reference client. dotnet/runtime is MIT licensed:

> Copyright (c) .NET Foundation and Contributors
>
> (MIT licence text as above.)

Upstream: <https://github.com/dotnet/runtime/blob/main/LICENSE.TXT>

## Ported logic: lEttEr93/OsuRoam (MIT)

The beatmap roaming engine in `src/roam/` (issue #87) ports the recommendation logic of
OsuRoam, a desktop beatmap recommender. It is MIT licensed. Reference revision:

- `lEttEr93/OsuRoam` @ `821df7221c27d4fbada7289fbaf65908a5b57f38`

Ported (as small pure functions; each function's header comment names the upstream file and
lines): the candidate eligibility rules, the scoring formula and its weights, the suggested-star
range and preferred-length statistics, the two-tier (fresh / spent) candidate split, the
water-level-driven supply loop, the append-only recommendation list, the download-ordering
priority, and the search-sort rotation. The inputs are replaced: scores come from this
browser's own IndexedDB instead of the osu! API, and search goes through the beatmap mirrors.

Not ported: the tosu integration, the osu! API / OAuth client, the MinaCalc wasm module, the
ManiaPatternAnalyzer (and the pattern-classification algorithms it follows, from osumania_map_analyser
and Interlude), OsuSv, the WPF user interface, the Outfit font, and the preview renderer.

> MIT License
>
> Copyright (c) 2026 lEttEr93 and contributors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR OTHER DEALINGS IN THE SOFTWARE.

Upstream: <https://github.com/lEttEr93/OsuRoam/blob/821df7221c27d4fbada7289fbaf65908a5b57f38/LICENSE>

## Vendored agent skills: mattpocock/skills (MIT)

`.claude/skills/` holds a verbatim copy of selected skills from
<https://github.com/mattpocock/skills> (commit `6fd9479`, 2026-10-06). They are
development tooling for AI coding agents and are not part of the shipped site.

> Copyright (c) 2026 Matt Pocock
>
> (MIT licence text as above.)

The same notice is kept next to the files in `.claude/skills/LICENSE-mattpocock-skills`.

## Bundled runtime dependencies

Packages whose code ends up in the production bundle (`npm run build`), including
transitive dependencies. Licence and copyright line are taken from each package's own
`LICENSE` file or, where the npm package ships none, its `package.json` author field
and upstream repository.

| Package | Licence | Copyright |
| --- | --- | --- |
| `pixi.js` | MIT | Copyright (c) 2013-2023 Mathew Groves, Chad Engler |
| `@pixi/colord` | MIT | Vlad Shilov |
| `eventemitter3` | MIT | Copyright (c) 2014 Arnout Kazemier |
| `gifuct-js` | MIT | Copyright (c) 2015 Matt Way |
| `js-binary-schema-parser` | MIT | Copyright (c) 2015 Matt Way |
| `ismobilejs` | MIT | Copyright (c) 2019 Kai Mallea |
| `parse-svg-path` | MIT | Copyright (c) 2013 Jake Rosoman |
| `@xmldom/xmldom` | MIT | Copyright 2019 - present Christopher J. Brody and other contributors; Copyright 2012 - 2017 @jindw and other contributors |
| `earcut` | ISC | Copyright (c) 2026, Mapbox |
| `tiny-lru` | BSD-3-Clause | Copyright (c) 2026, Jason Mulligan |
| `fflate` | MIT | Copyright (c) 2026 Arjun Barrett |
| `spark-md5` | WTFPL OR MIT | Copyright (C) 2015 André Cruz |
| `lzma-js-simple-v2` | MIT | Kionell |
| `idb-keyval` | Apache-2.0 | Copyright 2016, Jake Archibald |
| `@discord/embedded-app-sdk` | MIT | Copyright (c) 2024 Discord Inc. |
| `zod` | MIT | Copyright (c) 2025 Colin McDonnell |
| `uuid` | MIT | Copyright (c) 2010-2020 Robert Kieffer and other contributors |
| `decimal.js-light` | MIT | Copyright (c) 2020 Michael Mclaughlin |
| `lodash.transform` | MIT | Copyright jQuery Foundation and other contributors |
| `big-integer` | Unlicense | Public domain dedication (Peter Olson) |

The MIT text above applies verbatim to each MIT-licensed package, substituting its
own copyright holder. The Apache-2.0 package (`idb-keyval`) is licensed under the
Apache License 2.0; the full text is at <https://www.apache.org/licenses/LICENSE-2.0>.
The ISC licence is the MIT text with the "sublicense" and "merge" wording removed
(<https://opensource.org/license/isc-license-txt>). The BSD-3-Clause package is
licensed under the BSD 3-Clause text at <https://opensource.org/license/bsd-3-clause>,
with the copyright holder named in the table.

`@discord/embedded-app-sdk` and its dependencies are in a separate chunk that is loaded only
when osu!next runs as a Discord Activity (`src/channel/discord.ts`). `big-integer` is dedicated to
the public domain under the Unlicense (<https://unlicense.org/>).

Type-only packages (`@types/*`, `@webgpu/types`) are build-time only and are not part of
the shipped bundle.

## Bundled fonts (SIL Open Font License 1.1)

The three typefaces below are bundled into the build as **unmodified** font files,
taken from the npm packages named here (`dist/assets/*.woff2`). This project does not
change any glyph. Each package declares `OFL-1.1` in its `license` field and ships the
SIL Open Font License 1.1 text in its `LICENSE` file; the full text is also at
<https://openfontlicense.org/>. None of the packages' `LICENSE` files contains a Reserved Font
Name clause, so no font name is reserved here. The first copyright line of each section
is copied from the package's own `LICENSE` file (the Noto Sans entries give the line the package gives,
because the upstream licence carries none of its own).

### Manrope Variable (`@fontsource-variable/manrope@5.3.0`)

> Copyright 2019 The Manrope Project Authors (https://github.com/sharanda/manrope)

The only Latin and numeral typeface of the interface. Used: the variable font (weight 200–800), the `latin`
and `latin-ext` subsets, WOFF2 only; the files are unmodified.

### Noto Sans SC Variable (`@fontsource-variable/noto-sans-sc@5.3.1`)

> Google Inc.

Used: the variable font (weight 100–900) in its 101 `unicode-range` slices, WOFF2 only.
The upstream licence at <https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/LICENSE>
does not carry a copyright line of its own; the line above is the one the package gives.

### Noto Sans KR Variable (`@fontsource-variable/noto-sans-kr@5.3.1`)

> Google Inc.

Used: the variable font (weight 100–900), only the 86 `unicode-range` slices that contain Hangul glyphs
(11172 syllables and 94 compatibility jamo), WOFF2 only; the files are unmodified, and only the
`unicode-range` of each slice is narrowed to Hangul in `src/app.css`. The upstream licence is the
same Noto CJK licence as above, and the line above is the one the package gives.

## Bundled icon paths (Font Awesome Free 5.15.4)

Thirty-two icons are copied as SVG path data into `src/shell/icons.ts`; no npm package is
added, and no font file is bundled. The data comes from `@fortawesome/free-solid-svg-icons@5.15.4`
(and, for pause-circle and play-circle, `@fortawesome/free-regular-svg-icons@5.15.4`). Each entry in
`icons.ts` names its source file. The shapes are not modified; the path strings are copied
verbatim and checked against the packed originals.

Licences: icons CC BY 4.0, code MIT, fonts SIL OFL 1.1 (not used here). The attribution
below is copied from the package's `attribution.js`:

> Font Awesome Free 5.15.4 by @fontawesome - https://fontawesome.com
> License - https://fontawesome.com/license/free (Icons: CC BY 4.0, Fonts: SIL OFL 1.1, Code: MIT License)

These icon paths stay under CC BY 4.0; this project's own licence does not change them.
The CC BY 4.0 text is at <https://creativecommons.org/licenses/by/4.0/legalcode>.

## Bundled beatmap in the channel builds (rednote mini tool, Reddit Devvit)

The offline channel builds (`npm run build:rednote`, `npm run build:devvit`) cannot download
beatmaps, so each ships one song. None of these files are committed to this repository:
`tools/channels/make-bundled-beatmap.mjs` downloads them from
<https://github.com/TeamRizu/OutFox-Serenity> (commit `e92f5439`) at build time, converts them and
embeds the result in the package. The package also carries the credits below as `CREDITS.txt`.

- Music: "Halcyon" © 2022 by Akako Hinami, CC BY-SA 4.0
  (<https://creativecommons.org/licenses/by-sa/4.0/>). Re-encoded to MP3, otherwise unchanged.
  Artist: <https://akakohinami-jp.bandcamp.com/>.
- Background artwork: graphics by Lirodon, CC BY-SA 4.0
  (<https://creativecommons.org/licenses/by-sa/4.0/>). Downscaled to 960×540.
- Charts: OutFox Serenity Volume 2.5, CC BY 4.0 (<https://creativecommons.org/licenses/by/4.0/>);
  mania charts by Rippy Ripster, Daniel Rotwind, Marukomuru and PCBoyGames, taiko charts by
  OpenTaiko Team (bol), converted to the `.osu` format. The osu!standard and osu!catch difficulties
  are generated from the timing of those charts.

These assets keep their own licences; this project's licence does not apply to them.

## Licence compatibility note

Every code dependency above is permissive (MIT / ISC / BSD / Apache-2.0 / WTFPL / SIL OFL 1.1),
which keeps this project consistent with its own MIT licence and with upstream ppy/osu.
**Copyleft dependencies (GPL, LGPL, AGPL, SSPL) must not be added.**

## Reddit Devvit app scaffold (branch `channel/reddit-devvit` only)

`channels/reddit-devvit/` starts from Reddit's Devvit Web "bare" template (configuration, build
scripts, server skeleton), BSD-3-Clause, Copyright (c) 2025 Reddit Inc. The full licence text is
kept next to it as `channels/reddit-devvit/LICENSE-template.md`. The su!webo code it bundles stays
under this project's licence.
