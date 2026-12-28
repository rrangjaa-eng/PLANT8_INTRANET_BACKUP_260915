"""python3 .claude/hooks/rule-guard/test_rule_guard.py — 훅을 실제로 띄워 막힘·통과를 본다."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GUARD = str(Path(__file__).with_name("rule_guard.py"))
OK = "-m gpt-x --effort medium"
CAUSE = "같은 원인: 저장 함수가 두 벌 / 찾아본 곳 저장 함수 전부 / 더 찾은 곳 없음 / 시험 save.test.ts"


class Guard(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.parent, self.repo, self.state = root / "work", root / "work" / "app", root / "state"
        self.repo.mkdir(parents=True)
        self.env = {**os.environ, "RULE_GUARD_HOME": str(self.state), "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null"}
        self.git("init", "-q", "-b", "claude/x")
        self.commit("처음")

    def git(self, *args, repo=None):
        subprocess.run(["git", "-C", str(repo or self.repo), "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", *args], check=True, env=self.env)

    def commit(self, message, repo=None):
        self.git("commit", "-q", "--allow-empty", "-m", message, repo=repo)

    def add_repo(self, name):
        repo = self.parent / name
        repo.mkdir()
        self.git("init", "-q", "-b", "claude/x", repo=repo)
        self.commit("처음", repo)
        return repo

    def agent(self, description, prompt="", cwd=None):
        return self.call("Agent", {"description": description, "prompt": prompt}, cwd or self.parent)

    def hook(self, stdin):
        return subprocess.run([sys.executable, GUARD], input=stdin, capture_output=True, text=True, env=self.env)

    def call(self, tool, given, cwd=None):
        done = self.hook(json.dumps({"tool_name": tool, "tool_input": given, "cwd": str(cwd or self.repo)}))
        self.assertEqual(done.returncode, 0)
        return json.loads(done.stdout)["hookSpecificOutput"]["permissionDecisionReason"] if done.stdout else None

    def bash(self, command, cwd=None):
        return self.call("Bash", {"command": command}, cwd)

    def test_card(self):
        for tool in ("mcp__hearthbot__request_decision", "mcp__hearthbot__ask_decision"):
            self.assertIn("비어", self.call(tool, {"question": "?"}))
            self.assertIn("비어", self.call(tool, {"context": " \n "}))
            self.assertIn("너무 짧", self.call(tool, {"context": "배포할까요"}))
            self.assertIsNone(self.call(tool, {"context": "가" * 80}))
        self.assertIsNone(self.call("mcp__hearthbot__close_decision", {}))

    def test_codex_blocked(self):
        for command in (
            "codex exec 검토해", "codex exec -m gpt-x 검토해", "codex exec --effort medium 검토해", "codex exec -m gpt-x --effort high 검토",
            "codex exec -m gpt-x -c model_reasoning_effort=\"xhigh\" 검토", "codex review --base main", "codex -m gpt-x exec 검토",
            "cd app && timeout 900 codex exec -m gpt-x 검토 > out.txt 2>&1", "for i in 1 2; do (X=1 codex exec 검토 &) ; done",
            "git status # 확인\ncodex exec 검토", "codex exec - <<'E'\n내용 --effort medium -m x\nE", "codex exec \\\n -m gpt-x 검토", "cat > a.md <<'E'\nit's\nE\ncodex exec 검토", "cat <<A > a; cat <<'B'\n하나\nA\n둘\nB\ncodex exec 검토", "codex exec -m gpt-x -- --effort medium",
            "codex exec \"$(cat p.txt)\"", "codex exec -- \"$PROMPT\"", "codex exec - <<'E'\n권한 비트 (1 << 3) 변경을 검토해줘\nE", "codex exec 작업 # -m gpt-x --effort medium", f"codex exec {OK} 하나 && codex exec 둘",
        ):
            self.assertIn("코덱스 실행을 멈췄", self.bash(command) or "", command)

    def test_codex_passes(self):
        for command in (
            f"codex exec {OK} 검토", "codex exec -mgpt-x -cmodel_reasoning_effort=medium 검토", "codex exec --model=gpt-x --effort=medium 검토",
            "codex review -c model=gpt-x -c 'model_reasoning_effort=\"medium\"' --base main", f"codex exec 2>&1 {OK} 검토 | tail -3",
            "codex exec $OPTS 검토", "codex exec -m $M --effort $E 검토", "codex exec $(cat o.txt) 검토",  # 알 수 없으면 통과
            "codex --version", "codex debug models", "codex login --device-auth", "codex exec --help", "codex debug exec",
            "codex exec review --help", "codex exec --json --help", f"codex exec {OK} 작업 # --effort high 말고", f"codex exec {OK} '#1 고치기' # it's",
            # 실행이 아니라 글
            "git commit -m 'codex exec --effort high 막기'", "grep -rn 'codex exec' .", "echo codex exec", "cat > a.md <<'E'\ncodex exec 검토\nE", "cat <<E\nE\ntrue", f"cat <<A > a; cat <<'B'\nit's\nA\ncodex exec\nB\ncodex exec {OK} 작업", "echo '따옴표 안 닫힘; codex exec",
        ):
            self.assertIsNone(self.bash(command), command)

    def test_review_rounds(self):
        review = f"codex exec {OK} 검토"
        self.commit("고침")
        self.assertIsNone(self.bash(review))  # 첫 검토
        self.assertIsNone(self.call("Agent", {"description": "권한 영역 검토"}))  # 같은 커밋: 영역을 나눈 동시 검토
        self.commit("지적 고침")
        for blocked in (self.bash(review), self.bash(review, self.parent), self.bash(f"cd app && {review}", self.parent), self.bash(f"codex exec -C {self.repo} {OK} 검토", "/tmp"),
                        self.bash(f"codex exec {OK} - <<'E'\n고친 부분을 검토해라\nE"),
                        self.call("Agent", {"description": "수정분 재검토"}), self.call("Agent", {"description": "Code review"}),
                        self.call("Agent", {"description": "x", "subagent_type": "plant8:gsd-code-reviewer"})):
            self.assertIn("「같은 원인:」 줄이 없습니다", blocked or "")
        for passed in (self.bash(f"codex exec {OK} 그림"), self.call("Agent", {"description": "재검토 지적 수정"}), self.call("Agent", {"description": "프리뷰"}), self.call("Agent", {"description": "Live preview"})):
            self.assertIsNone(passed)
        for command in (f"git diff > review.patch && codex exec {OK} 문서화", f"git status -- review.md; codex exec {OK} -o /tmp/review.md 문서화",
                        f"codex exec {OK} --output-last-message=review.md 문서화", f"codex exec {OK} -oreview.md 문서화",
                        f"codex exec {OK} - <<'E'\n문서화\nE\ncat review.md", f"cat review.md; codex exec {OK} 문서화",
                        f"git commit -qm '{CAUSE}' && codex exec {OK} 검토"):  # 다른 명령의 낱말, 앞에서 커밋이 바뀌는 명령
            self.assertIsNone(self.bash(command), command)
        for command in (f"codex exec {OK} - < review.txt", f"echo 검토 | codex exec {OK} -", f"cat <<'E' | codex exec {OK} -\n변경분 검토\nE",
                        f"codex exec {OK} \"$(cat <<'E'\n변경분 검토\nE\n)\"", f"codex exec {OK} -- '- 변경분 검토\n- 버그만'", f"git checkout -- a; {review}"):
            self.assertIsNotNone(self.bash(command), command)
        self.commit("같은 원인: <근원> / 찾아본 곳 <화면·파일>")  # 안내 예시 그대로
        self.assertIsNotNone(self.bash(review))
        self.commit(f"더함\n\n{CAUSE}")
        self.assertIsNone(self.bash(review))
        self.commit("또 고침")
        self.assertIsNotNone(self.bash(review))  # 지난 회차의 줄은 세지 않는다
        self.assertIsNotNone(self.bash("codex exec 검토"))
        self.git("checkout", "-qb", "claude/y")
        self.assertIsNone(self.bash(review))  # 다른 브랜치의 첫 검토
        next(p for p in self.state.iterdir() if p.read_text()).write_text("없는커밋")
        self.commit("고침")
        self.assertEqual(self.hook("{}").stdout, "")

    def test_blocked_is_not_a_review(self):
        self.assertIsNotNone(self.bash(f"codex exec {OK} 검토 && codex exec 문서화"))
        self.commit("고침")
        self.assertIsNone(self.bash(f"codex exec {OK} 검토"))

    def test_two_folders(self):
        review = f"codex exec {OK} 검토"
        self.assertIsNone(self.bash(review))
        self.commit("고침")
        other = self.parent / "other"
        self.git("worktree", "add", "-q", "-b", "claude/z", str(other))
        self.assertIsNone(self.bash(f"codex exec {OK} 시험 && codex exec -C {other} {OK} 검토"))
        self.assertIsNone(self.bash(f"(cd {self.repo} && git status) && {review}", other))
        self.assertIsNotNone(self.bash(f"(cd {other} && git status) && {review}"))

    def test_many_repos_finds_the_named_one(self):
        """프로젝트 스레드의 작업 폴더 아래 저장소가 둘 이상일 때도 재검토를 알아본다."""
        other = self.add_repo("CEO_REPORT")
        self.assertIsNone(self.agent("검토", f"{self.repo} 의 바뀐 곳을 봐줘"))
        self.commit("고침")
        codex = f"codex exec {OK}"
        for blocked in (
            self.agent("재검토", f"{self.repo}/src/a.ts를 봐줘"), self.agent("app 재검토"), self.agent("재검토", "저장소는 app입니다"),
            self.agent("app 재검토", f"{other} 를 참고해"),  # 설명에 적힌 것이 먼저
            self.agent("재검토", f"{self.repo}", other), self.agent("app 재검토", "", other), self.agent("재검토", f"{self.repo}", "/usr"),
            self.agent("재검토", f"{other} 를 참고해 {self.repo} 를 봐줘", self.repo),
            self.agent("app@claude/x 재검토", "src/CEO_REPORT/index.ts 확인"), self.agent("app@HEAD 재검토", "GET /home 응답 확인"),
            self.agent("검토", "../app 변경 검토", other), self.agent("검토", f"{self.repo}/src/CEO_REPORT/a.ts 검토", other), self.agent("me/app PR 3 재검토"),
            self.agent("재검토", "https://github.com/me/app/pull/3 을 봐줘"), self.agent("재검토", "app 을 봐줘. 로그: GET /" + "x" * 5000),
            self.bash(f"pushd ../CEO_REPORT && git status && popd && {codex} 검토"), self.bash(f"cd ../CEO_REPORT; cd -; {codex} 검토"),
            self.bash(f"{codex} 'app 검토'", self.parent), self.bash(f"pushd app && {codex} 검토", self.parent),
        ):
            self.assertIn("app 저장소의 지난 검토", blocked or "")
        self.env["HOME"] = str(self.parent)
        for command in (f"cd ~/app && {codex} 검토", f"cd $HOME/app; {codex} 검토", f'cd "${{HOME}}/app" && {codex} 검토', f"{codex} -C ~/app 검토", f"{codex} '~/app 검토'"):
            self.assertIn("app 저장소의 지난 검토", self.bash(command, "/usr") or "", command)

    def test_many_repos_never_blames_the_wrong_one(self):
        """app에 기록 없는 커밋이 있어도 다른 저장소의 검토는 막지 않는다."""
        other = self.add_repo("CEO_REPORT")
        (other / "src" / "app").mkdir(parents=True)
        self.assertIsNone(self.agent("app 검토"))
        self.commit("고침")
        codex = f"codex exec {OK}"
        for passed in (
            self.agent("CEO_REPORT 검토"), self.agent("ceo_report를 검토"), self.agent("검토", f"{other}/a.md 를 봐줘"), self.agent("검토", f"{other}", self.repo),
            self.agent("CEO_REPORT 검토", "", self.repo), self.agent("CEO_REPORT 검토", f"{self.repo} 를 참고해"), self.agent("검토", "app을 참고해", other),
            self.agent("검토", "web-app, app.py, my_app 을 봐줘", other), self.bash(f"cd CEO_REPORT && {codex} 검토", self.parent), self.bash(f"{codex} -C {other} 검토", self.repo),
            self.bash(f"{codex} '{self.repo} 를 참고해 검토'", other),
            self.agent("CEO_REPORT@main 검토", "src/app/page.tsx 확인"), self.agent("검토", "src/app 폴더와 CEO_REPORT 를 봐줘"),
            self.bash(f"cd ../CEO_REPORT; (cd ../app && cd src && git status); cd -; {codex} 검토", other),
            self.agent("검토", "../CEO_REPORT 변경 검토", self.repo), self.agent("검토", f"{other}/src/app/a.ts 검토", self.repo),
            self.agent("검토", "CEO_REPORT/src/app/a.ts 를 봐줘"), self.bash(f"pushd ../app && git status && popd && {codex} 검토", other),
            self.agent("검토", "/tmp/files/문서.md 를 봐줘"), self.agent("문구 검토", "저장소 없음. app 제품 이름을 봐줘"),
            self.bash(f'{codex} "검토 $(cat p.txt)"', self.parent), self.bash(f"{codex} 검토 < p.txt", self.parent), self.bash(f'cd "$DIR" && {codex} 검토', self.parent),
        ):
            self.assertIsNone(passed)
        self.assertIsNotNone(self.agent("app 재검토"))  # 다른 저장소를 검토해도 app의 기록은 그대로
        self.commit("고침", other)
        self.assertIn("CEO_REPORT 저장소의 지난 검토", self.agent("CEO_REPORT 재검토") or "")
        self.commit(CAUSE, other)
        self.assertIsNone(self.agent("CEO_REPORT 재검토"))

    def test_many_repos_unnamed(self):
        (self.parent / ".cache").mkdir()
        self.git("init", "-q", repo=self.parent / ".cache")
        self.assertIsNone(self.agent("검토"))  # 숨은 폴더는 세지 않아 저장소가 하나다
        self.add_repo("CEO_REPORT")
        for stopped in (self.agent("검토", "바뀐 곳을 봐줘"), self.agent("검토", "GET /orders 응답을 봐줘"), self.agent("검토", "GET /home 응답을 봐줘"), self.bash(f"codex exec {OK} 검토", self.parent)):
            self.assertIn("CEO_REPORT, app", stopped or "")
        self.assertIsNone(self.agent("문서 정리", "바뀐 곳을 봐줘"))

    def test_merge_and_rebase(self):
        review = f"codex exec {OK} 검토"

        def change(name, message):
            (self.repo / name).write_text(message)
            self.git("add", "-A")
            self.commit(message)

        self.git("branch", "base")
        change("a", f"고침1\n\n{CAUSE}")
        self.assertIsNone(self.bash(review))
        change("b", "고침2")
        self.git("checkout", "-q", "base")
        change("c", f"다른 작업\n\n{CAUSE}")
        self.git("update-ref", "refs/remotes/origin/main", "base")
        self.git("checkout", "-q", "claude/x")
        self.git("rebase", "-q", "base")
        self.assertIsNotNone(self.bash(review))  # 리베이스로 옮겨 적힌 지난 줄과 main의 줄은 세지 않는다
        self.git("checkout", "-qb", "fix")
        change("d", f"고침3\n\n{CAUSE}")
        self.git("checkout", "-q", "claude/x")
        self.git("merge", "-q", "--no-ff", "-m", "합침", "fix")
        self.assertIsNone(self.bash(review))  # 합친 브랜치의 줄은 센다
        self.git("checkout", "-q", "base")
        change("e", "main 새 커밋")
        self.git("update-ref", "refs/remotes/origin/main", "base")
        self.git("checkout", "-q", "claude/x")
        self.git("merge", "-q", "-m", "main 합침", "base")
        self.assertIsNone(self.bash(review))  # main을 받기만 한 것은 고친 것이 아니다
        self.git("checkout", "-qb", "fix2")
        change("g", "고침4")
        self.git("checkout", "-q", "claude/x")
        self.git("merge", "-q", "--no-ff", "-m", CAUSE, "fix2")
        self.assertIsNone(self.bash(review))  # 합친 커밋 자체에 적은 줄
        self.git("update-ref", "-d", "refs/remotes/origin/main")
        self.git("branch", "-m", "base", "main")
        self.git("checkout", "-q", "main")
        change("h", "로컬 main 새 커밋")
        self.git("checkout", "-q", "claude/x")
        self.git("merge", "-q", "--no-ff", "-m", "main 합침", "main")
        self.assertIsNone(self.bash(review))
        change("f", "같은 원인: <button> 타입 누락 / 찾아본 곳 폼")
        self.assertIsNone(self.bash(review))

    def test_unknown_commit_and_no_repo_pass(self):
        review = f"codex exec {OK} 검토"
        self.assertIsNone(self.bash(review))
        for seen in self.state.iterdir():
            seen.write_text("0" * 40)  # 기록한 커밋이 없어짐(다시 쓴 이력)
        self.commit("고침")
        self.assertIsNone(self.bash(review))
        self.assertIsNone(self.bash(review, "/proc"))
        self.git("checkout", "-q", "--detach")
        self.assertIsNone(self.bash(review))

    def test_broken_passes(self):
        for stdin in ("", "{", "[]", "{}", '{"tool_name":"Agent","tool_input":"글"}', '{"tool_name":"Bash","tool_input":{}}'):
            done = self.hook(stdin)
            self.assertEqual((done.returncode, done.stdout), (0, ""), stdin)
        self.state.write_text("폴더가 아님")
        self.assertIsNone(self.bash(f"codex exec {OK} 검토"))

    def test_install_command_runs_only_in_cloud(self):
        """README에 적은 연결 명령을 그대로 돌린다: 클라우드면 프로젝트 밖에서도 막고, PC에서는 쉰다."""
        block = re.search(r"```json\n(.*?)```", Path(GUARD).with_name("README.md").read_text(encoding="utf-8"), re.S)
        command = json.loads(block[1])["hooks"][0]["command"]
        plugin = self.parent / "plugin"
        (plugin / "hooks").mkdir(parents=True)
        shutil.copy(GUARD, plugin / "hooks")
        stdin = json.dumps({"tool_name": "Bash", "tool_input": {"command": "codex exec 작업"}, "cwd": str(self.repo)})
        base = {k: v for k, v in self.env.items() if k not in ("CLAUDE_CODE_REMOTE", "CLAUDE_CODE_PROJECTS_SESSION")}
        for extra, blocks in (
            ({"CLAUDE_CODE_REMOTE": "true"}, True), ({"CLAUDE_CODE_REMOTE": "true", "CLAUDE_CODE_PROJECTS_SESSION": "1"}, True),
            ({}, False), ({"CLAUDE_CODE_REMOTE": "false"}, False), ({"CLAUDE_CODE_REMOTE": "true", "CLAUDE_PLUGIN_ROOT": "/없음"}, False),
        ):
            done = subprocess.run(["sh", "-c", command], input=stdin, capture_output=True, text=True, env={**base, "CLAUDE_PLUGIN_ROOT": str(plugin), **extra})
            self.assertEqual((done.returncode, '"deny"' in done.stdout), (0, blocks), extra)


if __name__ == "__main__":
    unittest.main()
