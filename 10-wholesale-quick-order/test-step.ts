// Runs the onboarding step's App Function on your machine, with no Salla and no server.
// Salla's Resp builder and the two web calls (customer groups, your server) are stand-ins.
import step from "./functions/wholesale.ts";

class Answer {
  success: boolean;
  status = 200;
  message = "";
  fields = {};
  constructor(success: boolean) { this.success = success; }
  setStatus(status: number) { this.status = status; return this; }
  setMessage(message: string) { this.message = message; return this; }
  setFields(message: string, fields: object) { this.message = message; this.fields = fields; return this; }
  setData() { return this; }
}
(globalThis as any).Resp = { success: () => new Answer(true), error: () => new Answer(false) };

// The store has three customer groups, on two pages.
const pages = [
  { data: [{ id: 501, name: "VIP" }, { id: 502, name: "عملاء الجملة" }], pagination: { currentPage: 1, totalPages: 2 } },
  { data: [{ id: 503, name: "Golden Customers" }], pagination: { currentPage: 2, totalPages: 2 } },
];
let groupsMode = "normal"; // "normal" | "none" | "slow"
let saved: any = null;

(globalThis as any).fetch = async (url: string, init: any = {}) => {
  if (url.startsWith("https://api.salla.dev/admin/v2/customers/groups")) {
    if (groupsMode === "slow") {
      // Salla never answers: only the function's own deadline ends the wait
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    }
    const page = Number(new URL(url).searchParams.get("page"));
    const body = groupsMode === "none" ? { data: [], pagination: { currentPage: 1, totalPages: 1 } } : pages[page - 1];
    return new Response(JSON.stringify(body), { status: 200 });
  }
  saved = JSON.parse(init.body); // the call to your server
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
};

const choice = (value: string) => [{ label: value === "amount" ? "مبلغ (ر.س)" : "عدد قطع", value }];
const samples: [string, string, any, any][] = [
  ["Arabic digits, extra spaces", "normal", { wholesale_group: "  عملاء   الجملة ", minimum_type: choice("amount"), minimum_value: "١٬٥٠٠" }, { function_secret: "s" }],
  ["Typed with ه instead of ة: still the same group", "normal", { wholesale_group: "عملاء الجمله", minimum_type: choice("amount"), minimum_value: "1000" }, { function_secret: "s" }],
  ["Group on page 2, by quantity", "normal", { wholesale_group: "golden customers", minimum_type: choice("quantity"), minimum_value: "24" }, { function_secret: "s" }],
  ["Empty form", "normal", { wholesale_group: "", minimum_type: [], minimum_value: "" }, { function_secret: "s" }],
  ["Unknown group and a negative minimum", "normal", { wholesale_group: "التجار", minimum_type: choice("amount"), minimum_value: "-5" }, { function_secret: "s" }],
  ["Half a piece", "normal", { wholesale_group: "VIP", minimum_type: choice("quantity"), minimum_value: "١٢٫٥" }, { function_secret: "s" }],
  ["Store without groups", "none", { wholesale_group: "عملاء الجملة", minimum_type: choice("amount"), minimum_value: "1000" }, { function_secret: "s" }],
  ["Salla too slow", "slow", { wholesale_group: "عملاء الجملة", minimum_type: choice("amount"), minimum_value: "1000" }, { function_secret: "s" }],
  ["Secret not written yet", "normal", { wholesale_group: "عملاء الجملة", minimum_type: choice("amount"), minimum_value: "1000" }, null],
];

for (const [name, mode, fields, settings] of samples) {
  groupsMode = mode;
  saved = null;
  const context = { merchant: { id: 1001 }, settings, payload: { merchant: 1001, data: { step: { slug: "wholesale", sort: 1 }, fields } } };
  const started = Date.now();
  const answer: any = await step(context as any);
  console.log(`\n${name}: ${answer.success ? "accepted" : "stopped"} (${answer.status}) in ${Date.now() - started} ms`);
  console.log("  ", answer.message, JSON.stringify(answer.fields));
  if (saved) console.log("   sent to your server:", JSON.stringify(saved));
}
