"use client";
import { useState } from "react";

type Payee = { num: number; name: string; phone: string; account: string };

/**
 * 지급요청서의 예금주·연락처·계좌 칸. 업체명이 같은 등록 업체가 여럿이고 계좌가 서로 다르면
 * 아무 것이나 조용히 채우지 않고, 어느 업체인지 고르게 한다 (다른 계좌로 송금되는 일을 막는다).
 */
export function PayeeFields(props: { name: string; phone: string; account: string; choices: Payee[] }) {
  const [name, setName] = useState(props.name);
  const [phone, setPhone] = useState(props.phone);
  const [account, setAccount] = useState(props.account);
  const [picked, setPicked] = useState("");
  return (
    <>
      {props.choices.length > 1 && (
        <label className="wide">같은 이름으로 등록된 업체가 {props.choices.length}곳입니다. 지급할 곳을 골라 주세요 *
          <select
            value={picked}
            required={!name && !account}
            onChange={(e) => {
              setPicked(e.target.value);
              const c = props.choices.find((x) => String(x.num) === e.target.value);
              if (!c) return;
              setName(c.name);
              setPhone(c.phone);
              setAccount(c.account);
            }}
          >
            <option value="">선택</option>
            {props.choices.map((c) => <option key={c.num} value={c.num}>{c.name || "(예금주 없음)"} · {c.account || "(계좌 없음)"}</option>)}
          </select>
        </label>
      )}
      <label>예금주<input name="pay_name" value={name} onChange={(e) => setName(e.target.value)} maxLength={45} /></label>
      <label>연락처<input name="pay_phone" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={45} /></label>
      <label className="span2">계좌 (은행·계좌번호, 45자까지)
        <input name="pay_account" value={account} onChange={(e) => setAccount(e.target.value)} />
        {account.length > 45 && <small className="error">지금 {account.length}자입니다. 45자까지만 저장됩니다. 은행과 계좌번호만 남기고 줄여 주세요.</small>}
      </label>
    </>
  );
}
