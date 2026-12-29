/**
 * 전화·계좌번호 칸의 모양. 숫자와 「-」뿐이고 칸 폭에 드는 길이(max 글자)면 한 줄로 두고(keep),
 * 메일이 섞였거나 더 길면(해외 전화번호 등) 옆 칸을 덮지 않게 칸 안에서 꺾는다(name-cell).
 */
export const keepNum = (v: string | null | undefined, max: number): string =>
  /^[\d\s-]*$/.test(v ?? "") && (v ?? "").trim().length <= max ? "keep" : "name-cell";
