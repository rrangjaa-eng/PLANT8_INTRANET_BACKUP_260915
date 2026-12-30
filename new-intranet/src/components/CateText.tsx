import { Fragment } from "react";

/** 인쇄 표의 분류 이름: 「DECORATION(Graphic)」은 괄호 앞에서 줄을 바꿀 수 있다. 통째로 두면 그 칸이 넓어져 비고가 한 낱말 폭으로 눌린다 */
export function CateText({ name }: { name: string }) {
  return name.split(/(?=\()/).map((s, i) => <Fragment key={i}>{i > 0 && <wbr />}{s}</Fragment>);
}
