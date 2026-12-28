import { newOnceToken } from "@/lib/onceToken";
import { readTab, whoNow, writeTab } from "./tabStore";

/**
 * 단추에서 바로 부르는 등록·복사의 한 번용 표를 정한다. 확실한 답을 받을 때까지 같은 일(kind)은 같은 표다.
 * 예전엔 창을 열 때마다 새 표를 만들어, 서버는 저장했는데 답만 끊긴 전송을 다시 누르면 한 건이 더 생겼다.
 * 답이 끊긴 뒤 내용을 고쳐 다시 보내도 같은 표다: 앞 전송이 이미 저장됐으면 서버가 「먼저 보낸 내용으로 등록됐다」고 알린다(action.CHANGED).
 */
type Sent = { kind: string; token: string; who: string; at: number };

const KEY = "p8once";
/** 이보다 오래된 전송은 이어 가지 않는다 */
const MAX_AGE = 24 * 60 * 60 * 1000;
const MAX = 50;

const list = (): Sent[] => {
  const l = readTab(KEY);
  return Array.isArray(l) ? (l as Sent[]).filter((x) => x && Date.now() - x.at < MAX_AGE) : [];
};
const save = (l: Sent[]) => writeTab(KEY, l.length ? l.slice(-MAX) : null);

/** 이 전송에 쓸 표 */
export function sendToken(kind: string): string {
  const who = whoNow();
  const l = list();
  const same = (x: Sent) => x.kind === kind && x.who === who;
  const token = l.find(same)?.token ?? newOnceToken();
  save([...l.filter((x) => !same(x)), { kind, token, who, at: Date.now() }]);
  return token;
}

/**
 * 답이 왔다. 저장됐거나 거절된 것이 분명하면 표를 지워 다음 전송을 새 일로 시작한다.
 * 저장됐는지 모르는 답(unsure: 저장하는 순간 연결이 끊김)이면 표를 남겨, 다시 눌러도 한 번만 저장되게 한다.
 */
export function sendDone(kind: string, r: { unsure?: boolean } = {}): void {
  if (r.unsure) return;
  const who = whoNow();
  save(list().filter((x) => !(x.kind === kind && x.who === who)));
}
