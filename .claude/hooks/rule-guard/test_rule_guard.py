"""python3 .claude/hooks/rule-guard/test_rule_guard.py — 훅을 실제로 띄워 막힘·통과를 본다."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GUARD = str(Path(__file__).with_name("rule_guard.py"))
CARD = "mcp__hearthbot__request_decision"
OK = "-m gpt-x -c model_reasoning_effort=medium"
RECORD = "## 2차 검토 전\n- 근원: 저장 함수가 두 벌이라 한쪽만 고쳐짐\n- 찾아본 곳: 프로젝트·페이먼트·업체 저장 함수 전부\n- 더 찾은 곳: 업체 저장\n- 시험으로 남긴 경우: save.test.ts\n"


FAKE_WRAPPER = f"""#!{sys.executable}
import os, sys
me = os.path.realpath(__file__)
for d in os.environ["PATH"].split(":"):
    p = d + "/codex"
    if d and os.access(p, os.X_OK) and os.path.realpath(p) != me:
        print("로그인 도구", flush=True)
        os.execv(p, [p] + sys.argv[1:])
"""


class Guard(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.parent, self.repo = root / "work", root / "work" / "app"
        self.repo.mkdir(parents=True)
        self.env = {**os.environ, "HOME": str(root), "RULE_GUARD_HOME": str(root / "state"), "RULE_GUARD_RECORDS": str(root / "log"),
                    "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null"}
        # 실제 환경처럼 codex 두 벌: PATH에서 codex를 다시 찾아 부르는 로그인 도구와, 받은 인자·입력을 그대로 보이는 진짜
        self.bin = [root / "wrapper", root / "real"]
        for folder in self.bin:
            folder.mkdir()
        self.make(self.bin[0] / "codex", FAKE_WRAPPER)
        self.make(self.bin[1] / "codex", '#!/bin/sh\necho "진짜[$*]"\ncat\nexit 7\n')
        self.env["PATH"] = os.pathsep.join([*map(str, self.bin), self.env["PATH"].replace("/root/.local/bin", "").replace("/opt/node22/bin", "")])
        self.guard("shim")
        self.git("init", "-q", "-b", "claude/x")
        self.write("a.txt", "1")
        self.commit()
        self.git("remote", "add", "origin", "https://example.com/a/app.git")
        self.record = root / "log" / "a" / "app" / "claude" / "x.md"

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.repo), "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", *args], check=True, env=self.env)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "x")

    def write(self, name, text):
        (self.repo / name).write_text(text)

    def note(self, text, mode="a"):
        self.record.parent.mkdir(parents=True, exist_ok=True)
        with open(self.record, mode) as file:
            file.write(text)

    def run_hook(self, stdin):
        return subprocess.run([sys.executable, GUARD], input=stdin, capture_output=True, text=True, env=self.env)

    def call(self, tool, tool_input, cwd=None):
        done = self.run_hook(json.dumps({"tool_name": tool, "tool_input": tool_input, "cwd": str(cwd or self.repo)}))
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        return json.loads(done.stdout)["hookSpecificOutput"]["permissionDecisionReason"] if done.stdout else None

    def make(self, path, text):
        path.write_text(text)
        path.chmod(0o755)

    def guard(self, *args):
        return subprocess.run([sys.executable, GUARD, *args], check=True, env=self.env, capture_output=True, text=True)

    def bash(self, command, cwd=None, stdin="입력"):
        """명령을 실제로 돌린다. 막혔으면 까닭, 진짜 codex까지 갔으면 None"""
        done = subprocess.run(["bash", "-c", command], cwd=cwd or self.repo, env=self.env, input=stdin, capture_output=True, text=True, timeout=20)
        self.last = done
        reached = "진짜[" in done.stdout
        self.assertNotEqual(reached, "[지침 훅]" in done.stderr, (command, done.stdout, done.stderr))
        return None if reached else done.stderr

    # 1. 카드
    def test_card(self):
        for tool in (CARD, "mcp__hearthbot__ask_decision", "ask_decision"):
            self.assertIn("비어", self.call(tool, {"question": "?"}))
            self.assertIn("비어", self.call(tool, {"context": " \n "}))
            self.assertIn("너무 짧", self.call(tool, {"context": "배포할까요"}))
            self.assertIsNone(self.call(tool, {"context": "가" * 80}))
        self.assertIsNone(self.call("mcp__hearthbot__close_decision", {}))

    # 3. 코덱스 모델·강도
    def test_codex_blocked(self):
        self.write("r.sh", "codex exec 검토\n")
        for command in (
            "codex exec 검토해", "codex exec -m gpt-x 검토해", "codex exec -c model_reasoning_effort=medium 검토해",
            "codex exec -m gpt-x -c model_reasoning_effort=high 검토해", "codex exec -m gpt-x --effort xhigh 검토해", "codex review --base main",
            "codex -m gpt-x exec 검토", "timeout 9 codex exec -m gpt-x -c model_reasoning_effort=\"ultra\" - < a.txt",
            # 1차 검토 지적: 어떻게 불러도 같다
            "git status >/dev/null # 확인\ncodex exec 검토", "bash <<'SH'\ncodex exec 검토\nSH", "cat <<EOF >&2\n$(codex exec 검토)\nEOF",
            "command codex exec 검토", "C=$(command -v codex); \"$C\" exec 검토", "bash r.sh", "E=high; codex exec -m gpt-x --effort $E 검토",
            f"{sys.executable} -c 'import subprocess; subprocess.run([\"codex\",\"exec\",\"검토\"])'",
        ):
            self.assertIn("코덱스 실행을 멈췄", self.bash(command) or "", command)
        self.assertEqual(self.bash("codex exec 검토") and self.last.returncode, 1)

    def test_codex_passes(self):
        for command in (
            f"codex exec {OK} 검토해", 'codex exec --model gpt-x -c model_reasoning_effort="medium" 검토', "codex exec -m gpt-x --effort medium 검토",
            "codex exec -m=gpt-x --effort=medium 검토", "codex review -c model=gpt-x -c 'model_reasoning_effort=\"medium\"' --base main",
            "codex exec -mgpt-x -cmodel_reasoning_effort=medium 검토", "M=gpt-x; codex exec -m $M --effort medium 검토",
            "codex --version", "codex debug models", "codex login --device-auth", "codex exec --help",
        ):
            self.assertIsNone(self.bash(command), command)
        # 인자·입력·종료 코드가 그대로 전해지고, 로그인 도구를 한 번 거친다
        self.bash(f"codex exec {OK} '두 낱말 *' -", stdin="물음 내용")
        self.assertEqual((self.last.returncode, self.last.stdout.count("로그인 도구")), (7, 1))
        self.assertIn(f"진짜[exec {OK} 두 낱말 * -]\n물음 내용", self.last.stdout)

    def test_shim_install(self):
        self.guard("shim")  # 두 번 설치해도 같다
        self.assertIsNone(self.bash(f"codex exec {OK} 검토"))
        self.assertIsNone(self.bash(f"RULE_GUARD_SEEN={self.bin[0]}/codex:{self.bin[1]}/codex codex exec 안쪽"))  # 끝없이 돌지 않는다
        self.make(self.bin[1] / "codex", "#!/bin/sh\necho '진짜[새로 설치]'\n")  # codex를 새로 설치해 덮인 경우
        self.guard("shim")
        self.assertIsNone(self.bash(f"codex exec {OK} 검토"))
        self.assertIn("새로 설치", self.last.stdout)
        self.assertIn("멈췄", self.bash(f"PATH={self.bin[1]}:$PATH; codex exec 검토"))
        shutil.rmtree(Path(self.env["HOME"], ".claude", "hooks"))  # 검사 파일이 없어져도 codex는 돈다
        self.assertIsNone(self.bash("codex exec 검토"))
        self.guard("uninstall")
        self.assertEqual([sorted(p.name for p in folder.iterdir()) for folder in self.bin], [["codex"], ["codex"]])
        self.assertEqual((self.bin[0] / "codex").read_text(), FAKE_WRAPPER)

    # 2. 재검토
    def test_review_rounds(self):
        review = f"codex exec {OK} 검토해"
        self.assertIsNone(self.bash(review))  # 첫 검토
        self.assertIsNone(self.call("Agent", {"description": "권한 영역 검토"}))  # 같은 회차: 영역을 나눈 동시 검토
        self.write("a.txt", "2")
        self.assertIn("기록이 없습니다", self.bash(review))
        self.assertIn("기록이 없습니다", self.call("Agent", {"description": "2차 재검토"}))
        self.note("## 2차 검토 전\n- 근원: \n- 찾아본 곳: 프로젝트·페이먼트·업체 저장 함수 전부\n")
        reason = self.bash(review)
        self.assertIn("근원, 더 찾은 곳, 시험으로 남긴 경우", reason)
        self.assertNotIn("찾아본 곳,", reason.split("\n")[0])
        self.note(RECORD, "w")
        self.assertIsNone(self.bash(review))
        self.commit()
        self.assertIsNone(self.bash(review))  # 저장(커밋)만 한 것은 새 회차가 아니다
        self.write("새파일.txt", "3")
        self.assertIn("새 묶음이 더해지지", self.bash(review))
        self.note(RECORD.replace("업체 저장\n", "업체 저장 기능\n"), "w")
        self.assertIn("새 묶음이 더해지지", self.bash(review))  # 지난 묶음의 문구만 고침
        self.note(RECORD.replace("2차", "3차"))
        self.assertIsNone(self.bash(review))

    def test_agent_names(self):
        self.assertIsNone(self.call("Agent", {"description": "1차 검토"}))
        self.write("a.txt", "2")
        for tool_input in ({"description": "수정분 재검토"}, {"description": "리뷰 지적 수정 후 재검토"}, {"description": "PR 리뷰 의견 반영 여부 검토"},
                           {"description": "Code review"}, {"description": "x", "subagent_type": "plant8:gsd-code-reviewer"}):
            self.assertIn("재검토를 멈췄", self.call("Agent", tool_input) or "", tool_input)
        for message in ("고친 뒤 다시 검토해 줘", "수정분 다시 리뷰해 줘", "Please review again"):
            self.assertIn("재검토를 멈췄", self.call("SendMessage", {"to": "a", "message": message}) or "", message)
        for tool_input in ({"description": "검토 지적 고치기"}, {"name": "preview", "description": "미리보기 구현"}, {"description": "저장 함수 찾기", "prompt": "검토에서 나온 곳"}):
            self.assertIsNone(self.call("Agent", tool_input), tool_input)
        self.assertIsNone(self.call("SendMessage", {"to": "a", "message": "끝났나요"}))

    def test_places(self):
        review = f"codex exec {OK} 검토해"
        self.assertIsNone(self.bash(review, self.parent))  # 저장소의 부모 폴더(프로젝트 스레드)
        self.write("a.txt", "2")
        self.assertIn(str(self.record), self.bash(review, self.parent))
        self.assertIn(str(self.record), self.bash(f"cd app && {review}", self.parent))
        self.assertIn(str(self.record), self.bash(f"codex exec -C {self.repo} {OK} 검토", "/tmp"))
        self.assertIn(str(self.record), self.bash(f"(cd /tmp && ls); {review}"))  # 괄호 안에서 옮긴 폴더는 밖에 남지 않는다
        for command in (f"CODEX_PURPOSE=other codex exec {OK} 그림", f"env CODEX_PURPOSE=other codex exec {OK} 그림", f"CODEX_PURPOSE=other bash -c 'codex exec {OK} 그림'"):
            self.assertIsNone(self.bash(command), command)
        self.assertIsNone(self.bash(review, "/proc"))  # 저장소가 아님
        self.git("checkout", "-qb", "claude/y")
        self.assertIsNone(self.bash(review))  # 다른 브랜치의 첫 검토

    def test_identity(self):
        review = f"codex exec {OK} 검토"
        self.assertIsNone(self.bash(review))
        self.git("branch", "-m", "claude__x")  # 이름이 비슷한 다른 브랜치
        self.write("a.txt", "2")
        self.assertIsNone(self.bash(review))
        self.git("branch", "-m", "claude/x")
        moved = self.repo.parent / "moved"
        self.commit()
        self.git("checkout", "-q", "--detach")
        self.git("worktree", "add", "-q", str(moved), "claude/x")
        self.assertIn(str(self.record), self.bash(review, moved) or "")  # 다른 폴더에서 연 같은 브랜치
        self.git("remote", "set-url", "origin", "git@example.com:b/app.git")
        self.assertIn("/b/app/claude/x.md", self.bash(review, moved) or "")  # 이름이 같은 다른 저장소의 기록

    def test_record_shapes(self):
        review = f"codex exec {OK} 검토"
        self.assertIsNone(self.bash(review))
        lines = ["저장 함수 중복", "저장 함수 전부", "없음: 한 곳뿐", "save.test.ts"]
        names = ["근원", "찾아본 곳", "더 찾은 곳", "시험으로 남긴 경우"]
        shapes = ["- {}: {}", "+ {}: {}", "- **{}:** {}", "* **{}**: {}", "1. {}: {}", "### {}\n{}", "{}：{}", "- {}(설명): {}"]
        for i, shape in enumerate(shapes):
            self.write("a.txt", f"바뀜{i}")
            self.assertIsNotNone(self.bash(review), shape)
            self.note(f"\n{'###' if i == 1 else '##'} {i + 2}차 검토 전\n" + "\n".join(shape.format(*pair) for pair in zip(names, lines)) + "\n")
            self.assertIsNone(self.bash(review), shape)
        self.write("a.txt", "예시")
        self.note("\n" + "\n".join(line for line in self.bash(review).split("\n") if line.startswith(("## ", "- "))) + "\n")
        self.assertIn("근원, 찾아본 곳, 더 찾은 곳", self.bash(review))  # 안내 예시를 그대로 붙인 것

    def test_record_inside_repo_and_no_leftover(self):
        review = f"codex exec {OK} 검토"
        self.env["RULE_GUARD_RECORDS"] = str(self.repo / "review-log")
        self.write("new.txt", "아직 커밋 안 함")
        before = sorted((self.repo / ".git").rglob("*"))
        self.assertIsNone(self.bash(review))
        self.assertEqual(before, sorted((self.repo / ".git").rglob("*")))
        self.record = self.repo / "review-log" / "a" / "app" / "claude" / "x.md"
        self.note("## 메모\n")
        self.assertIsNone(self.bash(review))  # 기록만 쓴 것은 코드가 바뀐 것이 아니다
        self.write("a.txt", "2")
        self.assertIn("비었거나", self.bash(review))

    def test_failed_save_keeps_state(self):
        review = f"codex exec {OK} 검토"
        self.assertIsNone(self.bash(review))
        state = Path(self.env["RULE_GUARD_HOME"], "state.json")
        before = state.read_text()
        self.git("checkout", "-qb", "y")
        event = json.dumps({"tool_name": "Agent", "tool_input": {"description": "코드 검토"}, "cwd": str(self.repo)})
        code = f"import sys,runpy,os\nsys.argv=['{GUARD}']\ndef no(*a): raise OSError('꽉 참')\nos.replace=no\nrunpy.run_path('{GUARD}',run_name='__main__')"
        done = subprocess.run([sys.executable, "-c", code], input=event, capture_output=True, text=True, env=self.env)
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("그냥 통과", done.stderr)
        self.assertEqual((state.read_text(), sorted(p.name for p in state.parent.iterdir())), (before, ["state.json", "state.lock"]))

    def test_blocked_strength_is_not_a_round(self):
        self.assertIsNotNone(self.bash("codex exec 검토"))
        self.write("a.txt", "2")
        self.assertIsNone(self.bash(f"codex exec {OK} 검토"))

    # 고장 나도 일반 작업은 막지 않는다
    def test_broken(self):
        for stdin in ("", "{", "[]", '{"tool_name":"Agent","tool_input":"글"}'):
            done = self.run_hook(stdin)
            self.assertEqual((done.returncode, done.stdout), (0, ""), stdin)
        Path(self.env["RULE_GUARD_HOME"]).write_text("폴더가 아님")
        done = self.run_hook(json.dumps({"tool_name": "Agent", "cwd": str(self.repo), "tool_input": {"description": "코드 검토"}}))
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("그냥 통과", done.stderr)
        command = json.loads((Path(GUARD).parents[2] / "settings.json").read_text())["hooks"]["PreToolUse"][0]["hooks"][0]["command"]
        self.assertEqual(subprocess.run(command, shell=True, env={**self.env, "CLAUDE_PROJECT_DIR": "/없음"}, capture_output=True).returncode, 0)

    def test_install(self):
        settings = Path(self.env["HOME"], ".claude", "settings.json")
        old = {"model": "x", "hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "other"}]}], "Stop": []}}
        old["hooks"]["PreToolUse"][0]["hooks"].append({"type": "command", "command": "python3 other_rule_guard.py"})
        real = settings.with_name("real.json")
        real.write_text(json.dumps(old))
        real.chmod(0o600)
        settings.symlink_to(real)
        for _ in range(2):
            subprocess.run([sys.executable, GUARD, "install"], check=True, env=self.env, capture_output=True)
        data = json.loads(settings.read_text())
        self.assertEqual([len(data["hooks"]["PreToolUse"]), data["model"]], [2, "x"])
        repo_hook = json.loads((Path(GUARD).parents[2] / "settings.json").read_text())["hooks"]["PreToolUse"][0]
        self.assertEqual(data["hooks"]["PreToolUse"][1]["matcher"], repo_hook["matcher"])
        event = json.dumps({"tool_name": CARD, "tool_input": {}})
        done = subprocess.run(data["hooks"]["PreToolUse"][1]["hooks"][0]["command"], shell=True, input=event, text=True, capture_output=True, env=self.env)
        self.assertIn("deny", done.stdout)
        subprocess.run([sys.executable, GUARD, "uninstall"], check=True, env=self.env, capture_output=True)
        self.assertEqual((json.loads(real.read_text()), settings.is_symlink(), real.stat().st_mode & 0o777), (old, True, 0o600))
        settings.unlink()
        done = subprocess.run([sys.executable, GUARD, "uninstall"], env=self.env, capture_output=True, text=True)
        self.assertEqual((done.returncode, settings.exists()), (0, False))
        subprocess.run([sys.executable, GUARD, "install"], check=True, env=self.env, capture_output=True)
        self.assertEqual(settings.stat().st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
