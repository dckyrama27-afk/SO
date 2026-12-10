import type { WarehouseZone, ZoneType } from '../types/wms.ts';

export const ZONE_TYPE_META: Record<
  ZoneType,
  {
    label: string;
    mode: 'pallet' | 'direct_item';
    storageLabel: string;
    defaultPrefix: string;
  }
> = {
  racking: {
    label: 'Racking',
    mode: 'pallet',
    storageLabel: 'Pallet → Item (Tak Terbatas)',
    defaultPrefix: 'RCK',
  },
  kontainer: {
    label: 'Kontainer',
    mode: 'pallet',
    storageLabel: 'Pallet → Item (Tak Terbatas)',
    defaultPrefix: 'KNT',
  },
  freezer: {
    label: 'Freezer',
    mode: 'direct_item',
    storageLabel: 'Langsung Item',
    defaultPrefix: 'FRZ',
  },
  chiller: {
    label: 'Chiller',
    mode: 'direct_item',
    storageLabel: 'Langsung Item',
    defaultPrefix: 'CHL',
  },
  cold_storage: {
    label: 'Cold Storage',
    mode: 'pallet',
    storageLabel: 'Pallet → Item (Tak Terbatas)',
    defaultPrefix: 'CST',
  },
};

export function isPalletZoneType(type: ZoneType): boolean {
  return ZONE_TYPE_META[type].mode === 'pallet';
}

export function getRoleLabel(role: 'spv' | 'leader' | 'staff'): string {
  if (role === 'spv') return 'SPV';
  if (role === 'leader') return 'Leader';
  return 'Staff';
}

export function getTodayLocalDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getMonthStartLocalDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

export function normalizePalletCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-').slice(0, 48);
}

export function makePalletDocId(warehouseId: string, palletNo: string, soDate?: string): string {
  const safeWh = warehouseId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 36);
  const safePallet = normalizePalletCode(palletNo).replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDate = soDate && /^\d{4}-\d{2}-\d{2}$/.test(soDate) ? `${soDate}__` : '';
  return `${safeWh}__${safeDate}${safePallet}`.slice(0, 128);
}

export function makeDirectItemDocId(
  warehouseId: string,
  zoneId: string,
  itemName: string,
  unit: string,
  soDate?: string
): string {
  const safeWh = warehouseId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  const safeZone = zoneId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  const safeDate = soDate && /^\d{4}-\d{2}-\d{2}$/.test(soDate) ? `${soDate}__` : '';
  const rawSlug = `${itemName.trim().toLowerCase()}_${unit.trim().toLowerCase()}`
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return `dir_${safeWh}__${safeDate}${safeZone}__${rawSlug || 'item'}`.slice(0, 128);
}

export function parseZonesList(zonesStr: string): string[] {
  return zonesStr
    .split(',')
    .map((z) => z.trim().toUpperCase())
    .filter((z) => /^[A-Z]+$/.test(z));
}

export function parsePalletCoordinate(
  palletNo: string,
  zonesStr: string,
  baysPerZone: number
): { zone: string; bay: number } {
  const normalized = palletNo.trim().toUpperCase();
  const zones = parseZonesList(zonesStr);

  const match = normalized.match(/(?:^|[-_])([A-Z])[-_]?(\d{1,2})(?:$|[-_])/);
  if (match) {
    const candidateZone = match[1];
    const candidateBay = Number(match[2]);
    if (zones.includes(candidateZone) && candidateBay >= 1 && candidateBay <= baysPerZone) {
      return { zone: candidateZone, bay: candidateBay };
    }
  }

  return { zone: 'Overflow', bay: 0 };
}

export function matchZoneForPalletCode(
  palletNo: string,
  customZones: WarehouseZone[]
): WarehouseZone | null {
  const clean = palletNo.trim().toUpperCase();
  for (const z of customZones) {
    if (!isPalletZoneType(z.type)) continue;
    const code = z.code.trim().toUpperCase();
    if (code && (clean.startsWith(`${code}-`) || clean.startsWith(`${code}_`))) {
      return z;
    }
  }
  return null;
}

export function formatSlotCode(zone: string, bay: number): string {
  if (!zone || zone === 'Overflow') return 'Area Umum';
  if (bay <= 0) return zone;
  return `${zone} · ${String(bay).padStart(2, '0')}`;
}

export interface ExpiryEvaluation {
  status: 'none' | 'ok' | 'soon' | 'expired';
  label: string;
  daysLeft: number | null;
}

export function evaluateExpiry(expDate: string, referenceDateStr?: string): ExpiryEvaluation {
  if (!expDate) {
    return { status: 'none', label: 'Tanpa Exp', daysLeft: null };
  }

  const refStr = referenceDateStr || getTodayLocalDate();
  const expTime = new Date(`${expDate}T00:00:00`).getTime();
  const refTime = new Date(`${refStr}T00:00:00`).getTime();
  if (Number.isNaN(expTime) || Number.isNaN(refTime)) {
    return { status: 'none', label: 'Tanpa Exp', daysLeft: null };
  }

  const daysLeft = Math.round((expTime - refTime) / (1000 * 60 * 60 * 24));
  if (daysLeft < 0) {
    return { status: 'expired', label: 'Expired', daysLeft };
  }
  if (daysLeft <= 30) {
    return { status: 'soon', label: `Exp ${daysLeft}h`, daysLeft };
  }
  return { status: 'ok', label: 'Aman', daysLeft };
}

export function formatTimestampId(ts?: string | null): string {
  if (!ts) return '-';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });
}
