/*
 * 잠그고 다시 확인.
 * 수정 저장은 모두 고칠 행을 트랜잭션 안에서 잠가(FOR UPDATE) 읽은 뒤, 화면을 열 때 받은 지문(_ver)과 견준다.
 * 예전엔 프로젝트·법인카드 저장이 잠그기 전에 지문을 견줘, 그 틈에 15분 가져오기가 예전 인트라넷의 수정을 넣으면
 * 견줌은 통과하고 저장은 옛 화면 값으로 모든 칸을 덮었다. 업체·클라이언트·직원은 지문 자체가 없어 뒤 사람이 앞 사람 것을 말없이 덮었다.
 * tests/fresh.test.ts 가 수정 저장 함수마다 이 함수를 거치는지, 저장하는 칸이 지문 칸에 들어 있는지 본다.
 */
import type { PoolConnection } from "mysql2/promise";
import { one } from "./db";
import { FormError } from "./form";
import { sameVer, STALE_DELETE, STALE_SAVE, verOf } from "./ver";

/** 지문 견주기: 잠근 뒤 읽은 지금 값(now)의 지문이 화면이 보낸 지문(sent)과 다르면 저장하지 않는다 */
export function checkSeen(sent: string, now: object | null | undefined, keys: readonly string[]): void {
  if (!sameVer(sent, verOf(now, [...keys]))) throw new FormError(STALE_SAVE);
}

/**
 * 지우기 전 지문 견주기: 삭제 단추를 그릴 때 본 내용과 지금 내용이 다르면 지우지 않는다. 지우는 트랜잭션에서 행을 잠근 뒤 부른다.
 * 삭제 단추는 모두 지문(_ver)을 보내고 삭제 동작은 모두 이것(또는 저장과 같은 견주기)을 거친다(tests/stale-delete.test.ts).
 * 예전엔 저장만 견주고 삭제는 번호만 보내, 옛 화면에서 누른 삭제가 다른 직원이 방금 고친 내용을 말없이 지웠다.
 */
export function checkDelete(sent: string, now: object | null | undefined, keys: readonly string[]): void {
  if (now && !sameVer(sent, verOf(now, [...keys]))) throw new FormError(STALE_DELETE);
}

/**
 * 고칠 행 하나를 잠가 읽고 지문을 견준다. 없으면 gone 으로 멈춘다.
 * table·key 는 코드에 적힌 이름만 받는다(화면 값으로 만들지 않는다).
 */
export async function lockFresh<T extends object>(
  c: PoolConnection,
  /** cols: 읽을 칸(기본 전부). 비밀번호 같은 칸이 있는 표는 보여 줄 칸만 읽는다(돌려준 행이 변경 기록에 남는다) */
  q: { table: string; key: string; id: number; seen: string; keys: readonly string[]; gone: string; cols?: string },
): Promise<T> {
  const row = await one<T>(`SELECT ${q.cols ?? "*"} FROM ${q.table} WHERE ${q.key} = ? FOR UPDATE`, [q.id], c);
  if (!row) throw new FormError(q.gone);
  checkSeen(q.seen, row, q.keys);
  return row;
}
