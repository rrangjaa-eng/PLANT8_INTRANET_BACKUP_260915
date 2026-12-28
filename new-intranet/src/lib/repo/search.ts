/**
 * 전체 찾기(/search): 찾는 말 하나로 프로젝트·페이먼트·업체·법인카드를 함께 찾는다.
 * 찾는 칸과 열람 범위는 여기서 정하지 않는다: 목록 화면과 같은 함수에 같은 조건(any)을 넘기므로
 * 건수와 「모두 보기」로 연 목록이 늘 같다.
 */
import { qs } from "../form";
import type { Member } from "../roles";
import { listCardUses } from "./cards";
import { countPartners, listPartners, type Partner } from "./masters";
import { listPayments } from "./payments";
import { listProjects } from "./projects";

/** 묶음마다 보이는 건수 */
export const SEARCH_EACH = 10;
/** 이보다 짧은 말은 찾지 않는다(빈칸은 세지 않음) */
export const SEARCH_MIN = 2;
export const searchable = (q: string) => [...q.replace(/\s+/g, "")].length >= SEARCH_MIN;

/** 업체 결과에는 계좌를 싣지 않는다(계좌가 보이는 화면은 열람 기록을 남겨야 한다) */
export type FoundPartner = Pick<Partner, "num" | "company" | "contact_name" | "contact_phone">;

export async function searchAll(q: string, me: Member) {
  if (!searchable(q)) return null;
  const [projects, payments, partners, partnerTotal, cards] = await Promise.all([
    listProjects({ gyear: "all", any: q }, me, 0, SEARCH_EACH),
    listPayments({ gyear: "all", any: q }, me, 0, SEARCH_EACH),
    listPartners({ any: q }, 0, SEARCH_EACH),
    countPartners({ any: q }),
    listCardUses({ year: "all", any: q }, me, 0, SEARCH_EACH),
  ]);
  return {
    projects: { list: projects.list, total: Number(projects.total), href: "/projects" + qs({ gyear: "all", any: q }) },
    payments: { list: payments.list, total: Number(payments.total), href: "/payments" + qs({ gyear: "all", any: q }) },
    partners: {
      list: partners.map(({ num, company, contact_name, contact_phone }): FoundPartner => ({ num, company, contact_name, contact_phone })),
      total: Number(partnerTotal),
      href: "/partners" + qs({ any: q }),
    },
    cards: { list: cards.list, total: cards.total, href: "/cards" + qs({ year: "all", any: q }) },
  };
}
