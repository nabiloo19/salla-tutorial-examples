export default async (context:ProductSearched): Promise<Resp> => {
  // Search Gaps: an App Function on products.searched. Salla runs it inside Salla for every search a
  // customer makes in the store. It ignores searches that found something, and sends the words of
  // empty searches to your server. Only the words, the store and the time leave Salla.
  // The live event sends total_results; the editor's type file only knows results_count and results
  const p: any = context.payload.properties;
  const found = p.total_results ?? p.results_count ?? p.results;

  // Only empty searches matter to this app. Skip everything else right away.
  if (typeof found !== "number" || found > 0) return Resp.success().setData({ skipped: true });
  const query = String(p.query || "").trim();
  if (query.length < 2) return Resp.success().setData({ skipped: true });

  // The key your server checks. It lives here, not in app settings: a setting your server writes
  // can take a long time to reach the function. Your function's code is visible to you, not to merchants.
  const FUNCTION_KEY = "YOUR_FUNCTION_KEY";

  // Send only what the dashboard needs: no IP, no device, no customer details.
  const body = JSON.stringify({
    merchant_id: context.merchant.id,
    query: query.slice(0, 100),
    locale: context.payload.context?.locale || null,
    searched_at: context.payload.timestamp,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch("https://YOUR_SERVER/salla/searches", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${FUNCTION_KEY}` },
      body,
      signal: controller.signal,
    });
    if (!res.ok) return Resp.error().setStatus(502).setMessage("backend " + res.status);
    return Resp.success().setData(await res.json());
  } catch (err) {
    return Resp.error().setStatus(504).setMessage("backend timed out");
  } finally {
    clearTimeout(timer);
  }
};
