"use server";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { FormError, intOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { josa } from "@/lib/josa";
import {
  CATE1_ETC, CATE2_ETC, cate1ByTitle, cate2CountOf, deleteCate1, deleteCate2, getCate1, getCate2, insertCate1, insertCate2,
  listCate2, renameCate1, updateCate2, usageOfCate,
} from "@/lib/repo/masters";

const BASE = "/settings/categories";
const at = (c1: number) => `${BASE}?c1=${c1}`;
const FIXED = "「기타」는 직접 적는 칸을 여는 고정 분류라 바꾸거나 지울 수 없습니다.";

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
    if (cur.cate_num === CATE1_ETC) throw new FormError(FIXED);
    const title = nameOf(fd, "대분류 이름");
    if (title === cur.cate_title) redirect(withMsg(at(cur.cate_num), "바뀐 내용이 없습니다."));
    const dup = await cate1ByTitle(title);
    if (dup && dup.cate_num !== cur.cate_num) throw new FormError(`대분류 「${title}」${josa(String(title), "은는")} 이미 있습니다.`);
    await renameCate1(cur.cate_num, title);
    await audit(me, { kind: "category", action: "수정", num: cur.cate_num, title: `대분류 ${title}`, before: cur, after: { ...cur, cate_title: title } });
    redirect(withMsg(at(cur.cate_num), "대분류 이름을 바꿨습니다. 이미 적은 견적 줄·법인카드 내역의 이름은 그대로 둡니다."));
  }, BASE);
}

export async function removeCate1(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate1(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 대분류입니다."));
    if (cur.cate_num === CATE1_ETC) throw new FormError(FIXED);
    const subs = await cate2CountOf(cur.cate_num);
    if (subs) throw new FormError(`「${cur.cate_title}」에 소분류 ${subs}개가 남아 있어 지울 수 없습니다. 소분류를 먼저 지워 주세요.`);
    const used = await usageOfCate(1, cur.cate_num);
    if (used) throw new FormError(`「${cur.cate_title}」${josa(String(cur.cate_title), "은는")} 견적 줄·법인카드 내역 ${used}건에 쓰이고 있어 지울 수 없습니다.`);
    await deleteCate1(cur.cate_num);
    await audit(me, { kind: "category", action: "삭제", num: cur.cate_num, title: `대분류 ${cur.cate_title}`, before: cur });
    redirect(withMsg(BASE, `대분류 「${cur.cate_title}」${josa(String(cur.cate_title), "을를")} 지웠습니다.`));
  }, BASE);
}

/** 같은 대분류 안에 같은 이름의 소분류가 또 있는지 */
async function dupCate2(cate1: number, title: string, exceptNum = 0) {
  return (await listCate2()).some((x) => Number(x.CATE_NUM) === cate1 && x.SUBCATE_TIT === title && x.NUM !== exceptNum);
}

export async function addCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const c1 = await getCate1(num(fd, "c1"));
    if (!c1) redirect(withMsg(BASE, "이미 삭제된 대분류입니다.", "error"));
    if (c1.cate_num === CATE1_ETC) throw new FormError(FIXED);
    const title = nameOf(fd, "소분류 이름");
    if (await dupCate2(c1.cate_num, title)) throw new FormError(`「${c1.cate_title}」에 소분류 「${title}」${josa(String(title), "이가")} 이미 있습니다.`);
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
    if (cur.NUM === CATE2_ETC) throw new FormError(FIXED);
    const title = nameOf(fd, "소분류 이름");
    const align = orderOf(fd);
    if (title !== cur.SUBCATE_TIT && (await dupCate2(c1, title, cur.NUM))) throw new FormError(`같은 대분류에 소분류 「${title}」${josa(String(title), "이가")} 이미 있습니다.`);
    if (title === cur.SUBCATE_TIT && align === Number(cur.SUBCATE_ALIGN ?? 0)) redirect(withMsg(at(c1), "바뀐 내용이 없습니다."));
    await updateCate2(cur.NUM, title, align);
    await audit(me, { kind: "category", action: "수정", num: cur.NUM, title: `소분류 ${title}`, before: { SUBCATE_TIT: cur.SUBCATE_TIT, SUBCATE_ALIGN: cur.SUBCATE_ALIGN }, after: { SUBCATE_TIT: title, SUBCATE_ALIGN: align } });
    redirect(withMsg(at(c1), `소분류 「${title}」${josa(String(title), "을를")} 저장했습니다.`));
  }, BASE);
}

export async function removeCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate2(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 소분류입니다."));
    const c1 = Number(cur.CATE_NUM);
    if (cur.NUM === CATE2_ETC) throw new FormError(FIXED);
    const used = await usageOfCate(2, cur.NUM);
    if (used) throw new FormError(`「${cur.SUBCATE_TIT}」${josa(String(cur.SUBCATE_TIT), "은는")} 견적 줄·법인카드 내역 ${used}건에 쓰이고 있어 지울 수 없습니다. 더 쓰지 않는 분류면 이름 뒤에 (사용안함)이라고 적어 두세요.`);
    await deleteCate2(cur.NUM);
    await audit(me, { kind: "category", action: "삭제", num: cur.NUM, title: `소분류 ${cur.SUBCATE_TIT}`, before: cur });
    redirect(withMsg(at(c1), `소분류 「${cur.SUBCATE_TIT}」${josa(String(cur.SUBCATE_TIT), "을를")} 지웠습니다.`));
  }, BASE);
}
