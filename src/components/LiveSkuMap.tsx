import React, { useMemo, useState } from 'react';
import {
  Eraser,
  MapPin,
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
  isPalletZoneType,
} from '../lib/palletUtils';
import { addWarehouseZone, clearPalletSlot, deleteWarehouseZone } from '../services/wmsService';
import type {
  MasterPallet,
  PalletSku,
  UserProfile,
  Warehouse,
  WarehouseZone,
  ZoneType,
} from '../types/wms';
import type { ScanPrefillTarget } from './StockOpnameWorkspace';

interface LiveSkuMapProps {
  user: UserProfile;
  warehouses: Warehouse[];
  masterPallets: MasterPallet[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  pallets: PalletSku[];
  onStartScan: (target: ScanPrefillTarget) => void;
  onDataMutated: () => Promise<void>;
}

type MapFilter = 'all' | 'occupied' | 'empty' | 'expiring';

const ALL_ZONE_TYPES: ZoneType[] = ['racking', 'kontainer', 'freezer', 'chiller', 'cold_storage'];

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
  masterPallets,
  selectedWarehouseId,
  onSelectWarehouse,
  pallets,
  onStartScan,
  onDataMutated,
}: LiveSkuMapProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<MapFilter>('all');
  const [selectedCardKey, setSelectedCardKey] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);

  // SPV-only inline add custom zone state
  const [showAddZone, setShowAddZone] = useState(false);
  const [newZoneType, setNewZoneType] = useState<ZoneType>('racking');
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneTemp, setNewZoneTemp] = useState('');
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [isAddingZone, setIsAddingZone] = useState(false);

  const activeWarehouse = useMemo(
    () => warehouses.find((w) => w.id === selectedWarehouseId) || warehouses[0] || null,
    [warehouses, selectedWarehouseId]
  );

  const warehousePallets = useMemo(() => {
    if (!activeWarehouse) return [];
    return pallets.filter(
      (p) => p.warehouseId === activeWarehouse.id && p.status === 'occupied'
    );
  }, [pallets, activeWarehouse]);

  const warehouseMasterPallets = useMemo(() => {
    if (!activeWarehouse) return [];
    return masterPallets.filter((mp) => mp.warehouseId === activeWarehouse.id);
  }, [masterPallets, activeWarehouse]);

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

      // All occupied items/pallets belonging to this custom zone (unlimited!)
      const zoneSkus = warehousePallets.filter((p) => p.zoneId === zone.id);
      for (const sku of zoneSkus) {
        occupiedCount += 1;
        if (sku.palletNo) occupiedPalletCodes.add(sku.palletNo.toUpperCase());
        const exp = evaluateExpiry(sku.expDate);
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

      // Empty registered Master Pallets assigned to this pallet-based zone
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

    // Any occupied pallets or unassigned master pallets not attached to a custom zone
    const fallbackEntries: MapCardEntry[] = [];
    for (const sku of warehousePallets) {
      if (!sku.zoneId || !zoneIds.has(sku.zoneId)) {
        occupiedCount += 1;
        if (sku.palletNo) occupiedPalletCodes.add(sku.palletNo.toUpperCase());
        const exp = evaluateExpiry(sku.expDate);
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
  }, [activeWarehouse, warehousePallets, warehouseMasterPallets]);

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
      const exp = evaluateExpiry(entry.sku.expDate);
      return exp.status === 'soon' || exp.status === 'expired';
    }
    return true;
  };

  const selectedEntry = selectedCardKey ? allEntriesMap.get(selectedCardKey) || null : null;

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
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
        <p className="text-sm font-medium text-slate-700">
          {user.role === 'spv'
            ? 'Tambahkan gudang pada menu Master Data terlebih dahulu untuk melihat peta SKU.'
            : 'Belum ada gudang tersedia. Hubungi SPV untuk menambahkan gudang.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Control Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-4">
            <label htmlFor="map-warehouse" className="block text-xs font-medium text-slate-600 mb-1.5">
              Gudang Dipantau
            </label>
            <div className="relative">
              <WarehouseIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="map-warehouse"
                value={activeWarehouse.id}
                onChange={(e) => {
                  onSelectWarehouse(e.target.value);
                  setSelectedCardKey(null);
                }}
                className="w-full h-10 pl-9 pr-3 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.code} — {wh.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-4">
            <label htmlFor="map-search" className="block text-xs font-medium text-slate-600 mb-1.5">
              Cari Zona, No. Pallet, atau Nama SKU
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="map-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari zona, PLT-A01, atau nama item..."
                className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-4">
            <span className="block text-xs font-medium text-slate-600 mb-1.5">Filter Okupansi</span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'occupied', label: 'Terisi' },
                  { id: 'empty', label: 'Kosong' },
                  { id: 'expiring', label: 'Exp Dekat' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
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

        {/* Warehouse metadata & SPV layout builder button */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              PIC Gudang:{' '}
              <strong className="font-medium text-slate-800">
                {activeWarehouse.pics && activeWarehouse.pics.length > 0
                  ? activeWarehouse.pics.join(', ')
                  : 'Belum ditetapkan'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono tabular-nums">
              Zona Aktif: {stats.totalZones} · Master Pallet: {warehouseMasterPallets.length}
            </span>
          </div>

          {user.role === 'spv' && (
            <button
              type="button"
              onClick={() => {
                setShowAddZone((v) => !v);
                setZoneError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Zona Layout</span>
            </button>
          )}
        </div>

        {/* SPV Inline Custom Zone Creator */}
        {user.role === 'spv' && showAddZone && (
          <form
            onSubmit={handleAddCustomZone}
            className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Tambah Zona Layout Baru ke {activeWarehouse.name}
              </span>
              <span className="text-[11px] text-slate-500">
                {ZONE_TYPE_META[newZoneType].storageLabel}
              </span>
            </div>
            {zoneError && <p className="text-xs text-red-700">{zoneError}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Tipe Zona
                </label>
                <select
                  value={newZoneType}
                  onChange={(e) => setNewZoneType(e.target.value as ZoneType)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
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
                  placeholder="Misal: Racking A / Kontainer 01 / Freezer 1"
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Suhu (Opsional)
                </label>
                <input
                  type="text"
                  value={newZoneTemp}
                  onChange={(e) => setNewZoneTemp(e.target.value)}
                  placeholder="-20°C"
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2 flex gap-2">
                <button
                  type="submit"
                  disabled={isAddingZone}
                  className="flex-1 h-9 px-3 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer"
                >
                  {isAddingZone ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* 4-column KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-200">
          <div>
            <p className="text-xs text-slate-500">Zona Layout Kustom</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {stats.totalZones} <span className="text-xs font-sans font-normal text-slate-500">zona</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Pallet / Item Terisi</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-700">
              {stats.occupiedCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Master Pallet Kosong</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-700">
              {stats.emptyPalletCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Perhatian Kedaluwarsa</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-amber-700">
              {stats.expAlertCount}
            </p>
          </div>
        </div>
      </div>

      {/* Custom Layout Zones & Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-5">
          {zoneSections.length === 0 && unzonedEntries.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
              <p className="text-sm font-medium text-slate-800">
                Belum ada Zona Layout untuk gudang ini
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {user.role === 'spv'
                  ? 'Klik "Tambah Zona Layout" di atas untuk menambahkan Racking, Kontainer, Freezer, Chiller, atau Cold Storage tanpa batas.'
                  : 'Hubungi SPV untuk mengatur zona layout peta SKU pada gudang ini.'}
              </p>
            </div>
          ) : (
            <>
              {zoneSections.map(({ zone, entries }) => {
                const visible = entries.filter(matchesFilter);
                const meta = ZONE_TYPE_META[zone.type];
                const isPalletMode = meta.mode === 'pallet';
                const occupiedInZone = entries.filter((e) => Boolean(e.sku)).length;

                return (
                  <section key={zone.id} className="bg-white border border-slate-200 rounded-lg p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-200">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-900">
                          {zone.name}
                          {zone.temperature ? ` (${zone.temperature})` : ''}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs font-medium text-slate-600">{meta.label}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          {occupiedInZone} terisi {isPalletMode ? '(Kapasitas Pallet Tak Terbatas)' : '(Item Langsung)'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onStartScan({ zoneId: zone.id })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{isPalletMode ? 'Scan Pallet' : 'Input Item'}</span>
                        </button>
                        {user.role === 'spv' && entries.length === 0 && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveZone(zone.id)}
                            title="Hapus zona kosong"
                            className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {visible.length === 0 ? (
                      <p className="text-xs text-slate-400 py-2">
                        {entries.length === 0
                          ? isPalletMode
                            ? 'Belum ada pallet tercatat di zona ini.'
                            : 'Belum ada item tersimpan di zona ini.'
                          : 'Tidak ada item/pallet yang cocok dengan filter aktif.'}
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {visible.map((entry) => {
                          const p = entry.sku;
                          const exp = p ? evaluateExpiry(p.expDate) : null;
                          const isSelected = selectedCardKey === entry.key;

                          let cardClasses =
                            'border-dashed border-slate-300 bg-slate-50/70 hover:border-slate-400';
                          let statusLabel = 'Kosong';
                          let statusTextColor = 'text-slate-500';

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
                              onClick={() => setSelectedCardKey(entry.key)}
                              className={`text-left p-3 rounded-md border transition-colors cursor-pointer flex flex-col justify-between min-h-[110px] ${cardClasses} ${
                                isSelected ? 'ring-2 ring-blue-600 ring-offset-1' : ''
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
                                  <p className="mt-1.5 text-xs font-mono tabular-nums text-slate-700">
                                    {p.quantity} {p.unit}
                                  </p>
                                </div>
                              ) : (
                                <div className="mt-4">
                                  <p className="text-xs text-slate-400">Belum ada SKU</p>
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
                <section className="bg-white border border-slate-200 rounded-lg p-5">
                  <div className="flex items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-200">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Pallet Area Umum (Belum Ditetapkan ke Zona)
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {unzonedEntries.filter(matchesFilter).length} pallet
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {unzonedEntries.filter(matchesFilter).map((entry) => {
                      const p = entry.sku;
                      const exp = p ? evaluateExpiry(p.expDate) : null;
                      const isSelected = selectedCardKey === entry.key;

                      return (
                        <button
                          key={entry.key}
                          type="button"
                          onClick={() => setSelectedCardKey(entry.key)}
                          className={`text-left p-3 rounded-md border transition-colors cursor-pointer flex flex-col justify-between min-h-[110px] ${
                            !p
                              ? 'border-dashed border-slate-300 bg-slate-50/70'
                              : exp?.status === 'expired'
                              ? 'border-red-300 bg-red-50/60'
                              : exp?.status === 'soon'
                              ? 'border-amber-300 bg-amber-50/60'
                              : 'border-emerald-300 bg-emerald-50/40'
                          } ${isSelected ? 'ring-2 ring-blue-600 ring-offset-1' : ''}`}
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
                              <p className="mt-1.5 text-xs font-mono tabular-nums text-slate-700">
                                {p.quantity} {p.unit}
                              </p>
                            </div>
                          ) : (
                            <div className="mt-4">
                              <p className="text-xs text-slate-400">Belum ada SKU</p>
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
        <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200 xl:sticky xl:top-6">
          <div className="p-5">
            <h2 className="text-base font-semibold text-slate-900">Detail Slot / Item</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Pilih pallet atau item pada peta untuk melihat detail stok.
            </p>
          </div>

          {!selectedEntry ? (
            <div className="p-8 text-center">
              <MapPin className="w-6 h-6 text-slate-300 mx-auto" />
              <p className="mt-2 text-sm text-slate-600">Belum ada slot dipilih</p>
            </div>
          ) : selectedEntry.sku ? (
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs text-slate-500">
                    {selectedEntry.entryMode === 'direct_item' ? 'Penyimpanan' : 'No. Pallet'}
                  </span>
                  <p className="text-lg font-mono font-semibold text-slate-900">
                    {selectedEntry.entryMode === 'direct_item'
                      ? 'Item Langsung'
                      : selectedEntry.sku.palletNo}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-500">Zona</span>
                  <p className="text-sm font-medium text-slate-800">
                    {selectedEntry.zoneName} ({ZONE_TYPE_META[selectedEntry.zoneType].label})
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-3 text-sm">
                <div>
                  <span className="text-xs text-slate-500">Nama Item / SKU</span>
                  <p className="font-medium text-slate-900">{selectedEntry.sku.itemName}</p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-xs text-slate-500">Kuantitas</span>
                    <p className="font-mono tabular-nums font-semibold text-slate-900">
                      {selectedEntry.sku.quantity} {selectedEntry.sku.unit}
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500">Tanggal Expired</span>
                    <p className="font-mono tabular-nums text-slate-900">
                      {selectedEntry.sku.expDate || 'Tidak ada'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-xs text-slate-500">SO Terakhir</span>
                    <p className="font-mono tabular-nums text-slate-800">
                      {selectedEntry.sku.lastSoDate} ·{' '}
                      {formatTimestampId(selectedEntry.sku.updatedAt)}
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500">PIC SO</span>
                    <p className="text-slate-800 truncate">{selectedEntry.sku.operatorName}</p>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onStartScan({
                      zoneId: selectedEntry.zoneId || undefined,
                      palletNo: selectedEntry.sku!.palletNo,
                      itemName: selectedEntry.sku!.itemName,
                      unit: selectedEntry.sku!.unit,
                      quantity: selectedEntry.sku!.quantity,
                      expDate: selectedEntry.sku!.expDate,
                    })
                  }
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors cursor-pointer"
                >
                  <ScanBarcode className="w-4 h-4" />
                  <span>Update SO Ini</span>
                </button>
                {(user.role === 'spv' || user.role === 'leader') && (
                  <button
                    type="button"
                    disabled={isClearing}
                    onClick={() => void handleClearSlot(selectedEntry.sku!.id)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <Eraser className="w-4 h-4" />
                    <span>{isClearing ? 'Mengosongkan...' : 'Kosongkan Slot'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="p-5 space-y-4">
              <div>
                <span className="text-xs text-slate-500">Pallet Kosong</span>
                <p className="text-lg font-mono font-semibold text-slate-900">
                  {selectedEntry.palletNo}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {selectedEntry.zoneName} · {ZONE_TYPE_META[selectedEntry.zoneType].label}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onStartScan({
                    zoneId: selectedEntry.zoneId || undefined,
                    palletNo: selectedEntry.palletNo,
                  })
                }
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors cursor-pointer"
              >
                <ScanBarcode className="w-4 h-4" />
                <span>Isi &amp; Scan Pallet Ini</span>
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
