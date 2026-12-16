import { requireUser } from "@/lib/session";
import { sp } from "@/lib/form";
import { Flash } from "@/components/Flash";
import { ProjectForm } from "../ProjectForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게, U-19) */
export const metadata = { title: "프로젝트 등록" };

export default async function NewProjectPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  return (
    <>
      <div className="head"><h1>프로젝트 등록</h1></div>
      <Flash q={q} />
      <ProjectForm me={me} />
    </>
  );
}
