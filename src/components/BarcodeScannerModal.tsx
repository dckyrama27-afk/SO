import { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, Flashlight, RefreshCw, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (barcodeText: string) => void;
}

interface CameraOption {
  id: string;
  label: string;
}

const SUPPORTED_BARCODE_FORMATS: Html5QrcodeSupportedFormats[] = [
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
];

export function BarcodeScannerModal({ isOpen, onClose, onDetected }: BarcodeScannerModalProps) {
  const scannerElementId = useId().replace(/:/g, '_');
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);

  onCloseRef.current = onClose;
  onDetectedRef.current = onDetected;

  const [statusError, setStatusError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setCameras([]);
      setSelectedCameraId('');
      setTorchSupported(false);
      setTorchOn(false);
      setStatusError(null);
      return;
    }

    let cancelled = false;
    let isStopping = false;
    setStatusError(null);
    setIsStarting(true);
    setTorchSupported(false);
    setTorchOn(false);

    const safeStopInstance = async (instance: Html5Qrcode) => {
      if (isStopping) return;
      isStopping = true;
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
      } catch {
        // ignore stop errors when camera was not active
      }
      try {
        instance.clear();
      } catch {
        // ignore clear errors
      }
    };

    const startScanner = async () => {
      // Wait a tick so the DOM container exists cleanly
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (cancelled) return;

      const html5Qr = new Html5Qrcode(scannerElementId, {
        verbose: false,
        formatsToSupport: SUPPORTED_BARCODE_FORMATS,
        useBarCodeDetectorIfSupported: true,
      });
      scannerRef.current = html5Qr;

      const cameraTarget: string | MediaTrackConstraints = selectedCameraId
        ? selectedCameraId
        : { facingMode: 'environment' };

      const scanConfig = {
        fps: 15,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => ({
          width: Math.min(Math.max(200, Math.floor(viewfinderWidth * 0.88)), 420),
          height: Math.min(Math.max(110, Math.floor(viewfinderHeight * 0.55)), 240),
        }),
        disableFlip: false,
        videoConstraints: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          ...(selectedCameraId
            ? { deviceId: { exact: selectedCameraId } }
            : { facingMode: { ideal: 'environment' } }),
        },
      };

      const onScanSuccess = (decodedText: string) => {
        if (cancelled) return;
        const cleanText = decodedText.trim();
        if (!cleanText) return;
        cancelled = true;
        void safeStopInstance(html5Qr).finally(() => {
          onDetectedRef.current(cleanText);
          onCloseRef.current();
        });
      };

      try {
        await html5Qr.start(cameraTarget, scanConfig, onScanSuccess, () => {});
      } catch (primaryErr) {
        // Fallback: enumerate cameras and try first available camera if facingMode failed
        if (!selectedCameraId && !cancelled) {
          try {
            const list = await Html5Qrcode.getCameras();
            if (list.length > 0 && !cancelled) {
              const preferred =
                list.find((c) => /back|rear|environment/i.test(c.label)) || list[0];
              setCameras(list.map((c, idx) => ({ id: c.id, label: c.label || `Kamera ${idx + 1}` })));
              setSelectedCameraId(preferred.id);
              await safeStopInstance(html5Qr);
              return;
            }
          } catch {
            // fall through to primary error handling
          }
        }

        if (!cancelled) {
          setIsStarting(false);
          const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
            setStatusError(
              'Izin kamera ditolak. Silakan izinkan akses kamera pada browser atau ketik nomor pallet secara manual.'
            );
          } else {
            setStatusError(
              'Kamera tidak dapat diakses pada perangkat ini. Anda tetap dapat menggunakan pemindai barcode USB atau mengetik nomor pallet langsung.'
            );
          }
        }
        return;
      }

      if (cancelled) {
        await safeStopInstance(html5Qr);
        return;
      }

      setIsStarting(false);

      // Populate available cameras & check torch capability without interrupting active scan
      try {
        const caps = html5Qr.getRunningTrackCameraCapabilities();
        const torchFeature = caps.torchFeature?.();
        if (torchFeature && torchFeature.isSupported()) {
          setTorchSupported(true);
        }
      } catch {
        // Torch capability unavailable
      }

      try {
        const list = await Html5Qrcode.getCameras();
        if (!cancelled && list.length > 0) {
          setCameras(list.map((c, idx) => ({ id: c.id, label: c.label || `Kamera ${idx + 1}` })));
        }
      } catch {
        // Ignore camera enumeration failure once already scanning
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance) {
        void safeStopInstance(instance);
      }
    };
  }, [isOpen, selectedCameraId, scannerElementId]);

  const handleToggleTorch = async () => {
    const instance = scannerRef.current;
    if (!instance || !torchSupported) return;
    try {
      const next = !torchOn;
      await instance.getRunningTrackCameraCapabilities().torchFeature().apply(next);
      setTorchOn(next);
    } catch {
      // ignore if device denies torch change
    }
  };

  const handleCycleCamera = () => {
    if (cameras.length < 2) return;
    const currentIdx = cameras.findIndex((c) => c.id === selectedCameraId);
    const nextIdx = (currentIdx + 1) % cameras.length;
    setSelectedCameraId(cameras[nextIdx].id);
  };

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
            <div className="relative bg-slate-950 rounded-md overflow-hidden min-h-[260px] flex items-center justify-center">
              <div id={scannerElementId} className="w-full [&_video]:w-full [&_video]:object-cover" />
              {isStarting && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-200">
                  Menyiapkan kamera perangkat...
                </div>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              {isStarting
                ? 'Mengaktifkan kamera...'
                : statusError
                ? 'Gunakan input manual atau pemindai USB.'
                : 'Kamera aktif — posisikan barcode 1D atau QR tepat di dalam kotak.'}
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {cameras.length > 1 && (
                <button
                  type="button"
                  onClick={handleCycleCamera}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Ganti Kamera</span>
                </button>
              )}
              {torchSupported && (
                <button
                  type="button"
                  onClick={() => void handleToggleTorch()}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-md transition-colors cursor-pointer ${
                    torchOn
                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Flashlight className="w-3.5 h-3.5" />
                  <span>{torchOn ? 'Matikan Flash' : 'Lampu Flash'}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors cursor-pointer ml-auto"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
