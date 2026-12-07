// config.mjs — harness.json 로드·브랜치 해석·상태 JSON 읽기/쓰기(원자)·glob.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { assertValid } from './schema.mjs';
import { repoRoots, quickRoots } from './git.mjs';
import { keyBody, expandKeysWith } from './tracker.mjs';

export const CONFIG_REL = '.claude/harness.json';

export const DEFAULTS = Object.freeze({
  default_branch: 'main',
  default_branch_policy: 'deny',
  branch_template: 'feat/{keys}',
  issue_worktree: 'flag',
  shell: 'auto',
  runtime_dir: '.claude/runtime',
  docs_only_paths: ['docs/**', '**/*.md'],
  protected: [],
  herdr: { enabled: true, notify: true, lanes: 'off', kinds: { verify: ['codex'], implement: ['claude'], maker: ['claude'], verifier: ['codex'] }, kind_args: {}, lane_timeout_s: 900, reviewer_context: 'issue', close_panes: false },
  fingerprint_exclude: ['.claude/runtime/**', '**/*.draft'],
  review: { codex: true, codex_via: 'exec', codex_timeout: 2400, lanes_max: 4, lanes_when: 'codex_gap', lane_model: 'sonnet', rounds_max: 2, delta_max: 5, code_review: false },
  models: { orchestrate: 'inherit', design: 'opus', recon: 'sonnet', implement: 'opus', verify: 'sonnet' },
  wiki: { index: 'docs/INDEX.md', log: 'docs/LOG.md', schema: 'docs/INDEX-SCHEMA.md', dev_guide: 'docs/{KEY}-dev-guide.md', synthesis_dir: null, max_pages_per_closure: 3, claude_md_max_lines: 150 },
  tracker: 'local',
  trackers: {
    // key_body = 이슈 키에서 접두사 뒤 부분의 정규식. local 은 해시 4~6자(hex, 하위 .n) 또는 순번 둘 다 받는다.
    local: { dir: '.caseworker', counter: 'hash', key_body: '(?:[0-9a-f]{4,6}(?:\\.\\d+)*|\\d+)', start_status: 'in_progress', done_status: 'review' },
    jira: { start_transition: 'In Progress', done_transition: 'QA', comment_lang: 'ko', key_body: '\\d+' },
    github: { start_label: 'in-progress', done_label: 'review', key_body: '\\d+' },
  },
  gate: { timeout_s: 1800, commit_budget_s: 180, push_level: 'full', queue: true, queue_max_wait_s: 0, flaky_rerun_max: 10 },
});

/**
 * cwd 에서 프로젝트를 찾는다. 설정은 작업트리(toplevel) 것을 읽되, 상태·로그(runtime) 는 항상 **메인 저장소**(configRoot) 에 둔다 —
 * worktree 마다 runtime 이 갈리면 같은 브랜치의 게이트 기록을 worktree 와 메인이 서로 못 본다. 없으면 configPath=null.
 */
export function locateProject(cwd = process.cwd()) {
  const roots = repoRoots(cwd);
  if (!roots) return null;
  return projectAt(roots);
}

/**
 * locateProject 와 같은 답을 git 을 띄우지 않고 낸다(lib/git.mjs quickRoots) — 훅이 명령마다 치르는 비용을 줄이려는 것이다.
 * 저장소 밖이면 null, 확실하지 않으면 undefined — 그때는 호출자가 locateProject 로 묻는다.
 */
export function locateProjectQuick(cwd = process.cwd()) {
  const roots = quickRoots(cwd);
  return roots ? projectAt(roots) : roots;
}

function projectAt(roots) {
  const inMain = existsSync(join(roots.mainRoot, CONFIG_REL));
  const inTop = existsSync(join(roots.toplevel, CONFIG_REL));
  if (!inMain && !inTop) return { ...roots, configPath: null, configRoot: null };
  return {
    ...roots,
    configPath: join(inTop ? roots.toplevel : roots.mainRoot, CONFIG_REL),
    configRoot: inMain ? roots.mainRoot : roots.toplevel,
  };
}

export function loadConfig(configPath) {
  const raw = JSON.parse(readFileSync(configPath, 'utf8'));
  assertValid(raw, 'harness', configPath);
  const cfg = { ...DEFAULTS, ...raw };
  for (const k of ['review', 'models', 'wiki', 'gate', 'herdr']) cfg[k] = { ...DEFAULTS[k], ...(raw[k] ?? {}) };
  // 트래커: 기본값 위에 프로젝트 값을 얹는다. v3(jira-harness) 의 `jira` 블록만 있는 설정은 그대로 jira 트래커로 읽는다(무변경 호환).
  cfg.herdr.kinds = { ...DEFAULTS.herdr.kinds, ...(raw.herdr?.kinds ?? {}) };
  cfg.trackers = {};
  for (const [n, d] of Object.entries(DEFAULTS.trackers)) cfg.trackers[n] = { ...d, ...(raw.trackers?.[n] ?? {}) };
  for (const [n, v] of Object.entries(raw.trackers ?? {})) if (!cfg.trackers[n]) cfg.trackers[n] = { ...v };
  if (raw.jira) {
    cfg.trackers.jira = { ...cfg.trackers.jira, ...raw.jira };
    if (!raw.tracker) cfg.tracker = 'jira';
  }
  if (!cfg.tracker) cfg.tracker = 'local';
  cfg.jira = cfg.trackers.jira; // 구 코드 호환 별칭 — 새 코드는 cfg.trackers[cfg.tracker] 를 본다
  for (const [name, s] of Object.entries(cfg.stacks)) {
    // dir 은 한 가지 꼴로 맞춘다(`./frontend` · `frontend/` · `frontend\` → `frontend`) — 변경 경로(git 은 `frontend/…` 로 낸다)와 접두로 견주는 곳들이
    // 철자가 다른 dir 을 만나면 그 스택의 파일을 하나도 못 찾는다(관련 테스트 선택 0 · lint 대상 0 이 「돌 것 없음」으로 지나간다)
    const dir = normStackDir(s.dir);
    cfg.stacks[name] = { compile: null, lint: null, build: null, test: null, extra: [], env_file: null, ...s, dir };
    if (!cfg.stacks[name].paths) cfg.stacks[name].paths = dir === '.' ? ['**'] : [`${dir}/**`];
  }
  return cfg;
}

/** 스택 dir 을 루트 기준 `/` 구분 · 앞의 `./` 와 끝의 `/` 없는 꼴로. 루트는 `.` */
export function normStackDir(dir) {
  const d = String(dir).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  return d === '' || d === '.' ? '.' : d;
}

/** 루트 기준 경로 중 그 스택 dir 아래 것을 스택 dir 기준 경로로 */
export function underStack(paths, dir) {
  const d = normStackDir(dir);
  if (d === '.') return paths;
  return paths.filter(p => p.startsWith(d + '/')).map(p => p.slice(d.length + 1));
}

/**
 * 스택 dir 의 **조상 폴더에 바로 놓인** 파일의 이름(루트 기준 경로 목록에서). 스택이 루트면 없다.
 * 린터는 조상 폴더의 설정(.eslintrc · eslint.config · tsconfig · package.json …)도 읽는다 — 스택 dir 밖이지만 그 스택의 lint 판정을 바꾼다.
 */
export function aboveStack(paths, dir) {
  const d = normStackDir(dir);
  if (d === '.') return [];
  const parts = d.split('/');
  const dirs = new Set(parts.map((_, i) => parts.slice(0, i).join('/'))); // '' (루트) · 'a' · 'a/b' …
  return paths.filter(p => dirs.has(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')).map(p => p.slice(p.lastIndexOf('/') + 1));
}

/** 브랜치 이름 → { keys[], slug } — 패턴 밖이면 null */
export function parseBranch(branch, cfg) {
  if (!branch) return null;
  const m = new RegExp(cfg.branch_pattern).exec(branch);
  if (!m || !m.groups?.keys) return null;
  const keys = expandKeysWith(m.groups.keys, cfg.issue_prefix, keyBody(cfg));
  return { branch, keys, slug: branchSlug(branch) };
}

/** "ABC-696-940-943" → ["ABC-696","ABC-940","ABC-943"] · "ABC-1-DEF-2" 처럼 접두사가 반복돼도 처리 */
export function expandKeys(captured, prefix) {
  const keys = [];
  let current = prefix;
  for (const tok of captured.split('-')) {
    if (/^\d+$/.test(tok)) keys.push(`${current}-${tok}`);
    else current = tok;
  }
  return keys;
}

export function branchSlug(branch) {
  return branch.replace(/[\/\\]/g, '-').replace(/[^A-Za-z0-9._-]/g, '_');
}

export function statePath(cfg, root, slug) {
  return join(root, cfg.runtime_dir, 'issues', `${slug}.json`);
}

/**
 * issue-complete 가 옮긴 아카이브 상태 중 이 슬러그의 최신 파일(루트 기준 상대 경로). 없으면 null.
 * 아카이브 이름은 `<slug>-<YYYYMMDD-HHMM>[-<n>].json` 이다. 접두만 보면 함께 옮긴 사이드카(`….plan.json` — 상태보다 뒤에 정렬된다)와
 * 이름이 이 slug 로 시작하는 다른 이슈(다중 키 브랜치 `<slug>-<키>`)의 아카이브가 걸린다 — 꼬리를 형식으로 맞춰 상태 파일만 고른다.
 */
export function latestArchivedState(cfg, root, slug) {
  const dir = join(root, cfg.runtime_dir, 'issues', 'archive');
  if (!existsSync(dir)) return null;
  const mine = readdirSync(dir).map(f => {
    const m = f.startsWith(`${slug}-`) ? /^(\d{8}-\d{4})(?:-(\d+))?\.json$/.exec(f.slice(slug.length + 1)) : null;
    return m ? { f, stamp: m[1], n: Number(m[2] ?? 1) } : null;
  }).filter(Boolean).sort((a, b) => (a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : a.n - b.n));
  return mine.length ? `${cfg.runtime_dir}/issues/archive/${mine[mine.length - 1].f}` : null;
}

export function readState(file) {
  if (!existsSync(file)) return null;
  const st = JSON.parse(readFileSync(file, 'utf8'));
  assertValid(st, 'state', file);
  return st;
}

/** 원자 쓰기: tmp + rename. 검증 실패면 쓰지 않는다. */
export function writeState(file, state) {
  state.updated_at = new Date().toISOString();
  assertValid(state, 'state', file);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(tmp, file);
  return state;
}

/** 깊은 병합(객체는 재귀, 배열·원시값은 교체). null 은 "지움"이 아니라 값이다. */
export function deepMerge(base, patch) {
  if (Array.isArray(patch) || patch === null || typeof patch !== 'object') return patch;
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  for (const [k, v] of Object.entries(patch)) out[k] = deepMerge(out[k], v);
  return out;
}

export function newState(branch, keys) {
  const now = new Date().toISOString();
  return { version: 3, branch, keys, stage: 'start', started_at: now, updated_at: now, guides: {}, decisions: [], touched: [], lanes: [], dod: [], gate: null, review: null, history: [{ stage: 'start', at: now }] };
}

// ---- glob ----
export function globToRegExp(glob) {
  let re = '^';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('.+^${}()|[]\\'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp(re + '$');
}

export function matchesAny(path, globs) {
  const p = path.replace(/\\/g, '/');
  return globs.some(g => globToRegExp(g).test(p));
}

/**
 * local 트래커 기록 폴더의 글롭(트래커가 local 일 때만 — 그 밖이면 빈 배열). 이슈 기록은 코드가 아니라 문서처럼 다룬다:
 * 기록만 바뀐 커밋은 docs-only 로 통과하고 게이트 기록을 낡게 하지 않으며, 기본 브랜치 배치(--main)의 「깨끗한 트리」 검사에서도 뺀다.
 * 이슈 작업트리로 일하면 기록은 메인 체크아웃에 쌓인다(어댑터 계약 ctx.root = 메인) — 이게 없으면 그 기록이 main 배치를 막고, 기본 브랜치에서 커밋할 길도 없다.
 * 판정하는 자리에서만 쓴다 — 설정의 docs_only_paths 자체는 바꾸지 않는다.
 */
export function trackerRecordGlobs(cfg) {
  if (cfg?.tracker !== 'local') return [];
  const dir = normStackDir(cfg.trackers?.local?.dir ?? DEFAULTS.trackers.local.dir);
  return dir === '.' ? [] : [`${dir}/**`];
}

/** 경로 목록이 전부 docs_only(또는 local 트래커 기록)인가 (빈 목록은 false — "바뀐 게 없다" 는 별도 판정) */
export function allDocsOnly(paths, cfg) {
  const globs = [...cfg.docs_only_paths, ...trackerRecordGlobs(cfg)];
  return paths.length > 0 && paths.every(p => matchesAny(p, globs));
}

export function stacksTouched(paths, cfg) {
  const names = new Set();
  for (const [name, s] of Object.entries(cfg.stacks)) if (paths.some(p => matchesAny(p, s.paths))) names.add(name);
  return [...names];
}

export function listStates(cfg, root) {
  const dir = join(root, cfg.runtime_dir, 'issues');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith('.json')).map(f => join(dir, f));
}

export function resolveIn(root, rel) { return resolve(root, rel); }
