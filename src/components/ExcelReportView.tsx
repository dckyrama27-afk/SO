import { useMemo, useState } from 'react';
import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import { Calendar, FileSpreadsheet, UserCheck, Warehouse as WarehouseIcon } from 'lucide-react';
import {
  ZONE_TYPE_META,
  evaluateExpiry,
  formatTimestampId,
  getMonthStartLocalDate,
  getTodayLocalDate,
} from '../lib/palletUtils';
import type {
  MasterItem,
  MasterPallet,
  MasterUnit,
  PalletSku,
  SoRecord,
  Warehouse,
} from '../types/wms';

interface ExcelReportViewProps {
  warehouses: Warehouse[];
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  pallets: PalletSku[];
  soRecords: SoRecord[];
}

type PreviewTab = 'so' | 'map' | 'summary';

function headerCell(label: string) {
  return {
    value: label,
    fontWeight: 'bold' as const,
    backgroundColor: '#F1F5F9',
    textColor: '#0F172A',
    type: String,
  };
}

export function ExcelReportView({
  warehouses,
  masterItems,
  masterUnits,
  masterPallets,
  pallets,
  soRecords,
}: ExcelReportViewProps) {
  const [startDate, setStartDate] = useState<string>(getMonthStartLocalDate);
  const [endDate, setEndDate] = useState<string>(getTodayLocalDate);
  const [warehouseId, setWarehouseId] = useState<string>('all');
  const [picFilter, setPicFilter] = useState<string>('all');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('so');
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const availablePics = useMemo(() => {
    const names = new Set<string>();
    for (const wh of warehouses) {
      for (const pic of wh.pics || []) {
        if (pic) names.add(pic);
      }
    }
    for (const r of soRecords) {
      if (r.operatorName) names.add(r.operatorName);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'id'));
  }, [warehouses, soRecords]);

  const warehouseMap = useMemo(() => {
    const map = new Map<string, Warehouse>();
    for (const wh of warehouses) map.set(wh.id, wh);
    return map;
  }, [warehouses]);

  const filteredSoRecords = useMemo(() => {
    return soRecords.filter((r) => {
      if (warehouseId !== 'all' && r.warehouseId !== warehouseId) return false;
      if (startDate && r.soDate < startDate) return false;
      if (endDate && r.soDate > endDate) return false;
      if (picFilter !== 'all' && r.operatorName.toLowerCase() !== picFilter.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [soRecords, warehouseId, startDate, endDate, picFilter]);

  const filteredOccupiedPallets = useMemo(() => {
    return pallets.filter((p) => {
      if (p.status !== 'occupied') return false;
      if (warehouseId !== 'all' && p.warehouseId !== warehouseId) return false;
      if (picFilter !== 'all' && p.operatorName.toLowerCase() !== picFilter.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [pallets, warehouseId, picFilter]);

  const itemSummaryRows = useMemo(() => {
    const agg = new Map<
      string,
      { warehouseName: string; itemName: string; unit: string; totalQty: number; slotCount: number }
    >();
    for (const p of filteredOccupiedPallets) {
      const whName = warehouseMap.get(p.warehouseId)?.name || p.warehouseId;
      const key = `${p.warehouseId}__${p.itemName.toLowerCase()}__${p.unit.toLowerCase()}`;
      const existing = agg.get(key);
      if (existing) {
        existing.totalQty += Number(p.quantity || 0);
        existing.slotCount += 1;
      } else {
        agg.set(key, {
          warehouseName: whName,
          itemName: p.itemName,
          unit: p.unit,
          totalQty: Number(p.quantity || 0),
          slotCount: 1,
        });
      }
    }
    return Array.from(agg.values()).sort((a, b) =>
      `${a.warehouseName} ${a.itemName}`.localeCompare(`${b.warehouseName} ${b.itemName}`, 'id')
    );
  }, [filteredOccupiedPallets, warehouseMap]);

  const handleDownloadExcel = async () => {
    setIsExporting(true);
    setExportStatus(null);
    try {
      const soHeader: Row = [
        headerCell('No'),
        headerCell('Tanggal SO'),
        headerCell('Waktu Input'),
        headerCell('Gudang'),
        headerCell('Zona'),
        headerCell('Tipe Zona'),
        headerCell('No. Pallet'),
        headerCell('Nama Barang / SKU'),
        headerCell('Qty'),
        headerCell('Satuan'),
        headerCell('Expired'),
        headerCell('Status Exp'),
        headerCell('PIC Input'),
        headerCell('Catatan'),
      ];
      const soBody: Row[] = filteredSoRecords.map((r, idx) => {
        const exp = evaluateExpiry(r.expDate);
        return [
          { value: idx + 1, type: Number },
          { value: r.soDate, type: String },
          { value: formatTimestampId(r.createdAt), type: String },
          { value: r.warehouseName, type: String },
          { value: r.zoneName || 'Area Umum', type: String },
          { value: ZONE_TYPE_META[r.zoneType]?.label || r.zoneType, type: String },
          { value: r.entryMode === 'direct_item' ? 'Langsung' : r.palletNo, type: String },
          { value: r.itemName, type: String },
          { value: Number(r.quantity || 0), type: Number },
          { value: r.unit, type: String },
          { value: r.expDate || '-', type: String },
          { value: r.expDate ? exp.label : '-', type: String },
          { value: r.operatorName, type: String },
          { value: r.notes || '-', type: String },
        ];
      });

      const mapHeader: Row = [
        headerCell('No'),
        headerCell('Gudang'),
        headerCell('PIC Gudang'),
        headerCell('Zona'),
        headerCell('Tipe Zona'),
        headerCell('No. Pallet'),
        headerCell('Nama Barang / SKU'),
        headerCell('Qty'),
        headerCell('Satuan'),
        headerCell('Expired'),
        headerCell('SO Terakhir'),
        headerCell('PIC SO'),
      ];
      const mapBody: Row[] = filteredOccupiedPallets.map((p, idx) => {
        const wh = warehouseMap.get(p.warehouseId);
        return [
          { value: idx + 1, type: Number },
          { value: wh ? `${wh.code} - ${wh.name}` : p.warehouseId, type: String },
          { value: wh?.pics?.join(', ') || '-', type: String },
          { value: p.zoneName || 'Area Umum', type: String },
          { value: ZONE_TYPE_META[p.zoneType]?.label || p.zoneType, type: String },
          { value: p.entryMode === 'direct_item' ? 'Langsung' : p.palletNo, type: String },
          { value: p.itemName, type: String },
          { value: Number(p.quantity || 0), type: Number },
          { value: p.unit, type: String },
          { value: p.expDate || '-', type: String },
          { value: p.lastSoDate, type: String },
          { value: p.operatorName, type: String },
        ];
      });

      const summaryHeader: Row = [
        headerCell('No'),
        headerCell('Gudang'),
        headerCell('Nama Barang / SKU'),
        headerCell('Jumlah Posisi'),
        headerCell('Total Qty'),
        headerCell('Satuan'),
      ];
      const summaryBody: Row[] = itemSummaryRows.map((row, idx) => [
        { value: idx + 1, type: Number },
        { value: row.warehouseName, type: String },
        { value: row.itemName, type: String },
        { value: row.slotCount, type: Number },
        { value: row.totalQty, type: Number },
        { value: row.unit, type: String },
      ]);

      const masterHeader: Row = [
        headerCell('Tipe Master'),
        headerCell('Gudang'),
        headerCell('Kode / Nomor'),
        headerCell('Nama / Detail'),
        headerCell('PIC / Keterangan'),
      ];
      const masterBody: Row[] = [];
      for (const wh of warehouses) {
        if (warehouseId !== 'all' && wh.id !== warehouseId) continue;
        masterBody.push([
          { value: 'Gudang', type: String },
          { value: wh.name, type: String },
          { value: wh.code, type: String },
          { value: wh.location || '-', type: String },
          { value: (wh.pics || []).join(', ') || '-', type: String },
        ]);
        for (const zn of wh.customZones || []) {
          masterBody.push([
            { value: 'Zona Layout', type: String },
            { value: wh.name, type: String },
            { value: zn.code, type: String },
            { value: `${zn.name} (${ZONE_TYPE_META[zn.type].label})`, type: String },
            { value: zn.temperature || ZONE_TYPE_META[zn.type].storageLabel, type: String },
          ]);
        }
      }
      for (const mp of masterPallets) {
        if (warehouseId !== 'all' && mp.warehouseId !== warehouseId) continue;
        const wh = warehouseMap.get(mp.warehouseId);
        masterBody.push([
          { value: 'No. Pallet', type: String },
          { value: wh?.name || mp.warehouseId, type: String },
          { value: mp.palletNo, type: String },
          { value: mp.zone || 'Umum', type: String },
          { value: (wh?.pics || []).join(', ') || '-', type: String },
        ]);
      }
      for (const it of masterItems) {
        masterBody.push([
          { value: 'Nama Barang', type: String },
          { value: 'Semua Gudang', type: String },
          { value: '-', type: String },
          { value: it.name, type: String },
          { value: it.defaultUnit || '-', type: String },
        ]);
      }
      for (const u of masterUnits) {
        masterBody.push([
          { value: 'Nama Satuan', type: String },
          { value: 'Semua Gudang', type: String },
          { value: '-', type: String },
          { value: u.name, type: String },
          { value: '-', type: String },
        ]);
      }

      const fileName = `Report-SO-WMS-${startDate || 'awal'}-sd-${endDate || 'akhir'}.xlsx`;
      await writeXlsxFile(
        [
          {
            sheet: 'Riwayat SO',
            data: [soHeader, ...soBody],
            columns: [
              { width: 6 },
              { width: 14 },
              { width: 12 },
              { width: 24 },
              { width: 18 },
              { width: 15 },
              { width: 16 },
              { width: 30 },
              { width: 10 },
              { width: 12 },
              { width: 14 },
              { width: 14 },
              { width: 18 },
              { width: 26 },
            ],
          },
          {
            sheet: 'Peta SKU Aktif',
            data: [mapHeader, ...mapBody],
            columns: [
              { width: 6 },
              { width: 24 },
              { width: 20 },
              { width: 18 },
              { width: 15 },
              { width: 16 },
              { width: 30 },
              { width: 10 },
              { width: 12 },
              { width: 14 },
              { width: 14 },
              { width: 18 },
            ],
          },
          {
            sheet: 'Rekap Barang',
            data: [summaryHeader, ...summaryBody],
            columns: [
              { width: 6 },
              { width: 24 },
              { width: 32 },
              { width: 15 },
              { width: 14 },
              { width: 12 },
            ],
          },
          {
            sheet: 'Master Data',
            data: [masterHeader, ...masterBody],
            columns: [
              { width: 16 },
              { width: 24 },
              { width: 18 },
              { width: 30 },
              { width: 26 },
            ],
          },
        ]
      ).toFile(fileName);

      setExportStatus(`Berhasil mengunduh ${fileName} (4 sheet Excel).`);
    } catch (err) {
      setExportStatus(
        err instanceof Error ? err.message : 'Gagal membuat file Excel.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-2">
            <label htmlFor="xls-start" className="block text-xs font-medium text-slate-600 mb-1.5">
              Dari Tanggal
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="xls-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-10 pl-9 pr-2.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="xls-end" className="block text-xs font-medium text-slate-600 mb-1.5">
              Sampai Tanggal
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="xls-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full h-10 pl-9 pr-2.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="xls-wh" className="block text-xs font-medium text-slate-600 mb-1.5">
              Filter Gudang
            </label>
            <div className="relative">
              <WarehouseIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="xls-wh"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="all">Semua Gudang</option>
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.code} — {wh.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="xls-pic" className="block text-xs font-medium text-slate-600 mb-1.5">
              Filter PIC
            </label>
            <div className="relative">
              <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="xls-pic"
                value={picFilter}
                onChange={(e) => setPicFilter(e.target.value)}
                className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="all">Semua PIC</option>
                {availablePics.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-3 flex justify-end">
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleDownloadExcel()}
              className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{isExporting ? 'Menyiapkan Excel...' : 'Download Excel (.xlsx)'}</span>
            </button>
          </div>
        </div>

        {exportStatus && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
            {exportStatus}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-200">
          <div>
            <p className="text-xs text-slate-500">Baris Riwayat SO</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {filteredSoRecords.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Posisi Aktif di Peta</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {filteredOccupiedPallets.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Jenis Barang Aktif</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {itemSummaryRows.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Sheet Workbook</p>
            <p className="mt-1 text-sm font-medium text-slate-800">
              Riwayat SO · Peta SKU · Rekap · Master
            </p>
          </div>
        </div>
      </div>

      {/* Preview Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Pratinjau Data Report Excel</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Unduhan Excel menyertakan seluruh sheet di bawah sesuai filter aktif.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            {(
              [
                { id: 'so', label: `Riwayat SO (${filteredSoRecords.length})` },
                { id: 'map', label: `Peta SKU (${filteredOccupiedPallets.length})` },
                { id: 'summary', label: `Rekap Barang (${itemSummaryRows.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPreviewTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  previewTab === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {previewTab === 'so' && (
          <div className="overflow-x-auto">
            {filteredSoRecords.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Belum ada riwayat SO pada filter yang dipilih.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Gudang</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Zona</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">No. Pallet</th>
                    <th className="py-2.5 px-4">Nama Barang</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Qty</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Satuan</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Expired</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">PIC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredSoRecords.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                        {r.soDate}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {r.warehouseName}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {r.zoneName} ({ZONE_TYPE_META[r.zoneType]?.label || r.zoneType})
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-xs text-slate-900 whitespace-nowrap">
                        {r.entryMode === 'direct_item' ? 'Langsung' : r.palletNo}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900">{r.itemName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {r.quantity}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{r.unit}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {r.expDate || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {r.operatorName}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {previewTab === 'map' && (
          <div className="overflow-x-auto">
            {filteredOccupiedPallets.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Belum ada posisi aktif pada filter yang dipilih.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-2.5 px-4 whitespace-nowrap">Gudang</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Zona</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">No. Pallet</th>
                    <th className="py-2.5 px-4">Nama Barang</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Qty</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Satuan</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">SO Terakhir</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">PIC SO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredOccupiedPallets.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {warehouseMap.get(p.warehouseId)?.name || p.warehouseId}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {p.zoneName} ({ZONE_TYPE_META[p.zoneType]?.label || p.zoneType})
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-xs text-slate-900 whitespace-nowrap">
                        {p.entryMode === 'direct_item' ? 'Langsung' : p.palletNo}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900">{p.itemName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {p.quantity}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{p.unit}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {p.lastSoDate}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {p.operatorName}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {previewTab === 'summary' && (
          <div className="overflow-x-auto">
            {itemSummaryRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Belum ada rekap barang aktif pada filter yang dipilih.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-2.5 px-4 whitespace-nowrap">Gudang</th>
                    <th className="py-2.5 px-4">Nama Barang</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Jumlah Posisi</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Total Qty</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Satuan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {itemSummaryRows.map((row) => (
                    <tr
                      key={`${row.warehouseName}-${row.itemName}-${row.unit}`}
                      className="hover:bg-slate-50"
                    >
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {row.warehouseName}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{row.itemName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {row.slotCount}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.totalQty.toLocaleString('id-ID')}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{row.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
