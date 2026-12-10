import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type {
  MasterItem,
  MasterPallet,
  MasterUnit,
  PalletSku,
  PicOptionInfo,
  SoRecord,
  UserProfile,
  UserRole,
  Warehouse,
  WarehouseZone,
  ZoneType,
} from '../types/wms.ts';

interface StoredSession {
  tokenHash: string;
  uid: string;
  expiresAt: string;
  lastActiveAt: string;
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

const ACTIVE_STAFF_WINDOW_MS = 2 * 60 * 1000;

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
    poolInstance.on('error', (err) => {
      console.error('Postgres pool idle error:', err);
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
          role TEXT NOT NULL DEFAULT 'staff',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS wms_sessions (
          token_hash TEXT PRIMARY KEY,
          uid TEXT NOT NULL REFERENCES wms_users(uid) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE wms_sessions ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
        CREATE TABLE IF NOT EXISTS wms_warehouses (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL,
          name TEXT NOT NULL,
          location TEXT NOT NULL DEFAULT '',
          zones TEXT NOT NULL,
          bays_per_zone INTEGER NOT NULL,
          custom_zones_json TEXT NOT NULL DEFAULT '[]',
          pics_json TEXT NOT NULL DEFAULT '[]',
          is_shared BOOLEAN NOT NULL DEFAULT TRUE,
          owner_id TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE wms_warehouses ADD COLUMN IF NOT EXISTS pics_json TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE wms_warehouses ADD COLUMN IF NOT EXISTS custom_zones_json TEXT NOT NULL DEFAULT '[]';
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
          zone_id TEXT NOT NULL DEFAULT '',
          zone TEXT NOT NULL DEFAULT 'Overflow',
          bay INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE wms_master_pallets ADD COLUMN IF NOT EXISTS zone_id TEXT NOT NULL DEFAULT '';
        CREATE TABLE IF NOT EXISTS wms_pallets (
          id TEXT PRIMARY KEY,
          warehouse_id TEXT NOT NULL REFERENCES wms_warehouses(id) ON DELETE CASCADE,
          zone_id TEXT NOT NULL DEFAULT '',
          zone_name TEXT NOT NULL DEFAULT '',
          zone_type TEXT NOT NULL DEFAULT 'racking',
          entry_mode TEXT NOT NULL DEFAULT 'pallet',
          pallet_no TEXT NOT NULL DEFAULT '',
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
        ALTER TABLE wms_pallets ADD COLUMN IF NOT EXISTS zone_id TEXT NOT NULL DEFAULT '';
        ALTER TABLE wms_pallets ADD COLUMN IF NOT EXISTS zone_name TEXT NOT NULL DEFAULT '';
        ALTER TABLE wms_pallets ADD COLUMN IF NOT EXISTS zone_type TEXT NOT NULL DEFAULT 'racking';
        ALTER TABLE wms_pallets ADD COLUMN IF NOT EXISTS entry_mode TEXT NOT NULL DEFAULT 'pallet';
        CREATE TABLE IF NOT EXISTS wms_so_records (
          id TEXT PRIMARY KEY,
          warehouse_id TEXT NOT NULL REFERENCES wms_warehouses(id) ON DELETE CASCADE,
          warehouse_name TEXT NOT NULL,
          zone_id TEXT NOT NULL DEFAULT '',
          zone_name TEXT NOT NULL DEFAULT '',
          zone_type TEXT NOT NULL DEFAULT 'racking',
          entry_mode TEXT NOT NULL DEFAULT 'pallet',
          so_date TEXT NOT NULL,
          pallet_no TEXT NOT NULL DEFAULT '',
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
        ALTER TABLE wms_so_records ADD COLUMN IF NOT EXISTS zone_id TEXT NOT NULL DEFAULT '';
        ALTER TABLE wms_so_records ADD COLUMN IF NOT EXISTS zone_name TEXT NOT NULL DEFAULT '';
        ALTER TABLE wms_so_records ADD COLUMN IF NOT EXISTS zone_type TEXT NOT NULL DEFAULT 'racking';
        ALTER TABLE wms_so_records ADD COLUMN IF NOT EXISTS entry_mode TEXT NOT NULL DEFAULT 'pallet';
      `);
    })();
  }
  await schemaInitPromise;
}

function getLocalStorePath(): string {
  const baseDir = path.resolve(process.cwd(), '.data');
  try {
    fs.mkdirSync(baseDir, { recursive: true });
    fs.accessSync(baseDir, fs.constants.W_OK);
    const candidate = path.resolve(baseDir, 'wms-store.json');
    if (fs.existsSync(candidate)) {
      fs.accessSync(candidate, fs.constants.W_OK);
    }
    return candidate;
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

function normalizeRole(raw: string): UserRole {
  if (raw === 'spv' || raw === 'leader' || raw === 'staff') return raw;
  return 'staff';
}

function normalizeZoneType(raw: string): ZoneType {
  if (
    raw === 'racking' ||
    raw === 'kontainer' ||
    raw === 'freezer' ||
    raw === 'chiller' ||
    raw === 'cold_storage'
  ) {
    return raw;
  }
  return 'racking';
}

function parsePicsJson(raw: string): string[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function parseCustomZonesJson(raw: string): WarehouseZone[] {
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((z): z is WarehouseZone => Boolean(z && typeof z.id === 'string' && typeof z.name === 'string'))
      .map((z) => ({
        id: z.id,
        name: z.name,
        type: normalizeZoneType(z.type),
        code: typeof z.code === 'string' ? z.code : '',
        temperature: typeof z.temperature === 'string' ? z.temperature : undefined,
      }));
  } catch {
    return [];
  }
}

function makeSlug(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'user'
  );
}

export function getStorageMode(): 'postgres' | 'local' {
  return hasDatabaseUrl() ? 'postgres' : 'local';
}

export async function listPicOptions(): Promise<{
  pics: PicOptionInfo[];
  hasWarehouses: boolean;
}> {
  const cutoffIso = new Date(Date.now() - ACTIVE_STAFF_WINDOW_MS).toISOString();
  const nowIso = new Date().toISOString();

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const [whRes, activeRes] = await Promise.all([
      pool.query<{ id: string; name: string; pics_json: string }>(
        'SELECT id, name, pics_json FROM wms_warehouses ORDER BY code ASC'
      ),
      pool.query<{ uid: string }>(
        `SELECT DISTINCT u.uid
         FROM wms_sessions s
         JOIN wms_users u ON u.uid = s.uid
         WHERE u.role = 'staff' AND s.expires_at > $1 AND s.last_active_at > $2`,
        [nowIso, cutoffIso]
      ),
    ]);

    const onlineUids = new Set(activeRes.rows.map((r) => r.uid));
    const picMap = new Map<string, PicOptionInfo>();

    for (const wh of whRes.rows) {
      for (const rawPic of parsePicsJson(wh.pics_json)) {
        const clean = rawPic.trim();
        if (!clean) continue;
        const slug = makeSlug(clean);
        const uid = `staff_${slug}`;
        const existing = picMap.get(slug);
        if (existing) {
          if (!existing.warehouseIds.includes(wh.id)) {
            existing.warehouseIds.push(wh.id);
            existing.warehouseNames.push(wh.name);
          }
        } else {
          picMap.set(slug, {
            name: clean,
            warehouseIds: [wh.id],
            warehouseNames: [wh.name],
            isOnline: onlineUids.has(uid),
            uid,
          });
        }
      }
    }

    return {
      pics: Array.from(picMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'id')),
      hasWarehouses: whRes.rows.length > 0,
    };
  }

  const store = readLocalStore();
  const cutoffMs = Date.now() - ACTIVE_STAFF_WINDOW_MS;
  const nowMs = Date.now();
  const onlineUids = new Set(
    store.sessions
      .filter((s) => new Date(s.expiresAt).getTime() > nowMs && new Date(s.lastActiveAt).getTime() > cutoffMs)
      .map((s) => s.uid)
  );

  const picMap = new Map<string, PicOptionInfo>();
  for (const wh of store.warehouses) {
    for (const rawPic of wh.pics || []) {
      const clean = rawPic.trim();
      if (!clean) continue;
      const slug = makeSlug(clean);
      const uid = `staff_${slug}`;
      const existing = picMap.get(slug);
      if (existing) {
        if (!existing.warehouseIds.includes(wh.id)) {
          existing.warehouseIds.push(wh.id);
          existing.warehouseNames.push(wh.name);
        }
      } else {
        picMap.set(slug, {
          name: clean,
          warehouseIds: [wh.id],
          warehouseNames: [wh.name],
          isOnline: onlineUids.has(uid),
          uid,
        });
      }
    }
  }

  return {
    pics: Array.from(picMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'id')),
    hasWarehouses: store.warehouses.length > 0,
  };
}

export async function loginWithRoleAndPic(
  role: UserRole,
  picName: string,
  currentRequestToken?: string
): Promise<UserProfile> {
  const cleanName = picName.trim().slice(0, 80);
  const slug = makeSlug(cleanName);
  const uid = `${role}_${slug}`;
  const syntheticEmail = `${role}.${slug}@palletgrid.local`;
  const now = new Date().toISOString();
  const cutoffIso = new Date(Date.now() - ACTIVE_STAFF_WINDOW_MS).toISOString();
  const currentTokenHash = currentRequestToken ? hashToken(currentRequestToken) : '';

  if (role === 'staff') {
    const { pics } = await listPicOptions();
    const registered = pics.find((p) => makeSlug(p.name) === slug);
    if (!registered) {
      throw new Error('STAFF_PIC_NOT_REGISTERED');
    }
  }

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const pool = getPool();

    if (role === 'staff') {
      const activeRes = await pool.query<{ token_hash: string }>(
        `SELECT token_hash FROM wms_sessions
         WHERE uid = $1 AND expires_at > $2 AND last_active_at > $3`,
        [uid, now, cutoffIso]
      );
      const hasOtherSession = activeRes.rows.some((r) => r.token_hash !== currentTokenHash);
      if (hasOtherSession) {
        throw new Error('STAFF_ALREADY_LOGGED_IN');
      }
    }

    const existing = await pool.query<{
      uid: string;
      display_name: string;
      role: string;
      created_at: Date;
    }>('SELECT uid, display_name, role, created_at FROM wms_users WHERE uid = $1 LIMIT 1', [uid]);

    if (existing.rows[0]) {
      await pool.query('UPDATE wms_users SET display_name = $2, role = $3 WHERE uid = $1', [
        uid,
        cleanName,
        role,
      ]);
      return {
        uid,
        displayName: cleanName,
        role,
        createdAt: existing.rows[0].created_at.toISOString(),
      };
    }

    await pool.query(
      `INSERT INTO wms_users (uid, display_name, email, password_hash, role, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name, role = EXCLUDED.role`,
      [uid, cleanName, syntheticEmail, 'pic-only', role, now]
    );
    return {
      uid,
      displayName: cleanName,
      role,
      createdAt: now,
    };
  }

  const store = readLocalStore();
  if (role === 'staff') {
    const cutoffMs = Date.now() - ACTIVE_STAFF_WINDOW_MS;
    const nowMs = Date.now();
    const hasOtherSession = store.sessions.some(
      (s) =>
        s.uid === uid &&
        s.tokenHash !== currentTokenHash &&
        new Date(s.expiresAt).getTime() > nowMs &&
        new Date(s.lastActiveAt).getTime() > cutoffMs
    );
    if (hasOtherSession) {
      throw new Error('STAFF_ALREADY_LOGGED_IN');
    }
  }

  const existing = store.users.find((u) => u.uid === uid);
  if (existing) {
    existing.displayName = cleanName;
    existing.role = role;
    writeLocalStore(store);
    return existing;
  }

  const created: UserProfile = {
    uid,
    displayName: cleanName,
    role,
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
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      'INSERT INTO wms_sessions (token_hash, uid, expires_at, last_active_at, created_at) VALUES ($1, $2, $3, $4, $5)',
      [tokenHash, uid, expiresAt, nowIso, nowIso]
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
    lastActiveAt: nowIso,
    createdAt: nowIso,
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
    const pool = getPool();
    const res = await pool.query<{
      uid: string;
      display_name: string;
      role: string;
      created_at: Date;
      last_active_at: Date;
    }>(
      `SELECT u.uid, u.display_name, u.role, u.created_at, s.last_active_at
       FROM wms_sessions s
       JOIN wms_users u ON u.uid = s.uid
       WHERE s.token_hash = $1 AND s.expires_at > $2
       LIMIT 1`,
      [tokenHash, nowIso]
    );
    const row = res.rows[0];
    if (!row) return null;
    if (Date.now() - row.last_active_at.getTime() > 15000) {
      await pool.query('UPDATE wms_sessions SET last_active_at = $2 WHERE token_hash = $1', [
        tokenHash,
        nowIso,
      ]);
    }
    return {
      uid: row.uid,
      displayName: row.display_name,
      role: normalizeRole(row.role),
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
  if (Date.now() - new Date(session.lastActiveAt || 0).getTime() > 15000) {
    session.lastActiveAt = nowIso;
    writeLocalStore(store);
  }
  return {
    ...user,
    role: normalizeRole(user.role),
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

export async function revokeSessionsByUid(uid: string): Promise<number> {
  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const res = await getPool().query('DELETE FROM wms_sessions WHERE uid = $1', [uid]);
    return res.rowCount || 0;
  }

  const store = readLocalStore();
  const prev = store.sessions.length;
  store.sessions = store.sessions.filter((s) => s.uid !== uid);
  writeLocalStore(store);
  return prev - store.sessions.length;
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
        custom_zones_json: string;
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
        zone_id: string;
        zone: string;
        bay: number;
        created_at: Date;
      }>('SELECT * FROM wms_master_pallets ORDER BY pallet_no ASC LIMIT 2000'),
      pool.query<{
        id: string;
        warehouse_id: string;
        zone_id: string;
        zone_name: string;
        zone_type: string;
        entry_mode: string;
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
      }>('SELECT * FROM wms_pallets ORDER BY updated_at DESC LIMIT 2000'),
      pool.query<{
        id: string;
        warehouse_id: string;
        warehouse_name: string;
        zone_id: string;
        zone_name: string;
        zone_type: string;
        entry_mode: string;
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
      }>('SELECT * FROM wms_so_records ORDER BY so_date DESC, created_at DESC LIMIT 2000'),
    ]);

    return {
      warehouses: whRes.rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        location: r.location,
        zones: r.zones,
        baysPerZone: r.bays_per_zone,
        customZones: parseCustomZonesJson(r.custom_zones_json),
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
        zoneId: r.zone_id || '',
        zone: r.zone,
        bay: r.bay,
        createdAt: r.created_at.toISOString(),
      })),
      pallets: palRes.rows.map((r) => ({
        id: r.id,
        warehouseId: r.warehouse_id,
        zoneId: r.zone_id || '',
        zoneName: r.zone_name || r.zone || 'Area Umum',
        zoneType: normalizeZoneType(r.zone_type),
        entryMode: r.entry_mode === 'direct_item' ? 'direct_item' : 'pallet',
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
        zoneId: r.zone_id || '',
        zoneName: r.zone_name || 'Area Umum',
        zoneType: normalizeZoneType(r.zone_type),
        entryMode: r.entry_mode === 'direct_item' ? 'direct_item' : 'pallet',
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
    warehouses: [...store.warehouses]
      .map((w) => ({
        ...w,
        customZones: Array.isArray(w.customZones) ? w.customZones : [],
        pics: Array.isArray(w.pics) ? w.pics : [],
      }))
      .sort((a, b) => a.code.localeCompare(b.code)),
    masterItems: [...store.masterItems].sort((a, b) => a.name.localeCompare(b.name)),
    masterUnits: [...store.masterUnits].sort((a, b) => a.name.localeCompare(b.name)),
    masterPallets: [...store.masterPallets].sort((a, b) => a.palletNo.localeCompare(b.palletNo)),
    pallets: [...store.pallets]
      .map((p) => ({
        ...p,
        zoneId: p.zoneId || '',
        zoneName: p.zoneName || p.zone || 'Area Umum',
        zoneType: normalizeZoneType(p.zoneType),
        entryMode: p.entryMode === 'direct_item' ? ('direct_item' as const) : ('pallet' as const),
      }))
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
    soRecords: [...store.soRecords]
      .map((r) => ({
        ...r,
        zoneId: r.zoneId || '',
        zoneName: r.zoneName || 'Area Umum',
        zoneType: normalizeZoneType(r.zoneType),
        entryMode: r.entryMode === 'direct_item' ? ('direct_item' as const) : ('pallet' as const),
      }))
      .sort((a, b) => {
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
      `INSERT INTO wms_warehouses (id, code, name, location, zones, bays_per_zone, custom_zones_json, pics_json, is_shared, owner_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        full.id,
        full.code,
        full.name,
        full.location,
        full.zones,
        full.baysPerZone,
        JSON.stringify(full.customZones),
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
    customZones?: WarehouseZone[];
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
    customZones: updates.customZones ?? existing.customZones,
    pics: updates.pics ?? existing.pics,
    updatedAt: new Date().toISOString(),
  };

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    await getPool().query(
      `UPDATE wms_warehouses
       SET name = $2, location = $3, zones = $4, bays_per_zone = $5, custom_zones_json = $6, pics_json = $7, updated_at = $8
       WHERE id = $1`,
      [
        warehouseId,
        updated.name,
        updated.location,
        updated.zones,
        updated.baysPerZone,
        JSON.stringify(updated.customZones),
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
      custom_zones_json: string;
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
      customZones: parseCustomZonesJson(r.custom_zones_json),
      pics: parsePicsJson(r.pics_json),
      isShared: r.is_shared,
      ownerId: r.owner_id,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }

  const store = readLocalStore();
  const found = store.warehouses.find((w) => w.id === warehouseId);
  if (!found) return null;
  return {
    ...found,
    customZones: Array.isArray(found.customZones) ? found.customZones : [],
    pics: Array.isArray(found.pics) ? found.pics : [],
  };
}

export async function insertMasterItem(name: string, defaultUnit: string): Promise<MasterItem> {
  const id = `itm_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = new Date().toISOString();
  const item: MasterItem = { id, name, defaultUnit, createdAt: now };

  if (hasDatabaseUrl()) {
    await ensurePostgresSchema();
    const existing = await getPool().query(
      'SELECT id FROM wms_master_items WHERE LOWER(name) = LOWER($1) LIMIT 1',
      [name]
    );
    if (existing.rows[0]) throw new Error('DUPLICATE_ITEM');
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
    const existing = await getPool().query(
      'SELECT id FROM wms_master_units WHERE LOWER(name) = LOWER($1) LIMIT 1',
      [name]
    );
    if (existing.rows[0]) throw new Error('DUPLICATE_UNIT');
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
        `INSERT INTO wms_master_pallets (id, warehouse_id, pallet_no, zone_id, zone, bay, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET zone_id = EXCLUDED.zone_id, zone = EXCLUDED.zone, bay = EXCLUDED.bay`,
        [entry.id, entry.warehouseId, entry.palletNo, entry.zoneId || '', entry.zone, entry.bay, now]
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
          id, warehouse_id, zone_id, zone_name, zone_type, entry_mode,
          pallet_no, zone, bay, item_name, unit, quantity,
          exp_date, last_so_date, status, is_shared, operator_uid, operator_name, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
        ON CONFLICT (id) DO UPDATE SET
          zone_id = EXCLUDED.zone_id,
          zone_name = EXCLUDED.zone_name,
          zone_type = EXCLUDED.zone_type,
          entry_mode = EXCLUDED.entry_mode,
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
          pallet.zoneId,
          pallet.zoneName,
          pallet.zoneType,
          pallet.entryMode,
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
          id, warehouse_id, warehouse_name, zone_id, zone_name, zone_type, entry_mode,
          so_date, pallet_no, item_name, unit,
          quantity, exp_date, notes, is_shared, operator_uid, operator_name, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [
          recordId,
          record.warehouseId,
          record.warehouseName,
          record.zoneId,
          record.zoneName,
          record.zoneType,
          record.entryMode,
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
