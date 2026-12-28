"use client";
import type { Ref } from "react";
import { AccountFields, sameAccount, useKeptAccount } from "./AccountFields";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";

type Payee = { num: number; name: string; phone: string; bank: string; account: string; holder: string };
type Contact = { name: string; phone: string };
const sameContact = (a: Contact, b: Contact) => a.name === b.name && a.phone === b.phone;

/**
 * 지급요청서의 업체 담당자·연락처와 은행·계좌번호·예금주 칸 (옛 지급요청서의 「업체 담당자」「입금 구좌번호」).
 * 은행·계좌번호·예금주는 따로 받고 셋 다 있어야 저장된다. 두 사람이 고친 것을 합칠 때는 계좌 셋을 한 덩어리, 담당자·연락처를 한 덩어리로 본다.
 * 업체명이 같은 등록 업체가 여럿이고 계좌가 서로 다르면 아무 것이나 조용히 채우지 않고 고르게 한다.
 */
export function PayeeFields(props: { name: string; phone: string; bank: string; account: string; holder: string; choices: Payee[] }) {
  const acc = useKeptAccount({ bank: props.bank, account: props.account, holder: props.holder });
  const { box, val, setVal, clash, take } = useKeptValue<Contact>("contact", { name: props.name, phone: props.phone }, sameContact, (v) => v);
  // 고른 업체는 따로 들고 있지 않고 지금 계좌 칸에서 찾는다: 다시 채우거나 손으로 고친 뒤에도 고른 표시와 계좌가 어긋나지 않게
  const picked = props.choices.find((x) => sameAccount(x, acc.val));
  return (
    <>
      {props.choices.length > 1 && (
        <label className="wide" data-keep-own="">같은 이름으로 등록된 업체가 {props.choices.length}곳입니다. 지급할 곳을 골라 주세요 *
          <select
            value={picked ? String(picked.num) : ""}
            required={!acc.val.account}
            onChange={(e) => {
              const c = props.choices.find((x) => String(x.num) === e.target.value);
              if (!c) return;
              acc.setVal({ bank: c.bank, account: c.account, holder: c.holder });
              setVal({ name: c.name, phone: c.phone });
            }}
          >
            <option value="">선택</option>
            {props.choices.map((c) => <option key={c.num} value={c.num}>{c.bank} {c.account} {c.holder}</option>)}
          </select>
        </label>
      )}
      <AccountFields k={acc} required holderClass="span2" />
      <input type="hidden" ref={box as Ref<HTMLInputElement>} />
      <label data-keep-own="" data-clash={clash ? "1" : undefined}>업체 담당자<input name="pay_name" value={val.name} onChange={(e) => setVal({ ...val, name: e.target.value })} maxLength={45} /></label>
      <label data-keep-own="" data-clash={clash ? "1" : undefined}>연락처<input name="pay_phone" value={val.phone} onChange={(e) => setVal({ ...val, phone: e.target.value })} maxLength={45} /></label>
      {clash && <div className="wide"><ClashNote label="업체 담당자·연락처" other={[clash.name, clash.phone].filter(Boolean).join(" ")} onTake={take} /></div>}
    </>
  );
}
