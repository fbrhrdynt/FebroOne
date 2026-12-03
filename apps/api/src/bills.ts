import { localDay } from "../../../packages/shared/domain";
import { billReminder, billStatus, rollOver, type BillData } from "../../../packages/shared/bills";
import { mapRecord } from "./app";
import type { DB } from "./db";

/**
 * Runs every minute from the scheduler:
 * 1. auto-debited bills whose billing date has passed move to the next cycle (with a version snapshot);
 * 2. the H-n reminder for today is created once per bill, billing date and offset.
 * "Today" is the owner's local day in their profile time zone.
 */
export async function runBillReminders(db: DB, now = new Date()) {
  const rows = (
    await db.query(
      "SELECT r.*, u.preferences AS owner_preferences FROM records r JOIN users u ON u.id=r.owner_id WHERE r.kind='bills' AND r.archived_at IS NULL",
    )
  ).rows;
  for (const row of rows) {
    const zone = row.owner_preferences?.timezone || "Asia/Jakarta";
    let today: string;
    try { today = localDay(now, zone); } catch { today = localDay(now, "Asia/Jakarta"); }
    let data: BillData = row.data;
    const rolled = rollOver(data, today);
    if (rolled) {
      const changed = await db.transaction(async (tx) => {
        const cur = (await tx.query("SELECT * FROM records WHERE id=$1 FOR UPDATE", [row.id])).rows[0];
        if (!cur || cur.version !== row.version || cur.archived_at) return false;
        await tx.query("INSERT INTO record_versions(record_id,owner_id,version,snapshot) VALUES($1,$2,$3,$4)",
          [row.id, row.owner_id, cur.version, JSON.stringify(mapRecord(cur))]);
        await tx.query("UPDATE records SET data=$1,version=version+1,updated_at=now() WHERE id=$2", [JSON.stringify(rolled), row.id]);
        await tx.query("INSERT INTO audit_logs(owner_id,action,entity_id) VALUES($1,'bill.rollover',$2)", [row.owner_id, row.id]);
        return true;
      });
      if (!changed) continue;
      data = rolled;
    }
    // Reminders from an earlier cycle (paid, rolled over or stopped) are no longer actionable.
    const current = billStatus(data) === "Cancelled" ? "" : `bill:${row.id}:${String(data.due || "").slice(0, 10)}:%`;
    await db.query(
      "UPDATE notifications SET read_at=now() WHERE owner_id=$1 AND record_id=$2 AND id LIKE 'bill:%' AND ($3::text='' OR id NOT LIKE $3::text) AND read_at IS NULL",
      [row.owner_id, row.id, current],
    );
    const n = billReminder({ id: row.id, title: row.title, data }, today);
    if (n)
      await db.query(
        "INSERT INTO notifications(id,owner_id,title,record_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [n.id, row.owner_id, n.title, row.id],
      );
  }
}
