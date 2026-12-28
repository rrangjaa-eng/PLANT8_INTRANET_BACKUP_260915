import { newOnceToken } from "@/lib/onceToken";
import { readTab, whoNow, writeTab } from "./tabStore";

/**
 * 단추에서 바로 부르는 등록·복사의 한 번용 표를 전송마다 정한다. 표를 새로 만드는 때는 둘뿐이다: 내용이 다르거나, 앞 전송의 성공을 확인했거나.
 * 예전엔 창을 열 때마다·거절될 때마다 새 표를 만들어, 서버는 저장했는데 답만 끊긴 전송을 다시 누르면 한 건이 더 생겼다.
 * 정말 거절된 전송의 표는 저장과 함께 되돌아가므로(lib/once.ts) 그대로 다시 써도 된다.
 */
type Sent = { kind: string; content: string; token: string; who: string; at: number };

const KEY = "p8once";
/** 서버가 표를 이틀 뒤에 지우므로 그보다 짧게 기억한다 */
const MAX_AGE = 24 * 60 * 60 * 1000;
const MAX = 50;

const list = (): Sent[] => {
  const l = readTab(KEY);
  return Array.isArray(l) ? (l as Sent[]).filter((x) => x && Date.now() - x.at < MAX_AGE) : [];
};
const save = (l: Sent[]) => writeTab(KEY, l.length ? l.slice(-MAX) : null);

/** 이 전송에 쓸 표. 같은 사람이 같은 일(kind)을 같은 내용으로 다시 보내면 성공이 확인될 때까지 같은 표다 */
export function sendToken(kind: string, content: string): string {
  const who = whoNow();
  const l = list();
  const same = (x: Sent) => x.kind === kind && x.content === content && x.who === who;
  const token = l.find(same)?.token ?? newOnceToken();
  save([...l.filter((x) => !same(x)), { kind, content, token, who, at: Date.now() }]);
  return token;
}

/** 성공이 확인됐다: 그 일의 표를 지운다. 다음 전송은 같은 내용이어도 새 등록이다 */
export function sendDone(kind: string): void {
  const who = whoNow();
  save(list().filter((x) => !(x.kind === kind && x.who === who)));
}
