import { useMemo, useState } from 'react';
import { Eraser, MapPin, ScanBarcode, Search, Warehouse as WarehouseIcon } from 'lucide-react';
import {
  evaluateExpiry,
  formatSlotCode,
  formatTimestampId,
  parseZonesList,
} from '../lib/palletUtils';
import { clearPalletSlot } from '../services/wmsService';
import type { MasterPallet, PalletSku, Warehouse } from '../types/wms';

interface LiveSkuMapProps {
  warehouses: Warehouse[];
  masterPallets: MasterPallet[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  pallets: PalletSku[];
  onScanPallet: (palletNo: string) => void;
  onDataMutated: () => Promise<void>;
}

type MapFilter = 'all' | 'occupied' | 'empty' | 'expiring';

interface GridSlot {
  slotCode: string;
  defaultPalletNo: string;
  zone: string;
  bay: number;
  pallet: PalletSku | null;
}

interface OverflowEntry {
  key: string;
  palletNo: string;
  pallet: PalletSku | null;
}

export function LiveSkuMap({
  warehouses,
  masterPallets,
  selectedWarehouseId,
  onSelectWarehouse,
  pallets,
  onScanPallet,
  onDataMutated,
}: LiveSkuMapProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<MapFilter>('all');
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);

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

  const { zonesLayout, overflowEntries, stats } = useMemo(() => {
    if (!activeWarehouse) {
      return {
        zonesLayout: [] as { zone: string; slots: GridSlot[] }[],
        overflowEntries: [] as OverflowEntry[],
        stats: { totalSlots: 0, occupiedCount: 0, emptyCount: 0, expAlertCount: 0 },
      };
    }

    const zones = parseZonesList(activeWarehouse.zones);
    const bySlot = new Map<string, PalletSku>();
    const masterBySlot = new Map<string, string>();
    const overflowOccupied: PalletSku[] = [];
    const overflowMaster: MasterPallet[] = [];

    for (const mp of warehouseMasterPallets) {
      if (mp.zone !== 'Overflow' && mp.bay >= 1 && mp.bay <= activeWarehouse.baysPerZone && zones.includes(mp.zone)) {
        const key = `${mp.zone}-${mp.bay}`;
        if (!masterBySlot.has(key)) {
          masterBySlot.set(key, mp.palletNo);
        }
      } else {
        overflowMaster.push(mp);
      }
    }

    for (const p of warehousePallets) {
      if (p.zone !== 'Overflow' && p.bay >= 1 && p.bay <= activeWarehouse.baysPerZone && zones.includes(p.zone)) {
        const key = `${p.zone}-${p.bay}`;
        bySlot.set(key, p);
      } else {
        overflowOccupied.push(p);
      }
    }

    let occupiedCount = 0;
    let emptyCount = 0;
    let expAlertCount = 0;

    const layout = zones.map((zone) => {
      const slots: GridSlot[] = [];
      for (let bay = 1; bay <= activeWarehouse.baysPerZone; bay += 1) {
        const key = `${zone}-${bay}`;
        const pallet = bySlot.get(key) || null;
        if (pallet) {
          occupiedCount += 1;
          const exp = evaluateExpiry(pallet.expDate);
          if (exp.status === 'soon' || exp.status === 'expired') {
            expAlertCount += 1;
          }
        } else {
          emptyCount += 1;
        }
        slots.push({
          slotCode: formatSlotCode(zone, bay),
          defaultPalletNo: masterBySlot.get(key) || `PLT-${zone}${String(bay).padStart(2, '0')}`,
          zone,
          bay,
          pallet,
        });
      }
      return { zone, slots };
    });

    const overflowList: OverflowEntry[] = [];
    const seenOverflowCodes = new Set<string>();

    for (const p of overflowOccupied) {
      seenOverflowCodes.add(p.palletNo.toUpperCase());
      occupiedCount += 1;
      const exp = evaluateExpiry(p.expDate);
      if (exp.status === 'soon' || exp.status === 'expired') {
        expAlertCount += 1;
      }
      overflowList.push({
        key: `ov-${p.id}`,
        palletNo: p.palletNo,
        pallet: p,
      });
    }

    for (const mp of overflowMaster) {
      if (!seenOverflowCodes.has(mp.palletNo.toUpperCase())) {
        seenOverflowCodes.add(mp.palletNo.toUpperCase());
        emptyCount += 1;
        overflowList.push({
          key: `mp-${mp.id}`,
          palletNo: mp.palletNo,
          pallet: null,
        });
      }
    }

    return {
      zonesLayout: layout,
      overflowEntries: overflowList,
      stats: {
        totalSlots: zones.length * activeWarehouse.baysPerZone + overflowList.length,
        occupiedCount,
        emptyCount,
        expAlertCount,
      },
    };
  }, [activeWarehouse, warehousePallets, warehouseMasterPallets]);

  const matchesFilter = (slot: GridSlot): boolean => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = [
        slot.slotCode,
        slot.defaultPalletNo,
        slot.pallet?.palletNo || '',
        slot.pallet?.itemName || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (statusFilter === 'occupied') return Boolean(slot.pallet);
    if (statusFilter === 'empty') return !slot.pallet;
    if (statusFilter === 'expiring') {
      if (!slot.pallet) return false;
      const exp = evaluateExpiry(slot.pallet.expDate);
      return exp.status === 'soon' || exp.status === 'expired';
    }
    return true;
  };

  const selectedInspectorData = useMemo(() => {
    if (!selectedSlotKey) return null;
    for (const z of zonesLayout) {
      for (const slot of z.slots) {
        if (slot.slotCode === selectedSlotKey) return slot;
      }
    }
    const ov = overflowEntries.find((e) => e.key === selectedSlotKey);
    if (ov) {
      return {
        slotCode: 'Overflow',
        defaultPalletNo: ov.palletNo,
        zone: 'Overflow',
        bay: 0,
        pallet: ov.pallet,
      } satisfies GridSlot;
    }
    return null;
  }, [selectedSlotKey, zonesLayout, overflowEntries]);

  const handleClearPallet = async (palletDocId: string) => {
    setIsClearing(true);
    try {
      await clearPalletSlot(palletDocId);
      await onDataMutated();
    } finally {
      setIsClearing(false);
    }
  };

  if (!activeWarehouse) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
        <p className="text-sm font-medium text-slate-700">
          Tambahkan gudang pada menu Master Data terlebih dahulu untuk melihat peta SKU.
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
                  setSelectedSlotKey(null);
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
              Cari No. Pallet atau Nama SKU
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="map-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ketik No. Pallet atau nama item..."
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

        {/* Warehouse PICs & Master Pallet summary */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 pt-2 border-t border-slate-100">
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
            Master Pallet Terdaftar: {warehouseMasterPallets.length}
          </span>
        </div>

        {/* 4-column KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-200">
          <div>
            <p className="text-xs text-slate-500">Kapasitas Peta</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {stats.totalSlots} <span className="text-xs font-sans font-normal text-slate-500">slot</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Pallet Terisi</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-700">
              {stats.occupiedCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Slot Kosong</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-700">
              {stats.emptyCount}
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

      {/* Floorplan & Inspector Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-5">
          {zonesLayout.map(({ zone, slots }) => {
            const visibleSlots = slots.filter(matchesFilter);
            if (visibleSlots.length === 0) return null;
            const zoneOccupied = slots.filter((s) => Boolean(s.pallet)).length;

            return (
              <section key={zone} className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-200">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <span>Lorong {zone}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-xs font-normal font-mono tabular-nums text-slate-500">
                      {zoneOccupied}/{slots.length} terisi
                    </span>
                  </div>
                  <span className="text-xs text-slate-500">
                    Format kode: <strong className="font-mono text-slate-700">PLT-{zone}01</strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {visibleSlots.map((slot) => {
                    const p = slot.pallet;
                    const exp = p ? evaluateExpiry(p.expDate) : null;
                    const isSelected = selectedSlotKey === slot.slotCode;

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
                        key={slot.slotCode}
                        type="button"
                        onClick={() => setSelectedSlotKey(slot.slotCode)}
                        className={`text-left p-3 rounded-md border transition-colors cursor-pointer flex flex-col justify-between min-h-[112px] ${cardClasses} ${
                          isSelected ? 'ring-2 ring-blue-600 ring-offset-1' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className="text-xs font-mono font-semibold text-slate-900 truncate">
                            {p ? p.palletNo : slot.defaultPalletNo}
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
              </section>
            );
          })}

          {/* Overflow / Registered Custom Pallet Area */}
          {overflowEntries.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  Area Overflow / No. Pallet Khusus Gudang
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {overflowEntries.length} pallet
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {overflowEntries
                  .filter((entry) =>
                    matchesFilter({
                      slotCode: 'Overflow',
                      defaultPalletNo: entry.palletNo,
                      zone: 'Overflow',
                      bay: 0,
                      pallet: entry.pallet,
                    })
                  )
                  .map((entry) => {
                    const p = entry.pallet;
                    const exp = p ? evaluateExpiry(p.expDate) : null;
                    const isSelected = selectedSlotKey === entry.key;

                    const cardClass = !p
                      ? 'border-dashed border-slate-300 bg-slate-50/70 hover:border-slate-400'
                      : exp?.status === 'expired'
                      ? 'border-red-300 bg-red-50/60'
                      : exp?.status === 'soon'
                      ? 'border-amber-300 bg-amber-50/60'
                      : 'border-emerald-300 bg-emerald-50/40';

                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => setSelectedSlotKey(entry.key)}
                        className={`text-left p-3 rounded-md border transition-colors cursor-pointer flex flex-col justify-between min-h-[112px] ${cardClass} ${
                          isSelected ? 'ring-2 ring-blue-600 ring-offset-1' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className="text-xs font-mono font-semibold text-slate-900 truncate">
                            {entry.palletNo}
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
        </div>

        {/* Right: Inspector Panel */}
        <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200 xl:sticky xl:top-6">
          <div className="p-5">
            <h2 className="text-base font-semibold text-slate-900">Detail Slot Pallet</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Pilih salah satu slot pada peta untuk melihat detail atau memperbarui SO.
            </p>
          </div>

          {!selectedInspectorData ? (
            <div className="p-8 text-center">
              <MapPin className="w-6 h-6 text-slate-300 mx-auto" />
              <p className="mt-2 text-sm text-slate-600">Belum ada slot dipilih</p>
            </div>
          ) : selectedInspectorData.pallet ? (
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs text-slate-500">No. Pallet</span>
                  <p className="text-lg font-mono font-semibold text-slate-900">
                    {selectedInspectorData.pallet.palletNo}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-500">Posisi Rak</span>
                  <p className="text-sm font-mono font-medium text-slate-800">
                    {formatSlotCode(
                      selectedInspectorData.pallet.zone,
                      selectedInspectorData.pallet.bay
                    )}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-3 text-sm">
                <div>
                  <span className="text-xs text-slate-500">Nama Item / SKU</span>
                  <p className="font-medium text-slate-900">
                    {selectedInspectorData.pallet.itemName}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-xs text-slate-500">Kuantitas</span>
                    <p className="font-mono tabular-nums font-semibold text-slate-900">
                      {selectedInspectorData.pallet.quantity} {selectedInspectorData.pallet.unit}
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500">Tanggal Expired</span>
                    <p className="font-mono tabular-nums text-slate-900">
                      {selectedInspectorData.pallet.expDate || 'Tidak ada'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-xs text-slate-500">SO Terakhir</span>
                    <p className="font-mono tabular-nums text-slate-800">
                      {selectedInspectorData.pallet.lastSoDate} ·{' '}
                      {formatTimestampId(selectedInspectorData.pallet.updatedAt)}
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500">PIC SO</span>
                    <p className="text-slate-800 truncate">
                      {selectedInspectorData.pallet.operatorName}
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onScanPallet(selectedInspectorData.pallet!.palletNo)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors cursor-pointer"
                >
                  <ScanBarcode className="w-4 h-4" />
                  <span>Update SO Pallet Ini</span>
                </button>
                <button
                  type="button"
                  disabled={isClearing}
                  onClick={() => void handleClearPallet(selectedInspectorData.pallet!.id)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Eraser className="w-4 h-4" />
                  <span>{isClearing ? 'Mengosongkan...' : 'Kosongkan Slot Pallet'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="p-5 space-y-4">
              <div>
                <span className="text-xs text-slate-500">Slot / Pallet Kosong</span>
                <p className="text-lg font-mono font-semibold text-slate-900">
                  {selectedInspectorData.defaultPalletNo}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {selectedInspectorData.zone === 'Overflow'
                    ? 'Area Overflow / Non-Rak'
                    : `Lorong ${selectedInspectorData.zone} · Bay ${String(
                        selectedInspectorData.bay
                      ).padStart(2, '0')}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onScanPallet(selectedInspectorData.defaultPalletNo)}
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
