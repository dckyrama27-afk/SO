import React, { useState } from 'react';
import { Check, Plus, Warehouse as WarehouseIcon } from 'lucide-react';
import { parseZonesList } from '../lib/palletUtils';
import { createWarehouse, initializeStandardWarehouses } from '../services/wmsService';
import { BLUEPRINT_LIMITS, type PalletSku, type Warehouse } from '../types/wms';

interface WarehouseManagerProps {
  warehouses: Warehouse[];
  pallets: PalletSku[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  onProceedToScan: () => void;
  onDataMutated: () => Promise<void>;
}

export function WarehouseManager({
  warehouses,
  pallets,
  selectedWarehouseId,
  onSelectWarehouse,
  onProceedToScan,
  onDataMutated,
}: WarehouseManagerProps) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [zones, setZones] = useState('A,B,C,D');
  const [baysPerZone, setBaysPerZone] = useState('8');
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingPresets, setIsLoadingPresets] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSaving(true);
    try {
      const newId = await createWarehouse({
        code,
        name,
        location,
        zones,
        baysPerZone: Number(baysPerZone),
      });
      await onDataMutated();
      onSelectWarehouse(newId);
      setCode('');
      setName('');
      setLocation('');
      setSuccessMsg('Gudang baru berhasil ditambahkan dan dipilih sebagai gudang aktif.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan gudang.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadPresets = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsLoadingPresets(true);
    try {
      await initializeStandardWarehouses();
      await onDataMutated();
      setSuccessMsg('Daftar gudang standar berhasil dimuat.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat gudang standar.');
    } finally {
      setIsLoadingPresets(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Registered Warehouses */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Daftar Fasilitas Gudang</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {warehouses.length} gudang terdaftar · Klik pilih untuk mengaktifkan
            </p>
          </div>
          {warehouses.length < 3 && (
            <button
              type="button"
              onClick={handleLoadPresets}
              disabled={isLoadingPresets}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              {isLoadingPresets ? 'Memuat...' : 'Muat Gudang Standar'}
            </button>
          )}
        </div>

        {warehouses.length === 0 ? (
          <div className="p-8 text-center">
            <WarehouseIcon className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="mt-2 text-sm text-slate-600">
              Belum ada gudang. Gunakan formulir di samping atau muat 3 gudang standar.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {warehouses.map((wh) => {
              const isSelected = wh.id === selectedWarehouseId;
              const zoneCount = parseZonesList(wh.zones).length;
              const capacity = zoneCount * wh.baysPerZone;
              const occupied = pallets.filter(
                (p) => p.warehouseId === wh.id && p.status === 'occupied'
              ).length;

              return (
                <div
                  key={wh.id}
                  className={`p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                    isSelected ? 'bg-blue-50/40' : 'hover:bg-slate-50'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-semibold text-slate-900">
                        {wh.code}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-sm font-semibold text-slate-900">{wh.name}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{wh.location}</p>
                    <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
                      Lorong {wh.zones} · {wh.baysPerZone} bay/lorong · Kapasitas {capacity} slot ·{' '}
                      {occupied} terisi
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isSelected ? (
                      <button
                        type="button"
                        onClick={onProceedToScan}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Aktif — Mulai Scan</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectWarehouse(wh.id)}
                        className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Pilih Gudang
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Add New Warehouse Form */}
      <form
        onSubmit={handleCreate}
        className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
      >
        <div className="p-5">
          <h2 className="text-base font-semibold text-slate-900">Tambah Gudang Baru</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Atur tata letak lorong dan jumlah bay untuk peta SKU otomatis.
          </p>
        </div>

        <div className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
              {successMsg}
            </div>
          )}

          <div>
            <label htmlFor="wh-code" className="block text-xs font-medium text-slate-700 mb-1.5">
              Kode Gudang *
            </label>
            <input
              id="wh-code"
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.WAREHOUSE_CODE_MAX}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Contoh: WH-D04"
              className="w-full h-10 px-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="wh-name" className="block text-xs font-medium text-slate-700 mb-1.5">
              Nama Gudang *
            </label>
            <input
              id="wh-name"
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.WAREHOUSE_NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Gudang Distribusi Surabaya"
              className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="wh-location" className="block text-xs font-medium text-slate-700 mb-1.5">
              Lokasi / Kota *
            </label>
            <input
              id="wh-location"
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Contoh: Kawasan SIER, Surabaya"
              className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="wh-zones" className="block text-xs font-medium text-slate-700 mb-1.5">
                Lorong / Zona (Koma) *
              </label>
              <input
                id="wh-zones"
                type="text"
                required
                maxLength={40}
                value={zones}
                onChange={(e) => setZones(e.target.value.toUpperCase())}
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
                value={baysPerZone}
                onChange={(e) => setBaysPerZone(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>

        <div className="px-5 py-4 bg-slate-50 flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isSaving ? 'Menyimpan...' : 'Simpan Gudang'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
