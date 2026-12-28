/**
 * 되살리기 스크립트(deploy/restore-db.sh) 시험용 가짜 버킷: 잠금 파일(state/restore-lock.txt) 하나를 폴더의 bucket-lock 으로 흉내 낸다.
 * 가짜 gcloud(bash)의 앞머리에 넣는다. 「없을 때만 만들기」(--if-generation-match=0)는 진짜처럼 둘이 동시에 해도 하나만 된다(set -C).
 */
export const fakeState = (dir: string) => `L="${dir}/bucket-lock"
case "$*" in
  "storage cp --if-generation-match=0 - "*/state/restore-lock.txt) v="$(cat)"; ( set -C; printf '%s' "$v" > "$L" ) 2>/dev/null || { echo "HTTPError 412: conditionNotMet" >&2; exit 1; }; exit 0;;
  "storage cp - "*/state/restore-lock.txt) v="$(cat)"; printf '%s' "$v" > "$L"; exit 0;;
  "storage cat "*/state/restore-lock.txt) [ -e "$L" ] || { echo "ERROR: The following URLs matched no objects or files" >&2; exit 1; }; cat "$L"; exit 0;;
  "storage rm "*/state/restore-lock.txt*) rm "$L" 2>/dev/null && exit 0; echo "ERROR: The following URLs matched no objects or files" >&2; exit 1;;
esac
`;
/** 잠금 한 줄(이름표 시작시각 상태 가져오기를껐나) */
export const LOCK_RUN = "111-222 2026-12-28T15:00 run 1", LOCK_STOP = "111-222 2026-12-28T15:00 stop 1";
