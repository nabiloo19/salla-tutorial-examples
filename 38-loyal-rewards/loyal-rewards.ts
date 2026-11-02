export default async (context: OrderStatusUpdated): Promise<Resp> => {
  // Loyal Rewards: an App Function on order.status.updated. When a customer's 3rd order is completed
  // they get bonus loyalty points, and more on their 10th; if that order is later canceled or
  // refunded, the points are taken back. It uses Salla's own loyalty program, so the customer sees
  // the points in their account and gets Salla's email. No server: the customer's loyalty history
  // is the app's record of what it already gave. The milestones and points are the app's settings.
  // Calls to api.salla.dev need no Authorization header here: Salla signs them for this store.
  const API = "https://api.salla.dev/admin/v2";
  const order = context.payload.data.order;
  const slug = order.status.slug;
  const customerId = order.customer?.id;
  const ref = String(order.reference_id);

  // Orders in these statuses count as done; a refund or cancel takes the reward back
  const DONE = ["completed", "delivering", "delivered", "shipped"];
  const UNDONE = ["canceled", "restored", "refunded"];

  if (!customerId) return Resp.success().setData({ skipped: "guest order" });
  if (slug !== "completed" && UNDONE.indexOf(slug) === -1) {
    return Resp.success().setData({ skipped: "status " + slug });
  }

  const s = context.settings || {};
  const milestones = [
    { orders: Number(s.first_milestone_orders) || 3, points: Number(s.first_milestone_points) || 50 },
    { orders: Number(s.second_milestone_orders) || 10, points: Number(s.second_milestone_points) || 200 },
  ];

  const call = async (path: string, method: string, body?: object) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(API + path, {
        method,
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const json: any = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, json };
    } catch (e) {
      return { ok: false, status: 0, json: { error: String(e) } };
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Read the customer's loyalty history: it is the app's record of what it already gave
  const history: { notes: string; points: number }[] = [];
  for (let page = 1; page <= 10; page++) {
    const r = await call("/customers/loyalty/points?customer_id=" + customerId + "&page=" + page, "GET");
    if (!r.ok) {
      // Without the history we can't tell what was already given, so give nothing
      console.log("loyalty history failed", r.status, JSON.stringify(r.json));
      return Resp.success().setData({ skipped: "loyalty history unavailable", status: r.status });
    }
    for (const e of r.json.data || []) history.push({ notes: e.notes || "", points: Number(e.points) || 0 });
    if (page >= (r.json.pagination?.totalPages || 1)) break;
  }

  // The reason text doubles as the app's record. Salla appends to a note once its points
  // are used, so match the start only; the closing ")" keeps order #12 from matching #123
  const awardNote = (milestone: number, orderRef: string) =>
    "مكافأة الطلب المكتمل رقم " + milestone + " (الطلب #" + orderRef + ")";
  const reverseNote = (orderRef: string) => "استرداد مكافأة (الطلب #" + orderRef + ")";
  const count = (note: string) => history.filter((e) => e.notes.indexOf(note) === 0).length;
  // An order can be completed and canceled more than once: it holds a reward while it has
  // more awards than reversals
  const given = (milestone: number, orderRef: string) =>
    count(awardNote(milestone, orderRef)) > count(reverseNote(orderRef));

  // 2a. Canceled or refunded: take back the reward this order earned, once
  if (UNDONE.indexOf(slug) !== -1) {
    const award = milestones.filter((m) => given(m.orders, ref))[0];
    if (!award) return Resp.success().setData({ skipped: "no reward on this order" });
    const r = await call("/customers/loyalty/points", "POST", {
      customers: [customerId],
      points: award.points,
      type: "minus",
      reason: reverseNote(ref),
      channel_send: ["email"],
    });
    console.log("reverse", ref, r.status, JSON.stringify(r.json));
    return Resp.success().setData({ reversed: award.points, order: ref, status: r.status });
  }

  // 2b. Completed: count the customer's done orders up to this one (reference numbers grow
  // with each order), so an order completed later can't make this one look like the 3rd
  const done: number[] = [order.id];
  const refs: string[] = [ref];
  for (let page = 1; page <= 10; page++) {
    const r = await call("/orders?customer_id=" + customerId + "&per_page=30&page=" + page, "GET");
    if (!r.ok) {
      console.log("orders list failed", r.status, JSON.stringify(r.json));
      return Resp.success().setData({ skipped: "orders list failed", status: r.status });
    }
    for (const o of r.json.data || []) {
      if (refs.indexOf(String(o.reference_id)) === -1) refs.push(String(o.reference_id));
      const earlier = Number(o.reference_id) < Number(ref);
      if (earlier && DONE.indexOf(o.status?.slug) !== -1 && done.indexOf(o.id) === -1) done.push(o.id);
    }
    if (page >= (r.json.pagination?.totalPages || 1)) break;
  }

  const hit = milestones.filter((m) => m.orders === done.length)[0];
  if (!hit) return Resp.success().setData({ done_orders: done.length, skipped: "not a milestone" });
  if (refs.filter((x) => given(hit.orders, x)).length > 0) {
    return Resp.success().setData({ done_orders: done.length, skipped: "milestone already rewarded" });
  }

  // 3. Give the points. Salla tells the customer by email with the reason as the message
  const r = await call("/customers/loyalty/points", "POST", {
    customers: [customerId],
    points: hit.points,
    type: "plus",
    reason: awardNote(hit.orders, ref),
    channel_send: ["email"],
  });
  console.log("award", ref, hit.orders, r.status, JSON.stringify(r.json));
  return Resp.success().setData({ done_orders: done.length, awarded: hit.points, status: r.status });
};
