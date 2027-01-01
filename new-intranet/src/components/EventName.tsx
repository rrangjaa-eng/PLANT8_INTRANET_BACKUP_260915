import { composeName, listCode } from "@/lib/projectCode";

/**
 * 목록·상세에 보이는 행사명 「[26001] 행사명」. 번호는 작고 흐리게, 이름은 또렷하게 나눠 그린다(모양은 globals.css 의 .ev-code).
 * 글자만 필요한 곳(선택 목록·단추 이름·인쇄물)은 projectCode 의 shownName 을 쓴다. 두 곳의 글자는 같다.
 */
export function EventName({ name }: { name: string | null | undefined }) {
  const { code, rest } = listCode(name), title = composeName("", rest);
  if (!code) return <>{title || "(이름 없음)"}</>;
  return <><span className="ev-code">[{code}]</span>{title && <> {title}</>}</>;
}
