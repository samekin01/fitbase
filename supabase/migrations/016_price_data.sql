-- FitBase: 料金データの整備
-- 1. ジムの種類（パーソナル／セルフ／総合フィットネス／スタジオ／その他）を持つ
-- 2. gym_plans にプラン種別・根拠・取得元を持たせ、gyms の料金サマリーは種別ごとに集計する
-- 3. 料金の確認状態と取得元を gyms に記録する
-- 4. 書き換え前の料金値をバックアップする

-- ---------------------------------------------
-- 4. バックアップ（このマイグレーション実行時点の値）
-- ---------------------------------------------
CREATE TABLE IF NOT EXISTS gym_fee_backup_20261130 AS
SELECT id AS gym_id, admission_fee, monthly_fee_min, total_price_min, has_trial, trial_fee, now() AS backed_up_at
FROM gyms;
-- 公開 API から読めないようにする（ポリシーなし = サービスロールのみ）
ALTER TABLE gym_fee_backup_20261130 ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------
-- 1, 3. gyms
-- ---------------------------------------------
ALTER TABLE gyms
  ADD COLUMN IF NOT EXISTS gym_type              text CHECK (gym_type IN ('personal','self','fitness_club','studio','other')),
  ADD COLUMN IF NOT EXISTS gym_type_evidence     text,
  ADD COLUMN IF NOT EXISTS price_per_session_min int,
  ADD COLUMN IF NOT EXISTS price_status          text CHECK (price_status IN ('verified','extracted','needs_review','not_found','fetch_failed')),
  ADD COLUMN IF NOT EXISTS price_source_urls     text[],
  ADD COLUMN IF NOT EXISTS price_checked_at      timestamptz;

CREATE INDEX IF NOT EXISTS gyms_gym_type_idx ON gyms(gym_type);

-- ---------------------------------------------
-- 2. gym_plans
-- ---------------------------------------------
-- plan_type:
--   trial     体験（体験レッスン・カウンセリング付き体験など）
--   single    1回ごとの料金（都度払い・1回券）
--   monthly   月額制（月◯回・通い放題などの毎月払い）
--   course    期間・回数が決まった短期コース（2か月16回など）の総額
--   ticket    回数券（期限が決まっていないもの）
--   admission 入会金
--   other     上記以外（年会費・食事指導単体・オプションなど）
-- price は税込の円。税抜表記から換算した場合は tax_converted = true。
ALTER TABLE gym_plans
  ADD COLUMN IF NOT EXISTS plan_type        text CHECK (plan_type IN ('trial','single','monthly','course','ticket','admission','other')),
  ADD COLUMN IF NOT EXISTS session_minutes  int,
  ADD COLUMN IF NOT EXISTS tax_converted    bool NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS evidence         text,
  ADD COLUMN IF NOT EXISTS source_url       text,
  ADD COLUMN IF NOT EXISTS source           text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','ai'));

CREATE INDEX IF NOT EXISTS gym_plans_gym_id_idx ON gym_plans(gym_id);

-- 料金サマリーを種別ごとに集計する（plan_type が未設定の旧データは従来どおり集計）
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
    trial_fee = COALESCE(
      (SELECT MIN(price) FROM gym_plans WHERE gym_id = gid AND plan_type = 'trial'),
      trial_fee
    ),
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
