/**
 * 느려짐 한도 한 곳(10명 동시 이용 점검, 2026-12-28).
 * 경보는 「꺼짐·오류」만 보던 것을, 직원이 기다리는 일도 알리게 했다. 새 경보를 따로 만들지 않고(2026-12-24 사용자 결정 「경보 메일은 더 늘리지 않음」)
 * 이미 켜진 두 경보에 싣는다:
 *   - 웹: logSlow → severity ERROR 「[tag] 느림: …」 → 「인트라넷: 서버 오류 기록」 경보(deploy/alerts/server-errors.json)
 *   - 가져오기 작업: logWarn 「[sync] 경고: …」 → 「인트라넷: 가져오기 경고」 경보(deploy/alerts/sync-warning.json)
 * 한도를 바꾸려면 여기만 고친다.
 */
export const SLOW = {
  /** 저장 한 번(서버 액션 run·reply)이 이보다 오래 걸리면 남긴다. 화면이 멈춘 듯 보이기 시작하는 시간 */
  saveMs: 5_000,
  /** DB 연결 하나를 이보다 오래 기다리면 남긴다(db.takeConn. 기다리는 한도는 db.DB_LIMITS.acquireMs) */
  acquireMs: 2_000,
  /** 15분 가져오기 합치기가 직원 저장과 겹치는 표를 이보다 오래 잠그면 남긴다(그동안 저장이 기다린다. 잠금 대기 한도는 db.DB_LIMITS.lockWaitSec) */
  syncLockSec: 5,
} as const;

/** 걸린 시간을 사람이 읽는 글자로 (예: 6.2초) */
export const secText = (ms: number) => `${Math.round(ms / 100) / 10}초`;

/** 합치기가 표를 한도보다 오래 잠갔으면 경고할 글. 반올림하지 않은 시간으로 견준다(5.04초가 「5초」로 줄어 지나가지 않게) */
export const lockWarning = (ms: number) =>
  ms > SLOW.syncLockSec * 1000
    ? `합치기가 표를 ${(ms / 1000).toFixed(2)}초 잠가 그동안 직원 저장이 기다렸습니다(한도 ${SLOW.syncLockSec}초). 계속되면 근무 시간 화면이 느려집니다`
    : null;
