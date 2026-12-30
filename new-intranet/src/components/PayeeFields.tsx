"use client";
import type { Ref } from "react";
import { AccountFields, ownerTag, useKeptAccount, type Owned } from "./AccountFields";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";
import { PAY_CONTACT_MAX } from "@/lib/rules";
import { sameAccount, sameContact, type Contact } from "@/lib/sameSaved";
import { FieldName } from "./FieldName";

type Payee = { num: number; name: string; phone: string; bank: string; account: string; holder: string; cut: boolean };

/**
 * 지급요청서의 업체 담당자·연락처와 은행·계좌번호·예금주 칸 (옛 지급요청서의 「업체 담당자」「입금 구좌번호」).
 * 은행·계좌번호·예금주는 따로 받고 셋 다 있어야 저장된다. 두 사람이 고친 것을 합칠 때는 계좌 셋을 한 덩어리, 담당자·연락처를 한 덩어리로 본다.
 * 업체명이 같은 등록 업체가 여럿이고 계좌가 서로 다르면 아무 것이나 조용히 채우지 않고 고르게 한다.
 * of: 입금 계좌를 정하는 업체. 그사이 견적 항목의 업체가 바뀌면 예전 업체에서 고른 계좌·담당자는 되돌려 넣지 않고 새 업체 것으로 다시 정하게 한다:
 * 예전엔 업체 이름은 새 업체, 계좌는 예전 업체 것인 페이먼트가 저장될 수 있었다(4차 검토 1).
 * 고를 목록(choices)이 바뀌어도 같다: 목록을 보고 고른 것이라, 그대로 넣으면 이제 업체 등록에 없는 계좌로 저장됐다(오-01).
 * cut: 업체 등록의 담당자·연락처가 이 칸보다 길어 앞부분만 채웠다.
 */
export function PayeeFields(props: { of: string; name: string; phone: string; bank: string; account: string; holder: string; cut: boolean; choices: Payee[] }) {
  const from = JSON.stringify([props.of, props.choices]);
  const acc = useKeptAccount({ bank: props.bank, account: props.account, holder: props.holder }, props.of, from);
  const { box, val, setVal, clash, take } = useKeptValue<Owned<Contact>>({
    key: "contact", now: { name: props.name, phone: props.phone, of: props.of }, same: sameContact, of: from,
    tell: (v) => `${ownerTag(v)}업체 담당자·연락처: ${[v.name, v.phone].filter(Boolean).join(" ") || "(미입력)"}`,
  });
  // 고른 업체는 따로 들고 있지 않고 지금 계좌 칸에서 찾는다: 다시 채우거나 손으로 고친 뒤에도 고른 표시와 계좌가 어긋나지 않게
  const picked = props.choices.find((x) => sameAccount(x, acc.val));
  return (
    <>
      {props.choices.length > 1 && (
        <label className="wide" data-keep-own=""><FieldName req>같은 이름으로 등록된 업체가 {props.choices.length}곳입니다. 지급할 곳을 선택해 주세요</FieldName>
          <select
            value={picked ? String(picked.num) : ""}
            required={!acc.val.account}
            onChange={(e) => {
              const c = props.choices.find((x) => String(x.num) === e.target.value);
              if (!c) return;
              acc.setVal({ bank: c.bank, account: c.account, holder: c.holder, of: props.of });
              setVal({ name: c.name, phone: c.phone, of: props.of });
            }}
          >
            <option value="">선택</option>
            {props.choices.map((c) => <option key={c.num} value={c.num}>{c.bank} {c.account} {c.holder}</option>)}
          </select>
        </label>
      )}
      <AccountFields k={acc} required holderClass="span2" />
      <input type="hidden" ref={box as Ref<HTMLInputElement>} />
      <label data-keep-own="" data-clash={clash ? "1" : undefined}>업체 담당자<input name="pay_name" value={val.name} onChange={(e) => setVal({ ...val, name: e.target.value })} maxLength={PAY_CONTACT_MAX} /></label>
      <label data-keep-own="" data-clash={clash ? "1" : undefined}>연락처<input name="pay_phone" value={val.phone} onChange={(e) => setVal({ ...val, phone: e.target.value })} maxLength={PAY_CONTACT_MAX} /></label>
      {(picked ? picked.cut : props.cut) && <small className="muted wide">업체 등록의 담당자·연락처가 {PAY_CONTACT_MAX}자를 넘어 앞부분만 채웠습니다. 맞는지 확인해 주세요.</small>}
      {clash && <div className="wide"><ClashNote box={box} label="업체 담당자·연락처" other={[clash.name, clash.phone].filter(Boolean).join(" ")} onTake={take} /></div>}
    </>
  );
}
