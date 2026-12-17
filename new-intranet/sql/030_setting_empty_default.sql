-- 숫자 설정의 빈칸은 이제 저장된 값을 지우는 것으로 적는다(읽기 parseSettings 가 기본값을 돌려준다).
-- 예전에 빈칸 표시로 적어 둔 -1 을 지운다. 몇 번 돌려도 결과가 같다.
DELETE FROM app_setting
 WHERE v = '-1'
   AND k IN ('sessionHours', 'passMin', 'perProjects', 'perPayments', 'perCards', 'perPartners', 'perAudit');
