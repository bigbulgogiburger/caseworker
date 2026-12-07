// probe.mjs — DoD 프로브 출력에서 "실행 건수(분모)" 를 읽는다. 0 이나 미확인은 초록이 아니다.
//
// 테스트 러너는 요약 줄에 색상(ANSI escape)을 섞어 찍는다 — vitest 는 `Tests \x1b[1m\x1b[32m3 passed\x1b[39m…` 처럼
// 숫자 앞뒤에 코드가 끼어 정규식이 조용히 빗나간다(9/02 실측: 프로브 5건이 전부 통과했는데 게이트가 5건 FAIL).
// 그래서 판정은 항상 색을 벗긴 텍스트로 한다.

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(s) {
  return (s ?? '').replace(ANSI_RE, '');
}

export function parseTestCount(out) {
  const text = stripAnsi(out);
  const pats = [
    /Tests:?\s+(\d+)\s+passed/i,                        // vitest · jest ("Tests: 3 passed")
    /Tests run:\s*(\d+)/i,                              // JUnit/surefire
    /(\d+)\s+tests?\s+(?:completed|passed|executed|run)/i, // gradle/junit 류 문장
    /^\s*=+.*?\b(\d+)\s+passed\b.*=+\s*$/mi,            // pytest "==== 3 passed in 0.1s ===="
    /^\s*tests?\s*[=:]\s*(\d+)\s*$/mi,                  // tests=12
    /^\s*(\d+)\s*$/m,                                   // 프로브가 직접 찍은 숫자 한 줄
  ];
  for (const re of pats) { const m = re.exec(text); if (m) return parseInt(m[1], 10); }
  return null;
}

/** 러너가 실패한 시험을 알리는 줄 - [정규식, 이름 묶음 번호]. 어댑터가 없는 러너(node:test · pytest · go test 등)도 이름을 남기게 한다 */
const FAIL_LINES = [
  /^\s*not ok \d+ - (.+?)\s*$/,                  // TAP (node:test --test-reporter=tap 등)
  /^\s*[✖✗×] (.+?)(?: \([\d.]+ ?m?s\))?\s*$/,     // node:test spec · vitest 의 실패 줄
  /^\s*FAIL\s+(\S.*?)\s*$/,                      // vitest · jest 의 파일 줄
  /^(\S.* > .+?) FAILED\s*$/,                    // gradle: Class > method FAILED
  /^FAILED (\S+)/,                               // pytest 요약
  /^--- FAIL: (\S+)/,                            // go test
];
const TAP_SKIP = /#\s*(?:TODO|SKIP)\b/i;
const TAP_LOCATION = /^\s*location: '(.+?):(\d+):\d+'\s*$/;
const TEST_FILE = /^(\S+\.(?:test|spec)\.[cm]?[jt]sx?)\b/;

/**
 * 러너 출력 **전체**(로그로 자르기 전)에서 실패한 시험 이름을 뽑는다. 판정에는 쓰지 않는다(판정은 종료 코드다) - 실패 이름을 알려 줄 뿐이다.
 * 긴 출력은 로그에 앞뒤만 남는데, 실패 줄은 가운데에 찍힌다(TAP 은 끝에 실패 요약이 없다). 그래서 자르기 전에 읽는다.
 * @returns {{tests:number, names:string[], files:string[]}|null} tests = 서로 다른 실패 줄 수 · names 는 max 개까지 · files = 실패한 시험 파일(알 수 있을 때)
 */
export function failedFromOutput(out, { max = 30, cwd = null } = {}) {
  const lines = stripAnsi(out).split('\n');
  const seen = new Map(); // 이름 → 파일:줄(없으면 null)
  const files = new Set();
  const BS = String.fromCharCode(92); // 역슬래시 - TAP 은 Windows 경로의 역슬래시를 둘씩 찍는다
  const slash = p => (String(p).includes(BS) ? String(p).split(BS).filter(Boolean).join('/') : String(p));
  const base = cwd ? slash(cwd).replace(/\/+$/, '') + '/' : null;
  const relOf = p => { const f = slash(p); return base && f.toLowerCase().startsWith(base.toLowerCase()) ? f.slice(base.length) : f; };
  for (let i = 0; i < lines.length; i++) {
    let name = null;
    for (const re of FAIL_LINES) { const m = re.exec(lines[i]); if (m) { name = m[1].trim(); break; } }
    if (!name || TAP_SKIP.test(lines[i])) continue;
    let where = null;
    // TAP: 실패 줄 바로 아래 YAML 블록의 location 이 그 시험의 파일이다
    for (let k = i + 1; k < Math.min(i + 8, lines.length); k++) {
      const loc = TAP_LOCATION.exec(lines[k]);
      if (loc) { const f = relOf(loc[1]); where = `${f}:${loc[2]}`; files.add(f); break; }
    }
    const tf = TEST_FILE.exec(name); // vitest · jest: 이름 첫머리가 파일 경로
    if (tf) files.add(tf[1]);
    if (!seen.has(name) || (where && !seen.get(name))) seen.set(name, where);
  }
  if (!seen.size) return null;
  return { tests: seen.size, names: [...seen].slice(0, max).map(([n, w]) => (w ? `${n} [${w}]` : n).slice(0, 300)), files: [...files].slice(0, max) };
}
