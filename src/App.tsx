import { useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ClipboardList,
  LogOut,
  Map as MapIcon,
  Menu,
  ScanBarcode,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LiveSkuMap } from './components/LiveSkuMap';
import { LoginScreen } from './components/LoginScreen';
import { SoHistoryDashboard } from './components/SoHistoryDashboard';
import { StockOpnameWorkspace } from './components/StockOpnameWorkspace';
import { WarehouseManager } from './components/WarehouseManager';
import { auth, googleProvider } from './lib/firebase';
import { getTodayLocalDate } from './lib/palletUtils';
import {
  ensureUserProfile,
  subscribePallets,
  subscribeSoRecords,
  subscribeWarehouses,
} from './services/wmsService';
import type { AppView, PalletSku, SoRecord, Warehouse } from './types/wms';

const STORAGE_WH_KEY = 'palletgrid_selected_warehouse';

const NAV_ITEMS: { id: AppView; label: string; icon: typeof ScanBarcode }[] = [
  { id: 'so-input', label: 'Scan & Input SO', icon: ScanBarcode },
  { id: 'sku-map', label: 'Peta SKU Real-Time', icon: MapIcon },
  { id: 'history', label: 'Riwayat SO', icon: ClipboardList },
  { id: 'warehouses', label: 'Kelola Gudang', icon: WarehouseIcon },
];

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<AppView>('so-input');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [pallets, setPallets] = useState<PalletSku[]>([]);
  const [soRecords, setSoRecords] = useState<SoRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_WH_KEY) || '';
    } catch {
      return '';
    }
  });
  const [soDate, setSoDate] = useState<string>(getTodayLocalDate);
  const [prefillPalletNo, setPrefillPalletNo] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void ensureUserProfile(nextUser).catch((err) => {
          setDataError(err instanceof Error ? err.message : String(err));
        });
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid || '';

  useEffect(() => {
    if (!authReady || !uid) {
      setWarehouses([]);
      setPallets([]);
      setSoRecords([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    setDataError(null);

    const handleErr = (err: Error) => {
      setDataError(err.message);
      setDataLoading(false);
    };

    const unsubWh = subscribeWarehouses((list) => {
      setWarehouses(list);
      setDataLoading(false);
    }, handleErr);

    const unsubPallets = subscribePallets((list) => {
      setPallets(list);
    }, handleErr);

    const unsubRecords = subscribeSoRecords((list) => {
      setSoRecords(list);
    }, handleErr);

    return () => {
      unsubWh();
      unsubPallets();
      unsubRecords();
    };
  }, [authReady, uid]);

  useEffect(() => {
    if (warehouses.length === 0) return;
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

  const handleLogin = async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  const activeWarehouse = useMemo(
    () => warehouses.find((w) => w.id === selectedWarehouseId) || null,
    [warehouses, selectedWarehouseId]
  );

  const currentNavLabel = useMemo(
    () => NAV_ITEMS.find((item) => item.id === activeView)?.label || 'Workspace',
    [activeView]
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm text-slate-500">Memeriksa sesi autentikasi...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        onLogin={() => void handleLogin()}
        isSigningIn={isSigningIn}
        errorMessage={authError}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Drawer Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
            <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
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

          <nav className="p-3 space-y-1">
            {NAV_ITEMS.map((item) => {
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
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-blue-50 text-blue-800'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-900 truncate">
              {user.displayName || 'Operator Gudang'}
            </p>
            <p className="text-xs text-slate-500 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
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
              <span className="text-slate-500 truncate hidden sm:inline">
                {activeWarehouse ? `${activeWarehouse.code} · ${activeWarehouse.name}` : 'Pilih Gudang'}
              </span>
              <span aria-hidden="true" className="text-slate-300 hidden sm:inline">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">{currentNavLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeView !== 'so-input' && (
              <button
                type="button"
                onClick={() => setActiveView('so-input')}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Input Scan SO
              </button>
            )}
            {activeView === 'so-input' && (
              <button
                type="button"
                onClick={() => setActiveView('sku-map')}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Peta SKU Live
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {dataError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
              {dataError}
            </div>
          )}

          {dataLoading ? (
            <div className="space-y-4">
              <div className="h-20 bg-white border border-slate-200 rounded-lg" />
              <div className="h-80 bg-white border border-slate-200 rounded-lg" />
            </div>
          ) : (
            <>
              {activeView === 'so-input' && (
                <StockOpnameWorkspace
                  user={user}
                  warehouses={warehouses}
                  selectedWarehouseId={selectedWarehouseId}
                  onSelectWarehouse={handleSelectWarehouse}
                  soDate={soDate}
                  onChangeSoDate={setSoDate}
                  pallets={pallets}
                  soRecords={soRecords}
                  prefillPalletNo={prefillPalletNo}
                  onClearPrefill={() => setPrefillPalletNo(null)}
                  onOpenSkuMap={() => setActiveView('sku-map')}
                  onOpenWarehouses={() => setActiveView('warehouses')}
                />
              )}

              {activeView === 'sku-map' && (
                <LiveSkuMap
                  user={user}
                  warehouses={warehouses}
                  selectedWarehouseId={selectedWarehouseId}
                  onSelectWarehouse={handleSelectWarehouse}
                  pallets={pallets}
                  onScanPallet={(palletNo) => {
                    setPrefillPalletNo(palletNo);
                    setActiveView('so-input');
                  }}
                />
              )}

              {activeView === 'history' && (
                <SoHistoryDashboard
                  user={user}
                  warehouses={warehouses}
                  soRecords={soRecords}
                  onStartScan={() => setActiveView('so-input')}
                />
              )}

              {activeView === 'warehouses' && (
                <WarehouseManager
                  user={user}
                  warehouses={warehouses}
                  pallets={pallets}
                  selectedWarehouseId={selectedWarehouseId}
                  onSelectWarehouse={handleSelectWarehouse}
                  onProceedToScan={() => setActiveView('so-input')}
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
