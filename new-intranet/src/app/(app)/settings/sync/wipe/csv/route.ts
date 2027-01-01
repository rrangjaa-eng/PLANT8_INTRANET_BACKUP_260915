/** 전환하면 지워지는 입력 받기. 업체 계좌와 연차가 들어 있어 관리팀만 받는다 */
import { requireAdminTeam } from "@/lib/session";
import { wipeExportReply } from "@/lib/wipeExport";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return wipeExportReply(req, await requireAdminTeam());
}
