import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { migrate } from "../scripts/migrate";
import { makeApp } from "../apps/api/src/app";
import { hashPassword } from "../apps/api/src/auth";
import { runBillReminders } from "../apps/api/src/bills";
import { pushPayload } from "../apps/api/src/push";
import type { DB } from "../apps/api/src/db";
import { billReminder, monthlyCost, nextDue, payBill, reminderDays, rollOver } from "../packages/shared/bills";
import { validateRecord, dueNotifications } from "../packages/shared/domain";

const bill = (data: any, title = "Netflix") => ({ id: "b1", title, data });

test("next billing date keeps the day of month and handles short months", () => {
  assert.equal(nextDue("2026-01-31", "Monthly", 31), "2026-02-28");
  assert.equal(nextDue("2026-02-28", "Monthly", 31), "2026-03-31");
  assert.equal(nextDue("2026-12-05", "Monthly"), "2027-01-05");
  assert.equal(nextDue("2026-12-05", "Quarterly"), "2027-03-05");
  assert.equal(nextDue("2024-02-29", "Yearly", 29), "2025-02-28");
  assert.equal(nextDue("2026-12-05", "Weekly"), "2026-12-12");
});

test("H-3 and H-1 by default, plus hari H; only the nearest reached offset fires", () => {
  const d = { amount: 186000, due: "2026-12-10", paymentMethod: "Kartu BCA", autoPay: true };
  assert.deepEqual(reminderDays(d), [3, 1, 0]);
  assert.equal(billReminder(bill(d), "2026-12-06"), null);
  const h3 = billReminder(bill(d), "2026-12-07")!;
  assert.equal(h3.id, "bill:b1:2026-12-10:3");
  assert.match(h3.title, /^3 hari lagi: Netflix Rp186\.000 ditagih otomatis via Kartu BCA \(10 Des\)/);
  assert.equal(billReminder(bill(d), "2026-12-08")!.id, "bill:b1:2026-12-10:3");
  const h1 = billReminder(bill(d), "2026-12-09")!;
  assert.equal(h1.id, "bill:b1:2026-12-10:1");
  assert.match(h1.title, /^Besok: Netflix/);
  assert.match(billReminder(bill(d), "2026-12-10")!.title, /^Hari ini: Netflix/);
  // A bill added the day before only gets the H-1 reminder, not H-3 as well.
  assert.equal(billReminder(bill(d), "2026-12-09")!.id.endsWith(":1"), true);
  assert.equal(billReminder(bill({ ...d, reminderDays: "7" }), "2026-12-03")!.id, "bill:b1:2026-12-10:7");
});

test("trial, planned cancellation, manual late and stopped bills read differently", () => {
  const base = { amount: 54990, due: "2026-12-10", paymentMethod: "GoPay" };
  assert.match(billReminder(bill({ ...base, status: "Trial" }, "Spotify"), "2026-12-07")!.title, /^Trial Spotify habis 3 hari lagi \(10 Des\)\. Berhenti sebelum itu/);
  assert.match(billReminder(bill({ ...base, status: "Cancelling" }, "Spotify"), "2026-12-09")!.title, /^Ingat berhenti langganan Spotify sebelum 10 Des/);
  assert.match(billReminder(bill(base, "Internet"), "2026-12-09")!.title, /^Besok: bayar Internet Rp54\.990 via GoPay/);
  const late = billReminder(bill(base, "Internet"), "2026-12-12")!;
  assert.equal(late.id, "bill:b1:2026-12-10:late");
  assert.equal(billReminder(bill({ ...base, autoPay: true }), "2026-12-12"), null);
  assert.equal(billReminder(bill({ ...base, status: "Cancelled" }), "2026-12-09"), null);
});

test("paying and auto-debit roll the bill to the next cycle; trials become active", () => {
  const d = { amount: 186000, due: "2026-12-10", frequency: "Monthly", billingDay: 10, status: "Trial" };
  const paid = payBill(d, "2026-12-09");
  assert.equal(paid.due, "2027-01-10"); assert.equal(paid.lastPaid, "2026-12-09"); assert.equal(paid.status, "Active");
  assert.equal(rollOver({ ...d, autoPay: false }, "2027-02-01"), null);
  assert.equal(rollOver({ ...d, autoPay: true }, "2026-12-10"), null);
  const rolled = rollOver({ ...d, autoPay: true }, "2027-02-11")!;
  assert.equal(rolled.due, "2027-03-10"); assert.equal(rolled.lastPaid, "2027-02-10"); assert.equal(rolled.status, "Active");
  assert.equal(Math.round(monthlyCost({ amount: 1200000, frequency: "Yearly" })), 100000);
  assert.equal(monthlyCost({ amount: 50000, status: "Cancelled" }), 0);
});

test("validation accepts the new bill fields and rejects bad reminder days", () => {
  const ok = validateRecord({ kind: "bills", title: "Netflix", data: { amount: 186000, due: "2026-12-10", frequency: "Monthly", paymentMethod: "BCA", status: "Trial", autoPay: true, reminderDays: "3,1", billingDay: 10, cancelUrl: "https://www.netflix.com/cancelplan" } });
  assert.equal(ok.title, "Netflix");
  assert.throws(() => validateRecord({ kind: "bills", title: "X", data: { reminderDays: "3,99" } }), /Pengingat/);
  assert.throws(() => validateRecord({ kind: "bills", title: "X", data: { billingDay: 40 } }), /Tanggal tagih/);
  assert.throws(() => validateRecord({ kind: "bills", title: "X", data: { status: "Paused" } }), /Status/);
  // The generic due-date reminder no longer duplicates bill reminders.
  assert.equal(dueNotifications([{ id: "b", kind: "bills", title: "N", tags: [], data: { due: "2026-01-01" } } as any], new Date("2026-02-01")).length, 0);
});

test("push shows the reminder text unless the owner turned previews off", () => {
  const s = { notification_title: "Besok: Netflix Rp186.000", notification_id: "bill:x:2026-12-10:1", record_id: "x", record_kind: "bills", owner_preferences: {} };
  assert.equal(pushPayload(s).body, "Besok: Netflix Rp186.000");
  assert.equal(pushPayload(s).url, "/bills?open=x");
  assert.equal(pushPayload({ ...s, owner_preferences: { pushPreview: false } }).body, "Anda memiliki pengingat baru.");
});

// ---------- scheduler against a real (in-memory) Postgres ----------
const origin = "http://localhost:4173";
const owner = randomUUID();
let pg: PGlite, db: DB, app: any, storage: string, cookie = "", csrf = "";
function adapter(p: any): DB {
  return {
    query: async (s: string, args?: any[]) => {
      if (!args && s.split(";").filter(Boolean).length > 1) { const results = await p.exec(s); return results.at(-1) || { rows: [] }; }
      return p.query(s, args);
    },
    transaction: (fn) => p.transaction((tx: any) => fn(adapter(tx))),
  };
}
const req = (method: string, url: string, payload?: any) => app.inject({ method, url, payload, headers: { origin, cookie, "x-csrf-token": csrf } });
before(async () => {
  pg = new PGlite(); await pg.waitReady; db = adapter(pg); await migrate(db);
  storage = await mkdtemp(path.join(os.tmpdir(), "febro-bills-"));
  await db.query("INSERT INTO users(id,email,name,password_hash,preferences) VALUES($1,$2,$3,$4,$5)",
    [owner, "b@example.test", "B", await hashPassword("bills-password-123"), JSON.stringify({ timezone: "Asia/Jayapura" })]);
  app = await makeApp(db, { origin, storage, secure: false });
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "b@example.test", password: "bills-password-123" }, headers: { origin } });
  cookie = String(r.headers["set-cookie"]).split(";")[0]; csrf = r.json().csrf;
});
after(async () => { await app.close(); await pg.close(); await rm(storage, { recursive: true, force: true }); });

test("scheduler sends H-n once, rolls auto-debit over in the owner's time zone and clears old reminders", async () => {
  const created = await req("POST", "/api/records", { kind: "bills", title: "Netflix", tags: [], data: { amount: 186000, due: "2026-12-10", frequency: "Monthly", billingDay: 10, paymentMethod: "Kartu BCA", autoPay: true, reminderDays: "3,1" } });
  assert.equal(created.statusCode, 200, created.body);
  const id = created.json().id;
  const notes = async () => (await req("GET", "/api/notifications?status=all")).json().filter((n: any) => n.kind === "bill");

  // 7 Dec 00:30 in Jayapura (UTC+9) is still 6 Dec in UTC: the owner's day counts, so H-3 fires.
  await runBillReminders(db, new Date("2026-12-06T15:30:00Z"));
  await runBillReminders(db, new Date("2026-12-06T16:30:00Z"));
  let n = await notes();
  assert.equal(n.length, 1);
  assert.equal(n[0].id, `bill:${id}:2026-12-10:3`);
  assert.match(n[0].title, /3 hari lagi: Netflix Rp186\.000 ditagih otomatis via Kartu BCA/);

  // The day after the billing date the auto-debited bill moves to January and December's reminders are cleared.
  await runBillReminders(db, new Date("2026-12-11T03:00:00Z"));
  const rec = (await req("GET", `/api/records/${id}`)).json();
  const data = rec.data ?? rec.record?.data;
  assert.equal(data.due, "2027-01-10");
  assert.equal(data.lastPaid, "2026-12-10");
  n = await notes();
  assert.ok(n.every((x: any) => x.read_at), "old cycle reminders are marked read");
  const audit = (await db.query("SELECT count(*)::int c FROM audit_logs WHERE action='bill.rollover' AND entity_id=$1", [id])).rows[0].c;
  assert.equal(audit, 1);

  const pref = await req("PATCH", "/api/preferences/notifications", { pushPreview: false });
  assert.equal(pref.statusCode, 200, pref.body);
  const prefs = (await db.query("SELECT preferences FROM users WHERE id=$1", [owner])).rows[0].preferences;
  assert.equal(prefs.pushPreview, false); assert.equal(prefs.timezone, "Asia/Jayapura");
});

test("instalment reminders accept a month-only start (YYYY-MM) instead of failing the whole scheduler", async () => {
  const { runDebtReminders } = await import("../apps/api/src/finance");
  const start = new Date(); start.setUTCMonth(start.getUTCMonth() - 2);
  const created = await req("POST", "/api/debts", {
    name: "KPR Test", direction: "borrowed", repaymentMode: "installment", apr: 0, months: 1, model: "reducing", rates: [],
    principal: "120000000", monthlyPayment: "2500000", repaymentStart: start.toISOString().slice(0, 7), dueDay: 5, reminderDays: 7,
  });
  assert.equal(created.statusCode, 200, created.body);
  await runDebtReminders(db);
  const n = (await db.query("SELECT count(*)::int c FROM notifications WHERE id LIKE 'debt-due:%' AND owner_id=$1", [owner])).rows[0].c;
  assert.ok(n >= 1, "overdue/upcoming instalments produce reminders");
});
