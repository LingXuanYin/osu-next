# Agent briefs: repo conventions

These sit on top of `.claude/skills/triage/AGENT-BRIEF.md`. They apply when writing a brief into a ticket's `## Comments`, and when reviewing one.

## The official class is the contract for unlisted detail

Parity tickets cite the official classes they port (`osu.Game/...`, read at tag `pinned-b11b274d`). End **Desired behavior** with this line:

> 本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

The acceptance criteria pin the values that matter, each citing its official file. Everything else in the cited classes is covered by the line above.

A review of a brief is judged against the ticket's original goal: wrong claims about official behavior or about this repo, contradictions inside the brief, criteria that cannot be checked. Official detail inside the ticket's area that the brief does not list is covered by the contract line. A gap outside the ticket's area becomes a new `needs-triage` ticket.

## Known deviations are written out with their reason

Where this repo cannot follow official, the brief states this repo's behavior and why. Recurring reasons:

- **Copyright.** Anything named by a `ppy.osu.Game.Resources` string (textures, samples, fonts) is replaced by original work. The classic skin layer (`DefaultClassicSkin`) therefore does not exist here; the built-in look stands in for it wherever official falls back to classic.
- **Carrier.** Browser limits (a video format the browser cannot play) and desktop-only settings (decision map Q37).

## Wiring across tickets: the later one wires

When a feature hooks into UI another ticket builds, the brief names the owner of each half, and whichever ticket lands second does the wiring and its end-to-end check. Example: UI sound samples and playback belong to 44; hooking them onto the menu cursor, dropdown, revert-to-default button, notifications and volume meter is done by whichever ticket lands later.

## Briefs state behavior

Write observable behavior and runnable checks. Tests go at the seams in spec「Testing Decisions」; UI changes carry the three-round visual check. Where work already exists on a branch, give the branch name, its tip, and whether it is merged into the integration branch.
