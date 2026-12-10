import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, ShieldCheck, UserCheck, Users } from 'lucide-react';
import { fetchPicOptions, loginWithRole } from '../services/wmsService';
import {
  BLUEPRINT_LIMITS,
  type PicOptionInfo,
  type UserProfile,
  type UserRole,
} from '../types/wms';

interface LoginScreenProps {
  onAuthenticated: (user: UserProfile, preferredWarehouseId?: string) => void;
}

const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  staff: 'Akses Input & Scan SO serta Monitoring Peta SKU melalui pilihan PIC (1 PIC hanya 1 login aktif).',
  leader: 'Akses penuh operasional, Riwayat SO, dan Report Excel tanpa akses edit Master Data.',
  spv: 'Akses penuh seluruh modul termasuk pengaturan Master Data dan Layout Peta SKU.',
};

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [role, setRole] = useState<UserRole>('staff');
  const [picName, setPicName] = useState('');
  const [selectedStaffPic, setSelectedStaffPic] = useState('');
  const [picOptions, setPicOptions] = useState<PicOptionInfo[]>([]);
  const [loadingPics, setLoadingPics] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadPics = useCallback(async () => {
    setLoadingPics(true);
    try {
      const res = await fetchPicOptions();
      setPicOptions(res.pics);
      setSelectedStaffPic((prev) => {
        if (prev && res.pics.some((p) => p.name === prev && !p.isOnline)) return prev;
        const firstAvailable = res.pics.find((p) => !p.isOnline);
        return firstAvailable ? firstAvailable.name : '';
      });
    } catch {
      // ignore transient error
    } finally {
      setLoadingPics(false);
    }
  }, []);

  useEffect(() => {
    void loadPics();
  }, [loadPics]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const chosenName = role === 'staff' ? selectedStaffPic : picName.trim();
    if (!chosenName) {
      setErrorMessage(
        role === 'staff'
          ? 'Pilih nama PIC yang tersedia terlebih dahulu.'
          : 'Masukkan nama Anda terlebih dahulu.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await loginWithRole(role, chosenName);
      const staffInfo =
        role === 'staff' ? picOptions.find((p) => p.name === chosenName) : undefined;
      onAuthenticated(res.user, staffInfo?.warehouseIds[0]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
      if (role === 'staff') {
        void loadPics();
      }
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
            <span className="whitespace-nowrap">Layout Peta SKU Kustom</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Laporan Excel</span>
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
              Kontrol Stock Opname dan Peta SKU Multi-Zona Gudang
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-xl">
              Kelola Racking, Kontainer, Cold Storage, Freezer, dan Chiller secara real-time dengan
              kontrol akses SPV, Leader, dan Staff PIC.
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 max-w-md w-full lg:ml-auto">
              <h2 className="text-lg font-semibold text-slate-900">Pilih Akses Masuk</h2>
              <p className="mt-1 text-xs text-slate-500">{ROLE_DESCRIPTIONS[role]}</p>

              {/* Role Switcher */}
              <div className="mt-5 grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
                {(
                  [
                    { id: 'staff', label: 'Staff', icon: UserCheck },
                    { id: 'leader', label: 'Leader', icon: Users },
                    { id: 'spv', label: 'SPV', icon: ShieldCheck },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = role === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setRole(item.id);
                        setErrorMessage(null);
                        if (item.id === 'staff') {
                          void loadPics();
                        }
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {errorMessage && (
                <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                  {errorMessage}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                {role === 'staff' ? (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="staff-pic-select" className="block text-xs font-medium text-slate-700">
                        Opsi Pilihan PIC Staff
                      </label>
                      <button
                        type="button"
                        onClick={() => void loadPics()}
                        disabled={loadingPics}
                        className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${loadingPics ? 'animate-spin' : ''}`} />
                        <span>Muat ulang</span>
                      </button>
                    </div>

                    {picOptions.length === 0 ? (
                      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
                        Belum ada daftar PIC terdaftar. Masuk sebagai <strong>SPV</strong> terlebih dahulu
                        untuk membuat Gudang dan mendaftarkan nama PIC.
                      </div>
                    ) : (
                      <>
                        <select
                          id="staff-pic-select"
                          value={selectedStaffPic}
                          onChange={(e) => setSelectedStaffPic(e.target.value)}
                          required
                          className="w-full h-11 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                        >
                          <option value="">-- Pilih Nama PIC --</option>
                          {picOptions.map((opt) => (
                            <option key={opt.uid} value={opt.name} disabled={opt.isOnline}>
                              {opt.name} ({opt.warehouseNames.join(', ')})
                              {opt.isOnline ? ' — Sedang Login' : ''}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1.5 text-[11px] text-slate-500">
                          Satu nama PIC hanya dapat login di satu perangkat pada waktu bersamaan.
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="pic-name"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Nama {role === 'spv' ? 'SPV' : 'Leader'}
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
                        placeholder={
                          role === 'spv' ? 'Contoh: Hendra (SPV)' : 'Contoh: Andi (Leader)'
                        }
                        className="w-full h-11 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting || (role === 'staff' && (!selectedStaffPic || picOptions.length === 0))}
                  className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <span>{isSubmitting ? 'Membuka Workspace...' : `Masuk sebagai ${role.toUpperCase()}`}</span>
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
