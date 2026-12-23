import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import {
  AlertCircle,
  Camera,
  CameraOff,
  Keyboard,
  Loader2,
  ScanBarcode,
  X,
} from 'lucide-react';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (code: string) => void;
  title?: string;
  subtitle?: string;
  continuous?: boolean;
  lastScanMessage?: string | null;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  onClose,
  onScan,
  title = 'Scan Barcode Bahan',
  subtitle = 'Arahkan kamera ke barcode atau gunakan scanner USB/Bluetooth.',
  continuous = false,
  lastScanMessage,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const lastScannedRef = useRef<{ code: string; at: number } | null>(null);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'error' | 'stopped'>(
    'stopped'
  );
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    onScanRef.current = onScan;
    onCloseRef.current = onClose;
  }, [onScan, onClose]);

  const stopCamera = useCallback(() => {
    if (controlsRef.current) {
      try {
        controlsRef.current.stop();
      } catch {
        // ignore stop errors when camera already released
      }
      controlsRef.current = null;
    }
    const videoEl = videoRef.current;
    if (videoEl && videoEl.srcObject) {
      const stream = videoEl.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoEl.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setCameraError(
        'Kamera tidak tersedia di perangkat atau browser ini. Gunakan kolom input manual / scanner USB di bawah.'
      );
      return;
    }

    const videoEl = videoRef.current;
    if (!videoEl) return;

    setCameraState('starting');
    setCameraError(null);

    try {
      const reader = new BrowserMultiFormatReader();
      const controls = await reader.decodeFromConstraints(
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        videoEl,
        (result) => {
          if (!result) return;
          const rawText = result.getText().trim();
          if (!rawText) return;

          const now = Date.now();
          if (
            lastScannedRef.current &&
            lastScannedRef.current.code === rawText &&
            now - lastScannedRef.current.at < 1500
          ) {
            return;
          }
          lastScannedRef.current = { code: rawText, at: now };

          try {
            if (typeof navigator.vibrate === 'function') {
              navigator.vibrate(60);
            }
          } catch {
            // vibrate unsupported
          }

          onScanRef.current(rawText);
          if (!continuous) {
            stopCamera();
            onCloseRef.current();
          }
        }
      );
      controlsRef.current = controls;
      setCameraState('active');
    } catch (err) {
      stopCamera();
      const msg = err instanceof Error ? err.message : String(err);
      setCameraState('error');
      if (/permission|denied|notallowed/i.test(msg)) {
        setCameraError(
          'Izin kamera ditolak. Aktifkan izin kamera pada browser atau ketik / scan barcode dengan scanner USB di bawah.'
        );
      } else if (/notfound|device|video/i.test(msg)) {
        setCameraError(
          'Kamera tidak ditemukan pada perangkat ini. Gunakan kolom input manual atau scanner USB di bawah.'
        );
      } else {
        setCameraError(
          'Tidak dapat membuka kamera scanner. Gunakan kolom input manual atau scanner USB di bawah.'
        );
      }
    }
  }, [continuous, stopCamera]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setCameraState('stopped');
      setCameraError(null);
      setManualCode('');
      lastScannedRef.current = null;
      return;
    }

    const focusTimer = window.setTimeout(() => {
      manualInputRef.current?.focus();
    }, 150);

    const startTimer = window.setTimeout(() => {
      void startCamera();
    }, 100);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCamera();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.clearTimeout(focusTimer);
      window.clearTimeout(startTimer);
      window.removeEventListener('keydown', onKey);
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  if (!open) return null;

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    onScan(cleaned);
    setManualCode('');
    if (!continuous) {
      stopCamera();
      onClose();
    } else {
      manualInputRef.current?.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-[#3B2321]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-scanner-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopCamera();
          onClose();
        }
      }}
    >
      <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md p-5 space-y-4 my-auto shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3
              id="barcode-scanner-title"
              className="text-base font-bold text-[#4D2F2D] flex items-center gap-2"
            >
              <ScanBarcode className="w-5 h-5 text-[#A34257] shrink-0" />
              <span>{title}</span>
            </h3>
            <p className="text-xs text-[#6D5854] mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Tutup scanner barcode"
            className="p-1.5 rounded-lg text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Camera Viewport */}
        <div className="relative rounded-xl overflow-hidden bg-[#2C1A19] border border-[#D7CEC9] aspect-[4/3] flex items-center justify-center">
          <video
            ref={videoRef}
            muted
            playsInline
            className={`w-full h-full object-cover ${
              cameraState === 'active' ? 'opacity-100' : 'opacity-20'
            }`}
          />

          {cameraState === 'active' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-[74%] h-[42%] rounded-xl border-2 border-[#F2B6C0] shadow-[0_0_0_9999px_rgba(44,26,25,0.42)] relative">
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-[#F2B6C0]/90 animate-pulse" />
              </div>
            </div>
          )}

          {cameraState === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#FAF7F5] text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-[#F2B6C0]" />
              <span>Membuka kamera...</span>
            </div>
          )}

          {cameraState === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-5 text-center text-[#FAF7F5]">
              <CameraOff className="w-7 h-7 text-[#F2B6C0]" />
              <p className="text-xs leading-relaxed text-[#F1ECE9]">{cameraError}</p>
              <button
                type="button"
                onClick={() => void startCamera()}
                className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#F2B6C0] text-[#3B2321] hover:bg-[#E89EA9] cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Coba Kamera Lagi</span>
              </button>
            </div>
          )}
        </div>

        {lastScanMessage && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#24724B]/10 border border-[#24724B]/30 text-xs font-semibold text-[#24724B]">
            <ScanBarcode className="w-4 h-4 shrink-0" />
            <span className="truncate">{lastScanMessage}</span>
          </div>
        )}

        {/* Manual / HID USB/Bluetooth Barcode Gun Input */}
        <form onSubmit={handleManualSubmit} className="space-y-2 pt-1 border-t border-[#D7CEC9]">
          <label
            htmlFor="manual-barcode-input"
            className="flex items-center gap-1.5 text-[11px] font-semibold text-[#6D5854]"
          >
            <Keyboard className="w-3.5 h-3.5 text-[#A34257]" />
            <span>Scanner USB/Bluetooth atau Ketik Manual</span>
          </label>
          <div className="flex items-center gap-2">
            <input
              ref={manualInputRef}
              id="manual-barcode-input"
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Contoh: MNK-251219-1234"
              autoComplete="off"
              className="flex-1 min-w-0 px-3 py-2 text-xs sm:text-sm font-mono bg-white border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="px-4 py-2 text-xs sm:text-sm font-bold rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] cursor-pointer disabled:opacity-45 shrink-0"
            >
              Cari
            </button>
          </div>
          {cameraError && (
            <p className="flex items-start gap-1.5 text-[11px] text-[#9E630B]">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>Scanner USB/Bluetooth tetap berfungsi otomatis saat kolom di atas aktif.</span>
            </p>
          )}
        </form>
      </div>
    </div>
  );
};
