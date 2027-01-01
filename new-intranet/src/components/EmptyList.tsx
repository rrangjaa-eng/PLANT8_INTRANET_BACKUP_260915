import Link from "next/link";
import { qs } from "@/lib/form";
import { josa } from "@/lib/josa";

/** 0건일 때의 한 줄과 그 아래 다음에 할 일 단추. 휴대폰에서는 검색 칸의 단추가 접혀 있어 여기서 바로 누른다 */
export function EmptyActs({ text, acts }: { text: string; acts: (readonly [label: string, href: string] | false)[] }) {
  const shown = acts.filter((a) => a !== false);
  return (
    <>
      {text}
      {shown.length ? <span className="empty-acts noprint">{shown.map(([label, href]) => <Link key={label} className="btn small" href={href}>{label}</Link>)}</span> : null}
    </>
  );
}

/** 찾던 말을 새로 등록할 이름으로 쓸 수 있는가: 숫자로만 찾은 말(전화·계좌·사업자번호)과 이름 칸에 들어가지 않는 긴 말은 아니다 */
export const canName = (word: string, max: number) => word.length <= max && word !== "1" && !/^[\d\s.,()-]+$/.test(word);

/** 조건이 아니라 보는 방법인 칸. date_type 은 기간을 넣지 않아도 검색 단추가 늘 보낸다 */
const VIEW_KEYS = ["view", "sort", "dir", "date_type"];
/**
 * 연도 칸이 있는 목록(프로젝트·페이먼트·법인카드)의 0건 안내. 조건을 푸는 주소를 목록마다 적지 않고 여기서 만든다.
 *  - 「모든 연도에서 검색」: 다른 조건은 그대로 두고 연도만 푼다. 이미 모든 해면 없다
 *  - 「초기화」: 목록의 처음 화면으로. 이미 처음 화면이면 눌러도 그대로라 없다
 * params: 목록 주소의 조건(정렬·쪽 이동이 쓰는 것과 같은 것). first: 처음 화면의 연도 값(settingsRules.firstYear). turn: 「결재 대기」 탭
 */
export function EmptyList({ what, base, params, yearKey, first, turn = false }: { what: string; base: string; params: Record<string, string>; yearKey: string; first: string; turn?: boolean }) {
  const year = params[yearKey], every = !year || year === "all";
  const asked = Object.entries(params).some(([k, v]) => v && k !== yearKey && !VIEW_KEYS.includes(k));
  const name = `${what}${josa(what, "이가")} 없습니다.`;
  return (
    <EmptyActs
      text={asked || !every ? `맞는 ${name}` : turn ? `현재 내 결재 차례인 ${name}` : `등록된 ${name}`}
      acts={[!every && ["모든 연도에서 검색", base + qs({ ...params, [yearKey]: "all" })], (asked || (!every && year !== first)) && ["초기화", base]]}
    />
  );
}
