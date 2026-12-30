/*
 * 잠그고 다시 확인.
 * 수정 저장은 모두 고칠 행을 트랜잭션 안에서 잠가(FOR UPDATE) 읽은 뒤, 화면을 열 때 받은 지문(_ver)과 견준다.
 * 예전엔 프로젝트·법인카드 저장이 잠그기 전에 지문을 견줘, 그 틈에 15분 가져오기가 예전 인트라넷의 수정을 넣으면
 * 견줌은 통과하고 저장은 옛 화면 값으로 모든 칸을 덮었다. 업체·클라이언트·직원은 지문 자체가 없어 뒤 사람이 앞 사람 것을 말없이 덮었다.
 * tests/fresh.test.ts 가 수정 저장 함수마다 이 함수를 거치는지, 저장하는 칸이 지문 칸에 들어 있는지 본다.
 */
import type { PoolConnection } from "mysql2/promise";
import { needsFreshReads, one } from "./db";
import { FormError } from "./form";
import { sameVer, STALE_SAVE, verOf } from "./ver";

/** 지문 견주기(삭제는 stale 에 STALE_DELETE, tests/stale-delete.test.ts): 잠근 뒤 읽은 지금 값(now)의 지문이 화면이 보낸 지문(sent)과 다르면 저장하지 않는다 */
export function checkSeen(sent: string, now: object | null | undefined, keys: readonly string[], stale: string = STALE_SAVE): void {
  if (!sameVer(sent, verOf(now, [...keys]))) throw new FormError(stale);
}

/**
 * 고칠 행 하나를 잠가 읽고 지문을 견준다. 없으면 gone 으로 멈춘다.
 * open: 지금 고칠 수 있는 자료인지(승인으로 잠겼는지 등) 보고 아니면 던진다. 지문보다 먼저 본다: 승인도 지문을 바꾸므로 지문을 먼저 보면
 * 더는 고칠 수 없는 자료에 「다시 채웠으니 한 번 더 저장해 주세요」라고 알렸다(3차 검토 4와 같은 원인).
 * more: 이 행과 함께 보이고 함께 고치는 다른 표의 칸(나눈 계좌, 사용 중지 등). 잠근 뒤 읽어 행에 합친 다음 지문을 견주고, 변경 기록의 before 도 이 모습이다.
 * 예전엔 행 한 줄만 보아, 옆 표에 따로 적은 칸이 바뀐 것을 지문이 모르고 변경 기록에는 바뀌지 않은 칸이 바뀐 것으로 남았다(4차 검토 12·13).
 * table·key 는 코드에 적힌 이름만 받는다(화면 값으로 만들지 않는다).
 */
export async function lockFresh<T extends object>(
  c: PoolConnection,
  /** cols: 읽을 칸(기본 전부). 비밀번호 같은 칸이 있는 표는 보여 줄 칸만 읽는다(돌려준 행이 변경 기록에 남는다) */
  q: { table: string; key: string; id: number; seen: string; keys: readonly string[]; gone: string | FormError; cols?: string; open?: (row: T) => void; more?: (row: T) => Promise<object | undefined>; /** more 가 스스로 잠가 읽는다(FOR UPDATE). 아니면 문장마다 새로 읽는 트랜잭션이어야 한다 */ moreLocks?: true; /** 지문이 다를 때의 글. 삭제는 ver.STALE_DELETE */ stale?: string },
): Promise<T> {
  if (q.more && !q.moreLocks) needsFreshReads(c);
  const locked = await one<T>(`SELECT ${q.cols ?? "*"} FROM ${q.table} WHERE ${q.key} = ? FOR UPDATE`, [q.id], c);
  if (!locked) throw typeof q.gone === "string" ? new FormError(q.gone) : q.gone;
  const row = q.more ? { ...locked, ...(await q.more(locked)) } : locked;
  q.open?.(row);
  checkSeen(q.seen, row, q.keys, q.stale);
  return row;
}
