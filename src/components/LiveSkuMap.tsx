import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Calendar,
  Camera,
  Eraser,
  MapPin,
  Pencil,
  Plus,
  ScanBarcode,
  Search,
  Trash2,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import {
  ZONE_TYPE_META,
  evaluateExpiry,
  formatTimestampId,
  getTodayLocalDate,
  isPalletZoneType,
  matchZoneForPalletCode,
  normalizePalletCode,
} from '../lib/palletUtils';
import {
  addWarehouseZone,
  clearPalletSlot,
  deleteWarehouseZone,
  transferPallet,
  updatePalletSlot,
} from '../services/wmsService';
import type {
  MasterItem,
  MasterPallet,
  MasterUnit,
  PalletSku,
  UserProfile,
  Warehouse,
  WarehouseZone,
  ZoneType,
} from '../types/wms';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import type { ScanPrefillTarget } from './StockOpnameWorkspace';

interface LiveSkuMapProps {
  user: UserProfile;
  warehouses: Warehouse[];
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  pallets: PalletSku[];
  onStartScan: (target: ScanPrefillTarget) => void;
  onDataMutated: () => Promise<void>;
}

type MapFilter = 'all' | 'occupied' | 'empty' | 'expiring';

const ALL_ZONE_TYPES: ZoneType[] = ['racking', 'kontainer', 'freezer', 'chiller', 'cold_storage'];
const FALLBACK_UNITS = ['Karton', 'Box', 'Pcs', 'Sak', 'Drum', 'Kg', 'Liter', 'Pallet'];

interface MapCardEntry {
  key: string;
  zoneId: string;
  zoneName: string;
  zoneType: ZoneType;
  entryMode: 'pallet' | 'direct_item';
  palletNo: string;
  sku: PalletSku | null;
}

export function LiveSkuMap({
  user,
  warehouses,
  masterItems,
  masterUnits,
  masterPallets,
  selectedWarehouseId,
  onSelectWarehouse,
  pallets,
  onStartScan,
  onDataMutated,
}: LiveSkuMapProps) {
  const todayDate = getTodayLocalDate();
  const canManageSlots = user.role === 'spv' || user.role === 'leader';

  const [selectedMapDate, setSelectedMapDate] = useState<string>(todayDate);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<MapFilter>('all');
  const [selectedCardKey, setSelectedCardKey] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);

  // Inspector sub-modes: view | edit | transfer
  const [inspectorMode, setInspectorMode] = useState<'view' | 'edit' | 'transfer'>('view');
  const [inspectorFeedback, setInspectorFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Edit slot state (SPV & Leader)
  const [editItemName, setEditItemName] = useState('');
  const [editQty, setEditQty] = useState('1');
  const [editUnit, setEditUnit] = useState('');
  const [editExpDate, setEditExpDate] = useState('');
  const [editLastSoDate, setEditLastSoDate] = useState(todayDate);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Transfer / Geser pallet state (SPV & Leader)
  const [transferTargetPallet, setTransferTargetPallet] = useState('');
  const [transferNotes, setTransferNotes] = useState('');
  const [isTransferScannerOpen, setIsTransferScannerOpen] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);

  // SPV-only inline add custom zone state
  const [showAddZone, setShowAddZone] = useState(false);
  const [newZoneType, setNewZoneType] = useState<ZoneType>('racking');
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneTemp, setNewZoneTemp] = useState('');
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [isAddingZone, setIsAddingZone] = useState(false);

  const unitOptions = useMemo(() => {
    if (masterUnits.length > 0) return masterUnits.map((u) => u.name);
    return FALLBACK_UNITS;
  }, [masterUnits]);

  const activeWarehouse = useMemo(
    () => warehouses.find((w) => w.id === selectedWarehouseId) || warehouses[0] || null,
    [warehouses, selectedWarehouseId]
  );

  // Every date has its own independent SKU Map
  const displayedSkus: PalletSku[] = useMemo(() => {
    if (!activeWarehouse) return [];
    return pallets.filter(
      (p) =>
        p.warehouseId === activeWarehouse.id &&
        p.status === 'occupied' &&
        p.lastSoDate === selectedMapDate
    );
  }, [pallets, activeWarehouse, selectedMapDate]);

  const warehouseMasterPallets = useMemo(() => {
    if (!activeWarehouse) return [];
    return masterPallets.filter((mp) => mp.warehouseId === activeWarehouse.id);
  }, [masterPallets, activeWarehouse]);

  const occupiedCodeSetForDate = useMemo(() => {
    const s = new Set<string>();
    for (const p of displayedSkus) {
      if (p.entryMode === 'pallet' && p.palletNo) {
        s.add(p.palletNo.toUpperCase());
      }
    }
    return s;
  }, [displayedSkus]);

  const emptyMasterPalletsForTransfer = useMemo(() => {
    return warehouseMasterPallets.filter(
      (mp) => !occupiedCodeSetForDate.has(mp.palletNo.toUpperCase())
    );
  }, [warehouseMasterPallets, occupiedCodeSetForDate]);

  const { zoneSections, unzonedEntries, allEntriesMap, stats } = useMemo(() => {
    if (!activeWarehouse) {
      return {
        zoneSections: [] as { zone: WarehouseZone; entries: MapCardEntry[] }[],
        unzonedEntries: [] as MapCardEntry[],
        allEntriesMap: new Map<string, MapCardEntry>(),
        stats: { totalZones: 0, occupiedCount: 0, emptyPalletCount: 0, expAlertCount: 0 },
      };
    }

    const customZones = activeWarehouse.customZones || [];
    const zoneIds = new Set(customZones.map((z) => z.id));
    const entryMap = new Map<string, MapCardEntry>();
    const occupiedPalletCodes = new Set<string>();

    let occupiedCount = 0;
    let emptyPalletCount = 0;
    let expAlertCount = 0;

    const sections: { zone: WarehouseZone; entries: MapCardEntry[] }[] = customZones.map((zone) => {
      const entries: MapCardEntry[] = [];
      const isPalletMode = isPalletZoneType(zone.type);

      const zoneSkus = displayedSkus.filter((p) => p.zoneId === zone.id);
      for (const sku of zoneSkus) {
        occupiedCount += 1;
        if (sku.palletNo) occupiedPalletCodes.add(sku.palletNo.toUpperCase());
        const exp = evaluateExpiry(sku.expDate, selectedMapDate);
        if (exp.status === 'soon' || exp.status === 'expired') {
          expAlertCount += 1;
        }
        const entry: MapCardEntry = {
          key: `sku-${sku.id}`,
          zoneId: zone.id,
          zoneName: zone.name,
          zoneType: zone.type,
          entryMode: sku.entryMode,
          palletNo: sku.palletNo,
          sku,
        };
        entries.push(entry);
        entryMap.set(entry.key, entry);
      }

      if (isPalletMode) {
        const zoneMasters = warehouseMasterPallets.filter((mp) => mp.zoneId === zone.id);
        for (const mp of zoneMasters) {
          if (!occupiedPalletCodes.has(mp.palletNo.toUpperCase())) {
            emptyPalletCount += 1;
            const entry: MapCardEntry = {
              key: `mp-${mp.id}`,
              zoneId: zone.id,
              zoneName: zone.name,
              zoneType: zone.type,
              entryMode: 'pallet',
              palletNo: mp.palletNo,
              sku: null,
            };
            entries.push(entry);
            entryMap.set(entry.key, entry);
          }
        }
      }

      return { zone, entries };
    });

    const fallbackEntries: MapCardEntry[] = [];
    for (const sku of displayedSkus) {
      if (!sku.zoneId || !zoneIds.has(sku.zoneId)) {
        occupiedCount += 1;
        if (sku.palletNo) occupiedPalletCodes.add(sku.palletNo.toUpperCase());
        const exp = evaluateExpiry(sku.expDate, selectedMapDate);
        if (exp.status === 'soon' || exp.status === 'expired') {
          expAlertCount += 1;
        }
        const entry: MapCardEntry = {
          key: `sku-${sku.id}`,
          zoneId: sku.zoneId || '',
          zoneName: sku.zoneName || 'Area Umum',
          zoneType: sku.zoneType || 'racking',
          entryMode: sku.entryMode,
          palletNo: sku.palletNo,
          sku,
        };
        fallbackEntries.push(entry);
        entryMap.set(entry.key, entry);
      }
    }

    for (const mp of warehouseMasterPallets) {
      if ((!mp.zoneId || !zoneIds.has(mp.zoneId)) && !occupiedPalletCodes.has(mp.palletNo.toUpperCase())) {
        emptyPalletCount += 1;
        const entry: MapCardEntry = {
          key: `mp-${mp.id}`,
          zoneId: '',
          zoneName: 'Area Umum',
          zoneType: 'racking',
          entryMode: 'pallet',
          palletNo: mp.palletNo,
          sku: null,
        };
        fallbackEntries.push(entry);
        entryMap.set(entry.key, entry);
      }
    }

    return {
      zoneSections: sections,
      unzonedEntries: fallbackEntries,
      allEntriesMap: entryMap,
      stats: {
        totalZones: customZones.length,
        occupiedCount,
        emptyPalletCount,
        expAlertCount,
      },
    };
  }, [activeWarehouse, displayedSkus, warehouseMasterPallets, selectedMapDate]);

  const matchesFilter = (entry: MapCardEntry): boolean => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = [
        entry.zoneName,
        entry.palletNo,
        entry.sku?.itemName || '',
        entry.sku?.operatorName || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (statusFilter === 'occupied') return Boolean(entry.sku);
    if (statusFilter === 'empty') return !entry.sku;
    if (statusFilter === 'expiring') {
      if (!entry.sku) return false;
      const exp = evaluateExpiry(entry.sku.expDate, selectedMapDate);
      return exp.status === 'soon' || exp.status === 'expired';
    }
    return true;
  };

  const selectedEntry = selectedCardKey ? allEntriesMap.get(selectedCardKey) || null : null;

  const normalizedTransferTarget = useMemo(
    () => normalizePalletCode(transferTargetPallet),
    [transferTargetPallet]
  );

  const transferTargetConflict = useMemo(() => {
    if (!normalizedTransferTarget) return null;
    return (
      displayedSkus.find(
        (p) => p.entryMode === 'pallet' && p.palletNo.toUpperCase() === normalizedTransferTarget
      ) || null
    );
  }, [normalizedTransferTarget, displayedSkus]);

  const resolvedTransferTargetZone = useMemo(() => {
    if (!activeWarehouse || !normalizedTransferTarget) return 'Otomatis';
    const zones = activeWarehouse.customZones || [];
    const mp = warehouseMasterPallets.find(
      (m) => m.palletNo.toUpperCase() === normalizedTransferTarget
    );
    if (mp) {
      const zn =
        (mp.zoneId && zones.find((z) => z.id === mp.zoneId)) ||
        (mp.zone && mp.zone !== 'Overflow'
          ? zones.find((z) => z.name.toLowerCase() === mp.zone.toLowerCase())
          : null);
      if (zn) return zn.name;
      if (mp.zone && mp.zone !== 'Overflow') return mp.zone;
    }
    const byCode = matchZoneForPalletCode(normalizedTransferTarget, zones);
    if (byCode) return byCode.name;
    return 'Area Umum';
  }, [activeWarehouse, normalizedTransferTarget, warehouseMasterPallets]);

  const selectCard = (key: string) => {
    setSelectedCardKey(key);
    setInspectorMode('view');
    setInspectorFeedback(null);
  };

  const openEditInspector = (sku: PalletSku) => {
    setInspectorMode('edit');
    setInspectorFeedback(null);
    setEditItemName(sku.itemName);
    setEditQty(String(sku.quantity));
    setEditUnit(sku.unit);
    setEditExpDate(sku.expDate || '');
    setEditLastSoDate(sku.lastSoDate <= todayDate ? sku.lastSoDate : todayDate);
  };

  const openTransferInspector = () => {
    setInspectorMode('transfer');
    setInspectorFeedback(null);
    setTransferTargetPallet('');
    setTransferNotes('');
  };

  const handleSaveSlotEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEntry?.sku) return;
    if (editLastSoDate > todayDate) {
      setInspectorFeedback({
        type: 'error',
        message: 'Tanggal tidak boleh melebihi hari ini.',
      });
      return;
    }
    setIsSavingEdit(true);
    setInspectorFeedback(null);
    try {
      const parsedQty = Number(editQty);
      await updatePalletSlot(selectedEntry.sku.id, {
        itemName: editItemName.trim(),
        unit: editUnit.trim(),
        quantity: Number.isFinite(parsedQty) ? parsedQty : 1,
        expDate: editExpDate,
        lastSoDate: editLastSoDate,
      });
      await onDataMutated();
      setInspectorMode('view');
      setInspectorFeedback({ type: 'success', message: 'Slot diperbarui.' });
    } catch (err) {
      setInspectorFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal memperbarui slot.',
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWarehouse || !selectedEntry?.sku) return;
    if (!normalizedTransferTarget) {
      setInspectorFeedback({ type: 'error', message: 'Masukkan No. Pallet tujuan.' });
      return;
    }
    if (normalizedTransferTarget === selectedEntry.sku.palletNo.toUpperCase()) {
      setInspectorFeedback({
        type: 'error',
        message: 'Pallet tujuan harus berbeda.',
      });
      return;
    }
    if (transferTargetConflict) {
      setInspectorFeedback({
        type: 'error',
        message: `Pallet ${normalizedTransferTarget} pada ${selectedMapDate} sudah terisi.`,
      });
      return;
    }

    setIsTransferring(true);
    setInspectorFeedback(null);
    try {
      const res = await transferPallet({
        warehouseId: activeWarehouse.id,
        sourcePalletId: selectedEntry.sku.id,
        targetPalletNo: normalizedTransferTarget,
        soDate: selectedMapDate,
        notes: transferNotes.trim(),
      });
      await onDataMutated();
      setInspectorMode('view');
      setSelectedCardKey(`sku-${res.pallet.id}`);
      setInspectorFeedback({
        type: 'success',
        message: `Digeser ke ${res.pallet.palletNo}.`,
      });
    } catch (err) {
      setInspectorFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menggeser pallet.',
      });
    } finally {
      setIsTransferring(false);
    }
  };

  const handleClearSlot = async (palletDocId: string) => {
    setIsClearing(true);
    try {
      await clearPalletSlot(palletDocId);
      await onDataMutated();
      setSelectedCardKey(null);
    } finally {
      setIsClearing(false);
    }
  };

  const handleAddCustomZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWarehouse) return;
    setZoneError(null);
    setIsAddingZone(true);
    try {
      await addWarehouseZone(activeWarehouse.id, {
        name: newZoneName.trim(),
        type: newZoneType,
        temperature: newZoneTemp.trim(),
      });
      await onDataMutated();
      setNewZoneName('');
      setNewZoneTemp('');
      setShowAddZone(false);
    } catch (err) {
      setZoneError(err instanceof Error ? err.message : 'Gagal menambah zona.');
    } finally {
      setIsAddingZone(false);
    }
  };

  const handleRemoveZone = async (zoneId: string) => {
    if (!activeWarehouse) return;
    await deleteWarehouseZone(activeWarehouse.id, zoneId);
    await onDataMutated();
  };

  if (!activeWarehouse) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        Belum ada gudang tersedia.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Control Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-3">
            <label htmlFor="map-warehouse" className="block text-xs font-medium text-slate-600 mb-1.5">
              Gudang
            </label>
            <div className="relative">
              <WarehouseIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="map-warehouse"
                value={activeWarehouse.id}
                onChange={(e) => {
                  onSelectWarehouse(e.target.value);
                  setSelectedCardKey(null);
                  setInspectorMode('view');
                }}
                className="w-full h-10 pl-9 pr-3 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="map-date" className="block text-xs font-medium text-slate-600 mb-1.5">
              Tanggal Peta SKU
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="map-date"
                type="date"
                max={todayDate}
                value={selectedMapDate}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!next) return;
                  setSelectedMapDate(next > todayDate ? todayDate : next);
                  setSelectedCardKey(null);
                  setInspectorMode('view');
                }}
                className="w-full h-10 pl-9 pr-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="map-search" className="block text-xs font-medium text-slate-600 mb-1.5">
              Cari
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="map-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Pallet / Item / Zona"
                className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <span className="block text-xs font-medium text-slate-600 mb-1.5">Status</span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'occupied', label: 'Terisi' },
                  { id: 'empty', label: 'Kosong' },
                  { id: 'expiring', label: 'Exp' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Minimalist KPI Strip + SPV Add Zone */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-3 border-t border-slate-100 items-center">
          <div>
            <p className="text-xs text-slate-500">Zona</p>
            <p className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
              {stats.totalZones}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Terisi ({selectedMapDate})</p>
            <p className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-emerald-700">
              {stats.occupiedCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Kosong</p>
            <p className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-700">
              {stats.emptyPalletCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Expired</p>
            <p className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-amber-700">
              {stats.expAlertCount}
            </p>
          </div>
          {user.role === 'spv' && (
            <div className="col-span-2 sm:col-span-1 flex sm:justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowAddZone((v) => !v);
                  setZoneError(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Zona</span>
              </button>
            </div>
          )}
        </div>

        {user.role === 'spv' && showAddZone && (
          <form
            onSubmit={handleAddCustomZone}
            className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
          >
            {zoneError && <p className="text-xs text-red-700">{zoneError}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Tipe</label>
                <select
                  value={newZoneType}
                  onChange={(e) => setNewZoneType(e.target.value as ZoneType)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {ALL_ZONE_TYPES.map((zt) => (
                    <option key={zt} value={zt}>
                      {ZONE_TYPE_META[zt].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Nama Zona *
                </label>
                <input
                  type="text"
                  required
                  value={newZoneName}
                  onChange={(e) => setNewZoneName(e.target.value)}
                  placeholder="Racking A / Freezer 1"
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Suhu</label>
                <input
                  type="text"
                  value={newZoneTemp}
                  onChange={(e) => setNewZoneTemp(e.target.value)}
                  placeholder="-20°C"
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={isAddingZone}
                  className="w-full h-9 px-3 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  {isAddingZone ? '...' : 'Simpan'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Zones & Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 space-y-5">
          {zoneSections.length === 0 && unzonedEntries.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
              Belum ada zona layout.
            </div>
          ) : (
            <>
              {zoneSections.map(({ zone, entries }) => {
                const visible = entries.filter(matchesFilter);
                const meta = ZONE_TYPE_META[zone.type];
                const isPalletMode = meta.mode === 'pallet';
                const occupiedInZone = entries.filter((e) => Boolean(e.sku)).length;

                return (
                  <section key={zone.id} className="bg-white border border-slate-200 rounded-xl p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-900">
                          {zone.name}
                          {zone.temperature ? ` (${zone.temperature})` : ''}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs text-slate-500">{meta.label}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          {occupiedInZone} terisi
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {!isPalletMode && (
                          <button
                            type="button"
                            onClick={() => onStartScan({ zoneId: zone.id, soDate: selectedMapDate })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Input Item</span>
                          </button>
                        )}
                        {user.role === 'spv' && entries.length === 0 && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveZone(zone.id)}
                            title="Hapus zona"
                            className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {visible.length === 0 ? (
                      <p className="text-xs text-slate-400 py-2">Kosong</p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {visible.map((entry) => {
                          const p = entry.sku;
                          const exp = p ? evaluateExpiry(p.expDate, selectedMapDate) : null;
                          const isSelected = selectedCardKey === entry.key;

                          let cardClasses =
                            'border-dashed border-slate-300 bg-slate-50/70 hover:border-slate-400';
                          let statusLabel = 'Kosong';
                          let statusTextColor = 'text-slate-400';

                          if (p && exp) {
                            if (exp.status === 'expired') {
                              cardClasses = 'border-red-300 bg-red-50/60 hover:border-red-400';
                              statusLabel = 'Expired';
                              statusTextColor = 'text-red-700';
                            } else if (exp.status === 'soon') {
                              cardClasses = 'border-amber-300 bg-amber-50/60 hover:border-amber-400';
                              statusLabel = exp.label;
                              statusTextColor = 'text-amber-800';
                            } else {
                              cardClasses = 'border-emerald-300 bg-emerald-50/40 hover:border-emerald-400';
                              statusLabel = 'Terisi';
                              statusTextColor = 'text-emerald-800';
                            }
                          }

                          return (
                            <button
                              key={entry.key}
                              type="button"
                              onClick={() => selectCard(entry.key)}
                              className={`text-left p-3 rounded-lg border transition-colors cursor-pointer flex flex-col justify-between min-h-[100px] ${cardClasses} ${
                                isSelected ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 w-full">
                                <span className="text-xs font-mono font-semibold text-slate-900 truncate">
                                  {entry.entryMode === 'direct_item' ? meta.label : entry.palletNo}
                                </span>
                                <span className={`text-[11px] font-medium shrink-0 ${statusTextColor}`}>
                                  {statusLabel}
                                </span>
                              </div>

                              {p ? (
                                <div className="mt-2">
                                  <p className="text-xs font-medium text-slate-900 line-clamp-2 leading-snug">
                                    {p.itemName}
                                  </p>
                                  <p className="mt-1 text-xs font-mono tabular-nums text-slate-700">
                                    {p.quantity} {p.unit}
                                  </p>
                                </div>
                              ) : (
                                <div className="mt-4">
                                  <p className="text-xs text-slate-400">—</p>
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}

              {unzonedEntries.filter(matchesFilter).length > 0 && (
                <section className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-100">
                    <h3 className="text-sm font-semibold text-slate-900">Area Umum</h3>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {unzonedEntries.filter(matchesFilter).length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {unzonedEntries.filter(matchesFilter).map((entry) => {
                      const p = entry.sku;
                      const exp = p ? evaluateExpiry(p.expDate, selectedMapDate) : null;
                      const isSelected = selectedCardKey === entry.key;

                      return (
                        <button
                          key={entry.key}
                          type="button"
                          onClick={() => selectCard(entry.key)}
                          className={`text-left p-3 rounded-lg border transition-colors cursor-pointer flex flex-col justify-between min-h-[100px] ${
                            !p
                              ? 'border-dashed border-slate-300 bg-slate-50/70'
                              : exp?.status === 'expired'
                              ? 'border-red-300 bg-red-50/60'
                              : exp?.status === 'soon'
                              ? 'border-amber-300 bg-amber-50/60'
                              : 'border-emerald-300 bg-emerald-50/40'
                          } ${isSelected ? 'ring-2 ring-slate-900 ring-offset-1' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span className="text-xs font-mono font-semibold text-slate-900 truncate">
                              {entry.palletNo || 'Langsung'}
                            </span>
                            <span className="text-[11px] font-medium text-slate-600 shrink-0">
                              {!p ? 'Kosong' : exp?.status === 'none' ? 'Terisi' : exp?.label}
                            </span>
                          </div>
                          {p ? (
                            <div className="mt-2">
                              <p className="text-xs font-medium text-slate-900 line-clamp-2 leading-snug">
                                {p.itemName}
                              </p>
                              <p className="mt-1 text-xs font-mono tabular-nums text-slate-700">
                                {p.quantity} {p.unit}
                              </p>
                            </div>
                          ) : (
                            <div className="mt-4">
                              <p className="text-xs text-slate-400">—</p>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {/* Right: Inspector Panel */}
        <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 xl:sticky xl:top-6">
          <div className="p-5 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Detail Slot</h2>
            <span className="text-xs font-mono text-slate-400">{selectedMapDate}</span>
          </div>

          {inspectorFeedback && (
            <div
              className={`mx-5 mt-4 p-3 rounded-lg border text-xs ${
                inspectorFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {inspectorFeedback.message}
            </div>
          )}

          {!selectedEntry ? (
            <div className="p-8 text-center">
              <MapPin className="w-6 h-6 text-slate-300 mx-auto" />
              <p className="mt-2 text-xs text-slate-500">Pilih slot pada peta</p>
            </div>
          ) : selectedEntry.sku ? (
            inspectorMode === 'edit' && canManageSlots ? (
              <form onSubmit={handleSaveSlotEdit} className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold font-mono text-slate-900">
                    {selectedEntry.entryMode === 'direct_item'
                      ? selectedEntry.zoneName
                      : selectedEntry.sku.palletNo}
                  </span>
                  <button
                    type="button"
                    onClick={() => setInspectorMode('view')}
                    className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Nama Barang *
                  </label>
                  <input
                    type="text"
                    required
                    list="inspector-master-items"
                    value={editItemName}
                    onChange={(e) => setEditItemName(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <datalist id="inspector-master-items">
                    {masterItems.map((it) => (
                      <option key={it.id} value={it.name} />
                    ))}
                  </datalist>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Qty *
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={editQty}
                      onChange={(e) => setEditQty(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Satuan *
                    </label>
                    <input
                      type="text"
                      required
                      list="inspector-master-units"
                      value={editUnit}
                      onChange={(e) => setEditUnit(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                    <datalist id="inspector-master-units">
                      {unitOptions.map((u) => (
                        <option key={u} value={u} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Tanggal SO
                    </label>
                    <input
                      type="date"
                      required
                      max={todayDate}
                      value={editLastSoDate}
                      onChange={(e) => setEditLastSoDate(e.target.value)}
                      className="w-full h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Expired
                    </label>
                    <input
                      type="date"
                      value={editExpDate}
                      onChange={(e) => setEditExpDate(e.target.value)}
                      className="w-full h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="pt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setInspectorMode('view')}
                    className="flex-1 h-9 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="flex-1 h-9 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                  >
                    {isSavingEdit ? '...' : 'Simpan'}
                  </button>
                </div>
              </form>
            ) : inspectorMode === 'transfer' &&
              canManageSlots &&
              selectedEntry.entryMode === 'pallet' ? (
              <form onSubmit={handleConfirmTransfer} className="p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Geser <span className="font-mono">{selectedEntry.sku.palletNo}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setInspectorMode('view')}
                    className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                  <p className="font-medium text-slate-900">{selectedEntry.sku.itemName}</p>
                  <p className="mt-0.5 font-mono">
                    {selectedEntry.sku.quantity} {selectedEntry.sku.unit}
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="transfer-target-pallet"
                      className="block text-[11px] font-medium text-slate-600"
                    >
                      Pallet Tujuan *
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsTransferScannerOpen(true)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:underline cursor-pointer"
                    >
                      <Camera className="w-3 h-3" />
                      <span>Scan</span>
                    </button>
                  </div>
                  <input
                    id="transfer-target-pallet"
                    type="text"
                    required
                    list="transfer-empty-pallets"
                    value={transferTargetPallet}
                    onChange={(e) => setTransferTargetPallet(e.target.value)}
                    placeholder="No. Pallet kosong"
                    className="w-full h-9 px-2.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <datalist id="transfer-empty-pallets">
                    {emptyMasterPalletsForTransfer.map((mp) => (
                      <option key={mp.id} value={mp.palletNo} />
                    ))}
                  </datalist>
                  <p className="mt-1 text-[11px] text-slate-500">{resolvedTransferTargetZone}</p>
                </div>

                {emptyMasterPalletsForTransfer.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {emptyMasterPalletsForTransfer.slice(0, 12).map((mp) => (
                      <button
                        key={mp.id}
                        type="button"
                        onClick={() => setTransferTargetPallet(mp.palletNo)}
                        className={`px-2 py-1 text-[11px] font-mono border rounded cursor-pointer ${
                          normalizedTransferTarget === mp.palletNo.toUpperCase()
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {mp.palletNo}
                      </button>
                    ))}
                  </div>
                )}

                {transferTargetConflict && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800">
                    {transferTargetConflict.palletNo} sudah terisi ({transferTargetConflict.itemName}).
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Catatan
                  </label>
                  <input
                    type="text"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    placeholder="Opsional"
                    className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="pt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setInspectorMode('view')}
                    className="flex-1 h-9 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isTransferring || Boolean(transferTargetConflict)}
                    className="flex-1 h-9 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {isTransferring ? '...' : 'Geser'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-xs text-slate-500">
                      {selectedEntry.entryMode === 'direct_item' ? 'Penyimpanan' : 'No. Pallet'}
                    </span>
                    <p className="text-lg font-mono font-semibold text-slate-900">
                      {selectedEntry.entryMode === 'direct_item'
                        ? 'Langsung'
                        : selectedEntry.sku.palletNo}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-slate-500">Lokasi</span>
                    <p className="text-sm font-medium text-slate-800">{selectedEntry.zoneName}</p>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-3 text-sm">
                  <div>
                    <span className="text-xs text-slate-500">Barang</span>
                    <p className="font-medium text-slate-900">{selectedEntry.sku.itemName}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <span className="text-xs text-slate-500">Qty</span>
                      <p className="font-mono tabular-nums font-semibold text-slate-900">
                        {selectedEntry.sku.quantity} {selectedEntry.sku.unit}
                      </p>
                    </div>
                    <div>
                      <span className="text-xs text-slate-500">Expired</span>
                      <p className="font-mono tabular-nums text-slate-900">
                        {selectedEntry.sku.expDate || '—'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <span className="text-xs text-slate-500">Waktu</span>
                      <p className="font-mono tabular-nums text-xs text-slate-700">
                        {selectedEntry.sku.lastSoDate} ·{' '}
                        {formatTimestampId(selectedEntry.sku.updatedAt)}
                      </p>
                    </div>
                    <div>
                      <span className="text-xs text-slate-500">PIC</span>
                      <p className="text-xs text-slate-800 truncate">
                        {selectedEntry.sku.operatorName}
                      </p>
                    </div>
                  </div>
                </div>

                {canManageSlots && (
                  <div className="pt-4 border-t border-slate-100 flex flex-col gap-2">
                    {selectedEntry.entryMode === 'pallet' && (
                      <button
                        type="button"
                        onClick={openTransferInspector}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <ArrowRightLeft className="w-4 h-4" />
                        <span>Geser ke Pallet Lain</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditInspector(selectedEntry.sku!)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      disabled={isClearing}
                      onClick={() => void handleClearSlot(selectedEntry.sku!.id)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <Eraser className="w-4 h-4" />
                      <span>{isClearing ? '...' : 'Kosongkan'}</span>
                    </button>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="p-5 space-y-4">
              <div>
                <span className="text-xs text-slate-500">Pallet Kosong</span>
                <p className="text-lg font-mono font-semibold text-slate-900">
                  {selectedEntry.palletNo}
                </p>
                <p className="mt-1 text-xs text-slate-500">{selectedEntry.zoneName}</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onStartScan({
                    zoneId: selectedEntry.zoneId || undefined,
                    palletNo: selectedEntry.palletNo,
                    soDate: selectedMapDate,
                  })
                }
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <ScanBarcode className="w-4 h-4" />
                <span>Isi Pallet ({selectedMapDate})</span>
              </button>
            </div>
          )}
        </aside>
      </div>

      <BarcodeScannerModal
        isOpen={isTransferScannerOpen}
        onClose={() => setIsTransferScannerOpen(false)}
        onDetected={(code) => setTransferTargetPallet(normalizePalletCode(code))}
      />
    </div>
  );
}
