import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  CheckCircle2,
  Layers,
  PackageCheck,
  ScanBarcode,
  Trash2,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import {
  ZONE_TYPE_META,
  evaluateExpiry,
  formatTimestampId,
  isPalletZoneType,
  normalizePalletCode,
} from '../lib/palletUtils';
import { deleteSoRecord, submitStockOpname } from '../services/wmsService';
import {
  BLUEPRINT_LIMITS,
  type MasterItem,
  type MasterPallet,
  type MasterUnit,
  type PalletSku,
  type SoRecord,
  type UserProfile,
  type Warehouse,
} from '../types/wms';
import { BarcodeScannerModal } from './BarcodeScannerModal';

export interface ScanPrefillTarget {
  zoneId?: string;
  palletNo?: string;
  itemName?: string;
  unit?: string;
  quantity?: number;
  expDate?: string;
}

interface StockOpnameWorkspaceProps {
  user: UserProfile;
  warehouses: Warehouse[];
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  soDate: string;
  onChangeSoDate: (date: string) => void;
  pallets: PalletSku[];
  soRecords: SoRecord[];
  prefillTarget: ScanPrefillTarget | null;
  onClearPrefill: () => void;
  onOpenSkuMap: () => void;
  onOpenMasterData: () => void;
  onDataMutated: () => Promise<void>;
}

const FALLBACK_UNITS = ['Karton', 'Box', 'Pcs', 'Sak', 'Drum', 'Kg', 'Liter', 'Pallet'];

export function StockOpnameWorkspace({
  user,
  warehouses,
  masterItems,
  masterUnits,
  masterPallets,
  selectedWarehouseId,
  onSelectWarehouse,
  soDate,
  onChangeSoDate,
  pallets,
  soRecords,
  prefillTarget,
  onClearPrefill,
  onOpenSkuMap,
  onOpenMasterData,
  onDataMutated,
}: StockOpnameWorkspaceProps) {
  const unitOptions = useMemo(() => {
    if (masterUnits.length > 0) {
      return masterUnits.map((u) => u.name);
    }
    return FALLBACK_UNITS;
  }, [masterUnits]);

  const activeWarehouse = useMemo(
    () => warehouses.find((w) => w.id === selectedWarehouseId) || null,
    [warehouses, selectedWarehouseId]
  );

  const customZones = useMemo(
    () => activeWarehouse?.customZones || [],
    [activeWarehouse]
  );

  const [selectedZoneId, setSelectedZoneId] = useState<string>('');
  const [palletNo, setPalletNo] = useState('');
  const [itemName, setItemName] = useState('');
  const [quantity, setQuantity] = useState<string>('1');
  const [unit, setUnit] = useState<string>(() => unitOptions[0] || 'Karton');
  const [customUnit, setCustomUnit] = useState('');
  const [expDate, setExpDate] = useState('');
  const [notes, setNotes] = useState('');

  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const palletInputRef = useRef<HTMLInputElement | null>(null);
  const itemInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (customZones.length === 0) {
      setSelectedZoneId('');
      return;
    }
    if (!customZones.some((z) => z.id === selectedZoneId)) {
      setSelectedZoneId(customZones[0].id);
    }
  }, [customZones, selectedZoneId]);

  useEffect(() => {
    if (unit !== 'Lainnya' && !unitOptions.includes(unit)) {
      setUnit(unitOptions[0] || 'Lainnya');
    }
  }, [unitOptions, unit]);

  const applyUnitSelection = (nextUnit: string) => {
    if (!nextUnit) return;
    if (unitOptions.includes(nextUnit)) {
      setUnit(nextUnit);
      setCustomUnit('');
    } else {
      setUnit('Lainnya');
      setCustomUnit(nextUnit);
    }
  };

  useEffect(() => {
    if (!prefillTarget) return;
    if (prefillTarget.zoneId) {
      setSelectedZoneId(prefillTarget.zoneId);
    }
    if (prefillTarget.palletNo !== undefined) {
      setPalletNo(prefillTarget.palletNo);
    }
    if (prefillTarget.itemName) {
      setItemName(prefillTarget.itemName);
    }
    if (prefillTarget.unit) {
      applyUnitSelection(prefillTarget.unit);
    }
    if (prefillTarget.quantity !== undefined) {
      setQuantity(String(prefillTarget.quantity));
    }
    if (prefillTarget.expDate !== undefined) {
      setExpDate(prefillTarget.expDate);
    }
    onClearPrefill();
    setTimeout(() => {
      itemInputRef.current?.focus();
    }, 60);
  }, [prefillTarget, onClearPrefill]);

  const activeZone = useMemo(
    () => customZones.find((z) => z.id === selectedZoneId) || null,
    [customZones, selectedZoneId]
  );

  const isDirectItemZone = useMemo(() => {
    if (!activeZone) return false;
    return !isPalletZoneType(activeZone.type);
  }, [activeZone]);

  const normalizedPallet = useMemo(() => normalizePalletCode(palletNo), [palletNo]);

  const warehouseMasterPallets = useMemo(() => {
    if (!activeWarehouse) return [];
    const all = masterPallets.filter((mp) => mp.warehouseId === activeWarehouse.id);
    if (!activeZone) return all;
    const forZone = all.filter((mp) => mp.zoneId === activeZone.id);
    return forZone.length > 0 ? forZone : all;
  }, [masterPallets, activeWarehouse, activeZone]);

  const isRegisteredMasterPallet = useMemo(() => {
    if (!normalizedPallet || !activeWarehouse) return null;
    const whPallets = masterPallets.filter((mp) => mp.warehouseId === activeWarehouse.id);
    if (whPallets.length === 0) return null;
    return whPallets.some((mp) => mp.palletNo.toUpperCase() === normalizedPallet);
  }, [normalizedPallet, activeWarehouse, masterPallets]);

  const existingPalletEntry = useMemo(() => {
    if (!activeWarehouse || isDirectItemZone || !normalizedPallet) return null;
    return (
      pallets.find(
        (p) =>
          p.warehouseId === activeWarehouse.id &&
          p.entryMode === 'pallet' &&
          p.palletNo.toUpperCase() === normalizedPallet &&
          p.status === 'occupied'
      ) || null
    );
  }, [activeWarehouse, isDirectItemZone, normalizedPallet, pallets]);

  const quickPalletSamples = useMemo(() => {
    return warehouseMasterPallets.slice(0, 14).map((mp) => mp.palletNo);
  }, [warehouseMasterPallets]);

  const sessionRecords = useMemo(() => {
    return soRecords
      .filter((r) => (!activeWarehouse || r.warehouseId === activeWarehouse.id) && r.soDate === soDate)
      .slice(0, 15);
  }, [soRecords, activeWarehouse, soDate]);

  const handleSelectItemName = (nextName: string) => {
    setItemName(nextName);
    const matched = masterItems.find(
      (item) => item.name.toLowerCase() === nextName.trim().toLowerCase()
    );
    if (matched && matched.defaultUnit) {
      applyUnitSelection(matched.defaultUnit);
    }
  };

  const handleApplyExistingData = () => {
    if (!existingPalletEntry) return;
    if (existingPalletEntry.zoneId) {
      setSelectedZoneId(existingPalletEntry.zoneId);
    }
    setItemName(existingPalletEntry.itemName);
    setQuantity(String(existingPalletEntry.quantity));
    applyUnitSelection(existingPalletEntry.unit);
    setExpDate(existingPalletEntry.expDate || '');
  };

  const handleBarcodeScanned = (decoded: string) => {
    const clean = normalizePalletCode(decoded);
    setPalletNo(clean);
    setFeedback(null);
    const matchedMp = masterPallets.find(
      (mp) => mp.warehouseId === activeWarehouse?.id && mp.palletNo.toUpperCase() === clean
    );
    if (matchedMp?.zoneId) {
      setSelectedZoneId(matchedMp.zoneId);
    }
    setTimeout(() => {
      itemInputRef.current?.focus();
    }, 80);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWarehouse) {
      setFeedback({ type: 'error', message: 'Pilih gudang terlebih dahulu.' });
      return;
    }

    const effectiveUnit = unit === 'Lainnya' ? customUnit.trim() : unit;
    if (!effectiveUnit) {
      setFeedback({ type: 'error', message: 'Satuan item wajib diisi.' });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);
    try {
      const parsedQty = Number(quantity);

      await submitStockOpname({
        warehouseId: activeWarehouse.id,
        zoneId: selectedZoneId,
        soDate,
        palletNo: isDirectItemZone ? '' : palletNo,
        itemName,
        unit: effectiveUnit,
        quantity: Number.isFinite(parsedQty) ? parsedQty : 1,
        expDate,
        notes,
      });

      await onDataMutated();
      setFeedback({
        type: 'success',
        message: isDirectItemZone
          ? `Item "${itemName}" pada ${activeZone?.name || 'zona'} berhasil dicatat.`
          : `Pallet ${normalizePalletCode(palletNo)} berhasil dicatat ke ${activeZone?.name || 'Peta SKU'}.`,
      });
      setPalletNo('');
      setItemName('');
      setQuantity('1');
      setExpDate('');
      setNotes('');
      if (isDirectItemZone) {
        itemInputRef.current?.focus();
      } else {
        palletInputRef.current?.focus();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menyimpan data Stock Opname.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (warehouses.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-2xl">
        <WarehouseIcon className="w-8 h-8 text-slate-400" />
        <h2 className="mt-4 text-lg font-semibold text-slate-900">Belum Ada Master Gudang</h2>
        <p className="mt-2 text-sm text-slate-600">
          {user.role === 'spv'
            ? 'Tambahkan nama gudang, PIC gudang, zona layout, dan daftar No. Pallet pada menu Master Data sebelum memulai Stock Opname.'
            : 'Gudang belum dikonfigurasi. Hubungi SPV untuk menambahkan Master Gudang dan layout zona terlebih dahulu.'}
        </p>
        {user.role === 'spv' && (
          <div className="mt-6">
            <button
              type="button"
              onClick={onOpenMasterData}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors cursor-pointer"
            >
              Buka Master Data
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Selection Bar: Warehouse & Date */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-end">
          <div className="md:col-span-6">
            <label htmlFor="so-warehouse" className="block text-xs font-medium text-slate-600 mb-1.5">
              Gudang Aktif
            </label>
            <div className="relative">
              <WarehouseIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="so-warehouse"
                value={selectedWarehouseId}
                onChange={(e) => onSelectWarehouse(e.target.value)}
                className="w-full h-10 pl-9 pr-3 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.code} — {wh.name}
                    {wh.location ? ` (${wh.location})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="so-date" className="block text-xs font-medium text-slate-600 mb-1.5">
              Tanggal Stock Opname
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="so-date"
                type="date"
                value={soDate}
                onChange={(e) => onChangeSoDate(e.target.value)}
                className="w-full h-10 pl-9 pr-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>
          </div>

          <div className="md:col-span-3 flex items-center justify-between md:justify-end gap-3">
            <button
              type="button"
              onClick={onOpenSkuMap}
              className="h-10 px-4 text-sm font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              Lihat Peta SKU Gudang
            </button>
          </div>
        </div>

        {activeWarehouse && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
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
              Zona Layout: {customZones.length} · Master Pallet: {warehouseMasterPallets.length}
            </span>
          </div>
        )}
      </div>

      {/* Main 2-Column Operational Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Barcode Scan & SKU Input Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
        >
          <div className="p-5 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {isDirectItemZone ? 'Pencatatan Item Langsung' : 'Pencatatan Pallet & SKU'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {activeWarehouse?.code} · {activeWarehouse?.name} · Tanggal {soDate}
              </p>
            </div>
            {!isDirectItemZone && (
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>Scan Kamera</span>
              </button>
            )}
          </div>

          <div className="p-5 space-y-5">
            {feedback && (
              <div
                className={`p-3.5 rounded-md border text-sm flex items-start gap-2.5 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {feedback.type === 'success' && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                )}
                <span>{feedback.message}</span>
              </div>
            )}

            {/* Custom Zone Selector */}
            <div>
              <label htmlFor="so-zone" className="block text-xs font-medium text-slate-700 mb-1.5">
                Zona Layout Penyimpanan
              </label>
              {customZones.length === 0 ? (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
                  Gudang ini belum memiliki zona Racking / Kontainer / Freezer / Chiller / Cold Storage.
                  Entri akan masuk ke Area Umum berbasis No. Pallet.
                </div>
              ) : (
                <div className="relative">
                  <Layers className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="so-zone"
                    value={selectedZoneId}
                    onChange={(e) => setSelectedZoneId(e.target.value)}
                    className="w-full h-10 pl-9 pr-3 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {customZones.map((zn) => (
                      <option key={zn.id} value={zn.id}>
                        {zn.name} — {ZONE_TYPE_META[zn.type].label} ({ZONE_TYPE_META[zn.type].storageLabel})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {isDirectItemZone ? (
              <div className="p-3 bg-sky-50 border border-sky-200 rounded-md text-xs text-sky-900">
                <strong>{activeZone?.name} ({ZONE_TYPE_META[activeZone!.type].label})</strong> menyimpan
                barang secara langsung tanpa No. Pallet. Silakan langsung masukkan Nama Item dan jumlahnya.
              </div>
            ) : (
              /* Pallet Barcode Input for Racking / Kontainer / Cold Storage */
              <div>
                <label htmlFor="pallet-no" className="block text-xs font-medium text-slate-700 mb-1.5">
                  No. Pallet (Barcode) *
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <ScanBarcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={palletInputRef}
                      id="pallet-no"
                      type="text"
                      list="master-pallet-datalist"
                      required={!isDirectItemZone}
                      maxLength={BLUEPRINT_LIMITS.PALLET_NO_MAX}
                      value={palletNo}
                      onChange={(e) => setPalletNo(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          itemInputRef.current?.focus();
                        }
                      }}
                      placeholder="Scan barcode atau pilih No. Pallet"
                      className="w-full h-11 pl-9 pr-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                    <datalist id="master-pallet-datalist">
                      {warehouseMasterPallets.map((mp) => (
                        <option key={mp.id} value={mp.palletNo} />
                      ))}
                    </datalist>
                  </div>
                </div>

                {quickPalletSamples.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-slate-500 mr-1">Pallet Tersedia:</span>
                    {quickPalletSamples.map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => {
                          setPalletNo(code);
                          itemInputRef.current?.focus();
                        }}
                        className={`px-2 py-1 text-xs font-mono border rounded transition-colors cursor-pointer ${
                          normalizedPallet === code
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                )}

                {normalizedPallet && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <div className="flex flex-wrap items-center gap-2">
                      {isRegisteredMasterPallet !== null && (
                        <span
                          className={
                            isRegisteredMasterPallet ? 'text-emerald-700 font-medium' : 'text-amber-700'
                          }
                        >
                          {isRegisteredMasterPallet
                            ? 'Terdaftar di Master Pallet'
                            : 'Belum ada di Master Pallet'}
                        </span>
                      )}
                    </div>
                    {existingPalletEntry && (
                      <button
                        type="button"
                        onClick={handleApplyExistingData}
                        className="text-blue-700 hover:underline font-medium cursor-pointer"
                      >
                        Terisi: {existingPalletEntry.itemName} ({existingPalletEntry.quantity}{' '}
                        {existingPalletEntry.unit}) — Muat data
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Item Name */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="item-name" className="block text-xs font-medium text-slate-700">
                  Nama Item / Barang *
                </label>
                {masterItems.length > 0 && (
                  <select
                    aria-label="Pilih dari Master Barang"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) {
                        handleSelectItemName(e.target.value);
                      }
                    }}
                    className="text-xs text-blue-700 font-medium bg-transparent border-none focus:outline-none cursor-pointer"
                  >
                    <option value="">Pilih dari Master Barang ({masterItems.length})</option>
                    {masterItems.map((it) => (
                      <option key={it.id} value={it.name}>
                        {it.name}
                        {it.defaultUnit ? ` (${it.defaultUnit})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <input
                ref={itemInputRef}
                id="item-name"
                type="text"
                list="master-items-datalist"
                required
                maxLength={BLUEPRINT_LIMITS.ITEM_NAME_MAX}
                value={itemName}
                onChange={(e) => handleSelectItemName(e.target.value)}
                placeholder="Ketik atau pilih nama barang"
                className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              <datalist id="master-items-datalist">
                {masterItems.map((it) => (
                  <option key={it.id} value={it.name} />
                ))}
              </datalist>
            </div>

            {/* Quantity, Unit & Expiry */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-4">
                <label htmlFor="item-qty" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Jumlah (Qty) *
                </label>
                <input
                  id="item-qty"
                  type="number"
                  min={0}
                  max={1000000}
                  step="any"
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="item-unit" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Satuan *
                </label>
                <select
                  id="item-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  {unitOptions.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                  <option value="Lainnya">Satuan Lainnya...</option>
                </select>
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="item-exp" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Tanggal Expired (Opsional)
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="item-exp"
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                  {expDate && (
                    <button
                      type="button"
                      onClick={() => setExpDate('')}
                      className="px-2.5 h-10 text-xs text-slate-600 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </div>
            </div>

            {unit === 'Lainnya' && (
              <div>
                <label htmlFor="custom-unit" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nama Satuan Kustom *
                </label>
                <input
                  id="custom-unit"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value)}
                  placeholder="Contoh: Pack, Ball, Lusin"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            )}

            <div>
              <label htmlFor="so-notes" className="block text-xs font-medium text-slate-700 mb-1.5">
                Catatan Pemeriksaan (Opsional)
              </label>
              <input
                id="so-notes"
                type="text"
                maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Kemasan utuh, suhu normal"
                className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>
          </div>

          <div className="px-5 py-4 bg-slate-50 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500">
              PIC Aktif: <strong className="text-slate-800">{user.displayName}</strong>
            </span>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <PackageCheck className="w-4 h-4" />
              <span>{isSubmitting ? 'Menyimpan...' : 'Simpan Hasil SO'}</span>
            </button>
          </div>
        </form>

        {/* Right: Live Session Log */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
          <div className="p-5 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Hasil SO Hari Ini</h2>
              <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                {soDate} · {sessionRecords.length} scan tercatat
              </p>
            </div>
          </div>

          {sessionRecords.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-slate-700">Belum ada scan untuk tanggal ini</p>
              <p className="mt-1 text-xs text-slate-500">
                Pilih zona dan catat pallet atau item langsung di formulir sebelah kiri.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-[540px] overflow-y-auto">
              {sessionRecords.map((rec) => {
                const exp = evaluateExpiry(rec.expDate, soDate);
                return (
                  <div key={rec.id} className="p-4 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-900">
                          {rec.entryMode === 'direct_item' ? 'Langsung' : rec.palletNo}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-600">{rec.zoneName}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {formatTimestampId(rec.createdAt)}
                        </span>
                        {rec.expDate && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span
                              className={
                                exp.status === 'expired'
                                  ? 'text-red-700 font-medium'
                                  : exp.status === 'soon'
                                  ? 'text-amber-700 font-medium'
                                  : 'text-slate-600'
                              }
                            >
                              Exp {rec.expDate} ({exp.label})
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-1 text-sm font-medium text-slate-900 truncate">{rec.itemName}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        <span className="font-mono tabular-nums font-medium text-slate-700">
                          {rec.quantity}
                        </span>{' '}
                        {rec.unit} · {rec.operatorName}
                      </p>
                    </div>
                    {(user.role === 'spv' || user.role === 'leader') && (
                      <button
                        type="button"
                        onClick={() => void deleteSoRecord(rec.id).then(() => onDataMutated())}
                        title="Hapus entri"
                        className="p-1.5 text-slate-400 hover:text-red-700 rounded transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onDetected={handleBarcodeScanned}
      />
    </div>
  );
}
