import React, { useMemo, useState } from 'react';
import {
  Check,
  Package,
  Plus,
  RotateCcw,
  Ruler,
  ScanBarcode,
  Trash2,
  UserPlus,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import { parseZonesList } from '../lib/palletUtils';
import {
  createMasterItem,
  createMasterPallets,
  createMasterUnit,
  createWarehouse,
  deleteMasterItem,
  deleteMasterPallet,
  deleteMasterUnit,
  deleteWarehouse,
  resetWmsData,
  updateWarehouse,
} from '../services/wmsService';
import {
  BLUEPRINT_LIMITS,
  type MasterItem,
  type MasterPallet,
  type MasterUnit,
  type PalletSku,
  type Warehouse,
} from '../types/wms';

interface MasterDataManagerProps {
  warehouses: Warehouse[];
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  pallets: PalletSku[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  onProceedToScan: () => void;
  onDataMutated: () => Promise<void>;
}

type MasterTab = 'warehouses' | 'pallets' | 'items' | 'units';

export function MasterDataManager({
  warehouses,
  masterItems,
  masterUnits,
  masterPallets,
  pallets,
  selectedWarehouseId,
  onSelectWarehouse,
  onProceedToScan,
  onDataMutated,
}: MasterDataManagerProps) {
  const [activeTab, setActiveTab] = useState<MasterTab>('warehouses');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Warehouse + PIC state
  const [whCode, setWhCode] = useState('');
  const [whName, setWhName] = useState('');
  const [whLocation, setWhLocation] = useState('');
  const [whZones, setWhZones] = useState('A,B,C,D');
  const [whBays, setWhBays] = useState('8');
  const [whPicsInput, setWhPicsInput] = useState('');
  const [addingPicWhId, setAddingPicWhId] = useState<string | null>(null);
  const [newPicName, setNewPicName] = useState('');

  // Master Pallet per Warehouse state
  const [palletWhId, setPalletWhId] = useState<string>(selectedWarehouseId || '');
  const [palletInput, setPalletInput] = useState('');
  const [rangePrefix, setRangePrefix] = useState('PLT-A');
  const [rangeStart, setRangeStart] = useState('1');
  const [rangeEnd, setRangeEnd] = useState('8');

  // Master Barang state
  const [itemName, setItemName] = useState('');
  const [itemDefaultUnit, setItemDefaultUnit] = useState('');

  // Master Satuan state
  const [unitName, setUnitName] = useState('');

  // Reset confirmation state
  const [confirmReset, setConfirmReset] = useState<'transactions' | 'all' | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const effectivePalletWhId = useMemo(() => {
    if (warehouses.some((w) => w.id === palletWhId)) return palletWhId;
    if (warehouses.some((w) => w.id === selectedWarehouseId)) return selectedWarehouseId;
    return warehouses[0]?.id || '';
  }, [warehouses, palletWhId, selectedWarehouseId]);

  const filteredMasterPallets = useMemo(() => {
    return masterPallets.filter((mp) => mp.warehouseId === effectivePalletWhId);
  }, [masterPallets, effectivePalletWhId]);

  const clearAlerts = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setIsBusy(true);
    try {
      const pics = whPicsInput
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p.length >= 2);
      const created = await createWarehouse({
        code: whCode,
        name: whName,
        location: whLocation,
        zones: whZones,
        baysPerZone: Number(whBays),
        pics,
      });
      await onDataMutated();
      onSelectWarehouse(created.id);
      setPalletWhId(created.id);
      setWhCode('');
      setWhName('');
      setWhLocation('');
      setWhPicsInput('');
      setSuccessMsg(`Gudang "${created.name}" berhasil disimpan.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan gudang.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddPicToWarehouse = async (wh: Warehouse) => {
    const clean = newPicName.trim();
    if (clean.length < 2) {
      setErrorMsg('Nama PIC minimal 2 karakter.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      const updatedPics = Array.from(new Set([...(wh.pics || []), clean]));
      await updateWarehouse(wh.id, { pics: updatedPics });
      await onDataMutated();
      setNewPicName('');
      setAddingPicWhId(null);
      setSuccessMsg(`PIC "${clean}" ditambahkan ke ${wh.name}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui PIC gudang.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemovePicFromWarehouse = async (wh: Warehouse, picToRemove: string) => {
    clearAlerts();
    setIsBusy(true);
    try {
      const updatedPics = (wh.pics || []).filter((p) => p !== picToRemove);
      await updateWarehouse(wh.id, { pics: updatedPics });
      await onDataMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus PIC.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteWarehouse = async (id: string) => {
    clearAlerts();
    setIsBusy(true);
    try {
      await deleteWarehouse(id);
      await onDataMutated();
      setSuccessMsg('Gudang berhasil dihapus.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus gudang.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddMasterPallets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectivePalletWhId) {
      setErrorMsg('Buat atau pilih gudang terlebih dahulu.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await createMasterPallets({
        warehouseId: effectivePalletWhId,
        palletNo: palletInput,
      });
      await onDataMutated();
      setPalletInput('');
      setSuccessMsg('Nomor pallet berhasil ditambahkan ke Master Gudang.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah nomor pallet.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleGeneratePalletRange = async () => {
    if (!effectivePalletWhId) {
      setErrorMsg('Buat atau pilih gudang terlebih dahulu.');
      return;
    }
    const start = Math.max(1, Number(rangeStart) || 1);
    const end = Math.min(99, Math.max(start, Number(rangeEnd) || start));
    const prefix = rangePrefix.trim().toUpperCase();
    if (!prefix) {
      setErrorMsg('Prefix nomor pallet wajib diisi (contoh: PLT-A).');
      return;
    }
    const list: string[] = [];
    for (let i = start; i <= end; i += 1) {
      list.push(`${prefix}${String(i).padStart(2, '0')}`);
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await createMasterPallets({
        warehouseId: effectivePalletWhId,
        palletNos: list,
      });
      await onDataMutated();
      setSuccessMsg(`${list.length} nomor pallet berhasil didaftarkan untuk gudang terpilih.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat daftar pallet.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setIsBusy(true);
    try {
      await createMasterItem(itemName, itemDefaultUnit);
      await onDataMutated();
      setItemName('');
      setItemDefaultUnit('');
      setSuccessMsg('Nama barang berhasil ditambahkan ke Master Data.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan barang.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreateUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setIsBusy(true);
    try {
      await createMasterUnit(unitName);
      await onDataMutated();
      setUnitName('');
      setSuccessMsg('Satuan berhasil ditambahkan ke Master Data.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan satuan.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmReset = async (scope: 'transactions' | 'all') => {
    clearAlerts();
    setIsBusy(true);
    try {
      await resetWmsData(scope);
      await onDataMutated();
      setConfirmReset(null);
      setSuccessMsg(
        scope === 'all'
          ? 'Seluruh data transaksi dan Master Data berhasil direset.'
          : 'Seluruh riwayat SO dan status pallet berhasil direset.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset data.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(
            [
              { id: 'warehouses', label: `Gudang & PIC (${warehouses.length})`, icon: WarehouseIcon },
              { id: 'pallets', label: `No. Pallet (${masterPallets.length})`, icon: ScanBarcode },
              { id: 'items', label: `Nama Barang (${masterItems.length})`, icon: Package },
              { id: 'units', label: `Nama Satuan (${masterUnits.length})`, icon: Ruler },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  clearAlerts();
                }}
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {confirmReset ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-red-700 font-medium">
                {confirmReset === 'all' ? 'Hapus semua master & SO?' : 'Hapus semua riwayat SO?'}
              </span>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleConfirmReset(confirmReset)}
                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-700 rounded hover:bg-red-800 cursor-pointer"
              >
                Ya, Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(null)}
                className="px-2.5 py-1.5 text-xs text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setConfirmReset('transactions')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Riwayat SO</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset('all')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset Semua</span>
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
          {successMsg}
        </div>
      )}

      {/* TAB 1: GUDANG & PIC */}
      {activeTab === 'warehouses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            <div className="p-5">
              <h2 className="text-base font-semibold text-slate-900">
                Daftar Gudang &amp; PIC Penanggung Jawab
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Setiap gudang memiliki PIC dan daftar No. Pallet tersendiri.
              </p>
            </div>

            {warehouses.length === 0 ? (
              <div className="p-8 text-center">
                <WarehouseIcon className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="mt-2 text-sm text-slate-700 font-medium">Belum ada gudang terdaftar</p>
                <p className="mt-1 text-xs text-slate-500">
                  Tambahkan nama gudang dan PIC pada formulir di samping kanan.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {warehouses.map((wh) => {
                  const isSelected = wh.id === selectedWarehouseId;
                  const zoneCount = parseZonesList(wh.zones).length;
                  const registeredPalletsCount = masterPallets.filter(
                    (mp) => mp.warehouseId === wh.id
                  ).length;
                  const occupied = pallets.filter(
                    (p) => p.warehouseId === wh.id && p.status === 'occupied'
                  ).length;

                  return (
                    <div
                      key={wh.id}
                      className={`p-5 space-y-3 ${isSelected ? 'bg-blue-50/30' : ''}`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono font-semibold text-slate-900">
                              {wh.code}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-sm font-semibold text-slate-900">{wh.name}</span>
                          </div>
                          {wh.location && (
                            <p className="mt-0.5 text-xs text-slate-600">{wh.location}</p>
                          )}
                          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                            Lorong {wh.zones} ({zoneCount * wh.baysPerZone} slot rak) ·{' '}
                            {registeredPalletsCount} No. Pallet Master · {occupied} terisi
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isSelected ? (
                            <button
                              type="button"
                              onClick={onProceedToScan}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Aktif — Scan SO</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectWarehouse(wh.id)}
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                            >
                              Pilih Gudang
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setPalletWhId(wh.id);
                              setActiveTab('pallets');
                            }}
                            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                          >
                            Atur Pallet
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteWarehouse(wh.id)}
                            title="Hapus gudang"
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* PICs assigned to this warehouse */}
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-slate-500 font-medium">PIC Gudang:</span>
                        {(!wh.pics || wh.pics.length === 0) && (
                          <span className="text-slate-400">Belum ditetapkan</span>
                        )}
                        {(wh.pics || []).map((pic) => (
                          <span
                            key={pic}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-slate-800"
                          >
                            <span>{pic}</span>
                            <button
                              type="button"
                              onClick={() => void handleRemovePicFromWarehouse(wh, pic)}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                              aria-label={`Hapus PIC ${pic}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}

                        {addingPicWhId === wh.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="text"
                              value={newPicName}
                              onChange={(e) => setNewPicName(e.target.value)}
                              placeholder="Nama PIC..."
                              className="h-7 px-2 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleAddPicToWarehouse(wh)}
                              className="h-7 px-2.5 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 cursor-pointer"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingPicWhId(null);
                                setNewPicName('');
                              }}
                              className="h-7 px-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setAddingPicWhId(wh.id);
                              setNewPicName('');
                            }}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Tambah PIC</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreateWarehouse}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
          >
            <div className="p-5">
              <h2 className="text-base font-semibold text-slate-900">Tambah Master Gudang</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Isi nama gudang dan PIC penanggung jawabnya.
              </p>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label htmlFor="wh-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nama Gudang *
                </label>
                <input
                  id="wh-name"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX}
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder="Contoh: Gudang Bahan Baku A"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label htmlFor="wh-pics" className="block text-xs font-medium text-slate-700 mb-1.5">
                  PIC Gudang (pisahkan koma jika lebih dari satu)
                </label>
                <input
                  id="wh-pics"
                  type="text"
                  value={whPicsInput}
                  onChange={(e) => setWhPicsInput(e.target.value)}
                  placeholder="Contoh: Budi, Andi"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="wh-code" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Kode Gudang (Opsional)
                  </label>
                  <input
                    id="wh-code"
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.WAREHOUSE_CODE_MAX}
                    value={whCode}
                    onChange={(e) => setWhCode(e.target.value.toUpperCase())}
                    placeholder="Otomatis / WH-01"
                    className="w-full h-10 px-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="wh-loc" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Lokasi (Opsional)
                  </label>
                  <input
                    id="wh-loc"
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX}
                    value={whLocation}
                    onChange={(e) => setWhLocation(e.target.value)}
                    placeholder="Area / Kota"
                    className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="wh-zones" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Lorong Peta SKU *
                  </label>
                  <input
                    id="wh-zones"
                    type="text"
                    required
                    maxLength={40}
                    value={whZones}
                    onChange={(e) => setWhZones(e.target.value.toUpperCase())}
                    placeholder="A,B,C,D"
                    className="w-full h-10 px-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="wh-bays" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Bay per Lorong *
                  </label>
                  <input
                    id="wh-bays"
                    type="number"
                    min={4}
                    max={16}
                    required
                    value={whBays}
                    onChange={(e) => setWhBays(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-4 bg-slate-50 flex justify-end">
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Simpan Gudang</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: NO. PALLET PER GUDANG */}
      {activeTab === 'pallets' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Master No. Pallet per Gudang
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {filteredMasterPallets.length} nomor pallet terdaftar pada gudang dipilih
                </p>
              </div>
              <select
                aria-label="Pilih Gudang untuk Master Pallet"
                value={effectivePalletWhId}
                onChange={(e) => setPalletWhId(e.target.value)}
                className="h-9 px-3 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {warehouses.length === 0 && <option value="">Belum ada gudang</option>}
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.code} — {wh.name}
                  </option>
                ))}
              </select>
            </div>

            {filteredMasterPallets.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Belum ada No. Pallet terdaftar untuk gudang ini. Tambahkan melalui formulir di kanan.
              </div>
            ) : (
              <div className="p-5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-[480px] overflow-y-auto">
                {filteredMasterPallets.map((mp) => (
                  <div
                    key={mp.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-semibold text-slate-900 truncate">
                        {mp.palletNo}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {mp.zone === 'Overflow' ? 'Overflow' : `Lorong ${mp.zone} · Bay ${mp.bay}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteMasterPallet(mp.id).then(() => onDataMutated())}
                      className="p-1 text-slate-400 hover:text-red-700 cursor-pointer shrink-0"
                      title="Hapus No. Pallet"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={handleAddMasterPallets}
              className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
            >
              <div className="p-5">
                <h2 className="text-base font-semibold text-slate-900">Tambah No. Pallet</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Masukkan satu atau beberapa nomor pallet (pisahkan dengan koma atau baris baru).
                </p>
              </div>
              <div className="p-5 space-y-4">
                <div>
                  <label
                    htmlFor="mp-input"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    No. Pallet *
                  </label>
                  <textarea
                    id="mp-input"
                    rows={3}
                    required
                    value={palletInput}
                    onChange={(e) => setPalletInput(e.target.value)}
                    placeholder="Contoh: PLT-A01, PLT-A02, P-105"
                    className="w-full p-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
              <div className="px-5 py-4 bg-slate-50 flex justify-end">
                <button
                  type="submit"
                  disabled={isBusy || !effectivePalletWhId}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Simpan No. Pallet</span>
                </button>
              </div>
            </form>

            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
              <div className="p-5">
                <h3 className="text-sm font-semibold text-slate-900">Buat Rentang Pallet Cepat</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Buat nomor urut otomatis untuk gudang yang dipilih.
                </p>
              </div>
              <div className="p-5 grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="rng-prefix" className="block text-xs text-slate-600 mb-1">
                    Prefix
                  </label>
                  <input
                    id="rng-prefix"
                    type="text"
                    value={rangePrefix}
                    onChange={(e) => setRangePrefix(e.target.value.toUpperCase())}
                    className="w-full h-9 px-2.5 text-xs font-mono uppercase border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="rng-start" className="block text-xs text-slate-600 mb-1">
                    Dari No.
                  </label>
                  <input
                    id="rng-start"
                    type="number"
                    min={1}
                    max={99}
                    value={rangeStart}
                    onChange={(e) => setRangeStart(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="rng-end" className="block text-xs text-slate-600 mb-1">
                    Sampai No.
                  </label>
                  <input
                    id="rng-end"
                    type="number"
                    min={1}
                    max={99}
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="px-5 py-3.5 bg-slate-50 flex justify-end">
                <button
                  type="button"
                  disabled={isBusy || !effectivePalletWhId}
                  onClick={() => void handleGeneratePalletRange()}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  Generate Daftar Pallet
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: NAMA BARANG */}
      {activeTab === 'items' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            <div className="p-5">
              <h2 className="text-base font-semibold text-slate-900">Master Nama Barang</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {masterItems.length} barang terdaftar untuk pilihan cepat saat Scan SO.
              </p>
            </div>
            {masterItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Belum ada Master Barang. Tambahkan nama barang pada formulir di samping.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[500px] overflow-y-auto">
                {masterItems.map((it) => (
                  <div
                    key={it.id}
                    className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">{it.name}</p>
                      {it.defaultUnit && (
                        <p className="text-xs text-slate-500">Satuan default: {it.defaultUnit}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteMasterItem(it.id).then(() => onDataMutated())}
                      className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      title="Hapus barang"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreateItem}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
          >
            <div className="p-5">
              <h2 className="text-base font-semibold text-slate-900">Tambah Nama Barang</h2>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label htmlFor="mi-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nama Barang *
                </label>
                <input
                  id="mi-name"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.ITEM_NAME_MAX}
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="Contoh: Gula Pasir Kemasan 1 Kg"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label htmlFor="mi-unit" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Satuan Default (Opsional)
                </label>
                <input
                  id="mi-unit"
                  type="text"
                  list="master-unit-options"
                  maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                  value={itemDefaultUnit}
                  onChange={(e) => setItemDefaultUnit(e.target.value)}
                  placeholder="Contoh: Karton / Sak / Box"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <datalist id="master-unit-options">
                  {masterUnits.map((u) => (
                    <option key={u.id} value={u.name} />
                  ))}
                </datalist>
              </div>
            </div>
            <div className="px-5 py-4 bg-slate-50 flex justify-end">
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Simpan Barang</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 4: NAMA SATUAN */}
      {activeTab === 'units' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            <div className="p-5">
              <h2 className="text-base font-semibold text-slate-900">Master Nama Satuan</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {masterUnits.length} satuan terdaftar untuk dropdown saat input SO.
              </p>
            </div>
            {masterUnits.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Belum ada Master Satuan. Tambahkan satuan seperti Karton, Box, Pcs, Sak, atau Kg.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[500px] overflow-y-auto">
                {masterUnits.map((u) => (
                  <div
                    key={u.id}
                    className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50"
                  >
                    <span className="text-sm font-medium text-slate-900">{u.name}</span>
                    <button
                      type="button"
                      onClick={() => void deleteMasterUnit(u.id).then(() => onDataMutated())}
                      className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      title="Hapus satuan"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreateUnit}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
          >
            <div className="p-5">
              <h2 className="text-base font-semibold text-slate-900">Tambah Nama Satuan</h2>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label htmlFor="mu-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nama Satuan *
                </label>
                <input
                  id="mu-name"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  placeholder="Contoh: Karton, Box, Sak, Pcs"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
            <div className="px-5 py-4 bg-slate-50 flex justify-end">
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Simpan Satuan</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
