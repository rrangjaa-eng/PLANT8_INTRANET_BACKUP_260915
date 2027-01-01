"use client";
import { payAsk } from "@/lib/payAsk";
import { ConfirmButton } from "./Confirm";

/** 요청서의 「저장하고 승인요청」. 다른 결재 단추와 같은 글(payAsk)로, 누를 때 화면에 보이는 지급 금액을 적어 묻는다. 지급 금액이 비어 있으면 저장할 수 없으므로 묻지 않고 서버가 그 칸을 알린다 */
export const PayRequestButton = ({ company, off }: { company: string; off?: boolean }) => (
  <ConfirmButton message={(f) => { const won = String((f && new FormData(f).get("pay_money")) || ""); return won && payAsk(company, won, "저장하고 승인요청"); }} className="btn primary" name="intent" value="request" off={off}>저장하고 승인요청</ConfirmButton>
);
