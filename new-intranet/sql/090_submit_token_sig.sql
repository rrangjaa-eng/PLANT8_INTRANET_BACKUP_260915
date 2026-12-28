-- 두 번 눌림 방지 표에 「무엇을 보냈나」를 함께 적는다 (5차 검토 51·57·69).
--   body_sig: 보낸 내용의 지문. 같은 표가 다시 왔을 때 내용이 같으면 「이미 저장」, 달라졌으면 「고친 내용은 저장하지 않았다」고 알린다.
--             예전엔 표만 보아, 답이 끊긴 뒤 고쳐서 다시 보낸 내용을 버리고도 저장됐다고 알렸다. 비어 있으면(예전 줄) 모름.
--   made_ref: 그 표로 만든 자료(견적 항목 번호 등). 이미 들어간 항목이 어느 것인지 알려 줄 때 쓴다.
ALTER TABLE app_submit_token ADD COLUMN body_sig CHAR(16) NULL,
  ADD COLUMN made_ref VARCHAR(100) NULL;
