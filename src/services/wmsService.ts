import type {
  PalletSku,
  SoRecord,
  StockOpnameInput,
  UserProfile,
  Warehouse,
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

export async function fetchAuthStatus(): Promise<{
  hasUsers: boolean;
  hasAdminPasscode: boolean;
}> {
  return apiRequest('/api/auth/status');
}

export async function bootstrapAdminAccount(input: {
  displayName: string;
  email: string;
  password: string;
}): Promise<{ user: UserProfile; token: string }> {
  const data = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/bootstrap', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setAuthToken(data.token);
  return data;
}

export async function registerOperator(input: {
  displayName: string;
  email: string;
  password: string;
}): Promise<{ user: UserProfile; token: string }> {
  const data = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setAuthToken(data.token);
  return data;
}

export async function loginOperator(input: {
  email?: string;
  password?: string;
  passcode?: string;
}): Promise<{ user: UserProfile; token: string }> {
  const data = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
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

export async function fetchWmsState(): Promise<{
  warehouses: Warehouse[];
  pallets: PalletSku[];
  soRecords: SoRecord[];
}> {
  return apiRequest('/api/state');
}

export async function createWarehouse(input: {
  code: string;
  name: string;
  location: string;
  zones: string;
  baysPerZone: number;
}): Promise<string> {
  const data = await apiRequest<{ warehouse: Warehouse }>('/api/warehouses', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.warehouse.id;
}

export async function initializeStandardWarehouses(): Promise<Warehouse[]> {
  const data = await apiRequest<{ warehouses: Warehouse[] }>('/api/warehouses/seed-standard', {
    method: 'POST',
  });
  return data.warehouses;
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
