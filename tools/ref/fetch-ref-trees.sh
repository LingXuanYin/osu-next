#!/usr/bin/env bash
# Fetch the two read-only ppy reference trees (MIT) into $OW_REF_ROOT (default: ../ppy-osu-ref next to
# this repo), pinned exactly as CLAUDE.md describes, with the same local tag names so
# `git show pinned-b11b274d:<path>` works unchanged. Shallow fetch by commit: no full history.
# Idempotent: a tree whose tag already exists is left alone. Safe to run from a SessionStart hook.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REF_ROOT="${OW_REF_ROOT:-$(dirname "$REPO_ROOT")/ppy-osu-ref}"
mkdir -p "$REF_ROOT"

# fetch_pinned <dir> <url> <tag> <ref-to-fetch>
fetch_pinned() {
  local dir="$REF_ROOT/$1" url="$2" tag="$3" ref="$4"
  [ -d "$dir/.git" ] || git init -q "$dir"
  if git -C "$dir" rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
    echo "ok   $1 $tag (already present)"
    return
  fi
  git -C "$dir" fetch -q --depth 1 "$url" "$ref"
  git -C "$dir" tag -f "$tag" FETCH_HEAD >/dev/null
  echo "got  $1 $tag = $(git -C "$dir" rev-parse --short "$tag")"
}

fetch_pinned osu https://github.com/ppy/osu.git pinned-b11b274d b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d
fetch_pinned osu https://github.com/ppy/osu.git fetched-fc819e0 fc819e03b3cea06b1378eb4f36ac7138a561192a
# Release tag the difficulty calculators, the beatmap parser and the diffcalc oracle are pinned to (same name as upstream).
fetch_pinned osu https://github.com/ppy/osu.git 2026.1117.0-lazer 078f5a226368e62fd2974f8eb167303b41d71cab
fetch_pinned osu-framework https://github.com/ppy/osu-framework.git pinned-framework-2026.629.0 refs/tags/2026.629.0

# Leave the trees detached on the default pin, as the reference trees were on the workstation.
git -C "$REF_ROOT/osu" checkout -q --detach pinned-b11b274d
git -C "$REF_ROOT/osu-framework" checkout -q --detach pinned-framework-2026.629.0
touch "$REF_ROOT/.ready"
echo "reference trees ready in $REF_ROOT"
