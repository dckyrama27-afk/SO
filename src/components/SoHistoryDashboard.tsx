import { useMemo, useState } from 'react';
import { Calendar, Download, Search, Trash2, Warehouse as WarehouseIcon } from 'lucide-react';
import {
  ZONE_TYPE_META,
  evaluateExpiry,
  formatTimestampId,
  getMonthStartLocalDate,
  getTodayLocalDate,
} from '../lib/palletUtils';
import { deleteSoRecord } from '../services/wmsService';
import type { SoRecord, UserProfile, Warehouse } from '../types/wms';

interface SoHistoryDashboardProps {
  user: UserProfile;
  warehouses: Warehouse[];
  soRecords: SoRecord[];
  onStartScan: () => void;
  onDataMutated: () => Promise<void>;
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function SoHistoryDashboard({
  user,
  warehouses,
  soRecords,
  onStartScan,
  onDataMutated,
}: SoHistoryDashboardProps) {
  const [startDate, setStartDate] = useState<string>(getMonthStartLocalDate);
  const [endDate, setEndDate] = useState<string>(getTodayLocalDate);
  const [filterWarehouseId, setFilterWarehouseId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return soRecords.filter((rec) => {
      if (filterWarehouseId !== 'all' && rec.warehouseId !== filterWarehouseId) return false;
      if (startDate && rec.soDate < startDate) return false;
      if (endDate && rec.soDate > endDate) return false;
      if (q) {
        const hay = `${rec.palletNo} ${rec.zoneName} ${rec.itemName} ${rec.warehouseName} ${rec.operatorName} ${rec.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [soRecords, filterWarehouseId, startDate, endDate, searchQuery]);

  const metrics = useMemo(() => {
    const uniquePallets = new Set<string>();
    let totalQty = 0;
    let expWarningCount = 0;

    for (const r of filteredRecords) {
      if (r.palletNo) {
        uniquePallets.add(`${r.warehouseId}__${r.palletNo}`);
      }
      totalQty += Number(r.quantity || 0);
      const exp = evaluateExpiry(r.expDate);
      if (exp.status === 'soon' || exp.status === 'expired') {
        expWarningCount += 1;
      }
    }

    return {
      totalScans: filteredRecords.length,
      uniquePallets: uniquePallets.size,
      totalQty,
      expWarningCount,
    };
  }, [filteredRecords]);

  const handleExportCsv = () => {
    if (filteredRecords.length === 0) return;
    const headers = [
      'Tanggal SO',
      'Waktu',
      'Gudang',
      'Zona',
      'Tipe Zona',
      'No. Pallet',
      'Nama Item',
      'Qty',
      'Satuan',
      'Expired',
      'Catatan',
      'PIC',
    ];
    const rows = filteredRecords.map((r) => [
      r.soDate,
      formatTimestampId(r.createdAt),
      r.warehouseName,
      r.zoneName || '-',
      ZONE_TYPE_META[r.zoneType]?.label || r.zoneType,
      r.entryMode === 'direct_item' ? 'Langsung' : r.palletNo,
      r.itemName,
      r.quantity,
      r.unit,
      r.expDate || '-',
      r.notes || '-',
      r.operatorName,
    ]);

    const csv = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((row) => row.map(escapeCsvCell).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `laporan-so-${startDate}-sd-${endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-2">
            <label htmlFor="hist-start" className="block text-xs font-medium text-slate-600 mb-1.5">
              Dari Tanggal
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="hist-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-10 pl-9 pr-2.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="hist-end" className="block text-xs font-medium text-slate-600 mb-1.5">
              Sampai Tanggal
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="hist-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full h-10 pl-9 pr-2.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="hist-wh" className="block text-xs font-medium text-slate-600 mb-1.5">
              Filter Gudang
            </label>
            <div className="relative">
              <WarehouseIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="hist-wh"
                value={filterWarehouseId}
                onChange={(e) => setFilterWarehouseId(e.target.value)}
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

          <div className="lg:col-span-3">
            <label htmlFor="hist-search" className="block text-xs font-medium text-slate-600 mb-1.5">
              Cari Zona / Pallet / Item / PIC
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="hist-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari..."
                className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-2 flex justify-end">
            <button
              type="button"
              disabled={filteredRecords.length === 0}
              onClick={handleExportCsv}
              className="w-full lg:w-auto h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Ekspor CSV</span>
            </button>
          </div>
        </div>

        {/* 4-Column KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-200">
          <div>
            <p className="text-xs text-slate-500">Total Entri SO</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {metrics.totalScans}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Pallet Unik Terhitung</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {metrics.uniquePallets}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Total Akumulasi Qty</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {metrics.totalQty.toLocaleString('id-ID')}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Item Mendekati / Lewat Exp</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-amber-700">
              {metrics.expWarningCount}
            </p>
          </div>
        </div>
      </div>

      {/* Report Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Laporan Riwayat Stock Opname</h2>
            <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
              Periode {startDate || 'Awal'} s.d. {endDate || 'Akhir'} · {filteredRecords.length} baris
            </p>
          </div>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-800">
              Tidak ada riwayat Stock Opname pada rentang tanggal ini
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Ubah rentang tanggal filter atau catat hasil opname baru melalui pemindai barcode.
            </p>
            <button
              type="button"
              onClick={onStartScan}
              className="mt-4 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors cursor-pointer"
            >
              Catat Scan SO Baru
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Waktu</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Gudang</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Zona</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">No. Pallet</th>
                  <th className="py-2.5 px-4">Nama Item</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Qty</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Satuan</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Expired</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">PIC</th>
                  {(user.role === 'spv' || user.role === 'leader') && (
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredRecords.map((rec) => {
                  const exp = evaluateExpiry(rec.expDate);
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                        {rec.soDate}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                        {formatTimestampId(rec.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {rec.warehouseName}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {rec.zoneName} ({ZONE_TYPE_META[rec.zoneType]?.label || rec.zoneType})
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-xs text-slate-900 whitespace-nowrap">
                        {rec.entryMode === 'direct_item' ? 'Langsung' : rec.palletNo}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900 min-w-[200px]">
                        <div className="font-medium">{rec.itemName}</div>
                        {rec.notes && <div className="text-xs text-slate-500">{rec.notes}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {rec.quantity}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{rec.unit}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs whitespace-nowrap">
                        {rec.expDate ? (
                          <span
                            className={
                              exp.status === 'expired'
                                ? 'text-red-700 font-semibold'
                                : exp.status === 'soon'
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-700'
                            }
                          >
                            {rec.expDate} ({exp.label})
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {rec.operatorName}
                      </td>
                      {(user.role === 'spv' || user.role === 'leader') && (
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void deleteSoRecord(rec.id).then(() => onDataMutated())}
                            title="Hapus baris riwayat"
                            className="p-1 text-slate-400 hover:text-red-700 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
