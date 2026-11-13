import { requireUser } from "@/lib/session";
import { sp } from "@/lib/form";
import { Flash } from "@/components/Flash";
import { ProjectForm } from "../ProjectForm";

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
