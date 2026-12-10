import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  Database,
  FileSpreadsheet,
  LogOut,
  Map as MapIcon,
  Menu,
  ScanBarcode,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExcelReportView } from './components/ExcelReportView';
import { LiveSkuMap } from './components/LiveSkuMap';
import { LoginScreen } from './components/LoginScreen';
import { MasterDataManager } from './components/MasterDataManager';
import { SoHistoryDashboard } from './components/SoHistoryDashboard';
import { type ScanPrefillTarget, StockOpnameWorkspace } from './components/StockOpnameWorkspace';
import { getRoleLabel, getTodayLocalDate } from './lib/palletUtils';
import {
  ApiError,
  fetchWmsState,
  logoutOperator,
  restoreSession,
  setAuthToken,
} from './services/wmsService';
import type {
  AppView,
  MasterItem,
  MasterPallet,
  MasterUnit,
  PalletSku,
  PicAccessAccount,
  SoRecord,
  UserProfile,
  UserRole,
  Warehouse,
} from './types/wms';

const STORAGE_WH_KEY = 'palletgrid_selected_warehouse';

const ALL_NAV_ITEMS: {
  id: AppView;
  label: string;
  icon: typeof ScanBarcode;
  roles: UserRole[];
}[] = [
  { id: 'so-input', label: 'Input SO', icon: ScanBarcode, roles: ['spv', 'leader', 'staff'] },
  { id: 'sku-map', label: 'Peta SKU', icon: MapIcon, roles: ['spv', 'leader', 'staff'] },
  { id: 'history', label: 'Riwayat SO', icon: ClipboardList, roles: ['spv', 'leader'] },
  { id: 'excel-report', label: 'Report Excel', icon: FileSpreadsheet, roles: ['spv', 'leader'] },
  { id: 'master-data', label: 'Master Data', icon: Database, roles: ['spv'] },
];

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);

  const [activeView, setActiveView] = useState<AppView>('so-input');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [picAccounts, setPicAccounts] = useState<PicAccessAccount[]>([]);
  const [masterItems, setMasterItems] = useState<MasterItem[]>([]);
  const [masterUnits, setMasterUnits] = useState<MasterUnit[]>([]);
  const [masterPallets, setMasterPallets] = useState<MasterPallet[]>([]);
  const [pallets, setPallets] = useState<PalletSku[]>([]);
  const [soRecords, setSoRecords] = useState<SoRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_WH_KEY) || '';
    } catch {
      return '';
    }
  });
  const [soDate, setSoDate] = useState<string>(getTodayLocalDate);
  const [prefillTarget, setPrefillTarget] = useState<ScanPrefillTarget | null>(null);

  const handleChangeSoDate = useCallback((nextDate: string) => {
    const today = getTodayLocalDate();
    setSoDate(nextDate && nextDate > today ? today : nextDate);
  }, []);

  useEffect(() => {
    let mounted = true;
    void restoreSession()
      .then((restoredUser) => {
        if (mounted && restoredUser) {
          setUser(restoredUser);
        }
      })
      .catch(() => {
        // Ignore transient startup network errors
      })
      .finally(() => {
        if (mounted) setAuthReady(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const visibleNavItems = useMemo(() => {
    if (!user) return [];
    return ALL_NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const isAllowed = visibleNavItems.some((item) => item.id === activeView);
    if (!isAllowed) {
      setActiveView('so-input');
    }
  }, [user, visibleNavItems, activeView]);

  const refreshState = useCallback(async () => {
    if (!user) return;
    try {
      const state = await fetchWmsState();
      setWarehouses(state.warehouses);
      setPicAccounts(state.picAccounts || []);
      setMasterItems(state.masterItems);
      setMasterUnits(state.masterUnits);
      setMasterPallets(state.masterPallets);
      setPallets(state.pallets);
      setSoRecords(state.soRecords);
      setDataError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthToken('');
        setUser(null);
      } else {
        setDataError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setDataLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setWarehouses([]);
      setPicAccounts([]);
      setMasterItems([]);
      setMasterUnits([]);
      setMasterPallets([]);
      setPallets([]);
      setSoRecords([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    void refreshState();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshState();
      }
    }, 8000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [user, refreshState]);

  useEffect(() => {
    if (warehouses.length === 0) {
      if (selectedWarehouseId) setSelectedWarehouseId('');
      return;
    }
    const stillExists = warehouses.some((w) => w.id === selectedWarehouseId);
    if (!stillExists) {
      const firstId = warehouses[0].id;
      setSelectedWarehouseId(firstId);
      try {
        localStorage.setItem(STORAGE_WH_KEY, firstId);
      } catch {
        // ignore storage restrictions
      }
    }
  }, [warehouses, selectedWarehouseId]);

  const handleSelectWarehouse = (warehouseId: string) => {
    setSelectedWarehouseId(warehouseId);
    try {
      localStorage.setItem(STORAGE_WH_KEY, warehouseId);
    } catch {
      // ignore storage restrictions
    }
  };

  const handleAuthenticated = (authedUser: UserProfile, preferredWarehouseId?: string) => {
    if (preferredWarehouseId) {
      handleSelectWarehouse(preferredWarehouseId);
    }
    setActiveView('so-input');
    setUser(authedUser);
  };

  const handleLogout = async () => {
    await logoutOperator();
    setUser(null);
  };

  const activeWarehouse = useMemo(
    () => warehouses.find((w) => w.id === selectedWarehouseId) || null,
    [warehouses, selectedWarehouseId]
  );

  const currentNavLabel = useMemo(
    () => visibleNavItems.find((item) => item.id === activeView)?.label || 'Workspace',
    [visibleNavItems, activeView]
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-xs text-slate-400">Memuat...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="h-14 px-5 border-b border-slate-200 flex items-center justify-between">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              PalletGrid
            </span>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="p-1.5 text-slate-500 hover:text-slate-900 lg:hidden cursor-pointer"
              aria-label="Tutup menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="p-3 space-y-0.5">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveView(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="min-w-0">
            <p className="text-[11px] text-slate-400">{getRoleLabel(user.role)}</p>
            <p className="text-sm font-semibold text-slate-900 truncate">{user.displayName}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="p-2 -ml-2 text-slate-600 hover:text-slate-900 lg:hidden cursor-pointer"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              {activeWarehouse && (
                <>
                  <span className="text-slate-500 truncate hidden sm:inline">
                    {activeWarehouse.name}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 hidden sm:inline">
                    /
                  </span>
                </>
              )}
              <h1 className="font-semibold text-slate-900 truncate">{currentNavLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeView !== 'so-input' ? (
              <button
                type="button"
                onClick={() => setActiveView('so-input')}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                Input SO
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveView('sku-map')}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                Peta SKU
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {dataError && (
            <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
              {dataError}
            </div>
          )}

          {dataLoading ? (
            <div className="space-y-4">
              <div className="h-16 bg-white border border-slate-200 rounded-xl" />
              <div className="h-72 bg-white border border-slate-200 rounded-xl" />
            </div>
          ) : (
            <>
              {activeView === 'so-input' && (
                <StockOpnameWorkspace
                  user={user}
                  warehouses={warehouses}
                  masterItems={masterItems}
                  masterUnits={masterUnits}
                  masterPallets={masterPallets}
                  selectedWarehouseId={selectedWarehouseId}
                  onSelectWarehouse={handleSelectWarehouse}
                  soDate={soDate}
                  onChangeSoDate={handleChangeSoDate}
                  pallets={pallets}
                  soRecords={soRecords}
                  prefillTarget={prefillTarget}
                  onClearPrefill={() => setPrefillTarget(null)}
                  onOpenSkuMap={() => setActiveView('sku-map')}
                  onOpenMasterData={() => setActiveView('master-data')}
                  onDataMutated={refreshState}
                />
              )}

              {activeView === 'sku-map' && (
                <LiveSkuMap
                  user={user}
                  warehouses={warehouses}
                  masterItems={masterItems}
                  masterUnits={masterUnits}
                  masterPallets={masterPallets}
                  selectedWarehouseId={selectedWarehouseId}
                  onSelectWarehouse={handleSelectWarehouse}
                  pallets={pallets}
                  onStartScan={(target) => {
                    if (target.soDate) {
                      handleChangeSoDate(target.soDate);
                    }
                    setPrefillTarget(target);
                    setActiveView('so-input');
                  }}
                  onDataMutated={refreshState}
                />
              )}

              {activeView === 'history' && (user.role === 'spv' || user.role === 'leader') && (
                <SoHistoryDashboard
                  user={user}
                  warehouses={warehouses}
                  masterItems={masterItems}
                  masterUnits={masterUnits}
                  soRecords={soRecords}
                  onStartScan={() => setActiveView('so-input')}
                  onDataMutated={refreshState}
                />
              )}

              {activeView === 'excel-report' && (user.role === 'spv' || user.role === 'leader') && (
                <ExcelReportView
                  warehouses={warehouses}
                  masterItems={masterItems}
                  masterUnits={masterUnits}
                  masterPallets={masterPallets}
                  pallets={pallets}
                  soRecords={soRecords}
                />
              )}

              {activeView === 'master-data' && user.role === 'spv' && (
                <MasterDataManager
                  warehouses={warehouses}
                  picAccounts={picAccounts}
                  masterItems={masterItems}
                  masterUnits={masterUnits}
                  masterPallets={masterPallets}
                  pallets={pallets}
                  selectedWarehouseId={selectedWarehouseId}
                  onSelectWarehouse={handleSelectWarehouse}
                  onProceedToScan={() => setActiveView('so-input')}
                  onDataMutated={refreshState}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
