import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Repeat, Check as CheckIcon, Pencil, Archive, ExternalLink, CirclePause, CircleX, RotateCcw } from "lucide-react";
import type { RecordItem } from "../../../../packages/shared/catalog";
import {
  BILL_FREQUENCY, BILL_STATUS, REMINDER_CHOICES, billStatus, daysBetween, monthlyCost, payBill, reminderDays, type BillData,
} from "../../../../packages/shared/bills";
import * as store from "../store";
import { formatMoneyInput } from "../money";
import { useFinance, useRecords, todayKey, rupiah, fmtDay } from "./data";
import { Sheet, Section, Row, Empty, PageHead, Stat, Segmented, ErrorNote, cx } from "./ui";
import { SearchSelect } from "./SearchSelect";

const SERVICES = [
  "Netflix", "Spotify", "YouTube Premium", "Disney+ Hotstar", "Vidio", "Prime Video", "Apple Music", "iCloud+", "Google One",
  "ChatGPT Plus", "Claude Pro", "Canva Pro", "Microsoft 365", "Viu", "WeTV", "Catchplay+", "Adobe Creative Cloud",
  "IndiHome", "Biznet", "First Media", "Paket data", "Gym", "Asuransi", "BPJS Kesehatan", "Domain & hosting",
];
const METHODS = [
  "Kartu kredit", "Kartu debit", "GoPay", "OVO", "DANA", "ShopeePay", "LinkAja", "Virtual account", "Transfer bank",
  "Pulsa", "Apple ID", "Google Play", "PayPal", "Autodebet rekening",
];
const digits = (v: unknown) => String(v ?? "").replace(/[^0-9]/g, "");
const dueOf = (r: RecordItem) => String(r.data.due || "").slice(0, 10);
const shortDay = (k: string) => fmtDay(k, { day: "numeric", month: "short", year: "numeric" });
function whenLabel(left: number) {
  if (left < 0) return `Terlambat ${-left} hari`;
  if (left === 0) return "Hari ini";
  if (left === 1) return "Besok";
  return `${left} hari lagi`;
}
const tone = (left: number) => (left < 0 ? "danger" : left <= 3 ? "warn" : "");
const statusTone: Record<string, string> = { Trial: "warn", Cancelling: "danger", Cancelled: "", Active: "ok" };
const reminderText = (d: BillData) =>
  reminderDays(d).map((n) => (n === 0 ? "hari H" : `H-${n}`)).join(", ");

export function useBills() {
  const records = useRecords();
  const today = todayKey();
  return useMemo(() => {
    const bills = (records.data || []).filter((r) => r.kind === "bills" && !r.archivedAt);
    const rows = bills.map((r) => {
      const d = r.data as BillData, due = dueOf(r);
      return { r, d, due, status: billStatus(d), left: due ? daysBetween(today, due) : null as number | null };
    });
    return { rows, today, loading: records.isPending, error: records.error };
  }, [records.data, records.isPending, records.error, today]);
}

export default function Bills() {
  const s = useBills();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<"active" | "stopped">("active");
  const [editing, setEditing] = useState<RecordItem | { new: true } | null>(null);
  const [paying, setPaying] = useState<RecordItem | null>(null);
  const openId = params.get("open");
  const selected = s.rows.find((x) => x.r.id === openId);
  const setOpen = (id: string | null) => setParams(id ? { open: id } : {}, { replace: !id });

  const live = s.rows.filter((x) => x.status !== "Cancelled");
  const stopped = s.rows.filter((x) => x.status === "Cancelled");
  const perMonth = live.reduce((n, x) => n + monthlyCost(x.d), 0);
  const soon = live.filter((x) => x.left !== null && x.left <= 7 && !(x.left < 0 && x.d.autoPay)).sort((a, b) => a.due.localeCompare(b.due));
  const next = [...live].filter((x) => x.due && x.left !== null && x.left >= 0).sort((a, b) => a.due.localeCompare(b.due))[0];
  const list = (tab === "active" ? live : stopped).sort((a, b) => (a.due || "9").localeCompare(b.due || "9"));

  if (s.loading) return <><div className="o-skel" /><div className="o-skel" /></>;
  return (
    <>
      <PageHead title="Langganan" subtitle="Tagihan rutin, kapan ditagih, bayar pakai apa, dan pengingatnya."
        actions={<button className="o-btn primary small" onClick={() => setEditing({ new: true })}><Plus size={15} /> Tambah</button>} />
      <ErrorNote error={s.error} />
      <div className="o-stats">
        <Stat label="Per bulan" value={rupiah(perMonth, true)} hint={`${live.length} langganan aktif`} />
        <Stat label="Per tahun" value={rupiah(perMonth * 12, true)} />
        <Stat label="Berikutnya" value={next ? `${next.r.title}` : "—"} hint={next ? `${whenLabel(next.left!)} · ${rupiah(next.d.amount)}` : undefined} />
        <Stat label="Trial / mau berhenti" value={live.filter((x) => x.status === "Trial" || x.status === "Cancelling").length}
          tone={live.some((x) => x.status === "Trial" || x.status === "Cancelling") ? "var(--warn)" : undefined} />
      </div>

      <Section title="7 hari ke depan" count={soon.length || undefined}>
        {soon.length ? (
          <div className="o-list">
            {soon.map((x) => (
              <Row key={x.r.id} onClick={() => setOpen(x.r.id)}
                icon={<span className="o-kind-icon" style={{ "--tint": x.left! < 0 ? "var(--danger)" : x.left! <= 1 ? "var(--warn)" : "var(--c-money)" } as React.CSSProperties}><Repeat size={16} /></span>}
                title={x.r.title}
                meta={<>
                  <span className={cx("o-tag", tone(x.left!))}>{whenLabel(x.left!)}</span>
                  <span>{fmtDay(x.due, { day: "numeric", month: "short" })}</span>
                  {x.d.paymentMethod && <span>{x.d.paymentMethod}</span>}
                  {x.status !== "Active" && <span className={cx("o-tag", statusTone[x.status])}>{BILL_STATUS[x.status]}</span>}
                </>}
                trailing={<span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span className="o-trailing">{x.d.amount ? rupiah(x.d.amount) : ""}</span>
                  {!x.d.autoPay && <button className="o-btn primary small" onClick={(e) => { e.stopPropagation(); setPaying(x.r); }}>Bayar</button>}
                </span>} />
            ))}
          </div>
        ) : <Empty icon={<CheckIcon size={18} />} title="Tidak ada tagihan minggu ini" text={next ? `Berikutnya ${next.r.title}, ${whenLabel(next.left!).toLowerCase()}.` : "Tambahkan langganan untuk mulai diingatkan."} />}
      </Section>

      <Segmented label="Status langganan" value={tab} onChange={setTab}
        options={[{ value: "active", label: "Aktif", count: live.length }, { value: "stopped", label: "Sudah berhenti", count: stopped.length }]} />
      {list.length ? (
        <div className="o-cards">
          {list.map((x) => (
            <button key={x.r.id} type="button" className="o-hub-card" style={{ textAlign: "left", font: "inherit", color: "inherit", cursor: "pointer" }} onClick={() => setOpen(x.r.id)}>
              <header>
                <span className="o-kind-icon" style={{ "--tint": "var(--c-money)" } as React.CSSProperties}><Repeat size={16} /></span>
                <div>
                  <h3>{x.r.title}</h3>
                  <div className="o-row-meta">
                    <span>{BILL_FREQUENCY[x.d.frequency as keyof typeof BILL_FREQUENCY] || "Bulanan"}</span>
                    {x.status !== "Active" ? <span className={cx("o-tag", statusTone[x.status])}>{BILL_STATUS[x.status]}</span>
                      : x.d.autoPay ? <span className="o-tag">Otomatis</span> : null}
                  </div>
                </div>
              </header>
              <div className="o-hub-facts">
                {x.d.amount ? <span><b>{rupiah(x.d.amount)}</b></span> : null}
                {x.due && x.status !== "Cancelled" ? <span>Tagih <b>{fmtDay(x.due, { day: "numeric", month: "short" })}</b></span> : null}
                {x.d.paymentMethod && <span><b>{x.d.paymentMethod}</b></span>}
              </div>
            </button>
          ))}
        </div>
      ) : <Empty icon={<Repeat size={20} />} title={tab === "active" ? "Belum ada langganan" : "Belum ada yang dihentikan"}
          text={tab === "active" ? "Contoh: Netflix, Spotify, iCloud, internet rumah, gym." : undefined}
          action={tab === "active" ? <button className="o-btn small" onClick={() => setEditing({ new: true })}>Tambah langganan</button> : undefined} />}

      {selected && <BillSheet row={selected} onClose={() => setOpen(null)} onEdit={() => setEditing(selected.r)} onPay={() => setPaying(selected.r)} />}
      {paying && <PaySheet bill={paying} onClose={() => setPaying(null)} />}
      {editing && <BillForm bill={"new" in editing ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

async function saveBill(r: RecordItem, data: BillData) {
  return store.saveRecord({ id: r.id, kind: "bills", title: r.title, tags: r.tags, version: r.version, data: clean(data) });
}
function clean(d: BillData) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (v !== undefined && v !== null && v !== "") out[k] = v;
  return out;
}

function BillSheet({ row, onClose, onEdit, onPay }: { row: ReturnType<typeof useBills>["rows"][number]; onClose: () => void; onEdit: () => void; onPay: () => void }) {
  const q = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [confirm, setConfirm] = useState<"" | "stop" | "archive">("");
  const { r, d, status, left, due } = row;
  const run = async (fn: () => Promise<unknown>, close = false) => {
    setBusy(true); setError(undefined);
    try { await fn(); await q.invalidateQueries({ queryKey: ["records"] }); if (close) onClose(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const setStatus = (s: string) => run(() => saveBill(r, { ...d, status: s }));
  return (
    <Sheet open onOpenChange={(v) => !v && onClose()} title={r.title} wide>
      <div className="o-stats" style={{ gridTemplateColumns: "repeat(2,minmax(0,1fr))" }}>
        <Stat label="Nominal" value={d.amount ? rupiah(d.amount) : "—"} hint={BILL_FREQUENCY[d.frequency as keyof typeof BILL_FREQUENCY] || "Bulanan"} />
        <Stat label={status === "Trial" ? "Trial habis" : "Tagihan berikutnya"} value={due && status !== "Cancelled" ? fmtDay(due, { day: "numeric", month: "short" }) : "—"}
          hint={due && status !== "Cancelled" && left !== null ? whenLabel(left) : undefined} tone={left !== null && left < 0 && !d.autoPay ? "var(--danger)" : undefined} />
      </div>
      {status === "Trial" && <div className="o-card" style={{ padding: 12, marginBottom: 12 }}>Masa trial. Kalau tidak dipakai, berhenti sebelum {due ? shortDay(due) : "tanggal tagih"} supaya tidak ditagih.</div>}
      {status === "Cancelling" && <div className="o-card" style={{ padding: 12, marginBottom: 12 }}>Kamu berencana berhenti. Pengingat akan muncul sebelum {due ? shortDay(due) : "tanggal tagih"}. Setelah benar-benar berhenti, tekan <b>Sudah berhenti</b>.</div>}
      <div className="o-page-actions" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        {status !== "Cancelled" && <button className="o-btn primary small" disabled={busy} onClick={onPay}><CheckIcon size={14} /> Sudah dibayar</button>}
        <button className="o-btn small" onClick={onEdit}><Pencil size={14} /> Edit</button>
        {d.cancelUrl && <a className="o-btn small" href={d.cancelUrl} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} /> Halaman berhenti</a>}
        {(status === "Active" || status === "Trial") && <button className="o-btn small" disabled={busy} onClick={() => setStatus("Cancelling")}><CirclePause size={14} /> Mau berhenti</button>}
        {status === "Cancelling" && <button className="o-btn small" disabled={busy} onClick={() => setStatus("Active")}><RotateCcw size={14} /> Tetap lanjut</button>}
        {status !== "Cancelled" && <button className="o-btn small" disabled={busy} onClick={() => setConfirm("stop")}><CircleX size={14} /> Sudah berhenti</button>}
        {status === "Cancelled" && <button className="o-btn small" disabled={busy} onClick={onEdit}><RotateCcw size={14} /> Langganan lagi</button>}
        <button className="o-btn small ghost" onClick={() => setConfirm("archive")}><Archive size={14} /> Arsipkan</button>
      </div>
      {confirm && (
        <div className="o-card" style={{ padding: 14, marginBottom: 16, display: "grid", gap: 10 }}>
          <span>{confirm === "stop" ? "Tandai sudah berhenti? Pengingat untuk langganan ini dimatikan." : "Arsipkan langganan ini? Data tidak dihapus permanen, tapi tidak tampil lagi."}</span>
          <div className="o-page-actions">
            <button className={cx("o-btn small", confirm === "archive" ? "danger" : "primary")} disabled={busy}
              onClick={() => (confirm === "stop" ? run(() => saveBill(r, { ...d, status: "Cancelled" })).then(() => setConfirm("")) : run(() => store.archiveRecord(r), true))}>
              {confirm === "stop" ? "Ya, sudah berhenti" : "Ya, arsipkan"}</button>
            <button className="o-btn small ghost" onClick={() => setConfirm("")}>Batal</button>
          </div>
        </div>
      )}
      <ErrorNote error={error} />
      <Section title="Detail">
        <dl className="o-facts">
          <div><dt>Bayar pakai</dt><dd>{d.paymentMethod || "—"}</dd></div>
          <div><dt>Penagihan</dt><dd>{d.autoPay ? "Otomatis (auto-debit)" : "Bayar manual"}</dd></div>
          <div><dt>Status</dt><dd>{BILL_STATUS[status]}</dd></div>
          <div><dt>Pengingat</dt><dd>{status === "Cancelled" ? "Mati" : reminderText(d)}</dd></div>
          {d.category && <div><dt>Kategori</dt><dd>{d.category}</dd></div>}
          {d.lastPaid && <div><dt>Terakhir dibayar</dt><dd>{shortDay(String(d.lastPaid).slice(0, 10))}</dd></div>}
        </dl>
        {d.description && <div className="o-card o-prose" style={{ marginTop: 10 }}>{d.description}</div>}
        {d.autoPay && status !== "Cancelled" && <p className="o-row-meta" style={{ marginTop: 8 }}>Karena ditagih otomatis, tanggal tagih maju sendiri ke periode berikutnya setelah lewat. Tidak perlu menekan "Sudah dibayar" kecuali ingin mencatat pengeluarannya.</p>}
      </Section>
    </Sheet>
  );
}

function PaySheet({ bill, onClose }: { bill: RecordItem; onClose: () => void }) {
  const q = useQueryClient();
  const finance = useFinance();
  const d = bill.data as BillData;
  const [amount, setAmount] = useState(formatMoneyInput(Math.round(Number(d.amount || 0))));
  const [date, setDate] = useState(todayKey());
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const accounts: any[] = finance.data?.accounts || [];
  const value = Number(digits(amount) || 0);
  const nextData = payBill(d, date);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      if (account && value)
        await store.addTransaction({ kind: "expense", accountId: account, amount: String(value), category: d.category || "Langganan",
          date, description: `${bill.title}${d.due ? ` · ${shortDay(String(d.due).slice(0, 10))}` : ""}`, key: crypto.randomUUID() });
      await saveBill(bill, nextData);
      await Promise.all([q.invalidateQueries({ queryKey: ["records"] }), q.invalidateQueries({ queryKey: ["finance"] })]);
      onClose();
    } catch (err) { setError(err); } finally { setBusy(false); }
  }
  return (
    <Sheet open onOpenChange={(v) => !v && onClose()} title={`Bayar ${bill.title}`}>
      <form className="o-form" onSubmit={submit}>
        <div className="o-form-row">
          <label className="o-field"><span>Nominal</span>
            <input className="o-input" inputMode="numeric" value={amount} onChange={(e) => setAmount(formatMoneyInput(e.target.value))} placeholder="0" /></label>
          <label className="o-field"><span>Tanggal bayar</span>
            <input className="o-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} max={todayKey()} /></label>
        </div>
        <label className="o-field"><span>Catat sebagai pengeluaran dari (opsional)</span>
          <SearchSelect label="Rekening" value={account} onChange={setAccount} emptyLabel="Jangan catat sebagai pengeluaran"
            options={accounts.map((a: any) => ({ value: a.id, label: a.name, hint: `${a.type} · ${rupiah(a.balance)}` }))} /></label>
        {nextData.due && <p className="o-row-meta" style={{ display: "block" }}>Tagihan berikutnya jadi <b>{shortDay(String(nextData.due))}</b>, pengingat ({reminderText(nextData)}) ikut menyesuaikan.</p>}
        <ErrorNote error={error} />
        <button className="o-btn primary block" disabled={busy}>{busy ? "Menyimpan…" : `Tandai dibayar${value ? ` · ${rupiah(value)}` : ""}`}</button>
      </form>
    </Sheet>
  );
}

function BillForm({ bill, onClose }: { bill: RecordItem | null; onClose: () => void }) {
  const q = useQueryClient();
  const d = (bill?.data || {}) as BillData;
  const isNew = !bill;
  const [title, setTitle] = useState(bill?.title || "");
  const [amount, setAmount] = useState(d.amount ? formatMoneyInput(Math.round(Number(d.amount))) : "");
  const [due, setDue] = useState(String(d.due || "").slice(0, 10));
  const [frequency, setFrequency] = useState(String(d.frequency || "Monthly"));
  const [method, setMethod] = useState(d.paymentMethod || "");
  const [status, setStatus] = useState(bill && billStatus(d) !== "Cancelled" ? billStatus(d) : "Active");
  const [autoPay, setAutoPay] = useState(isNew ? true : !!d.autoPay);
  const [days, setDays] = useState<number[]>(isNew ? [3, 1] : reminderDays(d).filter((n) => n > 0));
  const [category, setCategory] = useState(d.category || "Langganan");
  const [cancelUrl, setCancelUrl] = useState(d.cancelUrl || "");
  const [notes, setNotes] = useState(d.description || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => { if (cancelUrl && !/^https:\/\//i.test(cancelUrl) && /^[\w.-]+\.[a-z]{2,}/i.test(cancelUrl)) setCancelUrl("https://" + cancelUrl); }, [cancelUrl]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      if (!title.trim()) throw new Error("Nama langganan wajib diisi");
      if (!due) throw new Error("Tanggal tagih wajib diisi");
      const data: BillData = {
        ...d, amount: Number(digits(amount) || 0) || undefined, due, frequency, paymentMethod: method.trim() || undefined,
        status, autoPay, reminderDays: [...days].sort((a, b) => b - a).join(",") || "0", category: category.trim() || undefined,
        cancelUrl: cancelUrl.trim() || undefined, billingDay: Number(due.slice(8, 10)), description: notes.trim() || undefined,
      };
      await store.saveRecord({ id: bill?.id, kind: "bills", title: title.trim(), tags: bill?.tags || [], version: bill?.version, data: clean(data) });
      await q.invalidateQueries({ queryKey: ["records"] });
      onClose();
    } catch (err) { setError(err); } finally { setBusy(false); }
  }
  return (
    <Sheet open onOpenChange={(v) => !v && onClose()} title={isNew ? "Tambah langganan" : "Edit langganan"}>
      <form className="o-form" onSubmit={submit}>
        <label className="o-field"><span>Nama</span>
          <input className="o-input" list="bill-services" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Netflix" maxLength={240} required />
          <datalist id="bill-services">{SERVICES.map((s) => <option key={s} value={s} />)}</datalist></label>
        <div className="o-form-row">
          <label className="o-field"><span>Nominal</span>
            <input className="o-input" inputMode="numeric" value={amount} onChange={(e) => setAmount(formatMoneyInput(e.target.value))} placeholder="0" /></label>
          <label className="o-field"><span>Frekuensi</span>
            <select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
              {Object.entries(BILL_FREQUENCY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
        </div>
        <div className="o-form-row">
          <label className="o-field"><span>{status === "Trial" ? "Trial habis / mulai ditagih" : "Tagihan berikutnya"}</span>
            <input className="o-input" type="date" value={due} onChange={(e) => setDue(e.target.value)} required /></label>
          <label className="o-field"><span>Bayar pakai</span>
            <input className="o-input" list="bill-methods" value={method} onChange={(e) => setMethod(e.target.value)} placeholder="Contoh: Kartu kredit BCA" maxLength={120} />
            <datalist id="bill-methods">{METHODS.map((s) => <option key={s} value={s} />)}</datalist></label>
        </div>
        <div className="o-field"><span>Status</span>
          <div className="o-link-slot">
            {(["Active", "Trial", "Cancelling"] as const).map((k) => (
              <button type="button" key={k} className={cx("o-pill", status === k && "on")} aria-pressed={status === k} onClick={() => setStatus(k)}>{BILL_STATUS[k]}</button>
            ))}
          </div>
        </div>
        <div className="o-field"><span>Ingatkan saya</span>
          <div className="o-link-slot">
            {REMINDER_CHOICES.map((n) => (
              <button type="button" key={n} className={cx("o-pill", days.includes(n) && "on")} aria-pressed={days.includes(n)}
                onClick={() => setDays((v) => (v.includes(n) ? v.filter((x) => x !== n) : [...v, n]))}>H-{n}</button>
            ))}
            <span className="o-pill on" aria-disabled>Hari H</span>
          </div>
        </div>
        <label className="o-field" style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 10 }}>
          <input type="checkbox" checked={autoPay} onChange={(e) => setAutoPay(e.target.checked)} />
          <span style={{ margin: 0 }}>Ditagih otomatis (kartu / auto-debit). Tanggal maju sendiri setiap periode.</span>
        </label>
        <div className="o-form-row">
          <label className="o-field"><span>Kategori</span><input className="o-input" value={category} onChange={(e) => setCategory(e.target.value)} maxLength={80} /></label>
          <label className="o-field"><span>Link berhenti langganan (opsional)</span>
            <input className="o-input" type="url" value={cancelUrl} onChange={(e) => setCancelUrl(e.target.value)} placeholder="https://…" /></label>
        </div>
        <label className="o-field"><span>Catatan</span><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Contoh: akun keluarga, dibagi 4 orang" /></label>
        <ErrorNote error={error} />
        <button className="o-btn primary block" disabled={busy}>{busy ? "Menyimpan…" : isNew ? "Simpan langganan" : "Simpan perubahan"}</button>
      </form>
    </Sheet>
  );
}
