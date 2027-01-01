"use client";
import { payAsk } from "@/lib/payAsk";
import { ConfirmButton } from "./Confirm";

/** 요청서의 「저장하고 승인요청」. 다른 결재 단추와 같은 글(payAsk)로, 누를 때 화면에 보이는 지급 금액을 적어 묻는다 */
export const PayRequestButton = ({ company, off }: { company: string; off?: boolean }) => (
  <ConfirmButton message={(f) => payAsk(company, String((f && new FormData(f).get("pay_money")) || 0), "저장하고 승인요청")} className="btn primary" name="intent" value="request" off={off}>저장하고 승인요청</ConfirmButton>
);
