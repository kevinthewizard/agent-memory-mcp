# LUPA Memory

VS Code Copilot을 위한 로컬 작업 이력과 사용자 기억 확장입니다. Windows x64와 VS Code 1.148을 대상으로 합니다.

명령 팔레트에서 `LUPA Memory: Enable for Workspace`를 실행하고 새 Copilot 세션을 시작하세요. `LUPA Memory: Show Dashboard`에서 기억, 작업, 체크포인트와 최근 활동을 확인할 수 있습니다. 대시보드의 새로고침과 기억 관리 버튼을 이용할 수 있으며, 저장소가 변경되면 열린 대시보드가 갱신됩니다. `LUPA Memory: Show Status`에서 프로젝트와 저장 경로를 확인할 수 있습니다. `Manage Memories`, `Save Checkpoint`, `Continue Previous Work`, `Sync Project` 명령을 제공합니다.

Copilot 세션에서 MCP 서버 `lupaMemory`와 확장 지침이 활성화되어 있어야 합니다. 도구 목록을 제한하는 커스텀 에이전트에는 `lupaMemory/*`를 추가하세요. 기억과 작업 기록은 사용자 홈의 `.lupa-memory`에 저장됩니다. Copilot에 제공된 기억은 모델 요청의 컨텍스트에 포함됩니다.

설정에서 `lupaMemory.enableSemantic`을 켜면 번들된 다국어 임베딩 모델을 CPU에서 사용합니다. 초기 색인 동안과 모델을 사용할 수 없는 경우 FTS 검색이 동작합니다. 모델은 [Xenova/paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2)의 `2c4055b12046f11709e9df2c122e59ffbdc2f900` 리비전이며 원본 모델은 Apache-2.0 라이선스입니다. 파일 변경 경로 수집은 `lupaMemory.watchFiles`에서 선택할 수 있습니다.

비활성화는 `LUPA Memory: Disable for Workspace` 명령을 사용하세요. 데이터는 별도로 남습니다. 설치된 hook 설정은 `~/.copilot/hooks/lupa-memory.json` 또는 `COPILOT_HOME/hooks/lupa-memory.json`에 있습니다.

개발 환경에서는 Node.js 22.15.1로 `npm ci`, `npm test`, `npm run package`를 실행합니다. 패키징 준비 스크립트는 고정된 Node 실행 파일과 모델 파일을 가져와 SHA-256을 확인합니다.
