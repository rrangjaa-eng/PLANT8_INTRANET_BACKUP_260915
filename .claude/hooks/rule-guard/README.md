# 지침을 막아 주는 훅 (rule-guard)

글로만 있던 지침을 도구가 실행되기 직전에 검사해, 어기면 멈추고 무엇을 하면 풀리는지 알려 준다.
파일 하나(`rule_guard.py`, 파이썬 기본 기능만)라 어느 저장소·환경에도 그대로 옮길 수 있다.

| 막는 것 | 푸는 방법 |
|---|---|
| 질문 카드(`ask_decision`·`request_decision`)의 `context`가 비었거나 빈칸 빼고 80자 미만 | `context`에 지금 상태·까닭·선택지별 차이·관련 결정을 적는다 |
| 지난 검토 뒤 코드가 바뀌었는데 근원 기록을 새로 쓰지 않은 재검토(코덱스, 검토 에이전트) | 막을 때 알려 주는 기록 파일 맨 아래에 새 묶음(근원·찾아본 곳·더 찾은 곳·시험으로 남긴 경우)을 더한다 |
| 모델을 지정하지 않았거나 추론 강도가 `medium`이 아닌 `codex exec`·`codex review` | `-m <최신 모델> -c model_reasoning_effort=medium` 을 직접 적는다(최신 모델은 `codex debug models`) |

- 첫 검토는 막지 않는다. 코드가 그대로인 동안의 검토는 몇 개를 돌려도 같은 회차다(영역을 나눈 동시 검토, 끊겨서 다시 돌리기). 저장소·브랜치마다 따로 센다.
- 기록 파일은 공용 폴더가 있으면 `/mnt/project-files/review-log/<저장소>/<브랜치>.md`, 없으면 `~/.claude/rule-guard/review-log/` 아래다. `python3 rule_guard.py where` 로 본다. `RULE_GUARD_RECORDS` 로 바꿀 수 있다.
- 검토가 아닌 코덱스 실행은 명령 앞에 `CODEX_PURPOSE=other` 를 붙인다. 모델·강도 검사는 그대로 받는다.
- 훅이 고장 나거나 시간이 넘으면 아무것도 막지 않고 통과시킨다.

## 설치

**클라우드 프로젝트 스레드는 저장소의 `.claude/settings.json` 훅을 읽지 않는다**([공식 문서](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions), 2026-12-28 직접 확인). 그래서 컨테이너의 `~/.claude`에 설치한다.

- 이미 열린 스레드: 저장소 폴더에서 `python3 .claude/hooks/rule-guard/rule_guard.py install` 을 한 번 돌리면 다음 도구 호출부터 적용된다. 빼려면 `uninstall`.
- 앞으로 여는 모든 스레드: 클라우드 환경의 설치 스크립트에서 `exit 0` 앞에 아래 두 줄을 넣는다. 같은 환경을 쓰는 다른 프로젝트에도 함께 적용된다. `<커밋>`은 이 파일이 합쳐진 커밋으로 고정한다.

```bash
R=https://raw.githubusercontent.com/rrangjaa-eng/PLANT8_INTRANET_BACKUP_260915/<커밋>
curl -fsSL "$R/.claude/hooks/rule-guard/rule_guard.py" -o /tmp/rule_guard.py && python3 /tmp/rule_guard.py install
```

- 프로젝트 스레드가 아닌 세션(내 컴퓨터, 저장소 하나로 연 세션)은 저장소의 `.claude/settings.json`이 바로 적용된다. 다른 저장소로 옮길 때는 이 폴더와 `settings.json`의 `PreToolUse` 묶음을 함께 복사한다.

## 못 막는 것

- 기록이 충실한지, 모델이 정말 최신인지는 가리지 못한다. 사람이나 코디네이터가 기록을 열어 본다.
- 훅은 스레드에서만 돈다. 프로젝트 채팅(코디네이터)이 직접 올리는 카드에는 적용되지 않는다.
- 이미 여러 차례 검토한 브랜치라도 설치한 뒤의 첫 검토는 첫 검토로 센다. 컨테이너가 새로 만들어져도 같다.
- 에이전트는 이름·설명에 「검토」「리뷰」「review」가 있거나 검토용 종류일 때만 검토로 본다.

시험: `python3 .claude/hooks/rule-guard/test_rule_guard.py`
