import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { makePalletDocId, normalizePalletCode, parsePalletCoordinate } from '../lib/palletUtils.ts';
import { BLUEPRINT_LIMITS, type UserProfile } from '../types/wms.ts';
import {
  clearPalletById,
  createSessionToken,
  deleteMasterItemById,
  deleteMasterPalletById,
  deleteMasterUnitById,
  deleteSoRecordById,
  deleteWarehouseById,
  getStorageMode,
  getWarehouseById,
  insertMasterItem,
  insertMasterPallets,
  insertMasterUnit,
  insertWarehouse,
  listWmsState,
  loginOrCreatePic,
  resetWmsData,
  revokeSessionToken,
  updateWarehousePicsOrDetails,
  upsertPalletAndAddSoRecord,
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

function sanitizePicsArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return Array.from(
      new Set(
        value
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().slice(0, BLUEPRINT_LIMITS.PIC_NAME_MAX))
          .filter((x) => x.length >= 2)
      )
    ).slice(0, 30);
  }
  if (typeof value === 'string') {
    return Array.from(
      new Set(
        value
          .split(',')
          .map((x) => x.trim().slice(0, BLUEPRINT_LIMITS.PIC_NAME_MAX))
          .filter((x) => x.length >= 2)
      )
    ).slice(0, 30);
  }
  return [];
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
      res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masukkan nama PIC.' });
      return;
    }
    if (!bearerToken && cookieToken && !verifyCookieCsrf(req)) {
      res.status(403).json({ error: 'Permintaan lintas-situs ditolak.' });
      return;
    }

    const user = await verifySessionToken(token);
    if (!user) {
      res.status(401).json({ error: 'Sesi berakhir atau tidak valid. Silakan masukkan nama PIC kembali.' });
      return;
    }
    req.user = user;
    req.authToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '128kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storage: getStorageMode(),
      timestamp: new Date().toISOString(),
    });
  });

  // Simplified PIC-only entry
  app.post('/api/auth/pic', async (req, res, next) => {
    try {
      const picName = asString(req.body?.picName, BLUEPRINT_LIMITS.PIC_NAME_MAX);
      if (picName.length < BLUEPRINT_LIMITS.PIC_NAME_MIN) {
        res.status(400).json({ error: 'Nama PIC minimal 2 karakter.' });
        return;
      }

      const user = await loginOrCreatePic(picName);
      const token = await createSessionToken(user.uid);
      setSessionCookie(req, res, token);
      res.json({ user, token });
    } catch (err) {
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

  app.get('/api/state', requireAuth, async (_req: AuthenticatedRequest, res, next) => {
    try {
      const state = await listWmsState();
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  // --- Master Data: Warehouses & PICs ---
  app.post('/api/warehouses', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.user!;
      const name = asString(req.body?.name, BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX);
      if (name.length < BLUEPRINT_LIMITS.WAREHOUSE_NAME_MIN) {
        res.status(400).json({ error: 'Nama gudang minimal 2 karakter.' });
        return;
      }

      let rawCode = asString(req.body?.code, BLUEPRINT_LIMITS.WAREHOUSE_CODE_MAX)
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '-');
      if (rawCode.length < 2) {
        const prefix = name
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 4) || 'WH';
        rawCode = `WH-${prefix}`;
      }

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

      if (!BLUEPRINT_LIMITS.ZONES_PATTERN.test(rawZones)) {
        res.status(400).json({ error: 'Lorong harus berupa huruf kapital dipisahkan koma (misal: A,B,C,D).' });
        return;
      }

      const id = `wh_${rawCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString(36)}`.slice(
        0,
        64
      );
      const warehouse = await insertWarehouse({
        id,
        code: rawCode,
        name,
        location,
        zones: rawZones,
        baysPerZone,
        pics,
        isShared: true,
        ownerId: user.uid,
      });
      res.status(201).json({ warehouse });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/warehouses/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
        if (!BLUEPRINT_LIMITS.ZONES_PATTERN.test(zones)) {
          res.status(400).json({ error: 'Lorong harus huruf kapital dipisahkan koma.' });
          return;
        }
        updates.zones = zones;
      }
      if (req.body?.baysPerZone !== undefined) {
        const bays = Number(req.body.baysPerZone);
        if (Number.isFinite(bays)) {
          updates.baysPerZone = Math.max(4, Math.min(16, Math.round(bays)));
        }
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
  });

  app.delete('/api/warehouses/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
  });

  // --- Master Data: Barang ---
  app.post('/api/master-items', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
  });

  app.delete('/api/master-items/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
  });

  // --- Master Data: Satuan ---
  app.post('/api/master-units', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
  });

  app.delete('/api/master-units/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
  });

  // --- Master Data: No. Pallet per Gudang ---
  app.post('/api/master-pallets', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const warehouseId = asString(req.body?.warehouseId, 64);
      const warehouse = await getWarehouseById(warehouseId);
      if (!warehouse) {
        res.status(404).json({ error: 'Gudang tidak ditemukan.' });
        return;
      }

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
      ).slice(0, 100);

      if (cleanPallets.length === 0) {
        res.status(400).json({ error: 'Masukkan minimal 1 nomor pallet yang valid.' });
        return;
      }

      const entries = cleanPallets.map((palletNo) => {
        const parsed = parsePalletCoordinate(palletNo, warehouse.zones, warehouse.baysPerZone);
        const zone = asString(req.body?.zone, 16) || parsed.zone;
        const bayVal =
          req.body?.bay !== undefined && Number.isFinite(Number(req.body.bay))
            ? Math.max(0, Math.min(99, Math.round(Number(req.body.bay))))
            : parsed.bay;
        const id = `mp_${crypto.createHash('sha1').update(`${warehouse.id}__${palletNo}`).digest('hex').slice(0, 20)}`;
        return {
          id,
          warehouseId: warehouse.id,
          palletNo,
          zone,
          bay: bayVal,
        };
      });

      const pallets = await insertMasterPallets(entries);
      res.status(201).json({ pallets });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/master-pallets/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
  });

  // --- Stock Opname & Live Pallets ---
  app.post('/api/so-records', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.user!;
      const warehouseId = asString(req.body?.warehouseId, 64);
      const soDate = asString(req.body?.soDate, 10);
      const palletNo = normalizePalletCode(asString(req.body?.palletNo, BLUEPRINT_LIMITS.PALLET_NO_MAX));
      const itemName = asString(req.body?.itemName, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
      const unit = asString(req.body?.unit, BLUEPRINT_LIMITS.UNIT_MAX);
      const qtyRaw = Number(req.body?.quantity);
      const quantity = Number.isFinite(qtyRaw) ? Math.max(0, Math.min(1000000, qtyRaw)) : 1;
      const expDate = asString(req.body?.expDate, 10);
      const notes = asString(req.body?.notes, BLUEPRINT_LIMITS.NOTES_MAX);
      const zoneOverride = asString(req.body?.zoneOverride, 16);
      const bayOverrideRaw =
        req.body?.bayOverride !== undefined ? Number(req.body.bayOverride) : undefined;

      if (!warehouseId) {
        res.status(400).json({ error: 'Gudang wajib dipilih.' });
        return;
      }
      const warehouse = await getWarehouseById(warehouseId);
      if (!warehouse) {
        res.status(404).json({ error: 'Gudang tidak ditemukan.' });
        return;
      }
      if (
        palletNo.length < BLUEPRINT_LIMITS.PALLET_NO_MIN ||
        !BLUEPRINT_LIMITS.PALLET_NO_PATTERN.test(palletNo)
      ) {
        res.status(400).json({ error: 'Nomor pallet minimal 2 karakter alfanumerik.' });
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
      if (!BLUEPRINT_LIMITS.DATE_PATTERN.test(soDate)) {
        res.status(400).json({ error: 'Format tanggal SO tidak valid.' });
        return;
      }
      if (expDate && !BLUEPRINT_LIMITS.DATE_PATTERN.test(expDate)) {
        res.status(400).json({ error: 'Format tanggal expired tidak valid.' });
        return;
      }

      const parsed = parsePalletCoordinate(palletNo, warehouse.zones, warehouse.baysPerZone);
      const zone = zoneOverride || parsed.zone;
      const bay =
        bayOverrideRaw !== undefined && Number.isFinite(bayOverrideRaw)
          ? Math.max(0, Math.min(99, Math.round(bayOverrideRaw)))
          : parsed.bay;
      const palletDocId = makePalletDocId(warehouse.id, palletNo);

      const result = await upsertPalletAndAddSoRecord(
        {
          id: palletDocId,
          warehouseId: warehouse.id,
          palletNo,
          zone,
          bay,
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
          soDate,
          palletNo,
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

  app.patch('/api/pallets/:id/clear', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const palletId = asString(req.params.id, 128);
      if (!/^[a-zA-Z0-9_-]+$/.test(palletId)) {
        res.status(400).json({ error: 'ID pallet tidak valid.' });
        return;
      }
      const updated = await clearPalletById(palletId, req.user!.uid, req.user!.displayName);
      if (!updated) {
        res.status(404).json({ error: 'Pallet tidak ditemukan.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/so-records/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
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
  });

  app.post('/api/reset', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const scope = req.body?.scope === 'all' ? 'all' : 'transactions';
      await resetWmsData(scope);
      res.json({ ok: true, scope });
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err);
    res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
  });

  return app;
}
