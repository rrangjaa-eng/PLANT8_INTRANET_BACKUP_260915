"use client";
import type { ReactNode } from "react";
import { typedAmount } from "@/lib/money";
import { clientAsk, doneAsk, type DoneProject, type Party } from "@/lib/reserveRules";
import { ConfirmButton } from "./Confirm";
import { servedOf, type El } from "./formDom";

/** 프로젝트 번호나 클라이언트 번호로 찾는 클라이언트 */
type Parties = Record<string, Party>;
/** 그 이름의 칸. 꺼진 칸(환불·조정일 때의 프로젝트)은 보내지 않으므로 없는 것과 같다 */
const fieldOf = (form: HTMLFormElement | null, name: string) => {
  const el = form?.elements.namedItem(name) as El | null | undefined;
  return el && !el.matches(":disabled") ? el : undefined;
};
const changed = (el: El | undefined) => !!el && el.value !== servedOf(el, el.type);
const lines = (list: string[], ask: string) => (list.some(Boolean) ? [...new Set(list.filter(Boolean)), ask].join("\n") : "");

/**
 * 「사용 내역 등록」의 저장 단추. client: 이 리저브의 클라이언트, done: 전환 뒤 대표가 완료 승인한 프로젝트(바로 확정되므로 묻는다).
 * 물어본 프로젝트의 번호를 숨은 칸(done_ok)으로 함께 보낸다: 화면을 연 뒤 승인된 프로젝트면 서버가 저장하지 않고 다시 확인받는다(repo/reserve.addUse)
 */
export function UseSubmit({ client, parties, done = {}, children }: { client: Party; parties: Parties; done?: Record<string, DoneProject>; children: ReactNode }) {
  const ask = (form: HTMLFormElement | null) => {
    const pro = fieldOf(form, "pro_num")?.value ?? "";
    const ok = fieldOf(form, "done_ok");
    if (ok) ok.value = done[pro] ? pro : "";
    return lines([clientAsk(client, parties[pro]), doneAsk(done[pro], typedAmount(fieldOf(form, "use_amount")?.value ?? "") || 0)], "등록하시겠습니까?");
  };
  return <ConfirmButton message={ask} className="btn primary">{children}</ConfirmButton>;
}

/**
 * 발생 프로젝트·이관 원본 프로젝트(pros)가 있는 양식의 저장 단추. 프로젝트와 계산서의 클라이언트가 다르면 저장하기 전에 한 번 확인한다.
 * 클라이언트는 정해져 있거나(client) 같은 양식에서 고른다(clients: 번호로 찾는 목록). 프로젝트도 클라이언트도 저장된 그대로면 묻지 않는다.
 */
export function OriginSubmit({ pros, client, clients = {}, parties, ask, children }: { pros: string[]; client?: Party; clients?: Parties; parties: Parties; ask: string; children: ReactNode }) {
  const message = (form: HTMLFormElement | null) => {
    const pick = client ? undefined : fieldOf(form, "client_num"), to = client ?? clients[pick?.value ?? ""];
    return lines(pros.map((n) => fieldOf(form, n)).map((el) => (el && (changed(el) || changed(pick)) ? clientAsk(parties[el.value], to) : "")), ask);
  };
  return <ConfirmButton message={message} className="btn primary">{children}</ConfirmButton>;
}
