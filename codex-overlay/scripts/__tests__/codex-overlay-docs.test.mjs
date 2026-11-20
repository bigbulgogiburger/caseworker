// Codex 판 생성물 안에서 돈다(build-codex.mjs 가 이 파일을 plugins/<name>/scripts/__tests__/ 에 덮는다).
// 오버레이 문서는 치환 없이 그대로 복사되므로, Claude 전용 표기나 지운 문서·걷어낸 기능을 가리키는 줄이
// 남아 있어도 빌드의 치환 규칙이 잡아 주지 않는다 — 그 사각지대를 여기서 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const plugin = fileURLToPath(new URL('../../', import.meta.url));
const issueDir = join(plugin, 'skills', 'issue');
const OVERLAY_DOCS = [
  'skills/issue/SKILL.md',
  'skills/issue/references/stages-front.md',
  'skills/issue/references/stages-back.md',
  'skills/grilling/SKILL.md',
];

/** md 텍스트의 상대 링크 대상 — 코드 블록·인라인 코드 안은 링크가 아니다 */
function relativeLinks(text) {
  const plain = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  return [...plain.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1].split('#')[0]).filter((t) => t && !/^[a-z][a-z0-9+.-]*:/i.test(t));
}

test('issue 스킬은 stages-front.md · stages-back.md 로 나뉘고 stages.md 는 없다', () => {
  assert.equal(existsSync(join(issueDir, 'references', 'stages-front.md')), true);
  assert.equal(existsSync(join(issueDir, 'references', 'stages-back.md')), true);
  assert.equal(existsSync(join(issueDir, 'references', 'stages.md')), false);
});

test('issue 스킬 문서의 상대 링크가 전부 실재한다', () => {
  const broken = [];
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.md')) for (const t of relativeLinks(readFileSync(p, 'utf8'))) if (!existsSync(join(dirname(p), t))) broken.push(`${p.slice(plugin.length)} → ${t}`);
    }
  };
  walk(issueDir);
  assert.deepEqual(broken, []);
});

test('오버레이 문서에 Claude 전용 호출·지운 문서·걷어낸 하위이슈 확장이 없다', () => {
  const bad = /\/caseworker:|AskUserQuestion|Workflow\(|workflows\/(?:recon|plan|implement|verify)\.js|verify\.js|(?<![-\w])stages\.md|issue-subtasks|subtasks\.match|--group\b|`subtasks`|하위이슈/;
  const hits = [];
  for (const rel of OVERLAY_DOCS) {
    readFileSync(join(plugin, rel), 'utf8').split(/\r?\n/).forEach((l, i) => { if (bad.test(l)) hits.push(`${rel}:${i + 1}`); });
  }
  assert.deepEqual(hits, []);
});

test('spawn_agent 구현 레인 프롬프트 규칙이 held_out DoD 의 명령·선택을 빼라고 말한다', () => {
  const front = readFileSync(join(issueDir, 'references', 'stages-front.md'), 'utf8');
  const lane = front.split(/\r?\n/).filter((l) => l.startsWith('  - ② '));
  assert.equal(lane.length, 1, 'stages-front §implement 의 ② spawn_agent 레인 줄이 하나여야 한다');
  assert.match(lane[0], /`held_out` 항목은 id 와 「있다」는 사실만 — probe 명령·tests 선택은 넣지 않는다/);
});
