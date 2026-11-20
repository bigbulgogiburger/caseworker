#!/usr/bin/env node
// protect-gate.mjs — PreToolUse(Edit|Write|MultiEdit|NotebookEdit) 훅. harness.json.protected[] 글롭에 맞는 파일 편집을 막는다.
// 무엇을 보호하나: 게이트·DoD probe 가 기대는 테스트, held-out 검증 자산, 그래프 원장, 게이트 스크립트 — "테스트를 고쳐서 통과시키는" 경로를 파일 권한 수준에서 끊는다.
// mode: auto=차단 · suggest=경고 · off=무시. 예외는 훅을 끄는 게 아니라 harness.json.protected 에서 그 글롭을 빼는 것이다(설정 변경이 diff 에 남는다).
// ⚠ Bash/PowerShell 의 sed -i · 리다이렉트로 쓰는 경로는 이 훅이 못 본다 — 그 축은 gate 의 트리 지문(보호 파일이 바뀌면 GATE_STALE)이 잡는다.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { locateProject, loadConfig, matchesAny } from './lib/config.mjs';
import { repoRoots, quickRoots } from './lib/git.mjs';
import { samePath } from './lib/worktree.mjs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * 대상 파일이 든 작업트리의 최상위 — 이 프로젝트(메인 저장소가 같은)의 작업트리일 때만. 아직 없는 파일이면 있는 가장 가까운 조상 폴더에서 찾는다.
 * 이슈 작업트리(`<메인>/.claude/worktrees/…`)와 레인 작업트리(`<runtime>/herdr/worktrees/…`)는 메인 폴더 안에 있어서, 메인 기준 경로로는
 * 루트 기준 글롭(`backend/test/**`)에 맞지 않는다 — 그 작업트리 기준으로 다시 잰다(메인에 앉은 세션이 절대 경로로 고쳐도 같다).
 */
function ownTopLevel(abs, mainRoot) {
  let d = dirname(abs);
  while (!existsSync(d)) { const up = dirname(d); if (up === d) return null; d = up; }
  let roots = quickRoots(d);
  if (roots === undefined) roots = repoRoots(d);
  return roots && samePath(roots.mainRoot, mainRoot) ? roots.toplevel : null;
}

let raw = '';
try { raw = readFileSync(0, 'utf8'); } catch { raw = ''; }
let event = {};
try { event = raw ? JSON.parse(raw) : {}; } catch { event = {}; }
if (event.tool_name && !EDIT_TOOLS.has(event.tool_name)) process.exit(0);

const target = event.tool_input?.file_path ?? event.tool_input?.notebook_path ?? null;
if (!target) process.exit(0);

const cwd = event.cwd && isAbsolute(event.cwd) ? event.cwd : process.cwd();
let verdict = null;
try {
  const proj = locateProject(cwd);
  if (!proj || !proj.configPath) process.exit(0);
  const cfg = loadConfig(proj.configPath);
  const globs = Array.isArray(cfg.protected) ? cfg.protected : [];
  if (!globs.length || cfg.mode === 'off') process.exit(0);
  const abs = isAbsolute(target) ? target : resolve(cwd, target);
  // 메인 저장소 · 부른 자리의 작업트리 · 파일이 든 작업트리 — 어느 기준으로든 글롭에 맞으면 막는다. 어느 기준에도 안 들면 프로젝트 밖이다
  let rel = null, hit = null;
  for (const root of [proj.configRoot, proj.toplevel, ownTopLevel(abs, proj.mainRoot)]) {
    if (!root) continue;
    const r = relative(root, abs).replace(/\\/g, '/');
    if (!r || r.startsWith('..') || isAbsolute(r)) continue;
    const h = globs.find(g => matchesAny(r, [g]));
    if (h) { rel = r; hit = h; break; }
  }
  if (!hit) process.exit(0);
  verdict = { decision: cfg.mode === 'suggest' ? 'warn' : 'deny', code: 'PROTECTED', reason: `${rel} 은 보호 파일이다(harness.json.protected: ${hit}) — 검증 자산·게이트를 고쳐서 통과시키지 않는다. 정말 바꿔야 하면 protected 에서 글롭을 빼고 그 변경을 diff 에 남길 것` };
} catch (e) {
  verdict = { decision: 'deny', code: 'HOOK_ERROR', reason: `판정 중 오류(fail-closed): ${e.message}` };
}

const tag = `[caseworker] ${event.tool_name ?? 'edit'}: ${verdict.code} — ${verdict.reason}`;
if (verdict.decision === 'deny') process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: tag } }));
else process.stdout.write(JSON.stringify({ systemMessage: `⚠ ${tag} (mode=suggest 라 차단하지 않음)` }));
process.exit(0);
