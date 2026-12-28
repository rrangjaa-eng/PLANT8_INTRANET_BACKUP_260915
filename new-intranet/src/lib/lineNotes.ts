/** 실행가 화면의 결과 안내를 합치는 규칙. 화면(components/RowToasts)과 떼어 두어 시험이 바로 부른다 */
/** notes: 꼭 볼 안내(팀장 승인을 풂 등). 사람이 닫을 때까지 남는다. quiet: 눈에는 안 보이고 화면 읽기에만 알리는 결과(순서 옮김) */
export type Toast = { ok: boolean; msg: string; notes: string[]; href?: string; quiet?: boolean };
export const NO_TOAST: Toast = { ok: true, msg: "", notes: [] };

/**
 * 새 결과를 앞 안내에 합친다: 결과 한 줄은 새것으로 바꾸고, 꼭 볼 안내는 쌓는다(같은 말은 한 번만).
 * must: 꼭 볼 안내 문장(팀장 승인을 풂). rest: 첫 문장 뒤가 모두 꼭 볼 안내인 저장(항목 수정: 묶인 페이먼트를 다시 저장하라는 안내)
 */
export function nextToast(prev: Toast, r: { ok: boolean; msg: string; href?: string; quiet?: boolean }, must = "", rest = false): Toast {
  const notes = [...prev.notes];
  const keep = (s: string) => { if (s && !notes.includes(s)) notes.push(s); };
  let msg = r.msg.trim();
  const m = must.trim();
  if (r.ok) {
    if (m && msg.includes(m)) {
      keep(m);
      msg = msg.replace(m, "").replace(/ {2,}/g, " ").trim();
    }
    const cut = rest ? msg.indexOf(". ") : -1;
    if (cut >= 0) {
      keep(msg.slice(cut + 1).trim());
      msg = msg.slice(0, cut + 1);
    }
  }
  return { ok: r.ok, msg, notes, href: r.href, quiet: r.quiet };
}

/** 항목을 옮긴 결과. from·to: 옮기기 전·후 몇 번째인가(1부터). 같으면 이미 그쪽에 있어 옮기지 않았다 */
export type Moved = { from: number; to: number };

/**
 * 순서를 옮긴 저장의 안내. 서버가 답한 실제 자리만 쓴다: 화면이 보던 자리에서 한 칸 더해 짐작하면, 다른 사람이 먼저 옮긴 때 틀린 자리를 알렸다.
 * 한 칸 옮긴 것은 눈에 보이므로 화면 읽기에만 알리고, 옮기지 않은 것은 눈에도 보인다
 */
export function moveNote(label: string, by: -1 | 1, r: { ok: boolean; msg: string; moved?: Moved }): { ok: boolean; msg: string; quiet?: boolean } {
  if (!r.ok || r.msg || !r.moved) return r;
  const { from, to } = r.moved;
  if (from === to) return { ok: true, msg: `${label} 항목은 이미 ${by < 0 ? "위" : "아래"}로 옮겨져 있어 그대로 두었습니다. 지금 ${to}번째입니다.` };
  return { ok: true, msg: `${label} 항목을 ${to}번째로 옮겼습니다.`, quiet: true };
}
