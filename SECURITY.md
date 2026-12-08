# Security Policy

## Architecture & Security Model

**osu!next** is a 100% static client-side web application with **no backend, no user accounts, no telemetry, and no uploads of user data**. The only network access beyond the site itself is the beatmap listing the player opens: it sends search text and downloads beatmaps directly from third-party mirrors (Mino, osu.direct, SayoBot) and loads covers and previews from `assets.ppy.sh` / `b.ppy.sh`, so the mirrors see the player's IP address and search text, and the ppy hosts see the IP address. Every one of these requests carries the browser's default `Referer` naming this site (mirrors such as Mino reject downloads without it, so the page never sets `no-referrer`), no custom headers, and no credentials. All imported beatmaps (`.osz`), skins (`.osk`), replays (`.osr`), local scores, and settings remain strictly inside your browser's local IndexedDB storage.

Because the application parses untrusted local archives and files inside the browser, the primary security boundaries of interest are:

- **XSS / HTML / SVG injection** via crafted beatmap metadata, `.osu` / `.osb` storyboards, `.osk` skins, or `.osr` replay files
- **Client-side DoS / memory exhaustion** via malformed archives (zip bombs, unbounded curves, oversized allocations)
- **Downloaded archives:** `.osz` files from the mirrors are untrusted input and go through the same import path as local files
- **Dependency supply-chain vulnerabilities** in bundled runtime packages

## Supported Versions

Only the latest `master` branch and current production deployments are actively supported with security fixes.

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public GitHub issues.

Instead, report vulnerabilities privately through GitHub's Private Vulnerability Reporting:

- **Report privately:** <https://github.com/LingXuanYin/osu-next/security/advisories/new>

When reporting, please include:

1. A clear description of the vulnerability and its potential impact.
2. Minimal reproduction steps (or a minimal synthetic `.osz` / `.osk` / `.osr` proof of concept).
3. Browser name/version and environment details.

We will acknowledge your report as soon as possible and coordinate a fix and disclosure timeline with you.
