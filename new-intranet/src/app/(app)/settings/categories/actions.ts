"use server";
import { checkDelete } from "@/lib/fresh";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { FormError, intOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { josa } from "@/lib/josa";
import {
  CATE1_VER, CATE2_VER, cate1ByTitle, cate2CountOf, cate2NameTaken, deleteCate1, deleteCate2, getCate1, getCate2, insertCate1, insertCate2,
  listCate2, renameCate1, setCateOff, updateCate2, usageOfCate,
} from "@/lib/repo/masters";
import { isFixedCate1, isFixedCate2 } from "@/lib/cateRules";

const BASE = "/settings/categories";
const at = (c1: number) => `${BASE}?c1=${c1}`;
const FIXED = "「기타」·소분류 미선택은 직접 적는 칸을 여는 고정 분류라 바꾸거나 지우거나 사용 중지할 수 없습니다.";
const RENAMED = (n: number) => `이 이름이 적혀 있던 견적 항목·법인카드 내역 ${n.toLocaleString("ko-KR")}건도 새 이름으로 바꿨습니다. 관리팀·대표 승인이 끝난 프로젝트와 이름을 직접 적은 항목은 그대로 둡니다.`;
const KEPT = "이미 적은 견적 항목·법인카드 내역은 그대로 남고, 새로 고르는 칸에서만 빠집니다.";

function nameOf(fd: FormData, label: string): string {
  // 저장 칸이 45자다 (REPORT_CATEGORY1.cate_title, REPORT_CATEGORY2.SUBCATE_TIT, QUOTATION_LINE.cate1_name)
  const v = text(fd, "title", 45, label);
  if (!v) throw new FormError(`${label}을 적어 주세요.`);
  return v;
}

const orderOf = (fd: FormData) => intOf(str(fd, "align", 10) || "0", "순서", { min: 0, max: 9999 });

export async function addCate1(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const title = nameOf(fd, "대분류 이름");
    if (await cate1ByTitle(title)) throw new FormError(`대분류 「${title}」${josa(String(title), "은는")} 이미 있습니다.`);
    if (!(await firstTime(fd))) redirect(withMsg(BASE, "이미 추가되었습니다."));
    const made = await insertCate1(title);
    await audit(me, { kind: "category", action: "추가", num: made.insertId, title: `대분류 ${title}`, after: { cate_title: title } });
    redirect(withMsg(at(made.insertId), `대분류 「${title}」${josa(String(title), "을를")} 추가했습니다. 아래에서 소분류를 추가해 주세요.`));
  }, BASE);
}

export async function renameCate1Action(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate1(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 대분류입니다.", "error"));
    if (isFixedCate1(cur.cate_num)) throw new FormError(FIXED);
    const title = nameOf(fd, "대분류 이름");
    if (title === cur.cate_title) redirect(withMsg(at(cur.cate_num), "바뀐 내용이 없습니다."));
    const dup = await cate1ByTitle(title);
    if (dup && dup.cate_num !== cur.cate_num) throw new FormError(`대분류 「${title}」${josa(String(title), "은는")} 이미 있습니다.`);
    const moved = await renameCate1(cur.cate_num, cur.cate_title, title);
    await audit(me, { kind: "category", action: "수정", num: cur.cate_num, title: `대분류 ${title}`, before: cur, after: { ...cur, cate_title: title }, note: moved ? `견적 항목·법인카드 내역 ${moved}건의 이름도 함께 바꿈` : undefined });
    redirect(withMsg(at(cur.cate_num), `대분류 이름을 바꿨습니다. ${RENAMED(moved)}`));
  }, BASE);
}

export async function removeCate1(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate1(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 대분류입니다."));
    if (isFixedCate1(cur.cate_num)) throw new FormError(FIXED);
    // 남은 소분류·쓰는 곳은 지우는 트랜잭션 안에서 대분류를 잠근 뒤 센다 (masters.deleteUnused)
    const gone = !(await deleteCate1(cur.cate_num, async (c) => {
      checkDelete(str(fd, "_ver", 40), await getCate1(cur.cate_num, c), CATE1_VER);
      const subs = await cate2CountOf(cur.cate_num, c);
      if (subs) return `「${cur.cate_title}」에 소분류 ${subs}개가 남아 있어 지울 수 없습니다. 소분류를 먼저 지워 주세요.`;
      const used = await usageOfCate(1, cur.cate_num, c);
      return used ? `「${cur.cate_title}」${josa(String(cur.cate_title), "은는")} 견적 항목·법인카드 내역 ${used}건에 쓰이고 있어 지울 수 없습니다.${cur.stopped ? " 이미 사용 중지한 분류라 새로 고르는 칸에는 나오지 않습니다." : ` 더 쓰지 않는 분류면 「사용 중지」를 눌러 주세요. ${KEPT}`}` : "";
    }));
    if (gone) redirect(withMsg(BASE, "이미 삭제된 대분류입니다."));
    await audit(me, { kind: "category", action: "삭제", num: cur.cate_num, title: `대분류 ${cur.cate_title}`, before: cur });
    redirect(withMsg(BASE, `대분류 「${cur.cate_title}」${josa(String(cur.cate_title), "을를")} 지웠습니다.`));
  }, BASE);
}

export async function addCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const c1 = await getCate1(num(fd, "c1"));
    if (!c1) redirect(withMsg(BASE, "이미 삭제된 대분류입니다.", "error"));
    if (isFixedCate1(c1.cate_num)) throw new FormError(FIXED);
    const title = nameOf(fd, "소분류 이름");
    if (await cate2NameTaken(c1.cate_num, title)) throw new FormError(`「${c1.cate_title}」에 소분류 「${title}」${josa(String(title), "이가")} 이미 있습니다.`);
    const align = orderOf(fd);
    if (!(await firstTime(fd))) redirect(withMsg(at(c1.cate_num), "이미 추가되었습니다."));
    const made = await insertCate2(c1, title, align);
    await audit(me, { kind: "category", action: "추가", num: made.insertId, title: `소분류 ${c1.cate_title} > ${title}`, after: { SUBCATE_TIT: title, SUBCATE_ALIGN: align } });
    redirect(withMsg(at(c1.cate_num), `소분류 「${title}」${josa(String(title), "을를")} 추가했습니다.`));
  }, BASE);
}

export async function saveCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate2(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 소분류입니다.", "error"));
    const c1 = Number(cur.CATE_NUM);
    if (isFixedCate2(cur.NUM)) throw new FormError(FIXED);
    const title = nameOf(fd, "소분류 이름");
    const align = orderOf(fd);
    if (title !== cur.SUBCATE_TIT && (await cate2NameTaken(c1, title, cur.NUM))) throw new FormError(`같은 대분류에 소분류 「${title}」${josa(String(title), "이가")} 이미 있습니다.`);
    if (title === cur.SUBCATE_TIT && align === Number(cur.SUBCATE_ALIGN ?? 0)) redirect(withMsg(at(c1), "바뀐 내용이 없습니다."));
    const moved = await updateCate2(cur.NUM, c1, cur.SUBCATE_TIT, title, align);
    await audit(me, { kind: "category", action: "수정", num: cur.NUM, title: `소분류 ${title}`, before: { SUBCATE_TIT: cur.SUBCATE_TIT, SUBCATE_ALIGN: cur.SUBCATE_ALIGN }, after: { SUBCATE_TIT: title, SUBCATE_ALIGN: align }, note: moved ? `견적 항목·법인카드 내역 ${moved}건의 이름도 함께 바꿈` : undefined });
    redirect(withMsg(at(c1), `소분류 「${title}」${josa(String(title), "을를")} 저장했습니다.${title === cur.SUBCATE_TIT ? "" : ` ${RENAMED(moved)}`}`));
  }, BASE);
}

export async function removeCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate2(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 소분류입니다."));
    const c1 = Number(cur.CATE_NUM);
    if (isFixedCate2(cur.NUM)) throw new FormError(FIXED);
    const gone = !(await deleteCate2(cur.NUM, async (c) => {
      checkDelete(str(fd, "_ver", 40), await getCate2(cur.NUM, c), CATE2_VER);
      const used = await usageOfCate(2, cur.NUM, c);
      return used ? `「${cur.SUBCATE_TIT}」${josa(String(cur.SUBCATE_TIT), "은는")} 견적 항목·법인카드 내역 ${used}건에 쓰이고 있어 지울 수 없습니다.${cur.stopped ? " 이미 사용 중지한 분류라 새로 고르는 칸에는 나오지 않습니다." : ` 더 쓰지 않는 분류면 「사용 중지」를 눌러 주세요. ${KEPT}`}` : "";
    }));
    if (gone) redirect(withMsg(at(c1), "이미 삭제된 소분류입니다."));
    await audit(me, { kind: "category", action: "삭제", num: cur.NUM, title: `소분류 ${cur.SUBCATE_TIT}`, before: cur });
    redirect(withMsg(at(c1), `소분류 「${cur.SUBCATE_TIT}」${josa(String(cur.SUBCATE_TIT), "을를")} 지웠습니다.`));
  }, BASE);
}

/** 사용 중지·다시 사용. 견적 줄·법인카드 내역은 건드리지 않고, 새로 고르는 칸에서만 빼거나 다시 넣는다. level 1 = 대분류, 2 = 소분류 */
export async function toggleCate(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const level = fd.get("level") === "1" ? 1 : 2;
    const n = num(fd, "num");
    const c1 = level === 1 ? await getCate1(n) : undefined;
    const c2 = level === 2 ? await getCate2(n) : undefined;
    if (!c1 && !c2) redirect(withMsg(BASE, `이미 삭제된 ${level === 1 ? "대분류" : "소분류"}입니다.`, "error"));
    if (isFixedCate1(c1?.cate_num) || isFixedCate2(c2?.NUM)) throw new FormError(FIXED);
    const name = String(c1 ? c1.cate_title : c2!.SUBCATE_TIT);
    const back = c1 ? BASE : at(Number(c2!.CATE_NUM));
    const on = fd.get("stop") === "1";
    if (!(await setCateOff(level, n, on, me.neo_id))) redirect(withMsg(back, on ? `「${name}」${josa(name, "은는")} 이미 사용 중지되어 있습니다.` : `「${name}」${josa(name, "은는")} 이미 사용 중입니다.`));
    await audit(me, { kind: "category", action: on ? "사용 중지" : "다시 사용", num: n, title: `${level === 1 ? "대분류" : "소분류"} ${name}`, note: on ? "새로 고르는 칸에서 제외(이미 적은 항목은 그대로)" : "새로 고르는 칸에 다시 넣음" });
    const sub = level === 1 ? " 그 아래 소분류도 함께 고를 수 없습니다." : "";
    redirect(withMsg(back, on ? `「${name}」${josa(name, "을를")} 사용 중지했습니다.${sub} ${KEPT}` : `「${name}」${josa(name, "을를")} 다시 사용할 수 있게 했습니다.`));
  }, BASE);
}
