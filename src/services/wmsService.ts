import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { makePalletDocId, normalizePalletCode, parsePalletCoordinate } from '../lib/palletUtils';
import {
  BLUEPRINT_LIMITS,
  type PalletSku,
  type SoRecord,
  type StockOpnameInput,
  type Warehouse,
} from '../types/wms';

export async function ensureUserProfile(user: User): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const displayName = (user.displayName || user.email?.split('@')[0] || 'Operator').slice(0, 100);
      const email = (user.email || 'operator@wms.local').slice(0, 150);
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        email,
        role: 'operator',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export function subscribeWarehouses(
  onData: (warehouses: Warehouse[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'warehouses'), where('isShared', '==', true), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const items: Warehouse[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<Warehouse, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => a.code.localeCompare(b.code));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'warehouses');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribePallets(
  onData: (pallets: PalletSku[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'pallets'), where('isShared', '==', true), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const items: PalletSku[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<PalletSku, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => a.palletNo.localeCompare(b.palletNo));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'pallets');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeSoRecords(
  onData: (records: SoRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'so_records'), where('isShared', '==', true), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const items: SoRecord[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<SoRecord, 'id'>),
        id: d.id,
      }));
      items.sort((a, b) => {
        const dateCmp = b.soDate.localeCompare(a.soDate);
        if (dateCmp !== 0) return dateCmp;
        const aTime = a.createdAt?.toMillis?.() ?? 0;
        const bTime = b.createdAt?.toMillis?.() ?? 0;
        return bTime - aTime;
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'so_records');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createWarehouse(
  input: {
    code: string;
    name: string;
    location: string;
    zones: string;
    baysPerZone: number;
  },
  user: User
): Promise<string> {
  const cleanCode = input.code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '-')
    .slice(0, BLUEPRINT_LIMITS.WAREHOUSE_CODE_MAX);
  const cleanName = input.name.trim().slice(0, BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX);
  const cleanLocation = input.location.trim().slice(0, BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX);
  const cleanZones = input.zones
    .split(',')
    .map((z) => z.trim().toUpperCase().replace(/[^A-Z]/g, ''))
    .filter(Boolean)
    .join(',')
    .slice(0, 40);
  const bays = Math.max(4, Math.min(16, Math.round(input.baysPerZone || 8)));

  if (!BLUEPRINT_LIMITS.WAREHOUSE_CODE_PATTERN.test(cleanCode) || cleanCode.length < 2) {
    throw new Error('Kode gudang harus berisi 2–24 huruf kapital/angka/tanda hubung.');
  }
  if (cleanName.length < 2 || cleanLocation.length < 2) {
    throw new Error('Nama dan lokasi gudang wajib diisi minimal 2 karakter.');
  }
  if (!BLUEPRINT_LIMITS.ZONES_PATTERN.test(cleanZones)) {
    throw new Error('Zona rak harus berupa huruf kapital dipisahkan koma (contoh: A,B,C,D).');
  }

  const whId = `wh_${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString(36)}`.slice(
    0,
    64
  );
  const whRef = doc(db, 'warehouses', whId);
  try {
    await setDoc(whRef, {
      id: whId,
      code: cleanCode,
      name: cleanName,
      location: cleanLocation,
      zones: cleanZones,
      baysPerZone: bays,
      isShared: true,
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return whId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `warehouses/${whId}`);
  }
}

export async function initializeStandardWarehouses(user: User): Promise<void> {
  const presets = [
    {
      id: 'wh_utama_cikarang',
      code: 'WH-A01',
      name: 'Gudang Utama Cikarang',
      location: 'Kawasan Industri Jababeka, Bekasi',
      zones: 'A,B,C,D',
      baysPerZone: 8,
    },
    {
      id: 'wh_distribusi_barat',
      code: 'WH-B02',
      name: 'Gudang Distribusi Barat',
      location: 'Pergudangan Daan Mogot, Jakarta Barat',
      zones: 'A,B,C',
      baysPerZone: 8,
    },
    {
      id: 'wh_cold_storage',
      code: 'WH-C03',
      name: 'Gudang Cold Storage',
      location: 'Pelabuhan Tanjung Priok, Jakarta Utara',
      zones: 'A,B',
      baysPerZone: 6,
    },
  ];

  const batch = writeBatch(db);
  for (const preset of presets) {
    const ref = doc(db, 'warehouses', preset.id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      batch.set(ref, {
        ...preset,
        isShared: true,
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'warehouses');
  }
}

export async function submitStockOpname(
  input: StockOpnameInput,
  warehouse: Warehouse,
  user: User
): Promise<{ palletDocId: string; recordId: string }> {
  const palletNo = normalizePalletCode(input.palletNo);
  const itemName = input.itemName.trim().slice(0, BLUEPRINT_LIMITS.ITEM_NAME_MAX);
  const unit = input.unit.trim().slice(0, BLUEPRINT_LIMITS.UNIT_MAX);
  const quantity = Number.isFinite(input.quantity) ? Math.max(0, Math.min(1000000, input.quantity)) : 1;
  const expDate = input.expDate.trim();
  const notes = input.notes.trim().slice(0, BLUEPRINT_LIMITS.NOTES_MAX);
  const soDate = input.soDate.trim();

  if (
    palletNo.length < BLUEPRINT_LIMITS.PALLET_NO_MIN ||
    !BLUEPRINT_LIMITS.PALLET_NO_PATTERN.test(palletNo)
  ) {
    throw new Error('Nomor pallet minimal 2 karakter (huruf, angka, atau tanda hubung).');
  }
  if (itemName.length < BLUEPRINT_LIMITS.ITEM_NAME_MIN) {
    throw new Error('Nama item wajib diisi.');
  }
  if (unit.length < BLUEPRINT_LIMITS.UNIT_MIN) {
    throw new Error('Satuan wajib diisi.');
  }
  if (!BLUEPRINT_LIMITS.DATE_PATTERN.test(soDate)) {
    throw new Error('Tanggal SO tidak valid.');
  }
  if (expDate && !BLUEPRINT_LIMITS.DATE_PATTERN.test(expDate)) {
    throw new Error('Format tanggal expired tidak valid.');
  }

  const parsedCoord = parsePalletCoordinate(palletNo, warehouse.zones, warehouse.baysPerZone);
  const zone = input.zoneOverride || parsedCoord.zone;
  const bay = input.bayOverride !== undefined ? input.bayOverride : parsedCoord.bay;
  const operatorName = (user.displayName || user.email?.split('@')[0] || 'Operator').slice(0, 100);

  const palletDocId = makePalletDocId(warehouse.id, palletNo);
  const palletRef = doc(db, 'pallets', palletDocId);
  const recordRef = doc(collection(db, 'so_records'));

  try {
    const existingPallet = await getDoc(palletRef);
    const batch = writeBatch(db);

    if (existingPallet.exists()) {
      batch.update(palletRef, {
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
        operatorName,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(palletRef, {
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
        operatorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(recordRef, {
      warehouseId: warehouse.id,
      warehouseName: warehouse.name.slice(0, 100),
      soDate,
      palletNo,
      itemName,
      unit,
      quantity,
      expDate,
      notes,
      isShared: warehouse.isShared,
      operatorUid: user.uid,
      operatorName,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return { palletDocId, recordId: recordRef.id };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pallets/${palletDocId}`);
  }
}

export async function clearPalletSlot(palletDocId: string, user: User): Promise<void> {
  const palletRef = doc(db, 'pallets', palletDocId);
  const operatorName = (user.displayName || user.email?.split('@')[0] || 'Operator').slice(0, 100);
  try {
    await updateDoc(palletRef, {
      status: 'cleared',
      quantity: 0,
      operatorUid: user.uid,
      operatorName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pallets/${palletDocId}`);
  }
}

export async function deleteSoRecord(recordId: string): Promise<void> {
  const recordRef = doc(db, 'so_records', recordId);
  try {
    await deleteDoc(recordRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `so_records/${recordId}`);
  }
}
