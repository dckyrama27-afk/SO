import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  MapPin,
  PackageCheck,
  Pencil,
  ScanBarcode,
  Trash2,
  Warehouse as WarehouseIcon,
  X,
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
import { deleteSoRecord, submitStockOpname, updateSoRecord } from '../services/wmsService';
import {
  BLUEPRINT_LIMITS,
  type MasterItem,
  type MasterPallet,
  type MasterUnit,
  type PalletSku,
  type SoRecord,
  type UserProfile,
  type Warehouse,
  type WarehouseZone,
} from '../types/wms';
import { BarcodeScannerModal } from './BarcodeScannerModal';

export interface ScanPrefillTarget {
  zoneId?: string;
  palletNo?: string;
  soDate?: string;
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
  const todayDate = getTodayLocalDate();
  const canEditRecords = user.role === 'spv' || user.role === 'leader';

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

  const [directZoneId, setDirectZoneId] = useState<string>('');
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

  // Inline edit state (SPV / Leader only)
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [editSoDate, setEditSoDate] = useState('');
  const [editItemName, setEditItemName] = useState('');
  const [editQty, setEditQty] = useState('1');
  const [editUnit, setEditUnit] = useState('');
  const [editExpDate, setEditExpDate] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const palletInputRef = useRef<HTMLInputElement | null>(null);
  const itemInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (soDate > todayDate) {
      onChangeSoDate(todayDate);
    }
  }, [soDate, todayDate, onChangeSoDate]);

  useEffect(() => {
    if (directZoneId && !customZones.some((z) => z.id === directZoneId && !isPalletZoneType(z.type))) {
      setDirectZoneId('');
    }
  }, [customZones, directZoneId]);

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
    const matchedDirectZone = prefillTarget.zoneId
      ? customZones.find((z) => z.id === prefillTarget.zoneId && !isPalletZoneType(z.type))
      : null;
    if (matchedDirectZone && !prefillTarget.palletNo) {
      setDirectZoneId(matchedDirectZone.id);
    } else {
      setDirectZoneId('');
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
  }, [prefillTarget, onClearPrefill, customZones]);

  const activeDirectZone = useMemo(
    () => customZones.find((z) => z.id === directZoneId && !isPalletZoneType(z.type)) || null,
    [customZones, directZoneId]
  );

  const isDirectItemZone = Boolean(activeDirectZone);
  const normalizedPallet = useMemo(() => normalizePalletCode(palletNo), [palletNo]);

  const warehouseMasterPallets = useMemo(() => {
    if (!activeWarehouse) return [];
    return masterPallets.filter((mp) => mp.warehouseId === activeWarehouse.id);
  }, [masterPallets, activeWarehouse]);

  const matchedMasterPallet = useMemo(() => {
    if (!normalizedPallet) return null;
    return (
      warehouseMasterPallets.find((mp) => mp.palletNo.toUpperCase() === normalizedPallet) || null
    );
  }, [warehouseMasterPallets, normalizedPallet]);

  // Storage racking/zone resolved automatically from Master Data
  const resolvedMasterZone: {
    zone: WarehouseZone | null;
    label: string;
  } = useMemo(() => {
    if (!normalizedPallet) {
      return { zone: null, label: 'Otomatis dari Master' };
    }
    if (matchedMasterPallet) {
      const byId = matchedMasterPallet.zoneId
        ? customZones.find((z) => z.id === matchedMasterPallet.zoneId) || null
        : null;
      const byName =
        !byId && matchedMasterPallet.zone && matchedMasterPallet.zone !== 'Overflow'
          ? customZones.find(
              (z) => z.name.toLowerCase() === matchedMasterPallet.zone.toLowerCase()
            ) || null
          : null;
      const found = byId || byName;
      if (found) {
        return { zone: found, label: found.name };
      }
      if (matchedMasterPallet.zone && matchedMasterPallet.zone !== 'Overflow') {
        return { zone: null, label: matchedMasterPallet.zone };
      }
    }
    const prefixZone = matchZoneForPalletCode(normalizedPallet, customZones);
    if (prefixZone) {
      return { zone: prefixZone, label: prefixZone.name };
    }
    return { zone: null, label: 'Area Umum' };
  }, [normalizedPallet, matchedMasterPallet, customZones]);

  // Per-date pallet occupancy: Pallet filled on date A is empty & fillable on date B
  const occupiedPalletSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeWarehouse) return set;
    for (const p of pallets) {
      if (
        p.warehouseId === activeWarehouse.id &&
        p.entryMode === 'pallet' &&
        p.status === 'occupied' &&
        p.lastSoDate === soDate &&
        p.palletNo
      ) {
        set.add(p.palletNo.toUpperCase());
      }
    }
    return set;
  }, [pallets, activeWarehouse, soDate]);

  const existingPalletEntry = useMemo(() => {
    if (!activeWarehouse || isDirectItemZone || !normalizedPallet) return null;
    return (
      pallets.find(
        (p) =>
          p.warehouseId === activeWarehouse.id &&
          p.entryMode === 'pallet' &&
          p.lastSoDate === soDate &&
          p.palletNo.toUpperCase() === normalizedPallet &&
          p.status === 'occupied'
      ) || null
    );
  }, [activeWarehouse, isDirectItemZone, normalizedPallet, pallets, soDate]);

  const isPalletAlreadyOccupied = !isDirectItemZone && Boolean(existingPalletEntry);
  const isFutureSoDate = Boolean(soDate && soDate > todayDate);

  const quickPalletSamples = useMemo(() => {
    return warehouseMasterPallets.slice(0, 16);
  }, [warehouseMasterPallets]);

  const sessionRecords = useMemo(() => {
    return soRecords
      .filter((r) => (!activeWarehouse || r.warehouseId === activeWarehouse.id) && r.soDate === soDate)
      .slice(0, 15);
  }, [soRecords, activeWarehouse, soDate]);

  const handleDateChange = (nextDate: string) => {
    if (nextDate > todayDate) {
      setFeedback({
        type: 'error',
        message: 'Tanggal tidak boleh melebihi hari ini.',
      });
      onChangeSoDate(todayDate);
      return;
    }
    setFeedback(null);
    onChangeSoDate(nextDate);
  };

  const handleSelectItemName = (nextName: string) => {
    setItemName(nextName);
    const matched = masterItems.find(
      (item) => item.name.toLowerCase() === nextName.trim().toLowerCase()
    );
    if (matched && matched.defaultUnit) {
      applyUnitSelection(matched.defaultUnit);
    }
  };

  const handleBarcodeScanned = (decoded: string) => {
    const clean = normalizePalletCode(decoded);
    setDirectZoneId('');
    setPalletNo(clean);
    setFeedback(null);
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
    if (soDate > todayDate) {
      setFeedback({
        type: 'error',
        message: 'Tanggal tidak boleh melebihi hari ini.',
      });
      return;
    }
    if (isPalletAlreadyOccupied && existingPalletEntry) {
      setFeedback({
        type: 'error',
        message: `Pallet ${existingPalletEntry.palletNo} pada ${soDate} sudah terisi (${existingPalletEntry.itemName}).`,
      });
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

      const res = await submitStockOpname({
        warehouseId: activeWarehouse.id,
        zoneId: isDirectItemZone ? directZoneId : '',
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
          ? `${itemName} disimpan ke ${res.pallet.zoneName}.`
          : `${res.pallet.palletNo} disimpan ke ${res.pallet.zoneName}.`,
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
        message: err instanceof Error ? err.message : 'Gagal menyimpan data SO.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const startEditRecord = (rec: SoRecord) => {
    setEditingRecordId(rec.id);
    setEditSoDate(rec.soDate);
    setEditItemName(rec.itemName);
    setEditQty(String(rec.quantity));
    setEditUnit(rec.unit);
    setEditExpDate(rec.expDate || '');
    setEditNotes(rec.notes || '');
  };

  const handleSaveRecordEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecordId) return;
    if (editSoDate > todayDate) {
      setFeedback({
        type: 'error',
        message: 'Tanggal tidak boleh melebihi hari ini.',
      });
      return;
    }
    setIsSavingEdit(true);
    setFeedback(null);
    try {
      const parsedQty = Number(editQty);
      await updateSoRecord(editingRecordId, {
        soDate: editSoDate,
        itemName: editItemName.trim(),
        unit: editUnit.trim(),
        quantity: Number.isFinite(parsedQty) ? parsedQty : 1,
        expDate: editExpDate,
        notes: editNotes.trim(),
      });
      await onDataMutated();
      setEditingRecordId(null);
      setFeedback({ type: 'success', message: 'Data SO diperbarui.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal memperbarui data SO.',
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  if (warehouses.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md">
        <WarehouseIcon className="w-7 h-7 text-slate-400" />
        <p className="mt-3 text-sm font-medium text-slate-900">Belum ada gudang</p>
        {user.role === 'spv' && (
          <button
            type="button"
            onClick={onOpenMasterData}
            className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            Buka Master Data
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Selection Bar: Warehouse & Date */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-6">
            <label htmlFor="so-warehouse" className="block text-xs font-medium text-slate-600 mb-1.5">
              Gudang
            </label>
            <div className="relative">
              <WarehouseIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="so-warehouse"
                value={selectedWarehouseId}
                onChange={(e) => {
                  onSelectWarehouse(e.target.value);
                  setDirectZoneId('');
                }}
                className="w-full h-10 pl-9 pr-3 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.name}
                    {wh.location ? ` (${wh.location})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="so-date" className="block text-xs font-medium text-slate-600 mb-1.5">
              Tanggal SO
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="so-date"
                type="date"
                max={todayDate}
                value={soDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="w-full h-10 pl-9 pr-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="md:col-span-3 flex items-center justify-end">
            <button
              type="button"
              onClick={onOpenSkuMap}
              className="w-full md:w-auto h-10 px-4 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              Peta SKU ({soDate})
            </button>
          </div>
        </div>

        {activeWarehouse && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 font-mono tabular-nums">
            <span>Master: {warehouseMasterPallets.length}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>Terisi ({soDate}): {occupiedPalletSet.size}</span>
          </div>
        )}
      </div>

      {/* Main 2-Column Operational Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200"
        >
          <div className="p-5 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {isDirectItemZone ? 'Input Item Langsung' : 'Input Pallet & SKU'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 font-mono">
                {activeWarehouse?.name} · {soDate}
              </p>
            </div>
            {!isDirectItemZone && (
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>Scan</span>
              </button>
            )}
          </div>

          <div className="p-5 space-y-4">
            {feedback && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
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

            {isFutureSoDate && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Tanggal tidak boleh melebihi hari ini.</span>
              </div>
            )}

            {isDirectItemZone && activeDirectZone ? (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3 text-xs text-slate-800">
                <span className="font-medium">
                  {activeDirectZone.name} ({ZONE_TYPE_META[activeDirectZone.type].label})
                </span>
                <button
                  type="button"
                  onClick={() => setDirectZoneId('')}
                  className="text-slate-900 font-semibold hover:underline shrink-0 cursor-pointer"
                >
                  Mode Pallet
                </button>
              </div>
            ) : (
              <div>
                <label htmlFor="pallet-no" className="block text-xs font-medium text-slate-700 mb-1.5">
                  No. Pallet *
                </label>
                <div className="relative">
                  <ScanBarcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={palletInputRef}
                    id="pallet-no"
                    type="text"
                    list="master-pallet-datalist"
                    required={!isDirectItemZone}
                    maxLength={BLUEPRINT_LIMITS.PALLET_NO_MAX}
                    value={palletNo}
                    onChange={(e) => {
                      setPalletNo(e.target.value);
                      setFeedback(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        itemInputRef.current?.focus();
                      }
                    }}
                    placeholder="Scan atau ketik No. Pallet"
                    className="w-full h-11 pl-9 pr-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <datalist id="master-pallet-datalist">
                    {warehouseMasterPallets.map((mp) => (
                      <option key={mp.id} value={mp.palletNo} />
                    ))}
                  </datalist>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    <strong className="text-slate-800">{resolvedMasterZone.label}</strong>
                  </span>
                  {normalizedPallet && (
                    <span className={matchedMasterPallet ? 'text-emerald-700' : 'text-amber-700'}>
                      {matchedMasterPallet ? 'Terdaftar' : 'Belum di Master'}
                    </span>
                  )}
                </div>

                {quickPalletSamples.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {quickPalletSamples.map((mp) => {
                      const isOccupied = occupiedPalletSet.has(mp.palletNo.toUpperCase());
                      const isSelected = normalizedPallet === mp.palletNo.toUpperCase();
                      return (
                        <button
                          key={mp.id}
                          type="button"
                          onClick={() => {
                            setPalletNo(mp.palletNo);
                            setFeedback(null);
                            if (!isOccupied) {
                              itemInputRef.current?.focus();
                            }
                          }}
                          className={`px-2 py-1 text-xs font-mono border rounded-md transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-slate-900 text-white border-slate-900'
                              : isOccupied
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          {mp.palletNo}
                        </button>
                      );
                    })}
                  </div>
                )}

                {isPalletAlreadyOccupied && existingPalletEntry && (
                  <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>{existingPalletEntry.palletNo}</strong> ({soDate}) sudah terisi:{' '}
                      <strong>{existingPalletEntry.itemName}</strong> ·{' '}
                      <span className="font-mono">
                        {existingPalletEntry.quantity} {existingPalletEntry.unit}
                      </span>
                    </span>
                  </div>
                )}
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="item-name" className="block text-xs font-medium text-slate-700">
                  Nama Barang *
                </label>
                {masterItems.length > 0 && (
                  <select
                    aria-label="Master Barang"
                    value=""
                    disabled={isPalletAlreadyOccupied}
                    onChange={(e) => {
                      if (e.target.value) {
                        handleSelectItemName(e.target.value);
                      }
                    }}
                    className="text-xs text-slate-700 font-medium bg-transparent border-none focus:outline-none cursor-pointer disabled:opacity-50"
                  >
                    <option value="">Master Barang ({masterItems.length})</option>
                    {masterItems.map((it) => (
                      <option key={it.id} value={it.name}>
                        {it.name}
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
                disabled={isPalletAlreadyOccupied}
                maxLength={BLUEPRINT_LIMITS.ITEM_NAME_MAX}
                value={itemName}
                onChange={(e) => handleSelectItemName(e.target.value)}
                placeholder="Nama barang"
                className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100 disabled:text-slate-500"
              />
              <datalist id="master-items-datalist">
                {masterItems.map((it) => (
                  <option key={it.id} value={it.name} />
                ))}
              </datalist>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-4">
                <label htmlFor="item-qty" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Qty *
                </label>
                <input
                  id="item-qty"
                  type="number"
                  min={0}
                  max={1000000}
                  step="any"
                  required
                  disabled={isPalletAlreadyOccupied}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="item-unit" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Satuan *
                </label>
                <select
                  id="item-unit"
                  disabled={isPalletAlreadyOccupied}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100 disabled:text-slate-500"
                >
                  {unitOptions.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                  <option value="Lainnya">Lainnya...</option>
                </select>
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="item-exp" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Expired
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="item-exp"
                    type="date"
                    disabled={isPalletAlreadyOccupied}
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                  {expDate && !isPalletAlreadyOccupied && (
                    <button
                      type="button"
                      onClick={() => setExpDate('')}
                      className="px-2.5 h-10 text-xs text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            </div>

            {unit === 'Lainnya' && (
              <div>
                <label htmlFor="custom-unit" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Satuan Kustom *
                </label>
                <input
                  id="custom-unit"
                  type="text"
                  required
                  disabled={isPalletAlreadyOccupied}
                  maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value)}
                  placeholder="Pack, Lusin"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100"
                />
              </div>
            )}

            <div>
              <label htmlFor="so-notes" className="block text-xs font-medium text-slate-700 mb-1.5">
                Catatan
              </label>
              <input
                id="so-notes"
                type="text"
                disabled={isPalletAlreadyOccupied}
                maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Opsional"
                className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="px-5 py-4 bg-slate-50 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500">{user.displayName}</span>
            <button
              type="submit"
              disabled={isSubmitting || isPalletAlreadyOccupied || isFutureSoDate}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <PackageCheck className="w-4 h-4" />
              <span>{isSubmitting ? 'Menyimpan...' : 'Simpan SO'}</span>
            </button>
          </div>
        </form>

        {/* Right: Session Log */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-5 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900">Input {soDate}</h2>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {sessionRecords.length}
            </span>
          </div>

          {sessionRecords.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Belum ada data pada tanggal ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-[540px] overflow-y-auto">
              {sessionRecords.map((rec) => {
                const exp = evaluateExpiry(rec.expDate, soDate);
                const isEditingThis = editingRecordId === rec.id;

                if (isEditingThis && canEditRecords) {
                  return (
                    <form
                      key={rec.id}
                      onSubmit={handleSaveRecordEdit}
                      className="p-4 bg-slate-50 space-y-3"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-slate-900">
                          {rec.entryMode === 'direct_item' ? 'Langsung' : rec.palletNo}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingRecordId(null)}
                          className="text-slate-500 hover:text-slate-800 cursor-pointer"
                          aria-label="Batal"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        type="text"
                        required
                        value={editItemName}
                        onChange={(e) => setEditItemName(e.target.value)}
                        placeholder="Nama barang"
                        className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          required
                          value={editQty}
                          onChange={(e) => setEditQty(e.target.value)}
                          className="h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                        />
                        <input
                          type="text"
                          required
                          value={editUnit}
                          onChange={(e) => setEditUnit(e.target.value)}
                          placeholder="Satuan"
                          className="h-9 px-2 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                        <input
                          type="date"
                          max={todayDate}
                          value={editSoDate}
                          onChange={(e) => setEditSoDate(e.target.value)}
                          className="h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="date"
                          value={editExpDate}
                          onChange={(e) => setEditExpDate(e.target.value)}
                          className="h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                        />
                        <input
                          type="text"
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Catatan"
                          className="h-9 px-2 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingRecordId(null)}
                          className="px-3 py-1.5 text-xs text-slate-600 border border-slate-300 bg-white rounded-lg cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          disabled={isSavingEdit}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg cursor-pointer"
                        >
                          {isSavingEdit ? 'Menyimpan...' : 'Simpan'}
                        </button>
                      </div>
                    </form>
                  );
                }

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
                              {rec.expDate}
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
                    {canEditRecords && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditRecord(rec)}
                          title="Edit"
                          className="p-1.5 text-slate-400 hover:text-slate-900 rounded cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteSoRecord(rec.id).then(() => onDataMutated())}
                          title="Hapus"
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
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
