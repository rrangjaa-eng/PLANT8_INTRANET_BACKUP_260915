"use client";
/** 업체명 입력. 등록된 업체 목록을 자동완성으로 보여 준다 (옛 /ajax/partner). 목록(datalist#partner-names)은 화면이 한 번만 그린다. */
export function PartnerInput({ defaultValue }: { defaultValue?: string }) {
  return (
    <label>
      업체
      <input name="company" list="partner-names" defaultValue={defaultValue ?? ""} maxLength={500} size={18} />
    </label>
  );
}
