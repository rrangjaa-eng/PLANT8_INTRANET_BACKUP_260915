# 출력·메일·CSV 균형(12-24) — 점검표
화면: src/components/PrintHead.tsx, src/components/ReportPrint.tsx, src/components/PaymentPrint.tsx, src/components/PrintButton.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/projects/[id]/preview/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/settings/sync/after-cutover/page.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/globals.css
기준: 균형 점검 보고서(12-24) 균형-22·29~37, 사용자 결정(12-24 카드) 「37건 전부」, 견적서 「출력 안 함, 인쇄만 깔끔히」, 출력물 머리·꼬리 「회사명·출력일·쪽 번호」, 완료보고서 「결재란·등록일 둘 다 빼기」, 엑셀 「표마다 묶고 한 건 한 줄」. 사용자 지적(20:45 KST): 짧은 표도 오른쪽 끝까지 채우기, 인쇄에서 칸을 빼면 칸 폭 정의도 빼기.
새 색·글꼴 없음. 출력물 머리·꼬리 부품 하나(PrintHead·PrintFoot)를 새로 두고 세 문서가 같이 씀.

## 지금 화면에서 어긋난 것
- [x] 완료보고서 인쇄: 총합계가 두 번 나옴, 「등/록/일」 세로 쪼개짐, 「DECORATION(Gr/aphic)」 잘림, 2쪽이 거의 빔, 머리·꼬리 없음, 법인카드 줄 업체 칸 「7564」 — 근거: 보고서 근거 그림(evidence/pc-print-mail.md), 화면 표를 그대로 찍던 구조.
- [x] 견적서 인쇄: 빈 입력 줄·「상태」 칸·안내문이 찍힘, 금액이 「1,540,00/0」로 쪼개짐 — 근거: 고치기 전 PDF, 목록 인쇄 공통 규칙 overflow-wrap: anywhere.
- [x] 목록 인쇄 전체: anywhere 때문에 칸이 한 글자 폭까지 줄어 프로젝트 목록이 4쪽 — 근거: list-proj-before.pdf.
- [x] 대조표 0건도 출력 단추가 살아 빈 표 한 장 — 근거: ledger/page.tsx.
- [x] 출력물마다 머리 모양이 다르고 꼬리·쪽 번호 없음 — 근거: pd-head·lp-head 따로 있던 CSS.

## 고친 것
- [x] 완료보고서 전용 인쇄 문서(ReportPrint): 공통 머리, 행사 정보 표, 10칸 내역(등록일 없음), 총합계 한 번(tfoot row-group), 칸 폭은 글자에 맞춰(table-layout auto, keep-all) 낱말을 자르지 않음, 법인카드 7564 — 근거: report-238.pdf 2쪽, tests/print-doc 「완료보고서 인쇄 문서」.
- [x] 견적서: 입력 양식·안내문 noprint, 상태 칸 print-drop(머리·칸·합계 칸, colgroup 은 없음), 표가 종이 폭을 채움 — 근거: quote-238.pdf, tests/print-doc 「견적서 인쇄」(print-drop 이 붙은 표에 col 이 있으면 col 에도 붙었는지 정적 검사).
- [x] 목록 인쇄 공통 규칙 anywhere → break-word: 숫자·날짜가 쪼개지지 않고 프로젝트 목록 1쪽 — 근거: list-proj.pdf·list-pay.pdf, tests/print-doc 「목록 인쇄에서 숫자·낱말을…」.
- [x] 세 문서 공통 머리(제목·부제 / PLANT8·출력일·단위)·꼬리(설명 / PLANT8·출력일)·쪽 번호 「1 / 2」 — 근거: pay-1389.pdf·report-238.pdf·ledger.pdf, tests/print-doc 「출력물 서식 한 벌」.
- [x] 대조표 0건: 출력 단추 흐리게+풍선 글 「대조표에 적은 프로젝트가 없어 출력할 것이 없습니다」 — 근거: ledger-0rows-button.png, tests/print-doc 「대조표 0건 출력」.
- [x] 「전환 뒤 바뀐 것」 화면 칸 이름 한글(legacyColLabel) — 근거: tests/after-cutover.
- [x] 안내 문구 추가 없음(꼬리말 설명은 대조표에 있던 문장을 옮김), 단추 위치·순서 그대로 — 근거: 각 page.tsx diff.
- [x] 캡처: /mnt/project-files/new-intranet/print-mail-csv-1224/ — 근거: Playwright A4 PDF(로컬 9월 백업 자료).
- [x] 업체 칸 한 줄 말줄임표(공통 class co, 화면은 title 로 전체 이름), 법인카드 줄 비고는 직원이 적은 사용 내용 — 근거: company-ellipsis-report-screen.png·company-ellipsis-lines-screen.png·report-238.pdf, tests/print-doc.
- [x] 보이는 업체·비고 글자는 줄을 읽을 때 한 번(company_text·remark_text): 견적서·완료보고서 화면·인쇄·페이먼트 줄 표가 같은 값, 업체 정렬·업체명 찾기도 그 값 — 근거: tests/sort 「견적 줄: 보이는 업체·비고 글자…」(저장값 정렬로 되돌리면 실패 확인), tests/print-doc 정적 검사, 다시 찍은 report-238·quote-238.
