import crypto from 'node:crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  ZONE_TYPE_META,
  isPalletZoneType,
  makeDirectItemDocId,
  makePalletDocId,
  matchZoneForPalletCode,
  normalizePalletCode,
  parsePalletCoordinate,
} from '../lib/palletUtils.ts';
import { BLUEPRINT_LIMITS } from '../types/wms.ts';
import type { UserProfile, UserRole, WarehouseZone, ZoneType } from '../types/wms.ts';
import {
  clearPalletById,
  createSessionToken,
  deleteMasterItemById,
  deleteMasterPalletById,
  deleteMasterUnitById,
  deletePicAccessAccountById,
  deleteSoRecordById,
  deleteWarehouseById,
  getMasterPalletByWarehouseAndCode,
  getOccupiedPalletForDate,
  getPalletById,
  getStorageMode,
  getWarehouseById,
  insertMasterItem,
  insertMasterPallets,
  insertMasterUnit,
  insertWarehouse,
  listPicOptions,
  listWmsState,
  loginWithRoleAndPic,
  resetWmsData,
  revokeSessionToken,
  revokeSessionsByUid,
  transferPalletContents,
  updateMasterItemById,
  updateMasterPalletById,
  updateMasterUnitById,
  updatePalletSlotById,
  updateSoRecordById,
  updateWarehousePicsOrDetails,
  upsertPalletAndAddSoRecord,
  upsertPicAccessAccount,
  verifySessionToken,
} from './store.ts';

interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

const SESSION_COOKIE_NAME = 'pg_session';

function asString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function parseRole(raw: unknown): UserRole | null {
  if (raw === 'spv' || raw === 'leader' || raw === 'staff') return raw;
  return null;
}

function getServerTodayWibDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

function isFutureDate(dateStr: string): boolean {
  if (!BLUEPRINT_LIMITS.DATE_PATTERN.test(dateStr)) return false;
  return dateStr > getServerTodayWibDate();
}

function parseZoneType(raw: unknown): ZoneType | null {
  if (
    raw === 'racking' ||
    raw === 'kontainer' ||
    raw === 'freezer' ||
    raw === 'chiller' ||
    raw === 'cold_storage'
  ) {
    return raw;
  }
  return null;
}

function sanitizePicsArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return Array.from(
      new Set(
        value
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().slice(0, BLUEPRINT_LIMITS.PIC_NAME_MAX))
          .filter((x) => x.length >= 2)
      )
    ).slice(0, 50);
  }
  if (typeof value === 'string') {
    return Array.from(
      new Set(
        value
          .split(',')
          .map((x) => x.trim().slice(0, BLUEPRINT_LIMITS.PIC_NAME_MAX))
          .filter((x) => x.length >= 2)
      )
    ).slice(0, 50);
  }
  return [];
}

function sanitizeCustomZonesArray(value: unknown): WarehouseZone[] {
  if (!Array.isArray(value)) return [];
  const zones: WarehouseZone[] = [];
  const seenIds = new Set<string>();

  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const type = parseZoneType(rec.type);
    const name = asString(rec.name, BLUEPRINT_LIMITS.ZONE_NAME_MAX);
    if (!type || name.length < BLUEPRINT_LIMITS.ZONE_NAME_MIN) continue;

    let id = asString(rec.id, 64).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id || seenIds.has(id)) {
      id = `zn_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    }
    seenIds.add(id);

    const rawCode = asString(rec.code, 16)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');
    const code = rawCode || `${ZONE_TYPE_META[type].defaultPrefix}-${zones.length + 1}`;
    const temperature = asString(rec.temperature, 20);

    zones.push({
      id,
      name,
      type,
      code,
      ...(temperature ? { temperature } : {}),
    });
  }
  return zones;
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return '';
  const match = header.match(/^Bearer\s+([A-Za-z0-9_-]{16,128})$/);
  return match ? match[1] : '';
}

function extractCookieToken(req: Request): string {
  const raw = req.headers.cookie;
  if (typeof raw !== 'string') return '';
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
      if (/^[A-Za-z0-9_-]{16,128}$/.test(val)) return val;
    }
  }
  return '';
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return req.secure === true;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = 30 * 24 * 60 * 60;
  const secureAttrs = isHttpsRequest(req)
    ? '; Secure; SameSite=None; Partitioned'
    : '; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly${secureAttrs}`
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  const secureAttrs = isHttpsRequest(req)
    ? '; Secure; SameSite=None; Partitioned'
    : '; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly${secureAttrs}`
  );
}

function verifyCookieCsrf(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'PalletGrid') return true;

  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (typeof origin === 'string' && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const bearerToken = extractBearerToken(req);
    const cookieToken = bearerToken ? '' : extractCookieToken(req);
    const token = bearerToken || cookieToken;

    if (!token) {
      res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk terlebih dahulu.' });
      return;
    }
    if (!bearerToken && cookieToken && !verifyCookieCsrf(req)) {
      res.status(403).json({ error: 'Permintaan lintas-situs ditolak.' });
      return;
    }

    const user = await verifySessionToken(token);
    if (!user) {
      res.status(401).json({ error: 'Sesi berakhir atau telah diputus. Silakan masuk kembali.' });
      return;
    }
    req.user = user;
    req.authToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Sesi tidak ditemukan.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Akses ditolak untuk peran akun Anda.' });
      return;
    }
    next();
  };
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storage: getStorageMode(),
      timestamp: new Date().toISOString(),
    });
  });

  // Public Staff PIC selector options + active session status
  app.get('/api/auth/pic-options', async (_req, res, next) => {
    try {
      const options = await listPicOptions();
      res.json(options);
    } catch (err) {
      next(err);
    }
  });

  // Role-based PIC entry (SPV, Leader, Staff)
  app.post('/api/auth/pic', async (req, res, next) => {
    try {
      const role = parseRole(req.body?.role);
      const picName = asString(req.body?.picName, BLUEPRINT_LIMITS.PIC_NAME_MAX);
      if (!role) {
        res.status(400).json({ error: 'Pilih akses peran (SPV, Leader, atau Staff).' });
        return;
      }
      if (picName.length < BLUEPRINT_LIMITS.PIC_NAME_MIN) {
        res.status(400).json({ error: 'Nama PIC minimal 2 karakter.' });
        return;
      }

      const currentToken = extractBearerToken(req) || extractCookieToken(req);
      const user = await loginWithRoleAndPic(role, picName, currentToken);

      if (currentToken) {
        await revokeSessionToken(currentToken);
      }

      const token = await createSessionToken(user.uid);
      setSessionCookie(req, res, token);
      res.json({ user, token });
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === 'STAFF_ALREADY_LOGGED_IN') {
          res.status(409).json({
            error:
              'PIC ini sedang aktif login di perangkat/sesi lain. Satu PIC Staff hanya bisa login 1 sesi pada waktu bersamaan.',
          });
          return;
        }
        if (err.message === 'STAFF_PIC_NOT_REGISTERED') {
          res.status(403).json({
            error: 'Nama PIC Staff harus dipilih dari daftar PIC yang dibuat oleh SPV.',
          });
          return;
        }
        if (err.message === 'LEADER_PIC_NOT_REGISTERED') {
          res.status(403).json({
            error: 'Nama PIC Leader harus dipilih dari daftar PIC yang dibuat oleh SPV.',
          });
          return;
        }
      }
      next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/logout', async (req: AuthenticatedRequest, res, next) => {
    try {
      const token = extractBearerToken(req) || extractCookieToken(req);
      if (token) {
        await revokeSessionToken(token);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // SPV can release a locked Staff session if a device closed abruptly
  app.delete(
    '/api/sessions/staff/:uid',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const uid = asString(req.params.uid, 128);
        if (!/^staff_[a-z0-9_]+$/.test(uid)) {
          res.status(400).json({ error: 'ID sesi Staff tidak valid.' });
          return;
        }
        await revokeSessionsByUid(uid);
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/state', requireAuth, async (_req: AuthenticatedRequest, res, next) => {
    try {
      const state = await listWmsState();
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  // --- Master Data: Warehouses, PICs & Custom Zones (SPV ONLY) ---
  app.post(
    '/api/warehouses',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const user = req.user!;
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX);
        if (name.length < BLUEPRINT_LIMITS.WAREHOUSE_NAME_MIN) {
          res.status(400).json({ error: 'Nama gudang minimal 2 karakter.' });
          return;
        }

        const rawCode = asString(req.body?.code, BLUEPRINT_LIMITS.WAREHOUSE_CODE_MAX)
          .toUpperCase()
          .replace(/[^A-Z0-9-]/g, '-');

        const location = asString(req.body?.location, BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX);
        const rawZones =
          asString(req.body?.zones, 40)
            .split(',')
            .map((z) => z.trim().toUpperCase().replace(/[^A-Z]/g, ''))
            .filter(Boolean)
            .join(',') || 'A,B,C,D';
        const baysRaw = Number(req.body?.baysPerZone);
        const baysPerZone = Number.isFinite(baysRaw) ? Math.max(4, Math.min(16, Math.round(baysRaw))) : 8;
        const pics = sanitizePicsArray(req.body?.pics);
        const customZones = sanitizeCustomZonesArray(req.body?.customZones);

        const slugId =
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 24) || 'gudang';
        const id = `wh_${slugId}_${Date.now().toString(36)}`.slice(0, 64);
        const warehouse = await insertWarehouse({
          id,
          code: rawCode,
          name,
          location,
          zones: rawZones,
          baysPerZone,
          customZones,
          pics,
          isShared: true,
          ownerId: user.uid,
        });
        res.status(201).json({ warehouse });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/warehouses/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID gudang tidak valid.' });
          return;
        }

        const updates: {
          name?: string;
          location?: string;
          zones?: string;
          baysPerZone?: number;
          customZones?: WarehouseZone[];
          pics?: string[];
        } = {};

        if (typeof req.body?.name === 'string') {
          const name = asString(req.body.name, BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX);
          if (name.length < 2) {
            res.status(400).json({ error: 'Nama gudang minimal 2 karakter.' });
            return;
          }
          updates.name = name;
        }
        if (typeof req.body?.location === 'string') {
          updates.location = asString(req.body.location, BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX);
        }
        if (typeof req.body?.zones === 'string') {
          const zones = asString(req.body.zones, 40)
            .split(',')
            .map((z) => z.trim().toUpperCase().replace(/[^A-Z]/g, ''))
            .filter(Boolean)
            .join(',');
          if (BLUEPRINT_LIMITS.ZONES_PATTERN.test(zones)) {
            updates.zones = zones;
          }
        }
        if (req.body?.baysPerZone !== undefined) {
          const bays = Number(req.body.baysPerZone);
          if (Number.isFinite(bays)) {
            updates.baysPerZone = Math.max(4, Math.min(16, Math.round(bays)));
          }
        }
        if (req.body?.customZones !== undefined) {
          updates.customZones = sanitizeCustomZonesArray(req.body.customZones);
        }
        if (req.body?.pics !== undefined) {
          updates.pics = sanitizePicsArray(req.body.pics);
        }

        const warehouse = await updateWarehousePicsOrDetails(id, updates);
        if (!warehouse) {
          res.status(404).json({ error: 'Gudang tidak ditemukan.' });
          return;
        }
        res.json({ warehouse });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/warehouses/:id/zones',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const warehouseId = asString(req.params.id, 64);
        if (!/^[a-zA-Z0-9_-]+$/.test(warehouseId)) {
          res.status(400).json({ error: 'ID gudang tidak valid.' });
          return;
        }
        const warehouse = await getWarehouseById(warehouseId);
        if (!warehouse) {
          res.status(404).json({ error: 'Gudang tidak ditemukan.' });
          return;
        }

        const type = parseZoneType(req.body?.type);
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.ZONE_NAME_MAX);
        const rawCode = asString(req.body?.code, 16)
          .toUpperCase()
          .replace(/[^A-Z0-9-]/g, '');
        const temperature = asString(req.body?.temperature, 20);

        if (!type) {
          res.status(400).json({ error: 'Tipe zona tidak valid.' });
          return;
        }
        if (name.length < BLUEPRINT_LIMITS.ZONE_NAME_MIN) {
          res.status(400).json({ error: 'Nama zona wajib diisi.' });
          return;
        }

        const nextZones = [...(warehouse.customZones || [])];
        const newZone: WarehouseZone = {
          id: `zn_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
          name,
          type,
          code: rawCode || `${ZONE_TYPE_META[type].defaultPrefix}-${nextZones.length + 1}`,
          ...(temperature ? { temperature } : {}),
        };
        nextZones.push(newZone);

        const updated = await updateWarehousePicsOrDetails(warehouseId, {
          customZones: nextZones,
        });
        res.status(201).json({ warehouse: updated, zone: newZone });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/warehouses/:id/zones/:zoneId',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const warehouseId = asString(req.params.id, 64);
        const zoneId = asString(req.params.zoneId, 64);
        const warehouse = await getWarehouseById(warehouseId);
        if (!warehouse) {
          res.status(404).json({ error: 'Gudang tidak ditemukan.' });
          return;
        }
        const nextZones = (warehouse.customZones || []).filter((z) => z.id !== zoneId);
        if (nextZones.length === (warehouse.customZones || []).length) {
          res.status(404).json({ error: 'Zona tidak ditemukan.' });
          return;
        }
        const updated = await updateWarehousePicsOrDetails(warehouseId, {
          customZones: nextZones,
        });
        res.json({ warehouse: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/warehouses/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID gudang tidak valid.' });
          return;
        }
        const deleted = await deleteWarehouseById(id);
        if (!deleted) {
          res.status(404).json({ error: 'Gudang tidak ditemukan.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Master Data: Barang (SPV ONLY) ---
  app.post(
    '/api/master-items',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
        const defaultUnit = asString(req.body?.defaultUnit, BLUEPRINT_LIMITS.UNIT_MAX);
        if (name.length < 1) {
          res.status(400).json({ error: 'Nama barang wajib diisi.' });
          return;
        }
        const item = await insertMasterItem(name, defaultUnit);
        res.status(201).json({ item });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_ITEM') {
          res.status(409).json({ error: 'Nama barang sudah terdaftar di Master Barang.' });
          return;
        }
        next(err);
      }
    }
  );

  app.patch(
    '/api/master-items/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
        const defaultUnit = asString(req.body?.defaultUnit, BLUEPRINT_LIMITS.UNIT_MAX);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID barang tidak valid.' });
          return;
        }
        if (name.length < 1) {
          res.status(400).json({ error: 'Nama barang wajib diisi.' });
          return;
        }
        const item = await updateMasterItemById(id, name, defaultUnit);
        if (!item) {
          res.status(404).json({ error: 'Data barang tidak ditemukan.' });
          return;
        }
        res.json({ item });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_ITEM') {
          res.status(409).json({ error: 'Nama barang sudah terdaftar di Master Barang.' });
          return;
        }
        next(err);
      }
    }
  );

  app.delete(
    '/api/master-items/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID barang tidak valid.' });
          return;
        }
        const ok = await deleteMasterItemById(id);
        if (!ok) {
          res.status(404).json({ error: 'Data barang tidak ditemukan.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Master Data: Satuan (SPV ONLY) ---
  app.post(
    '/api/master-units',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.UNIT_MAX);
        if (name.length < 1) {
          res.status(400).json({ error: 'Nama satuan wajib diisi.' });
          return;
        }
        const unit = await insertMasterUnit(name);
        res.status(201).json({ unit });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_UNIT') {
          res.status(409).json({ error: 'Satuan sudah terdaftar di Master Satuan.' });
          return;
        }
        next(err);
      }
    }
  );

  app.patch(
    '/api/master-units/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.UNIT_MAX);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID satuan tidak valid.' });
          return;
        }
        if (name.length < 1) {
          res.status(400).json({ error: 'Nama satuan wajib diisi.' });
          return;
        }
        const unit = await updateMasterUnitById(id, name);
        if (!unit) {
          res.status(404).json({ error: 'Data satuan tidak ditemukan.' });
          return;
        }
        res.json({ unit });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_UNIT') {
          res.status(409).json({ error: 'Satuan sudah terdaftar di Master Satuan.' });
          return;
        }
        next(err);
      }
    }
  );

  app.delete(
    '/api/master-units/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID satuan tidak valid.' });
          return;
        }
        const ok = await deleteMasterUnitById(id);
        if (!ok) {
          res.status(404).json({ error: 'Data satuan tidak ditemukan.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Master Data: No. Pallet per Gudang (SPV ONLY) ---
  app.post(
    '/api/master-pallets',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const warehouseId = asString(req.body?.warehouseId, 64);
        const zoneId = asString(req.body?.zoneId, 64);
        const warehouse = await getWarehouseById(warehouseId);
        if (!warehouse) {
          res.status(404).json({ error: 'Gudang tidak ditemukan.' });
          return;
        }

        const matchedZone = zoneId
          ? (warehouse.customZones || []).find((z) => z.id === zoneId) || null
          : null;

        const rawList: string[] = [];
        if (Array.isArray(req.body?.palletNos)) {
          for (const p of req.body.palletNos) {
            if (typeof p === 'string' && p.trim()) rawList.push(p);
          }
        } else if (typeof req.body?.palletNo === 'string') {
          for (const p of req.body.palletNo.split(/[\n,]+/)) {
            if (p.trim()) rawList.push(p);
          }
        }

        const cleanPallets = Array.from(
          new Set(rawList.map((p) => normalizePalletCode(p)).filter((p) => p.length >= 2))
        ).slice(0, 200);

        if (cleanPallets.length === 0) {
          res.status(400).json({ error: 'Masukkan minimal 1 nomor pallet yang valid.' });
          return;
        }

        const entries = cleanPallets.map((palletNo) => {
          const parsed = parsePalletCoordinate(palletNo, warehouse.zones, warehouse.baysPerZone);
          const autoZone = matchedZone || matchZoneForPalletCode(palletNo, warehouse.customZones || []);
          const id = `mp_${crypto.createHash('sha1').update(`${warehouse.id}__${palletNo}`).digest('hex').slice(0, 20)}`;
          return {
            id,
            warehouseId: warehouse.id,
            palletNo,
            zoneId: autoZone?.id || '',
            zone: autoZone?.name || parsed.zone,
            bay: parsed.bay,
          };
        });

        const pallets = await insertMasterPallets(entries);
        res.status(201).json({ pallets });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/master-pallets/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        const warehouseId = asString(req.body?.warehouseId, 64);
        const zoneId = asString(req.body?.zoneId, 64);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID master pallet tidak valid.' });
          return;
        }
        const warehouse = warehouseId ? await getWarehouseById(warehouseId) : null;
        if (!warehouse) {
          res.status(404).json({ error: 'Gudang tidak ditemukan.' });
          return;
        }
        const matchedZone = zoneId
          ? (warehouse.customZones || []).find((z) => z.id === zoneId) || null
          : null;
        if (zoneId && !matchedZone) {
          res.status(404).json({ error: 'Zona racking tidak ditemukan di gudang tersebut.' });
          return;
        }
        const pallet = await updateMasterPalletById(
          id,
          matchedZone?.id || '',
          matchedZone?.name || 'Overflow',
          matchedZone?.type || 'racking',
          0
        );
        if (!pallet) {
          res.status(404).json({ error: 'Master nomor pallet tidak ditemukan.' });
          return;
        }
        res.json({ pallet });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/master-pallets/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 64);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID master pallet tidak valid.' });
          return;
        }
        const ok = await deleteMasterPalletById(id);
        if (!ok) {
          res.status(404).json({ error: 'Master nomor pallet tidak ditemukan.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Master Data: Akses Login Staff & Leader (SPV ONLY) ---
  app.post(
    '/api/pic-access',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.PIC_NAME_MAX);
        const role = req.body?.role === 'leader' ? 'leader' : req.body?.role === 'staff' ? 'staff' : null;
        const warehouseIds = Array.isArray(req.body?.warehouseIds)
          ? req.body.warehouseIds.filter((x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]+$/.test(x))
          : [];
        if (!role) {
          res.status(400).json({ error: 'Pilih peran Staff atau Leader.' });
          return;
        }
        if (name.length < BLUEPRINT_LIMITS.PIC_NAME_MIN) {
          res.status(400).json({ error: 'Nama PIC minimal 2 karakter.' });
          return;
        }
        const account = await upsertPicAccessAccount({ name, role, warehouseIds });
        res.status(201).json({ account });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_PIC_ACCESS') {
          res.status(409).json({ error: 'Nama PIC dengan peran tersebut sudah terdaftar.' });
          return;
        }
        next(err);
      }
    }
  );

  app.patch(
    '/api/pic-access/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 96);
        const name = asString(req.body?.name, BLUEPRINT_LIMITS.PIC_NAME_MAX);
        const role = req.body?.role === 'leader' ? 'leader' : req.body?.role === 'staff' ? 'staff' : null;
        const warehouseIds = Array.isArray(req.body?.warehouseIds)
          ? req.body.warehouseIds.filter((x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]+$/.test(x))
          : [];
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID akses PIC tidak valid.' });
          return;
        }
        if (!role) {
          res.status(400).json({ error: 'Pilih peran Staff atau Leader.' });
          return;
        }
        if (name.length < BLUEPRINT_LIMITS.PIC_NAME_MIN) {
          res.status(400).json({ error: 'Nama PIC minimal 2 karakter.' });
          return;
        }
        const account = await upsertPicAccessAccount({ id, name, role, warehouseIds });
        res.json({ account });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_PIC_ACCESS') {
          res.status(409).json({ error: 'Nama PIC dengan peran tersebut sudah terdaftar.' });
          return;
        }
        next(err);
      }
    }
  );

  app.delete(
    '/api/pic-access/:id',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = asString(req.params.id, 96);
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
          res.status(400).json({ error: 'ID akses PIC tidak valid.' });
          return;
        }
        const ok = await deletePicAccessAccountById(id);
        if (!ok) {
          res.status(404).json({ error: 'Data akses PIC tidak ditemukan.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Bulk Upload Template Import (SPV ONLY) ---
  app.post(
    '/api/master-import',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const user = req.user!;
        const kind = asString(req.body?.kind, 32);
        const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 1000) : [];
        if (rows.length === 0) {
          res.status(400).json({ error: 'File template tidak berisi data.' });
          return;
        }

        const state = await listWmsState();
        let importedCount = 0;
        let skippedCount = 0;

        if (kind === 'units') {
          for (const row of rows) {
            const name = asString((row as Record<string, unknown>)?.name, BLUEPRINT_LIMITS.UNIT_MAX);
            if (!name) {
              skippedCount += 1;
              continue;
            }
            try {
              await insertMasterUnit(name);
              importedCount += 1;
            } catch (err) {
              if (err instanceof Error && err.message === 'DUPLICATE_UNIT') {
                skippedCount += 1;
              } else {
                throw err;
              }
            }
          }
          res.json({ importedCount, skippedCount });
          return;
        }

        if (kind === 'items') {
          for (const row of rows) {
            const rec = row as Record<string, unknown>;
            const name = asString(rec?.name, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
            const defaultUnit = asString(rec?.defaultUnit, BLUEPRINT_LIMITS.UNIT_MAX);
            if (!name) {
              skippedCount += 1;
              continue;
            }
            try {
              await insertMasterItem(name, defaultUnit);
              importedCount += 1;
            } catch (err) {
              if (err instanceof Error && err.message === 'DUPLICATE_ITEM') {
                skippedCount += 1;
              } else {
                throw err;
              }
            }
          }
          res.json({ importedCount, skippedCount });
          return;
        }

        if (kind === 'warehouses') {
          const grouped = new Map<
            string,
            {
              name: string;
              location: string;
              pics: Set<string>;
              zones: { name: string; type: ZoneType; temperature: string }[];
            }
          >();

          for (const row of rows) {
            const rec = row as Record<string, unknown>;
            const name = asString(rec?.name, BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX);
            if (name.length < BLUEPRINT_LIMITS.WAREHOUSE_NAME_MIN) {
              skippedCount += 1;
              continue;
            }
            const key = name.toLowerCase();
            if (!grouped.has(key)) {
              grouped.set(key, {
                name,
                location: asString(rec?.location, BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX),
                pics: new Set(),
                zones: [],
              });
            }
            const bucket = grouped.get(key)!;
            const loc = asString(rec?.location, BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX);
            if (loc && !bucket.location) bucket.location = loc;

            for (const p of sanitizePicsArray(rec?.pics)) {
              bucket.pics.add(p);
            }

            const zName = asString(rec?.zoneName, BLUEPRINT_LIMITS.ZONE_NAME_MAX);
            const rawZType = asString(rec?.zoneType, 24).toLowerCase().replace(/\s+/g, '_');
            const zType: ZoneType =
              parseZoneType(rawZType === 'coldstorage' ? 'cold_storage' : rawZType) || 'racking';
            const zTemp = asString(rec?.temperature, 20);
            if (zName) {
              bucket.zones.push({ name: zName, type: zType, temperature: zTemp });
            }
          }

          for (const bucket of grouped.values()) {
            const existing = state.warehouses.find(
              (w) => w.name.toLowerCase() === bucket.name.toLowerCase()
            );
            if (existing) {
              const mergedPics = Array.from(new Set([...(existing.pics || []), ...bucket.pics]));
              const nextZones = [...(existing.customZones || [])];
              for (const z of bucket.zones) {
                if (!nextZones.some((ez) => ez.name.toLowerCase() === z.name.toLowerCase())) {
                  nextZones.push({
                    id: `zn_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                    name: z.name,
                    type: z.type,
                    code: `${ZONE_TYPE_META[z.type].defaultPrefix}-${nextZones.length + 1}`,
                    ...(z.temperature ? { temperature: z.temperature } : {}),
                  });
                }
              }
              await updateWarehousePicsOrDetails(existing.id, {
                location: bucket.location || existing.location,
                pics: mergedPics,
                customZones: nextZones,
              });
              importedCount += 1;
            } else {
              const builtZones: WarehouseZone[] = [];
              for (const z of bucket.zones) {
                if (!builtZones.some((ez) => ez.name.toLowerCase() === z.name.toLowerCase())) {
                  builtZones.push({
                    id: `zn_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                    name: z.name,
                    type: z.type,
                    code: `${ZONE_TYPE_META[z.type].defaultPrefix}-${builtZones.length + 1}`,
                    ...(z.temperature ? { temperature: z.temperature } : {}),
                  });
                }
              }
              const slug =
                bucket.name
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '_')
                  .replace(/^_+|_+$/g, '')
                  .slice(0, 24) || 'gudang';
              await insertWarehouse({
                id: `wh_${slug}_${Date.now().toString(36)}_${importedCount}`.slice(0, 64),
                code: '',
                name: bucket.name,
                location: bucket.location,
                zones: 'A,B,C,D',
                baysPerZone: 8,
                customZones: builtZones,
                pics: Array.from(bucket.pics),
                isShared: true,
                ownerId: user.uid,
              });
              importedCount += 1;
            }
          }

          res.json({ importedCount, skippedCount });
          return;
        }

        if (kind === 'pic_access') {
          for (const row of rows) {
            const rec = row as Record<string, unknown>;
            const name = asString(rec?.name, BLUEPRINT_LIMITS.PIC_NAME_MAX);
            const rawRole = asString(rec?.role, 16).toLowerCase();
            const role: 'staff' | 'leader' = rawRole === 'leader' ? 'leader' : 'staff';
            if (name.length < BLUEPRINT_LIMITS.PIC_NAME_MIN) {
              skippedCount += 1;
              continue;
            }
            const whNames = asString(rec?.warehouses, 200)
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean);
            const matchedWhIds = state.warehouses
              .filter((w) => whNames.includes(w.name.toLowerCase()))
              .map((w) => w.id);
            try {
              await upsertPicAccessAccount({ name, role, warehouseIds: matchedWhIds });
              importedCount += 1;
            } catch (err) {
              if (err instanceof Error && err.message === 'DUPLICATE_PIC_ACCESS') {
                skippedCount += 1;
              } else {
                throw err;
              }
            }
          }
          res.json({ importedCount, skippedCount });
          return;
        }

        if (kind === 'pallets') {
          const toInsert: {
            id: string;
            warehouseId: string;
            palletNo: string;
            zoneId: string;
            zone: string;
            bay: number;
          }[] = [];

          for (const row of rows) {
            const rec = row as Record<string, unknown>;
            const whInput = asString(rec?.warehouseName, BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX);
            const palletNo = normalizePalletCode(asString(rec?.palletNo, BLUEPRINT_LIMITS.PALLET_NO_MAX));
            const zoneInput = asString(rec?.zoneName, BLUEPRINT_LIMITS.ZONE_NAME_MAX);
            if (!palletNo || palletNo.length < BLUEPRINT_LIMITS.PALLET_NO_MIN) {
              skippedCount += 1;
              continue;
            }
            const warehouse =
              state.warehouses.find((w) => w.name.toLowerCase() === whInput.toLowerCase()) ||
              (state.warehouses.length === 1 && !whInput ? state.warehouses[0] : null);
            if (!warehouse) {
              skippedCount += 1;
              continue;
            }
            const matchedZone = zoneInput
              ? (warehouse.customZones || []).find(
                  (z) => z.name.toLowerCase() === zoneInput.toLowerCase()
                ) || null
              : matchZoneForPalletCode(palletNo, warehouse.customZones || []);
            const id = `mp_${crypto.createHash('sha1').update(`${warehouse.id}__${palletNo}`).digest('hex').slice(0, 20)}`;
            toInsert.push({
              id,
              warehouseId: warehouse.id,
              palletNo,
              zoneId: matchedZone?.id || '',
              zone: matchedZone?.name || 'Overflow',
              bay: 0,
            });
          }

          if (toInsert.length > 0) {
            await insertMasterPallets(toInsert);
            importedCount = toInsert.length;
          }
          res.json({ importedCount, skippedCount });
          return;
        }

        res.status(400).json({ error: 'Jenis template master data tidak dikenali.' });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Stock Opname & Live Pallets ---
  app.post('/api/so-records', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.user!;
      const warehouseId = asString(req.body?.warehouseId, 64);
      const requestedZoneId = asString(req.body?.zoneId, 64);
      const soDate = asString(req.body?.soDate, 10);
      const rawPalletNo = asString(req.body?.palletNo, BLUEPRINT_LIMITS.PALLET_NO_MAX);
      const palletNo = rawPalletNo ? normalizePalletCode(rawPalletNo) : '';
      const itemName = asString(req.body?.itemName, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
      const unit = asString(req.body?.unit, BLUEPRINT_LIMITS.UNIT_MAX);
      const qtyRaw = Number(req.body?.quantity);
      const quantity = Number.isFinite(qtyRaw) ? Math.max(0, Math.min(1000000, qtyRaw)) : 1;
      const expDate = asString(req.body?.expDate, 10);
      const notes = asString(req.body?.notes, BLUEPRINT_LIMITS.NOTES_MAX);

      if (!warehouseId) {
        res.status(400).json({ error: 'Gudang wajib dipilih.' });
        return;
      }
      const warehouse = await getWarehouseById(warehouseId);
      if (!warehouse) {
        res.status(404).json({ error: 'Gudang tidak ditemukan.' });
        return;
      }

      if (!BLUEPRINT_LIMITS.DATE_PATTERN.test(soDate)) {
        res.status(400).json({ error: 'Format tanggal SO tidak valid.' });
        return;
      }
      if (isFutureDate(soDate)) {
        res.status(400).json({
          error: 'Tanggal transaksi tidak boleh untuk hari besok atau tanggal yang akan datang.',
        });
        return;
      }
      if (expDate && !BLUEPRINT_LIMITS.DATE_PATTERN.test(expDate)) {
        res.status(400).json({ error: 'Format tanggal expired tidak valid.' });
        return;
      }

      const customZones = warehouse.customZones || [];
      const requestedDirectZone = requestedZoneId
        ? customZones.find((z) => z.id === requestedZoneId && !isPalletZoneType(z.type)) || null
        : null;

      const isDirectItem = !palletNo && Boolean(requestedDirectZone);
      const entryMode: 'pallet' | 'direct_item' = isDirectItem ? 'direct_item' : 'pallet';

      if (entryMode === 'pallet') {
        if (
          palletNo.length < BLUEPRINT_LIMITS.PALLET_NO_MIN ||
          !BLUEPRINT_LIMITS.PALLET_NO_PATTERN.test(palletNo)
        ) {
          res.status(400).json({
            error: 'Nomor pallet minimal 2 karakter alfanumerik.',
          });
          return;
        }
      }

      if (itemName.length < 1) {
        res.status(400).json({ error: 'Nama item wajib diisi.' });
        return;
      }
      if (unit.length < 1) {
        res.status(400).json({ error: 'Satuan wajib diisi.' });
        return;
      }

      let zoneId = '';
      let zoneName = 'Area Umum';
      let zoneType: ZoneType = 'racking';

      if (entryMode === 'direct_item' && requestedDirectZone) {
        zoneId = requestedDirectZone.id;
        zoneName = requestedDirectZone.name;
        zoneType = requestedDirectZone.type;
      } else {
        // Resolve storage zone strictly from Master Data (Master Pallet) first
        const masterPallet = await getMasterPalletByWarehouseAndCode(warehouse.id, palletNo);
        const masterZone = masterPallet?.zoneId
          ? customZones.find((z) => z.id === masterPallet.zoneId) || null
          : null;
        const matchedZone =
          masterZone ||
          (masterPallet?.zone && masterPallet.zone !== 'Overflow'
            ? customZones.find((z) => z.name.toLowerCase() === masterPallet.zone.toLowerCase()) || null
            : null) ||
          matchZoneForPalletCode(palletNo, customZones);

        if (matchedZone) {
          zoneId = matchedZone.id;
          zoneName = matchedZone.name;
          zoneType = matchedZone.type;
        } else if (masterPallet?.zone && masterPallet.zone !== 'Overflow') {
          zoneId = masterPallet.zoneId || '';
          zoneName = masterPallet.zone;
          zoneType = 'racking';
        }
      }

      const effectivePalletNo = entryMode === 'direct_item' ? '' : palletNo;
      const docId =
        entryMode === 'direct_item'
          ? makeDirectItemDocId(warehouse.id, zoneId || 'direct', itemName, unit, soDate)
          : makePalletDocId(warehouse.id, effectivePalletNo, soDate);

      // Block filling a pallet that already has contents ON THAT DATE (different dates get fresh maps)
      if (entryMode === 'pallet') {
        const existingPallet = await getOccupiedPalletForDate(warehouse.id, effectivePalletNo, soDate);
        if (existingPallet && existingPallet.status === 'occupied') {
          res.status(409).json({
            error: `Pallet ${effectivePalletNo} pada tanggal ${soDate} sudah terisi (${existingPallet.itemName} · ${existingPallet.quantity} ${existingPallet.unit}). Pengisian tidak dapat dilakukan.`,
          });
          return;
        }
      }

      const parsed = effectivePalletNo
        ? parsePalletCoordinate(effectivePalletNo, warehouse.zones, warehouse.baysPerZone)
        : { zone: zoneName, bay: 0 };

      const result = await upsertPalletAndAddSoRecord(
        {
          id: docId,
          warehouseId: warehouse.id,
          zoneId,
          zoneName,
          zoneType,
          entryMode,
          palletNo: effectivePalletNo,
          zone: zoneName !== 'Area Umum' ? zoneName : parsed.zone,
          bay: zoneId ? 0 : parsed.bay,
          itemName,
          unit,
          quantity,
          expDate,
          lastSoDate: soDate,
          status: 'occupied',
          isShared: warehouse.isShared,
          operatorUid: user.uid,
          operatorName: user.displayName,
        },
        {
          warehouseId: warehouse.id,
          warehouseName: warehouse.name,
          zoneId,
          zoneName,
          zoneType,
          entryMode,
          soDate,
          palletNo: effectivePalletNo,
          itemName,
          unit,
          quantity,
          expDate,
          notes,
          isShared: warehouse.isShared,
          operatorUid: user.uid,
          operatorName: user.displayName,
        }
      );

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  // Edit SO record restricted to SPV and Leader (not Staff)
  app.patch(
    '/api/so-records/:id',
    requireAuth,
    requireRole(['spv', 'leader']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const recordId = asString(req.params.id, 128);
        if (!/^[a-zA-Z0-9_-]+$/.test(recordId)) {
          res.status(400).json({ error: 'ID riwayat tidak valid.' });
          return;
        }

        const soDate = asString(req.body?.soDate, 10);
        const itemName = asString(req.body?.itemName, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
        const unit = asString(req.body?.unit, BLUEPRINT_LIMITS.UNIT_MAX);
        const qtyRaw = Number(req.body?.quantity);
        const quantity = Number.isFinite(qtyRaw) ? Math.max(0, Math.min(1000000, qtyRaw)) : 1;
        const expDate = asString(req.body?.expDate, 10);
        const notes = asString(req.body?.notes, BLUEPRINT_LIMITS.NOTES_MAX);

        if (!BLUEPRINT_LIMITS.DATE_PATTERN.test(soDate)) {
          res.status(400).json({ error: 'Format tanggal SO tidak valid.' });
          return;
        }
        if (isFutureDate(soDate)) {
          res.status(400).json({
            error: 'Tanggal transaksi tidak boleh untuk hari besok atau tanggal yang akan datang.',
          });
          return;
        }
        if (itemName.length < 1) {
          res.status(400).json({ error: 'Nama item wajib diisi.' });
          return;
        }
        if (unit.length < 1) {
          res.status(400).json({ error: 'Satuan wajib diisi.' });
          return;
        }
        if (expDate && !BLUEPRINT_LIMITS.DATE_PATTERN.test(expDate)) {
          res.status(400).json({ error: 'Format tanggal expired tidak valid.' });
          return;
        }

        const updated = await updateSoRecordById(
          recordId,
          { soDate, itemName, unit, quantity, expDate, notes },
          req.user!.uid,
          req.user!.displayName
        );
        if (!updated) {
          res.status(404).json({ error: 'Data riwayat tidak ditemukan.' });
          return;
        }
        res.json({ record: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  // Edit occupied slot restricted to SPV and Leader (not Staff)
  app.patch(
    '/api/pallets/:id',
    requireAuth,
    requireRole(['spv', 'leader']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const palletId = asString(req.params.id, 128);
        if (!/^[a-zA-Z0-9_-]+$/.test(palletId)) {
          res.status(400).json({ error: 'ID slot tidak valid.' });
          return;
        }

        const lastSoDate = asString(req.body?.lastSoDate, 10);
        const itemName = asString(req.body?.itemName, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
        const unit = asString(req.body?.unit, BLUEPRINT_LIMITS.UNIT_MAX);
        const qtyRaw = Number(req.body?.quantity);
        const quantity = Number.isFinite(qtyRaw) ? Math.max(0, Math.min(1000000, qtyRaw)) : 1;
        const expDate = asString(req.body?.expDate, 10);

        if (!BLUEPRINT_LIMITS.DATE_PATTERN.test(lastSoDate)) {
          res.status(400).json({ error: 'Format tanggal SO tidak valid.' });
          return;
        }
        if (isFutureDate(lastSoDate)) {
          res.status(400).json({
            error: 'Tanggal transaksi tidak boleh untuk hari besok atau tanggal yang akan datang.',
          });
          return;
        }
        if (itemName.length < 1) {
          res.status(400).json({ error: 'Nama item wajib diisi.' });
          return;
        }
        if (unit.length < 1) {
          res.status(400).json({ error: 'Satuan wajib diisi.' });
          return;
        }
        if (expDate && !BLUEPRINT_LIMITS.DATE_PATTERN.test(expDate)) {
          res.status(400).json({ error: 'Format tanggal expired tidak valid.' });
          return;
        }

        const pallet = await updatePalletSlotById(
          palletId,
          { itemName, unit, quantity, expDate, lastSoDate },
          req.user!.uid,
          req.user!.displayName
        );
        if (!pallet) {
          res.status(404).json({ error: 'Slot aktif tidak ditemukan.' });
          return;
        }
        res.json({ pallet });
      } catch (err) {
        next(err);
      }
    }
  );

  // Shift/Transfer pallet contents to another empty pallet (SPV and Leader)
  app.post(
    '/api/pallets/transfer',
    requireAuth,
    requireRole(['spv', 'leader']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const user = req.user!;
        const warehouseId = asString(req.body?.warehouseId, 64);
        const sourcePalletId = asString(req.body?.sourcePalletId, 128);
        const rawTargetPalletNo = asString(req.body?.targetPalletNo, BLUEPRINT_LIMITS.PALLET_NO_MAX);
        const targetPalletNo = normalizePalletCode(rawTargetPalletNo);
        const transferDate = asString(req.body?.soDate, 10) || getServerTodayWibDate();
        const extraNotes = asString(req.body?.notes, BLUEPRINT_LIMITS.NOTES_MAX);

        if (!warehouseId || !/^[a-zA-Z0-9_-]+$/.test(sourcePalletId)) {
          res.status(400).json({ error: 'Data gudang atau pallet asal tidak valid.' });
          return;
        }
        if (!BLUEPRINT_LIMITS.DATE_PATTERN.test(transferDate)) {
          res.status(400).json({ error: 'Format tanggal pemindahan tidak valid.' });
          return;
        }
        if (isFutureDate(transferDate)) {
          res.status(400).json({
            error: 'Tanggal transaksi tidak boleh untuk hari besok atau tanggal yang akan datang.',
          });
          return;
        }
        if (
          targetPalletNo.length < BLUEPRINT_LIMITS.PALLET_NO_MIN ||
          !BLUEPRINT_LIMITS.PALLET_NO_PATTERN.test(targetPalletNo)
        ) {
          res.status(400).json({ error: 'Nomor pallet tujuan tidak valid.' });
          return;
        }

        const warehouse = await getWarehouseById(warehouseId);
        if (!warehouse) {
          res.status(404).json({ error: 'Gudang tidak ditemukan.' });
          return;
        }

        const sourcePallet = await getPalletById(sourcePalletId);
        if (
          !sourcePallet ||
          sourcePallet.warehouseId !== warehouse.id ||
          sourcePallet.entryMode !== 'pallet' ||
          sourcePallet.status !== 'occupied'
        ) {
          res.status(404).json({ error: 'Pallet asal tidak ditemukan atau sudah kosong.' });
          return;
        }

        if (sourcePallet.palletNo.toUpperCase() === targetPalletNo) {
          res.status(400).json({ error: 'Pallet tujuan tidak boleh sama dengan pallet asal.' });
          return;
        }

        const targetDocId = makePalletDocId(warehouse.id, targetPalletNo, transferDate);
        const existingTarget = await getOccupiedPalletForDate(
          warehouse.id,
          targetPalletNo,
          transferDate
        );
        if (existingTarget && existingTarget.status === 'occupied') {
          res.status(409).json({
            error: `Pallet tujuan ${targetPalletNo} pada tanggal ${transferDate} sudah terisi (${existingTarget.itemName} · ${existingTarget.quantity} ${existingTarget.unit}). Pilih pallet yang kosong.`,
          });
          return;
        }

        const customZones = warehouse.customZones || [];
        const masterTarget = await getMasterPalletByWarehouseAndCode(warehouse.id, targetPalletNo);
        const masterZone = masterTarget?.zoneId
          ? customZones.find((z) => z.id === masterTarget.zoneId) || null
          : null;
        const matchedZone =
          masterZone ||
          (masterTarget?.zone && masterTarget.zone !== 'Overflow'
            ? customZones.find((z) => z.name.toLowerCase() === masterTarget.zone.toLowerCase()) || null
            : null) ||
          matchZoneForPalletCode(targetPalletNo, customZones);

        const zoneId = matchedZone?.id || masterTarget?.zoneId || '';
        const zoneName =
          matchedZone?.name ||
          (masterTarget?.zone && masterTarget.zone !== 'Overflow' ? masterTarget.zone : '') ||
          'Area Umum';
        const zoneType: ZoneType = matchedZone?.type || 'racking';

        const parsed = parsePalletCoordinate(targetPalletNo, warehouse.zones, warehouse.baysPerZone);
        const notes = extraNotes
          ? `Geser dari ${sourcePallet.palletNo} — ${extraNotes}`
          : `Geser dari ${sourcePallet.palletNo}`;

        const result = await transferPalletContents(
          sourcePallet.id,
          {
            id: targetDocId,
            warehouseId: warehouse.id,
            zoneId,
            zoneName,
            zoneType,
            entryMode: 'pallet',
            palletNo: targetPalletNo,
            zone: zoneName !== 'Area Umum' ? zoneName : parsed.zone,
            bay: zoneId ? 0 : parsed.bay,
            itemName: sourcePallet.itemName,
            unit: sourcePallet.unit,
            quantity: sourcePallet.quantity,
            expDate: sourcePallet.expDate,
            lastSoDate: transferDate,
            status: 'occupied',
            isShared: warehouse.isShared,
            operatorUid: user.uid,
            operatorName: user.displayName,
          },
          {
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
            zoneId,
            zoneName,
            zoneType,
            entryMode: 'pallet',
            soDate: transferDate,
            palletNo: targetPalletNo,
            itemName: sourcePallet.itemName,
            unit: sourcePallet.unit,
            quantity: sourcePallet.quantity,
            expDate: sourcePallet.expDate,
            notes,
            isShared: warehouse.isShared,
            operatorUid: user.uid,
            operatorName: user.displayName,
          },
          user.uid,
          user.displayName
        );

        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Clear slot & Delete SO record restricted to SPV and Leader (not Staff)
  app.patch(
    '/api/pallets/:id/clear',
    requireAuth,
    requireRole(['spv', 'leader']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const palletId = asString(req.params.id, 128);
        if (!/^[a-zA-Z0-9_-]+$/.test(palletId)) {
          res.status(400).json({ error: 'ID slot tidak valid.' });
          return;
        }
        const updated = await clearPalletById(palletId, req.user!.uid, req.user!.displayName);
        if (!updated) {
          res.status(404).json({ error: 'Slot tidak ditemukan.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/so-records/:id',
    requireAuth,
    requireRole(['spv', 'leader']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const recordId = asString(req.params.id, 128);
        if (!/^[a-zA-Z0-9_-]+$/.test(recordId)) {
          res.status(400).json({ error: 'ID riwayat tidak valid.' });
          return;
        }
        const deleted = await deleteSoRecordById(recordId);
        if (!deleted) {
          res.status(404).json({ error: 'Data riwayat tidak ditemukan.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reset',
    requireAuth,
    requireRole(['spv']),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const scope = req.body?.scope === 'all' ? 'all' : 'transactions';
        await resetWmsData(scope);
        res.json({ ok: true, scope });
      } catch (err) {
        next(err);
      }
    }
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err);
    res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
  });

  return app;
}
