/** 사람 이름 글자. 옛 직원 자료에는 이름이 빈칸뿐인 사람이 있어, 그때는 아이디를 쓴다(빈 이름을 그대로 쓰면 인쇄물에 누가 뽑았는지 빠진다) */
export const personName = (name: string | null | undefined, id: string | null | undefined): string => (name ?? "").trim() || (id ?? "").trim();
