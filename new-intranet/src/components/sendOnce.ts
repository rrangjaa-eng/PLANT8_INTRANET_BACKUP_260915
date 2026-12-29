import { newOnceToken } from "@/lib/onceToken";
import { readTab, whoNow, writeTab } from "./tabStore";

/**
 * 단추에서 바로 부르는 등록·복사의 한 번용 표와 보낸 내용. 저장된 것이 확인될 때까지(Reply.settled) 같은 일(kind)은 같은 표다.
 * 예전엔 창을 열 때마다 새 표를 만들어, 서버는 저장했는데 답만 끊긴 전송을 다시 누르면 한 건이 더 생겼다.
 * 거절이나 DB 오류를 받았다고 버리지 않는다: 이번에 저장하지 않았다는 답일 뿐, 답이 끊긴 앞 전송이 저장됐는지는 모른다.
 * 저장되지 않은 표는 다시 써도 되므로 쥐고 있어 잃을 것이 없다. 내용을 고쳐 보내도 같은 표다: 앞 전송이 이미 저장됐으면 서버가 알린다(action.CHANGED).
 * 보낸 내용(values)은 표와 한 줄에 둔다: 따로 한 건만 두면 다른 일을 하나 하는 사이 사라졌다.
 * 시간이나 건수로 버리지 않는다(탭을 닫으면 사라진다): 하루 뒤에 다시 눌러도 서버는 90일 동안 그 표를 안다(action.pruneOnceTokens).
 */
export type Values = Record<string, string>;
type Sent = { kind: string; token: string; who: string; values?: Values };

const KEY = "p8once";

const list = (): Sent[] => {
  const l = readTab(KEY);
  return Array.isArray(l) ? (l as Sent[]).filter(Boolean) : [];
};
const save = (l: Sent[]) => writeTab(KEY, l.length ? l : null);
const mine = (kind: string) => {
  const who = whoNow();
  return (x: Sent) => x.kind === kind && x.who === who;
};

/** 이 전송에 쓸 표. values: 창을 다시 열 때 채울 내용(적는 칸이 있는 창만) */
export function sendToken(kind: string, values?: Values): string {
  const l = list(), same = mine(kind);
  const token = l.find(same)?.token ?? newOnceToken();
  save([...l.filter((x) => !same(x)), { kind, token, who: whoNow(), values }]);
  return token;
}

/** 저장이 확인되지 않은 전송에 적었던 내용 */
export const sentValues = (kind: string): Values | null => list().find(mine(kind))?.values ?? null;

/** 답이 왔다. 그 표로 저장된 것이 확인됐을 때만 버려 다음 전송을 새 일로 시작한다. 표로 찾는다: 늦게 온 답이 그 뒤의 새 전송을 지우지 않게 */
export function sendDone(token: string, r: { settled?: boolean }): void {
  if (r.settled) save(list().filter((x) => x.token !== token));
}

/** 보낸 내용만 지운다(표는 남는다): 로그아웃했거나 자료가 통째로 바뀌었다(FormKeeper.forgetKept) */
export function forgetValues(): void {
  save(list().map((x) => ({ ...x, values: undefined })));
}
