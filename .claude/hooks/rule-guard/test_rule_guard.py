"""python3 .claude/hooks/rule-guard/test_rule_guard.py — 훅을 실제로 띄워 막힘·통과를 본다."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GUARD = str(Path(__file__).with_name("rule_guard.py"))
CARD = "mcp__hearthbot__request_decision"
OK = "-m gpt-x -c model_reasoning_effort=medium"
RECORD = "## 2차 검토 전\n- 근원: 저장 함수가 두 벌이라 한쪽만 고쳐짐\n- 찾아본 곳: 프로젝트·페이먼트·업체 저장 함수 전부\n- 더 찾은 곳: 업체 저장\n- 시험으로 남긴 경우: save.test.ts\n"


class Guard(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.parent, self.repo = root / "work", root / "work" / "app"
        self.repo.mkdir(parents=True)
        self.env = {**os.environ, "HOME": str(root), "RULE_GUARD_HOME": str(root / "state"), "RULE_GUARD_RECORDS": str(root / "log"),
                    "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null"}
        self.git("init", "-q", "-b", "claude/x")
        self.write("a.txt", "1")
        self.commit()
        self.record = root / "log" / "app" / "claude__x.md"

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

    def bash(self, command, cwd=None):
        return self.call("Bash", {"command": command}, cwd)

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
        for command in (
            "codex exec 검토해", "codex exec -m gpt-x 검토해", "codex exec -c model_reasoning_effort=medium 검토해",
            "codex exec -m gpt-x -c model_reasoning_effort=high 검토해", "codex exec -m gpt-x --effort xhigh 검토해",
            'cd app && timeout 600 codex exec -m gpt-x -c model_reasoning_effort="ultra" - < p.txt', "codex review --base main",
            f"codex exec {OK} a & codex exec -m gpt-x b", 'R=$(codex exec "검토")', 'R="$(codex exec 검토)"', "bash -lc 'codex exec 검토'",
            "for i in 1 2; do codex exec $i; done", "E=high; codex exec -m gpt-x --effort $E 검토", "codex exec -m $M --effort medium 검토",
            "my_timeout 330 codex exec 검토", "codex -m gpt-x exec 검토", "cat <<'X' > p.txt\n고쳐 don't\nX\ncodex exec - < p.txt",
        ):
            self.assertIn("코덱스 실행을 멈췄", self.bash(command) or "", command)
        self.write("r.sh", "#!/bin/bash\ncodex exec 검토\n")
        self.assertIn("코덱스 실행을 멈췄", self.bash("bash r.sh"))

    def test_codex_passes(self):
        for command in (
            f"codex exec {OK} 검토해", 'codex exec --model gpt-x -c model_reasoning_effort="medium" 검토', "codex exec -m gpt-x --effort medium 검토",
            "codex exec -m=gpt-x --effort=medium 검토", "codex review -c model=gpt-x -c 'model_reasoning_effort=\"medium\"' --base main",
            "M=gpt-x; codex exec -m $M --effort medium 검토", f"nohup codex exec {OK} - < p.txt > o.txt 2>&1 &",
            "codex --version", "codex debug models", "codex login --device-auth", "codex exec --help", "which codex", "grep -r 'codex exec' .",
            "echo codex exec", "git commit -m 'codex exec 검토 반영'", "npm test", "bash 없는파일.sh", "ls", "echo \"닫히지 않은 따옴표",
        ):
            self.assertIsNone(self.bash(command), command)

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
        self.assertIn("새로 쓰이지 않았습니다", self.bash(review))
        self.note(RECORD.replace("2차", "3차"))
        self.assertIsNone(self.bash(review))

    def test_agent_names(self):
        self.assertIsNone(self.call("Agent", {"description": "1차 검토"}))
        self.write("a.txt", "2")
        for tool_input in ({"description": "수정분 재검토"}, {"description": "Code review"}, {"description": "x", "subagent_type": "plant8:gsd-code-reviewer"}):
            self.assertIn("재검토를 멈췄", self.call("Agent", tool_input) or "", tool_input)
        self.assertIn("재검토를 멈췄", self.call("SendMessage", {"to": "a", "message": "고친 뒤 다시 검토해 줘"}))
        for tool_input in ({"description": "검토 지적 고치기"}, {"description": "저장 함수 찾기", "prompt": "검토에서 나온 곳"}):
            self.assertIsNone(self.call("Agent", tool_input), tool_input)
        self.assertIsNone(self.call("SendMessage", {"to": "a", "message": "끝났나요"}))

    def test_places(self):
        review = f"codex exec {OK} 검토해"
        self.assertIsNone(self.bash(review, self.parent))  # 저장소의 부모 폴더(프로젝트 스레드)
        self.write("a.txt", "2")
        self.assertIn(str(self.record), self.bash(review, self.parent))
        self.assertIn(str(self.record), self.bash(f"cd app && {review}", self.parent))
        self.assertIn(str(self.record), self.bash(f"codex exec -C {self.repo} {OK} 검토", "/"))
        self.assertIsNone(self.bash(f"CODEX_PURPOSE=other codex exec {OK} 그림"))
        self.assertIsNone(self.bash(review, "/"))  # 저장소가 아님
        self.git("checkout", "-qb", "claude/y")
        self.assertIsNone(self.bash(review))  # 다른 브랜치의 첫 검토

    def test_blocked_strength_is_not_a_round(self):
        self.assertIsNotNone(self.bash("codex exec 검토"))
        self.write("a.txt", "2")
        self.assertIsNone(self.bash(f"codex exec {OK} 검토"))

    # 고장 나도 일반 작업은 막지 않는다
    def test_broken(self):
        for stdin in ("", "{", "[]", '{"tool_name":"Bash","tool_input":{"command":5}}'):
            done = self.run_hook(stdin)
            self.assertEqual((done.returncode, done.stdout), (0, ""), stdin)
        Path(self.env["RULE_GUARD_HOME"]).write_text("폴더가 아님")
        done = self.run_hook(json.dumps({"tool_name": "Bash", "cwd": str(self.repo), "tool_input": {"command": f"codex exec {OK} 검토"}}))
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertIn("그냥 통과", done.stderr)
        command = json.loads((Path(GUARD).parents[2] / "settings.json").read_text())["hooks"]["PreToolUse"][0]["hooks"][0]["command"]
        self.assertEqual(subprocess.run(command, shell=True, env={**self.env, "CLAUDE_PROJECT_DIR": "/없음"}, capture_output=True).returncode, 0)

    def test_install(self):
        settings = Path(self.env["HOME"], ".claude", "settings.json")
        settings.parent.mkdir()
        old = {"model": "x", "hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "other"}]}], "Stop": []}}
        settings.write_text(json.dumps(old))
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
        self.assertEqual(json.loads(settings.read_text()), old)


if __name__ == "__main__":
    unittest.main()
