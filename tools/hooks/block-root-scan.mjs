#!/usr/bin/env node
/**
 * PreToolUse guard: refuse whole-filesystem scans from Bash / PowerShell.
 *
 * Why this exists (2026-09-07 incident):
 *   27 `find / -iname <something>.cs` processes, spawned by agents hunting for
 *   osu!lazer / osu!framework C# sources, were still alive after ~2 hours.
 *   Each had burned 7,000-12,800 CPU-seconds and the machine's total handle
 *   count had reached 100,533,658 (normal: ~140,000).
 *
 *   The sink is NOT a junction loop under C:\Users. In Git Bash `/` is
 *   C:\Program Files\Git (see `mount`), and that root contains /proc, whose
 *   MSYS virtual tree includes /proc/registry, /proc/registry32 and
 *   /proc/registry64 - full views of HKEY_CLASSES_ROOT, HKEY_LOCAL_MACHINE,
 *   HKEY_PERFORMANCE_DATA and friends. find opens a kernel handle per node,
 *   three overlapping WOW64 views deep, and never finishes. `-maxdepth 6` did
 *   not save one of the 27 either.
 *
 *   Second reason to block: `/` does not contain C:\ or K:\ at all, so those
 *   searches could never have found a project file. The reference trees are
 *   $OW_REF_ROOT\osu (pinned b11b274) and $OW_REF_ROOT/osu-framework.
 *
 * Contract: reads the PreToolUse payload on stdin, prints a deny decision on
 * stdout when it sees a root scan, stays silent otherwise. Any malformed input
 * or internal error exits 0 (fail open) - a crashing guard must not block work.
 *
 * Escape hatch: set OSU_WEB_ALLOW_ROOT_SCAN=1 in the environment.
 */

const REDIRECT = [
  '拒绝执行全盘扫描。',
  '',
  '原因：Git Bash 里 `/` = C:\\Program Files\\Git，其下的 /proc/registry、/proc/registry32、',
  '/proc/registry64 是整个 Windows 注册表的虚拟视图；find 每个节点占一个内核句柄，永远走不完。',
  '2026-09-07 因此留下 27 个 find 进程，各烧 2-3.5 CPU 小时，系统句柄总数到 1 亿（正常约 14 万）。',
  '而且 `/` 根本不含 C:\\ 与 K:\\，这类搜索连目标文件都碰不到。',
  '',
  '要找的东西在这里：',
  '  · osu!lazer 参照实现（osu.Game / osu.Ruleset*）→ $OW_REF_ROOT\\osu（pinned b11b274，只读）',
  '  · osu!framework（Drawable.cs / AudioManager.cs / Transform.cs 等）→ $OW_REF_ROOT/osu-framework',
  '  · 本项目源码 → <repo>\\src',
  '',
  '正确做法：用 Grep / Glob 工具并显式传 path；非要用 find 就把起点收窄到具体目录并加 -maxdepth。',
  '（确有必要时设 OSU_WEB_ALLOW_ROOT_SCAN=1 再跑。）',
].join('\n');

/** Split a command line into tokens, keeping quoted runs together. */
function tokenize(cmd) {
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (const ch of cmd) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      has = true;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += ch;
    has = true;
  }
  if (has || cur) out.push(cur);
  return out;
}

/** Normalize a path token: backslashes to slashes, drop trailing slashes. */
function normalize(tok) {
  let p = tok.replace(/\\/g, '/');
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  return p;
}

/**
 * /proc and everything under it, including the registry views.
 *
 * Checked ONLY in path position of a traversal command. An earlier revision
 * scanned every token for "/proc/registry" and refused `grep -c "/proc/registry"
 * <file>` - searching for the literal string is not a traversal. Reading a
 * single registry key (`cat /proc/registry64/HKLM/...`) is bounded and fine
 * too; what kills the machine is walking the tree.
 */
function isProcTree(tok) {
  const p = normalize(tok);
  return p === '/proc' || p.startsWith('/proc/');
}

/** A whole-volume starting point: /, /*, /c, /mnt/c, /cygdrive/c, C:, C:/ . */
function isVolumeRoot(tok) {
  const p = normalize(tok);
  // `/*` is the obvious next move after `/` is refused, and it still expands
  // over /proc - the glob only skips dotfiles, not the registry tree.
  return p === '/' || p === '/*'
    || /^\/[a-zA-Z]$/.test(p)
    || /^\/mnt(\/[a-zA-Z])?$/.test(p)
    || /^\/cygdrive(\/[a-zA-Z])?$/.test(p)
    || /^[a-zA-Z]:$/.test(p);
}

/** `/` and the registry are never acceptable; other volume roots need -maxdepth <= 2. */
function rootVerdict(tok, shallow) {
  const p = normalize(tok);
  if (isProcTree(tok)) return `扫描 ${tok}（MSYS 虚拟树，注册表就挂在它下面）`;
  if (p === '/' || p === '/*') return `以 \`${p}\` 为起点的全盘扫描`;
  if (isVolumeRoot(tok) && !shallow) return `以 ${tok} 为起点的整卷扫描（未加 -maxdepth）`;
  return null;
}

const SEPARATORS = new Set([';', '|', '||', '&&', '&', '(', ')', '{', '}']);
const FIND_LIKE = /^(find|find\.exe)$/;
const RECURSIVE_SEARCH = /^(grep|egrep|fgrep|rg|ripgrep|ag|ack|du|tree|ls|dir)$/;
const PATTERN_FIRST = /^(grep|egrep|fgrep|rg|ripgrep|ag|ack)$/;

function basename(tok) {
  const p = normalize(tok);
  return p.slice(p.lastIndexOf('/') + 1);
}

function inspectBash(cmd) {
  const tokens = tokenize(cmd);

  for (let i = 0; i < tokens.length; i++) {
    const name = basename(tokens[i]);
    const isFind = FIND_LIKE.test(name);
    const isSearch = RECURSIVE_SEARCH.test(name);
    if (!isFind && !isSearch) continue;

    // This command's arguments run up to the next shell separator.
    const args = [];
    for (let j = i + 1; j < tokens.length; j++) {
      if (SEPARATORS.has(tokens[j])) break;
      args.push(tokens[j]);
    }

    const depthAt = args.indexOf('-maxdepth');
    const shallow = depthAt !== -1 && Number(args[depthAt + 1]) <= 2;
    // rg / ag / ack recurse by default - no -r needed.
    const recursive = /^(rg|ripgrep|ag|ack)$/.test(name)
      || args.some((a) => /^-[a-zA-Z]*[rR]$/.test(a) || a === '--recursive');

    if (isFind) {
      // Starting points: the leading non-flag tokens, after any -H/-L/-P/-O prefix.
      for (const a of args) {
        if (/^-O\d?$/.test(a) || /^-[HLP]$/.test(a)) continue;
        if (a.startsWith('-') || a.startsWith('(') || a.startsWith('!')) break;
        const verdict = rootVerdict(a, shallow);
        if (verdict) return `find ${verdict}`;
      }
    } else if (recursive || name === 'tree' || name === 'du') {
      // For the grep family the first positional is the PATTERN, not a path -
      // `grep -r "/" src/` must stay allowed. Only skip it when a second
      // positional exists, so a pathless `rg --files /` is still caught.
      const positionals = args.filter((a) => !a.startsWith('-'));
      const skipPattern = PATTERN_FIRST.test(name) && positionals.length > 1 ? positionals[0] : null;
      let skipped = false;
      for (const a of args) {
        if (a.startsWith('-')) continue;
        if (!skipped && a === skipPattern) { skipped = true; continue; }
        const verdict = rootVerdict(a, false);
        if (verdict) return `${name} ${verdict}`;
      }
    }
  }
  return null;
}

function inspectPowerShell(cmd) {
  if (!/-Recurse\b/i.test(cmd)) return null;
  for (const t of tokenize(cmd)) {
    if (t.startsWith('-')) continue;
    if (isVolumeRoot(t)) return `以 ${t} 为起点的整卷递归枚举（-Recurse）`;
  }
  return null;
}

function main(raw) {
  if (process.env.OSU_WEB_ALLOW_ROOT_SCAN === '1') return;
  const payload = JSON.parse(raw);
  const tool = payload && payload.tool_name;
  const cmd = payload && payload.tool_input && payload.tool_input.command;
  if (typeof cmd !== 'string' || !cmd.trim()) return;

  let reason = null;
  if (tool === 'Bash') reason = inspectBash(cmd);
  else if (tool === 'PowerShell') reason = inspectPowerShell(cmd);
  if (!reason) return;

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `检测到${reason}。\n\n${REDIRECT}`,
    },
  }));
}

let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { stdin += c; });
process.stdin.on('end', () => {
  try { main(stdin); } catch { /* fail open: a broken guard must not block work */ }
  process.exit(0);
});
process.stdin.on('error', () => process.exit(0));
