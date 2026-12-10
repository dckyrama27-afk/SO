import type {
  MasterItem,
  MasterPallet,
  MasterUnit,
  PalletSku,
  PicOptionInfo,
  SoRecord,
  StockOpnameInput,
  UserProfile,
  UserRole,
  Warehouse,
  WarehouseZone,
  ZoneType,
} from '../types/wms';

let inMemoryToken = '';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function setAuthToken(token: string) {
  inMemoryToken = token;
}

export function getAuthToken(): string {
  return inMemoryToken;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'PalletGrid');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ApiError(payload.error || `Permintaan gagal (${response.status}).`, response.status);
  }
  return payload;
}

export async function fetchPicOptions(): Promise<{
  pics: PicOptionInfo[];
  hasWarehouses: boolean;
}> {
  return apiRequest('/api/auth/pic-options');
}

export async function restoreSession(): Promise<UserProfile | null> {
  try {
    const data = await apiRequest<{ user: UserProfile }>('/api/auth/me');
    return data.user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function loginWithRole(
  role: UserRole,
  picName: string
): Promise<{ user: UserProfile; token: string }> {
  const data = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/pic', {
    method: 'POST',
    body: JSON.stringify({ role, picName }),
  });
  setAuthToken(data.token);
  return data;
}

export async function logoutOperator(): Promise<void> {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken('');
  }
}

export async function releaseStaffSession(staffUid: string): Promise<void> {
  await apiRequest(`/api/sessions/staff/${encodeURIComponent(staffUid)}`, {
    method: 'DELETE',
  });
}

export interface WmsStateResponse {
  warehouses: Warehouse[];
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  pallets: PalletSku[];
  soRecords: SoRecord[];
}

export async function fetchWmsState(): Promise<WmsStateResponse> {
  return apiRequest('/api/state');
}

export async function createWarehouse(input: {
  code?: string;
  name: string;
  location: string;
  zones?: string;
  baysPerZone?: number;
  customZones?: WarehouseZone[];
  pics: string[];
}): Promise<Warehouse> {
  const data = await apiRequest<{ warehouse: Warehouse }>('/api/warehouses', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.warehouse;
}

export async function updateWarehouse(
  warehouseId: string,
  updates: {
    name?: string;
    location?: string;
    zones?: string;
    baysPerZone?: number;
    customZones?: WarehouseZone[];
    pics?: string[];
  }
): Promise<Warehouse> {
  const data = await apiRequest<{ warehouse: Warehouse }>(
    `/api/warehouses/${encodeURIComponent(warehouseId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }
  );
  return data.warehouse;
}

export async function addWarehouseZone(
  warehouseId: string,
  input: {
    name: string;
    type: ZoneType;
    code?: string;
    temperature?: string;
  }
): Promise<{ warehouse: Warehouse; zone: WarehouseZone }> {
  return apiRequest(`/api/warehouses/${encodeURIComponent(warehouseId)}/zones`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteWarehouseZone(
  warehouseId: string,
  zoneId: string
): Promise<Warehouse> {
  const data = await apiRequest<{ warehouse: Warehouse }>(
    `/api/warehouses/${encodeURIComponent(warehouseId)}/zones/${encodeURIComponent(zoneId)}`,
    { method: 'DELETE' }
  );
  return data.warehouse;
}

export async function deleteWarehouse(warehouseId: string): Promise<void> {
  await apiRequest(`/api/warehouses/${encodeURIComponent(warehouseId)}`, {
    method: 'DELETE',
  });
}

export async function createMasterItem(name: string, defaultUnit: string): Promise<MasterItem> {
  const data = await apiRequest<{ item: MasterItem }>('/api/master-items', {
    method: 'POST',
    body: JSON.stringify({ name, defaultUnit }),
  });
  return data.item;
}

export async function deleteMasterItem(id: string): Promise<void> {
  await apiRequest(`/api/master-items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function createMasterUnit(name: string): Promise<MasterUnit> {
  const data = await apiRequest<{ unit: MasterUnit }>('/api/master-units', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  return data.unit;
}

export async function deleteMasterUnit(id: string): Promise<void> {
  await apiRequest(`/api/master-units/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function createMasterPallets(input: {
  warehouseId: string;
  zoneId?: string;
  palletNo?: string;
  palletNos?: string[];
}): Promise<MasterPallet[]> {
  const data = await apiRequest<{ pallets: MasterPallet[] }>('/api/master-pallets', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.pallets;
}

export async function deleteMasterPallet(id: string): Promise<void> {
  await apiRequest(`/api/master-pallets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function submitStockOpname(
  input: StockOpnameInput
): Promise<{ pallet: PalletSku; record: SoRecord }> {
  return apiRequest('/api/so-records', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function clearPalletSlot(palletDocId: string): Promise<void> {
  await apiRequest(`/api/pallets/${encodeURIComponent(palletDocId)}/clear`, {
    method: 'PATCH',
  });
}

export async function deleteSoRecord(recordId: string): Promise<void> {
  await apiRequest(`/api/so-records/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
  });
}

export async function resetWmsData(scope: 'transactions' | 'all'): Promise<void> {
  await apiRequest('/api/reset', {
    method: 'POST',
    body: JSON.stringify({ scope }),
  });
}
