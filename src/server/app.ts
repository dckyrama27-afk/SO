import express, { type NextFunction, type Request, type Response } from 'express';
import { makePalletDocId, normalizePalletCode, parsePalletCoordinate } from '../lib/palletUtils.ts';
import { BLUEPRINT_LIMITS, type UserProfile } from '../types/wms.ts';
import {
  authenticateUserByPassword,
  clearPalletById,
  createSessionToken,
  createUserAccount,
  deleteSoRecordIfAuthorized,
  ensureEnvSupervisorUser,
  getAuthStatus,
  getStorageMode,
  getWarehouseById,
  insertWarehouse,
  listWmsState,
  revokeSessionToken,
  safeCompareSecret,
  seedStandardWarehouses,
  upsertPalletAndAddSoRecord,
  verifySessionToken,
} from './store.ts';

interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

function asString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

const SESSION_COOKIE_NAME = 'pg_session';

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
  const maxAge = 7 * 24 * 60 * 60;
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
      res.status(401).json({ error: 'Sesi berakhir atau tidak valid. Silakan masuk kembali.' });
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

  app.get('/api/auth/status', async (_req, res, next) => {
    try {
      const status = await getAuthStatus();
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  // One-time first-run supervisor setup when no users exist and no ADMIN_PASSCODE is set
  app.post('/api/auth/bootstrap', async (req, res, next) => {
    try {
      const status = await getAuthStatus();
      if (status.hasUsers || status.hasAdminPasscode) {
        res.status(403).json({
          error: 'Konfigurasi admin awal sudah terkunci. Silakan masuk menggunakan akun terdaftar.',
        });
        return;
      }

      const displayName = asString(req.body?.displayName, 100);
      const email = asString(req.body?.email, 150).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (displayName.length < 2) {
        res.status(400).json({ error: 'Nama lengkap minimal 2 karakter.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Format email tidak valid.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Kata sandi harus 6–128 karakter.' });
        return;
      }

      const user = await createUserAccount({
        displayName,
        email,
        password,
        role: 'supervisor',
      });
      const token = await createSessionToken(user.uid);
      setSessionCookie(req, res, token);
      res.status(201).json({ user, token });
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
        res.status(409).json({ error: 'Email sudah terdaftar.' });
        return;
      }
      next(err);
    }
  });

  app.post('/api/auth/register', async (req, res, next) => {
    try {
      const displayName = asString(req.body?.displayName, 100);
      const email = asString(req.body?.email, 150).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (displayName.length < 2) {
        res.status(400).json({ error: 'Nama lengkap minimal 2 karakter.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Format email tidak valid.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Kata sandi harus 6–128 karakter.' });
        return;
      }

      const user = await createUserAccount({
        displayName,
        email,
        password,
        role: 'operator',
      });
      const token = await createSessionToken(user.uid);
      setSessionCookie(req, res, token);
      res.status(201).json({ user, token });
    } catch (err) {
      if (err instanceof Error && (err.message === 'EMAIL_EXISTS' || err.message.includes('unique'))) {
        res.status(409).json({ error: 'Email sudah terdaftar. Silakan masuk.' });
        return;
      }
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      const envPasscode = process.env.ADMIN_PASSCODE?.trim() || '';

      if (passcode && envPasscode) {
        if (!safeCompareSecret(passcode, envPasscode)) {
          res.status(401).json({ error: 'Passcode supervisor tidak sesuai.' });
          return;
        }
        const user = await ensureEnvSupervisorUser();
        const token = await createSessionToken(user.uid);
        setSessionCookie(req, res, token);
        res.json({ user, token });
        return;
      }

      const email = asString(req.body?.email, 150).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!email || !password) {
        res.status(400).json({ error: 'Email dan kata sandi wajib diisi.' });
        return;
      }

      const user = await authenticateUserByPassword(email, password);
      if (!user) {
        res.status(401).json({ error: 'Email atau kata sandi salah.' });
        return;
      }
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

  app.post('/api/warehouses', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.user!;
      const rawCode = asString(req.body?.code, BLUEPRINT_LIMITS.WAREHOUSE_CODE_MAX)
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '-');
      const name = asString(req.body?.name, BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX);
      const location = asString(req.body?.location, BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX);
      const rawZones = asString(req.body?.zones, 40)
        .split(',')
        .map((z) => z.trim().toUpperCase().replace(/[^A-Z]/g, ''))
        .filter(Boolean)
        .join(',');
      const baysRaw = Number(req.body?.baysPerZone);
      const baysPerZone = Number.isFinite(baysRaw) ? Math.max(4, Math.min(16, Math.round(baysRaw))) : 8;

      if (!BLUEPRINT_LIMITS.WAREHOUSE_CODE_PATTERN.test(rawCode) || rawCode.length < 2) {
        res.status(400).json({ error: 'Kode gudang harus berisi 2–24 huruf kapital/angka/tanda hubung.' });
        return;
      }
      if (name.length < 2 || location.length < 2) {
        res.status(400).json({ error: 'Nama dan lokasi gudang minimal 2 karakter.' });
        return;
      }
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
        isShared: true,
        ownerId: user.uid,
      });
      res.status(201).json({ warehouse });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/warehouses/seed-standard',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        await seedStandardWarehouses(req.user!.uid);
        const state = await listWmsState();
        res.json({ warehouses: state.warehouses });
      } catch (err) {
        next(err);
      }
    }
  );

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
      const status = await deleteSoRecordIfAuthorized(
        recordId,
        req.user!.uid,
        req.user!.role === 'supervisor'
      );
      if (status === 'not_found') {
        res.status(404).json({ error: 'Data riwayat tidak ditemukan.' });
        return;
      }
      if (status === 'forbidden') {
        res.status(403).json({ error: 'Anda hanya dapat menghapus entri milik sendiri.' });
        return;
      }
      res.json({ ok: true });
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
