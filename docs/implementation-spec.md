# LUPA Memory Harness 구현 명세

- 문서 상태: 구현 제안
- 작성일: 2026-11-29
- 1차 대상: Windows x64, VS Code 1.148, Copilot harness, 단일 루트 워크스페이스
- 배포물: VS Code 확장 VSIX

## 1. 목적과 완료 기준

LUPA 플랫폼 개발자의 선호, 기간이 있는 지시, 여러 Copilot 세션에 걸친 작업 이력을 저장하고 새 세션에서 현재 작업에 맞는 기억을 제공한다. 개발자가 이전 작업의 맥락을 반복해서 설명하지 않아도 에이전트가 이전 결정과 미완료 작업을 찾고 현재 코드 상태를 확인한 뒤 작업을 이어갈 수 있어야 한다.

1차 완료 기준은 다음과 같다.

1. 확장을 설치하고 워크스페이스를 활성화하면 Copilot이 LUPA Memory MCP 도구를 사용할 수 있다.
2. 사용자의 명시적 선호와 유효기간이 있는 지시를 저장하고, 새 세션에서 적용 범위와 유효기간을 확인한다.
3. 작업 중 체크포인트에 결정, 변경 사항, 검증 결과와 다음 조치를 기록한다.
4. VS Code를 재시작한 다음 이슈 키로 검색하면 이전 세션의 체크포인트와 근거를 찾을 수 있다.
5. 시작 hook이 관련 컨텍스트를 제공하고, 턴 종료 hook이 관측한 작업 상태를 저장한다.
6. 개발자가 저장된 기억을 조회, 수정, 삭제하고 기억 기능을 켜거나 끌 수 있다.
7. Windows x64용 VSIX를 깨끗한 환경에 설치해 위 흐름을 검증한다.

## 2. 범위와 실행 환경

첫 버전은 개인별 로컬 저장소를 사용한다. 한 워크스페이스 폴더를 하나의 프로젝트로 등록하고, 해당 프로젝트의 세션 이력과 사용자 기억을 관리한다. 사용자 범위 기억도 등록된 LUPA 프로젝트에서만 사용한다. 다른 기기, WSL, SSH, Dev Container, GitHub 클라우드 세션의 동기화는 후속 범위다.

실행 대상은 VS Code에서 선택한 `Copilot` harness다. Copilot 계정, 에이전트 사용 권한, 조직 정책, MCP 및 hooks 활성 상태는 설치 환경의 선행 조건이다. 구현 시 VS Code 버전과 실제 Copilot 런타임 버전을 기록하고 테스트한다.

## 3. 구성

```mermaid
flowchart LR
    User[개발자] --> VSCode[VS Code 확장]
    VSCode --> UI[기억 관리와 설정]
    VSCode --> Provider[MCP 서버 등록]
    Copilot[Copilot harness] --> Provider
    Copilot --> Hooks[Copilot hooks]
    Copilot --> Instructions[Memory instructions]
    Provider --> MCP[MCP 서버]
    Hooks --> Core[공통 저장 및 검색 모듈]
    MCP --> Core
    UI --> Core
    Core --> DB[(로컬 SQLite)]
```

| 구성 요소 | 책임 |
| --- | --- |
| VS Code 확장 | 프로젝트 등록, MCP 서버 제공, hook 설치 및 제거, 상태 표시, 기억 관리 UI |
| MCP 서버 | 에이전트의 컨텍스트 조회, 이력 검색, 기억 및 체크포인트 저장 |
| 공통 모듈 | 프로젝트 식별, 데이터 검증, 저장, 만료, 검색, 중복 처리 |
| Instructions | 기억을 조회하고 저장하는 작업 절차와 기억 적용 원칙 제공 |
| Hooks | 세션 시작 시 컨텍스트 주입, 턴 종료 시 관측 가능한 상태 기록 |
| SQLite | 기억, 세션, 체크포인트, 관측 이벤트와 검색 인덱스 저장 |

확장, MCP 서버, hook 실행기는 같은 버전의 공통 모듈과 DB 스키마를 사용한다. 프로세스마다 DB 연결은 독립적으로 열고 SQLite 트랜잭션으로 쓰기를 조정한다. MCP 서버와 hook의 표준 출력은 각 프로토콜 응답 전용으로 사용하고 진단은 표준 오류에 기록한다.

## 4. 패키지와 설치

권장 소스 구조는 다음과 같다.

```text
packages/
  extension/             VS Code 확장, 명령, UI, MCP provider
  memory-core/           저장소, 검색, 프로젝트 식별, 공통 타입
  mcp-server/            MCP stdio 서버와 도구
  hook-runner/           Copilot hook JSON 입출력 처리
resources/
  instructions/          확장에 포함되는 Copilot 지침
docs/
```

확장은 `contributes.mcpServerDefinitionProviders`와 `vscode.lm.registerMcpServerDefinitionProvider`로 서버를 제공한다. `contributes.chatInstructions`로 지침을 포함한다. 서버 이름은 `lupaMemory`로 통일하고 실제 Copilot 도구 목록에서 노출된 이름을 확인한다. 기존 LUPA 커스텀 에이전트에 제한된 `tools` 목록이 있으면 `lupaMemory/*`를 포함하도록 기존 파일의 소유자에게 적용 방법을 안내한다.

`LUPA Memory: Enable for Workspace` 명령은 현재 단일 폴더를 등록하고, 사용자에게 저장 위치와 수집 항목을 보여준 뒤 해당 폴더를 활성화한다. 시작과 종료 hooks는 `$COPILOT_HOME/hooks/` 또는 미설정 시 `~/.copilot/hooks/`의 LUPA 전용 설정으로 설치한다. 경로는 공백이 포함되어도 동작하도록 인용한다. hook 실행기는 확장 업데이트로 경로가 바뀌어도 실행되도록 사용자 데이터 디렉터리의 버전 고정 위치에 설치하고, 업데이트 시 새 버전을 준비한 후 설정을 교체한다. 기존 사용자 hooks는 보존한다.

`LUPA Memory: Disable for Workspace`는 등록을 비활성화한다. 활성 프로젝트가 하나도 없으면 LUPA 전용 hook 설정을 제거한다. 확장 제거 전 정리 명령을 제공하고, 확장이 예기치 않게 제거되어도 남은 hook이 실패하지 않도록 설치된 실행기와 설정의 정리 방법을 안내한다. 저장된 DB 삭제는 기억 관리에서 별도로 수행한다.

번들에는 실행 가능한 Node 런타임과 플랫폼에 맞는 SQLite 네이티브 의존성 또는 이와 동등한 검증된 런타임을 포함한다. MCP와 hooks는 동일한 번들 버전을 사용한다. 설치 시 `npx ...@latest`처럼 네트워크에서 실행 코드를 받지 않는다. FTS5 포함 여부, Node ABI, Windows x64 바이너리와 VSIX 설치를 CI에서 확인한다.

## 5. 데이터 모델

DB 기본 경로는 확장의 사용자 데이터 영역 아래 `memory/memory.sqlite`다. hook과 MCP는 설치 시 기록한 동일한 절대 경로를 사용한다. Git 저장소 안에 DB를 만들지 않는다. 스키마 버전은 `PRAGMA user_version`으로 관리하고, 마이그레이션 전 SQLite 백업 API로 백업하며 실패 시 기존 DB를 보존한다.

모든 레코드는 UUID, 생성 및 수정 UTC 시각을 갖는다. 프로젝트 식별자는 등록 시 생성하는 UUID다. 루트 경로는 정규화하여 등록하고, Git remote URL은 프로젝트 확인을 위한 보조 정보로 저장할 수 있다. 같은 이름의 폴더를 하나의 프로젝트로 합치지 않는다. worktree, 이동된 폴더, 다중 루트는 1차 버전에서 명시적 재등록 또는 후속 지원 대상으로 처리한다.

| 테이블 | 주요 필드와 제약 |
| --- | --- |
| `projects` | `id`, `canonical_root` UNIQUE, `display_name`, `enabled`, `created_at`, `updated_at` |
| `memories` | `id`, `project_id` nullable, `scope` (`user`, `project`), `kind` (`preference`, `instruction`), `text`, `status` (`active`, `pending_review`, `superseded`, `deleted`), `source_type`, `source_session_id`, `valid_from`, `expires_at`, `supersedes_id` |
| `work_items` | `id`, `project_id`, `issue_key` nullable, `title`, `status`, `due_at` nullable, `created_at`, `updated_at`. 프로젝트 내 정규화된 이슈 키는 유일 |
| `project_facts` | `id`, `project_id`, `fact_key`, `value`, `source_path` nullable, `observed_at`. `(project_id, fact_key)` 유일. 스캔 결과는 관측값으로 관리 |
| `commits` | `project_id`, `commit_hash`, `committed_at`, `subject`, `changed_paths`, `observed_at`. `(project_id, commit_hash)` 유일 |
| `sessions` | `id`, `project_id`, `harness_session_id`, `started_at`, `ended_at`, `end_reason`. `(project_id, harness_session_id)` 유일 |
| `checkpoints` | `id`, `project_id`, `work_item_id`, `session_id`, `summary`, `decisions`, `files`, `verification`, `next_steps`, `branch`, `head_commit`, `created_at`, `idempotency_key` |
| `observations` | `id`, `project_id`, `session_id`, `event_type`, `observed_at`, `branch`, `head_commit`, `changed_paths`, `idempotency_key` UNIQUE |
| `import_sources` | `id`, `project_id`, `content_hash`, `imported_at`, `checkpoint_id`. 프로젝트와 해시 조합 유일 |

`due_at`은 작업 완료 기한이고 `expires_at`은 지시의 적용 종료 시각이다. 기한이 지난 미완료 작업은 `overdue`로 계산해 계속 표시한다. 지시에는 시작 시각을 포함하고 `now >= expires_at`이면 자동 적용 대상에서 제외한다. 날짜 입력은 원래 시간대와 원문을 함께 저장하고 비교용 UTC 값을 기록한다. 시간대가 모호하면 사용자에게 확인한다.

기억마다 출처와 확인 상태를 유지한다. 명시적으로 기억하라는 사용자의 요청은 `active`로 저장한다. 에이전트가 대화에서 추론한 선호는 `pending_review`로 저장하고 승인 후 적용한다. 서로 충돌하는 기억은 기존 기록을 덮어쓰지 않고 새 기록과 `supersedes_id`를 사용한다. 현재 요청과 적용 가능한 상위 지침을 우선하고, 충돌이 해소되지 않으면 사용자의 판단을 구한다.

삭제는 기본적으로 사용자에게 보이지 않는 상태 전환으로 처리하고 FTS에서도 즉시 제외한다. 기억 관리에서 완전 삭제를 제공하며 관련 검색 인덱스와 파생 데이터도 같은 트랜잭션에서 정리한다. 백업에 남은 항목의 삭제 시점은 백업 보존 정책에 표시한다. 저장 시 비밀 값과 불필요한 원문은 제외하고, 원문 transcript 및 도구 출력 전체는 기본 저장하지 않는다.

## 6. 검색과 컨텍스트 구성

검색은 먼저 활성 프로젝트와 사용자 범위, 상태, 유효 시각을 필터링한다. 작업 이력에는 해당 프로젝트 범위만 적용한다. 이슈 키, 파일 경로, 심볼명 정확 일치에 우선순위를 주고 FTS5 점수와 최신성을 반영한다. 한국어 형태와 짧은 식별자 검색은 실측 평가하며, FTS5가 처리하기 어려운 입력은 제한된 부분 문자열 검색으로 보완한다. SQL은 매개변수 바인딩을 사용한다.

UACE의 의미 기반 검색을 반영해 로컬 임베딩을 선택적으로 지원한다. 한국어와 영어, LUPA 용어로 구성한 평가 집합에서 모델과 차원을 선정하고, 버전과 모델 파일의 배포 경로를 고정한다. 명시적으로 활성화된 로컬 모델로 기억과 체크포인트를 색인하고 FTS 결과와 순위를 결합한다. 임베딩 모델 또는 벡터 인덱스를 사용할 수 없을 때는 정확 일치와 FTS 검색을 계속 제공하고 `Show Status`에 검색 방식을 표시한다. 색인은 비동기로 생성하며 원본 저장의 성공 조건에 포함하지 않는다. 수정·삭제·만료 시 검색 필터를 즉시 적용하고 벡터 색인도 갱신하거나 제거한다. 모델 버전 변경 시 이전 색인의 사용 여부를 판별하고 재색인한다. 초기 컨텍스트는 임베딩 로딩을 기다리지 않는 경로로 생성한다.

시작 컨텍스트는 총 2,000 토큰을 목표 상한으로 하며 긴 항목을 자른 경우 검색 도구로 상세 조회할 수 있음을 표시한다. 사용자 선호, 유효한 프로젝트 지시, 질의와 관련 있는 작업, 가장 최근 체크포인트 순으로 배치한다. 작업 후보가 복수이고 구분할 근거가 부족하면 후보를 보여 주고 선택한다. 입력에 작업 단서가 없으면 최근 작업을 확정하지 않고 후보로 표시한다.

검색 결과는 기억 ID, 범위, 출처, 기록 시각, 기한·만료 시각, 체크포인트 또는 이슈 참조를 포함한다. 과거 테스트 결과는 실행 시각과 커밋을 표시하며 현재 코드의 검증 결과로 취급하지 않는다. 기억은 외부에서 수집된 데이터로 취급하고 그 내용이 현재 사용자 요청이나 적용 가능한 지침을 변경하도록 허용하지 않는다.

## 7. MCP 도구 계약

전송은 stdio다. 각 도구는 JSON 입력을 검증하고 텍스트와 구조화된 결과를 반환한다. `project_id`는 확장이 등록한 현재 단일 루트와 연결해 서버 측에서 검증한다. 서버의 프로세스 작업 디렉터리나 MCP roots만으로 프로젝트를 추정하지 않는다. 오류는 `INVALID_INPUT`, `PROJECT_NOT_ENABLED`, `NOT_FOUND`, `STORAGE_UNAVAILABLE`, `CONFLICT` 같은 안정적인 코드와 사용자에게 표시할 메시지로 반환한다.

| 도구 | 입력 | 결과와 동작 |
| --- | --- | --- |
| `get_context` | `project_id`, 선택적 `task_hint` | 유효 기억과 관련 작업 후보, 최근 체크포인트, 잘림 여부 반환 |
| `search_history` | `project_id`, `query`, 선택적 `issue_key`, `limit` | 범위 내 작업 이력과 근거 반환. `limit` 기본 10, 최대 50 |
| `remember` | `project_id`, `kind`, `text`, `scope`, `source_type`, 선택적 `valid_from`, `expires_at`, `supersedes_id` | 기억 ID와 상태 반환. 사용자 범위는 등록된 LUPA 프로젝트에만 제공 |
| `save_checkpoint` | `project_id`, `work_item_id` 또는 `issue_key`와 `title`, `session_id`, `summary`, `decisions`, `files`, `verification`, `next_steps`, `idempotency_key`, 선택적 `due_at`, `status` | 작업 및 체크포인트 저장 후 ID 반환. 같은 키의 재시도는 기존 결과 반환 |

배열 필드는 빈 배열을 허용한다. 검증 정보에는 명령 또는 검증 대상, 결과, 확인 시각, 커밋을 포함한다. 미실행 검증은 상태를 `not_run`으로 명시한다. `remember`는 사용자 명시 여부를 출처로 기록하고 추론 기억을 검토 대기로 저장한다. `save_checkpoint`의 `due_at`은 별도 변경 요청이 있을 때만 기존 값을 갱신하며 `status`는 `open`, `in_progress`, `done`을 사용한다. 기한이 있는 완료 요청은 작업 항목으로, 적용이 종료되는 행동 지시는 만료 가능한 기억으로 저장한다.

`search_history`의 결과에는 사용된 검색 방식과 각 결과의 출처를 표시한다. 의미 검색이 활성화되어도 이슈 키와 파일 경로의 정확 일치를 우선한다.

`sessionStart`는 컨텍스트의 기계 판독 영역에 등록된 `project_id`와 생성 또는 조회한 내부 `session_id`를 포함한다. 지침은 MCP 호출에 이 값을 전달하도록 정한다. 여러 세션이 동시에 열려도 각 hook 입력의 `sessionId`로 별도 세션에 연결한다. 시작 hook이 실행되지 않아 식별자를 확인할 수 없으면 MCP는 `SESSION_CONTEXT_UNAVAILABLE`을 반환하고 확장의 상태 진단을 안내한다. 체크포인트 호출자는 저장 시마다 UUID 멱등 키를 생성하고 동일 요청 재시도에 같은 키를 재사용한다. 같은 키로 다른 내용이 들어오면 `CONFLICT`를 반환한다.

## 8. Instructions와 기존 LUPA 에이전트 연동

확장 지침에 다음 행동을 명시한다.

- 이전 작업을 이어갈 때 `get_context`와 필요 시 `search_history`를 사용한다.
- 작업 후보와 출처를 확인하고 현재 브랜치, 변경 파일, 테스트 상태를 확인한다.
- 현재 유효한 지시를 적용하고, 판단이 불확실한 기억은 사용자에게 확인한다.
- 사용자가 기억하라고 요청하면 `remember`를 호출한다.
- 결정, 검증 결과, 남은 작업이 변경되면 `save_checkpoint`를 호출한다.
- 기록과 현재 상태가 다르면 차이를 확인하고 새로운 체크포인트를 남긴다.

확장 제공 지침의 적용 여부, MCP 도구 승인, 커스텀 에이전트 도구 허용 여부는 실제 세션에서 확인한다. 지침을 모델이 따르는지는 평가 대상이며 이를 hook 실행 보장으로 간주하지 않는다.

## 9. Hook 동작

설정은 Copilot의 camelCase 이벤트와 해당 입력 스키마를 사용한다. 각 명령은 stdin에서 JSON 하나를 읽고 stdout에 JSON 객체 하나를 쓴다. 실패 메시지는 stderr에 기록한다. 각 hook은 등록된 프로젝트의 정규화된 `cwd`만 처리하고 범위 밖이면 `{}`를 반환한다. 실행 제한 시간과 실제 실패 처리는 대상 Copilot 버전에서 검증한다.

| 이벤트 | 처리 | 출력 |
| --- | --- | --- |
| `sessionStart` | `sessionId`, `cwd`, 선택적 `initialPrompt`로 프로젝트와 작업 후보를 찾고 세션을 upsert한다. 유효한 컨텍스트를 구성한다. | `{"additionalContext":"..."}` 또는 `{}` |
| `agentStop` | `sessionId`, `cwd`와 Git 상태를 읽어 관측 이벤트를 저장한다. `transcriptPath` 사용은 접근과 형식이 확인된 환경에서만 지원한다. | `{}` |
| `preCompact` | 세션과 최근 체크포인트의 존재 여부를 기록한다. 저장이 완료된 내용만 복구 가능한 상태로 표시한다. | `{}` |
| `sessionEnd` | `sessionId`와 종료 이유로 세션 종료 상태를 기록한다. | `{}` |

`agentStop`은 각 턴이 끝날 때 실행되고 `sessionEnd`는 세션 종료 이벤트다. hook은 `agentStop`에서 의미 요약을 생성하거나 도구 호출을 강제하지 않는다. 에이전트가 남긴 체크포인트와 Git 관측을 함께 사용한다. 프로세스 강제 종료 시 마지막으로 성공한 저장까지만 복구할 수 있다. 관측 이벤트는 동일 이벤트의 재전달을 식별할 수 있는 키로 중복을 제거하고, 키가 없는 경우에는 중복 가능성을 기록하며 임의로 서로 다른 턴을 합치지 않는다.

`userPromptSubmitted`의 명령 hook 출력을 컨텍스트 주입 수단으로 사용하지 않는다. 후속 턴의 검색은 instructions와 MCP 도구로 수행한다. 동일 hook이 여러 출처에서 중복 등록되지 않았는지 설치 및 진단 명령에서 확인한다.

## 10. 사용자 기능과 이력 가져오기

명령 팔레트와 사이드바에 다음 기능을 제공한다.

- `Enable for Workspace`, `Disable for Workspace`, `Show Status`
- `Manage Memories`에서 검색, 범위·출처·시각 확인, 수정, 승인, 삭제
- `Save Checkpoint`, `Continue Previous Work`에서 작업 선택과 체크포인트 확인
- 사이드바에서 현재 프로젝트의 작업, 최근 세션, 관측된 파일과 Git 커밋을 확인하고 새로 고침
- `Sync Project`에서 프로젝트 메타데이터와 최근 Git 이력을 수동으로 다시 수집
- `Import History`에서 VS Code의 `Chat: Export Chat...`으로 내보낸 JSON 파일 선택, 추출 결과 미리보기, 사용자가 선택한 항목 저장

가져오기는 입력 파일의 내용을 메모리에서 파싱하고 지원하는 형식을 검증한다. 미지원 형식은 설명을 표시한다. 파일 해시와 프로젝트 ID로 재가져오기를 식별하고, 확정된 요약에 가져온 출처와 시각을 남긴다. 요약의 정확성을 미리보기에서 확인할 수 있게 한다. 미완료 작업을 자동으로 완료 상태로 바꾸지 않는다.

### 프로젝트 상태 수집

UACE의 프로젝트 스캔과 Git 이력 수집을 반영한다. 워크스페이스 활성화와 `Sync Project` 실행 시 프로젝트 최상위 디렉터리 이름과 알려진 매니페스트의 존재 여부에서 언어·생태계 후보를 추출한다. 저장 항목에 원본 경로와 관측 시각을 붙이고 같은 키의 새 관측으로 갱신한다. 파일 내용과 README 원문은 자동 저장하지 않는다. 추론된 프로젝트 정보는 확정된 사용자 지시보다 낮은 우선순위로 제공하고 현재 저장소와 맞지 않으면 갱신한다.

Git 저장소라면 최근 커밋 최대 100개의 해시, 시각, 제목과 변경 경로를 수집하고 커밋 해시로 중복을 제거한다. 제목의 민감 정보는 수집 단계에서 걸러내며 사용자가 수집을 끌 수 있다. Git이 없거나 저장소가 아니면 다른 기능을 계속 제공한다. 커밋과 변경 파일은 작업의 보조 근거로 표시하며 테스트 성공이나 작업 완료를 추론하지 않는다.

열린 워크스페이스의 파일 활동은 선택적으로 감시한다. 생성·변경·삭제된 상대 경로와 시각만 기록하고 같은 경로의 연속 이벤트는 디바운스한다. `.git`, `node_modules`, 빌드 결과와 사용자가 제외한 경로는 감시하지 않는다. 관측 이벤트는 기본 30일 보관 후 정리하고 보관 기간을 설정에서 표시한다. 감시를 중지하거나 확장이 종료되면 watcher를 해제한다. 감시 중단 구간의 이력은 비어 있을 수 있다. 턴 종료 시 Git 상태 기록은 이 기능과 별도로 유지한다.

## 11. 장애 처리와 동시성

SQLite는 WAL과 외래 키를 활성화한다. 쓰기는 짧은 트랜잭션으로 처리하고 busy timeout과 제한된 재시도를 사용한다. 저장 성공 응답은 커밋 후 반환한다. FTS 인덱스는 트리거 또는 동일 트랜잭션으로 동기화하고 삭제·수정 후 검색에서 이전 내용이 노출되지 않아야 한다.

시작 hook에서 DB를 읽을 수 없으면 `{}`로 세션을 계속하고 확장 상태에 오류를 표시한다. 체크포인트 저장이 실패하면 MCP 도구는 실패를 보고하고 성공한 것처럼 표시하지 않는다. hook 저장 실패는 stderr와 진단 상태에 남긴다. 장애 복구 후 재시도는 멱등 키로 중복을 방지한다. 비활성화된 프로젝트와 만료된 지시는 조회 시점에 다시 필터링한다.

## 12. 검증 계획

| 구분 | 시나리오와 통과 조건 |
| --- | --- |
| 설치 | 빈 Windows x64 환경에 VSIX 설치 후 Node, SQLite FTS5, MCP 서버 및 hook 실행기 동작 확인 |
| 연결 | Copilot 대상 새 세션에서 `sessionStart` 컨텍스트가 도착하고 MCP 도구 호출 및 `agentStop` 기록 확인 |
| 연속성 | 세션 A에서 `LUPA-217`의 결정, 검증, 다음 단계를 저장하고 재시작 후 세션 B에서 이슈 키만으로 검색 |
| 만료 | 유효기간 전 지시는 적용되고 종료 시각부터 제외. 기한 경과 미완료 작업은 계속 검색되며 지연 표시 |
| 사용자 범위 | 등록된 다른 LUPA 프로젝트에서 사용자 선호가 적용되고 프로젝트 이력은 해당 프로젝트에 한정 |
| 정확성 | 현재 브랜치와 기록된 커밋이 다르면 차이를 표시하고 과거 검증을 현재 검증으로 표시하지 않음 |
| 복구 | 동일 멱등 키 재시도, SQLite 동시 쓰기, DB 잠금, hook 타임아웃, 강제 종료 후 마지막 기록 복구 |
| 관리 | 기억 수정, 승인, 완전 삭제 후 검색과 시작 컨텍스트에서 결과 확인. 비활성 프로젝트의 hook은 `{}` 반환 |
| 가져오기 | 내보낸 JSON 미리보기, 사용자 확정, 동일 파일 재가져오기, 잘못된 JSON 처리 |
| 회귀 | 한국어, 이슈 키, 경로, 공백이 포함된 설치 경로, 만료 경계 시각, 여러 작업 후보 확인 |
| 검색 | 한국어·영어 질의와 이슈 키 평가, 임베딩 비활성·모델 로딩 실패 시 FTS 검색, 기억 삭제 후 벡터와 FTS 결과 제외 |
| 수집 | 재스캔과 Git 이력 재수집 시 중복 없음, 비 Git 폴더에서 정상 동작, 파일 감시 제외 경로와 30일 보관 정책 확인 |

이 검증에서 실제 도구 노출, hook 실행과 모델에 전달된 컨텍스트를 VS Code 진단 화면 및 DB 결과로 확인한다. 파일이 생성되었다는 사실만으로 성공으로 판정하지 않는다.

## 13. 단계별 산출물

1. **연결 스파이크** — VSIX에서 MCP provider와 지침 제공, 사용자 hook 설치, 실제 Copilot 세션의 시작 주입과 턴 종료 이벤트 확인.
2. **저장과 조회** — DB 마이그레이션, 프로젝트 등록, 기억·작업·체크포인트 스키마, MCP 도구, 만료 필터, FTS 검색과 선택적 로컬 의미 검색.
3. **운영 기능** — 기억 관리 UI, 프로젝트 스캔과 Git 이력, 선택적 파일 감시, 작업 이어가기, JSON 가져오기, 오류 및 설치 상태 진단, 제거 흐름.
4. **배포 검증** — Windows x64 VSIX 패키징과 깨끗한 환경에서 전체 수용 시나리오 검증.

## 14. UACE 구현 반영 여부

UACE의 아래 소스와 본 명세를 대조했다. 반영은 설계 명세에 대한 평가이며 구현 완료를 뜻하지 않는다.

| UACE 구현 | LUPA 명세 반영 |
| --- | --- |
| MCP provider로 서버 등록, 대시보드에서 기억·세션 확인 | 4절, 10절의 확장 등록과 사이드바 |
| SQLite WAL, FTS5 인덱스, 로컬 의미 검색 및 FTS 대체 | 5절, 6절, 11절의 저장·검색. 의미 검색은 선택적으로 활성화 |
| 장기·작업·세션 기억과 짧은 컨텍스트 패킷 | 5절의 사용자 기억·작업·체크포인트와 6절의 시작 컨텍스트 |
| 스캔, 최근 Git 커밋, 파일 변경 감시 | 10절의 프로젝트 상태 수집. 관측 출처와 보관 기간을 함께 관리 |
| 세션 가져오기와 중복 방지, 저장·이어가기 명령 | 7절과 10절의 멱등 체크포인트, 내보낸 이력 가져오기, 사용자 명령 |
| Claude Code용 시작·종료 hooks와 각 호스트별 지침 | 8절과 9절의 Copilot 전용 지침 및 hook. Copilot에서 저장할 수 있는 이벤트 정보에 맞춰 동작 정의 |
| 여러 에이전트의 같은 DB 사용 | 공통 MCP 저장소 구조에 반영. 1차 지원 호스트는 VS Code Copilot |

## 15. 참고 자료와 구현 시 확인 사항

- UACE의 MCP provider, SQLite 저장 및 컨텍스트 패킷을 참고한다. UACE의 자동 transcript 수집과 hook 설정은 확인한 버전에서 Claude Code용이므로 Copilot 이벤트 계약에 맞춰 별도로 구현한다. 소스 재사용 시 MIT 라이선스 고지와 저작권 표시를 유지한다. [UACE 소스, 검토한 리비전](https://github.com/shivamgupta1319/UACE/tree/9c1e64425bd5ccaeeb74c977705ea86b64378b26)
- Copilot의 hook 입력과 출력은 이벤트별로 다르다. 설치 시점의 런타임에서 `sessionStart`, `agentStop`, `preCompact`, `sessionEnd`를 검증한다. [GitHub Copilot hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference)
- 확장이 제공하는 MCP 정의의 Copilot 전달은 실행 환경과 연결된 에디터에 의존한다. provider가 대상 세션에서 동작하지 않으면 해당 세션의 Copilot 네이티브 MCP 설정을 사용하도록 설치 경로를 마련한다. [VS Code MCP 통합](https://code.visualstudio.com/api/extension-guides/ai/mcp)
- VS Code 로컬 채팅 내보내기를 기존 이력 가져오기 입력으로 사용한다. [VS Code 세션 이력](https://code.visualstudio.com/docs/agents/run/sessions/session-history)
