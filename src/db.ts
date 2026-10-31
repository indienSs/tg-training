import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config";

let db: Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  chat_id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  starts_at TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free','booked','deleted')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_slots_upcoming ON slots (starts_at) WHERE status <> 'deleted';
CREATE UNIQUE INDEX IF NOT EXISTS idx_slots_unique_active ON slots (starts_at) WHERE status <> 'deleted';

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot_id INTEGER NOT NULL REFERENCES slots (id),
  user_chat_id INTEGER NOT NULL REFERENCES users (chat_id),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','confirmed','declined','cancelled','completed')),
  reminder_sent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_slot_active ON bookings (slot_id) WHERE status IN ('booked','confirmed');
CREATE INDEX IF NOT EXISTS idx_bookings_reminder ON bookings (reminder_sent, status);

CREATE TABLE IF NOT EXISTS broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  sent_to INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
`;

export function initDb(): void {
  mkdirSync(dirname(config.dbPath) || ".", { recursive: true });
  db = new Database(config.dbPath);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
}

export function getDb(): Database {
  return db;
}

export function closeDb(): void {
  db?.close();
}
