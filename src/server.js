import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './database.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET || 'development-secret-change-in-production';
const dbPath = process.env.DATABASE_PATH || './data/erp.db';
const db = createDatabase(path.resolve(dbPath));

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.ALLOWED_ORIGIN || true, credentials: true }));
app.use(express.json({ limit: '12mb' }));
app.use(express.static(path.join(__dirname, '../public')));

function auth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.user = jwt.verify(token, jwtSecret);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}
function permit(...roles) {
  return (req, res, next) => roles.includes(req.user.role)
    ? next()
    : res.status(403).json({ error: 'Insufficient permission' });
}
function audit(req, action, entity, entityId, details) {
  db.prepare(`INSERT INTO audit_logs(user_id,action,entity,entity_id,details,ip_address)
    VALUES(?,?,?,?,?,?)`).run(req.user?.id || null, action, entity, entityId || null,
    details ? JSON.stringify(details) : null, req.ip);
}
function nextNumber(prefix, table, column) {
  const year = new Date().getFullYear();
  const row = db.prepare(`SELECT ${column} FROM ${table} WHERE ${column} LIKE ? ORDER BY id DESC LIMIT 1`).get(`${prefix}${year}%`);
  const last = row ? Number(String(row[column]).replace(/\D/g, '').slice(-4)) : 0;
  return `${prefix}${year}-${String(last + 1).padStart(4, '0')}`;
}
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  const user = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash))
    return res.status(401).json({ error: 'Invalid credentials' });
  const token = jwt.sign({ id: user.id, username: user.username, role: user.role, name: user.full_name }, jwtSecret, { expiresIn: '8h' });
  res.json({ token, user: { id: user.id, username: user.username, role: user.role, name: user.full_name } });
});

app.get('/api/me', auth, (req, res) => res.json({ user: req.user }));

app.get('/api/dashboard', auth, (req, res) => {
  const lr = db.prepare('SELECT COUNT(*) count FROM lrs').get();
  const trip = db.prepare(`SELECT COUNT(*) count FROM trips WHERE status!='cancelled'`).get();
  const invoice = db.prepare(`SELECT COALESCE(SUM(grand_total),0) total FROM invoices WHERE status!='cancelled'`).get();
  const payable = db.prepare(`SELECT COALESCE(SUM(debit-credit),0) balance FROM ledger_entries`).get();
  const recent = db.prepare(`SELECT * FROM lrs ORDER BY id DESC LIMIT 8`).all();
  res.json({ counts: { lr: lr.count, trip: trip.count, invoice: invoice.total, payable: payable.balance }, recent });
});

app.get('/api/parties', auth, (req, res) => {
  const search = req.query.search ? `%${escapeLike(req.query.search)}%` : null;
  const rows = search
    ? db.prepare(`SELECT * FROM parties WHERE name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\' OR gstin LIKE ? ESCAPE '\\' ORDER BY name`).all(search, search, search)
    : db.prepare('SELECT * FROM parties ORDER BY name').all();
  res.json(rows);
});
app.post('/api/parties', auth, permit('admin','manager','accountant','operator'), (req, res) => {
  const b = req.body;
  if (!b.name?.trim()) return res.status(400).json({ error: 'Party name required' });
  const code = b.code || `PTY${String(Date.now()).slice(-6)}`;
  try {
    const result = db.prepare(`INSERT INTO parties(code,name,gstin,phone,email,address,state,party_type,credit_limit)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(code, b.name.trim(), b.gstin || null, b.phone || null, b.email || null, b.address || null, b.state || null, b.party_type || 'both', Number(b.credit_limit || 0));
    audit(req, 'create', 'party', result.lastInsertRowid, b);
    res.status(201).json(db.prepare('SELECT * FROM parties WHERE id=?').get(result.lastInsertRowid));
  } catch (e) {
    res.status(409).json({ error: 'Party code or GSTIN already exists' });
  }
});

app.get('/api/vehicles', auth, (req, res) => res.json(db.prepare('SELECT v.*,p.name AS owner_name FROM vehicles v LEFT JOIN parties p ON p.id=v.owner_party_id ORDER BY v.registration').all()));
app.post('/api/vehicles', auth, permit('admin','manager','operator'), (req, res) => {
  const b = req.body;
  if (!b.registration?.trim()) return res.status(400).json({ error: 'Registration required' });
  try {
    const result = db.prepare(`INSERT INTO vehicles(registration,vehicle_type,capacity,owner_party_id,fitness_expiry,insurance_expiry,permit_expiry,puc_expiry)
      VALUES(?,?,?,?,?,?,?,?)`).run(b.registration.toUpperCase(), b.vehicle_type || null, Number(b.capacity || 0), b.owner_party_id || null, b.fitness_expiry || null, b.insurance_expiry || null, b.permit_expiry || null, b.puc_expiry || null);
    audit(req, 'create', 'vehicle', result.lastInsertRowid, b);
    res.status(201).json(db.prepare('SELECT * FROM vehicles WHERE id=?').get(result.lastInsertRowid));
  } catch {
    res.status(409).json({ error: 'Vehicle already exists' });
  }
});

app.get('/api/lrs', auth, (req, res) => {
  const { status, search } = req.query;
  let sql = `SELECT l.*, c.name consignor_name, ce.name consignee_name, v.registration
    FROM lrs l LEFT JOIN parties c ON c.id=l.consignor_id LEFT JOIN parties ce ON ce.id=l.consignee_id
    LEFT JOIN vehicles v ON v.id=l.vehicle_id WHERE 1=1`;
  const params = [];
  if (status) { sql += ' AND l.status=?'; params.push(status); }
  if (search) { sql += ` AND (l.lr_number LIKE ? ESCAPE '\\' OR l.from_place LIKE ? ESCAPE '\\' OR l.to_place LIKE ? ESCAPE '\\')`; const s=`%${escapeLike(search)}%`; params.push(s,s,s); }
  sql += ' ORDER BY l.id DESC';
  res.json(db.prepare(sql).all(...params));
});
app.post('/api/lrs', auth, permit('admin','manager','operator'), (req, res) => {
  const b = req.body;
  if (!b.from_place?.trim() || !b.to_place?.trim() || !b.goods_description?.trim())
    return res.status(400).json({ error: 'Origin, destination and goods description required' });
  const lrNumber = b.lr_number?.trim() || nextNumber('LR', 'lrs', 'lr_number');
  const freight = Number(b.freight || 0), advance = Number(b.advance || 0);
  try {
    const result = db.prepare(`INSERT INTO lrs(lr_number,lr_date,consignor_id,consignee_id,from_place,to_place,vehicle_id,
      eway_bill,goods_description,packages,actual_weight,charged_weight,freight,advance,balance_freight,gst_percent,status,pod_status,remarks,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(lrNumber, b.lr_date || new Date().toISOString().slice(0,10),
      b.consignor_id || null, b.consignee_id || null, b.from_place, b.to_place, b.vehicle_id || null,
      b.eway_bill || null, b.goods_description, Number(b.packages || 0), Number(b.actual_weight || 0),
      Number(b.charged_weight || 0), freight, advance, freight-advance, Number(b.gst_percent || 0),
      b.status || 'booked', b.pod_status || 'pending', b.remarks || null, req.user.id);
    audit(req, 'create', 'lr', result.lastInsertRowid, b);
    res.status(201).json(db.prepare('SELECT * FROM lrs WHERE id=?').get(result.lastInsertRowid));
  } catch {
    res.status(409).json({ error: 'LR number already exists' });
  }
});
app.put('/api/lrs/:id', auth, permit('admin','manager','operator'), (req, res) => {
  const existing = db.prepare('SELECT * FROM lrs WHERE id=?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'LR not found' });
  if (existing.invoice_id) return res.status(409).json({ error: 'Frozen LR cannot be edited' });
  if (existing.status === 'cancelled') return res.status(409).json({ error: 'Cancelled LR cannot be edited' });
  const b = req.body;
  const freight = Number(b.freight ?? existing.freight), advance = Number(b.advance ?? existing.advance);
  db.prepare(`UPDATE lrs SET lr_date=?,consignor_id=?,consignee_id=?,from_place=?,to_place=?,vehicle_id=?,
    eway_bill=?,goods_description=?,packages=?,actual_weight=?,charged_weight=?,freight=?,advance=?,balance_freight=?,gst_percent=?,
    status=?,pod_status=?,remarks=? WHERE id=?`).run(b.lr_date || existing.lr_date, b.consignor_id || null, b.consignee_id || null,
    b.from_place || existing.from_place, b.to_place || existing.to_place, b.vehicle_id || null, b.eway_bill || null,
    b.goods_description || existing.goods_description, Number(b.packages ?? existing.packages), Number(b.actual_weight ?? existing.actual_weight),
    Number(b.charged_weight ?? existing.charged_weight), freight, advance, freight-advance, Number(b.gst_percent ?? existing.gst_percent),
    b.status || existing.status, b.pod_status || existing.pod_status, b.remarks ?? existing.remarks, req.params.id);
  audit(req, 'update', 'lr', req.params.id, b);
  res.json(db.prepare('SELECT * FROM lrs WHERE id=?').get(req.params.id));
});
app.post('/api/lrs/:id/cancel', auth, permit('admin','manager'), (req, res) => {
  const lr = db.prepare('SELECT * FROM lrs WHERE id=?').get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'LR not found' });
  if (lr.invoice_id) return res.status(409).json({ error: 'Invoice-frozen LR cannot be cancelled' });
  db.prepare(`UPDATE lrs SET status='cancelled',remarks=? WHERE id=?`).run(req.body.reason || lr.remarks, lr.id);
  audit(req, 'cancel', 'lr', lr.id, { reason: req.body.reason });
  res.json(db.prepare('SELECT * FROM lrs WHERE id=?').get(lr.id));
});

app.get('/api/trips', auth, (req, res) => res.json(db.prepare(`SELECT t.*,v.registration FROM trips t JOIN vehicles v ON v.id=t.vehicle_id ORDER BY t.id DESC`).all()));
app.post('/api/trips', auth, permit('admin','manager','operator'), (req, res) => {
  const b = req.body;
  if (!b.vehicle_id) return res.status(400).json({ error: 'Vehicle required' });
  const number = b.trip_number || nextNumber('TRP', 'trips', 'trip_number');
  const result = db.prepare(`INSERT INTO trips(trip_number,trip_date,vehicle_id,driver_name,driver_phone,opening_km,closing_km,diesel,toll,other_expense,status,remarks)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(number,b.trip_date || new Date().toISOString().slice(0,10),b.vehicle_id,b.driver_name || null,b.driver_phone || null,
    Number(b.opening_km || 0),Number(b.closing_km || 0),Number(b.diesel || 0),Number(b.toll || 0),Number(b.other_expense || 0),b.status || 'scheduled',b.remarks || null);
  const insert = db.prepare('INSERT OR IGNORE INTO trip_lrs(trip_id,lr_id) VALUES(?,?)');
  for (const lrId of b.lr_ids || []) insert.run(result.lastInsertRowid, lrId);
  audit(req, 'create', 'trip', result.lastInsertRowid, b);
  res.status(201).json(db.prepare('SELECT * FROM trips WHERE id=?').get(result.lastInsertRowid));
});

app.get('/api/invoices', auth, (req, res) => res.json(db.prepare(`SELECT i.*,p.name party_name FROM invoices i JOIN parties p ON p.id=i.party_id ORDER BY i.id DESC`).all()));
app.post('/api/invoices', auth, permit('admin','manager','accountant'), (req, res) => {
  const b = req.body;
  if (!b.party_id || !Array.isArray(b.lr_ids) || b.lr_ids.length === 0)
    return res.status(400).json({ error: 'Party and at least one LR required' });
  const placeholders = b.lr_ids.map(() => '?').join(',');
  const lrs = db.prepare(`SELECT * FROM lrs WHERE id IN (${placeholders}) AND status!='cancelled' AND invoice_id IS NULL`).all(...b.lr_ids);
  if (!lrs.length) return res.status(409).json({ error: 'No unfrozen eligible LRs found' });
  const subtotal = lrs.reduce((sum, lr) => sum + Number(lr.freight), 0);
  const gstPercent = Number(b.gst_percent || 0);
  const gstAmount = subtotal * gstPercent / 100;
  const grandTotal = Math.round((subtotal + gstAmount) * 100) / 100;
  const number = b.invoice_number || nextNumber('INV', 'invoices', 'invoice_number');
  const tx = db.transaction(() => {
    const result = db.prepare(`INSERT INTO invoices(invoice_number,invoice_date,party_id,subtotal,gst_percent,gst_amount,grand_total,status,due_date,remarks)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(number,b.invoice_date || new Date().toISOString().slice(0,10),b.party_id,subtotal,gstPercent,gstAmount,grandTotal,
      b.status || 'draft',b.due_date || null,b.remarks || null);
    const line = db.prepare('INSERT INTO invoice_lines(invoice_id,lr_id,description,sac_code,amount) VALUES(?,?,?,?,?)');
    const freeze = db.prepare('UPDATE lrs SET invoice_id=? WHERE id=?');
    for (const lr of lrs) {
      line.run(result.lastInsertRowid, lr.id, `Freight for LR ${lr.lr_number} (${lr.from_place}-${lr.to_place})`, '996511', lr.freight);
      freeze.run(result.lastInsertRowid, lr.id);
    }
    db.prepare(`INSERT INTO ledger_entries(party_id,entry_date,voucher_type,voucher_number,debit,credit,narration,reference_id)
      VALUES(?,?,?,?,?,?,?,?)`).run(b.party_id,b.invoice_date || new Date().toISOString().slice(0,10),'invoice',number,grandTotal,0,'Transport invoice',result.lastInsertRowid);
    return result.lastInsertRowid;
  });
  const id = tx();
  audit(req, 'create', 'invoice', id, { party_id:b.party_id, lr_ids:b.lr_ids, grandTotal });
  res.status(201).json(db.prepare('SELECT * FROM invoices WHERE id=?').get(id));
});

app.get('/api/ledger', auth, (req, res) => {
  const partyId = req.query.party_id;
  const sql = partyId
    ? `SELECT l.*,p.name party_name FROM ledger_entries l JOIN parties p ON p.id=l.party_id WHERE party_id=? ORDER BY entry_date,l.id`
    : `SELECT l.*,p.name party_name FROM ledger_entries l JOIN parties p ON p.id=l.party_id ORDER BY entry_date,l.id`;
  res.json(partyId ? db.prepare(sql).all(partyId) : db.prepare(sql).all());
});
app.post('/api/payments', auth, permit('admin','manager','accountant'), (req, res) => {
  const b = req.body;
  if (!b.party_id || Number(b.amount) <= 0) return res.status(400).json({ error: 'Party and valid amount required' });
  const tx = db.transaction(() => {
    const result = db.prepare(`INSERT INTO payments(party_id,payment_date,amount,mode,reference,narration)
      VALUES(?,?,?,?,?,?)`).run(b.party_id,b.payment_date || new Date().toISOString().slice(0,10),Number(b.amount),b.mode || 'bank',b.reference || null,b.narration || null);
    db.prepare(`INSERT INTO ledger_entries(party_id,entry_date,voucher_type,voucher_number,debit,credit,narration,reference_id)
      VALUES(?,?,?,?,?,?,?,?)`).run(b.party_id,b.payment_date || new Date().toISOString().slice(0,10),'payment',b.reference || `PAY-${result.lastInsertRowid}`,0,Number(b.amount),b.narration || 'Payment received',result.lastInsertRowid);
    return result.lastInsertRowid;
  });
  const id = tx();
  audit(req, 'create', 'payment', id, b);
  res.status(201).json(db.prepare('SELECT * FROM payments WHERE id=?').get(id));
});

app.get('/api/reports/outstanding', auth, (req, res) => {
  const rows = db.prepare(`SELECT p.id,p.name,p.gstin,
    COALESCE(SUM(l.debit-l.credit),0) outstanding
    FROM parties p LEFT JOIN ledger_entries l ON l.party_id=p.id
    GROUP BY p.id,p.name,p.gstin HAVING ABS(outstanding)>0.004
    ORDER BY outstanding DESC`).all();
  res.json(rows);
});

app.get('/api/reports/gst', auth, (req, res) => {
  const rows = db.prepare(`SELECT invoice_date,invoice_number,party_id,subtotal,gst_percent,gst_amount,grand_total,status
    FROM invoices WHERE status!='cancelled' ORDER BY invoice_date DESC`).all();
  res.json(rows);
});

app.get('/api/audit', auth, permit('admin','manager'), (req, res) => res.json(db.prepare(`SELECT a.*,u.username FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500`).all()));

app.post('/api/documents', auth, (req, res) => {
  const b = req.body;
  if (!b.entity || !b.entity_id || !b.document_type || !b.file_name || !b.data)
    return res.status(400).json({ error: 'Document fields required' });
  const result = db.prepare(`INSERT INTO documents(entity,entity_id,document_type,file_name,mime_type,data)
    VALUES(?,?,?,?,?,?)`).run(b.entity,b.entity_id,b.document_type,b.file_name,b.mime_type || null,b.data);
  audit(req, 'upload', b.entity, b.entity_id, { document_type:b.document_type,file_name:b.file_name });
  res.status(201).json({ id:result.lastInsertRowid,file_name:b.file_name });
});
app.get('/api/documents', auth, (req, res) => {
  const where = req.query.entity && req.query.entity_id ? 'WHERE entity=? AND entity_id=?' : '';
  const params = req.query.entity && req.query.entity_id ? [req.query.entity, req.query.entity_id] : [];
  res.json(db.prepare(`SELECT id,entity,entity_id,document_type,file_name,mime_type,created_at FROM documents ${where} ORDER BY id DESC`).all(...params));
});

app.get('/api/backup', auth, permit('admin'), (req, res) => {
  const tables = ['users','parties','vehicles','lrs','trips','trip_lrs','invoices','invoice_lines','ledger_entries','payments','documents','audit_logs'];
  const backup = { version:1, exported_at:new Date().toISOString(), data:{} };
  for (const table of tables) backup.data[table] = db.prepare(`SELECT * FROM ${table}`).all();
  res.setHeader('Content-Disposition', 'attachment; filename="gps-erp-backup.json"');
  res.json(backup);
});

app.get('/api/health', (req, res) => res.json({ ok:true, database:'connected', time:new Date().toISOString() }));

app.get('*splat', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API endpoint not found' });
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.listen(port, () => console.log(`GPS ERP running at http://localhost:${port}`));
