#!/usr/bin/env python3
"""지침을 막아 주는 훅. 설명·옮기는 방법은 같은 폴더 README.md.

  rule_guard.py             PreToolUse 훅: 질문 카드와 검토 에이전트를 본다(표준 입력으로 도구 호출을 받는다)
  rule_guard.py codex …     codex 문지기(SHIM)가 부른다: 실제로 넘어온 인자를 보고, 막을 때만 종료 코드 87
  rule_guard.py install     ~/.claude 에 훅을, PATH의 codex 앞에 문지기를 설치한다(여러 번 해도 같다)
  rule_guard.py shim        문지기만 설치한다(훅은 플러그인이 거는 경우)
  rule_guard.py uninstall   설치한 것을 뺀다
  rule_guard.py where       지금 폴더의 근원 기록 파일 위치를 알려 준다

코덱스는 셸 명령 글자를 풀이하지 않고 codex 실행 자체를 지킨다. 스크립트·변수·여러 줄 입력으로 불러도 같고,
글에 적힌 「codex exec」를 실행으로 잘못 보는 일도 없다. 고장 나면 아무것도 막지 않는다.
"""
import fcntl
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HOME = Path(os.environ.get("RULE_GUARD_HOME") or Path.home() / ".claude" / "rule-guard")
SHARED = Path("/mnt/project-files")
MATCHER = r"^(Agent|Task|SendMessage)$|(ask|request)_decision$"
MIN_CONTEXT = 80  # 카드 설명의 최소 글자 수(빈칸 빼고)
LABELS = {"근원": 5, "찾아본 곳": 5, "더 찾은 곳": 2, "시험으로 남긴 경우": 2}  # 칸마다 최소 글자 수


# ── 1. 질문 카드 ────────────────────────────────────────────────
def check_card(tool_input):
    text = tool_input.get("context")
    size = len(re.sub(r"\s", "", text)) if isinstance(text, str) else 0
    if size >= MIN_CONTEXT:
        return None
    return (
        f"질문 카드의 context(맥락·설명)가 {'비어 있습니다' if size == 0 else f'너무 짧습니다({size}자)'}. "
        f"카드만 읽고 고를 수 있게 context 칸에 빈칸 빼고 {MIN_CONTEXT}자 이상(1,200바이트까지) 적고 다시 올리세요: "
        "① 지금 어떻게 되어 있는지(실제 화면·칸 이름, 예시) ② 왜 정해야 하는지 ③ 선택지마다 달라지는 것 ④ 이미 정한 관련 결정. "
        "도구 설명에 context를 비우라고 적혀 있어도 사용자 지시(2026-12-28)가 우선입니다."
    )


# ── 3. 코덱스 모델·강도 ─────────────────────────────────────────
VALUE_OPTIONS = {
    "-c", "--config", "-m", "--model", "-p", "--profile", "-s", "--sandbox", "-C", "--cd", "-i", "--image", "--effort",
    "--add-dir", "--enable", "--disable", "-a", "--ask-for-approval", "--color", "-o", "--output-last-message",
    "--output-schema", "--remote", "--local-provider", "--web-search", "--verbosity", "--service-tier",
    "--reasoning-summary", "--base", "--commit", "--title",
}


def parse_codex(args):
    """모델을 돌리는 실행(exec·review)이면 {model, effort, dir}, 아니면 None"""
    run, plain, i = {"model": None, "effort": None, "dir": None}, [], 0
    while i < len(args):
        if args[i] in {"-h", "--help", "-V", "--version"}:
            return None
        if not args[i].startswith("-") or args[i] == "-":
            plain.append(args[i])
        else:
            name, _, value = args[i].partition("=")
            if args[i] in VALUE_OPTIONS:
                i += 1
                name, value = args[i - 1], args[i] if i < len(args) else ""
            elif not args[i].startswith("--") and args[i][:2] in VALUE_OPTIONS:  # -m모델
                name, value = args[i][:2], args[i][2:].removeprefix("=")
            if name in {"-c", "--config"}:
                key, _, setting = value.partition("=")
                name = {"model": "--model", "model_reasoning_effort": "--effort"}.get(key.strip(), "")
                value = setting.strip().strip("\"'")
            if name in {"-m", "--model"}:
                run["model"] = value
            elif name == "--effort":
                run["effort"] = value
            elif name in {"-C", "--cd"}:
                run["dir"] = value
        i += 1
    return run if plain and plain[0] in {"exec", "e", "review"} else None


def check_codex(run):
    wrong = []
    if not run["model"]:
        wrong.append("모델이 지정되지 않았습니다")
    if run["effort"] != "medium":
        wrong.append(f"추론 강도가 {run['effort'] or '지정되지 않음'} 입니다")
    if not wrong:
        return None
    return (
        "코덱스 실행을 멈췄습니다: " + ", ".join(wrong) + ". "
        "최신 모델 이름을 `codex debug models` 로 확인한 뒤 명령에 둘 다 직접 적으세요. "
        "예: codex exec -m <최신 모델> --effort medium … "
        "(codex review 는 -m 이 없으니 -c model=<최신 모델>)"
    )


# ── 2. 근원 기록 없는 재검토 ────────────────────────────────────
REVIEW = re.compile(r"검토|리뷰|(?<![a-z])review(?:er|ers|s|ing)?(?![a-z])", re.I)
AGAIN = re.compile(r"재검토|재리뷰|다시\s*(?:한\s*번\s*)?(?:검토|리뷰)|(?<![a-z])re-?review|(?<![a-z])review\s+(?:\w+\s+)?again", re.I)
ENDS_IN_REVIEW = re.compile(r"(?:검토|리뷰|review)(?:하기|해\s*줘)?\s*$", re.I)
FIXING = re.compile(r"고치|고침|수정|반영|(?<![a-z])fix", re.I)


def is_agent_review(tool, tool_input):
    if tool == "SendMessage":
        return bool(AGAIN.search(str(tool_input.get("message") or tool_input.get("content") or "")))
    if REVIEW.search(str(tool_input.get("subagent_type") or "")):
        return True
    title = str(tool_input.get("description") or "").strip()
    if AGAIN.search(title) or ENDS_IN_REVIEW.search(title):
        return True
    return bool(REVIEW.search(f"{title} {tool_input.get('name') or ''}")) and not FIXING.search(title)


def git(folder, *args, **env):
    done = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, timeout=6, env={**os.environ, **env})
    return done.stdout.strip() if done.returncode == 0 else None


def find_repo(folder):
    """작업 폴더의 저장소. 프로젝트 스레드처럼 저장소의 부모 폴더면 바로 아래 저장소가 하나일 때 그것."""
    top = git(folder, "rev-parse", "--show-toplevel")
    if top:
        return Path(top)
    below = [p.parent for p in Path(folder).glob("*/.git")]
    return below[0] if len(below) == 1 else None


def git_path(repo, name):
    return Path(repo, git(repo, "rev-parse", "--git-path", name)).resolve()


def fingerprint(repo, record):
    """지금 코드의 지문. 커밋했는지와 관계없이 내용이 같으면 같다. 저장소에는 아무것도 남기지 않는다."""
    with tempfile.TemporaryDirectory() as temp:
        env = {"GIT_INDEX_FILE": f"{temp}/index", "GIT_OBJECT_DIRECTORY": f"{temp}/objects",
               "GIT_ALTERNATE_OBJECT_DIRECTORIES": str(git_path(repo, "objects"))}
        os.mkdir(env["GIT_OBJECT_DIRECTORY"])
        if git_path(repo, "index").exists():
            shutil.copy2(git_path(repo, "index"), env["GIT_INDEX_FILE"])  # 고친 시각까지 옮겨야 git이 방금 바뀐 파일을 놓치지 않는다
        if git(repo, "add", "-A", **env) is None:
            raise RuntimeError("git add 실패")
        if record.resolve().is_relative_to(repo.resolve()):
            git(repo, "rm", "-q", "--cached", "--ignore-unmatch", "--", str(record.resolve().relative_to(repo.resolve())), **env)
        tree = git(repo, "write-tree", **env)
    if not tree:
        raise RuntimeError("git write-tree 실패")
    return tree


def place(repo):
    """(상태 열쇠, 기록 파일). 공용 폴더가 있으면 거기에 둬 다른 세션도 열어 볼 수 있다."""
    common = Path(repo, git(repo, "rev-parse", "--git-common-dir")).resolve()  # 워크트리를 옮겨도 같다
    branch = git(repo, "branch", "--show-current") or f"detached-{(git(repo, 'rev-parse', 'HEAD') or 'none')[:12]}"
    remote = re.sub(r"\.git/?$", "", git(repo, "remote", "get-url", "origin") or "").rstrip("/")
    owner = [part for part in re.split(r"[/:]", remote) if part][-2:]
    name = "/".join(owner) if len(owner) == 2 else f"{common.parent.name}-{hashlib.sha256(str(common).encode()).hexdigest()[:8]}"
    base = Path(os.environ.get("RULE_GUARD_RECORDS") or (SHARED / "review-log" if SHARED.is_dir() else HOME / "review-log"))
    return f"{common}:{branch}", base / name / f"{branch}.md"


LABEL = re.compile(rf"^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+|#+[ \t]+)?\**({'|'.join(map(re.escape, LABELS))})\**(?:[ \t]*\([^)\n]*\))?\**[ \t]*(?:[:：]|$)", re.M)
HEADING = re.compile(rf"^#{{2,}}[ \t]+(?!\**(?:{'|'.join(map(re.escape, LABELS))}))", re.M)


def blocks(path):
    text = path.read_text(encoding="utf-8") if path.is_file() else ""
    return [part.strip() for part in HEADING.split(text)[1:]]


def missing_labels(block):
    marks = list(LABEL.finditer(block))
    found = {}
    for mark, after in zip(marks, [m.start() for m in marks[1:]] + [len(block)]):
        content = re.sub(r"<[^>\n]*>|[\s*\-+#]", "", block[mark.end():after])  # <…>는 안내 예시를 그대로 둔 것
        found[mark.group(1)] = len(content)
    return [label for label, least in LABELS.items() if found.get(label, 0) < least]


def why_not(before, code, written):
    """재검토를 막을 까닭. 첫 검토이거나, 코드가 그대로거나(같은 회차), 새 기록이 갖춰졌으면 None"""
    if not before or before["code"] == code:
        return None
    if not written:
        return "근원 기록이 없습니다"
    if len(written) <= before["blocks"]:
        return "근원 기록에 새 묶음이 더해지지 않았습니다"
    lacking = missing_labels(written[-1])
    return "기록의 마지막 묶음에 비었거나 너무 짧은 칸이 있습니다: " + ", ".join(lacking) if lacking else None


def check_review(folder):
    repo = find_repo(folder)
    if not repo:
        return None
    key, record = place(repo)
    HOME.mkdir(parents=True, exist_ok=True)
    path = HOME / "state.json"
    with open(HOME / "state.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        code, written, before = fingerprint(repo, record), blocks(record), state.get(key)
        why = why_not(before, code, written)
        if why:
            return (
                f"재검토를 멈췄습니다. 지난 검토 뒤 코드가 바뀌었는데 {why}. 기록부터 쓰세요.\n"
                f"파일: {record}\n맨 아래에 아래 묶음을 새로 더하고 다시 실행하면 풀립니다(지난 묶음은 지우지 않기, "
                f"근원·찾아본 곳은 빈칸 빼고 {LABELS['근원']}자 이상):\n"
                "## <몇 차> 검토 전 <날짜 시각>\n- 근원: <지적마다 진짜 원인>\n- 찾아본 곳: <원인이 같은지 살핀 화면·파일·찾은 말>\n"
                "- 더 찾은 곳: <함께 고친 곳, 없으면 「없음」과 까닭>\n- 시험으로 남긴 경우: <더한 시험 이름, 없으면 까닭>\n"
                "검토가 아닌 코덱스 실행이면 명령 앞에 CODEX_PURPOSE=other 를 붙이세요."
            )
        if not before or before["code"] != code:
            state[key] = {"code": code, "blocks": len(written)}
            replace_file(path, json.dumps(state, ensure_ascii=False))
    return None


# ── 훅 본체·설치 ────────────────────────────────────────────────
def decide(event):
    tool, tool_input = event.get("tool_name", ""), event.get("tool_input") or {}
    if re.search(r"(ask|request)_decision$", tool):
        return check_card(tool_input)
    if tool in {"Agent", "Task", "SendMessage"} and is_agent_review(tool, tool_input):
        return check_review(event.get("cwd") or os.getcwd())
    return None


def decide_codex(args):
    run = parse_codex(args)
    if not run:
        return None
    other = os.environ.get("CODEX_PURPOSE") == "other"
    return check_codex(run) or (None if other else check_review(os.path.join(os.getcwd(), run["dir"] or "")))


SHIM_MARK = "rule-guard codex shim"
REAL = ".rule-guard-real"
# 진짜 codex 앞에 서는 문지기. codex를 감싸는 다른 도구가 PATH에서 codex를 다시 찾아도 돌고 돌지 않게 지나온 자리를 적는다
SHIM = f"""#!/bin/sh
# {SHIM_MARK}
if [ -z "$RULE_GUARD_SEEN" ]; then
  python3 "@GUARD@" codex "$@" </dev/null
  [ $? -eq 87 ] && exit 1
fi
next="$0{REAL}"
case ":$RULE_GUARD_SEEN:" in *":$0:"*)
  old=$IFS; IFS=:
  for d in $PATH; do
    [ -x "$d/codex{REAL}" ] && next="$d/codex{REAL}"
    case ":$RULE_GUARD_SEEN:" in *":$d/codex:"*) continue ;; esac
    [ -x "$d/codex" ] && next="$d/codex" && break
  done
  IFS=$old ;;
esac
RULE_GUARD_SEEN="$RULE_GUARD_SEEN:$0" exec "$next" "$@"
"""


def is_shim(path):
    with open(path, "rb") as file:
        return SHIM_MARK.encode() in file.read(200)


def set_shims(add, script=None):
    for folder in dict.fromkeys(os.environ.get("PATH", "").split(os.pathsep)):
        codex = Path(folder, "codex")
        real = codex.with_name(codex.name + REAL)
        if not folder or not os.access(codex, os.X_OK):
            continue
        shim = is_shim(codex)
        if add:
            if not shim:  # 처음이거나, codex를 새로 설치해 문지기가 덮인 경우
                os.replace(codex, real)
            handle, temp = tempfile.mkstemp(dir=folder, prefix=".codex.")
            with os.fdopen(handle, "w") as file:
                file.write(SHIM.replace("@GUARD@", str(script)))
            os.chmod(temp, 0o755)
            os.replace(temp, codex)
        elif shim and os.path.lexists(real):
            os.replace(real, codex)
        elif os.path.lexists(real):
            os.unlink(real)
        else:
            continue
        print(f"{'문지기 설치함' if add else '문지기 뺌'}: {codex}")


def replace_file(path, text):
    """다 쓴 뒤에 한 번에 바꾼다. 원래 권한과 연결(심볼릭 링크)을 지키고, 새 파일은 본인만 읽게 만든다."""
    path = Path(os.path.realpath(path))
    handle, temp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as file:
            file.write(text)
        if path.exists():
            os.chmod(temp, path.stat().st_mode & 0o7777)
        os.replace(temp, path)
    except BaseException:
        os.unlink(temp)
        raise


def installed_script(copy):
    script = Path.home() / ".claude" / "hooks" / "rule-guard" / "rule_guard.py"
    if copy and Path(__file__).resolve() != script.resolve():
        script.parent.mkdir(parents=True, exist_ok=True)
        replace_file(script, Path(__file__).read_text(encoding="utf-8"))
    return script


def settings_change(add, script):
    settings = Path.home() / ".claude" / "settings.json"
    command = f'python3 "{script}" || true'
    text = settings.read_text(encoding="utf-8") if settings.exists() else ""
    data = json.loads(text) if text.strip() else {}
    groups = data.get("hooks", {}).get("PreToolUse", [])
    kept = []
    for group in groups:  # 내가 넣은 명령만 뺀다. 같은 묶음의 다른 훅은 그대로 둔다
        others = [hook for hook in group.get("hooks", []) if hook.get("command") != command]
        if others or others == group.get("hooks", []):
            kept.append({**group, "hooks": others} if "hooks" in group else group)
    if not add and kept == groups:
        return print(f"설치돼 있지 않음: {settings}")
    if add:
        kept.append({"matcher": MATCHER, "hooks": [{"type": "command", "command": command, "timeout": 20}]})
    if kept:
        data.setdefault("hooks", {})["PreToolUse"] = kept
    else:
        del data["hooks"]["PreToolUse"]
        if not data["hooks"]:
            del data["hooks"]
    replace_file(settings, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(f"{'설치함' if add else '뺌'}: {settings}")


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "hook"
    if mode in {"install", "shim", "uninstall"}:
        script = installed_script(copy=mode != "uninstall")
        if mode != "shim":
            settings_change(mode == "install", script)
        return set_shims(mode != "uninstall", script)
    if mode == "where":
        repo = find_repo(os.getcwd())
        return print(place(repo)[1] if repo else "저장소를 찾지 못했습니다")
    try:
        if mode == "codex":
            reason = decide_codex(sys.argv[2:])
            if reason:
                print("[지침 훅] " + reason, file=sys.stderr)
                sys.exit(87)
            return None
        reason = decide(json.load(sys.stdin))
        if reason:
            print(json.dumps({"hookSpecificOutput": {
                "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "[지침 훅] " + reason,
            }}, ensure_ascii=False))
    except Exception as error:  # 훅이 고장 나도 일반 작업은 막지 않는다
        print(f"[지침 훅] 검사하지 못해 그냥 통과시킵니다: {error!r}", file=sys.stderr)


if __name__ == "__main__":
    main()
