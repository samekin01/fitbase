-- FitBase: 営業パイプラインに終了ステージを追加
-- appointment_ng: アプローチしたがアポが取れなかった（アポNG）
-- excluded:       営業対象外（閉店・重複・チェーン本部管轄など）

ALTER TABLE sales_leads DROP CONSTRAINT sales_leads_stage_check;
ALTER TABLE sales_leads ADD CONSTRAINT sales_leads_stage_check
  CHECK (stage IN ('not_started','approaching','appointment_set','appointment_ng','negotiating','won','lost','excluded'));
