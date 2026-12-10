import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileSpreadsheet,
  Layers,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Ruler,
  ScanBarcode,
  Trash2,
  Upload,
  UserPlus,
  Users,
  UserX,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import {
  MASTER_TEMPLATE_SPECS,
  type MasterImportKind,
  type ParsedTemplateResult,
  downloadMasterTemplate,
  parseMasterTemplateFile,
} from '../lib/masterTemplateUtils';
import { ZONE_TYPE_META, isPalletZoneType } from '../lib/palletUtils';
import {
  addWarehouseZone,
  createMasterItem,
  createMasterPallets,
  createMasterUnit,
  createPicAccessAccount,
  createWarehouse,
  deleteMasterItem,
  deleteMasterPallet,
  deleteMasterUnit,
  deletePicAccessAccount,
  deleteWarehouse,
  deleteWarehouseZone,
  fetchPicOptions,
  importMasterTemplate,
  releaseStaffSession,
  resetWmsData,
  updateMasterItem,
  updateMasterPalletZone,
  updateMasterUnit,
  updatePicAccessAccount,
  updateWarehouse,
} from '../services/wmsService';
import {
  BLUEPRINT_LIMITS,
  type MasterItem,
  type MasterPallet,
  type MasterUnit,
  type PalletSku,
  type PicAccessAccount,
  type PicOptionInfo,
  type Warehouse,
  type WarehouseZone,
  type ZoneType,
} from '../types/wms';

interface MasterDataManagerProps {
  warehouses: Warehouse[];
  picAccounts: PicAccessAccount[];
  masterItems: MasterItem[];
  masterUnits: MasterUnit[];
  masterPallets: MasterPallet[];
  pallets: PalletSku[];
  selectedWarehouseId: string;
  onSelectWarehouse: (warehouseId: string) => void;
  onProceedToScan: () => void;
  onDataMutated: () => Promise<void>;
}

type MasterTab = MasterImportKind;
type InputMode = 'manual' | 'template';

const ALL_ZONE_TYPES: ZoneType[] = ['racking', 'kontainer', 'freezer', 'chiller', 'cold_storage'];

export function MasterDataManager({
  warehouses,
  picAccounts,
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
  const [inputMode, setInputMode] = useState<InputMode>('manual');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Active Staff PIC session monitor (SPV control)
  const [picSessions, setPicSessions] = useState<PicOptionInfo[]>([]);

  // Template upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsedTemplate, setParsedTemplate] = useState<ParsedTemplateResult | null>(null);
  const [templateFileName, setTemplateFileName] = useState('');
  const [isImporting, setIsImporting] = useState(false);

  // Warehouse + Custom Zones state (no code prefix)
  const [whName, setWhName] = useState('');
  const [whLocation, setWhLocation] = useState('');
  const [whPicsInput, setWhPicsInput] = useState('');
  const [draftZones, setDraftZones] = useState<WarehouseZone[]>([]);
  const [draftZoneName, setDraftZoneName] = useState('');
  const [draftZoneType, setDraftZoneType] = useState<ZoneType>('racking');
  const [draftZoneTemp, setDraftZoneTemp] = useState('');

  const [addingPicWhId, setAddingPicWhId] = useState<string | null>(null);
  const [newPicName, setNewPicName] = useState('');

  const [addingZoneWhId, setAddingZoneWhId] = useState<string | null>(null);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneType, setNewZoneType] = useState<ZoneType>('racking');
  const [newZoneTemp, setNewZoneTemp] = useState('');

  // Akses PIC (Staff & Leader) state
  const [accessName, setAccessName] = useState('');
  const [accessRole, setAccessRole] = useState<'staff' | 'leader'>('staff');
  const [accessWarehouseIds, setAccessWarehouseIds] = useState<string[]>([]);
  const [editingAccessId, setEditingAccessId] = useState<string | null>(null);
  const [editAccessName, setEditAccessName] = useState('');
  const [editAccessRole, setEditAccessRole] = useState<'staff' | 'leader'>('staff');
  const [editAccessWarehouseIds, setEditAccessWarehouseIds] = useState<string[]>([]);

  // Master Pallet per Warehouse state
  const [palletWhId, setPalletWhId] = useState<string>(selectedWarehouseId || '');
  const [palletZoneId, setPalletZoneId] = useState<string>('');
  const [palletInput, setPalletInput] = useState('');
  const [rangePrefix, setRangePrefix] = useState('PLT-A');
  const [rangeStart, setRangeStart] = useState('1');
  const [rangeEnd, setRangeEnd] = useState('8');

  // Master Barang state
  const [itemName, setItemName] = useState('');
  const [itemDefaultUnit, setItemDefaultUnit] = useState('');

  // Master Satuan state
  const [unitName, setUnitName] = useState('');

  // Inline Edit states
  const [editingWhId, setEditingWhId] = useState<string | null>(null);
  const [editWhName, setEditWhName] = useState('');
  const [editWhLocation, setEditWhLocation] = useState('');

  const [editingPalletId, setEditingPalletId] = useState<string | null>(null);
  const [editPalletZoneId, setEditPalletZoneId] = useState('');

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemName, setEditItemName] = useState('');
  const [editItemDefaultUnit, setEditItemDefaultUnit] = useState('');

  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [editUnitName, setEditUnitName] = useState('');

  // Reset confirmation state
  const [confirmReset, setConfirmReset] = useState<'transactions' | 'all' | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const loadPicSessions = useCallback(async () => {
    try {
      const res = await fetchPicOptions();
      setPicSessions(res.pics);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadPicSessions();
  }, [loadPicSessions, warehouses, picAccounts]);

  const effectivePalletWhId = useMemo(() => {
    if (warehouses.some((w) => w.id === palletWhId)) return palletWhId;
    if (warehouses.some((w) => w.id === selectedWarehouseId)) return selectedWarehouseId;
    return warehouses[0]?.id || '';
  }, [warehouses, palletWhId, selectedWarehouseId]);

  const activePalletWarehouse = useMemo(
    () => warehouses.find((w) => w.id === effectivePalletWhId) || null,
    [warehouses, effectivePalletWhId]
  );

  const palletCompatibleZones = useMemo(() => {
    if (!activePalletWarehouse) return [];
    return (activePalletWarehouse.customZones || []).filter((z) => isPalletZoneType(z.type));
  }, [activePalletWarehouse]);

  const filteredMasterPallets = useMemo(() => {
    return masterPallets.filter((mp) => mp.warehouseId === effectivePalletWhId);
  }, [masterPallets, effectivePalletWhId]);

  const warehouseNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const wh of warehouses) map.set(wh.id, wh.name);
    return map;
  }, [warehouses]);

  const clearAlerts = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const resetTemplateState = () => {
    setParsedTemplate(null);
    setTemplateFileName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSelectTemplateFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    clearAlerts();
    try {
      const parsed = await parseMasterTemplateFile(file, activeTab);
      setParsedTemplate(parsed);
      setTemplateFileName(file.name);
    } catch (err) {
      setParsedTemplate(null);
      setTemplateFileName('');
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file template.');
    }
  };

  const handleImportTemplate = async () => {
    if (!parsedTemplate || parsedTemplate.payloadRows.length === 0) return;
    clearAlerts();
    setIsImporting(true);
    try {
      const res = await importMasterTemplate(activeTab, parsedTemplate.payloadRows);
      await onDataMutated();
      await loadPicSessions();
      resetTemplateState();
      setSuccessMsg(`${res.importedCount} data diimpor, ${res.skippedCount} dilewati.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor template.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleAddDraftZone = () => {
    const clean = draftZoneName.trim();
    if (!clean) {
      setErrorMsg('Isi nama zona.');
      return;
    }
    const meta = ZONE_TYPE_META[draftZoneType];
    setDraftZones((prev) => [
      ...prev,
      {
        id: `draft_${Date.now().toString(36)}_${prev.length + 1}`,
        name: clean,
        type: draftZoneType,
        code: `${meta.defaultPrefix}-${prev.length + 1}`,
        ...(draftZoneTemp.trim() ? { temperature: draftZoneTemp.trim() } : {}),
      },
    ]);
    setDraftZoneName('');
    setDraftZoneTemp('');
    clearAlerts();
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
        code: '',
        name: whName,
        location: whLocation,
        customZones: draftZones,
        pics,
      });
      await onDataMutated();
      await loadPicSessions();
      onSelectWarehouse(created.id);
      setPalletWhId(created.id);
      setWhName('');
      setWhLocation('');
      setWhPicsInput('');
      setDraftZones([]);
      setSuccessMsg(`Gudang "${created.name}" disimpan.`);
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
      await loadPicSessions();
      setNewPicName('');
      setAddingPicWhId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui PIC.');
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
      await loadPicSessions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus PIC.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddZoneToWarehouse = async (warehouseId: string) => {
    const clean = newZoneName.trim();
    if (!clean) {
      setErrorMsg('Nama zona wajib diisi.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await addWarehouseZone(warehouseId, {
        name: clean,
        type: newZoneType,
        temperature: newZoneTemp.trim(),
      });
      await onDataMutated();
      setNewZoneName('');
      setNewZoneTemp('');
      setAddingZoneWhId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah zona.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteZoneFromWarehouse = async (warehouseId: string, zoneId: string) => {
    clearAlerts();
    setIsBusy(true);
    try {
      await deleteWarehouseZone(warehouseId, zoneId);
      await onDataMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus zona.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleReleaseStaff = async (uid: string, name: string) => {
    clearAlerts();
    setIsBusy(true);
    try {
      await releaseStaffSession(uid);
      await loadPicSessions();
      setSuccessMsg(`Sesi "${name}" dilepas.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal melepas sesi.');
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
      await loadPicSessions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus gudang.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreatePicAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setIsBusy(true);
    try {
      const created = await createPicAccessAccount({
        name: accessName.trim(),
        role: accessRole,
        warehouseIds: accessWarehouseIds,
      });
      await onDataMutated();
      await loadPicSessions();
      setAccessName('');
      setAccessWarehouseIds([]);
      setSuccessMsg(`Akses ${created.role.toUpperCase()} "${created.name}" ditambahkan.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan akses PIC.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSavePicAccessEdit = async (id: string) => {
    if (editAccessName.trim().length < 2) {
      setErrorMsg('Nama PIC minimal 2 karakter.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await updatePicAccessAccount(id, {
        name: editAccessName.trim(),
        role: editAccessRole,
        warehouseIds: editAccessWarehouseIds,
      });
      await onDataMutated();
      await loadPicSessions();
      setEditingAccessId(null);
      setSuccessMsg('Akses PIC diperbarui.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui akses PIC.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeletePicAccess = async (id: string) => {
    clearAlerts();
    setIsBusy(true);
    try {
      await deletePicAccessAccount(id);
      await onDataMutated();
      await loadPicSessions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus akses PIC.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddMasterPallets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectivePalletWhId) {
      setErrorMsg('Pilih gudang terlebih dahulu.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await createMasterPallets({
        warehouseId: effectivePalletWhId,
        zoneId: palletZoneId || undefined,
        palletNo: palletInput,
      });
      await onDataMutated();
      setPalletInput('');
      setSuccessMsg('No. Pallet disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan No. Pallet.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleGeneratePalletRange = async () => {
    if (!effectivePalletWhId) {
      setErrorMsg('Pilih gudang terlebih dahulu.');
      return;
    }
    const start = Math.max(1, Number(rangeStart) || 1);
    const end = Math.min(99, Math.max(start, Number(rangeEnd) || start));
    const prefix = rangePrefix.trim().toUpperCase();
    if (!prefix) {
      setErrorMsg('Isi prefix pallet.');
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
        zoneId: palletZoneId || undefined,
        palletNos: list,
      });
      await onDataMutated();
      setSuccessMsg(`${list.length} No. Pallet dibuat.`);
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
      setSuccessMsg('Barang disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan barang.');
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
      setSuccessMsg('Satuan disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan satuan.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveWarehouseEdit = async (whId: string) => {
    if (editWhName.trim().length < 2) {
      setErrorMsg('Nama gudang minimal 2 karakter.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await updateWarehouse(whId, {
        name: editWhName.trim(),
        location: editWhLocation.trim(),
      });
      await onDataMutated();
      setEditingWhId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui gudang.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveMasterPalletZone = async (mpId: string) => {
    if (!effectivePalletWhId) return;
    clearAlerts();
    setIsBusy(true);
    try {
      await updateMasterPalletZone(mpId, effectivePalletWhId, editPalletZoneId);
      await onDataMutated();
      setEditingPalletId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui zona pallet.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveItemEdit = async (itemId: string) => {
    if (!editItemName.trim()) {
      setErrorMsg('Nama barang wajib diisi.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await updateMasterItem(itemId, editItemName.trim(), editItemDefaultUnit.trim());
      await onDataMutated();
      setEditingItemId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui barang.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveUnitEdit = async (unitId: string) => {
    if (!editUnitName.trim()) {
      setErrorMsg('Nama satuan wajib diisi.');
      return;
    }
    clearAlerts();
    setIsBusy(true);
    try {
      await updateMasterUnit(unitId, editUnitName.trim());
      await onDataMutated();
      setEditingUnitId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui satuan.');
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
      await loadPicSessions();
      setConfirmReset(null);
      setSuccessMsg(scope === 'all' ? 'Semua data direset.' : 'Riwayat SO direset.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset data.');
    } finally {
      setIsBusy(false);
    }
  };

  const onlineStaffPics = picSessions.filter((p) => p.isOnline);
  const templateSpec = MASTER_TEMPLATE_SPECS[activeTab];

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Tabs + Mode Toggle + Reset */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'warehouses', label: `Gudang & Layout (${warehouses.length})`, icon: WarehouseIcon },
              { id: 'pic_access', label: `Akses PIC (${picAccounts.length})`, icon: Users },
              { id: 'pallets', label: `No. Pallet (${masterPallets.length})`, icon: ScanBarcode },
              { id: 'items', label: `Barang (${masterItems.length})`, icon: Package },
              { id: 'units', label: `Satuan (${masterUnits.length})`, icon: Ruler },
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
                  resetTemplateState();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setInputMode('manual');
                clearAlerts();
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                inputMode === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Manual
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('template');
                clearAlerts();
                resetTemplateState();
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                inputMode === 'template'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Template</span>
            </button>
          </div>

          {confirmReset ? (
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleConfirmReset(confirmReset)}
                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 cursor-pointer"
              >
                {confirmReset === 'all' ? 'Hapus Semua' : 'Hapus SO'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(null)}
                className="px-2.5 py-1.5 text-xs text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setConfirmReset('transactions')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset SO</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset('all')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset Semua</span>
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          {successMsg}
        </div>
      )}

      {/* UPLOAD TEMPLATE MODE (Works for ALL 5 Master Data tabs) */}
      {inputMode === 'template' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <FileSpreadsheet className="w-5 h-5 text-slate-500" />
              <span className="text-sm font-semibold text-slate-900">
                Upload Template {templateSpec.sheetName}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void downloadMasterTemplate(activeTab)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Template (.xlsx)</span>
              </button>

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Pilih File (.xlsx / .csv)</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={handleSelectTemplateFile}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>Kolom:</span>
              {templateSpec.headers.map((col) => (
                <span
                  key={col}
                  className="px-2 py-0.5 font-mono text-[11px] bg-slate-100 text-slate-700 rounded"
                >
                  {col}
                </span>
              ))}
            </div>

            {parsedTemplate ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-medium text-slate-800">
                    {templateFileName} ·{' '}
                    <span className="font-mono">{parsedTemplate.rawRows.length}</span> baris
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={resetTemplateState}
                      className="px-3 py-1.5 text-xs text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={isImporting}
                      onClick={() => void handleImportTemplate()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isImporting ? 'Mengimpor...' : 'Import Data'}</span>
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-80">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                        <th className="py-2 px-3 w-10">#</th>
                        {parsedTemplate.headers.map((h, i) => (
                          <th key={`${h}-${i}`} className="py-2 px-3 whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {parsedTemplate.rawRows.slice(0, 50).map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-400">{rIdx + 1}</td>
                          {parsedTemplate.headers.map((_, cIdx) => (
                            <td key={cIdx} className="py-2 px-3 text-slate-800 whitespace-nowrap">
                              {row[cIdx] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center border border-dashed border-slate-300 rounded-lg text-xs text-slate-500">
                Belum ada file dipilih.
              </div>
            )}
          </div>
        </div>
      )}

      {/* MANUAL MODE — TAB 1: GUDANG & LAYOUT */}
      {inputMode === 'manual' && activeTab === 'warehouses' && (
        <div className="space-y-5">
          {onlineStaffPics.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-700">
                Sesi Aktif: {onlineStaffPics.map((p) => p.name).join(', ')}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {onlineStaffPics.map((p) => (
                  <button
                    key={p.uid}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleReleaseStaff(p.uid, p.name)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    <UserX className="w-3.5 h-3.5 text-red-600" />
                    <span>Lepas {p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              <div className="p-5">
                <h2 className="text-sm font-semibold text-slate-900">Daftar Gudang &amp; Layout</h2>
              </div>

              {warehouses.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Belum ada gudang.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {warehouses.map((wh) => {
                    const isSelected = wh.id === selectedWarehouseId;
                    const registeredPalletsCount = masterPallets.filter(
                      (mp) => mp.warehouseId === wh.id
                    ).length;
                    const occupied = pallets.filter(
                      (p) => p.warehouseId === wh.id && p.status === 'occupied'
                    ).length;
                    const customZones = wh.customZones || [];

                    return (
                      <div
                        key={wh.id}
                        className={`p-5 space-y-4 ${isSelected ? 'bg-slate-50/70' : ''}`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">{wh.name}</p>
                            {wh.location && (
                              <p className="mt-0.5 text-xs text-slate-500">{wh.location}</p>
                            )}
                            <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                              {customZones.length} zona · {registeredPalletsCount} pallet · {occupied} terisi
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {isSelected ? (
                              <button
                                type="button"
                                onClick={onProceedToScan}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Aktif</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onSelectWarehouse(wh.id)}
                                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                              >
                                Pilih
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setPalletWhId(wh.id);
                                setActiveTab('pallets');
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                            >
                              Pallet
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (editingWhId === wh.id) {
                                  setEditingWhId(null);
                                } else {
                                  setEditingWhId(wh.id);
                                  setEditWhName(wh.name);
                                  setEditWhLocation(wh.location || '');
                                }
                              }}
                              title="Edit"
                              className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteWarehouse(wh.id)}
                              title="Hapus"
                              className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {editingWhId === wh.id && (
                          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                            <input
                              type="text"
                              value={editWhName}
                              onChange={(e) => setEditWhName(e.target.value)}
                              placeholder="Nama gudang"
                              className="sm:col-span-5 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                            />
                            <input
                              type="text"
                              value={editWhLocation}
                              onChange={(e) => setEditWhLocation(e.target.value)}
                              placeholder="Lokasi"
                              className="sm:col-span-4 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                            />
                            <div className="sm:col-span-3 flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingWhId(null)}
                                className="h-8 px-2 text-xs text-slate-600 cursor-pointer"
                              >
                                Batal
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSaveWarehouseEdit(wh.id)}
                                className="h-8 px-3 text-xs font-semibold text-white bg-slate-900 rounded cursor-pointer"
                              >
                                Simpan
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-slate-500">PIC:</span>
                          {(wh.pics || []).map((pic) => (
                            <span
                              key={pic}
                              className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 rounded text-slate-800"
                            >
                              <span>{pic}</span>
                              <button
                                type="button"
                                onClick={() => void handleRemovePicFromWarehouse(wh, pic)}
                                className="text-slate-400 hover:text-red-700 cursor-pointer"
                                aria-label={`Hapus ${pic}`}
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
                                placeholder="Nama PIC"
                                className="h-7 px-2 text-xs border border-slate-300 rounded"
                              />
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleAddPicToWarehouse(wh)}
                                className="h-7 px-2.5 text-xs font-medium text-white bg-slate-900 rounded cursor-pointer"
                              >
                                Simpan
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingPicWhId(null);
                                  setNewPicName('');
                                }}
                                className="h-7 px-2 text-xs text-slate-600 cursor-pointer"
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
                              className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-medium cursor-pointer"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Tambah PIC</span>
                            </button>
                          )}
                        </div>

                        <div className="pt-3 border-t border-slate-100 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-500 inline-flex items-center gap-1.5">
                              <Layers className="w-3.5 h-3.5 text-slate-400" />
                              <span>Zona ({customZones.length})</span>
                            </span>
                            {addingZoneWhId !== wh.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingZoneWhId(wh.id);
                                  setNewZoneName('');
                                  setNewZoneTemp('');
                                }}
                                className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-medium cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Tambah Zona</span>
                              </button>
                            )}
                          </div>

                          {customZones.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {customZones.map((zn) => (
                                <div
                                  key={zn.id}
                                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-slate-900 truncate">
                                      {zn.name}
                                      {zn.temperature ? ` (${zn.temperature})` : ''}
                                    </p>
                                    <p className="text-[11px] text-slate-500 truncate">
                                      {ZONE_TYPE_META[zn.type].label}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteZoneFromWarehouse(wh.id, zn.id)}
                                    className="p-1 text-slate-400 hover:text-red-700 cursor-pointer shrink-0"
                                    title="Hapus zona"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}

                          {addingZoneWhId === wh.id && (
                            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                <select
                                  aria-label="Tipe Zona"
                                  value={newZoneType}
                                  onChange={(e) => setNewZoneType(e.target.value as ZoneType)}
                                  className="sm:col-span-4 h-8 px-2 text-xs bg-white border border-slate-300 rounded"
                                >
                                  {ALL_ZONE_TYPES.map((zt) => (
                                    <option key={zt} value={zt}>
                                      {ZONE_TYPE_META[zt].label}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  value={newZoneName}
                                  onChange={(e) => setNewZoneName(e.target.value)}
                                  placeholder="Nama zona"
                                  className="sm:col-span-5 h-8 px-2 text-xs bg-white border border-slate-300 rounded"
                                />
                                <input
                                  type="text"
                                  value={newZoneTemp}
                                  onChange={(e) => setNewZoneTemp(e.target.value)}
                                  placeholder="Suhu"
                                  className="sm:col-span-3 h-8 px-2 text-xs bg-white border border-slate-300 rounded"
                                />
                              </div>
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setAddingZoneWhId(null)}
                                  className="px-2.5 py-1 text-xs text-slate-600 cursor-pointer"
                                >
                                  Batal
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleAddZoneToWarehouse(wh.id)}
                                  className="px-3 py-1 text-xs font-semibold text-white bg-slate-900 rounded cursor-pointer"
                                >
                                  Simpan
                                </button>
                              </div>
                            </div>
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
              className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200"
            >
              <div className="p-5">
                <h2 className="text-sm font-semibold text-slate-900">Tambah Gudang</h2>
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
                    placeholder="Gudang Utama"
                    className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label htmlFor="wh-loc" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Lokasi
                  </label>
                  <input
                    id="wh-loc"
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.WAREHOUSE_LOCATION_MAX}
                    value={whLocation}
                    onChange={(e) => setWhLocation(e.target.value)}
                    placeholder="Jakarta"
                    className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label htmlFor="wh-pics" className="block text-xs font-medium text-slate-700 mb-1.5">
                    PIC Staff Awal
                  </label>
                  <input
                    id="wh-pics"
                    type="text"
                    value={whPicsInput}
                    onChange={(e) => setWhPicsInput(e.target.value)}
                    placeholder="Budi, Rina"
                    className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <span className="block text-xs font-medium text-slate-700">Zona Layout</span>
                  <div className="grid grid-cols-12 gap-2">
                    <select
                      aria-label="Tipe Zona Baru"
                      value={draftZoneType}
                      onChange={(e) => setDraftZoneType(e.target.value as ZoneType)}
                      className="col-span-5 h-9 px-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {ALL_ZONE_TYPES.map((zt) => (
                        <option key={zt} value={zt}>
                          {ZONE_TYPE_META[zt].label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={draftZoneName}
                      onChange={(e) => setDraftZoneName(e.target.value)}
                      placeholder="Racking A"
                      className="col-span-5 h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={handleAddDraftZone}
                      className="col-span-2 h-9 inline-flex items-center justify-center text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                    >
                      +
                    </button>
                  </div>

                  {draftZones.length > 0 && (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {draftZones.map((dz) => (
                        <div
                          key={dz.id}
                          className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate">
                            <strong>{dz.name}</strong> · {ZONE_TYPE_META[dz.type].label}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setDraftZones((prev) => prev.filter((item) => item.id !== dz.id))
                            }
                            className="text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="px-5 py-4 bg-slate-50 flex justify-end">
                <button
                  type="submit"
                  disabled={isBusy}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Simpan</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MANUAL MODE — TAB 2: AKSES PIC (STAFF & LEADER) */}
      {inputMode === 'manual' && activeTab === 'pic_access' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            <div className="p-5 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Daftar PIC Staff &amp; Leader</h2>
              <span className="text-xs font-mono text-slate-500">{picAccounts.length} akun</span>
            </div>

            {picAccounts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Belum ada akses PIC Staff atau Leader.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[520px] overflow-y-auto">
                {picAccounts.map((acc) => {
                  const whNames = acc.warehouseIds
                    .map((id) => warehouseNameMap.get(id))
                    .filter(Boolean);
                  const isEditing = editingAccessId === acc.id;

                  return (
                    <div key={acc.id} className="px-5 py-3.5 hover:bg-slate-50">
                      {isEditing ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              type="text"
                              value={editAccessName}
                              onChange={(e) => setEditAccessName(e.target.value)}
                              placeholder="Nama PIC"
                              className="sm:col-span-7 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                            />
                            <select
                              value={editAccessRole}
                              onChange={(e) =>
                                setEditAccessRole(e.target.value === 'leader' ? 'leader' : 'staff')
                              }
                              className="sm:col-span-5 h-8 px-2 text-xs bg-white border border-slate-300 rounded"
                            >
                              <option value="staff">Staff</option>
                              <option value="leader">Leader</option>
                            </select>
                          </div>

                          {warehouses.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {warehouses.map((wh) => {
                                const checked = editAccessWarehouseIds.includes(wh.id);
                                return (
                                  <label
                                    key={wh.id}
                                    className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        if (e.target.checked) {
                                          setEditAccessWarehouseIds((prev) => [...prev, wh.id]);
                                        } else {
                                          setEditAccessWarehouseIds((prev) =>
                                            prev.filter((id) => id !== wh.id)
                                          );
                                        }
                                      }}
                                    />
                                    <span>{wh.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingAccessId(null)}
                              className="h-8 px-2.5 text-xs text-slate-600 cursor-pointer"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSavePicAccessEdit(acc.id)}
                              className="h-8 px-3 text-xs font-semibold text-white bg-slate-900 rounded cursor-pointer"
                            >
                              Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-slate-900 truncate">
                                {acc.name}
                              </span>
                              <span className="text-[11px] font-mono uppercase text-slate-500">
                                {acc.role}
                              </span>
                            </div>
                            {whNames.length > 0 && (
                              <p className="mt-0.5 text-xs text-slate-500 truncate">
                                {whNames.join(', ')}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAccessId(acc.id);
                                setEditAccessName(acc.name);
                                setEditAccessRole(acc.role);
                                setEditAccessWarehouseIds(acc.warehouseIds || []);
                              }}
                              title="Edit"
                              className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeletePicAccess(acc.id)}
                              title="Hapus"
                              className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreatePicAccess}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200"
          >
            <div className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Tambah Akses PIC</h2>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label htmlFor="pic-acc-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nama PIC *
                </label>
                <input
                  id="pic-acc-name"
                  type="text"
                  required
                  minLength={BLUEPRINT_LIMITS.PIC_NAME_MIN}
                  maxLength={BLUEPRINT_LIMITS.PIC_NAME_MAX}
                  value={accessName}
                  onChange={(e) => setAccessName(e.target.value)}
                  placeholder="Nama PIC"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Peran *</span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  {(['staff', 'leader'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAccessRole(r)}
                      className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                        accessRole === r
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {r === 'staff' ? 'Staff' : 'Leader'}
                    </button>
                  ))}
                </div>
              </div>

              {warehouses.length > 0 && (
                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">Gudang</span>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    {warehouses.map((wh) => {
                      const checked = accessWarehouseIds.includes(wh.id);
                      return (
                        <label
                          key={wh.id}
                          className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setAccessWarehouseIds((prev) => [...prev, wh.id]);
                              } else {
                                setAccessWarehouseIds((prev) => prev.filter((id) => id !== wh.id));
                              }
                            }}
                          />
                          <span>{wh.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-4 bg-slate-50 flex justify-end">
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Simpan</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MANUAL MODE — TAB 3: NO. PALLET PER GUDANG */}
      {inputMode === 'manual' && activeTab === 'pallets' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-slate-900">Master No. Pallet</h2>
                <span className="text-xs font-mono text-slate-500">
                  {filteredMasterPallets.length}
                </span>
              </div>
              <select
                aria-label="Pilih Gudang"
                value={effectivePalletWhId}
                onChange={(e) => {
                  setPalletWhId(e.target.value);
                  setPalletZoneId('');
                }}
                className="h-9 px-3 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg"
              >
                {warehouses.length === 0 && <option value="">Belum ada gudang</option>}
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.name}
                  </option>
                ))}
              </select>
            </div>

            {filteredMasterPallets.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Belum ada No. Pallet.</div>
            ) : (
              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-[480px] overflow-y-auto">
                {filteredMasterPallets.map((mp) => (
                  <div
                    key={mp.id}
                    className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-mono font-semibold text-slate-900 truncate">
                          {mp.palletNo}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {mp.zone && mp.zone !== 'Overflow' ? mp.zone : 'Umum'}
                        </p>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (editingPalletId === mp.id) {
                              setEditingPalletId(null);
                            } else {
                              setEditingPalletId(mp.id);
                              setEditPalletZoneId(mp.zoneId || '');
                            }
                          }}
                          className={`p-1 cursor-pointer ${
                            editingPalletId === mp.id
                              ? 'text-slate-900'
                              : 'text-slate-400 hover:text-slate-900'
                          }`}
                          title="Edit zona"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteMasterPallet(mp.id).then(() => onDataMutated())}
                          className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                          title="Hapus"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {editingPalletId === mp.id && (
                      <div className="pt-2 border-t border-slate-200 space-y-1.5">
                        <select
                          aria-label={`Zona ${mp.palletNo}`}
                          value={editPalletZoneId}
                          onChange={(e) => setEditPalletZoneId(e.target.value)}
                          className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded"
                        >
                          <option value="">Umum</option>
                          {palletCompatibleZones.map((zn) => (
                            <option key={zn.id} value={zn.id}>
                              {zn.name}
                            </option>
                          ))}
                        </select>
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingPalletId(null)}
                            className="px-2 py-1 text-[11px] text-slate-600 cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveMasterPalletZone(mp.id)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 rounded cursor-pointer"
                          >
                            Simpan
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 space-y-5">
            <form
              onSubmit={handleAddMasterPallets}
              className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200"
            >
              <div className="p-5">
                <h2 className="text-sm font-semibold text-slate-900">Tambah No. Pallet</h2>
              </div>
              <div className="p-5 space-y-4">
                {palletCompatibleZones.length > 0 && (
                  <div>
                    <label htmlFor="mp-zone" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Zona Racking
                    </label>
                    <select
                      id="mp-zone"
                      value={palletZoneId}
                      onChange={(e) => setPalletZoneId(e.target.value)}
                      className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">Otomatis</option>
                      {palletCompatibleZones.map((zn) => (
                        <option key={zn.id} value={zn.id}>
                          {zn.name} ({ZONE_TYPE_META[zn.type].label})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="mp-input" className="block text-xs font-medium text-slate-700 mb-1.5">
                    No. Pallet *
                  </label>
                  <textarea
                    id="mp-input"
                    rows={3}
                    required
                    value={palletInput}
                    onChange={(e) => setPalletInput(e.target.value)}
                    placeholder="PLT-A01, PLT-A02"
                    className="w-full p-3 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
              <div className="px-5 py-4 bg-slate-50 flex justify-end">
                <button
                  type="submit"
                  disabled={isBusy || !effectivePalletWhId}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Simpan</span>
                </button>
              </div>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              <div className="p-5">
                <h3 className="text-sm font-semibold text-slate-900">Rentang Pallet</h3>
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
                    className="w-full h-9 px-2.5 text-xs font-mono uppercase border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="rng-start" className="block text-xs text-slate-600 mb-1">
                    Dari
                  </label>
                  <input
                    id="rng-start"
                    type="number"
                    min={1}
                    max={99}
                    value={rangeStart}
                    onChange={(e) => setRangeStart(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="rng-end" className="block text-xs text-slate-600 mb-1">
                    Sampai
                  </label>
                  <input
                    id="rng-end"
                    type="number"
                    min={1}
                    max={99}
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="px-5 py-3.5 bg-slate-50 flex justify-end">
                <button
                  type="button"
                  disabled={isBusy || !effectivePalletWhId}
                  onClick={() => void handleGeneratePalletRange()}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  Generate
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MANUAL MODE — TAB 4: NAMA BARANG */}
      {inputMode === 'manual' && activeTab === 'items' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            <div className="p-5 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Master Barang</h2>
              <span className="text-xs font-mono text-slate-500">{masterItems.length}</span>
            </div>
            {masterItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Belum ada data barang.</div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[500px] overflow-y-auto">
                {masterItems.map((it) => (
                  <div key={it.id} className="px-5 py-3 hover:bg-slate-50">
                    {editingItemId === it.id ? (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="text"
                          value={editItemName}
                          onChange={(e) => setEditItemName(e.target.value)}
                          placeholder="Nama barang"
                          className="flex-1 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          list="master-unit-options"
                          value={editItemDefaultUnit}
                          onChange={(e) => setEditItemDefaultUnit(e.target.value)}
                          placeholder="Satuan"
                          className="w-full sm:w-32 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingItemId(null)}
                            className="h-8 px-2.5 text-xs text-slate-600 cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveItemEdit(it.id)}
                            className="h-8 px-3 text-xs font-semibold text-white bg-slate-900 rounded cursor-pointer"
                          >
                            Simpan
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium text-slate-900">{it.name}</p>
                          {it.defaultUnit && (
                            <p className="text-xs text-slate-500">{it.defaultUnit}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingItemId(it.id);
                              setEditItemName(it.name);
                              setEditItemDefaultUnit(it.defaultUnit || '');
                            }}
                            className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
                            title="Edit"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteMasterItem(it.id).then(() => onDataMutated())}
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                            title="Hapus"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreateItem}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200"
          >
            <div className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Tambah Barang</h2>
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
                  placeholder="Nama barang"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label htmlFor="mi-unit" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Satuan Default
                </label>
                <input
                  id="mi-unit"
                  type="text"
                  list="master-unit-options"
                  maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                  value={itemDefaultUnit}
                  onChange={(e) => setItemDefaultUnit(e.target.value)}
                  placeholder="Karton"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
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
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Simpan</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MANUAL MODE — TAB 5: NAMA SATUAN */}
      {inputMode === 'manual' && activeTab === 'units' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            <div className="p-5 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Master Satuan</h2>
              <span className="text-xs font-mono text-slate-500">{masterUnits.length}</span>
            </div>
            {masterUnits.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Belum ada satuan.</div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[500px] overflow-y-auto">
                {masterUnits.map((u) => (
                  <div key={u.id} className="px-5 py-3 hover:bg-slate-50">
                    {editingUnitId === u.id ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={editUnitName}
                          onChange={(e) => setEditUnitName(e.target.value)}
                          placeholder="Nama satuan"
                          className="flex-1 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                        />
                        <button
                          type="button"
                          onClick={() => setEditingUnitId(null)}
                          className="h-8 px-2.5 text-xs text-slate-600 cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveUnitEdit(u.id)}
                          className="h-8 px-3 text-xs font-semibold text-white bg-slate-900 rounded cursor-pointer"
                        >
                          Simpan
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-sm font-medium text-slate-900">{u.name}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUnitId(u.id);
                              setEditUnitName(u.name);
                            }}
                            className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
                            title="Edit"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteMasterUnit(u.id).then(() => onDataMutated())}
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                            title="Hapus"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreateUnit}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200"
          >
            <div className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Tambah Satuan</h2>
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
                  placeholder="Karton"
                  className="w-full h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
            <div className="px-5 py-4 bg-slate-50 flex justify-end">
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Simpan</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
