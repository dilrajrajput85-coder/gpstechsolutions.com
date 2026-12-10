import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';

export function createDatabase(filename) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','manager','accountant','operator','viewer')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS parties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE,
      name TEXT NOT NULL,
      gstin TEXT,
      phone TEXT,
      email TEXT,
      address TEXT,
      state TEXT,
      party_type TEXT NOT NULL DEFAULT 'both',
      credit_limit REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration TEXT UNIQUE NOT NULL,
      vehicle_type TEXT,
      capacity REAL,
      owner_party_id INTEGER,
      fitness_expiry TEXT,
      insurance_expiry TEXT,
      permit_expiry TEXT,
      puc_expiry TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY(owner_party_id) REFERENCES parties(id)
    );
    CREATE TABLE IF NOT EXISTS lrs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lr_number TEXT UNIQUE NOT NULL,
      lr_date TEXT NOT NULL,
      consignor_id INTEGER,
      consignee_id INTEGER,
      from_place TEXT NOT NULL,
      to_place TEXT NOT NULL,
      vehicle_id INTEGER,
      eway_bill TEXT,
      goods_description TEXT NOT NULL,
      packages INTEGER NOT NULL DEFAULT 0,
      actual_weight REAL NOT NULL DEFAULT 0,
      charged_weight REAL NOT NULL DEFAULT 0,
      freight REAL NOT NULL DEFAULT 0,
      advance REAL NOT NULL DEFAULT 0,
      balance_freight REAL NOT NULL DEFAULT 0,
      gst_percent REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'booked',
      invoice_id INTEGER,
      pod_status TEXT NOT NULL DEFAULT 'pending',
      pod_document TEXT,
      remarks TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(consignor_id) REFERENCES parties(id),
      FOREIGN KEY(consignee_id) REFERENCES parties(id),
      FOREIGN KEY(vehicle_id) REFERENCES vehicles(id),
      FOREIGN KEY(created_by) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS trips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_number TEXT UNIQUE NOT NULL,
      trip_date TEXT NOT NULL,
      vehicle_id INTEGER NOT NULL,
      driver_name TEXT,
      driver_phone TEXT,
      opening_km REAL,
      closing_km REAL,
      diesel REAL NOT NULL DEFAULT 0,
      toll REAL NOT NULL DEFAULT 0,
      other_expense REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'scheduled',
      remarks TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(vehicle_id) REFERENCES vehicles(id)
    );
    CREATE TABLE IF NOT EXISTS trip_lrs (
      trip_id INTEGER NOT NULL,
      lr_id INTEGER NOT NULL,
      PRIMARY KEY(trip_id, lr_id),
      FOREIGN KEY(trip_id) REFERENCES trips(id) ON DELETE CASCADE,
      FOREIGN KEY(lr_id) REFERENCES lrs(id)
    );
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT UNIQUE NOT NULL,
      invoice_date TEXT NOT NULL,
      party_id INTEGER NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      gst_percent REAL NOT NULL DEFAULT 0,
      gst_amount REAL NOT NULL DEFAULT 0,
      round_off REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      due_date TEXT,
      remarks TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(party_id) REFERENCES parties(id)
    );
    CREATE TABLE IF NOT EXISTS invoice_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL,
      lr_id INTEGER,
      description TEXT NOT NULL,
      sac_code TEXT DEFAULT '996511',
      amount REAL NOT NULL,
      FOREIGN KEY(invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
      FOREIGN KEY(lr_id) REFERENCES lrs(id)
    );
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL,
      entry_date TEXT NOT NULL,
      voucher_type TEXT NOT NULL,
      voucher_number TEXT,
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      narration TEXT,
      reference_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(party_id) REFERENCES parties(id)
    );
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL,
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      mode TEXT NOT NULL,
      reference TEXT,
      narration TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(party_id) REFERENCES parties(id)
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      document_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const count = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (!count) {
    db.prepare(`INSERT INTO users(username,password_hash,full_name,role)
      VALUES (?, ?, ?, ?)`).run('admin', bcrypt.hashSync('Admin@123', 12), 'System Administrator', 'admin');
  }
  return db;
}
