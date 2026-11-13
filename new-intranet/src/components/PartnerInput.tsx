"use client";
/** 업체명 입력. 등록된 업체 목록을 자동완성으로 보여 준다 (옛 /ajax/partner). */
export function PartnerInput({ names, defaultValue }: { names: string[]; defaultValue?: string }) {
  return (
    <label>
      업체
      <input name="company" list="partner-names" defaultValue={defaultValue ?? ""} maxLength={500} size={18} />
      <datalist id="partner-names">
        {[...new Set(names)].map((n) => <option key={n} value={n} />)}
      </datalist>
    </label>
  );
}
