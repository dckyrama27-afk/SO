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

export function makePalletDocId(warehouseId: string, palletNo: string): string {
  const safeWh = warehouseId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  const safePallet = normalizePalletCode(palletNo).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safeWh}__${safePallet}`.slice(0, 128);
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

  // Match patterns like PLT-A01, A01, A-01, RACK-B-06, WH1-C04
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

export function formatSlotCode(zone: string, bay: number): string {
  if (zone === 'Overflow' || bay <= 0) return 'Overflow';
  return `${zone}${String(bay).padStart(2, '0')}`;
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

export function formatTimestampId(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '-';
  const d = ts.toDate();
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });
}
