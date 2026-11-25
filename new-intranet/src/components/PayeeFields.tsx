"use client";
import { useState } from "react";
import { BANK_NAMES } from "@/lib/bankAccount";

type Payee = { num: number; name: string; phone: string; bank: string; account: string; holder: string };

/**
 * 지급요청서의 업체 담당자·연락처와 은행·계좌번호·예금주 칸 (옛 지급요청서의 「업체 담당자」「입금 구좌번호」).
 * 은행·계좌번호·예금주는 따로 받고 셋 다 있어야 저장된다 (사용자 결정 2026-11-25).
 * 업체명이 같은 등록 업체가 여럿이고 계좌가 서로 다르면 아무 것이나 조용히 채우지 않고 고르게 한다.
 */
export function PayeeFields(props: { name: string; phone: string; bank: string; account: string; holder: string; choices: Payee[] }) {
  const [v, setV] = useState({ name: props.name, phone: props.phone, bank: props.bank, account: props.account, holder: props.holder });
  const [picked, setPicked] = useState("");
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <>
      {props.choices.length > 1 && (
        <label className="wide">같은 이름으로 등록된 업체가 {props.choices.length}곳입니다. 지급할 곳을 골라 주세요 *
          <select
            value={picked}
            required={!v.account}
            onChange={(e) => {
              setPicked(e.target.value);
              const c = props.choices.find((x) => String(x.num) === e.target.value);
              if (c) setV({ name: c.name, phone: c.phone, bank: c.bank, account: c.account, holder: c.holder });
            }}
          >
            <option value="">선택</option>
            {props.choices.map((c) => <option key={c.num} value={c.num}>{c.bank} {c.account} {c.holder}</option>)}
          </select>
        </label>
      )}
      <label>은행 *<input name="bank" list="pay-bank-names" value={v.bank} onChange={set("bank")} maxLength={30} required /></label>
      <label>계좌번호 *<input name="account_no" value={v.account} onChange={set("account")} maxLength={40} required inputMode="numeric" pattern="\s*[0-9][0-9\s\-]*\s*" title="숫자와 - 만 적어 주세요." /></label>
      <label className="span2">예금주 *<input name="holder" value={v.holder} onChange={set("holder")} maxLength={100} required /></label>
      <label>업체 담당자<input name="pay_name" value={v.name} onChange={set("name")} maxLength={45} /></label>
      <label>연락처<input name="pay_phone" value={v.phone} onChange={set("phone")} maxLength={45} /></label>
      <datalist id="pay-bank-names">{BANK_NAMES.map((b) => <option key={b} value={b} />)}</datalist>
    </>
  );
}
