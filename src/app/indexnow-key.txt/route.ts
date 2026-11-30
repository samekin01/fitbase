// IndexNow のキー確認用ファイル。検索エンジンがこの URL の内容と送信されたキーを照合する。
export function GET() {
  const key = process.env.INDEXNOW_KEY;
  if (!key) return new Response("Not Found", { status: 404 });
  return new Response(key, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
