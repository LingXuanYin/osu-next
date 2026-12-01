# Issue tracker: GitHub

Issues for this repo live as GitHub issues in `LingXuanYin/suwebo`. Use the `gh` CLI for all operations. Until 2026-12-01 the tracker was local markdown under `.scratch/`; that directory now lives only on the read-only branch `archive/pre-cleanup-2026-12` and must not be recreated.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body-file <file>` (write multi-line bodies to a file first).
- **Read an issue**: `gh issue view <number> --comments`. The body is the background; an `## Agent brief` section (in the body or a comment), when present, is the contract.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Triage state** is a label (see `triage-labels.md`); exactly one of `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` on an open issue. Type labels: `bug`, `performance`, `ui`, `parity`, `feature`, `test-flake`, `documentation`.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/LingXuanYin/suwebo/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id: `gh api repos/LingXuanYin/suwebo/issues/<n> --jq .id`).
- **Comment on an issue**: `gh issue comment <number> --body-file <file>`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: merge the PR that says `Fixes #<n>`, or `gh issue close <number> --comment "..."` naming the commit. Duplicates: close with reason `duplicate` and link the surviving issue.
- **A new finding** (a gap, a bug, work outside the current issue) becomes a new issue labelled `needs-triage`, never a note in a local file.
- **Historical ticket numbers** in code comments (`332`, `46b`, `D28`) refer to the archived tickets: `https://github.com/LingXuanYin/suwebo/tree/archive/pre-cleanup-2026-12/.scratch/rebuild/issues`.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: GitHub's native issue dependencies: `gh api --method POST repos/LingXuanYin/suwebo/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`. A ticket is unblocked when every blocker is closed.
- **Frontier query**: the map's open sub-issues with no open blocker and no assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body-file <answer>`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.
