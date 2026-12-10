export const BLUEPRINT_LIMITS = {
  PIC_NAME_MIN: 2,
  PIC_NAME_MAX: 80,
  PALLET_NO_MIN: 2,
  PALLET_NO_MAX: 48,
  PALLET_NO_PATTERN: /^[A-Za-z0-9_-]+$/,
  ITEM_NAME_MIN: 1,
  ITEM_NAME_MAX: 120,
  UNIT_MIN: 1,
  UNIT_MAX: 32,
  NOTES_MAX: 240,
  WAREHOUSE_CODE_MIN: 2,
  WAREHOUSE_CODE_MAX: 24,
  WAREHOUSE_CODE_PATTERN: /^[A-Z0-9-]+$/,
  WAREHOUSE_NAME_MIN: 2,
  WAREHOUSE_NAME_MAX: 100,
  WAREHOUSE_LOCATION_MIN: 0,
  WAREHOUSE_LOCATION_MAX: 120,
  ZONES_PATTERN: /^[A-Z,]+$/,
  DATE_PATTERN: /^\d{4}-\d{2}-\d{2}$/,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  role: 'pic';
  createdAt?: string;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  location: string;
  zones: string;
  baysPerZone: number;
  pics: string[];
  isShared: boolean;
  ownerId: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MasterItem {
  id: string;
  name: string;
  defaultUnit: string;
  createdAt?: string;
}

export interface MasterUnit {
  id: string;
  name: string;
  createdAt?: string;
}

export interface MasterPallet {
  id: string;
  warehouseId: string;
  palletNo: string;
  zone: string;
  bay: number;
  createdAt?: string;
}

export interface PalletSku {
  id: string;
  warehouseId: string;
  palletNo: string;
  zone: string;
  bay: number;
  itemName: string;
  unit: string;
  quantity: number;
  expDate: string;
  lastSoDate: string;
  status: 'occupied' | 'cleared';
  isShared: boolean;
  operatorUid: string;
  operatorName: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SoRecord {
  id: string;
  warehouseId: string;
  warehouseName: string;
  soDate: string;
  palletNo: string;
  itemName: string;
  unit: string;
  quantity: number;
  expDate: string;
  notes: string;
  isShared: boolean;
  operatorUid: string;
  operatorName: string;
  createdAt?: string;
}

export interface StockOpnameInput {
  warehouseId: string;
  soDate: string;
  palletNo: string;
  itemName: string;
  unit: string;
  quantity: number;
  expDate: string;
  notes: string;
  zoneOverride?: string;
  bayOverride?: number;
}

export type AppView = 'so-input' | 'sku-map' | 'history' | 'excel-report' | 'master-data';
