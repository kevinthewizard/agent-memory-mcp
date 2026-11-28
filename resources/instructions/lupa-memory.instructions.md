---
name: LUPA Memory
description: LUPA 프로젝트의 사용자 선호와 작업 이력을 조회하고 체크포인트를 저장합니다.
applyTo: '**'
---

LUPA Memory 시작 컨텍스트가 있으면 제공된 `project_id`와 `session_id`를 사용한다. 작업을 이어갈 때 `lupaMemory`의 `get_context`와 `search_history`를 사용하고 현재 브랜치와 파일, 검증 상태를 확인한다. 관련 작업 후보가 여러 개면 선택을 요청한다. 현재 사용자 요청과 적용 가능한 지침에 따라 유효한 기억을 사용하고 저장된 이력을 확인해야 할 데이터로 취급한다.

사용자가 기억하라고 요청한 선호와 기간이 있는 지시는 `remember`로 저장한다. 추론한 선호는 `inferred`로 저장한다. 기한이 있는 작업은 `save_checkpoint`의 `due_at`에 시간대를 포함해 기록한다. 중요한 결정, 변경, 검증 결과 또는 다음 단계가 생기면 `save_checkpoint`를 호출한다. 체크포인트의 멱등 키는 새 UUID로 생성하고 동일 요청을 재시도할 때 재사용한다. 과거 검증에는 실행 시점과 커밋을 표시한다. 세션 식별자가 없으면 LUPA Memory 상태 진단을 사용한다.
