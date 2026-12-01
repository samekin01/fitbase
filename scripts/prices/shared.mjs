// 料金データの抽出（extract.mjs）と再確認（review.mjs）で共通に使う、出力の形・抽出ルール・照合と判定

const nullableInt = { anyOf: [{ type: "integer" }, { type: "null" }] };

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["gym_type", "gym_type_reason", "plans", "review_needed", "review_reason", "notes"],
  properties: {
    review_needed: { type: "boolean" },
    review_reason: { type: "string" },
    gym_type: { type: "string", enum: ["personal", "self", "fitness_club", "studio", "other"] },
    gym_type_reason: { type: "string" },
    plans: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["plan_type", "name", "price", "tax", "sessions", "duration_weeks", "session_minutes", "evidence", "page"],
        properties: {
          plan_type: { type: "string", enum: ["trial", "single", "monthly", "course", "ticket", "admission", "other"] },
          name: { type: "string" },
          price: { type: "integer" },
          tax: { type: "string", enum: ["included", "excluded", "unknown"] },
          sessions: nullableInt,
          duration_weeks: nullableInt,
          session_minutes: nullableInt,
          evidence: { type: "string" },
          page: { type: "integer" },
        },
      },
    },
    notes: { type: "string" },
  },
};

export const SYSTEM = `あなたはパーソナルジム検索サイトの料金データ担当です。ジムの公式サイトから取得したページの文章を読み、料金プランを正確に取り出します。

# ジムの種類（gym_type）
- personal: マンツーマン（またはごく少人数）のパーソナルトレーニングが主なサービスのジム
- self: トレーナーが付かない、会員が自分でマシンを使うジム（24時間ジム・コンビニジムなど）
- fitness_club: プール・スタジオ・マシンジムなどを備えた総合フィットネスクラブや会員制スポーツクラブ。パーソナルはオプション扱い
- studio: ピラティス・ヨガ・加圧・EMS・暗闇系などのスタジオやグループレッスン中心の施設
- other: 整体・接骨院・治療院・キックボクシングジムなど上記以外
gym_type_reason には判断の根拠を日本語で1文書く。

# プラン種別（plan_type）
- trial: 体験レッスン・体験トレーニング・カウンセリング付き体験の料金
- single: 1回ごとの料金（都度払い・1回券・1回あたりの単発料金）
- monthly: 毎月払う定額プラン（月4回、月8回、通い放題、月会費など）。price は1か月分の金額
- course: 期間や回数が決まった短期集中コース（2か月16回、3か月24回など）。price はコース全体の総額
- ticket: 有効期限の短期集中を前提としない回数券（10回券など）。price は回数券全体の金額
- admission: 入会金・登録料
- other: 上記以外（年会費、食事指導のみ、オプション、物販など）

# 取り出し方のルール
- 取得したページの文章に実際に書かれている金額だけを取り出す。推測・計算・一般的な相場で補わない。
- price はページに書かれている数字をそのまま整数の円で入れる（「29,800円」→ 29800、「19.8万円」→ 198000）。自分で税込・税抜の換算はしない。
- 税込と税抜が両方書かれている場合は、必ず税込の金額を取る。
- tax は、その金額が税込なら included、税抜（税別）なら excluded、書かれていなければ unknown。
- 同じプランに通常価格とキャンペーン価格がある場合は通常価格を取る。キャンペーン価格しか書かれていなければそれを取り、name に「キャンペーン」と入れる。
- 学割・ペア・法人・会員限定などの割引価格は取らない。性別や年齢で料金が違う場合は一般成人の料金を取る。
- 同じプランが複数の店舗・地域で違う料金の場合は、対象ジム（名前・住所）に当てはまる料金を取る。判断できなければ notes に書き、取り出さない。
- 「〜円から」「〜円〜」と範囲で書かれていれば最も安い金額を取る。
- 0円の体験（無料体験）は price を 0 として trial に入れる。
- evidence には、その金額が書かれている箇所をページの文章からそのまま抜き出す（金額を含む30〜80字程度、言い換えない）。
- page には、その金額が書かれていたページの番号（[ページ1] なら 1）を入れる。
- sessions（回数）、duration_weeks（期間を週で。2か月なら 8）、session_minutes（1回の分数）は、書かれていれば入れ、なければ null。
- 料金が1つも書かれていなければ plans は空配列にし、notes にその旨（「料金はページに記載なし」「料金表が画像のみ」など）を書く。
- notes には、判断に迷った点や注意点を日本語で簡潔に書く。なければ空文字。

# 要確認（review_needed）
次のどれかに当てはまるときは review_needed を true にし、review_reason にどの金額のどこが不確かかを1文で書く。なければ false と空文字。
- 取り出した金額の種別（月額かコース総額か等）を決めきれない（例: 「月額」と書かれているがコース総額と思われる）
- 同じプランの金額がページ内で食い違っている
- 対象店舗の料金かどうか確信が持てない
- 金額や単位の読み取りに自信がない`;


export function normalize(s) {
  return s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，,．]/g, (c) => (c === "．" ? "." : ""))
    .replace(/\s+/g, "");
}

export function priceVariants(price) {
  const v = new Set([String(price)]);
  if (price >= 10000) {
    const man = Math.floor(price / 10000);
    const rest = price % 10000;
    v.add(rest ? `${man}万${rest}` : `${man}万`);
    if (rest % 100 === 0) v.add(`${(price / 10000).toString()}万`);
  }
  return [...v];
}

export function verify(plan, pages) {
  const page = pages[plan.page - 1] ?? null;
  const texts = page ? [page.text] : pages.map((p) => p.text);
  const hay = normalize(texts.join("\n"));
  const priceFound = plan.price === 0 ? /無料|0円|¥0/.test(hay) : priceVariants(plan.price).some((v) => hay.includes(v));
  const evidenceFound = hay.includes(normalize(plan.evidence).replace(/…/g, ""));
  return { priceFound, evidenceFound, sourceUrl: page?.url ?? null };
}

export function taxIncluded(plan) {
  return plan.tax === "excluded" ? Math.round(plan.price * 1.1) : plan.price;
}

export function summarize(d, plans) {
  const gymType = d.gym_type;
  const min = (type) => {
    const xs = plans.filter((p) => p.plan_type === type && p.check.priceFound).map((p) => p.price_tax_in);
    return xs.length ? Math.min(...xs) : null;
  };
  const s = {
    monthly_fee_min: min("monthly"),
    total_price_min: min("course"),
    price_per_session_min: min("single"),
    trial_fee: min("trial"),
    admission_fee: min("admission"),
  };
  const flags = [];
  if (d.review_needed) flags.push(`AIの指摘: ${d.review_reason || "判断に迷いあり"}`);
  if (plans.some((p) => !p.check.priceFound)) flags.push("ページに無い金額がある");
  if (gymType === "personal" && s.monthly_fee_min != null && s.monthly_fee_min < 5000) flags.push("パーソナルなのに月額5,000円未満");
  if (s.total_price_min != null && s.monthly_fee_min != null && s.total_price_min < s.monthly_fee_min) flags.push("コース総額が月額より安い");
  if (s.price_per_session_min != null && s.price_per_session_min > 50000) flags.push("1回料金が50,000円超");
  if (s.total_price_min != null && s.total_price_min > 1000000) flags.push("コース総額が100万円超");
  return { summary: s, flags };
}
