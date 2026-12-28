/**
 * 되살리기 스크립트(deploy/restore-db.sh)를 돌리는 시험용 가짜 curl·sleep. 가짜 gcloud 와 같은 폴더(PATH 앞)에 둔다.
 * 실제 웹에 닿지 않고, 몇 분 기다리는 되풀이도 바로 돈다(sleep 은 부른 것만 적는다).
 * 스크립트가 gcloud 에 넘긴 표시(SCHEMA_REFRESHED_AT)를 gcloudLog 에서 읽어 웹처럼 답한다.
 */
import fs from "node:fs";
import path from "node:path";

/** oldAnswers: 새 웹이 답하기 전에 예전 버전이 답하는 횟수. Infinity 면 끝까지 새 웹이 답하지 않는다. down: 예전 버전 대신 503(curl 실패). slow: 답하기까지 걸리는 초(--max-time 을 모르는 늦은 답). cutOff: 글자는 다 보내고 시간 초과(28)로 끝남 */
export function fakeReady(dir: string, gcloudLog: string, { oldAnswers = 0, down = false, slow = 0, cutOff = false } = {}) {
  const n = path.join(dir, "curl-count");
  fs.writeFileSync(path.join(dir, "curl"), `#!/usr/bin/env bash
case "$*" in *" https://web.example.invalid/api/ready") ;; *) echo "모르는 주소: $*" >&2; exit 99;; esac
echo "curl $*" >> "${gcloudLog}"
echo x >> "${n}"
${slow ? `/bin/sleep ${slow}` : ""}
if [ "$(wc -l < "${n}")" -le ${Number.isFinite(oldAnswers) ? oldAnswers : 1e6} ]; then
  ${down ? "exit 22" : "echo 1700000000-1; exit 0"}
fi
sed -n 's/.*SCHEMA_REFRESHED_AT=\\([^ ]*\\).*/\\1/p' "${gcloudLog}" | tail -1
${cutOff ? "exit 28" : ""}
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "sleep"), `#!/usr/bin/env bash\necho "sleep $*" >> "${gcloudLog}"\n`, { mode: 0o755 });
}
/** 가짜 gcloud 의 case 한 줄: 웹 주소를 묻는 명령에 답한다 */
export const READY_URL_CASE = `*"run services describe"*"value(status.url)"*) echo https://web.example.invalid; exit 0;;`;
