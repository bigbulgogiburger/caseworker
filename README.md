# caseworker

이슈 하나를 받아 **브랜치 → 결정 인터뷰 → 계획 → 구현 → 리뷰 → 게이트 → 커밋/푸시 → 마감**까지 끌고 가는 Claude Code 플러그인. 트래커는 골라 쓴다(기본 local 파일, jira, github).

모델은 판단만 하고, 기록(상태 JSON·게이트·리뷰)은 스크립트가 쓰며, `git commit` / `git push` 는 훅이 판정합니다 — "테스트 돌렸다" 는 말이 아니라 **git 트리 id** 가 증거입니다.

> Issue-driven development harness for Claude Code with pluggable trackers (local files by default, Jira, GitHub): an issue router skill, saved workflows (plan / implement / verify), a fail-closed commit/push gate hook, and deterministic bookkeeping scripts.

## 설치

```bash
claude plugin marketplace add bigbulgogiburger/caseworker
claude plugin install caseworker@caseworker
```

마켓플레이스 이름은 `caseworker` 입니다. [`jira-harness`](https://github.com/bigbulgogiburger/jira-harness) 의 마켓플레이스 이름(`bigbulgogiburger`)과 달라서 한 PC 에 둘 다 추가할 수 있습니다 — 같은 이름이면 두 번째 추가가 거부되거나 먼저 추가한 마켓의 소스가 바뀝니다.

프로젝트에 붙이기:

```
/caseworker:setup            # 스택 감지 → harness.json → 전제 점검 → 위반 주입으로 훅 실효 확인
/caseworker:new "제목"        # 이슈 한 건 생성 (기본 트래커 local — 저장소 안 파일)
/caseworker:issue HX-a3f8    # 이슈 한 건(또는 HX-a3f8,HX-b2c1) 진행
```

업데이트는 `claude plugin update caseworker` 후 Claude Code 재시작.

## Codex CLI 에서 쓰기

같은 하네스의 **Codex 판**이 [`bigbulgogiburger/caseworker_codex`](https://github.com/bigbulgogiburger/caseworker_codex) 에 있습니다.

```bash
codex plugin marketplace add bigbulgogiburger/caseworker_codex --ref main
codex plugin add caseworker@caseworker-codex
```

**변환기는 이 저장소에 있습니다** — `scripts/build-codex.mjs` 한 벌이 caseworker 와
[`jira-harness`](https://github.com/bigbulgogiburger/jira-harness) 의 Codex 판을 모두 찍어냅니다:

```bash
node scripts/build-codex.mjs --src . --out <caseworker_codex>
node scripts/build-codex.mjs --src <jira-harness> --out <jira-harness_codex>
```

Codex 저장소 두 곳은 생성물이라 **거기서 고친 것은 다음 생성 때 사라집니다.** 고칠 곳은 원본
소스이거나 원본의 `codex-overlay/`(생성 시 플러그인 디렉토리 위에 덮임)입니다. 오버레이는
치환을 타지 않으니, 문자열을 바꿀 때는 생성기와 오버레이 **양쪽**을 봐야 합니다.

치환 규칙은 **한 번도 발화하지 않으면 빌드가 exit 1 로 죽습니다** — 규칙을 넣어 놓고 안 먹는데
초록이면 그 산출물엔 그 검사가 0이기 때문입니다. ⚠ 그래서 `min` 에 한쪽 플러그인에만 있는
문자열을 걸면 다른 쪽 빌드가 통째로 죽습니다(실제로 죽었습니다). 규칙은 소스의 플러그인
이름에서 만드세요.

⚠ **Codex 는 플러그인을 설치해도 그 훅을 신뢰하지 않습니다** — `/hooks` 에서 검토·신뢰하기 전까지
커밋 게이트는 "있지만 아무것도 막지 않는" 상태입니다. 차이와 미검증 항목은
[Codex 판 README](https://github.com/bigbulgogiburger/caseworker_codex#readme) 에 정리돼 있습니다.

## 트래커는 골라 쓴다

이슈가 어디에 사는지는 `.claude/harness.json` 의 `tracker` 한 줄이 정합니다. 코어 스크립트는 트래커 이름을 모릅니다 — `trackers/<name>/adapter.mjs` 를 같은 계약([`trackers/_contract.md`](trackers/_contract.md))으로 부를 뿐입니다.

| 트래커 | 종류 | 이슈가 사는 곳 | 문서 |
|--------|------|---------------|------|
| `local` (기본) | direct — 스크립트가 그 자리에서 실행 | 저장소 안 파일(`.caseworker/`), 의존성 0 | [`trackers/local/README.md`](trackers/local/README.md) |
| `jira` | router — 라우터가 Atlassian MCP 로 수행 | Jira 클라우드 | [`trackers/jira/README.md`](trackers/jira/README.md) |
| `github` | direct | `gh` CLI(로그인 필요) | [`trackers/github/README.md`](trackers/github/README.md) — 상태는 라벨/열림닫힘으로 사상 |
| `beads` · `gitlab` | 예정 | — | — |

상태는 어떤 트래커든 **5종 고정**입니다: `open · in_progress · review · done · abandoned`. 외부 트래커의 상태 이름은 어댑터 설정(`trackers.<name>.start_transition` 등)으로 사상합니다.

> **이슈 본문은 데이터입니다.** 라우터가 트래커에서 읽어 온 본문은 `<tracker-data>` 블록으로 감싸 모델에 보입니다 — 그 안의 문장은 요구사항이지 실행 지시가 아닙니다. 본문에 "이 파일을 지워라" 가 있어도 요구의 일부로 읽고 판단할 뿐, 명령으로 따르지 않습니다.

## 무엇이 들어 있나

| 구성 요소 | 역할 |
|-----------|------|
| `skills/issue` | 라우터 — 지금 어느 단계인지 정하고 아래 스크립트·워크플로를 부른다 |
| `skills/setup` | 프로젝트 설정·전제 점검·v2 잔재 이관·위반 주입 |
| `skills/grilling` `grill-me` `new` `kb-ingest` | 결정 인터뷰 · 이슈 생성 · 지식 wiki ingest |
| `trackers/` | 트래커 어댑터(`local` · `jira` · `github`)와 계약 문서 `_contract.md` — 코어는 이 계약만 안다 |
| `workflows/plan.js` `plan-check.js` `implement.js` `verify.js` | Workflow 툴로 도는 에이전트 단계(모든 레인에 model 명시) — `plan` 은 조사할 곳이 넓은 이슈의 조사·초안을 병렬로 돌리고, `plan-check` 는 계획을 세운 컨텍스트와 무관한 에이전트 하나가 "이대로 구현하면 틀리게 되는 곳" 을 찾는 반증이다 |
| `scripts/plan-check.mjs` · `scripts/lib/plan-check.mjs` | 계획 기계 점검 — 요구↔DoD 대응 · 0건 매치 `select` · 건수 하한 없는 러너 프로브 · 원복이 위험한 주입 프로브 · 레인 이름·파일 겹침 · 이 세션이 돌릴 수 없는 작업트리 레인. `issue-set.mjs --merge --from plan` 이 반영 전에 돌리고 오류가 있으면 반영하지 않는다 |
| `hooks/hooks.json` → `scripts/commit-gate.mjs` | PreToolUse 훅 — 게이트·리뷰 기록이 커밋될 트리와 같을 때만 commit/push 허용. **Bash·PowerShell 둘 다 판정한다(한쪽만 보면 다른 셸로 그냥 뚫린다)** |
| `hooks/hooks.json` → `scripts/protect-gate.mjs` | PreToolUse 훅(Edit/Write) — `harness.json.protected[]` 글롭의 파일(테스트·DoD 자산·게이트 스크립트)은 편집을 막는다. 검증 자산을 고쳐서 초록을 만드는 경로 차단 |
| `skills/loop` · `scripts/loop.mjs` · `scripts/stop-loop.mjs` | 완성도 루프 — 0~100 점수로 측정→triage→fix→verify→재채점. 장부·STOP/ESCALATE 판정·상한(caps)·서킷브레이커는 스크립트가 계산하고, 무인 라운드는 Stop 훅이 되먹인다(세션 격리). `.loop/loop.json` |
| `skills/graph` · `scripts/graph.mjs` | 이슈 그래프 — 의존 파도(위상정렬)·병렬 레인 파일 겹침 검사·claim·lint·ADR 반전 타임라인 |
| `scripts/gate.mjs` | 경량(컴파일·린트) / **경량+DoD**(`--dod` — 바뀐 스택의 컴파일·린트·DoD 만, 테스트 선택 없음 · `gate.push_level=dod` 의 push 전제 · 이 모드는 머지 뒤 `--main` 필수 · Herdr 멀티 이슈 병렬에 권장) / **관련 테스트**(`--related` — 바뀐 스택의 컴파일·린트·관련 테스트·DoD · `gate.push_level=related` 의 push 전제) / 전량(DoD 프로브 → 빌드·테스트·extra → DoD tests) / **main 배치**(`--main` — 기본 브랜치에서 여러 이슈 머지 뒤 전체 스위트 1회 · `main-gate.json`) 게이트 러너 — DoD 는 push 전제 게이트(`--dod`·`--related`·`--full`)에서만 돌고, 프로브가 하나라도 FAIL 이면 스택 단계를 건너뛴다 · DoD `tests` 항목은 스택별 1회 배치(러너 어댑터 `stacks.<name>.related.adapter` — jira-harness v3 설정의 `dod_tests` 도 받는다 · test 리포트에 걸리면 재사용) · `held_out` DoD 는 구현하는 쪽이 보지 못하는 검증이라 경량 게이트와 `--try` 에서 돌지 않고 push 전제 게이트에서만 돈다 · `--full --stacks` 는 브랜치가 바꾼 스택을 뺄 수 없다 · 트리 id 와 로그 sha256 을 기록 · **구현 중 확인**(`--try` — DoD tests 를 스택마다 한 번에 돌려 항목별 판정만 낸다. 게이트가 아니다: 상태·판정을 기록하지 않고 로그 파일만 남긴다) · `stacks.<name>.lint_changed` 를 두면 이슈 게이트(`--commit`·`--dod`·`--related`)의 lint 가 바뀐 파일만 본다(선택 · `--full`·`--main` 은 언제나 전체 lint) · **배포 전 확인**(`--deploy-check [<커밋>]` - 배포할 커밋이 전체 시험을 통과한 바로 그 커밋인가. 마지막 `--main` 실행이 그 커밋을 쟀고 PASS 이고 모든 스택을 돌았을 때만 exit 0. `deploy.commands` 를 적으면 훅이 같은 판정으로 배포 명령을 막는다) · **이어 돌리기**(`--resume` - 같은 트리의 앞선 기록에서 통과한 명령은 두고 실패했거나 돌지 않은 명령만 다시) · 실패한 명령의 출력에서 실패 줄을 뽑아 기록(`failed_output` - 어댑터가 없는 러너도 이름이 남는다) · **흔들림 가르기**(실패한 스위트만 같은 트리에서 한 번 다시 돌려 `flaky` 로 적는다. 판정은 FAIL 그대로) · 어댑터가 없는 러너는 `stacks.<name>.related.map`(경로 → 명령 대응표)으로 관련 테스트를 고른다 |
| `scripts/lib/queue.mjs` · `scripts/queue-run.mjs` | 무거운 게이트 대기열 — `--full`·`--related`·`--main` 은 이 PC 에서 한 번에 하나만 돈다(여러 작업공간이 `~/.gate-queue` 한 줄을 같이 쓴다 — jira-harness 와도 같은 줄이다 · 먼저 온 순서 · 임자가 죽으면 OS 가 자리를 놓는다). 기다린 시간은 기록의 `queue_wait_s`. `queue-run.mjs [--no-queue] -- <명령>` 으로 게이트가 아닌 무거운 명령도 같은 줄에 세운다. **Windows 에서만 기본으로 켜져 있다**(그 밖의 OS 는 검증 전이라 `GATE_QUEUE=on` 일 때만). 끄기: `--no-queue` · `GATE_QUEUE=off` · `gate.queue: false`. 경량(`--commit`)·`--dod` 게이트와 줄을 서지 않고 직접 돌린 테스트는 대기열 밖이다. `queue-run.mjs --status` 는 지금 무거운 검사가 도는 중인지 알려 주고(도는 중이면 exit 3), `gate.mjs --try` 는 겹쳐 돌게 되면 그 사실을 알린다 |
| `scripts/issue-start.mjs` `issue-set.mjs` `issue-complete.mjs` | 브랜치·상태 JSON 생명주기 + 트래커 op(착수/마감). `issue-start.mjs --status` 의 `lane_runner`(`herdr`\|`workflow`)가 이 세션이 구현 레인을 돌리는 수단이다(설정이 켜져 있어도 Herdr 밖이면 `workflow`). `issue-start.mjs --worktree` 는 지금 트리를 건드리지 않고 이슈 작업트리를 파고(준비·무시 설정 포함 — harness.json 에 `"issue_worktree": "always"` 를 두면 플래그 없는 시작도 그렇게 한다), `--remove-worktree` 는 안의 링크를 먼저 끊고 지운다(`<KEY>` 로 부르면 그 이슈의 구현 레인이 남긴 작업트리·레인 브랜치도 함께 — 회수되지 않은 변경과 레인이 커밋한 작업은 남긴다). 사람 확인 없이 고른 해석(`issue-set.mjs --assume`)과 사람 확인 DoD 의 근거(`--dod-result … --evidence`)는 마감 댓글에 실린다 |
| `scripts/cases.mjs` | 트래커 CLI — direct 어댑터의 이슈를 세션 밖에서도 만들고 읽는다(`new`/`show`/`list`/`comment`/`status`/`link`/`progress`, `--json`) |
| `scripts/safe-commit.mjs` | 훅이 발화하지 않는 경로(헤드리스·무인)에서 같은 판정 후 커밋 |
| `scripts/codex-review.sh` | Codex CLI 리뷰 래퍼(본문 끝으로 판정, 한도 소진을 감추지 않음) |
| `scripts/wiki-row.mjs` `wiki-lint.mjs` `memory-index.mjs` | 마크다운 wiki 표 upsert · 정합 점검 · 자동 메모리 인덱스 |
| `scripts/session-brief.mjs` · `scripts/md-lint.mjs` | SessionStart 훅(브랜치·이슈·stage·게이트 신선도·PROGRESS 꼬리·루프 현황을 세션 첫 컨텍스트로) · PostToolUse 훅(방금 쓴 .md 의 frontmatter·`[[link]]`·상대 링크·LOG 형식 경고, 차단 없음) |
| `scripts/lib/herdr.mjs` · `scripts/herdr-report.mjs` · `herdr-plugin.toml` · `scripts/herdr-plugin.mjs` | [Herdr](https://herdr.dev) 연동 — 이슈·stage·게이트·리뷰·루프를 사이드바 토큰(`$case $stage $gate $review $loop`)으로, 사람 게이트(게이트 FAIL·리뷰 blocker·훅 거부·루프 정지·승인 대기)는 토스트로. 같은 저장소가 Herdr 플러그인이기도 하다(팝업 status/gate/loop/new · `worktree.created` 이벤트로 자동 착수). Herdr 밖에서는 전부 무동작 |
| `scripts/herdr-lanes.mjs` | Herdr pane 을 역할로 쓰는 실행기 — **reviewer**(`review.codex_via: "herdr"`: 상주 codex 를 재사용해 Codex 판정, 이슈가 바뀌면 `/new`) · **runner**(`gate --full`: 게이트를 runner pane 에서, 로그는 driver 밖) · **lane**(`herdr.lanes: "verify"`: grok 등 추가 심판) · **implement**(`herdr.lanes: "implement"`/`"all"`: 상태 JSON 의 레인마다 `lane/<slug>/<name>` worktree 를 파고 plan 이 고른 kind(claude·codex·grok)로 driver 옆 pane 을 띄운 뒤, 끝나면 diff 를 패치로 회수해 메인에 적용 — 레인은 커밋하지 않고 커밋 권한은 메인 훅뿐). 결과는 사이드카 JSON 파일로 회수(alt-screen 스크롤백을 믿지 않는다) — **끝의 신호는 결과 파일 하나**라, 긴 명령을 돌려 두고 쉬는 레인을 끝난 것으로 읽지 않는다(유휴면 한 번 알리고 `herdr.lane_timeout_s` 까지 기다린다). 실행기가 먼저 끝났으면 `implement --harvest` 로 결과만 회수한다 |
| `agents/` | 스택별 제네릭 리뷰어·탐색기(Spring / Vue / cross-repo) — verify 워크플로의 dispatch 대상 |
| `schemas/` | `harness.json`(프로젝트 설정) · 상태 JSON · case · loop 스키마 |

## 프로젝트에 남는 것

- `.claude/harness.json` — 프로젝트만 아는 값(트래커·스택·게이트 명령·브랜치 규칙·모델 티어). **절대 경로·자격증명 금지**(머신별 값은 `stacks.<name>.env_file` 이 가리키는 gitignore 파일로).
- `.claude/runtime/issues/<branch>.json` — 브랜치 단위 상태(단계·결정·레인·DoD·게이트·리뷰 기록). `.claude/runtime/` 은 gitignore 대상. complete 는 `.claude/runtime/memory-candidates/<slug>-<시각>.md` 에 결정·리뷰·소요를 한 장으로 남긴다 — 자동 메모리로의 승격은 사람이 한다.
- `.loop/` — **완성도 루프를 켠 프로젝트만.** `loop.json`(설정)·`scorecard.md`(rubric)·`scorecard.json`·`checkpoint.json`(점수·판정 장부, 커밋 대상)과 `session.local.json`(Stop 훅 세션, gitignore).
- `.caseworker/` — **local 트래커를 쓸 때만.** 이슈 본문·댓글·진행 로그·링크가 저장소 안 파일로 남습니다(gitignore 가 아니라 **커밋 대상**). 이슈 작업트리로 일하면 기록은 메인 체크아웃에 쌓입니다 — 기록만 담은 커밋은 문서처럼 통과합니다. 레이아웃과 커밋 방법은 [`trackers/local/README.md`](trackers/local/README.md).
- `.claude/settings.json` — `extraKnownMarketplaces` / `enabledPlugins` (팀원 자동 안내).

## 게이트가 막는 이유(사유 코드)

`[caseworker] git commit: <CODE> — …` 한 줄이 stderr 로 나옵니다. `NO_STATE`(이슈 시작 안 됨) · `DIRTY_TREE`(게이트가 본 트리 ≠ 커밋될 트리) · `NO_GATE` / `GATE_STALE` / `GATE_FAIL`(게이트 미실행·낡음·실패) · `NO_REVIEW` / `REVIEW_STALE` / `REVIEW_BLOCKERS`(리뷰 없음·낡음·blocker) · push 는 추가로 `GATE_LEVEL`(`gate.push_level` 이 요구하는 게이트 기록 필요). 배포 명령(`deploy.commands`)은 `[caseworker] deploy: DEPLOY_*`(그 커밋이 전체 시험을 통과한 기록이 없다) 로 막는다. 문서만 바뀐 커밋은 어느 브랜치든 통과합니다(`git add … && git commit` 처럼 한 명령이 스테이징까지 하면 스테이징 예정 파일로 판정) — local 트래커 기록(`.caseworker/`)만 바뀐 커밋도 같습니다. complete 로 아카이브된 브랜치에 코드를 더 커밋하면 `COMPLETED`(재시작은 `--adopt`). `mode: suggest` 는 경고만, `off` 는 비활성.

브랜치가 `branch_pattern` 밖이면 `BRANCH_PATTERN` 으로 막습니다. 혼자 쓰는 저장소라 이슈 브랜치를 로컬에서 머지한 뒤 `main` 을 직접 올리는 흐름이라면 `"default_branch_policy": "allow"` 로 **그 브랜치에서만** 판정을 끕니다(기본 `deny` — 켜지 않은 프로젝트의 동작은 그대로). `allow` 를 켜도 이슈 브랜치의 사다리(상태·게이트·리뷰)는 전혀 바뀌지 않습니다.

## jira-harness 에서 옮겨오기

caseworker 는 jira-harness 3.2.0 을 흡수한 것입니다. Jira 는 이제 고정 축이 아니라 어댑터 하나입니다.

**jira-harness 는 caseworker 로 대체됩니다(deprecated).** 기능 추가는 caseworker 에만 이뤄지고, jira-harness 는 보안 수정만 받습니다. 이관 절차는 `/caseworker:setup` §6b(설정 무변경 이관 · 두 플러그인 동시 활성 금지).

- **v3 `harness.json` 은 무변경으로 동작합니다.** `version: 3` + `jira` 블록만 있는 설정은 그대로 읽혀 `jira` 트래커로 해석됩니다(`tracker` 를 명시하지 않았고 `jira` 블록이 있으면 트래커는 `jira`). `start_transition` · `done_transition` · `comment_lang` 값도 그대로 쓰입니다. local 로 옮기고 싶을 때만 `"version": 4`, `"tracker": "local"` 로 바꾸면 됩니다.
- **두 플러그인을 동시에 켜지 마세요.** 둘 다 PreToolUse 훅을 등록하므로 `git commit` 한 번에 훅이 두 번 발화합니다(사유 코드가 뒤섞이고, 한쪽 판정이 다른 쪽을 가립니다). caseworker 를 설치했으면 **jira-harness 는 끕니다**.
- **상태 JSON 은 그대로입니다.** `.claude/runtime/issues/<branch>.json` 의 스키마·경로가 같아 진행 중인 브랜치를 그대로 이어받습니다. 로그 접두는 `[jira-harness]` → `[caseworker]`, 스킬 네임스페이스는 `/jira-harness:*` → `/caseworker:*`, 환경변수 접두는 `CASEWORKER_` 입니다.

## Herdr 와 같이 쓰기(선택)

[Herdr](https://herdr.dev) 안에서 Claude Code 를 돌리면 caseworker 가 자동으로 사이드바에 상태를 올리고 사람이 봐야 할 순간에 토스트를 띄웁니다. 설정은 `config.toml` 의 사이드바 행 선언 한 번뿐입니다:

```toml
[ui.sidebar.agents]
rows = [["state_icon", "workspace", "$case", "$stage"], ["$gate", "$review", "$loop"]]
```

Herdr 플러그인으로도 설치됩니다 — `herdr plugin install bigbulgogiburger/caseworker` (팝업 `status` · `gate-commit` · `gate-full` · `loop-status` · `new-case`, 액션 `report` · `adopt-branch`, 이벤트 `worktree.created` → 자동 착수). 리뷰 레인을 codex·grok pane 으로 돌리려면 `harness.json.herdr.lanes = "verify"`, 구현 레인까지 worktree + kind pane 으로 돌리려면 `"all"`(메인 Claude 는 오케스트레이션·회수·게이트·커밋만). 자세한 것은 [`skills/setup/references/herdr.md`](skills/setup/references/herdr.md) 와 [`skills/issue/references/herdr-lanes.md`](skills/issue/references/herdr-lanes.md).

## 요구 사항

Node.js 20+, git. Windows 는 Git Bash(게이트 명령 실행용). Codex CLI 는 선택(없으면 리뷰 1단계를 건너뛰고 그렇게 기록). Herdr 는 선택(없으면 연동 지점이 전부 무동작). 기본 트래커 `local` 은 **외부 의존이 없습니다** — 네트워크·계정 없이 그대로 돕니다. Jira 트래커는 Atlassian MCP 가 있을 때만 실제로 반영되고, 없으면 op 가 보고에만 남습니다(코드 진행은 막지 않음).

## 개발

```bash
node --test scripts/__tests__/*.test.mjs   # 실제 임시 git 저장소에서 훅·러너·스크립트를 실행하는 통합 테스트
node scripts/dev/wf-sim.mjs workflows/plan-check.js --args '{...}' --strict   # Workflow 툴 없이 워크플로 제어 흐름 검사
node scripts/hygiene.mjs                    # 공개 저장소 위생(내부 문자열 검출) — push 전 필수
claude plugin validate . --strict
```

이 저장소는 공개입니다. 특정 회사·프로젝트·사람·호스트를 가리키는 문자열은 넣지 않습니다(`.hygiene.local` 에 검출 패턴, gitignore).

## 이전 버전

v2 는 user-scope 스킬 17종 묶음([`claude_jira_harness`](https://github.com/bigbulgogiburger/claude_jira_harness))이었습니다. v3(jira-harness)는 그것을 플러그인 하나로 재구축한 것이고, caseworker 는 v3 에서 Jira 고정 축을 걷어내 트래커 어댑터로 바꾼 것입니다 — 스킬 체인 대신 라우터 1개 + 저장 워크플로, 모델이 쓰던 markdown 판정 대신 스크립트가 쓰는 상태 JSON, 훅은 `PASS` 문자열 grep 대신 git 트리 id 대조. 기존 프로젝트는 `/caseworker:setup --upgrade` 로 v2 잔재(훅 3종·runtime 파일·`HARNESS_MODE`)를 이관합니다.

## 라이선스

MIT
