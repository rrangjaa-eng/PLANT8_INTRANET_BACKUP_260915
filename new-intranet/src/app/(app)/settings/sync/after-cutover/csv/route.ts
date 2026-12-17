/** 「전환 뒤 바뀐 것」 엑셀(CSV) 받기. 관리팀만. part=live(이 시스템에서 바뀐 것) | old(예전 인트라넷에 들어온 것) */
import { requireAdminTeam } from "@/lib/session";
import { afterCutoverDiff, AFTER_PART_LABEL, diffCsv, type AfterPart } from "@/lib/afterCutover";
import { nowKst } from "@/lib/dates";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  await requireAdminTeam();
  const part: AfterPart = new URL(req.url).searchParams.get("part") === "old" ? "old" : "live";
  const r = await afterCutoverDiff(part, null);
  if ("why" in r) return new Response(r.why, { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const name = `${AFTER_PART_LABEL[part]}_${nowKst().slice(0, 16).replace(/[-: ]/g, "")}.csv`;
  return new Response(diffCsv(r.diff), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="after-cutover.csv"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    },
  });
}
