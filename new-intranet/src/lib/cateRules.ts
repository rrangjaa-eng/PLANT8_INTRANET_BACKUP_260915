/**
 * 비용 분류(REPORT_CATEGORY1/2)의 고정 번호. 옛 표라 '시스템 분류' 칸을 더할 수 없어(전환 전 옛 표 구조는 그대로) 번호를 여기 한 곳에만 둔다.
 * 화면(분류 고르기·줄 표)·서버(저장·분류 관리)가 모두 이 파일을 쓴다. DB를 쓰지 않아 화면 쪽에서도 불러 쓸 수 있다.
 */

/** 대분류 '기타' — 대·소분류 이름을 직접 적는다 */
export const CATE1_ETC = 43;
/** 소분류 '기타' — 소분류 이름을 직접 적는다 */
export const CATE2_ETC = 107;
/** 소분류 미선택 (직접 적은 소분류 이름을 담는 번호) */
export const CATE2_NONE = 1000;

/** 이름을 직접 적는 소분류 번호(고를 수 있는 목록에 넣지 않는다): 0(옛 빈 값)·'기타'·미선택 */
export const isFreeCate2 = (n: number | null | undefined) => { const v = Number(n ?? 0); return v === 0 || v === CATE2_ETC || v === CATE2_NONE; };

/** 분류 관리에서 바꾸거나 지우거나 사용 중지할 수 없는 고정 분류 */
export const isFixedCate1 = (n: number | null | undefined) => Number(n ?? 0) === CATE1_ETC;
export const isFixedCate2 = (n: number | null | undefined) => { const v = Number(n ?? 0); return v === CATE2_ETC || v === CATE2_NONE; };
