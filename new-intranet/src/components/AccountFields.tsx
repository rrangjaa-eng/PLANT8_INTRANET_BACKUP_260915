"use client";
import type { Ref } from "react";
import { BANK_NAMES, joinAccount, type Account } from "@/lib/bankAccount";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";
import { sameAccount } from "@/lib/sameSaved";
import { FieldName } from "./FieldName";

/**
 * 업체에 딸린 값은 어느 업체의 것인지(of)를 값에 함께 들고 다닌다: 항목의 업체가 바뀌어 예전 값을 남길 글로 적을 때
 * 지금 화면의 업체 이름을 붙이면 「새 업체의 계좌: (예전 업체 계좌)」라는 거짓 안내가 된다(5차 검토 24).
 */
export type Owned<T> = T & { of: string };
export const ownerTag = (v: { of: string }) => (v.of ? `「${v.of}」 ` : "");

/** 은행·계좌번호·예금주를 한 덩어리로 쥔다. now: 지금 저장된 계좌, owner: 어느 업체의 계좌인가, of: 무엇에 딸린 값인가(바뀌면 적던 계좌를 넣지 않는다, keepGroup) */
export const useKeptAccount = (now: Account, owner = "", of = owner) =>
  useKeptValue<Owned<Account>>({ key: "account", now: { ...now, of: owner }, same: sameAccount, of, tell: (v) => `${ownerTag(v)}입금 계좌: ${joinAccount(v) || "(미입력)"}` });

/**
 * 은행·계좌번호·예금주 칸 (업체등록·지급요청서가 함께 쓴다). 셋은 늘 한 덩어리다: 두 사람이 고친 것을 칸마다 따로 합치면
 * 「내가 고친 은행 + 다른 사람이 고친 계좌번호」처럼 어디에도 없는 계좌가 되어 그대로 저장된다(2차 검토 3).
 * 그래서 겹치면 셋을 통째로 내 것으로 두고, 다른 사람이 저장한 계좌를 아래에 보인다.
 */
export function AccountFields({ k, required, holderClass, placeholders }: { k: ReturnType<typeof useKeptAccount>; required?: boolean; holderClass?: string; placeholders?: boolean }) {
  const { box, val, setVal, clash, take } = k;
  const set = (f: keyof Account) => (e: React.ChangeEvent<HTMLInputElement>) => setVal({ ...val, [f]: e.target.value });
  const own = { "data-keep-own": "", "data-clash": clash ? "1" : undefined };
  return (
    <>
      <input type="hidden" ref={box as Ref<HTMLInputElement>} />
      <label {...own}><FieldName req={required}>은행</FieldName><input name="bank" data-list="bank-names" value={val.bank} onChange={set("bank")} maxLength={30} required={required} placeholder={placeholders ? "예: 신한은행" : undefined} /></label>
      <label {...own}><FieldName req={required}>계좌번호</FieldName><input name="account_no" value={val.account} onChange={set("account")} maxLength={40} required={required} inputMode="numeric" pattern="\s*[0-9][0-9\s\-]*\s*" title="숫자와 - 만 입력해 주세요." placeholder={placeholders ? "숫자와 - 만" : undefined} /></label>
      <label className={holderClass} {...own}><FieldName req={required}>예금주</FieldName><input name="holder" value={val.holder} onChange={set("holder")} maxLength={100} required={required} /></label>
      {clash && <div className="wide"><ClashNote box={box} label="입금 계좌" other={joinAccount(clash)} onTake={take} /></div>}
      <datalist id="bank-names">{BANK_NAMES.map((b) => <option key={b} value={b} />)}</datalist>
    </>
  );
}

/** 업체등록의 계좌 칸 (셋 다 비워 둘 수 있다) */
export function PartnerAccount(props: Account) {
  return <AccountFields k={useKeptAccount({ bank: props.bank, account: props.account, holder: props.holder })} placeholders />;
}
