# 지침을 막아 주는 훅 (rule-guard)

지침을 **실수로 빠뜨리는 것**을 도구 실행 직전에 막고, 푸는 방법을 알려 준다. 막는 것은 세 가지뿐이다. 말뜻은 짐작하지 않고, 판단할 수 없거나 훅이 고장 나면 통과시킨다. 놓친 것은 사람이나 코디네이터가 직접 확인해 메운다.

| 막는 것 | 푸는 방법 |
|---|---|
| 질문 카드(`ask_decision`·`request_decision`)의 `context`가 비었거나 빈칸 빼고 80자 미만 | `context`에 지금 상태·까닭·선택지별 차이·관련 결정을 적는다 |
| 명령에 모델이나 강도가 없거나 강도가 `medium`이 아닌 `codex exec`·`codex review` | `-m <최신 모델> --effort medium` 을 적는다(최신 모델은 `codex debug models`) |
| 지난 검토 뒤 커밋에 「같은 원인:」 줄이 없는 재검토 | 커밋 메시지에 아래 줄을 넣는다. 이미 커밋했으면 `git commit --allow-empty` 로 더한다 |

```
같은 원인: <근원> / 찾아본 곳 <화면·파일> / 더 찾은 곳 <함께 고친 곳, 없으면 없음> / 시험 <더한 시험, 없으면 까닭>
```

- 검토로 보는 것: 인자나 입력에 `검토`·`리뷰`·`review` 글자가 있는 코덱스 실행, 설명이 그 말로 끝나거나 종류가 `reviewer`인 에이전트.
- 커밋과 검토는 따로 실행한다. 한 명령에 함께 적으면 훅이 볼 때 아직 커밋 전이라 재검토인지 알 수 없어 통과시킨다.
- `main`에서 받아 온 커밋과 리베이스로 옮겨 적힌 지난 커밋의 줄은 세지 않는다.
- 브랜치의 첫 검토와, 새 커밋이 없는 동안의 검토(영역을 나눈 동시 검토, 끊겨서 다시 돌리기)는 막지 않는다. 마지막으로 검토한 커밋은 `~/.claude/rule-guard/`에 적는다.

## 설치

클라우드 프로젝트 스레드는 저장소의 `.claude/settings.json` 훅을 읽지 않는다([공식 문서](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions), 2026-12-28 직접 확인). 그래서 계정 플러그인 한 곳에만 건다. 그 플러그인이 켜진 새 클라우드 작업이면 프로젝트 스레드든 claude.ai/code에서 바로 연 것이든 모두 적용된다(사용자 결정 2026-12-29). 클라우드는 `CLAUDE_CODE_REMOTE=true`로 가리므로 사용자 PC에서 도는 작업에서는 쉰다. 이미 열린 작업에는 적용되지 않을 수 있다. 질문 카드 검사는 카드 도구가 있는 프로젝트 스레드에서만 할 일이 있다.

1. `rule_guard.py`를 플러그인의 `hooks/`에 넣는다.
2. 플러그인의 `hooks/hooks.json` `PreToolUse`에 더한다.

```json
{
  "matcher": "Bash|Agent|Task|mcp__hearthbot__request_decision|mcp__hearthbot__ask_decision",
  "hooks": [{ "type": "command", "command": "[ \"$CLAUDE_CODE_REMOTE\" = true ] || exit 0; python3 \"${CLAUDE_PLUGIN_ROOT}/hooks/rule_guard.py\" || true", "timeout": 10 }]
}
```

3. 플러그인을 다시 올린다. 빼려면 두 가지를 지우고 다시 올린다. 실행 파일이나 다른 설정은 건드리지 않는다.

## 못 막는 것

- 적은 내용이 충실한지, 모델이 정말 최신인지.
- 스크립트 파일·따옴표·여러 줄 입력 안에서 부르거나 다른 명령(감싸는 함수 등)이 대신 부르는 코덱스, 변수로 넘긴 옵션, 커밋하지 않은 수정 뒤의 재검토, 이어 쓰는 에이전트에게 보내는 재검토 부탁.
- 컨테이너가 새로 만들어지면 그 뒤 첫 검토는 첫 검토로 센다.

시험: `python3 .claude/hooks/rule-guard/test_rule_guard.py`
