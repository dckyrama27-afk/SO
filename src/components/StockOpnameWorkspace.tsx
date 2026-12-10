import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  CheckCircle2,
  MapPin,
  PackageCheck,
  ScanBarcode,
  Trash2,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import {
  evaluateExpiry,
  formatSlotCode,
  formatTimestampId,
  normalizePalletCode,
  parsePalletCoordinate,
  parseZonesList,
} from '../lib/palletUtils';
import { deleteSoRecord, initializeStandardWarehouses, submitStockOpname } from '../services/wmsService';
import {
  BLUEPRINT_LIMITS,
  type PalletSku,
  type SoRecord,
  type UserProfile,
  type Warehouse,
} from '../types/wms';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface StockOpnameWorkspaceProps {
  user: UserProfile;
  warehouses: Warehouse[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  soDate: string;
  onChangeSoDate: (date: string) => void;
  pallets: PalletSku[];
  soRecords: SoRecord[];
  prefillPalletNo: string | null;
  onClearPrefill: () => void;
  onOpenSkuMap: () => void;
  onOpenWarehouses: () => void;
  onDataMutated: () => Promise<void>;
}

const STANDARD_UNITS = ['Karton', 'Box', 'Pcs', 'Sak', 'Drum', 'Kg', 'Liter', 'Pallet'];

export function StockOpnameWorkspace({
  user,
  warehouses,
  selectedWarehouseId,
  onSelectWarehouse,
  soDate,
  onChangeSoDate,
  pallets,
  soRecords,
  prefillPalletNo,
  onClearPrefill,
  onOpenSkuMap,
  onOpenWarehouses,
  onDataMutated,
}: StockOpnameWorkspaceProps) {
  const [palletNo, setPalletNo] = useState('');
  const [itemName, setItemName] = useState('');
  const [quantity, setQuantity] = useState<string>('1');
  const [unit, setUnit] = useState('Karton');
  const [customUnit, setCustomUnit] = useState('');
  const [expDate, setExpDate] = useState('');
  const [notes, setNotes] = useState('');
  const [zoneOverride, setZoneOverride] = useState<string>('');
  const [bayOverride, setBayOverride] = useState<string>('');

  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isInitializingWh, setIsInitializingWh] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const palletInputRef = useRef<HTMLInputElement | null>(null);
  const itemInputRef = useRef<HTMLInputElement | null>(null);

  const activeWarehouse = useMemo(
    () => warehouses.find((w) => w.id === selectedWarehouseId) || null,
    [warehouses, selectedWarehouseId]
  );

  useEffect(() => {
    if (prefillPalletNo) {
      setPalletNo(prefillPalletNo);
      onClearPrefill();
      itemInputRef.current?.focus();
    }
  }, [prefillPalletNo, onClearPrefill]);

  const normalizedPallet = useMemo(() => normalizePalletCode(palletNo), [palletNo]);

  const existingPalletEntry = useMemo(() => {
    if (!activeWarehouse || !normalizedPallet) return null;
    return (
      pallets.find(
        (p) =>
          p.warehouseId === activeWarehouse.id &&
          p.palletNo.toUpperCase() === normalizedPallet &&
          p.status === 'occupied'
      ) || null
    );
  }, [activeWarehouse, normalizedPallet, pallets]);

  const autoCoord = useMemo(() => {
    if (!activeWarehouse || !normalizedPallet) return { zone: 'Overflow', bay: 0 };
    return parsePalletCoordinate(
      normalizedPallet,
      activeWarehouse.zones,
      activeWarehouse.baysPerZone
    );
  }, [activeWarehouse, normalizedPallet]);

  const availableZones = useMemo(() => {
    if (!activeWarehouse) return [];
    return parseZonesList(activeWarehouse.zones);
  }, [activeWarehouse]);

  const quickPalletSamples = useMemo(() => {
    if (!activeWarehouse) return [];
    const zones = parseZonesList(activeWarehouse.zones);
    const list: string[] = [];
    for (const z of zones.slice(0, 2)) {
      for (let b = 1; b <= Math.min(4, activeWarehouse.baysPerZone); b += 1) {
        list.push(`PLT-${z}${String(b).padStart(2, '0')}`);
      }
    }
    return list;
  }, [activeWarehouse]);

  const sessionRecords = useMemo(() => {
    return soRecords
      .filter((r) => (!activeWarehouse || r.warehouseId === activeWarehouse.id) && r.soDate === soDate)
      .slice(0, 12);
  }, [soRecords, activeWarehouse, soDate]);

  const handleApplyExistingData = () => {
    if (!existingPalletEntry) return;
    setItemName(existingPalletEntry.itemName);
    setQuantity(String(existingPalletEntry.quantity));
    if (STANDARD_UNITS.includes(existingPalletEntry.unit)) {
      setUnit(existingPalletEntry.unit);
      setCustomUnit('');
    } else {
      setUnit('Lainnya');
      setCustomUnit(existingPalletEntry.unit);
    }
    setExpDate(existingPalletEntry.expDate || '');
  };

  const handleBarcodeScanned = (decoded: string) => {
    const clean = normalizePalletCode(decoded);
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

    const effectiveUnit = unit === 'Lainnya' ? customUnit.trim() : unit;
    if (!effectiveUnit) {
      setFeedback({ type: 'error', message: 'Satuan item wajib diisi.' });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);
    try {
      const parsedQty = Number(quantity);
      const parsedBay =
        zoneOverride && zoneOverride !== 'Overflow' && bayOverride
          ? Number(bayOverride)
          : undefined;

      await submitStockOpname({
        warehouseId: activeWarehouse.id,
        soDate,
        palletNo,
        itemName,
        unit: effectiveUnit,
        quantity: Number.isFinite(parsedQty) ? parsedQty : 1,
        expDate,
        notes,
        zoneOverride: zoneOverride || undefined,
        bayOverride: parsedBay,
      });

      await onDataMutated();
      setFeedback({
        type: 'success',
        message: `Pallet ${normalizePalletCode(palletNo)} berhasil dicatat ke riwayat SO dan peta SKU.`,
      });
      setPalletNo('');
      setItemName('');
      setQuantity('1');
      setExpDate('');
      setNotes('');
      setZoneOverride('');
      setBayOverride('');
      palletInputRef.current?.focus();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menyimpan data Stock Opname.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInitStandardWarehouses = async () => {
    setIsInitializingWh(true);
    setFeedback(null);
    try {
      await initializeStandardWarehouses();
      await onDataMutated();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal memuat daftar gudang.',
      });
    } finally {
      setIsInitializingWh(false);
    }
  };

  if (warehouses.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-2xl">
        <WarehouseIcon className="w-8 h-8 text-slate-400" />
        <h2 className="mt-4 text-lg font-semibold text-slate-900">Belum Ada Gudang Terdaftar</h2>
        <p className="mt-2 text-sm text-slate-600">
          Tambahkan fasilitas gudang atau muat konfigurasi gudang standar sebelum memulai proses Stock Opname.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleInitStandardWarehouses}
            disabled={isInitializingWh}
            className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {isInitializingWh ? 'Menyiapkan Gudang...' : 'Muat 3 Gudang Standar'}
          </button>
          <button
            type="button"
            onClick={onOpenWarehouses}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Tambah Gudang Manual
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Selection Bar: Warehouse & Date */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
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
                    {wh.code} — {wh.name} ({wh.location})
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
              <h2 className="text-base font-semibold text-slate-900">Pencatatan Pallet &amp; SKU</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {activeWarehouse?.code} · {activeWarehouse?.name} · Tanggal {soDate}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Scan Kamera</span>
            </button>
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

            {/* Pallet Barcode Input */}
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
                    required
                    maxLength={BLUEPRINT_LIMITS.PALLET_NO_MAX}
                    value={palletNo}
                    onChange={(e) => setPalletNo(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        itemInputRef.current?.focus();
                      }
                    }}
                    placeholder="Pindai atau ketik contoh: PLT-A01"
                    className="w-full h-11 pl-9 pr-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
              </div>

              {quickPalletSamples.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-slate-500 mr-1">Slot cepat:</span>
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
                  <div className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    <span>
                      Posisi Peta:{' '}
                      <strong className="font-mono text-slate-900">
                        {zoneOverride
                          ? formatSlotCode(zoneOverride, Number(bayOverride || 0))
                          : formatSlotCode(autoCoord.zone, autoCoord.bay)}
                      </strong>
                    </span>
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

            {/* Item Name */}
            <div>
              <label htmlFor="item-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Item / SKU *
              </label>
              <input
                ref={itemInputRef}
                id="item-name"
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.ITEM_NAME_MAX}
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="Contoh: Minyak Goreng Kemasan 2L"
                className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            {/* Quantity & Unit */}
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
                  {STANDARD_UNITS.map((u) => (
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

            {/* Optional Rack Override + Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-5">
                <label htmlFor="zone-override" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Penempatan Rak (Opsional)
                </label>
                <div className="flex gap-2">
                  <select
                    id="zone-override"
                    value={zoneOverride}
                    onChange={(e) => {
                      setZoneOverride(e.target.value);
                      if (!e.target.value || e.target.value === 'Overflow') {
                        setBayOverride('');
                      } else if (!bayOverride) {
                        setBayOverride('1');
                      }
                    }}
                    className="flex-1 h-10 px-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="">Otomatis dari No. Pallet</option>
                    {availableZones.map((z) => (
                      <option key={z} value={z}>
                        Lorong {z}
                      </option>
                    ))}
                    <option value="Overflow">Area Overflow</option>
                  </select>

                  {zoneOverride && zoneOverride !== 'Overflow' && activeWarehouse && (
                    <select
                      aria-label="Bay Rak"
                      value={bayOverride}
                      onChange={(e) => setBayOverride(e.target.value)}
                      className="w-24 h-10 px-2.5 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {Array.from({ length: activeWarehouse.baysPerZone }, (_, i) => i + 1).map(
                        (bayNum) => (
                          <option key={bayNum} value={String(bayNum)}>
                            Bay {String(bayNum).padStart(2, '0')}
                          </option>
                        )
                      )}
                    </select>
                  )}
                </div>
              </div>

              <div className="sm:col-span-7">
                <label htmlFor="so-notes" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Catatan Pemeriksaan (Opsional)
                </label>
                <input
                  id="so-notes"
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Contoh: Kemasan utuh, segel baik"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>
          </div>

          <div className="px-5 py-4 bg-slate-50 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500">
              Petugas: <strong className="text-slate-800">{user.displayName || user.email}</strong>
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
                Pindai barcode pallet di formulir sebelah kiri untuk mulai mencatat stok opname.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-[540px] overflow-y-auto">
              {sessionRecords.map((rec) => {
                const exp = evaluateExpiry(rec.expDate, soDate);
                return (
                  <div key={rec.id} className="p-4 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-900">{rec.palletNo}</span>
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
                    {(rec.operatorUid === user.uid || user.role === 'supervisor') && (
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
