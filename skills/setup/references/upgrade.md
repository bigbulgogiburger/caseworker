# v2 → v3 → caseworker 매핑표

`--upgrade` 흐름(SKILL.md §6)이 참조하는 이관 대상 목록이다. **삭제가 아니라 이동** — 사용자가 되돌아볼 수 있게 `runtime/archive/v2/` 에 보존한다. jira-harness(v3) 에서 오는 경로는 §6b 와 아래 마지막 표.

## 자동 이관(코드가 이동) — `--apply` 시 `setup.mjs` 가 처리

| v2 | v3 |
|----|----|
| `settings.local.json` 의 훅 3종(PreToolUse 개별 등록 등) | 플러그인 훅 1개 — `hooks/hooks.json` → `commit-gate.mjs` |
| 환경변수 `HARNESS_MODE` | `harness.json.mode`(`auto`/`suggest`/`off`) |
| `runtime/sprint-contract*` | `runtime/archive/v2/sprint-contract*` |
| `runtime/workflow-state*.json` | `runtime/archive/v2/workflow-state*.json` |
| `runtime/aggregate-verdict*.md` | `runtime/archive/v2/aggregate-verdict*.md` |
| `runtime/changed-files.txt` | `runtime/archive/v2/changed-files.txt` |
| `phases/`(컴파일된 step 시퀀스) | `runtime/archive/v2/phases/` |
| `scripts/*-execute.py`(러너) | `runtime/archive/v2/scripts-execute-py/` |

## 사용자 판단 대상(목록만 표시, 이동 안 함) — 사용자 스코프 v2 스킬

| v2 스킬 | v3 대응 |
|---------|--------|
| `harness-setup` | 본 스킬(`caseworker:setup`) |
| `harness-workflow` | `caseworker:issue` (전 단계를 라우팅) |
| `harness-plan` | `caseworker:issue` plan 단계(`workflows/plan.js`) |
| `harness-review` | `caseworker:issue` verify 단계(`workflows/verify.js` + `codex-review.sh`) |
| `harness-gate` | `caseworker:issue` gate 단계(`scripts/gate.mjs`) |
| `jira-plan` | `caseworker:issue` plan 단계 |
| `jira-execute` | `caseworker:issue` implement 단계 |
| `jira-complete` | `caseworker:issue` complete 단계(`scripts/issue-complete.mjs`) |
| `jira-compile` | v3 미채택 — 대형 이슈의 step 컴파일 개념은 `workflows/*.js` 의 args 로 흡수. 계속 쓰려면 사용자 스코프에 남긴다 |
| `jira-ingest` | `caseworker:issue` wiki 단계(`scripts/wiki-row.mjs`) 또는 `caseworker:kb-ingest`(KEY 없는 소스) |
| `wiki-lint` | 스킬이 아니라 `scripts/wiki-lint.mjs` — `issue-complete.mjs` 가 complete 단계에서 직접 호출 |
| `llm-wiki` | `caseworker:kb-ingest` |

이 표에 없는 v2 스킬(프로젝트 고유로 얹었던 것 등)이 감지되면 `warnings` 에 이름만 나열한다 — 매핑을 추측해 지어내지 않는다.

## jira-harness(v3) → caseworker — 손으로 3줄

**자동 변환 명령은 없다.** `setup.mjs upgrade` 는 v2 잔재만 다룬다. 아래는 사람이 직접 하는 목록이고, 1번을 안 해도 동작한다.

| jira-harness (v3) | caseworker | 누가 |
|-------------------|-----------|------|
| `harness.json` `version: 3` + `jira: {project, start_transition, done_transition, comment_lang}` | 그대로 둬도 동작 — 로더가 `tracker: "jira"` + `trackers.jira` 로 읽는다. 정리하려면 `version: 4` · `tracker: "jira"` · 블록을 `trackers.jira` 로 이동(키 이름 동일) | 사람(선택) |
| 트래커 = Jira 고정 | 트래커 = 어댑터(`trackers/<name>/adapter.mjs`) — 기본 `local`(파일, 의존성 0) · `jira` 는 router 어댑터 하나. 바꾸려면 SKILL.md §1b | 사람(선택) |
| `.claude/settings.json` `enabledPlugins` 의 `jira-harness` | 끄고 `caseworker` 를 켠다 — **둘을 같이 켜면 PreToolUse 훅이 둘 다 발화해 같은 커밋을 이중 판정한다** | 사람(필수) |
| `.claude/runtime/issues/<slug>.json`·`runtime/` 전부 | **무변경** — 같은 경로·같은 스키마. 옮기지도 지우지도 않는다 | — |
| `stacks.<name>.dod_tests`(DoD `tests` 항목의 러너 어댑터) | 그대로 받는다 — 정식 자리는 `stacks.<name>.related.adapter`(+`run`·`reports`). 둘 다 있으면 `related` 가 먼저다 | 사람(선택) |
| 하위이슈 확장(`subtasks.match` · `issue-subtasks.mjs` · `issue-start --group`) | 들여오지 않았다 — 트래커 응답 모양에 묶인 기능이라 코어 밖이다. `--group` 은 알 수 없는 옵션(exit 2)으로 거부된다. 하위 이슈는 키로 직접 준다(local 은 `HX-a3f8.1`) | 사람 |
| `/jira-harness:issue`·`/jira-harness:setup` · stderr `[jira-harness] …` · `JIRA_HARNESS_*` 환경변수 | `/caseworker:issue`·`/caseworker:setup` · `[caseworker] …` · `CASEWORKER_*` | 플러그인 |

전환 직후의 **같은 세션**에서는 훅도 스킬 이름도 새 플러그인 것이 안 잡힌다 — 새 세션에서 §4 주입을 다시 돌려 실효를 확인한다.

## 문서 갱신 안내(편집은 사용자 승인 후)

- 프로젝트 `CLAUDE.md` 의 `## Harness Engineering` 절 — v2 훅 개수·모델 티어링 서술을 위 표 기준으로 갱신
- `harness-integration.md` 류 연동 문서 — v2 스크립트 경로가 남아 있으면 위 표의 v3 경로로 교체
- 갱신 문구를 이 스킬이 대신 커밋하지 않는다 — 다음 `/caseworker:issue` 호출에서 문서 변경이 게이트를 막지 않도록, `docs_only_paths` 커밋으로 별도 처리하는 편이 안전하다
