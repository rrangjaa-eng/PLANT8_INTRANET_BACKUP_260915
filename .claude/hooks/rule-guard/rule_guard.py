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
            elif words[:1] == ["popd"] and pushed:
                folder, last = pushed.pop(), folder
            elif words[:1] == ["git"] and MOVES_HEAD & set(args) and not ({"checkout", "reset"} & set(args) and "--" in args):
                moved = True  # 앞에서 커밋이 바뀌면 지금은 재검토인지 알 수 없다
            elif words and words[0].split("/")[-1] == "codex" and "(" not in token and is_run(args):
                before = options(args)
                said = [arg for arg, last in zip(before, ["", *before]) if arg[:1] != "-" and last not in PLACES] + args[len(before) :] + given
                said = [restore(part) for part in said]  # "$(cat <<끝 …)" 속 본문
                review = not moved and any(re.search(REVIEW, part, re.I) for part in said)
                runs.append((args, os.path.join(folder, full(option(args, "-C", "--cd", "cd") or "")), " ".join(said) if review else None))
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


def root_of(path):
    """경로가 든 저장소의 맨 위 폴더. 없으면 None"""
    path = Path(os.path.abspath(path))
    return next((up for up in (path, *path.parents) if os.path.exists(up / ".git")), None)  # 너무 긴 경로도 없는 것으로 본다


def repos_in(folder):
    return [path.parent for path in Path(folder).glob("[!.]*/.git")]


def named_repo(text, near, folder, default):
    """글에 적힌 저장소. 여럿이면 지금 저장소, 그다음 먼저 적힌 것.

    글을 낱말·경로 단위로 끊어 하나마다 저장소 하나만 찾는다(경로 속 하위 폴더 이름을 저장소로 보지 않게).
    """
    names, found = {repo.name.lower(): repo for repo in near}, []
    for word in dict.fromkeys(re.findall(r"[\w.+/~${}-]+", text, re.A)):
        path = full(word)
        if path.startswith(("../", "./")) or path.startswith("/") and not path.startswith("//"):
            repo = root_of(os.path.join(folder, path))
        else:  # 이름, 이름으로 시작하는 경로, 주소(//github.com/주인/이름), 주인/이름. src/app 처럼 저장소 속 폴더면 이름이 아니다
            parts = re.split(r"/+", word.lower().rstrip(".").removesuffix(".git"))
            owned = len(parts) == 2 and parts[1] in names and not any(os.path.exists(known / word) for known in near)
            repo = next((names[part] for part in (parts if word.startswith("//") or owned else parts[:1]) if part in names), None)
        found += [repo] if repo else []
    return default if default in found else next(iter(found), None)


def find_repo(folder, texts):
    """(검토할 저장소, 멈출 까닭). texts는 에이전트의 (설명, 지시문)이나 코덱스의 (글,).

    글에 적힌 저장소가 먼저고, 없으면 작업 폴더의 저장소나 그 바로 아래 하나뿐인 저장소.
    저장소 안에 있을 때는 참고로 적은 이름에 속지 않게 덜 본다: 코덱스는 그 폴더를 보므로 글을 보지 않고, 지시문은 경로만 본다.
    """
    if not os.path.isdir(folder):
        return None, None
    here = root_of(folder)
    near = repos_in(here.parent if here else folder)
    default = here or (near[0] if len(near) == 1 else None)
    text = " ".join(texts)
    if "저장소 없음" in text:
        return None, None
    if here and len(texts) == 1:
        return here, None
    names = (near, [here] if here else near)
    repo = next(filter(None, (named_repo(part, known, folder, default) for part, known in zip(texts, names))), None) or default
    outside = any(os.path.exists(top) for top in re.findall(r"(?<![\w/:.])/\w[\w.-]*(?=/\w)", text))  # /tmp/글.md 는 맞고 GET /orders, /home 은 아니다
    if repo or len(near) < 2 or outside or re.search(r"\$[A-Za-z_{(]|<< ", text):
        return repo, None  # 변수·파일로 넘긴 글이나 저장소 밖 경로면 알 수 없으니 통과
    return None, (
        f"검토를 멈췄습니다. 이 폴더에 저장소가 여럿이라({', '.join(sorted(path.name for path in near)[:5])}) 어느 저장소의 검토인지 알 수 없습니다. "
        "설명이나 지시문에 검토할 저장소의 폴더 이름을 적고 다시 실행하세요. 저장소와 상관없는 검토면 「저장소 없음」이라고 적으세요."
    )


def new_messages(repo, branch, before, *only):
    """지난 검토 뒤 이 브랜치에 더해진 커밋의 메시지. 기본 브랜치에서 온 것과, 리베이스로 옮겨 적힌 지난 커밋은 뺀다."""
    mains = [ref for name in ("main", "master") if name != branch for ref in (name, f"origin/{name}")]
    known = [f"^{ref}" for ref in mains if git(repo, "rev-parse", "-q", "--verify", ref)]
    return git(repo, "log", *only, "--cherry-pick", "--right-only", "--format=%B", f"{before}...HEAD", *known, "--")


def check_review(folder, *texts):
    """(막을 까닭, 통과하면 적어 둘 (파일, 커밋))"""
    repo, unclear = find_repo(folder, texts)
    if unclear:
        return unclear, None
    head, branch = (git(repo, "rev-parse", "HEAD"), git(repo, "branch", "--show-current")) if repo else (None, None)
    if not head or not branch:
        return None, None
    common = Path(repo, git(repo, "rev-parse", "--git-common-dir")).resolve()
    seen = STATE / hashlib.sha256(f"{common}\n{branch}".encode()).hexdigest()  # 이 브랜치에서 마지막으로 검토한 커밋
    before = seen.read_text().strip() if seen.exists() else ""
    # 새로 고친 커밋이 없거나(합치기만 한 것 포함) 알 수 없으면 통과. 줄은 합친 커밋에 적어도 된다
    if before and new_messages(repo, branch, before, "--no-merges") and not SAME_CAUSE.search(new_messages(repo, branch, before) or ""):
        return (
            f"재검토를 멈췄습니다. {Path(repo).name} 저장소의 지난 검토({before[:7]}) 뒤 커밋에 「같은 원인:」 줄이 없습니다. "
            "고친 것마다 원인이 같은 곳을 더 찾아보고, 커밋 메시지에 아래 줄을 넣어 커밋한 다음 검토를 따로 실행하세요"
            "(이미 커밋했으면 git commit --allow-empty 로 더해도 됩니다).\n"
            "같은 원인: <근원> / 찾아본 곳 <화면·파일> / 더 찾은 곳 <함께 고친 곳, 없으면 없음> / 시험 <더한 시험, 없으면 까닭>"
        ), None
    return None, (seen, head)


def check_reviews(reviews):
    done = [check_review(*review) for review in reviews]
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
        said = given.get("description") or "", given.get("prompt") or ""
        named = re.search(REVIEW + r"\s*$", said[0], re.I)
        return check_reviews([(here, *said)]) if named or "reviewer" in (given.get("subagent_type") or "") else None
    if tool == "Bash" and "codex" in given["command"]:
        runs = codex_runs(given["command"])
        wrong = next(filter(None, (check_codex(args) for args, _, _ in runs)), None)
        return wrong or check_reviews([(os.path.join(here, moved), text) for _, moved, text in runs if text])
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
