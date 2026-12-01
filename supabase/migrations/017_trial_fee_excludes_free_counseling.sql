-- 体験料金（gyms.trial_fee）から「無料のカウンセリング・見学・相談だけ」のプランを外す
--
-- 016 のトリガーは plan_type = 'trial' の最安値を trial_fee にしていたため、
-- 「無料カウンセリング 0円」と「体験トレーニング 3,300円」があるジムが体験 0円（無料体験あり）と表示されていた。
-- 名前にカウンセリング・見学・相談・説明会を含み、体験・トライアル・レッスン・トレーニング・セッションを含まない
-- 0円のプランは、体験料金の集計から外す。有料のカウンセリング（初回カウンセリング 5,500円など）は従来どおり数える。
-- trial プランがあるのに外した結果なにも残らないときは trial_fee を NULL にする（体験料金は不明）。
--
-- 公開中の19件は 2026-12-01 にスクリプトで同じ判定の値に更新済み（変更前の値は price-data/trial-fee-backup-20261201.json）。
-- 下の UPDATE は残りのジムも含めて同じ値にそろえるためのもので、何度流しても結果は同じ。

CREATE OR REPLACE FUNCTION is_free_counseling_plan(p_name text, p_price int)
RETURNS boolean AS $$
  SELECT p_price = 0
     AND p_name ~ '(カウンセリング|見学|相談|説明会)'
     AND p_name !~ '(体験|トライアル|レッスン|トレーニング|セッション)';
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION update_gym_fee_summary()
RETURNS trigger AS $$
DECLARE
  gid uuid := COALESCE(NEW.gym_id, OLD.gym_id);
BEGIN
  UPDATE gyms SET
    monthly_fee_min = (
      SELECT MIN(COALESCE(monthly_equivalent, price)) FROM gym_plans
      WHERE gym_id = gid AND (plan_type = 'monthly' OR plan_type IS NULL)
    ),
    total_price_min = (
      SELECT MIN(price) FROM gym_plans
      WHERE gym_id = gid AND (plan_type = 'course' OR plan_type IS NULL)
    ),
    price_per_session_min = (
      SELECT MIN(price) FROM gym_plans WHERE gym_id = gid AND plan_type = 'single'
    ),
    trial_fee = CASE
      WHEN EXISTS (SELECT 1 FROM gym_plans WHERE gym_id = gid AND plan_type = 'trial') THEN (
        SELECT MIN(price) FROM gym_plans
        WHERE gym_id = gid AND plan_type = 'trial' AND NOT is_free_counseling_plan(name, price)
      )
      ELSE trial_fee
    END,
    has_trial = has_trial OR EXISTS (SELECT 1 FROM gym_plans WHERE gym_id = gid AND plan_type = 'trial'),
    admission_fee = COALESCE(
      (SELECT MIN(price) FROM gym_plans WHERE gym_id = gid AND plan_type = 'admission'),
      admission_fee
    ),
    updated_at = now()
  WHERE id = gid;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

UPDATE gyms g SET trial_fee = (
  SELECT MIN(p.price) FROM gym_plans p
  WHERE p.gym_id = g.id AND p.plan_type = 'trial' AND NOT is_free_counseling_plan(p.name, p.price)
)
WHERE EXISTS (SELECT 1 FROM gym_plans p WHERE p.gym_id = g.id AND p.plan_type = 'trial')
  AND trial_fee IS DISTINCT FROM (
    SELECT MIN(p.price) FROM gym_plans p
    WHERE p.gym_id = g.id AND p.plan_type = 'trial' AND NOT is_free_counseling_plan(p.name, p.price)
  );
