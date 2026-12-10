import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type {
  MasterItem,
  MasterPallet,
  MasterUnit,
  PalletSku,
  SoRecord,
  UserProfile,
  Warehouse,
} from '../types/wms.ts';

interface StoredSession {
  tokenHash: string;
  uid: string;
  expiresAt: string;
  createdAt: string;
}

interface LocalStoreData {
  users: UserProfile[];
  sessions: StoredSession[];
  warehouses: Warehouse[];
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  pallets: PalletSku[];
  soRecords: SoRecord[];
}

const DEFAULT_DATA: LocalStoreData = {
  users: [],
  sessions: [],
  warehouses: [],
  masterItems: [],
  masterUnits: [],
  masterPallets: [],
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
          password_hash TEXT NOT NULL DEFAULT 'pic-only',
          role TEXT NOT NULL DEFAULT 'pic',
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
          location TEXT NOT NULL DEFAULT '',
          zones TEXT NOT NULL,
          bays_per_zone INTEGER NOT NULL,
          pics_json TEXT NOT NULL DEFAULT '[]',
          is_shared BOOLEAN NOT NULL DEFAULT TRUE,
          owner_id TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE wms_warehouses ADD COLUMN IF NOT EXISTS pics_json TEXT NOT NULL DEFAULT '[]';
        CREATE TABLE IF NOT EXISTS wms_master_items (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          default_unit TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS wms_master_units (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS wms_master_pallets (
          id TEXT PRIMARY KEY,
          warehouse_id TEXT NOT NULL REFERENCES wms_warehouses(id) ON DELETE CASCADE,
          pallet_no TEXT NOT NULL,
          zone TEXT NOT NULL DEFAULT 'Overflow',
          bay INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
      masterItems: Array.isArray(parsed.masterItems) ? parsed.masterItems : [],
      masterUnits: Array.isArray(parsed.masterUnits) ? parsed.masterUnits : [],
      masterPallets: Array.isArray(parsed.masterPallets) ? parsed.masterPallets : [],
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

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parsePicsJson(raw: string): string[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function getStorageMode(): 'postgres' | 'local' {
  return hasDatabaseUrl() ? 'postgres' : 'local';
}

export async function loginOrCreatePic(picName: string): Promise<UserProfile> {
  const cleanName = picName.trim().slice(0, 80);
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'pic';
  const syntheticEmail = `${slug}@pic.palletgrid.local`;
  const now = new Date().toISOString();

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const existing = await pool.query<{
      uid: string;
      display_name: string;
      created_at: Date;
    }>('SELECT uid, display_name, created_at FROM wms_users WHERE email = $1 LIMIT 1', [
      syntheticEmail,
    ]);
    if (existing.rows[0]) {
      const row = existing.rows[0];
      await pool.query('UPDATE wms_users SET display_name = $2 WHERE uid = $1', [
        row.uid,
        cleanName,
      ]);
      return {
        uid: row.uid,
        displayName: cleanName,
        role: 'pic',
        createdAt: row.created_at.toISOString(),
      };
    }

    const uid = `pic_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    await pool.query(
      `INSERT INTO wms_users (uid, display_name, email, password_hash, role, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [uid, cleanName, syntheticEmail, 'pic-only', 'pic', now]
    );
    return {
      uid,
      displayName: cleanName,
      role: 'pic',
      createdAt: now,
    };
  }

  const store = readLocalStore();
  const existing = store.users.find(
    (u) => u.displayName.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (existing) {
    existing.displayName = cleanName;
    writeLocalStore(store);
    return existing;
  }

  const created: UserProfile = {
    uid: `pic_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
    displayName: cleanName,
    role: 'pic',
    createdAt: now,
  };
  store.users.push(created);
  writeLocalStore(store);
  return created;
}

export async function createSessionToken(uid: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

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
      created_at: Date;
    }>(
      `SELECT u.uid, u.display_name, u.created_at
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
      role: 'pic',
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
  return user;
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
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  pallets: PalletSku[];
  soRecords: SoRecord[];
}> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const [whRes, itemRes, unitRes, mpRes, palRes, recRes] = await Promise.all([
      pool.query<{
        id: string;
        code: string;
        name: string;
        location: string;
        zones: string;
        bays_per_zone: number;
        pics_json: string;
        is_shared: boolean;
        owner_id: string;
        created_at: Date;
        updated_at: Date;
      }>('SELECT * FROM wms_warehouses ORDER BY code ASC LIMIT 100'),
      pool.query<{
        id: string;
        name: string;
        default_unit: string;
        created_at: Date;
      }>('SELECT * FROM wms_master_items ORDER BY name ASC LIMIT 500'),
      pool.query<{
        id: string;
        name: string;
        created_at: Date;
      }>('SELECT * FROM wms_master_units ORDER BY name ASC LIMIT 200'),
      pool.query<{
        id: string;
        warehouse_id: string;
        pallet_no: string;
        zone: string;
        bay: number;
        created_at: Date;
      }>('SELECT * FROM wms_master_pallets ORDER BY pallet_no ASC LIMIT 1000'),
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
      }>('SELECT * FROM wms_pallets ORDER BY pallet_no ASC LIMIT 1000'),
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
      }>('SELECT * FROM wms_so_records ORDER BY so_date DESC, created_at DESC LIMIT 1000'),
    ]);

    return {
      warehouses: whRes.rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        location: r.location,
        zones: r.zones,
        baysPerZone: r.bays_per_zone,
        pics: parsePicsJson(r.pics_json),
        isShared: r.is_shared,
        ownerId: r.owner_id,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
      masterItems: itemRes.rows.map((r) => ({
        id: r.id,
        name: r.name,
        defaultUnit: r.default_unit,
        createdAt: r.created_at.toISOString(),
      })),
      masterUnits: unitRes.rows.map((r) => ({
        id: r.id,
        name: r.name,
        createdAt: r.created_at.toISOString(),
      })),
      masterPallets: mpRes.rows.map((r) => ({
        id: r.id,
        warehouseId: r.warehouse_id,
        palletNo: r.pallet_no,
        zone: r.zone,
        bay: r.bay,
        createdAt: r.created_at.toISOString(),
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
  return {
    warehouses: [...store.warehouses].sort((a, b) => a.code.localeCompare(b.code)),
    masterItems: [...store.masterItems].sort((a, b) => a.name.localeCompare(b.name)),
    masterUnits: [...store.masterUnits].sort((a, b) => a.name.localeCompare(b.name)),
    masterPallets: [...store.masterPallets].sort((a, b) => a.palletNo.localeCompare(b.palletNo)),
    pallets: [...store.pallets].sort((a, b) => a.palletNo.localeCompare(b.palletNo)),
    soRecords: [...store.soRecords].sort((a, b) => {
      const d = b.soDate.localeCompare(a.soDate);
      if (d !== 0) return d;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    }),
  };
}

export async function insertWarehouse(
  wh: Omit<Warehouse, 'createdAt' | 'updatedAt'>
): Promise<Warehouse> {
  const now = new Date().toISOString();
  const full: Warehouse = { ...wh, createdAt: now, updatedAt: now };

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      `INSERT INTO wms_warehouses (id, code, name, location, zones, bays_per_zone, pics_json, is_shared, owner_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        full.id,
        full.code,
        full.name,
        full.location,
        full.zones,
        full.baysPerZone,
        JSON.stringify(full.pics),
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

export async function updateWarehousePicsOrDetails(
  warehouseId: string,
  updates: {
    name?: string;
    location?: string;
    zones?: string;
    baysPerZone?: number;
    pics?: string[];
  }
): Promise<Warehouse | null> {
  const existing = await getWarehouseById(warehouseId);
  if (!existing) return null;

  const updated: Warehouse = {
    ...existing,
    name: updates.name ?? existing.name,
    location: updates.location ?? existing.location,
    zones: updates.zones ?? existing.zones,
    baysPerZone: updates.baysPerZone ?? existing.baysPerZone,
    pics: updates.pics ?? existing.pics,
    updatedAt: new Date().toISOString(),
  };

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      `UPDATE wms_warehouses
       SET name = $2, location = $3, zones = $4, bays_per_zone = $5, pics_json = $6, updated_at = $7
       WHERE id = $1`,
      [
        warehouseId,
        updated.name,
        updated.location,
        updated.zones,
        updated.baysPerZone,
        JSON.stringify(updated.pics),
        updated.updatedAt,
      ]
    );
    return updated;
  }

  const store = readLocalStore();
  const idx = store.warehouses.findIndex((w) => w.id === warehouseId);
  if (idx < 0) return null;
  store.warehouses[idx] = updated;
  writeLocalStore(store);
  return updated;
}

export async function deleteWarehouseById(warehouseId: string): Promise<boolean> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query('DELETE FROM wms_warehouses WHERE id = $1', [warehouseId]);
    return (res.rowCount || 0) > 0;
  }

  const store = readLocalStore();
  const prevLen = store.warehouses.length;
  store.warehouses = store.warehouses.filter((w) => w.id !== warehouseId);
  if (store.warehouses.length === prevLen) return false;
  store.masterPallets = store.masterPallets.filter((p) => p.warehouseId !== warehouseId);
  store.pallets = store.pallets.filter((p) => p.warehouseId !== warehouseId);
  store.soRecords = store.soRecords.filter((r) => r.warehouseId !== warehouseId);
  writeLocalStore(store);
  return true;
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
      pics_json: string;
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
      pics: parsePicsJson(r.pics_json),
      isShared: r.is_shared,
      ownerId: r.owner_id,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }

  const store = readLocalStore();
  return store.warehouses.find((w) => w.id === warehouseId) || null;
}

export async function insertMasterItem(name: string, defaultUnit: string): Promise<MasterItem> {
  const id = `itm_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = new Date().toISOString();
  const item: MasterItem = { id, name, defaultUnit, createdAt: now };

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      'INSERT INTO wms_master_items (id, name, default_unit, created_at) VALUES ($1, $2, $3, $4)',
      [id, name, defaultUnit, now]
    );
    return item;
  }

  const store = readLocalStore();
  if (store.masterItems.some((i) => i.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('DUPLICATE_ITEM');
  }
  store.masterItems.push(item);
  writeLocalStore(store);
  return item;
}

export async function deleteMasterItemById(id: string): Promise<boolean> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query('DELETE FROM wms_master_items WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  }
  const store = readLocalStore();
  const prev = store.masterItems.length;
  store.masterItems = store.masterItems.filter((i) => i.id !== id);
  if (store.masterItems.length === prev) return false;
  writeLocalStore(store);
  return true;
}

export async function insertMasterUnit(name: string): Promise<MasterUnit> {
  const id = `unt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = new Date().toISOString();
  const unit: MasterUnit = { id, name, createdAt: now };

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query('INSERT INTO wms_master_units (id, name, created_at) VALUES ($1, $2, $3)', [
      id,
      name,
      now,
    ]);
    return unit;
  }

  const store = readLocalStore();
  if (store.masterUnits.some((u) => u.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('DUPLICATE_UNIT');
  }
  store.masterUnits.push(unit);
  writeLocalStore(store);
  return unit;
}

export async function deleteMasterUnitById(id: string): Promise<boolean> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query('DELETE FROM wms_master_units WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  }
  const store = readLocalStore();
  const prev = store.masterUnits.length;
  store.masterUnits = store.masterUnits.filter((u) => u.id !== id);
  if (store.masterUnits.length === prev) return false;
  writeLocalStore(store);
  return true;
}

export async function insertMasterPallets(
  entries: Omit<MasterPallet, 'createdAt'>[]
): Promise<MasterPallet[]> {
  const now = new Date().toISOString();
  const created: MasterPallet[] = [];

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();
    for (const entry of entries) {
      await pool.query(
        `INSERT INTO wms_master_pallets (id, warehouse_id, pallet_no, zone, bay, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET zone = EXCLUDED.zone, bay = EXCLUDED.bay`,
        [entry.id, entry.warehouseId, entry.palletNo, entry.zone, entry.bay, now]
      );
      created.push({ ...entry, createdAt: now });
    }
    return created;
  }

  const store = readLocalStore();
  for (const entry of entries) {
    const idx = store.masterPallets.findIndex((p) => p.id === entry.id);
    const full: MasterPallet = { ...entry, createdAt: now };
    if (idx >= 0) {
      store.masterPallets[idx] = full;
    } else {
      store.masterPallets.push(full);
    }
    created.push(full);
  }
  writeLocalStore(store);
  return created;
}

export async function deleteMasterPalletById(id: string): Promise<boolean> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query('DELETE FROM wms_master_pallets WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  }
  const store = readLocalStore();
  const prev = store.masterPallets.length;
  store.masterPallets = store.masterPallets.filter((p) => p.id !== id);
  if (store.masterPallets.length === prev) return false;
  writeLocalStore(store);
  return true;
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

export async function deleteSoRecordById(recordId: string): Promise<boolean> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query('DELETE FROM wms_so_records WHERE id = $1', [recordId]);
    return (res.rowCount || 0) > 0;
  }

  const store = readLocalStore();
  const prev = store.soRecords.length;
  store.soRecords = store.soRecords.filter((r) => r.id !== recordId);
  if (store.soRecords.length === prev) return false;
  writeLocalStore(store);
  return true;
}

export async function resetWmsData(scope: 'transactions' | 'all'): Promise<void> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();
    await pool.query('DELETE FROM wms_so_records');
    await pool.query('DELETE FROM wms_pallets');
    if (scope === 'all') {
      await pool.query('DELETE FROM wms_master_pallets');
      await pool.query('DELETE FROM wms_master_items');
      await pool.query('DELETE FROM wms_master_units');
      await pool.query('DELETE FROM wms_warehouses');
    }
    return;
  }

  const store = readLocalStore();
  store.soRecords = [];
  store.pallets = [];
  if (scope === 'all') {
    store.masterPallets = [];
    store.masterItems = [];
    store.masterUnits = [];
    store.warehouses = [];
  }
  writeLocalStore(store);
}
