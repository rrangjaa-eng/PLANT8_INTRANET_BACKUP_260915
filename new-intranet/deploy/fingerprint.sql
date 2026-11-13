-- 옛 DB와 옮긴 DB가 같은지 보는 지문. 양쪽에서 같은 결과가 나와야 한다.
-- mysql --batch --skip-column-names PLANT8_INTRANET < deploy/fingerprint.sql  (sql/ 폴더에 두지 않는다: db:migrate가 그 폴더를 실행함)
SELECT 'fone_project', COUNT(*), COALESCE(MAX(pro_num),0), COALESCE(SUM(invoice_price),0), COALESCE(SUM(project_quotation),0),
       SUM(confirm_manager='Y'), SUM(confirm_kuckjang='Y'), SUM(confirm_admin='Y'), SUM(confirm_ceo='Y') FROM fone_project;
SELECT 'QUOTATION_LINE', COUNT(*), COALESCE(MAX(num),0), COALESCE(SUM(quo_expect),0), COALESCE(SUM(quo_execute),0),
       COALESCE(SUM(quo_benefit),0), SUM(card_num IS NOT NULL AND card_num > 0), COUNT(DISTINCT pay_status), 0 FROM QUOTATION_LINE;
SELECT 'QUOTATION_PAYMENT', COUNT(*), COALESCE(MAX(num),0), SUM(REQ_MANAGER='Y'), SUM(REQ_ADMIN='Y'), SUM(REQ_CEO='Y'),
       SUM(PAY_STATUS='Y'), COUNT(DISTINCT pro_num), 0 FROM QUOTATION_PAYMENT;
SELECT 'CARD_USED', COUNT(*), COALESCE(MAX(num),0), COALESCE(SUM(used_money),0), COUNT(DISTINCT event_num), 0, 0, 0, 0 FROM CARD_USED;
SELECT 'fone_member', COUNT(*), COALESCE(MAX(neo_no),0), SUM(neo_auth<>0), 0, 0, 0, 0, 0 FROM fone_member;
SELECT 'fone_client', COUNT(*), COALESCE(MAX(num),0), 0, 0, 0, 0, 0, 0 FROM fone_client;
SELECT 'fone_partners', COUNT(*), COALESCE(MAX(num),0), 0, 0, 0, 0, 0, 0 FROM fone_partners;
SELECT 'fone_card', COUNT(*), COALESCE(MAX(num),0), 0, 0, 0, 0, 0, 0 FROM fone_card;
SELECT 'REPORT_CATEGORY1', COUNT(*), COALESCE(MAX(cate_num),0), 0, 0, 0, 0, 0, 0 FROM REPORT_CATEGORY1;
SELECT 'REPORT_CATEGORY2', COUNT(*), COALESCE(MAX(NUM),0), 0, 0, 0, 0, 0, 0 FROM REPORT_CATEGORY2;
