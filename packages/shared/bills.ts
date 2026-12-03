// Subscriptions & recurring bills: billing cycle, auto-debit roll-over and H-n reminders.
// Records of kind "bills" keep everything in `data`; this module is shared by the API scheduler and the web app.

export type BillStatus = "Active" | "Trial" | "Cancelling" | "Cancelled";
export type BillFrequency = "Monthly" | "Quarterly" | "Yearly" | "Weekly";
export type BillData = {
  amount?: number | string;
  due?: string;
  frequency?: BillFrequency | string;
  category?: string;
  paymentMethod?: string;
  status?: BillStatus | string;
  autoPay?: boolean;
  reminderDays?: string;
  cancelUrl?: string;
  billingDay?: number | string;
  lastPaid?: string;
  description?: string;
};
export type BillLike = { id: string; title: string; data: BillData | Record<string, unknown> };

export const BILL_STATUS: Record<BillStatus, string> = {
  Active: "Aktif",
  Trial: "Masa trial",
  Cancelling: "Mau berhenti",
  Cancelled: "Sudah berhenti",
};
export const BILL_FREQUENCY: Record<BillFrequency, string> = {
  Monthly: "Bulanan",
  Quarterly: "3 bulanan",
  Yearly: "Tahunan",
  Weekly: "Mingguan",
};
/** How many times a year each cycle charges. */
const PER_YEAR: Record<string, number> = { Monthly: 12, Quarterly: 4, Yearly: 1, Weekly: 52 };
export const DEFAULT_REMINDER_DAYS = [3, 1];
export const REMINDER_CHOICES = [7, 3, 1];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown) => String(v ?? "").slice(0, 10);

export function billStatus(d: BillData | Record<string, unknown>): BillStatus {
  const s = String((d as BillData).status || "Active");
  return (["Active", "Trial", "Cancelling", "Cancelled"].includes(s) ? s : "Active") as BillStatus;
}

/** Reminder offsets in days before the billing date, e.g. "3,1" → [3, 1]. Hari H (0) is always included. */
export function reminderDays(d: BillData | Record<string, unknown>): number[] {
  const raw = (d as BillData).reminderDays;
  const list = raw === undefined || raw === null || raw === ""
    ? DEFAULT_REMINDER_DAYS
    : String(raw).split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 30);
  return [...new Set([...list, 0])].sort((a, b) => b - a);
}
export const validReminderDays = (v: unknown) =>
  /^\d{1,2}(,\d{1,2}){0,4}$/.test(String(v)) && String(v).split(",").every((n) => Number(n) <= 30);

/** Calendar days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}
function addMonthsKeepingDay(key: string, months: number, anchorDay: number) {
  const [y, m] = key.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(anchorDay, last));
  return first.toISOString().slice(0, 10);
}
/** The billing date after `due`, keeping the original day of month (31 Jan → 28 Feb → 31 Mar). */
export function nextDue(due: string, frequency: string, billingDay?: number | string) {
  const anchor = Number(billingDay) >= 1 && Number(billingDay) <= 31 ? Number(billingDay) : Number(due.slice(8, 10));
  if (frequency === "Weekly") {
    const d = new Date(due + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  }
  const months = frequency === "Yearly" ? 12 : frequency === "Quarterly" ? 3 : 1;
  return addMonthsKeepingDay(due, months, anchor);
}

/** Monthly cost of one bill (yearly bills spread over 12 months). Cancelled bills cost nothing. */
export function monthlyCost(d: BillData | Record<string, unknown>) {
  if (billStatus(d) === "Cancelled") return 0;
  const amount = Number((d as BillData).amount || 0);
  return (amount * (PER_YEAR[String((d as BillData).frequency || "Monthly")] ?? 12)) / 12;
}

/**
 * Mark the current billing date as paid: move `due` to the next cycle.
 * A trial that gets paid becomes an active subscription.
 */
export function payBill(d: BillData, paidOn: string): BillData {
  const due = day(d.due);
  if (!ISO_DAY.test(due)) return { ...d, lastPaid: paidOn };
  const status = billStatus(d);
  return {
    ...d,
    lastPaid: paidOn,
    due: nextDue(due, String(d.frequency || "Monthly"), d.billingDay),
    status: status === "Trial" ? "Active" : status,
  };
}

/**
 * Auto-debit roll-over: once the billing date has passed, an auto-debited bill is assumed charged
 * and moves to its next cycle. Returns null when nothing changes.
 */
export function rollOver(d: BillData, today: string): BillData | null {
  const status = billStatus(d);
  let due = day(d.due);
  if (!d.autoPay || status === "Cancelled" || !ISO_DAY.test(due) || due >= today) return null;
  let last = due;
  for (let i = 0; i < 600 && due < today; i++) {
    last = due;
    due = nextDue(due, String(d.frequency || "Monthly"), d.billingDay);
  }
  return { ...d, due, lastPaid: last, status: status === "Trial" ? "Active" : status };
}

const rp = (v: unknown) =>
  "Rp" + new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.round(Number(v || 0)));
const shortDate = (key: string) =>
  new Date(key + "T12:00:00Z").toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
function when(daysLeft: number) {
  if (daysLeft === 0) return "hari ini";
  if (daysLeft === 1) return "besok";
  return `${daysLeft} hari lagi`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The reminder that should exist today for a bill, or null.
 * Only the nearest reached offset fires, so a bill added late never sends H-3 and H-1 at once.
 * The id is stable per bill, billing date and offset, so each reminder is created once.
 */
export function billReminder(r: BillLike, today: string): { id: string; title: string; due: string; daysLeft: number } | null {
  const d = r.data as BillData;
  const status = billStatus(d);
  const due = day(d.due);
  if (status === "Cancelled" || !ISO_DAY.test(due)) return null;
  const left = daysBetween(today, due);
  const amount = Number(d.amount) > 0 ? ` ${rp(d.amount)}` : "";
  const via = d.paymentMethod ? ` via ${d.paymentMethod}` : "";
  const date = shortDate(due);
  if (left < 0) {
    if (d.autoPay) return null;
    return { id: `bill:${r.id}:${due}:late`, title: `Belum dibayar: ${r.title}${amount} (jatuh tempo ${date})`, due, daysLeft: left };
  }
  const reached = reminderDays(d).filter((n) => left <= n);
  if (!reached.length) return null;
  const offset = Math.min(...reached);
  let title: string;
  if (status === "Trial")
    title = `Trial ${r.title} habis ${when(left)} (${date}). Berhenti sebelum itu kalau tidak dipakai; kalau lanjut ditagih${amount}${via}.`;
  else if (status === "Cancelling")
    title = `Ingat berhenti langganan ${r.title} ${left === 0 ? "hari ini" : `sebelum ${date}`} supaya tidak ditagih${amount}.`;
  else if (d.autoPay)
    title = `${cap(when(left))}: ${r.title}${amount} ditagih otomatis${via} (${date}).`;
  else
    title = `${cap(when(left))}: bayar ${r.title}${amount}${via} (${date}).`;
  return { id: `bill:${r.id}:${due}:${offset}`, title, due, daysLeft: left };
}
