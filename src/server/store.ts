import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type { PalletSku, SoRecord, UserProfile, Warehouse } from '../types/wms.ts';

interface StoredUser extends UserProfile {
  passwordHash: string;
}

interface StoredSession {
  tokenHash: string;
  uid: string;
  expiresAt: string;
  createdAt: string;
}

interface LocalStoreData {
  users: StoredUser[];
  sessions: StoredSession[];
  warehouses: Warehouse[];
  pallets: PalletSku[];
  soRecords: SoRecord[];
}

const DEFAULT_DATA: LocalStoreData = {
  users: [],
  sessions: [],
  warehouses: [],
  pallets: [],
  soRecords: [],
};

let poolInstance: Pool | null = null;
let schemaInitPromise: Promise<void> | null = null;

function hasDatabaseUrl(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

function getPool(): Pool {
  if (!poolInstance) {
    const connStr = process.env.DATABASE_URL!.trim();
    const isLocal = connStr.includes('localhost') || connStr.includes('127.0.0.1');
    poolInstance = new Pool({
      connectionString: connStr,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
      max: 5,
    });
  }
  return poolInstance;
}

async function ensurePostgresSchema(): Promise<void> {
  if (!hasDatabaseUrl()) return;
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      const pool = getPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS wms_users (
          uid TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS wms_sessions (
          token_hash TEXT PRIMARY KEY,
          uid TEXT NOT NULL REFERENCES wms_users(uid) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS wms_warehouses (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL,
          name TEXT NOT NULL,
          location TEXT NOT NULL,
          zones TEXT NOT NULL,
          bays_per_zone INTEGER NOT NULL,
          is_shared BOOLEAN NOT NULL DEFAULT TRUE,
          owner_id TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS wms_pallets (
          id TEXT PRIMARY KEY,
          warehouse_id TEXT NOT NULL REFERENCES wms_warehouses(id) ON DELETE CASCADE,
          pallet_no TEXT NOT NULL,
          zone TEXT NOT NULL,
          bay INTEGER NOT NULL,
          item_name TEXT NOT NULL,
          unit TEXT NOT NULL,
          quantity DOUBLE PRECISION NOT NULL,
          exp_date TEXT NOT NULL DEFAULT '',
          last_so_date TEXT NOT NULL,
          status TEXT NOT NULL,
          is_shared BOOLEAN NOT NULL DEFAULT TRUE,
          operator_uid TEXT NOT NULL,
          operator_name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS wms_so_records (
          id TEXT PRIMARY KEY,
          warehouse_id TEXT NOT NULL REFERENCES wms_warehouses(id) ON DELETE CASCADE,
          warehouse_name TEXT NOT NULL,
          so_date TEXT NOT NULL,
          pallet_no TEXT NOT NULL,
          item_name TEXT NOT NULL,
          unit TEXT NOT NULL,
          quantity DOUBLE PRECISION NOT NULL,
          exp_date TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          is_shared BOOLEAN NOT NULL DEFAULT TRUE,
          operator_uid TEXT NOT NULL,
          operator_name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
    })();
  }
  await schemaInitPromise;
}

function getLocalStorePath(): string {
  const baseDir = path.resolve(process.cwd(), '.data');
  try {
    fs.mkdirSync(baseDir, { recursive: true });
    return path.resolve(baseDir, 'wms-store.json');
  } catch {
    return path.resolve('/tmp', 'palletgrid-wms-store.json');
  }
}

function readLocalStore(): LocalStoreData {
  const filePath = getLocalStorePath();
  if (!fs.existsSync(filePath)) {
    return structuredClone(DEFAULT_DATA);
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LocalStoreData>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      warehouses: Array.isArray(parsed.warehouses) ? parsed.warehouses : [],
      pallets: Array.isArray(parsed.pallets) ? parsed.pallets : [],
      soRecords: Array.isArray(parsed.soRecords) ? parsed.soRecords : [],
    };
  } catch {
    return structuredClone(DEFAULT_DATA);
  }
}

function writeLocalStore(data: LocalStoreData): void {
  const filePath = getLocalStorePath();
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function safeCompareSecret(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getStorageMode(): 'postgres' | 'local' {
  return hasDatabaseUrl() ? 'postgres' : 'local';
}

export async function getAuthStatus(): Promise<{
  hasUsers: boolean;
  hasAdminPasscode: boolean;
}> {
  const hasAdminPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim());
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query<{ count: string }>('SELECT COUNT(*)::text AS count FROM wms_users');
    return {
      hasUsers: Number(res.rows[0]?.count || 0) > 0,
      hasAdminPasscode,
    };
  }
  const store = readLocalStore();
  return {
    hasUsers: store.users.length > 0,
    hasAdminPasscode,
  };
}

export async function createUserAccount(input: {
  displayName: string;
  email: string;
  password: string;
  role: 'operator' | 'supervisor';
}): Promise<UserProfile> {
  const uid = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const emailLower = input.email.trim().toLowerCase();
  const passwordHash = hashPassword(input.password);
  const createdAt = new Date().toISOString();

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      `INSERT INTO wms_users (uid, display_name, email, password_hash, role, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [uid, input.displayName, emailLower, passwordHash, input.role, createdAt]
    );
    return {
      uid,
      displayName: input.displayName,
      email: emailLower,
      role: input.role,
      createdAt,
    };
  }

  const store = readLocalStore();
  if (store.users.some((u) => u.email === emailLower)) {
    throw new Error('EMAIL_EXISTS');
  }
  const user: StoredUser = {
    uid,
    displayName: input.displayName,
    email: emailLower,
    passwordHash,
    role: input.role,
    createdAt,
  };
  store.users.push(user);
  writeLocalStore(store);
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export async function authenticateUserByPassword(
  email: string,
  password: string
): Promise<UserProfile | null> {
  const emailLower = email.trim().toLowerCase();
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query<{
      uid: string;
      display_name: string;
      email: string;
      password_hash: string;
      role: 'operator' | 'supervisor';
      created_at: Date;
    }>(
      'SELECT uid, display_name, email, password_hash, role, created_at FROM wms_users WHERE email = $1 LIMIT 1',
      [emailLower]
    );
    const row = res.rows[0];
    if (!row || !verifyPassword(password, row.password_hash)) return null;
    return {
      uid: row.uid,
      displayName: row.display_name,
      email: row.email,
      role: row.role,
      createdAt: row.created_at.toISOString(),
    };
  }

  const store = readLocalStore();
  const found = store.users.find((u) => u.email === emailLower);
  if (!found || !verifyPassword(password, found.passwordHash)) return null;
  return {
    uid: found.uid,
    displayName: found.displayName,
    email: found.email,
    role: found.role,
    createdAt: found.createdAt,
  };
}

export async function ensureEnvSupervisorUser(): Promise<UserProfile> {
  const supervisorUid = 'usr_env_supervisor';
  const supervisorEmail = 'supervisor@palletgrid.local';
  const createdAt = new Date().toISOString();

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const existing = await getPool().query<{
      uid: string;
      display_name: string;
      email: string;
      role: 'operator' | 'supervisor';
      created_at: Date;
    }>('SELECT uid, display_name, email, role, created_at FROM wms_users WHERE uid = $1', [
      supervisorUid,
    ]);
    if (existing.rows[0]) {
      const row = existing.rows[0];
      return {
        uid: row.uid,
        displayName: row.display_name,
        email: row.email,
        role: row.role,
        createdAt: row.created_at.toISOString(),
      };
    }
    await getPool().query(
      `INSERT INTO wms_users (uid, display_name, email, password_hash, role, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (uid) DO NOTHING`,
      [supervisorUid, 'Supervisor Gudang', supervisorEmail, 'env-managed', 'supervisor', createdAt]
    );
    return {
      uid: supervisorUid,
      displayName: 'Supervisor Gudang',
      email: supervisorEmail,
      role: 'supervisor',
      createdAt,
    };
  }

  const store = readLocalStore();
  const existing = store.users.find((u) => u.uid === supervisorUid);
  if (existing) {
    return {
      uid: existing.uid,
      displayName: existing.displayName,
      email: existing.email,
      role: existing.role,
      createdAt: existing.createdAt,
    };
  }
  const created: StoredUser = {
    uid: supervisorUid,
    displayName: 'Supervisor Gudang',
    email: supervisorEmail,
    passwordHash: 'env-managed',
    role: 'supervisor',
    createdAt,
  };
  store.users.push(created);
  writeLocalStore(store);
  return {
    uid: created.uid,
    displayName: created.displayName,
    email: created.email,
    role: created.role,
    createdAt: created.createdAt,
  };
}

export async function createSessionToken(uid: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      'INSERT INTO wms_sessions (token_hash, uid, expires_at, created_at) VALUES ($1, $2, $3, $4)',
      [tokenHash, uid, expiresAt, now.toISOString()]
    );
    return token;
  }

  const store = readLocalStore();
  const nowMs = now.getTime();
  store.sessions = store.sessions.filter((s) => new Date(s.expiresAt).getTime() > nowMs);
  store.sessions.push({
    tokenHash,
    uid,
    expiresAt,
    createdAt: now.toISOString(),
  });
  writeLocalStore(store);
  return token;
}

export async function verifySessionToken(token: string): Promise<UserProfile | null> {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const nowIso = new Date().toISOString();

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query<{
      uid: string;
      display_name: string;
      email: string;
      role: 'operator' | 'supervisor';
      created_at: Date;
    }>(
      `SELECT u.uid, u.display_name, u.email, u.role, u.created_at
       FROM wms_sessions s
       JOIN wms_users u ON u.uid = s.uid
       WHERE s.token_hash = $1 AND s.expires_at > $2
       LIMIT 1`,
      [tokenHash, nowIso]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      uid: row.uid,
      displayName: row.display_name,
      email: row.email,
      role: row.role,
      createdAt: row.created_at.toISOString(),
    };
  }

  const store = readLocalStore();
  const session = store.sessions.find(
    (s) => s.tokenHash === tokenHash && new Date(s.expiresAt).getTime() > Date.now()
  );
  if (!session) return null;
  const user = store.users.find((u) => u.uid === session.uid);
  if (!user) return null;
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export async function revokeSessionToken(token: string): Promise<void> {
  if (!token) return;
  const tokenHash = hashToken(token);

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query('DELETE FROM wms_sessions WHERE token_hash = $1', [tokenHash]);
    return;
  }

  const store = readLocalStore();
  store.sessions = store.sessions.filter((s) => s.tokenHash !== tokenHash);
  writeLocalStore(store);
}

export async function listWmsState(): Promise<{
  warehouses: Warehouse[];
  pallets: PalletSku[];
  soRecords: SoRecord[];
}> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const [whRes, palRes, recRes] = await Promise.all([
      pool.query<{
        id: string;
        code: string;
        name: string;
        location: string;
        zones: string;
        bays_per_zone: number;
        is_shared: boolean;
        owner_id: string;
        created_at: Date;
        updated_at: Date;
      }>('SELECT * FROM wms_warehouses ORDER BY code ASC LIMIT 50'),
      pool.query<{
        id: string;
        warehouse_id: string;
        pallet_no: string;
        zone: string;
        bay: number;
        item_name: string;
        unit: string;
        quantity: number;
        exp_date: string;
        last_so_date: string;
        status: 'occupied' | 'cleared';
        is_shared: boolean;
        operator_uid: string;
        operator_name: string;
        created_at: Date;
        updated_at: Date;
      }>('SELECT * FROM wms_pallets ORDER BY pallet_no ASC LIMIT 500'),
      pool.query<{
        id: string;
        warehouse_id: string;
        warehouse_name: string;
        so_date: string;
        pallet_no: string;
        item_name: string;
        unit: string;
        quantity: number;
        exp_date: string;
        notes: string;
        is_shared: boolean;
        operator_uid: string;
        operator_name: string;
        created_at: Date;
      }>('SELECT * FROM wms_so_records ORDER BY so_date DESC, created_at DESC LIMIT 500'),
    ]);

    return {
      warehouses: whRes.rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        location: r.location,
        zones: r.zones,
        baysPerZone: r.bays_per_zone,
        isShared: r.is_shared,
        ownerId: r.owner_id,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
      pallets: palRes.rows.map((r) => ({
        id: r.id,
        warehouseId: r.warehouse_id,
        palletNo: r.pallet_no,
        zone: r.zone,
        bay: r.bay,
        itemName: r.item_name,
        unit: r.unit,
        quantity: Number(r.quantity),
        expDate: r.exp_date,
        lastSoDate: r.last_so_date,
        status: r.status,
        isShared: r.is_shared,
        operatorUid: r.operator_uid,
        operatorName: r.operator_name,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
      soRecords: recRes.rows.map((r) => ({
        id: r.id,
        warehouseId: r.warehouse_id,
        warehouseName: r.warehouse_name,
        soDate: r.so_date,
        palletNo: r.pallet_no,
        itemName: r.item_name,
        unit: r.unit,
        quantity: Number(r.quantity),
        expDate: r.exp_date,
        notes: r.notes,
        isShared: r.is_shared,
        operatorUid: r.operator_uid,
        operatorName: r.operator_name,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }

  const store = readLocalStore();
  const warehouses = [...store.warehouses].sort((a, b) => a.code.localeCompare(b.code));
  const pallets = [...store.pallets].sort((a, b) => a.palletNo.localeCompare(b.palletNo));
  const soRecords = [...store.soRecords].sort((a, b) => {
    const d = b.soDate.localeCompare(a.soDate);
    if (d !== 0) return d;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
  return { warehouses, pallets, soRecords };
}

export async function insertWarehouse(wh: Omit<Warehouse, 'createdAt' | 'updatedAt'>): Promise<Warehouse> {
  const now = new Date().toISOString();
  const full: Warehouse = { ...wh, createdAt: now, updatedAt: now };

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      `INSERT INTO wms_warehouses (id, code, name, location, zones, bays_per_zone, is_shared, owner_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        full.id,
        full.code,
        full.name,
        full.location,
        full.zones,
        full.baysPerZone,
        full.isShared,
        full.ownerId,
        now,
        now,
      ]
    );
    return full;
  }

  const store = readLocalStore();
  store.warehouses.push(full);
  writeLocalStore(store);
  return full;
}

export async function seedStandardWarehouses(ownerId: string): Promise<void> {
  const presets = [
    {
      id: 'wh_utama_cikarang',
      code: 'WH-A01',
      name: 'Gudang Utama Cikarang',
      location: 'Kawasan Industri Jababeka, Bekasi',
      zones: 'A,B,C,D',
      baysPerZone: 8,
      isShared: true,
      ownerId,
    },
    {
      id: 'wh_distribusi_barat',
      code: 'WH-B02',
      name: 'Gudang Distribusi Barat',
      location: 'Pergudangan Daan Mogot, Jakarta Barat',
      zones: 'A,B,C',
      baysPerZone: 8,
      isShared: true,
      ownerId,
    },
    {
      id: 'wh_cold_storage',
      code: 'WH-C03',
      name: 'Gudang Cold Storage',
      location: 'Pelabuhan Tanjung Priok, Jakarta Utara',
      zones: 'A,B',
      baysPerZone: 6,
      isShared: true,
      ownerId,
    },
  ];

  const now = new Date().toISOString();
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();
    for (const p of presets) {
      await pool.query(
        `INSERT INTO wms_warehouses (id, code, name, location, zones, bays_per_zone, is_shared, owner_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.code, p.name, p.location, p.zones, p.baysPerZone, p.isShared, p.ownerId, now, now]
      );
    }
    return;
  }

  const store = readLocalStore();
  let changed = false;
  for (const p of presets) {
    if (!store.warehouses.some((w) => w.id === p.id)) {
      store.warehouses.push({ ...p, createdAt: now, updatedAt: now });
      changed = true;
    }
  }
  if (changed) writeLocalStore(store);
}

export async function getWarehouseById(warehouseId: string): Promise<Warehouse | null> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query<{
      id: string;
      code: string;
      name: string;
      location: string;
      zones: string;
      bays_per_zone: number;
      is_shared: boolean;
      owner_id: string;
      created_at: Date;
      updated_at: Date;
    }>('SELECT * FROM wms_warehouses WHERE id = $1 LIMIT 1', [warehouseId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      location: r.location,
      zones: r.zones,
      baysPerZone: r.bays_per_zone,
      isShared: r.is_shared,
      ownerId: r.owner_id,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }

  const store = readLocalStore();
  return store.warehouses.find((w) => w.id === warehouseId) || null;
}

export async function upsertPalletAndAddSoRecord(
  pallet: Omit<PalletSku, 'createdAt' | 'updatedAt'>,
  record: Omit<SoRecord, 'id' | 'createdAt'>
): Promise<{ pallet: PalletSku; record: SoRecord }> {
  const now = new Date().toISOString();
  const recordId = `so_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO wms_pallets (
          id, warehouse_id, pallet_no, zone, bay, item_name, unit, quantity,
          exp_date, last_so_date, status, is_shared, operator_uid, operator_name, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        ON CONFLICT (id) DO UPDATE SET
          zone = EXCLUDED.zone,
          bay = EXCLUDED.bay,
          item_name = EXCLUDED.item_name,
          unit = EXCLUDED.unit,
          quantity = EXCLUDED.quantity,
          exp_date = EXCLUDED.exp_date,
          last_so_date = EXCLUDED.last_so_date,
          status = EXCLUDED.status,
          is_shared = EXCLUDED.is_shared,
          operator_uid = EXCLUDED.operator_uid,
          operator_name = EXCLUDED.operator_name,
          updated_at = EXCLUDED.updated_at`,
        [
          pallet.id,
          pallet.warehouseId,
          pallet.palletNo,
          pallet.zone,
          pallet.bay,
          pallet.itemName,
          pallet.unit,
          pallet.quantity,
          pallet.expDate,
          pallet.lastSoDate,
          pallet.status,
          pallet.isShared,
          pallet.operatorUid,
          pallet.operatorName,
          now,
          now,
        ]
      );

      await client.query(
        `INSERT INTO wms_so_records (
          id, warehouse_id, warehouse_name, so_date, pallet_no, item_name, unit,
          quantity, exp_date, notes, is_shared, operator_uid, operator_name, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          recordId,
          record.warehouseId,
          record.warehouseName,
          record.soDate,
          record.palletNo,
          record.itemName,
          record.unit,
          record.quantity,
          record.expDate,
          record.notes,
          record.isShared,
          record.operatorUid,
          record.operatorName,
          now,
        ]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return {
      pallet: { ...pallet, createdAt: now, updatedAt: now },
      record: { ...record, id: recordId, createdAt: now },
    };
  }

  const store = readLocalStore();
  const idx = store.pallets.findIndex((p) => p.id === pallet.id);
  const fullPallet: PalletSku = {
    ...pallet,
    createdAt: idx >= 0 ? store.pallets[idx].createdAt : now,
    updatedAt: now,
  };
  if (idx >= 0) {
    store.pallets[idx] = fullPallet;
  } else {
    store.pallets.push(fullPallet);
  }

  const fullRecord: SoRecord = {
    ...record,
    id: recordId,
    createdAt: now,
  };
  store.soRecords.unshift(fullRecord);
  writeLocalStore(store);

  return { pallet: fullPallet, record: fullRecord };
}

export async function clearPalletById(
  palletDocId: string,
  operatorUid: string,
  operatorName: string
): Promise<boolean> {
  const now = new Date().toISOString();
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query(
      `UPDATE wms_pallets
       SET status = 'cleared', quantity = 0, operator_uid = $2, operator_name = $3, updated_at = $4
       WHERE id = $1`,
      [palletDocId, operatorUid, operatorName, now]
    );
    return (res.rowCount || 0) > 0;
  }

  const store = readLocalStore();
  const target = store.pallets.find((p) => p.id === palletDocId);
  if (!target) return false;
  target.status = 'cleared';
  target.quantity = 0;
  target.operatorUid = operatorUid;
  target.operatorName = operatorName;
  target.updatedAt = now;
  writeLocalStore(store);
  return true;
}

export async function deleteSoRecordIfAuthorized(
  recordId: string,
  requesterUid: string,
  isSupervisor: boolean
): Promise<'deleted' | 'not_found' | 'forbidden'> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const existing = await getPool().query<{ operator_uid: string }>(
      'SELECT operator_uid FROM wms_so_records WHERE id = $1 LIMIT 1',
      [recordId]
    );
    const row = existing.rows[0];
    if (!row) return 'not_found';
    if (row.operator_uid !== requesterUid && !isSupervisor) return 'forbidden';
    await getPool().query('DELETE FROM wms_so_records WHERE id = $1', [recordId]);
    return 'deleted';
  }

  const store = readLocalStore();
  const idx = store.soRecords.findIndex((r) => r.id === recordId);
  if (idx < 0) return 'not_found';
  if (store.soRecords[idx].operatorUid !== requesterUid && !isSupervisor) return 'forbidden';
  store.soRecords.splice(idx, 1);
  writeLocalStore(store);
  return 'deleted';
}
