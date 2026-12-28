import Link from "next/link";
import { qs } from "@/lib/form";

/** 목록에 「찾는 말」(any, 전체 찾기의 「모두 보기」로 열었을 때)이 걸려 있으면 보이고, 그 조건만 지울 수 있게 한다 */
export function AnyNote({ base, params }: { base: string; params: Record<string, string> }) {
  if (!params.any) return null;
  return <p className="muted">찾는 말: <b>「{params.any}」</b> <Link className="noprint" href={base + qs({ ...params, any: "" })}>찾는 말 지우기</Link></p>;
}
