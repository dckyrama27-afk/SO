import React, { useState } from 'react';
import { ArrowRight, UserCheck } from 'lucide-react';
import { loginWithPic } from '../services/wmsService';
import { BLUEPRINT_LIMITS, type UserProfile } from '../types/wms';

interface LoginScreenProps {
  onAuthenticated: (user: UserProfile) => void;
}

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [picName, setPicName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const res = await loginWithPic(picName);
      onAuthenticated(res.user);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
    } finally {
      setIsSubmitting(false);
    }
  };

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
            <span className="whitespace-nowrap">Master Data Gudang</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Peta SKU Real-Time</span>
          </div>
          <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
            Workspace Gudang
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center">
        <div className="max-w-6xl mx-auto w-full px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-6">
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-tight text-balance">
              Kontrol Stock Opname dan Peta SKU Berbasis Nomor Pallet
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-xl">
              Catat hasil penghitungan fisik gudang melalui pemindai barcode pallet, kelola master
              data gudang, PIC, barang, satuan, serta tarik laporan Excel kapan saja.
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 max-w-md w-full lg:ml-auto">
              <h2 className="text-lg font-semibold text-slate-900">Identitas PIC Bertugas</h2>
              <p className="mt-1 text-xs text-slate-500">
                Masukkan nama PIC Anda untuk langsung mulai bekerja di workspace gudang.
              </p>

              {errorMessage && (
                <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                  {errorMessage}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="pic-name"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Nama PIC
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="pic-name"
                      type="text"
                      required
                      autoFocus
                      minLength={BLUEPRINT_LIMITS.PIC_NAME_MIN}
                      maxLength={BLUEPRINT_LIMITS.PIC_NAME_MAX}
                      value={picName}
                      onChange={(e) => setPicName(e.target.value)}
                      placeholder="Contoh: Budi Santoso"
                      className="w-full h-11 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <span>{isSubmitting ? 'Membuka Workspace...' : 'Masuk ke Workspace'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between text-xs text-slate-500">
          <span>PalletGrid Warehouse Management</span>
          <span>Siap Vercel &amp; PostgreSQL</span>
        </div>
      </footer>
    </div>
  );
}
