import { readAmount } from "@/lib/money";

/**
 * 실행가 화면에서 고른 항목이 무엇으로 보였나: 첫째는 저장된 업체·실행가(칸의 data-co·data-exe), 둘째는 그 줄에 지금 적혀 있는 것.
 * 저장하고 돌아온 화면의 첫째가 이 둘 가운데 하나면 내가 본(또는 내가 이 저장으로 바꾼) 그 항목이다. 아니면 남이 바꾼 것이라 다시 고르지 않는다(FormKeeper.repick).
 */
export function pickSeen(x: HTMLInputElement): string[] {
  const row = x.closest("tr");
  const typed = (names: string) => row?.querySelector<HTMLInputElement>(names)?.value;
  const co = x.dataset.co ?? "", exe = x.dataset.exe ?? "";
  const newExe = typed('input[name="l_execute"]');
  return [`${co}/${exe}`, `${typed('input[name="l_company"], input[name="company"]')?.trim() ?? co}/${newExe === undefined ? exe : readAmount(newExe) ?? 0}`];
}
