import React, { useCallback, useEffect, useMemo, useState } from 'react';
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

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [role, setRole] = useState<UserRole>('staff');
  const [spvName, setSpvName] = useState('');
  const [selectedStaffPic, setSelectedStaffPic] = useState('');
  const [selectedLeaderPic, setSelectedLeaderPic] = useState('');
  const [picOptions, setPicOptions] = useState<PicOptionInfo[]>([]);
  const [loadingPics, setLoadingPics] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const staffOptions = useMemo(
    () => picOptions.filter((p) => p.role === 'staff'),
    [picOptions]
  );

  const leaderOptions = useMemo(
    () => picOptions.filter((p) => p.role === 'leader'),
    [picOptions]
  );

  const loadPics = useCallback(async () => {
    setLoadingPics(true);
    try {
      const res = await fetchPicOptions();
      setPicOptions(res.pics);

      const staffList = res.pics.filter((p) => p.role === 'staff');
      setSelectedStaffPic((prev) => {
        if (prev && staffList.some((p) => p.name === prev && !p.isOnline)) return prev;
        const firstAvailable = staffList.find((p) => !p.isOnline);
        return firstAvailable ? firstAvailable.name : '';
      });

      const leaderList = res.pics.filter((p) => p.role === 'leader');
      setSelectedLeaderPic((prev) => {
        if (prev && leaderList.some((p) => p.name === prev)) return prev;
        return leaderList[0]?.name || '';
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

    const chosenName =
      role === 'staff'
        ? selectedStaffPic
        : role === 'leader'
        ? selectedLeaderPic
        : spvName.trim();

    if (!chosenName) {
      setErrorMessage(
        role === 'spv'
          ? 'Masukkan nama SPV.'
          : `Pilih PIC ${role === 'staff' ? 'Staff' : 'Leader'}.`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await loginWithRole(role, chosenName);
      const activeList = role === 'staff' ? staffOptions : role === 'leader' ? leaderOptions : [];
      const picInfo = activeList.find((p) => p.name === chosenName);
      onAuthenticated(res.user, picInfo?.warehouseIds[0]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal masuk.');
      if (role !== 'spv') {
        void loadPics();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const isSubmitDisabled =
    isSubmitting ||
    (role === 'staff' && (!selectedStaffPic || staffOptions.length === 0)) ||
    (role === 'leader' && (!selectedLeaderPic || leaderOptions.length === 0));

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 sm:p-7 space-y-6">
        <div className="flex items-center justify-between">
          <span className="text-lg font-bold tracking-tight text-slate-900">PalletGrid</span>
          <button
            type="button"
            onClick={() => void loadPics()}
            disabled={loadingPics}
            aria-label="Muat ulang daftar PIC"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingPics ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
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
                  if (item.id !== 'spv') {
                    void loadPics();
                  }
                }}
                className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {role === 'staff' && (
            <div>
              <label
                htmlFor="staff-pic-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Nama PIC Staff
              </label>
              {staffOptions.length === 0 ? (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500">
                  Belum ada PIC Staff. Hubungi SPV.
                </div>
              ) : (
                <select
                  id="staff-pic-select"
                  value={selectedStaffPic}
                  onChange={(e) => setSelectedStaffPic(e.target.value)}
                  required
                  className="w-full h-11 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="">Pilih PIC Staff</option>
                  {staffOptions.map((opt) => (
                    <option key={opt.uid} value={opt.name} disabled={opt.isOnline}>
                      {opt.name}
                      {opt.warehouseNames.length > 0 ? ` (${opt.warehouseNames.join(', ')})` : ''}
                      {opt.isOnline ? ' — Aktif' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {role === 'leader' && (
            <div>
              <label
                htmlFor="leader-pic-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Nama PIC Leader
              </label>
              {leaderOptions.length === 0 ? (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500">
                  Belum ada PIC Leader. Hubungi SPV.
                </div>
              ) : (
                <select
                  id="leader-pic-select"
                  value={selectedLeaderPic}
                  onChange={(e) => setSelectedLeaderPic(e.target.value)}
                  required
                  className="w-full h-11 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="">Pilih PIC Leader</option>
                  {leaderOptions.map((opt) => (
                    <option key={opt.uid} value={opt.name}>
                      {opt.name}
                      {opt.warehouseNames.length > 0 ? ` (${opt.warehouseNames.join(', ')})` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {role === 'spv' && (
            <div>
              <label
                htmlFor="spv-name"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Nama SPV
              </label>
              <input
                id="spv-name"
                type="text"
                required
                autoFocus
                minLength={BLUEPRINT_LIMITS.PIC_NAME_MIN}
                maxLength={BLUEPRINT_LIMITS.PIC_NAME_MAX}
                value={spvName}
                onChange={(e) => setSpvName(e.target.value)}
                placeholder="Nama SPV"
                className="w-full h-11 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitDisabled}
            className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <span>{isSubmitting ? 'Memuat...' : `Masuk ${role.toUpperCase()}`}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
