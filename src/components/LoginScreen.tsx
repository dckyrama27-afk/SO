import React, { useEffect, useState } from 'react';
import { ArrowRight, KeyRound, Lock, Mail, User as UserIcon } from 'lucide-react';
import {
  bootstrapAdminAccount,
  fetchAuthStatus,
  loginOperator,
  registerOperator,
} from '../services/wmsService';
import type { UserProfile } from '../types/wms';

interface LoginScreenProps {
  onAuthenticated: (user: UserProfile) => void;
}

type AuthMode = 'login' | 'register' | 'bootstrap' | 'passcode';

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [hasUsers, setHasUsers] = useState(true);
  const [hasAdminPasscode, setHasAdminPasscode] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void fetchAuthStatus()
      .then((status) => {
        if (!mounted) return;
        setHasUsers(status.hasUsers);
        setHasAdminPasscode(status.hasAdminPasscode);
        if (!status.hasUsers && !status.hasAdminPasscode) {
          setMode('bootstrap');
        } else {
          setMode('login');
        }
      })
      .catch(() => {
        if (mounted) setMode('login');
      })
      .finally(() => {
        if (mounted) setStatusLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      if (mode === 'bootstrap') {
        const res = await bootstrapAdminAccount({ displayName, email, password });
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        const res = await registerOperator({ displayName, email, password });
        onAuthenticated(res.user);
      } else if (mode === 'passcode') {
        const res = await loginOperator({ passcode });
        onAuthenticated(res.user);
      } else {
        const res = await loginOperator({ email, password });
        onAuthenticated(res.user);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Autentikasi gagal.');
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
            <span className="whitespace-nowrap">Peta SKU Real-Time</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Pelacakan Pallet</span>
          </div>
          <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
            Akses Operator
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
              Catat hasil penghitungan fisik gudang langsung melalui pemindai barcode pallet, pantau
              ketersediaan rak secara langsung, dan unduh laporan riwayat opname lintas tanggal.
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 max-w-md w-full lg:ml-auto">
              {statusLoading ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  Menyiapkan gerbang autentikasi...
                </div>
              ) : (
                <>
                  {mode === 'bootstrap' ? (
                    <div className="mb-6">
                      <h2 className="text-lg font-semibold text-slate-900">
                        Buat Akun Supervisor Pertama
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Belum ada operator terdaftar. Daftarkan akun pertama untuk mengaktifkan akses sistem.
                      </p>
                    </div>
                  ) : (
                    <div className="mb-6">
                      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                        <button
                          type="button"
                          onClick={() => {
                            setMode('login');
                            setErrorMessage(null);
                          }}
                          className={`flex-1 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                            mode === 'login'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Masuk
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMode('register');
                            setErrorMessage(null);
                          }}
                          className={`flex-1 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                            mode === 'register'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Daftar Operator
                        </button>
                        {hasAdminPasscode && (
                          <button
                            type="button"
                            onClick={() => {
                              setMode('passcode');
                              setErrorMessage(null);
                            }}
                            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                              mode === 'passcode'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Passcode
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {errorMessage && (
                    <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                      {errorMessage}
                    </div>
                  )}

                  <form onSubmit={handleSubmit} className="space-y-4">
                    {(mode === 'bootstrap' || mode === 'register') && (
                      <div>
                        <label
                          htmlFor="auth-name"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          Nama Lengkap
                        </label>
                        <div className="relative">
                          <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-name"
                            type="text"
                            required
                            minLength={2}
                            maxLength={100}
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            placeholder="Contoh: Budi Santoso"
                            className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>
                      </div>
                    )}

                    {mode !== 'passcode' ? (
                      <>
                        <div>
                          <label
                            htmlFor="auth-email"
                            className="block text-xs font-medium text-slate-700 mb-1.5"
                          >
                            Email Operator
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-email"
                              type="email"
                              required
                              maxLength={150}
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="nama@perusahaan.com"
                              className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="auth-password"
                            className="block text-xs font-medium text-slate-700 mb-1.5"
                          >
                            Kata Sandi
                          </label>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-password"
                              type="password"
                              required
                              minLength={6}
                              maxLength={128}
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="Minimal 6 karakter"
                              className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>
                        </div>
                      </>
                    ) : (
                      <div>
                        <label
                          htmlFor="auth-passcode"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          Passcode Supervisor
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-passcode"
                            type="password"
                            required
                            value={passcode}
                            onChange={(e) => setPasscode(e.target.value)}
                            placeholder="Masukkan passcode server"
                            className="w-full h-10 pl-9 pr-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <span>
                        {isSubmitting
                          ? 'Memproses...'
                          : mode === 'bootstrap'
                          ? 'Aktifkan & Masuk'
                          : mode === 'register'
                          ? 'Daftar & Masuk'
                          : 'Masuk ke Workspace'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    {!hasUsers && hasAdminPasscode && mode === 'login' && (
                      <p className="text-xs text-slate-500 text-center">
                        Anda dapat masuk menggunakan tab Passcode atau mendaftar sebagai operator baru.
                      </p>
                    )}
                  </form>
                </>
              )}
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
