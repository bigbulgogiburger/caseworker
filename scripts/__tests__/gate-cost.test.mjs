// 게이트 비용 개선(2026-12) - 배포 전 확인(--deploy-check) · 배포 명령 훅 · 일부 스택만 돈 PASS · 이어 돌리기(--resume) ·
// 실패 줄 추출 · 흔들림 가르기 · 경로 대응표 · 리뷰 상한 · 대기열 상태. 실제 임시 git 저장소에서 러너와 훅을 돌린다.
import './fixtures/no-queue.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newState, writeState, readState } from '../lib/config.mjs';
import { failedFromOutput } from '../lib/probe.mjs';
import { selectByMap } from '../lib/related-tests.mjs';
import { matchDeployCommand } from '../lib/gate-core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, '..');
const NODE = process.execPath;
const FAKE = join(HERE, 'fixtures/fake-runner.mjs').replace(/\\/g, '/');

function sh(cmd, args, cwd, { input, env } = {}) { return spawnSync(cmd, args, { cwd, encoding: 'utf8', input, windowsHide: true, env: env ? { ...process.env, ...env } : process.env }); }
function g(cwd, ...args) { const r = sh('git', args, cwd); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); }
function put(dir, rel, text) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); }

/** 임시 저장소 - tweak(cfg) 로 설정을 고친 뒤 첫 커밋을 만든다 */
function makeRepo(tweak = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jh-cost-'));
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@e.com'); g(dir, 'config', 'user.name', 't'); g(dir, 'config', 'core.autocrlf', 'false');
  put(dir, 'docs/README.md', '# d\n'); put(dir, 'backend/App.java', 'class App {}\n'); put(dir, 'frontend/app.js', 'export default 1\n');
  put(dir, '.gitignore', '.claude/runtime/\n.fake-runner.*\nbuild/\n');
  const cfg = JSON.parse(readFileSync(join(HERE, 'fixtures/harness.json'), 'utf8'));
  tweak(cfg);
  put(dir, '.claude/harness.json', JSON.stringify(cfg, null, 2) + '\n');
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'init');
  return dir;
}
const gate = (dir, ...a) => sh(NODE, [join(SCRIPTS, 'gate.mjs'), ...a, '--cwd', dir], dir);
const gateJson = (dir, ...a) => { const r = gate(dir, ...a, '--json'); return { ...r, j: JSON.parse(r.stdout) }; };
const mainRec = dir => JSON.parse(readFileSync(join(dir, '.claude/runtime/main-gate.json'), 'utf8'));
const stateFile = dir => join(dir, '.claude/runtime/issues/feat-ABC-1.json');
function hook(dir, command) {
  const r = sh(NODE, [join(SCRIPTS, 'commit-gate.mjs')], dir, { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }) });
  assert.equal(r.status, 0, `훅 프로세스는 항상 exit 0: ${r.stderr}`);
  const out = r.stdout.trim();
  if (!out) return { decision: 'pass', reason: r.stderr.trim() };
  const j = JSON.parse(out);
  if (j.hookSpecificOutput?.permissionDecision === 'deny') return { decision: 'deny', reason: j.hookSpecificOutput.permissionDecisionReason };
  if (j.systemMessage) return { decision: 'warn', reason: j.systemMessage };
  return { decision: 'pass', reason: JSON.stringify(j) };
}
/** runtime 폴더의 표식 파일이 있어야 통과하는 명령 - 트리와 명령 문자열을 바꾸지 않고 실패를 통과로 돌린다(환경 요인 흉내) */
const needs = (marker, ok) => `test -f ../.claude/runtime/${marker} && ${ok}`;
/** 돌 때마다 runtime 폴더의 파일에 한 줄을 더한다 - 그 명령이 몇 번 돌았는지 센다 */
const counted = (name, ok) => `echo x >> ../.claude/runtime/${name}.count && ${ok}`;
const count = (dir, name) => { const f = join(dir, '.claude/runtime', `${name}.count`); return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).length : 0; };
const mark = (dir, marker) => put(dir, `.claude/runtime/${marker}`, 'ok\n');

// ---------- 배포 전 확인 ----------
test('--deploy-check 위반 주입: 기록 없음 · 다른 커밋의 PASS · 뒤에 FAIL 이 있는 PASS · 일부 스택만 돈 PASS 는 모두 막힌다', () => {
  const dir = makeRepo(cfg => { cfg.stacks.fe.test = needs('fe-ok', `echo 'Tests  7 passed'`); });
  mkdirSync(join(dir, '.claude/runtime'), { recursive: true });

  // ① 기록 없음
  const none = gateJson(dir, '--deploy-check');
  assert.equal(none.status, 1); assert.equal(none.j.code, 'DEPLOY_NO_RECORD');

  // 통과 기록을 만든다 → 그 커밋은 통과
  mark(dir, 'fe-ok');
  assert.equal(gate(dir, '--main').status, 0);
  const head1 = g(dir, 'rev-parse', 'HEAD');
  const ok = gateJson(dir, '--deploy-check');
  assert.equal(ok.status, 0, ok.stdout); assert.equal(ok.j.code, 'DEPLOY_OK'); assert.equal(ok.j.commit, head1);
  assert.equal(gateJson(dir, '--deploy-check', head1).status, 0, '커밋을 직접 지목해도 같다');
  assert.equal(JSON.parse(gate(dir, '--main', '--status', '--json').stdout).deploy.ok, true, '--status 가 같은 판정을 싣는다');

  // 커밋 안 된 변경 - 잰 것과 나가는 것이 다르다
  put(dir, 'frontend/app.js', 'export default 99\n');
  const dirty = gateJson(dir, '--deploy-check');
  assert.equal(dirty.status, 1); assert.equal(dirty.j.code, 'DEPLOY_DIRTY');
  g(dir, 'checkout', '--', 'frontend/app.js');

  // ② 다른 커밋의 PASS - 통과 뒤에 커밋이 하나 더 들어왔다
  put(dir, 'frontend/app.js', 'export default 2\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'second');
  const other = gateJson(dir, '--deploy-check');
  assert.equal(other.status, 1); assert.equal(other.j.code, 'DEPLOY_OTHER_COMMIT');
  assert.equal(gateJson(dir, '--deploy-check', head1).status, 0, '통과한 그 커밋을 지목하면 여전히 통과');

  // ③ 뒤에 FAIL 이 있는 PASS - 같은 커밋에서 PASS 한 뒤 다시 돌려 FAIL
  assert.equal(gate(dir, '--main').status, 0);
  rmSync(join(dir, '.claude/runtime/fe-ok'));
  assert.equal(gate(dir, '--main').status, 1);
  const rec = mainRec(dir);
  assert.equal(rec.last_pass.head, g(dir, 'rev-parse', 'HEAD'), '마지막 PASS 는 이 커밋을 가리킨다 - 그것만 보면 지나간다');
  const lastFail = gateJson(dir, '--deploy-check');
  assert.equal(lastFail.status, 1); assert.equal(lastFail.j.code, 'DEPLOY_LAST_FAIL');
  assert.equal(JSON.parse(gate(dir, '--main', '--status', '--json').stdout).deploy.code, 'DEPLOY_LAST_FAIL');

  // ④ 일부 스택만 돈 PASS - FAIL 뒤에 통과하는 스택만 골라 다시 돌린다
  const part = gateJson(dir, '--main', '--stacks', 'be');
  assert.equal(part.status, 0, '고른 스택은 통과한다'); assert.equal(part.j.partial, true);
  const rec2 = mainRec(dir);
  assert.equal(rec2.last.overall, 'PASS'); assert.equal(rec2.last.partial, true);
  const partial = gateJson(dir, '--deploy-check');
  assert.equal(partial.status, 1, '일부 스택의 PASS 는 전체 통과가 아니다'); assert.equal(partial.j.code, 'DEPLOY_PARTIAL');

  // 로그가 사라진 기록은 믿지 않는다
  mark(dir, 'fe-ok');
  assert.equal(gate(dir, '--main').status, 0);
  assert.equal(gate(dir, '--deploy-check').status, 0);
  rmSync(join(dir, mainRec(dir).last.log));
  assert.equal(gateJson(dir, '--deploy-check').j.code, 'DEPLOY_LOG_MISSING');
});

test('일부 스택만 돈 PASS 는 마지막 PASS(last_pass)를 옮기지 않는다 · 옛 기록(partial 표식 없음)도 스택이 빠졌으면 막힌다', () => {
  const dir = makeRepo();
  assert.equal(gate(dir, '--main').status, 0);
  const head1 = g(dir, 'rev-parse', 'HEAD');
  put(dir, 'frontend/app.js', 'export default 2\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'second');
  const r = gate(dir, '--main', '--stacks', 'fe');
  assert.equal(r.status, 0); assert.match(r.stdout, /일부 스택만 돌았다/);
  assert.equal(mainRec(dir).last_pass.head, head1, '전체를 돈 통과만 마지막 PASS 다');
  // 이 버전 전에 쓰인 기록: partial 표식이 없고 stacks 에 돈 스택만 있다
  const recPath = join(dir, '.claude/runtime/main-gate.json');
  const rec = mainRec(dir);
  delete rec.last.partial; delete rec.last.skipped_stacks;
  writeFileSync(recPath, JSON.stringify(rec));
  assert.equal(gateJson(dir, '--deploy-check').j.code, 'DEPLOY_PARTIAL');
});

test('배포 명령 훅: deploy.commands 에 걸리는 명령은 전체 시험 통과 기록이 없으면 막힌다 · 통과하면 지나간다 · 다른 명령은 보지 않는다', () => {
  const dir = makeRepo(cfg => { cfg.deploy = { commands: ['\\bnpm run deploy\\b', '\\bkubectl apply\\b'] }; });
  const no = hook(dir, 'npm run deploy -- --env qa');
  assert.equal(no.decision, 'deny'); assert.ok(no.reason.includes('DEPLOY_NO_RECORD') && no.reason.includes('[caseworker] deploy:'), no.reason);
  assert.equal(hook(dir, 'npm run build').decision, 'pass', '배포 명령이 아니면 판정하지 않는다');
  assert.equal(gate(dir, '--main').status, 0);
  const yes = hook(dir, 'cd frontend && npm run deploy');
  assert.equal(yes.decision, 'pass', yes.reason); assert.ok(yes.reason.includes('DEPLOY_OK'), yes.reason);
  const mixed = hook(dir, 'git pull && npm run deploy');
  assert.equal(mixed.decision, 'deny', '커밋을 바꾸는 명령과 한 줄이면 통과 기록이 있어도 막는다'); assert.ok(mixed.reason.includes('DEPLOY_COMPOUND'), mixed.reason);
  assert.equal(hook(dir, 'git -C . checkout main; npm run deploy').decision, 'deny');
  assert.equal(hook(dir, 'git status && npm run deploy').decision, 'pass', '읽기만 하는 git 명령은 막지 않는다');
  put(dir, 'backend/App.java', 'class App { int y; }\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'after');
  const stale = hook(dir, 'kubectl apply -f k8s/');
  assert.equal(stale.decision, 'deny'); assert.ok(stale.reason.includes('DEPLOY_OTHER_COMMIT'), stale.reason);
  assert.equal(matchDeployCommand('npm run deploy', ['\\bnpm run deploy\\b']), '\\bnpm run deploy\\b');
  assert.equal(matchDeployCommand('npm run deployment-docs', ['\\bnpm run deploy\\b(?!-)']), null);
});

test('배포 명령 훅: mode=suggest 는 경고만 · 잘못된 정규식은 fail-closed', () => {
  const soft = makeRepo(cfg => { cfg.mode = 'suggest'; cfg.deploy = { commands: ['deploy\\.sh'] }; });
  assert.equal(hook(soft, './deploy.sh qa').decision, 'warn');
  const bad = makeRepo(cfg => { cfg.deploy = { commands: ['('] }; });
  const r = hook(bad, 'anything');
  assert.equal(r.decision, 'deny'); assert.ok(r.reason.includes('BAD_CONFIG'), r.reason);
});

// ---------- 이어 돌리기 ----------
test('--main --resume: 같은 head 에서 통과한 명령은 다시 돌지 않고 실패한 것만 돈다 · 그 기록은 배포 확인을 통과한다', () => {
  const dir = makeRepo(cfg => {
    cfg.stacks.be.test = counted('be-test', `echo '12 tests completed'`);
    cfg.stacks.fe.test = needs('fe-ok', `echo 'Tests  7 passed'`);
    cfg.stacks.fe.extra = [counted('fe-x0', 'echo x0'), counted('fe-x1', 'echo x1')];
  });
  mkdirSync(join(dir, '.claude/runtime'), { recursive: true });
  const r1 = gateJson(dir, '--main');
  assert.equal(r1.status, 1); assert.equal(r1.j.stacks.fe.test, 'FAIL');
  assert.equal(count(dir, 'be-test'), 1); assert.equal(count(dir, 'fe-x0'), 1, 'test 가 실패해도 extra 단계는 돈다');
  assert.equal(gate(dir, '--deploy-check').status, 1);

  mark(dir, 'fe-ok'); // 환경이 풀렸다 - 트리도 명령도 그대로다
  const r2 = gateJson(dir, '--main', '--resume');
  assert.equal(r2.status, 0, r2.stderr + r2.stdout);
  assert.equal(r2.j.overall, 'PASS'); assert.ok(r2.j.resumed.carried >= 4, JSON.stringify(r2.j.resumed));
  assert.equal(count(dir, 'be-test'), 1, '통과했던 명령은 다시 돌지 않았다');
  assert.equal(count(dir, 'fe-x0'), 1); assert.equal(count(dir, 'fe-x1'), 1);
  const rec = mainRec(dir);
  assert.equal(rec.last_pass.head, g(dir, 'rev-parse', 'HEAD'));
  assert.ok(rec.last.cmds.some(c => c.key === 'be.test#0' && c.carried), '기록에 어느 명령을 이어 썼는지 남는다');
  assert.ok(rec.last.cmds.some(c => c.key === 'fe.test#0' && !c.carried && c.verdict === 'PASS'));
  assert.equal(gate(dir, '--deploy-check').status, 0, '이어 돌려 채운 기록은 모든 스택을 덮는다');

  // head 가 바뀌면 이어 돌릴 것이 없다 - 처음부터 돈다
  put(dir, 'frontend/app.js', 'export default 3\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'third');
  const r3 = gate(dir, '--main', '--resume');
  assert.equal(r3.status, 0); assert.match(r3.stderr, /이어 돌릴 것이 없다/);
  assert.equal(count(dir, 'be-test'), 2);
});

test('--full --resume: 같은 트리에서만 이어 돌고, 트리가 바뀌면 처음부터 돈다 · extra 의 실패한 명령부터 다시', () => {
  const dir = makeRepo(cfg => {
    cfg.stacks.be.test = counted('be-test', `echo '12 tests completed'`);
    cfg.stacks.be.extra = [counted('be-x0', 'echo x0'), needs('x1-ok', 'echo x1'), counted('be-x2', 'echo x2')];
  });
  mkdirSync(join(dir, '.claude/runtime'), { recursive: true });
  g(dir, 'checkout', '-q', '-b', 'feat/ABC-1');
  writeState(stateFile(dir), newState('feat/ABC-1', ['ABC-1']));
  put(dir, 'backend/App.java', 'class App { int x; }\n'); g(dir, 'add', '-A');
  const r1 = gateJson(dir, '--full');
  assert.equal(r1.status, 1); assert.equal(r1.j.results.extra, 'FAIL');
  assert.equal(count(dir, 'be-x0'), 1); assert.equal(count(dir, 'be-x2'), 0, '실패한 명령 뒤의 extra 는 돌지 않았다');
  assert.equal(gate(dir, '--commit', '--resume').status, 2, '--resume 은 경량 게이트에 쓰지 않는다');

  mark(dir, 'x1-ok');
  const r2 = gateJson(dir, '--full', '--resume');
  assert.equal(r2.status, 0, r2.stderr + r2.stdout);
  assert.equal(count(dir, 'be-test'), 1, '통과했던 test 는 다시 돌지 않았다');
  assert.equal(count(dir, 'be-x0'), 1); assert.equal(count(dir, 'be-x2'), 1, '돌지 않았던 명령은 이번에 돈다');
  const st = readState(stateFile(dir));
  assert.equal(st.gate.results.extra, 'PASS'); assert.ok(st.gate.resumed.carried >= 3);
  assert.match(st.history.at(-1).note, /full PASS .* resume \d+/);

  // 트리가 바뀌면 앞선 통과를 쓰지 않는다
  put(dir, 'backend/App.java', 'class App { int x, y; }\n'); g(dir, 'add', '-A');
  const r3 = gate(dir, '--full', '--resume');
  assert.equal(r3.status, 0); assert.match(r3.stderr, /이어 돌릴 것이 없다/);
  assert.equal(count(dir, 'be-test'), 2); assert.equal(readState(stateFile(dir)).gate.resumed, undefined);
});

// ---------- 실패 줄 · 실패 로그 ----------
test('failedFromOutput: TAP · spec · vitest · gradle · pytest 의 실패 줄과 파일을 뽑고 TODO·SKIP 은 뺀다', () => {
  const tap = ['ok 1 - fine', 'not ok 2 - breaks here', '  ---', "  location: 'D:\\\\repo\\\\test\\\\web\\\\a.test.ts:206:1'", '  ...', 'not ok 3 - later # TODO not yet', 'not ok 4 - skipped one # SKIP', '    not ok 1 - nested fail'].join('\n');
  const t = failedFromOutput(tap, { cwd: 'D:/repo' });
  assert.equal(t.tests, 2); assert.deepEqual(t.names, ['breaks here [test/web/a.test.ts:206]', 'nested fail']); assert.deepEqual(t.files, ['test/web/a.test.ts']);
  const v = failedFromOutput(' FAIL  src/x.test.ts > suite > does it\n ❯ src/x.test.ts (3 tests | 1 failed)\n × does it 12ms\n');
  assert.ok(v.files.includes('src/x.test.ts')); assert.ok(v.names.some(n => n.startsWith('src/x.test.ts > suite')));
  assert.deepEqual(failedFromOutput('a.b.FooTest > saves() FAILED\nBUILD FAILED in 3s\n').names, ['a.b.FooTest > saves()']);
  assert.deepEqual(failedFromOutput('FAILED tests/test_x.py::test_y - AssertionError\n').names, ['tests/test_x.py::test_y']);
  assert.equal(failedFromOutput('all good\n12 tests completed\n'), null);
});

test('실패한 명령의 로그는 가운데를 자르지 않는다 · 출력 가운데의 실패 줄이 기록에 남는다(어댑터 없는 스택 · extra 단계)', () => {
  // 실패 줄을 출력 가운데에 찍고 끝에 다시 모아 주지 않는 러너(TAP) - 약 60만 자
  const tapRun = `node -e "for (let i = 0; i < 4000; i++) console.log('ok ' + i + ' - ' + 'p'.repeat(60)); console.log('not ok 4001 - MID' + '_FAIL card keeps reason'); console.log('  ---'); console.log('  location: ' + String.fromCharCode(39) + process.cwd().split(String.fromCharCode(92)).join('/') + '/test/web/card.test.ts:12:1' + String.fromCharCode(39)); for (let i = 0; i < 5000; i++) console.log('ok ' + i + ' - ' + 'q'.repeat(60)); process.exit(1)"`;
  const dir = makeRepo(cfg => { cfg.stacks.be.extra = ['echo first-ok', tapRun]; });
  g(dir, 'checkout', '-q', '-b', 'feat/ABC-1');
  writeState(stateFile(dir), newState('feat/ABC-1', ['ABC-1']));
  put(dir, 'backend/App.java', 'class App { int x; }\n'); g(dir, 'add', '-A');
  const r = gateJson(dir, '--full');
  assert.equal(r.status, 1);
  const fo = r.j.failed_output['be.extra#1'];
  assert.equal(fo.tests, 1); assert.deepEqual(fo.names, ['MID_FAIL card keeps reason [test/web/card.test.ts:12]']);
  assert.deepEqual(readState(stateFile(dir)).gate.failed_output['be.extra#1'].names, fo.names, '상태에도 남는다');
  const log = readFileSync(join(dir, r.j.log), 'utf8');
  assert.match(log, /not ok 4001 - MID_FAIL/, '실패한 명령의 출력은 가운데가 남는다');
  assert.doesNotMatch(log, /가운데 \d+자 생략/);
});

// ---------- 흔들림 가르기 ----------
function flakyRepo(secondRun) {
  // 스택 test 는 가짜 gradle 을 돈 뒤 러너 설정을 바꿔 둔다 - 따로 다시 돌리는 실행은 secondRun 의 결과를 낸다
  const dir = makeRepo(cfg => {
    cfg.stacks.be.dod_tests = { adapter: 'gradle-junit', run: `node '${FAKE}' gradle` };
    cfg.stacks.be.test = `node '${FAKE}' gradle; rc=$?; cp ../.claude/runtime/second.json .fake-runner.json; exit $rc`;
  });
  put(dir, 'backend/.fake-runner.json', JSON.stringify({ suites: [{ name: 'a.FooTest', tests: 3, failures: 1 }, { name: 'a.BarTest', tests: 2 }] }));
  put(dir, '.claude/runtime/second.json', JSON.stringify({ suites: secondRun }));
  return dir;
}

test('흔들림 가르기: 실패한 스위트만 같은 트리에서 다시 돌려 통과하면 「흔들림 의심」으로 적고 판정은 FAIL 그대로다', () => {
  const dir = flakyRepo([{ name: 'a.FooTest', tests: 3 }, { name: 'a.BarTest', tests: 2 }]);
  const r = gateJson(dir, '--main', '--stacks', 'be');
  assert.equal(r.status, 1, '다시 돌려 통과해도 게이트는 FAIL 이다');
  assert.equal(r.j.overall, 'FAIL');
  assert.deepEqual(r.j.failed_tests.be.names, ['a.FooTest']);
  assert.equal(r.j.flaky.be.rerun, 'PASS'); assert.deepEqual(r.j.flaky.be.names, ['a.FooTest']);
  const calls = readFileSync(join(dir, 'backend/.fake-runner.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(calls.at(-1), ['gradle', '--tests', 'a.FooTest'], '실패한 스위트만 골라 한 번 다시 돈다');
  const list = readFileSync(join(dir, '.claude/runtime/flaky.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(list.length, 1); assert.deepEqual(list[0].names, ['a.FooTest']); assert.equal(list[0].stack, 'be');
});

test('흔들림 가르기: 다시 돌려도 실패하면 흔들림이 아니다 · flaky_rerun_max=0 이면 하지 않는다', () => {
  const dir = flakyRepo([{ name: 'a.FooTest', tests: 3, failures: 1 }]);
  const r = gateJson(dir, '--main', '--stacks', 'be');
  assert.equal(r.status, 1); assert.equal(r.j.flaky.be.rerun, 'FAIL');
  assert.equal(existsSync(join(dir, '.claude/runtime/flaky.jsonl')), false, '목록에는 다시 돌려 통과한 것만 남는다');
  assert.match(gate(dir, '--main', '--stacks', 'be').stdout, /흔들림   be: 실패한 1개를 따로 다시 돌려도 실패/, '사람이 읽는 요약에도 나온다');

  const off = flakyRepo([{ name: 'a.FooTest', tests: 3 }]);
  const cfgPath = join(off, '.claude/harness.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')); cfg.gate = { flaky_rerun_max: 0 };
  writeFileSync(cfgPath, JSON.stringify(cfg)); g(off, 'add', '-A'); g(off, 'commit', '-q', '-m', 'off');
  const r2 = gateJson(off, '--main', '--stacks', 'be');
  assert.equal(r2.status, 1); assert.equal('flaky' in r2.j, false);
});

// ---------- 경로 → 명령 대응표 ----------
test('selectByMap: 걸린 줄의 명령만 표 순서로 · 표에 없는 경로와 전역 파일은 표의 명령 전부 · 빈 run 은 「돌 것 없음」', () => {
  const related = { fallback_full: ['package.json'], map: [
    { paths: ['src/deploy/**'], run: 'npm run test:s2' },
    { paths: ['ui/**', 'test/web/**'], run: ['npm run test:s4', 'npm run test:s5'] },
    { paths: ['scripts/**'], run: [] },
  ] };
  const pick = files => selectByMap({ files, related });
  assert.deepEqual(pick(['ui/a.tsx']).cmds, ['npm run test:s4', 'npm run test:s5']);
  assert.deepEqual(pick(['test/web/x.test.ts', 'src/deploy/a.ts']).cmds, ['npm run test:s2', 'npm run test:s4', 'npm run test:s5'], '표에 적힌 순서');
  const unmapped = pick(['ui/a.tsx', 'src/core/b.ts']);
  assert.equal(unmapped.mode, 'full'); assert.equal(unmapped.cmds.length, 3); assert.match(unmapped.reason, /대응표에 없는 경로\(src\/core\/b\.ts\)/);
  assert.equal(pick(['package.json', 'ui/a.tsx']).mode, 'full');
  assert.equal(pick(['scripts/x.mjs']).mode, 'none');
  assert.equal(pick([]).mode, 'none');
});

test('--related + related.map: 바뀐 경로에 걸린 명령만 돈다 · 표에 없는 경로가 바뀌면 전부 돈다', () => {
  const dir = makeRepo(cfg => {
    cfg.gate = { push_level: 'related' };
    cfg.stacks.be.test = counted('be-s1', 'echo s1');
    cfg.stacks.be.related = { map: [
      { paths: ['App.java'], run: counted('be-s1', 'echo s1') },
      { paths: ['deploy/**'], run: counted('be-s2', 'echo s2') },
    ] };
  });
  mkdirSync(join(dir, '.claude/runtime'), { recursive: true });
  g(dir, 'checkout', '-q', '-b', 'feat/ABC-1');
  writeState(stateFile(dir), newState('feat/ABC-1', ['ABC-1']));
  put(dir, 'backend/deploy/run.java', 'class Run {}\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'c1');
  const r1 = gateJson(dir, '--related');
  assert.equal(r1.status, 0, r1.stderr + r1.stdout);
  assert.equal(r1.j.related.be.mode, 'selected'); assert.equal(r1.j.related.be.via, 'map'); assert.equal(r1.j.related.be.selected, 1);
  assert.equal(count(dir, 'be-s2'), 1); assert.equal(count(dir, 'be-s1'), 0, '걸리지 않은 명령은 돌지 않는다');

  put(dir, 'backend/other/New.java', 'class New {}\n'); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'c2');
  const r2 = gateJson(dir, '--related');
  assert.equal(r2.status, 0); assert.equal(r2.j.related.be.mode, 'full'); assert.match(r2.j.related.be.reason, /대응표에 없는 경로/);
  assert.equal(count(dir, 'be-s1'), 1); assert.equal(count(dir, 'be-s2'), 2, '모르는 경로가 바뀌면 표의 명령을 전부 돈다');
});

// ---------- 리뷰 상한 ----------
test('리뷰 상한: 라운드는 rounds_max 까지 · blocker 없는 델타는 delta_max 까지 · blocker 를 고치는 델타는 세지 않는다 · --over-cap 은 가정으로 남는다', () => {
  const dir = makeRepo(cfg => { cfg.review = { codex: false, lanes_max: 2, lanes_when: 'always', rounds_max: 2, delta_max: 1 }; });
  g(dir, 'checkout', '-q', '-b', 'feat/ABC-1');
  writeState(stateFile(dir), newState('feat/ABC-1', ['ABC-1']));
  const file = join(dir, '.claude/runtime/r.json');
  const review = (body, ...flags) => { writeFileSync(file, JSON.stringify(body)); return sh(NODE, [join(SCRIPTS, 'issue-set.mjs'), '--review', file, ...flags, '--cwd', dir], dir); };
  const blocker = { findings: [{ severity: 'BLOCKER', file: 'a', line: 1, claim: 'c', evidence: 'e', axis: 'x', decision: 'confirmed' }] };
  const clean = { findings: [] };

  assert.equal(review(blocker).status, 0);                 // 라운드 1 - blocker 1
  assert.equal(review(blocker, '--delta').status, 0);       // blocker 를 고치는 델타 - 세지 않는다
  assert.equal(review(clean, '--delta').status, 0);         // blocker 를 고친 델타 - 세지 않는다
  assert.equal(readState(stateFile(dir)).review.polish_passes, 0);
  assert.equal(review(clean, '--delta').status, 0);         // 다듬기 1회 - 상한(1) 안
  assert.equal(readState(stateFile(dir)).review.polish_passes, 1);
  const cap = review(clean, '--delta');                     // 다듬기 2회 - 상한 초과
  assert.equal(cap.status, 1); assert.match(cap.stderr, /REVIEW_CAP/); assert.match(cap.stderr, /review\.delta_max/);
  assert.equal(readState(stateFile(dir)).review.delta_passes, 3, '거부된 기록은 남지 않는다');
  const over = review(clean, '--delta', '--over-cap', '사용자가 문구 한 곳을 더 고치라고 함');
  assert.equal(over.status, 0, over.stderr);
  const st = readState(stateFile(dir));
  assert.equal(st.review.polish_passes, 2);
  assert.ok(st.decisions.some(d => d.assumed && d.q.includes('리뷰 상한') && d.a.includes('사용자가 문구')), JSON.stringify(st.decisions));

  assert.equal(review(clean).status, 0);                    // 라운드 2 - 상한 안
  const r3 = review(clean);                                 // 라운드 3 - 상한 초과
  assert.equal(r3.status, 1); assert.match(r3.stderr, /REVIEW_CAP/); assert.match(r3.stderr, /--delta/);
  assert.equal(readState(stateFile(dir)).review.round, 2);
});

// ---------- 대기열 상태 · --try 알림 ----------
test('queue-run --status: 한가하면 exit 0 · 무거운 검사가 도는 중이면 exit 3 · --try 는 겹친다고 알리고 결과에 싣는다', () => {
  const qdir = mkdtempSync(join(tmpdir(), 'jh-q-'));
  const env = { GATE_QUEUE: 'on', GATE_QUEUE_DIR: qdir };
  const status = () => sh(NODE, [join(SCRIPTS, 'queue-run.mjs'), '--status', '--json'], qdir, { env });
  const idle = status();
  assert.equal(idle.status, 0, idle.stderr); assert.equal(JSON.parse(idle.stdout).busy, false);
  // 자리를 쥔 프로세스가 남기는 안내 파일 - 살아 있는 pid(이 시험 프로세스)로 적는다
  writeFileSync(join(qdir, 'holder-heavy.json'), JSON.stringify({ project: 'other', what: 'gate --main', pid: process.pid, since: new Date().toISOString() }));
  const busy = status();
  assert.equal(busy.status, 3); assert.equal(JSON.parse(busy.stdout).holder.what, 'gate --main');

  const dir = makeRepo(cfg => { cfg.stacks.be.dod_tests = { adapter: 'gradle-junit', run: `node '${FAKE}' gradle` }; });
  put(dir, 'backend/.fake-runner.json', JSON.stringify({ suites: [{ name: 'a.FooTest', tests: 3 }] }));
  const t = sh(NODE, [join(SCRIPTS, 'gate.mjs'), '--try', '--stack', 'be', '--select', 'a.FooTest', '--json', '--cwd', dir], dir, { env });
  assert.equal(t.status, 0, t.stderr + t.stdout);
  assert.match(t.stderr, /무거운 게이트가 돌고 있다: other 의 gate --main/);
  assert.equal(JSON.parse(t.stdout).heavy_running.project, 'other');
});
