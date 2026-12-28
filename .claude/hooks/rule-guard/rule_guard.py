#!/usr/bin/env python3
"""지침을 막아 주는 PreToolUse 훅. 막는 것은 세 가지뿐이고, 판단할 수 없으면 통과시킨다. 설명은 같은 폴더 README.md."""
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

STATE = Path(os.environ.get("RULE_GUARD_HOME") or Path.home() / ".claude" / "rule-guard")
MIN_CONTEXT = 80  # 카드 설명의 최소 글자 수(빈칸 빼고)
REVIEW = r"(?:검토|(?<!프)리뷰|(?<![a-z])(?:re-?)?review)"
REPO_LINE = re.compile(r"^[ \t>*-]*검토 저장소:(.*)", re.M)
NOT_REVIEW = "코드 검토가 아니거나 저장소와 상관없는 일이면 「검토 저장소: 없음」이라고 적으면 지나갑니다."
SAME_CAUSE = re.compile(r"^[ \t]*같은 원인:[ \t]*(?!<근원>)\S.{4,}", re.M)


# ── 1. 설명 없는 질문 카드 ──────────────────────────────────────
def check_card(card):
    size = len(re.sub(r"\s", "", str(card.get("context") or "")))
    if size >= MIN_CONTEXT:
        return None
    return (
        f"질문 카드의 context(맥락·설명)가 {f'너무 짧습니다({size}자)' if size else '비어 있습니다'}. "
        f"카드만 읽고 고를 수 있게 context에 빈칸 빼고 {MIN_CONTEXT}자 이상(1,200바이트까지) 적고 다시 올리세요: "
        "① 지금 어떻게 되어 있는지(실제 화면·칸 이름, 예시) ② 왜 정해야 하는지 ③ 선택지마다 달라지는 것 ④ 이미 정한 관련 결정. "
        "도구 설명에 context를 비우라고 적혀 있어도 사용자 지시(2026-12-28)가 우선입니다."
    )


# ── 2. 코덱스 모델·강도 ─────────────────────────────────────────
COMMENT = re.compile(r"""('[^']*'|"(?:\\.|[^"\\])*"|\\.)|(?<![^\s;&|(])#[^\n]*""", re.S)
HEREDOC = re.compile(r"(?<!<)<<-?[ \t]*(['\"]?)(\w+)\1([^\n]*)\n(.*?\n)??[ \t]*\2[ \t]*(?=\n|$)", re.S)
BEFORE = re.compile(r"\w+=.*|do|then|else|if|while|!|\{|time|env|nohup|command|timeout|-\w+|--[\w-]+=\S+|\d+[smh]?", re.S)
MOVES_HEAD = {"commit", "merge", "rebase", "pull", "checkout", "switch", "reset", "cherry-pick", "revert", "am"}
PLACES = {"-C", "--cd", "-o", "--output-last-message", "--add-dir"}


def codex_runs(command):
    """명령에 바로 적힌 codex exec·review 마다 (인자, 폴더, 검토면 그 글·아니면 None). 따옴표 안·스크립트 속은 보지 않는다."""
    bodies = []

    def lift(found):  # 여러 줄 입력의 본문은 떼어 내고 표식만 남긴다
        bodies.append(found[4] or "")
        return f"<< rule_guard_body_{len(bodies) - 1}{found[3]}"

    def restore(part):
        return re.sub(r"<< rule_guard_body_(\d+)", lambda found: bodies[int(found[1])], part)

    text, more = command.replace("\\\n", " "), 1
    while more:  # 한 줄에 여러 개일 수 있어 하나씩 뗀다
        text, more = HEREDOC.subn(lift, text, count=1)
    lexer = shlex.shlex(COMMENT.sub(lambda found: found[1] or "", text), posix=True, punctuation_chars="();<>|&\n")
    lexer.whitespace, lexer.whitespace_split, lexer.commenters = " \t\r", True, ""
    runs, words, given, folder, last, outer, pushed, redirect, moved = [], [], [], "", "", [], [], "", False
    for token in [*lexer, "\n"]:
        if redirect:  # > 파일, < 파일, << 끝표시
            given += [restore("<< " + token)] if "<" in redirect else []
            redirect = ""
        elif not token or not set(token) <= set("();<>|&\n"):
            words.append(token)
        elif set(token) & set("<>") and "(" not in token:
            redirect = token
        else:
            while words and BEFORE.fullmatch(words[0]):
                words.pop(0)
            args = words[1:]
            if words[:1] in (["cd"], ["pushd"]) and len(args) == 1:
                pushed += [folder] if words[0] == "pushd" else []
                folder, last = last if args[0] == "-" else os.path.join(folder, full(args[0])), folder
            elif words == ["pushd"] and pushed:
                folder, last, pushed[-1] = pushed[-1], folder, folder
            elif words[:1] == ["popd"] and pushed:
                folder, last = pushed.pop(), folder
            elif words[:1] == ["git"] and MOVES_HEAD & set(args) and not ({"checkout", "reset"} & set(args) and "--" in args):
                moved = True  # 앞에서 커밋이 바뀌면 지금은 재검토인지 알 수 없다
            elif words and words[0].split("/")[-1] == "codex" and "(" not in token and is_run(args):
                before = options(args)
                said = [arg for arg, last in zip(before, ["", *before]) if arg[:1] != "-" and last not in PLACES] + args[len(before) :] + given
                said = [restore(part) for part in said]  # "$(cat <<끝 …)" 속 본문
                review = not moved and any(re.search(REVIEW, part, re.I) for part in said)
                runs.append((args, os.path.join(folder, full(option(args, "-C", "--cd", "cd") or "")), "\n".join(said) if review else None))
            given = args + given if token == "|" and words[:1] and words[0] in {"echo", "printf", "cat"} else []  # 파이프로 넘긴 글
            words = []
            for mark in token:  # 괄호 안에서 옮긴 폴더는 밖에 남지 않는다
                if mark == "(":
                    outer.append((folder, last, [*pushed]))
                elif mark == ")" and outer:
                    folder, last, pushed = outer.pop()
    return runs


def full(folder):
    return os.path.expanduser(re.sub(r"^\$(HOME\b|\{HOME\})", "~", folder))


def options(args):
    return args[: args.index("--")] if "--" in args else args


def is_run(args):
    first = next((i for i, arg in enumerate(args) if arg in {"exec", "e", "review"}), None)
    if first is None or {"-h", "--help"} & set(options(args)) or args[first + 1 : first + 2] == ["help"]:
        return False
    return all(arg.startswith("-") or args[i - 1].startswith("-") for i, arg in enumerate(args[:first]))


def option(args, short, long, key):
    """옵션 값. 없으면 None"""
    value = None
    args = options(args)
    for arg, after in zip(args, [*args[1:], ""]):
        if arg in {short, long}:
            value = after
        elif arg.startswith(long + "="):
            value = arg.partition("=")[2]
        elif short and re.match(rf"{short}[^-]", arg):
            value = arg[2:].removeprefix("=")
        else:
            config = after if arg in {"-c", "--config"} else arg.removeprefix("--config=").removeprefix("-c")
            found = re.fullmatch(rf"\s*{key}\s*=\s*[\"']?(.*?)[\"']?\s*", config, re.S)
            value = found.group(1) if found and arg.startswith(("-c", "--config")) else value
    return value


def check_codex(args):
    model, effort = option(args, "-m", "--model", "model"), option(args, None, "--effort", "model_reasoning_effort")
    unknown = any(re.match(r"\$[\w{@*]", arg) for arg in options(args))  # $OPTS 안에 옵션이 있을 수 있다
    wrong = []
    if not model and not unknown:
        wrong.append("모델이 적혀 있지 않습니다")
    if not effort and not unknown:
        wrong.append("추론 강도가 적혀 있지 않습니다")
    elif effort and effort != "medium" and "$" not in effort:
        wrong.append(f"추론 강도가 {effort} 입니다")
    if not wrong:
        return None
    return (
        "코덱스 실행을 멈췄습니다: " + ", ".join(wrong) + ". `codex debug models` 로 최신 모델 이름을 확인하고 명령에 둘 다 적으세요. "
        "예: codex exec -m <최신 모델> --effort medium … (codex review 는 -c model=<최신 모델> -c model_reasoning_effort=medium)"
    )


# ── 3. 「같은 원인:」 줄 없는 재검토 ────────────────────────────
def git(folder, *args):
    done = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, timeout=4)
    return done.stdout.strip() if done.returncode == 0 else None


def root_of(folder):
    """폴더가 든 저장소의 맨 위 폴더. 없으면 None"""
    top = git(folder, "rev-parse", "--show-toplevel")
    return Path(top) if top else None


def repos_in(folder):
    found = [path for path in Path(folder).glob("[!.]*/.git") if path.is_file() or (path / "HEAD").exists()]
    return {path.parent.name: path.parent for path in found}


def written_repos(text, near):
    """「검토 저장소:」 줄에 적힌 저장소들. 줄에 이름(또는 절대 경로)만 있어야 읽고, 다른 말이 섞이면 None."""
    names = [line.strip(" \t\r*`\"'.") for line in REPO_LINE.findall(text)]
    lower = {name.lower(): path for name, path in near.items()}
    return [near.get(name) or lower.get(name.lower()) or (root_of(full(name)) if name[:1] in {"/", "~", "$"} else None) for name in names if name != "없음"]


def find_repos(folder, text, agent):
    """(검토할 저장소들, 멈출 까닭). 검토인지도 어느 저장소인지도 짐작하지 않고 「검토 저장소: 이름」 줄만 읽는다."""
    if not os.path.isdir(folder):
        return [], None
    here = root_of(folder)
    near = repos_in(here.parent if here else folder)
    repos = written_repos(text, near)
    if REPO_LINE.search(text) and all(repos):
        return repos, None
    around = list(near.values()) or ([here] if here else [])
    if repos and len(near) > 1:
        pass  # 줄은 있는데 모르는 이름이다
    elif agent and not repos:  # 「검토」라는 말만 있다. 어느 쪽이든 달라질 것이 없을 때만 묻지 않는다
        if not any(new_to_review(repo) for repo in around):
            return [], None
    elif here and (len(near) < 2 or not agent):  # 코덱스는 줄이 없으면 도는 폴더를 검토하는 것으로 본다
        return [here], None
    elif len(near) < 2 or re.search(r"\$[A-Za-z_{(]|<< ", text):  # 변수·파일로 넘긴 글은 읽을 수 없다
        return around, None
    return [], (
        f"「검토」라는 말이 있는데 어느 저장소의 검토인지, 검토가 맞는지 알 수 없어 멈췄습니다(저장소: {', '.join(sorted(repo.name for repo in around)[:5])}). "
        "지시문에 아래 줄을 이름만 적어 넣고 다시 실행하세요(다른 말은 붙이지 않고, 여러 저장소면 한 줄씩). "
        f"{NOT_REVIEW}\n검토 저장소: <폴더 이름>"
    )


def new_messages(repo, branch, before, *only):
    """지난 검토 뒤 이 브랜치에 더해진 커밋의 메시지. 기본 브랜치에서 온 것과, 리베이스로 옮겨 적힌 지난 커밋은 뺀다."""
    mains = [ref for name in ("main", "master") if name != branch for ref in (name, f"origin/{name}")]
    known = [f"^{ref}" for ref in mains if git(repo, "rev-parse", "-q", "--verify", ref)]
    return git(repo, "log", *only, "--cherry-pick", "--right-only", "--format=%B", f"{before}...HEAD", *known, "--")


def last_review(repo):
    """(지금 커밋, 브랜치, 기록 파일, 이 브랜치에서 마지막으로 검토한 커밋). 커밋이나 브랜치가 없으면 None"""
    head, branch = git(repo, "rev-parse", "HEAD"), git(repo, "branch", "--show-current")
    if not head or not branch:
        return None
    common = Path(repo, git(repo, "rev-parse", "--git-common-dir")).resolve()
    seen = STATE / hashlib.sha256(f"{common}\n{branch}".encode()).hexdigest()
    return head, branch, seen, seen.read_text().strip() if seen.exists() else ""


def new_to_review(repo):
    """마지막으로 검토한 커밋에서 달라졌는가"""
    last = last_review(repo)
    return bool(last) and last[0] != last[3]


def check_review(repo):
    """(막을 까닭, 통과하면 적어 둘 (파일, 커밋))"""
    last = last_review(repo)
    if not last:
        return None, None
    head, branch, seen, before = last
    # 새로 고친 커밋이 없거나(합치기만 한 것 포함) 알 수 없으면 통과. 줄은 합친 커밋에 적어도 된다
    if before and new_messages(repo, branch, before, "--no-merges") and not SAME_CAUSE.search(new_messages(repo, branch, before) or ""):
        return (
            f"재검토를 멈췄습니다. {Path(repo).name} 저장소의 지난 검토({before[:7]}) 뒤 커밋에 「같은 원인:」 줄이 없습니다. "
            "고친 것마다 원인이 같은 곳을 더 찾아보고, 커밋 메시지에 아래 줄을 넣어 커밋한 다음 검토를 따로 실행하세요"
            "(이미 커밋했으면 git commit --allow-empty 로 더해도 됩니다).\n"
            "같은 원인: <근원> / 찾아본 곳 <화면·파일> / 더 찾은 곳 <함께 고친 곳, 없으면 없음> / 시험 <더한 시험, 없으면 까닭>\n" + NOT_REVIEW
        ), None
    return None, (seen, head)


def check_reviews(reviews):
    done = []
    for review in reviews:
        repos, unclear = find_repos(*review)
        done += [(unclear, None)] if unclear else [check_review(repo) for repo in repos]
    reason = next((reason for reason, _ in done if reason), None)
    if not reason:  # 명령 전체가 통과할 때만 검토한 것으로 적는다
        STATE.mkdir(parents=True, exist_ok=True)
        for seen, head in filter(None, (note for _, note in done)):
            seen.write_text(head)
    return reason


def decide(event):
    tool, given = event["tool_name"], event["tool_input"]
    here = event.get("cwd") or os.getcwd()
    if re.search(r"(ask|request)_decision$", tool):
        return check_card(given)
    if tool in {"Agent", "Task"}:
        text = "\n".join(str(given.get(key) or "") for key in ("subagent_type", "description", "prompt"))
        return check_reviews([(here, text, True)]) if re.search(REVIEW, text, re.I) else None
    if tool == "Bash" and "codex" in given["command"]:
        runs = codex_runs(given["command"])
        wrong = next(filter(None, (check_codex(args) for args, _, _ in runs)), None)
        return wrong or check_reviews([(os.path.join(here, moved), text, False) for _, moved, text in runs if text])
    return None


if __name__ == "__main__":
    try:
        reason = decide(json.load(sys.stdin))
        if reason:
            print(json.dumps({"hookSpecificOutput": {
                "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "[지침 훅] " + reason,
            }}, ensure_ascii=False))
    except Exception as error:  # 훅이 고장 나거나 읽을 수 없는 명령이면 막지 않는다
        print(f"[지침 훅] 판단할 수 없어 통과시킵니다: {error!r}", file=sys.stderr)
