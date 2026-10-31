import { config } from "./config";
import { getDb } from "./db";

export type SlotStatus = "free" | "booked" | "deleted";

export interface Slot {
  id: number;
  starts_at: string;
  duration_min: number;
  status: SlotStatus;
}

export interface BookingRow {
  id: number;
  slot_id: number;
  user_chat_id: number;
  status: "booked" | "confirmed" | "declined" | "cancelled" | "completed";
  reminder_sent: number;
  starts_at: string;
  duration_min: number;
}

export interface ReminderRow {
  id: number;
  user_chat_id: number;
  starts_at: string;
}

export interface ScheduleRow extends Slot {
  client_chat_id: number | null;
  client_name: string | null;
  client_username: string | null;
}

export const nowIso = () => new Date().toISOString();

export function upsertUser(
  chatId: number,
  username: string | null,
  firstName: string | null,
): void {
  getDb()
    .prepare(
      `INSERT INTO users (chat_id, username, first_name, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (chat_id) DO UPDATE SET username = excluded.username, first_name = excluded.first_name`,
    )
    .run(chatId, username, firstName, nowIso());
}

export function countUsers(): number {
  const row = getDb().prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  return row.n;
}

export function allUserChatIds(): number[] {
  const rows = getDb().prepare("SELECT chat_id FROM users").all() as { chat_id: number }[];
  return rows.map((r) => r.chat_id);
}

export function deleteUser(chatId: number): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `UPDATE slots SET status = 'free'
       WHERE id IN (SELECT slot_id FROM bookings WHERE user_chat_id = ? AND status IN ('booked','confirmed'))`,
    ).run(chatId);
    db.prepare("DELETE FROM bookings WHERE user_chat_id = ?").run(chatId);
    db.prepare("DELETE FROM users WHERE chat_id = ?").run(chatId);
  })();
}

export function logBroadcast(label: string, sent: number, failed: number): void {
  getDb()
    .prepare("INSERT INTO broadcasts (text, sent_to, failed, created_at) VALUES (?, ?, ?, ?)")
    .run(label, sent, failed, nowIso());
}

export function slotById(id: number): Slot | undefined {
  return getDb().prepare("SELECT * FROM slots WHERE id = ?").get(id) as Slot | undefined;
}

export function freeFutureSlots(): Slot[] {
  const until = new Date(Date.now() + config.bookingHorizonDays * 86_400_000).toISOString();
  return getDb()
    .prepare(
      "SELECT * FROM slots WHERE status = 'free' AND starts_at > ? AND starts_at <= ? ORDER BY starts_at",
    )
    .all(nowIso(), until) as Slot[];
}

export function insertSlots(starts: Date[]): number {
  const stmt = getDb().prepare(
    "INSERT OR IGNORE INTO slots (starts_at, duration_min, status, created_at) VALUES (?, ?, 'free', ?)",
  );
  let created = 0;
  for (const start of starts) {
    created += stmt.run(start.toISOString(), config.trainingDurationMin, nowIso()).changes;
  }
  return created;
}

export function bookSlot(slotId: number, chatId: number): boolean {
  const db = getDb();
  const tx = db.transaction((): boolean => {
    const res = db
      .prepare("UPDATE slots SET status = 'booked' WHERE id = ? AND status = 'free'")
      .run(slotId);
    if (res.changes === 0) {
      return false;
    }
    db.prepare(
      "INSERT INTO bookings (slot_id, user_chat_id, status, created_at) VALUES (?, ?, 'booked', ?)",
    ).run(slotId, chatId, nowIso());
    return true;
  });
  return tx();
}

export function myBookings(chatId: number): BookingRow[] {
  return getDb()
    .prepare(
      `SELECT b.id, b.slot_id, b.user_chat_id, b.status, b.reminder_sent, s.starts_at, s.duration_min
       FROM bookings b JOIN slots s ON s.id = b.slot_id
       WHERE b.user_chat_id = ? AND b.status IN ('booked','confirmed') AND s.starts_at > ?
       ORDER BY s.starts_at`,
    )
    .all(chatId, nowIso()) as BookingRow[];
}

export function cancelBookingByUser(
  bookingId: number,
  chatId: number,
): { ok: boolean; startsAt: string } {
  const db = getDb();
  const tx = db.transaction((): { ok: boolean; startsAt: string } => {
    const b = db
      .prepare(
        "SELECT b.id, b.slot_id, b.user_chat_id, b.status, s.starts_at FROM bookings b JOIN slots s ON s.id = b.slot_id WHERE b.id = ?",
      )
      .get(bookingId) as (BookingRow & { starts_at: string }) | undefined;
    if (!b || b.user_chat_id !== chatId || (b.status !== "booked" && b.status !== "confirmed")) {
      return { ok: false, startsAt: "" };
    }
    db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(bookingId);
    db.prepare("UPDATE slots SET status = 'free' WHERE id = ?").run(b.slot_id);
    return { ok: true, startsAt: b.starts_at };
  });
  return tx();
}

export function confirmBooking(
  bookingId: number,
  chatId: number,
): { ok: boolean; startsAt: string } {
  const db = getDb();
  const tx = db.transaction((): { ok: boolean; startsAt: string } => {
    const b = db
      .prepare(
        "SELECT b.id, b.user_chat_id, b.status, s.starts_at FROM bookings b JOIN slots s ON s.id = b.slot_id WHERE b.id = ?",
      )
      .get(bookingId) as (BookingRow & { starts_at: string }) | undefined;
    if (!b || b.user_chat_id !== chatId || b.status !== "booked") {
      return { ok: false, startsAt: "" };
    }
    db.prepare("UPDATE bookings SET status = 'confirmed' WHERE id = ?").run(bookingId);
    return { ok: true, startsAt: b.starts_at };
  });
  return tx();
}

export function declineBooking(
  bookingId: number,
  chatId: number,
): { ok: boolean; startsAt: string } {
  const db = getDb();
  const tx = db.transaction((): { ok: boolean; startsAt: string } => {
    const b = db
      .prepare(
        "SELECT b.id, b.slot_id, b.user_chat_id, b.status, s.starts_at FROM bookings b JOIN slots s ON s.id = b.slot_id WHERE b.id = ?",
      )
      .get(bookingId) as (BookingRow & { starts_at: string }) | undefined;
    if (!b || b.user_chat_id !== chatId || b.status !== "booked") {
      return { ok: false, startsAt: "" };
    }
    db.prepare("UPDATE bookings SET status = 'declined' WHERE id = ?").run(bookingId);
    db.prepare("UPDATE slots SET status = 'free' WHERE id = ?").run(b.slot_id);
    return { ok: true, startsAt: b.starts_at };
  });
  return tx();
}

export function deleteSlotByTrainer(slotId: number): {
  ok: boolean;
  startsAt: string;
  clientChatId: number | null;
} {
  const db = getDb();
  const tx = db.transaction((): { ok: boolean; startsAt: string; clientChatId: number | null } => {
    const s = db
      .prepare("SELECT * FROM slots WHERE id = ? AND status IN ('free','booked')")
      .get(slotId) as Slot | undefined;
    if (!s) {
      return { ok: false, startsAt: "", clientChatId: null };
    }
    let clientChatId: number | null = null;
    if (s.status === "booked") {
      const b = db
        .prepare(
          "SELECT user_chat_id FROM bookings WHERE slot_id = ? AND status IN ('booked','confirmed')",
        )
        .get(slotId) as { user_chat_id: number } | undefined;
      if (b) {
        clientChatId = b.user_chat_id;
        db.prepare(
          "UPDATE bookings SET status = 'cancelled' WHERE slot_id = ? AND status IN ('booked','confirmed')",
        ).run(slotId);
      }
    }
    db.prepare("UPDATE slots SET status = 'deleted' WHERE id = ?").run(slotId);
    return { ok: true, startsAt: s.starts_at, clientChatId };
  });
  return tx();
}

export function scheduleRows(): ScheduleRow[] {
  return getDb()
    .prepare(
      `SELECT s.id, s.starts_at, s.duration_min, s.status,
              b.user_chat_id AS client_chat_id, u.first_name AS client_name, u.username AS client_username
       FROM slots s
       LEFT JOIN bookings b ON b.slot_id = s.id AND b.status IN ('booked','confirmed')
       LEFT JOIN users u ON u.chat_id = b.user_chat_id
       WHERE s.status IN ('free','booked') AND s.starts_at > ?
       ORDER BY s.starts_at
       LIMIT 40`,
    )
    .all(nowIso()) as ScheduleRow[];
}

export function remindersDue(): ReminderRow[] {
  const from = nowIso();
  const until = new Date(Date.now() + config.reminderLeadMin * 60_000).toISOString();
  return getDb()
    .prepare(
      `SELECT b.id, b.user_chat_id, s.starts_at
       FROM bookings b JOIN slots s ON s.id = b.slot_id
       WHERE b.status = 'booked' AND b.reminder_sent = 0 AND s.starts_at > ? AND s.starts_at <= ?`,
    )
    .all(from, until) as ReminderRow[];
}

export function markReminderSent(bookingId: number): void {
  getDb().prepare("UPDATE bookings SET reminder_sent = 1 WHERE id = ?").run(bookingId);
}

export function completePastBookings(): number {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT b.id, s.starts_at, s.duration_min
       FROM bookings b JOIN slots s ON s.id = b.slot_id
       WHERE b.status IN ('booked','confirmed') AND s.starts_at <= ?`,
    )
    .all(nowIso()) as { id: number; starts_at: string; duration_min: number }[];
  const ended = rows
    .filter((r) => new Date(r.starts_at).getTime() + r.duration_min * 60_000 <= Date.now())
    .map((r) => r.id);
  if (ended.length === 0) {
    return 0;
  }
  const stmt = db.prepare(
    "UPDATE bookings SET status = 'completed' WHERE id = ? AND status IN ('booked','confirmed')",
  );
  let n = 0;
  for (const id of ended) {
    n += stmt.run(id).changes;
  }
  return n;
}
