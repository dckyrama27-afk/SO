import { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (barcodeText: string) => void;
}

export function BarcodeScannerModal({ isOpen, onClose, onDetected }: BarcodeScannerModalProps) {
  const scannerElementId = useId().replace(/:/g, '_');
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setStatusError(null);
    setIsStarting(true);

    const startScanner = async () => {
      try {
        const html5Qr = new Html5Qrcode(scannerElementId);
        scannerRef.current = html5Qr;

        await html5Qr.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 260, height: 150 },
            aspectRatio: 1.333,
          },
          (decodedText) => {
            if (cancelled) return;
            cancelled = true;
            void html5Qr
              .stop()
              .catch(() => {})
              .finally(() => {
                onDetected(decodedText);
                onClose();
              });
          },
          () => {
            // Ignore per-frame decode misses
          }
        );

        if (!cancelled) {
          setIsStarting(false);
        }
      } catch (err) {
        if (!cancelled) {
          setIsStarting(false);
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
            setStatusError(
              'Izin kamera ditolak. Silakan izinkan akses kamera pada browser atau ketik nomor pallet secara manual.'
            );
          } else {
            setStatusError(
              'Kamera tidak tersedia pada perangkat ini. Anda tetap dapat menggunakan pemindai barcode USB atau mengetik nomor pallet langsung.'
            );
          }
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance) {
        void instance
          .stop()
          .catch(() => {})
          .finally(() => {
            try {
              instance.clear();
            } catch {
              // ignore clear errors
            }
          });
      }
    };
  }, [isOpen, onClose, onDetected, scannerElementId]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Pemindai Barcode Pallet"
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Camera className="w-4 h-4 text-slate-700" />
            <h3 className="text-base font-semibold text-slate-900">Pindai Barcode No. Pallet</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Tutup pemindai"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          {statusError ? (
            <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
              {statusError}
            </div>
          ) : (
            <div className="relative bg-slate-950 rounded-md overflow-hidden min-h-[240px] flex items-center justify-center">
              <div id={scannerElementId} className="w-full" />
              {isStarting && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-200">
                  Menyiapkan kamera perangkat...
                </div>
              )}
            </div>
          )}

          <p className="mt-3 text-xs text-slate-500">
            Arahkan kamera ke label barcode atau QR kode nomor pallet. Pemindaian akan terisi otomatis.
          </p>

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
