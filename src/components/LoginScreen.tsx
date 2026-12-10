import { Warehouse, ScanBarcode, Map, ClipboardList, ArrowRight } from 'lucide-react';

interface LoginScreenProps {
  onLogin: () => void;
  isSigningIn: boolean;
  errorMessage: string | null;
}

export function LoginScreen({ onLogin, isSigningIn, errorMessage }: LoginScreenProps) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            PalletGrid
          </span>
          <div className="hidden sm:flex items-center gap-6 text-sm text-slate-500">
            <span className="whitespace-nowrap">Stock Opname</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Peta SKU Real-Time</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Pelacakan Pallet</span>
          </div>
          <button
            type="button"
            onClick={onLogin}
            disabled={isSigningIn}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSigningIn ? 'Memproses...' : 'Masuk Operator'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center">
        <div className="max-w-6xl mx-auto w-full px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7">
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-tight text-balance">
              Kontrol Stock Opname dan Peta SKU Berbasis Nomor Pallet
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-xl">
              Catat hasil penghitungan fisik gudang langsung melalui pemindai barcode pallet, pantau
              ketersediaan rak secara real-time, dan unduh laporan riwayat opname lintas tanggal.
            </p>

            {errorMessage && (
              <div className="mt-6 p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
                {errorMessage}
              </div>
            )}

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onLogin}
                disabled={isSigningIn}
                className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>{isSigningIn ? 'Menghubungkan Akun...' : 'Masuk dengan Akun Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            <div className="p-5 flex items-start gap-4">
              <div className="w-9 h-9 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                <Warehouse className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Multi-Gudang Terstruktur</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Pilih fasilitas gudang aktif dan atur konfigurasi lorong serta bay rak sesuai tata letak fisik.
                </p>
              </div>
            </div>

            <div className="p-5 flex items-start gap-4">
              <div className="w-9 h-9 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                <ScanBarcode className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Pemindai Barcode Pallet</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Mendukung kamera perangkat maupun pemindai laser USB untuk pencatatan item, satuan, dan tanggal kedaluwarsa.
                </p>
              </div>
            </div>

            <div className="p-5 flex items-start gap-4">
              <div className="w-9 h-9 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                <Map className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Peta SKU Real-Time</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Setiap hasil SO langsung memperbarui tata letak hunian pallet dan status kedaluwarsa di lantai gudang.
                </p>
              </div>
            </div>

            <div className="p-5 flex items-start gap-4">
              <div className="w-9 h-9 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                <ClipboardList className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Laporan Riwayat Rentang Tanggal</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Telusuri rekam jejak opname per periode tanggal dan ekspor data ke format CSV siap audit.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between text-xs text-slate-500">
          <span>PalletGrid Warehouse Management</span>
          <span>Akses Terverifikasi</span>
        </div>
      </footer>
    </div>
  );
}
