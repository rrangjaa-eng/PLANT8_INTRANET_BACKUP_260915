import { sp } from "@/lib/form";
import { requireUser } from "@/lib/session";

export const metadata = { title: "볼 수 없는 화면" };

/** 누가 볼 수 있는지: 주소의 글을 그대로 찍지 않고 정해 둔 문장만 쓴다 */
const WHO: Record<string, string> = {
  mgmt: "대표와 관리팀만 볼 수 있는 화면입니다.",
  admin: "관리팀 계정만 볼 수 있는 화면입니다.",
};

/**
 * 권한 없는 화면을 주소로 직접 열었을 때(균형-23). 예전엔 프로젝트 목록으로 보내고 위에 띠만 띄워,
 * 무엇을 눌러도 같은 목록이 떠서 안 바뀐 것처럼 보였다. 메뉴는 그대로 두고 안내 화면을 따로 보여 준다.
 */
export default async function DeniedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser();
  const q = sp(await searchParams);
  return (
    <div className="oops">
      <b className="no" aria-hidden="true">403</b>
      <h1>볼 수 없는 화면입니다</h1>
      <p>{(q.to && Object.hasOwn(WHO, q.to) ? WHO[q.to] : null) ?? "이 계정으로는 볼 수 없는 화면입니다."} 필요하면 관리팀에 요청해 주세요.</p>
      <div className="row-actions"><a className="btn primary" href="/projects">프로젝트 목록으로</a></div>
    </div>
  );
}
