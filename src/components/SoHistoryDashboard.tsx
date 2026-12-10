import { useMemo, useState } from 'react';
import { Calendar, Download, Pencil, Search, Trash2, Warehouse as WarehouseIcon } from 'lucide-react';
import {
  ZONE_TYPE_META,
  evaluateExpiry,
  formatTimestampId,
  getMonthStartLocalDate,
  getTodayLocalDate,
} from '../lib/palletUtils';
import { deleteSoRecord, updateSoRecord } from '../services/wmsService';
import {
  BLUEPRINT_LIMITS,
  type MasterItem,
  type MasterUnit,
  type SoRecord,
  type UserProfile,
  type Warehouse,
} from '../types/wms';

interface SoHistoryDashboardProps {
  user: UserProfile;
  warehouses: Warehouse[];
  masterItems?: MasterItem[];
  masterUnits?: MasterUnit[];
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
  masterItems = [],
  masterUnits = [],
  soRecords,
  onStartScan,
  onDataMutated,
}: SoHistoryDashboardProps) {
  const todayDate = getTodayLocalDate();
  const canEditHistory = user.role === 'spv' || user.role === 'leader';

  const [startDate, setStartDate] = useState<string>(getMonthStartLocalDate);
  const [endDate, setEndDate] = useState<string>(getTodayLocalDate);
  const [filterWarehouseId, setFilterWarehouseId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSoDate, setEditSoDate] = useState('');
  const [editItemName, setEditItemName] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editQuantity, setEditQuantity] = useState('1');
  const [editExpDate, setEditExpDate] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const openEditRow = (rec: SoRecord) => {
    setEditingId(rec.id);
    setEditSoDate(rec.soDate);
    setEditItemName(rec.itemName);
    setEditUnit(rec.unit);
    setEditQuantity(String(rec.quantity));
    setEditExpDate(rec.expDate || '');
    setEditNotes(rec.notes || '');
    setEditError(null);
  };

  const handleSaveEdit = async (recordId: string) => {
    setEditError(null);
    if (!editSoDate || editSoDate > todayDate) {
      setEditError('Tanggal tidak boleh melebihi hari ini.');
      return;
    }
    if (!editItemName.trim()) {
      setEditError('Nama item wajib diisi.');
      return;
    }
    if (!editUnit.trim()) {
      setEditError('Satuan wajib diisi.');
      return;
    }
    setIsSavingEdit(true);
    try {
      await updateSoRecord(recordId, {
        soDate: editSoDate,
        itemName: editItemName.trim(),
        unit: editUnit.trim(),
        quantity: Math.max(0, Number(editQuantity) || 0),
        expDate: editExpDate,
        notes: editNotes.trim(),
      });
      await onDataMutated();
      setEditingId(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Gagal memperbarui data.');
    } finally {
      setIsSavingEdit(false);
    }
  };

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
    <div className="space-y-5">
      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-2">
            <label htmlFor="hist-start" className="block text-xs font-medium text-slate-600 mb-1.5">
              Dari
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="hist-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-10 pl-9 pr-2.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="hist-end" className="block text-xs font-medium text-slate-600 mb-1.5">
              Sampai
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="hist-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full h-10 pl-9 pr-2.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="hist-wh" className="block text-xs font-medium text-slate-600 mb-1.5">
              Gudang
            </label>
            <div className="relative">
              <WarehouseIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="hist-wh"
                value={filterWarehouseId}
                onChange={(e) => setFilterWarehouseId(e.target.value)}
                className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="all">Semua Gudang</option>
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="hist-search" className="block text-xs font-medium text-slate-600 mb-1.5">
              Cari
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="hist-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Pallet / Item / PIC"
                className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-2 flex justify-end">
            <button
              type="button"
              disabled={filteredRecords.length === 0}
              onClick={handleExportCsv}
              className="w-full lg:w-auto h-10 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-100">
          <div>
            <p className="text-xs text-slate-500">Total Entri</p>
            <p className="mt-0.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {metrics.totalScans}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Pallet Unik</p>
            <p className="mt-0.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {metrics.uniquePallets}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Total Qty</p>
            <p className="mt-0.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
              {metrics.totalQty.toLocaleString('id-ID')}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Expired</p>
            <p className="mt-0.5 text-xl font-semibold font-mono tabular-nums text-amber-700">
              {metrics.expWarningCount}
            </p>
          </div>
        </div>
      </div>

      {/* Report Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-900">Riwayat Stock Opname</h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {filteredRecords.length} baris
          </span>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-xs text-slate-500">Belum ada data pada rentang tanggal ini.</p>
            <button
              type="button"
              onClick={onStartScan}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              Input SO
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
                  <th className="py-2.5 px-4">Barang</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Qty</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Satuan</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Expired</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">PIC</th>
                  {canEditHistory && (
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
                        {rec.zoneName}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-xs text-slate-900 whitespace-nowrap">
                        {rec.entryMode === 'direct_item' ? 'Langsung' : rec.palletNo}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900 min-w-[200px]">
                        <div className="font-medium text-xs">{rec.itemName}</div>
                        {rec.notes && <div className="text-[11px] text-slate-500">{rec.notes}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-xs text-slate-900 whitespace-nowrap">
                        {rec.quantity}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {rec.unit}
                      </td>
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
                            {rec.expDate}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {rec.operatorName}
                      </td>
                      {canEditHistory && (
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                editingId === rec.id ? setEditingId(null) : openEditRow(rec)
                              }
                              title="Edit"
                              className={`p-1 transition-colors cursor-pointer ${
                                editingId === rec.id
                                  ? 'text-slate-900'
                                  : 'text-slate-400 hover:text-slate-900'
                              }`}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteSoRecord(rec.id).then(() => onDataMutated())}
                              title="Hapus"
                              className="p-1 text-slate-400 hover:text-red-700 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {editingId && canEditHistory && (
              <div className="p-5 bg-slate-50 border-t border-slate-200 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xs font-semibold text-slate-900">Edit Riwayat SO</h3>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>

                {editError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                    {editError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                  <div>
                    <label htmlFor="hist-edit-date" className="block text-xs text-slate-600 mb-1">
                      Tanggal *
                    </label>
                    <input
                      id="hist-edit-date"
                      type="date"
                      max={todayDate}
                      value={editSoDate}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v && v > todayDate) {
                          setEditError('Tanggal tidak boleh melebihi hari ini.');
                          setEditSoDate(todayDate);
                        } else {
                          setEditError(null);
                          setEditSoDate(v);
                        }
                      }}
                      className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label htmlFor="hist-edit-item" className="block text-xs text-slate-600 mb-1">
                      Barang *
                    </label>
                    <input
                      id="hist-edit-item"
                      type="text"
                      list="hist-edit-items"
                      maxLength={BLUEPRINT_LIMITS.ITEM_NAME_MAX}
                      value={editItemName}
                      onChange={(e) => setEditItemName(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                    <datalist id="hist-edit-items">
                      {masterItems.map((it) => (
                        <option key={it.id} value={it.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label htmlFor="hist-edit-qty" className="block text-xs text-slate-600 mb-1">
                      Qty *
                    </label>
                    <input
                      id="hist-edit-qty"
                      type="number"
                      min={0}
                      max={1000000}
                      value={editQuantity}
                      onChange={(e) => setEditQuantity(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="hist-edit-unit" className="block text-xs text-slate-600 mb-1">
                      Satuan *
                    </label>
                    <input
                      id="hist-edit-unit"
                      type="text"
                      list="hist-edit-units"
                      maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                      value={editUnit}
                      onChange={(e) => setEditUnit(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                    <datalist id="hist-edit-units">
                      {masterUnits.map((u) => (
                        <option key={u.id} value={u.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label htmlFor="hist-edit-exp" className="block text-xs text-slate-600 mb-1">
                      Expired
                    </label>
                    <input
                      id="hist-edit-exp"
                      type="date"
                      value={editExpDate}
                      onChange={(e) => setEditExpDate(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-3">
                  <div className="flex-1">
                    <label htmlFor="hist-edit-notes" className="block text-xs text-slate-600 mb-1">
                      Catatan
                    </label>
                    <input
                      id="hist-edit-notes"
                      type="text"
                      maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="h-9 px-3.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={isSavingEdit}
                      onClick={() => void handleSaveEdit(editingId)}
                      className="h-9 px-4 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      {isSavingEdit ? '...' : 'Simpan'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
