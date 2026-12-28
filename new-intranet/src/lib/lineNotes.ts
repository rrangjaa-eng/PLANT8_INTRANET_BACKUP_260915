/** 실행가 화면의 결과 안내를 합치는 규칙과, 화면에서 빠진 줄에 적던 내용의 글. 화면(components/RowToasts)과 떼어 두어 시험이 바로 부른다 */
import { KEYS, type Vals } from "@/lib/lineMerge";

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

/** 줄에 적던 내용을 옮겨 적을 수 있는 한 줄 글로 (열 때와 달라진 칸만) */
export const typedText = (orig: Vals, mine: Vals, cateName: (n: number) => string): string =>
  KEYS.filter((x) => !x.same(orig, mine)).map((x) => `${x.label} ${x.show(mine, cateName).trim() || "(비움)"}`).join(" · ");
