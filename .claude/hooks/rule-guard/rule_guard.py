#!/usr/bin/env python3
"""지침을 막아 주는 훅(PreToolUse). 설명·옮기는 방법은 같은 폴더 README.md.

  python3 rule_guard.py            훅으로 실행(표준 입력으로 도구 호출을 받는다)
  python3 rule_guard.py install    이 컴퓨터의 ~/.claude 에 설치(여러 번 해도 같다)
  python3 rule_guard.py uninstall  설치한 것을 뺀다
  python3 rule_guard.py where      지금 폴더의 근원 기록 파일 위치를 알려 준다

막을 때만 deny JSON을 내고, 훅이 고장 나면 아무것도 막지 않는다(늘 종료 코드 0).
"""
import fcntl
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HOME = Path(os.environ.get("RULE_GUARD_HOME") or Path.home() / ".claude" / "rule-guard")
SHARED = Path("/mnt/project-files")
MATCHER = r"^(Bash|Agent|Task|SendMessage)$|(ask|request)_decision$"
MIN_CONTEXT = 80  # 카드 설명의 최소 글자 수(빈칸 빼고)
LABELS = {"근원": 10, "찾아본 곳": 10, "더 찾은 곳": 2, "시험으로 남긴 경우": 2}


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


# ── 명령에서 코덱스 실행 찾기 ───────────────────────────────────
SEPARATORS = set(";&|()\n")
NOT_RUNNING = {
    "echo", "printf", "grep", "rg", "cat", "sed", "awk", "which", "command", "type", "man", "git", "gh", "ls", "ps",
    "pgrep", "pkill", "kill", "find", "head", "tail", "test", "[", "npm", "cp", "mv", "rm", "chmod", "curl", "jq",
}
SHELLS = {"bash", "sh", "zsh"}
VALUE_OPTIONS = {
    "-c", "--config", "-m", "--model", "-p", "--profile", "-s", "--sandbox", "-C", "--cd", "-i", "--image", "--effort",
    "--add-dir", "--enable", "--disable", "-a", "--ask-for-approval", "--color", "-o", "--output-last-message",
    "--output-schema", "--remote", "--local-provider", "--web-search", "--verbosity", "--service-tier",
    "--reasoning-summary", "--base", "--commit", "--title",
}
ASSIGN = re.compile(r"^([A-Za-z_]\w*)=(.*)$", re.S)
HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n.*?^\s*\2\s*$", re.S | re.M)


def segments(command):
    """셸 명령을 한 명령씩 낱말 목록으로 나눈다. 못 나누면 빈칸으로만 나눈다."""
    text = HEREDOC.sub(lambda m: m.group(3) + "\n", command).replace("\\\n", " ")
    try:
        lexer = shlex.shlex(text, posix=True, punctuation_chars=";&|()\n")
        lexer.whitespace = " \t\r"
        lexer.whitespace_split = True
        tokens = list(lexer)
    except ValueError:
        tokens = re.sub(r"[;&|()\n]+", " ; ", text).replace('"', "").replace("'", "").split()
    current = []
    for token in tokens:
        if token and set(token) <= SEPARATORS:
            if current:
                yield current
            current = []
        else:
            current.append(token)
    if current:
        yield current


def codex_runs(command, cwd, depth=0):
    """모델을 돌리는 codex 실행마다 {model, effort, dir, other}를 준다."""
    runs, variables, folder = [], {}, cwd
    if depth > 2:
        return runs

    def fill(value):
        return re.sub(r"\$\{?(\w+)\}?", lambda m: variables.get(m.group(1), m.group(0)), value)

    for words in segments(command):
        names = {}
        for word in words:
            match = ASSIGN.match(word)
            if not match:
                break
            names[match.group(1)] = fill(match.group(2))
        if len(names) == len(words):
            variables.update(names)
        for word in words:
            for inner in re.findall(r"\$\((.*)\)|`(.*)`", word, re.S):
                runs += codex_runs(inner[0] or inner[1], folder, depth + 1)
        rest = words[len(names):]
        while rest and rest[0] in {"do", "then", "else", "if", "while", "until", "!", "{", "time", "export"}:
            rest = rest[1:]
        if not rest:
            continue
        first = os.path.basename(rest[0])
        if first == "cd" and len(rest) > 1:
            folder = os.path.join(folder, os.path.expanduser(fill(rest[1])))
            continue
        shell_at = next((i for i, w in enumerate(rest) if os.path.basename(w) in SHELLS), None)
        if first not in NOT_RUNNING and shell_at is not None and "codex" not in [os.path.basename(w) for w in rest[:shell_at]]:
            args = rest[shell_at + 1:]
            code = next((args[i + 1] for i, w in enumerate(args[:-1]) if re.fullmatch(r"-\w*c", w)), None)
            script = next((w for w in args if not w.startswith("-")), None)
            if code is None and script:
                path = Path(folder, os.path.expanduser(fill(script)))
                code = path.read_text(errors="ignore") if path.is_file() and path.stat().st_size < 200_000 else None
            if code:
                runs += codex_runs(code, folder, depth + 1)
            continue
        at = next((i for i, w in enumerate(rest) if os.path.basename(w) == "codex"), None)
        if at is None or first in NOT_RUNNING:
            continue
        run = parse_codex([fill(w) for w in rest[at + 1:]])
        if run:
            run["dir"] = os.path.join(folder, run["dir"]) if run["dir"] else folder
            run["other"] = {**variables, **names}.get("CODEX_PURPOSE") == "other"
            runs.append(run)
    return runs


def parse_codex(args):
    run, plain, i = {"model": None, "effort": None, "dir": None}, [], 0
    while i < len(args):
        name, _, value = args[i].partition("=")
        if args[i] in {"-h", "--help", "-V", "--version"}:
            return None
        if not args[i].startswith("-") or args[i] == "-":
            plain.append(args[i])
        else:
            if args[i] in VALUE_OPTIONS:
                i += 1
                name, value = args[i - 1], args[i] if i < len(args) else ""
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


# ── 3. 코덱스 모델·강도 ─────────────────────────────────────────
def check_codex(run):
    wrong = []
    if not run["model"] or "$" in run["model"]:
        wrong.append("모델이 지정되지 않았습니다" if not run["model"] else f"모델 값({run['model']})을 읽을 수 없습니다")
    if run["effort"] != "medium":
        wrong.append(f"추론 강도가 {run['effort'] or '지정되지 않음'} 입니다")
    if not wrong:
        return None
    return (
        "코덱스 실행을 멈췄습니다: " + ", ".join(wrong) + ". "
        "최신 모델 이름을 `codex debug models` 로 확인한 뒤 명령에 둘 다 직접 적으세요. "
        "예: codex exec -m <최신 모델> -c model_reasoning_effort=medium … "
        "(codex review 는 -m 이 없으니 -c model=<최신 모델>)"
    )


# ── 2. 근원 기록 없는 재검토 ────────────────────────────────────
REVIEW = re.compile(r"검토|리뷰|review", re.I)
FIXING = re.compile(r"(지적|의견|결과|findings?|comments?).{0,15}(고치|고침|수정|반영|fix)|고치기|수정하기|반영하기", re.I)
AGAIN = re.compile(r"재검토|다시 (한 번 )?검토|re-?review", re.I)


def is_agent_review(tool, tool_input):
    if tool == "SendMessage":
        return bool(AGAIN.search(str(tool_input.get("message") or tool_input.get("content") or "")))
    title = " ".join(str(tool_input.get(k) or "") for k in ("description", "name"))
    if re.search(r"review", str(tool_input.get("subagent_type") or ""), re.I):
        return True
    return bool(REVIEW.search(title)) and not FIXING.search(title)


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


def fingerprint(repo):
    """지금 코드의 지문. 커밋했는지와 관계없이 내용이 같으면 같다."""
    with tempfile.TemporaryDirectory() as temp:
        index = Path(temp, "index")
        real = Path(repo, git(repo, "rev-parse", "--git-path", "index"))
        if real.exists():
            shutil.copy2(real, index)  # 고친 시각까지 옮겨야 git이 방금 바뀐 파일을 놓치지 않는다
        if git(repo, "add", "-A", GIT_INDEX_FILE=str(index)) is None:
            raise RuntimeError("git add 실패")
        tree = git(repo, "write-tree", GIT_INDEX_FILE=str(index))
    if not tree:
        raise RuntimeError("git write-tree 실패")
    return tree


def place(repo):
    """(상태 열쇠, 기록 파일). 공용 폴더가 있으면 거기에 둬 다른 세션도 열어 볼 수 있다."""
    remote = git(repo, "remote", "get-url", "origin")
    name = re.sub(r"\.git$", "", remote or str(repo)).rstrip("/").split("/")[-1]
    branch = (git(repo, "branch", "--show-current") or "detached").replace("/", "__")
    base = Path(os.environ.get("RULE_GUARD_RECORDS") or (SHARED / "review-log" if SHARED.is_dir() else HOME / "review-log"))
    return f"{repo}:{branch}", base / name / f"{branch}.md"


def last_block(path):
    text = path.read_text(encoding="utf-8") if path.is_file() else ""
    return re.split(r"^## ", text, flags=re.M)[-1].strip() if re.search(r"^## ", text, re.M) else ""


def missing_labels(block):
    found = {}
    pattern = "|".join(map(re.escape, LABELS))
    for match in re.finditer(rf"^[-*\s]*(?:\*\*)?({pattern})(?:\*\*)?\s*[:：](.*?)(?=^[-*\s]*(?:\*\*)?(?:{pattern})(?:\*\*)?\s*[:：]|\Z)", block, re.S | re.M):
        found[match.group(1)] = len(re.sub(r"[\s*\-]", "", match.group(2)))
    return [label for label, least in LABELS.items() if found.get(label, 0) < least]


def check_review(folder):
    repo = find_repo(folder)
    if not repo:
        return None
    key, record = place(repo)
    code = fingerprint(repo)
    block = last_block(record)
    digest = hashlib.sha256(block.encode()).hexdigest()
    HOME.mkdir(parents=True, exist_ok=True)
    with open(HOME / "state.json", "a+", encoding="utf-8") as file:
        fcntl.flock(file, fcntl.LOCK_EX)
        file.seek(0)
        try:
            state = json.loads(file.read() or "{}")
        except ValueError:
            state = {}
        before = state.get(key)
        # 코드가 그대로면 같은 회차다(영역을 나눠 동시에 돌리는 검토, 끊겨서 다시 돌리는 검토)
        if before and before["code"] == code:
            return None
        if before:
            lacking = missing_labels(block)
            if not block:
                why = "근원 기록이 없습니다"
            elif digest == before["record"]:
                why = "근원 기록이 지난 검토 뒤로 새로 쓰이지 않았습니다"
            elif lacking:
                why = "기록의 마지막 묶음에 비었거나 너무 짧은 칸이 있습니다: " + ", ".join(lacking)
            else:
                why = None
            if why:
                return (
                    f"재검토를 멈췄습니다. 지난 검토 뒤 코드가 바뀌었는데 {why}. 기록부터 쓰세요.\n"
                    f"파일: {record}\n맨 아래에 아래 묶음을 새로 더하고 다시 실행하면 풀립니다(지난 묶음은 지우지 않기):\n"
                    "## <몇 차> 검토 전 (날짜 시각)\n- 근원: 지적마다 진짜 원인\n- 찾아본 곳: 원인이 같은지 살핀 화면·파일·찾은 말\n"
                    "- 더 찾은 곳: 함께 고친 곳(없으면 「없음」과 까닭)\n- 시험으로 남긴 경우: 더한 시험 이름(없으면 까닭)\n"
                    "검토가 아닌 코덱스 실행이면 명령 앞에 CODEX_PURPOSE=other 를 붙이세요."
                )
        state[key] = {"code": code, "record": digest}
        file.seek(0)
        file.truncate()
        file.write(json.dumps(state, ensure_ascii=False))
    return None


# ── 훅 본체·설치 ────────────────────────────────────────────────
def decide(event):
    tool, tool_input = event.get("tool_name", ""), event.get("tool_input") or {}
    cwd = event.get("cwd") or os.getcwd()
    if re.search(r"(ask|request)_decision$", tool):
        return check_card(tool_input)
    if tool == "Bash":
        command = tool_input.get("command") or ""
        if not re.search(r"codex|\b(ba|z)?sh\b", command):
            return None
        runs = codex_runs(command, cwd)
        # 강도 검사를 먼저 다 하고, 통과했을 때만 검토 회차를 센다
        for run in runs:
            reason = check_codex(run)
            if reason:
                return reason
        for run in runs:
            reason = None if run["other"] else check_review(run["dir"])
            if reason:
                return reason
    elif tool in {"Agent", "Task", "SendMessage"} and is_agent_review(tool, tool_input):
        return check_review(cwd)
    return None


def settings_change(add):
    base = Path.home() / ".claude"
    script, settings = base / "hooks" / "rule-guard" / "rule_guard.py", base / "settings.json"
    data = json.loads(settings.read_text(encoding="utf-8")) if settings.exists() and settings.stat().st_size else {}
    groups = data.setdefault("hooks", {}).setdefault("PreToolUse", [])
    groups[:] = [g for g in groups if not any("rule_guard.py" in h.get("command", "") for h in g.get("hooks", []))]
    if add:
        script.parent.mkdir(parents=True, exist_ok=True)
        if Path(__file__).resolve() != script.resolve():
            shutil.copy(__file__, script)
        groups.append({"matcher": MATCHER, "hooks": [{"type": "command", "command": f'python3 "{script}" || true', "timeout": 20}]})
    elif not groups:
        del data["hooks"]["PreToolUse"]
    temp = settings.with_name("settings.json.rule-guard-tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temp, settings)
    print(f"{'설치함' if add else '뺌'}: {settings}")


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "hook"
    if mode in {"install", "uninstall"}:
        return settings_change(mode == "install")
    if mode == "where":
        repo = find_repo(os.getcwd())
        return print(place(repo)[1] if repo else "저장소를 찾지 못했습니다")
    try:
        reason = decide(json.load(sys.stdin))
        if reason:
            print(json.dumps({"hookSpecificOutput": {
                "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "[지침 훅] " + reason,
            }}, ensure_ascii=False))
    except Exception as error:  # 훅이 고장 나도 일반 작업은 막지 않는다
        print(f"[지침 훅] 검사하지 못해 그냥 통과시킵니다: {error!r}", file=sys.stderr)


if __name__ == "__main__":
    main()
