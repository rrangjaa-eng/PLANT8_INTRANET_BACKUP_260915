"use server";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { FormError, idOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { checkSeen } from "@/lib/fresh";
import { audit } from "@/lib/audit";
import { josa } from "@/lib/josa";
import {
  CATE1_VER, CATE2_VER, cate2CountOf, deleteCate1, deleteCate2, getCate1, getCate2, insertCate1, insertCate2,
  renameCate1, setCateOff, updateCate2, usageOfCate,
} from "@/lib/repo/masters";
import { lastAlign, moveCate2 } from "@/lib/repo/cateOrder";
import { isFixedCate1, isFixedCate2 } from "@/lib/cateRules";

const BASE = "/settings/categories";
const at = (c1: number) => `${BASE}?c1=${c1}`;
const FIXED = "「기타」·소분류 미선택은 직접 입력하는 칸을 여는 고정 분류라 바꾸거나 삭제하거나 사용 중지할 수 없습니다.";
const RENAMED = (n: number) => `이 이름을 사용하던 견적 항목·법인카드 내역 ${n.toLocaleString("ko-KR")}건도 새 이름으로 바꿨습니다. 관리팀·대표 승인이 끝난 프로젝트와 이름을 직접 입력한 항목은 그대로 둡니다.`;
const KEPT = "이미 입력한 견적 항목·법인카드 내역은 그대로 유지되고, 선택 목록에서만 제외됩니다.";

function nameOf(fd: FormData, label: string): string {
  // 저장 칸이 45자다 (REPORT_CATEGORY1.cate_title, REPORT_CATEGORY2.SUBCATE_TIT, QUOTATION_LINE.cate1_name)
  const v = text(fd, "title", 45, label);
  if (!v) throw new FormError(`${label}을 입력해 주세요.`, { name: "title" });
  return v;
}

export async function addCate1(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    // 두 번째 전송인지 가장 먼저 본다: 다른 검사를 먼저 하면 방금 추가한 것과 겹친다거나 그사이 지워졌다고 잘못 알린다(소분류도 같다)
    if (!(await firstTime(fd))) redirect(withMsg(BASE, "이미 추가되었습니다."));
    const title = nameOf(fd, "대분류 이름");
    // 이름 겹침은 저장(insertCate1 등)이 두 번 눌림 표를 적고 잠근 뒤 본다: 여기서 먼저 보면 동시에 두 번 온 같은 추가가 방금 추가한 것과 겹친다고 알린다. 변경 기록도 같은 트랜잭션
    let said = "";
    const made = await insertCate1(title, async (c, id) => {
      await audit(me, { kind: "category", action: "추가", num: id, title: `대분류 ${title}`, after: { cate_title: title } }, c);
      said = keepResult(`대분류 「${title}」${josa(String(title), "을를")} 추가했습니다. 아래에서 소분류를 추가해 주세요.`, at(id));
    });
    redirect(withMsg(at(made.insertId), said));
  }, BASE);
}

export async function renameCate1Action(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate1(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 대분류입니다.", "error"));
    if (isFixedCate1(cur.cate_num)) throw new FormError(FIXED);
    // 그사이 남이 고쳤는지를 적은 값보다 먼저 본다(5차 검토 80). 저장할 때 잠근 뒤 다시 본다
    checkSeen(str(fd, "_ver", 40), cur, CATE1_VER);
    const title = nameOf(fd, "대분류 이름");
    // 잠근 뒤 화면 지문을 견주고, 바꾸기 전 이름도 잠근 뒤 읽는다(동시-13). 변경 기록은 같은 트랜잭션(동시-16)
    const { moved, same } = await renameCate1(cur.cate_num, str(fd, "_ver", 40), title, (c, r) =>
      audit(me, { kind: "category", action: "수정", num: cur.cate_num, title: `대분류 ${title}`, before: r.before, after: { ...r.before, cate_title: title }, note: r.moved ? `견적 항목·법인카드 내역 ${r.moved}건의 이름도 함께 바꿈` : undefined }, c));
    if (same) redirect(withMsg(at(cur.cate_num), "바뀐 내용이 없습니다."));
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
    const gone = !(await deleteCate1(cur.cate_num, str(fd, "_ver", 40), async (c, cur) => {
      const subs = await cate2CountOf(cur.cate_num, c);
      if (subs) return `「${cur.cate_title}」에 소분류 ${subs}개가 남아 있어 삭제할 수 없습니다. 소분류를 먼저 삭제해 주세요.`;
      const used = await usageOfCate(1, cur.cate_num, c);
      return used ? `「${cur.cate_title}」${josa(String(cur.cate_title), "은는")} 견적 항목·법인카드 내역 ${used}건에 사용 중이어서 삭제할 수 없습니다.${Number(cur.stopped) ? " 이미 사용 중지한 분류라 선택 목록에는 표시되지 않습니다." : ` 더 이상 사용하지 않는 분류면 「사용 중지」를 눌러 주세요. ${KEPT}`}` : "";
    }, (c, now) => audit(me, { kind: "category", action: "삭제", num: now.cate_num, title: `대분류 ${now.cate_title}`, before: now }, c)));
    if (gone) redirect(withMsg(BASE, "이미 삭제된 대분류입니다."));
    redirect(withMsg(BASE, `대분류 「${cur.cate_title}」${josa(String(cur.cate_title), "을를")} 삭제했습니다.`));
  }, BASE);
}

export async function addCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const into = num(fd, "c1");
    if (!(await firstTime(fd))) redirect(withMsg(at(into), "이미 추가되었습니다."));
    const c1 = await getCate1(into);
    if (!c1) redirect(withMsg(BASE, "이미 삭제된 대분류입니다.", "error"));
    if (isFixedCate1(c1.cate_num)) throw new FormError(FIXED);
    const title = nameOf(fd, "소분류 이름");
    const align = await lastAlign(c1.cate_num);
    let said = "";
    await insertCate2(c1, title, align, async (c, r) => {
      await audit(me, { kind: "category", action: "추가", num: r.id, title: `소분류 ${r.parent} > ${title}`, after: { SUBCATE_TIT: title, SUBCATE_ALIGN: align } }, c);
      said = keepResult(`소분류 「${title}」${josa(String(title), "을를")} 추가했습니다.`, at(c1.cate_num));
    });
    redirect(withMsg(at(c1.cate_num), said) + "&at=new"); // 여러 개를 이어서 적게 새 이름 칸에 커서를 둔다
  }, BASE);
}

export async function saveCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate2(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 소분류입니다.", "error"));
    const c1 = Number(cur.CATE_NUM);
    if (isFixedCate2(cur.NUM)) throw new FormError(FIXED);
    checkSeen(str(fd, "_ver", 40), cur, CATE2_VER);
    const title = nameOf(fd, "소분류 이름");
    const align = Number(cur.SUBCATE_ALIGN ?? 0); // 순서는 ▲▼(moveCate2Action)로만 바꾼다
    // 잠근 뒤 화면 지문(이름·순서)을 견주고 바꾸기 전 이름도 잠근 뒤 읽는다(동시-13). 변경 기록은 같은 트랜잭션(동시-16)
    const { moved, same, before } = await updateCate2(cur.NUM, c1, str(fd, "_ver", 40), title, align, (c, r) =>
      audit(me, { kind: "category", action: "수정", num: cur.NUM, title: `소분류 ${title}`, before: { SUBCATE_TIT: r.before.SUBCATE_TIT, SUBCATE_ALIGN: r.before.SUBCATE_ALIGN }, after: { SUBCATE_TIT: title, SUBCATE_ALIGN: align }, note: r.moved ? `견적 항목·법인카드 내역 ${r.moved}건의 이름도 함께 바꿈` : undefined }, c));
    if (same) redirect(withMsg(at(c1), "바뀐 내용이 없습니다."));
    redirect(withMsg(at(c1), `소분류 「${title}」${josa(String(title), "을를")} 저장했습니다.${title === before.SUBCATE_TIT ? "" : ` ${RENAMED(moved)}`}`));
  }, BASE);
}

/** 소분류 순서 ▲▼. up·down 에는 넘어갈 이웃의 번호가 온다 */
export async function moveCate2Action(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate2(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 소분류입니다.", "error"));
    const c1 = Number(cur.CATE_NUM);
    if (isFixedCate2(cur.NUM)) throw new FormError(FIXED);
    const up = idOf(fd.get("up"));
    const moved = await moveCate2(cur.NUM, c1, up ? -1 : 1, up || idOf(fd.get("down")), (c, r) =>
      audit(me, { kind: "category", action: "수정", num: cur.NUM, title: `소분류 ${cur.SUBCATE_TIT}`, note: `순서를 ${r.from}번째에서 ${r.to}번째로 옮김` }, c));
    if (moved === null) redirect(withMsg(at(c1), "그사이 소분류가 삭제되어 순서를 바꾸지 않았습니다. 순서를 확인하고 다시 눌러 주세요.", "error"));
    redirect(withMsg(at(c1), moved ? `소분류 「${cur.SUBCATE_TIT}」${josa(String(cur.SUBCATE_TIT), "을를")} ${moved}번째로 옮겼습니다.` : "바뀐 내용이 없습니다."));
  }, BASE);
}

export async function removeCate2(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const cur = await getCate2(num(fd, "num"));
    if (!cur) redirect(withMsg(BASE, "이미 삭제된 소분류입니다."));
    const c1 = Number(cur.CATE_NUM);
    if (isFixedCate2(cur.NUM)) throw new FormError(FIXED);
    const gone = !(await deleteCate2(cur.NUM, str(fd, "_ver", 40), async (c, cur) => {
      const used = await usageOfCate(2, cur.NUM, c);
      return used ? `「${cur.SUBCATE_TIT}」${josa(String(cur.SUBCATE_TIT), "은는")} 견적 항목·법인카드 내역 ${used}건에 사용 중이어서 삭제할 수 없습니다.${Number(cur.stopped) ? " 이미 사용 중지한 분류라 선택 목록에는 표시되지 않습니다." : ` 더 이상 사용하지 않는 분류면 「사용 중지」를 눌러 주세요. ${KEPT}`}` : "";
    }, (c, now) => audit(me, { kind: "category", action: "삭제", num: now.NUM, title: `소분류 ${now.SUBCATE_TIT}`, before: now }, c)));
    if (gone) redirect(withMsg(at(c1), "이미 삭제된 소분류입니다."));
    redirect(withMsg(at(c1), `소분류 「${cur.SUBCATE_TIT}」${josa(String(cur.SUBCATE_TIT), "을를")} 삭제했습니다.`));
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
    const back = c1 ? BASE : at(Number(c2!.CATE_NUM));
    const on = fd.get("stop") === "1";
    // 안내에 적는 이름과 대분류 상태도 변경 기록처럼 잠근 뒤 읽은 것이다(그사이 바뀌었을 수 있다)
    let name = "", under = "";
    const done = await setCateOff(level, n, on, me.neo_id, (c, title, up = "") => {
      [name, under] = [title, up];
      return audit(me, { kind: "category", action: on ? "사용 중지" : "다시 사용", num: n, title: `${level === 1 ? "대분류" : "소분류"} ${title}`, note: on ? "선택 목록에서 제외(이미 입력한 항목은 그대로)" : up ? `대분류 「${up}」${josa(up, "이가")} 사용 중지라 아직 선택 목록에는 표시되지 않음` : "선택 목록에 다시 추가함" }, c);
    });
    if (!done) name = String((level === 1 ? (await getCate1(n))?.cate_title : (await getCate2(n))?.SUBCATE_TIT) ?? "");
    if (!done) redirect(withMsg(back, on ? `「${name}」${josa(name, "은는")} 이미 사용 중지되어 있습니다.` : `「${name}」${josa(name, "은는")} 이미 사용 중입니다.`));
    const sub = level === 1 ? " 그 아래 소분류도 함께 선택할 수 없습니다." : "";
    redirect(withMsg(back, on ? `「${name}」${josa(name, "을를")} 사용 중지했습니다.${sub} ${KEPT}` : under
      ? `소분류 「${name}」의 사용 중지를 해제했습니다. 대분류 「${under}」${josa(under, "이가")} 사용 중지되어 있어 아직 선택할 수 없습니다. 선택하려면 대분류도 「다시 사용」을 눌러 주세요.`
      : `「${name}」${josa(name, "을를")} 다시 사용할 수 있게 했습니다.`));
  }, BASE);
}
