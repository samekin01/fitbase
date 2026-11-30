// Google Places の formattedAddress には「名古屋市中村区中村区名駅」「宝町宝町２丁目 2丁目」のように
// 区・町名や丁目が重複して返るケースがあるため、保存前に正規化する。

const toHalfWidthDigits = (s: string) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

export function normalizeAddress(address: string | null | undefined): string {
  if (!address) return "";
  let out = address.trim();

  // 先頭の「日本、」を除去
  out = out.replace(/^日本[、,]\s*/, "");

  // 「中村区中村区」「星崎町星崎町」など同一の区・町・村名の連続を1つにまとめる
  out = out.replace(/([^\s\d０-９、,]{1,6}?[区町村])\1/g, "$1");

  // 「２丁目 2丁目」「２丁目 ２丁目」のように同じ丁目が続く場合は1つにまとめる
  out = out.replace(/([0-9０-９]+)丁目\s*([0-9０-９]+)丁目/g, (m, a: string, b: string) =>
    toHalfWidthDigits(a) === toHalfWidthDigits(b) ? `${a}丁目` : m,
  );

  return out;
}
