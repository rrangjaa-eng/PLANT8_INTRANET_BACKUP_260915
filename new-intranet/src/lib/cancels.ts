/**
 * 취소를 보냈는데 됐는지 확인하지 못한 올리기 번호. 화면을 떠나거나 연결이 끊긴 채 취소하면 답을 볼 사람이 없어, 서버가 이미 받은 파일이 말없이 첨부된다.
 * 보내기 전에 브라우저(localStorage)에 적고 답을 받으면 지운다. 남은 것은 연결이 돌아오거나 인트라넷을 다시 열 때 같은 직원이면 다시 보낸다(components/FileCancels).
 */
import { ownerNow } from "@/components/tabStore";
import { maskFileName } from "./bankAccount";
import { cancelFile, type CallReply } from "./fileClient";

type Left = { who: string; token: string; name: string; at: number };
const KEY = "p8:file-cancels";
/** 올리던 요청은 길어야 몇 분이면 끝난다. 하루가 지난 것은 더 묻지 않는다(목록에서 보인다) */
const KEEP_MS = 24 * 3600_000;
let memory: Left[] = [];
function read(): Left[] {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Left[];
    return Array.isArray(x) ? x.filter((l) => l?.token && Date.now() - l.at < KEEP_MS) : [];
  } catch {
    return memory;
  }
}
function write(all: Left[]) {
  memory = all;
  try {
    if (all.length) localStorage.setItem(KEY, JSON.stringify(all));
    else localStorage.removeItem(KEY);
  } catch {
    /* 저장소를 못 쓰면 이 문서가 살아 있는 동안만 기억한다 */
  }
}
/** 이 번호로 다시 올리기로 했다: 남은 취소가 뒤늦게 그것을 취소하지 않게 지운다 */
export const forgetCancel = (token: string) => write(read().filter((l) => l.token !== token));

/** 답을 기다리는 취소와 그 번호 */
const flying = new Map<Promise<unknown>, string>();
async function send(token: string): Promise<CallReply> {
  const p = cancelFile(token);
  flying.set(p, token);
  try {
    const r = await p;
    if (r.ok) forgetCancel(token);
    return r;
  } finally {
    flying.delete(p);
  }
}
/** 올리기를 취소한다 */
export function cancelUpload(token: string, name: string): Promise<CallReply> {
  write([...read().filter((l) => l.token !== token), { who: ownerNow(), token, name: maskFileName(name), at: Date.now() }]);
  return send(token);
}
/** 남은 취소를 다시 보낸다. 돌려주는 것 = 이미 첨부되어 취소하지 못한 파일 이름 */
export async function retryCancels(): Promise<string[]> {
  const late: string[] = [];
  for (const l of read()) {
    // 앞 취소의 답을 기다리는 사이 「다시 올리기」를 눌러 거둔 것은 보내지 않는다
    if (l.who !== ownerNow() || !read().some((x) => x.token === l.token)) continue;
    if ((await send(l.token)).attached) late.push(l.name);
  }
  return late;
}
/** 이 번호의 취소가 가고 있는가 */
export const cancelling = (token: string) => [...flying.values()].includes(token);
export const cancelsFlying = () => flying.size > 0;
/** 보낸 취소의 답이 다 올 때까지(길어도 ms) 기다린다: 로그인이 끊긴 뒤에 닿으면 받아 주지 않는다 */
export const cancelsDone = (ms = 3000) => Promise.race([Promise.allSettled([...flying.keys()]), new Promise((ok) => setTimeout(ok, ms))]);
