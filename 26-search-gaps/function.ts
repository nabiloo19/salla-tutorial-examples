export default async (context:ProductSearched): Promise<Resp> => {
  const p = context.payload.properties;
  const found = p.results_count ?? p.results;

  // Only empty searches matter to this app. Skip everything else right away.
  if (typeof found !== "number" || found > 0) return Resp.success().setData({ skipped: true });
  const query = String(p.query || "").trim();
  if (query.length < 2) return Resp.success().setData({ skipped: true });

  const secret = context.settings?.sync_secret;
  if (!secret) return Resp.error().setStatus(412).setMessage("sync_secret missing");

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
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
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
