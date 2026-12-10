import React, { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';

interface PWAInstallButtonProps {
  variant?: 'navbar' | 'mobile' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'navbar' }) => {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    isInIframe,
    isInAppBrowser,
    isIOSSafari,
    install,
  } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState<'ios' | 'android' | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  const shouldRenderButton = isInstallable || isIOS || isAndroid || variant === 'card' || variant === 'navbar';
  if (!shouldRenderButton) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) return;
    }
    if (isIOS) {
      setShowGuideModal('ios');
      return;
    }
    setShowGuideModal('android');
  };

  const handleCopyCurrentUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      // clipboard blocked
    }
  };

  const buttonLabel = isIOS && !isInstallable ? 'Pasang di iPhone' : 'Instal Aplikasi';

  return (
    <>
      {variant === 'card' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#FAF7F5] border border-[#D7CEC9] hover:border-[#A34257]/60 transition-all text-left cursor-pointer group"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#F2B6C0]/30 border border-[#A34257]/30 flex items-center justify-center text-[#A34257] shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#4D2F2D] group-hover:text-[#A34257] transition-colors">
                Pasang Aplikasi di Android &amp; iPhone
              </p>
              <p className="text-[11px] text-[#6D5854]">
                {isInstallable
                  ? 'Siap dipasang! Ketuk untuk menginstal langsung ke Layar Utama.'
                  : 'Ketuk untuk cara pemasangan atau pasang langsung di HP.'}
              </p>
            </div>
          </div>
          <Download className="w-4 h-4 text-[#A34257] shrink-0" />
        </button>
      ) : variant === 'mobile' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-lg transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>{buttonLabel}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#A34257] bg-[#FAF7F5] hover:bg-[#D7CEC9] border border-[#D7CEC9] hover:border-[#A34257]/50 rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer"
          title="Instal aplikasi ke perangkat Apple atau Android"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{buttonLabel}</span>
        </button>
      )}

      {showGuideModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#3B2321]/55 backdrop-blur-xs overflow-y-auto">
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl w-full max-w-md shadow-2xl overflow-hidden my-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#D7CEC9]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#F2B6C0]/30 border border-[#A34257]/30 flex items-center justify-center text-[#A34257]">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#4D2F2D]">
                    {showGuideModal === 'ios'
                      ? 'Pasang di iPhone / iPad (Safari)'
                      : 'Pasang di Android (Chrome)'}
                  </h3>
                  <p className="text-[11px] text-[#6D5854]">
                    PWA tidak memakai file APK/App Store — langsung dari browser HTTPS
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(null)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] hover:bg-[#F1ECE9] rounded-lg cursor-pointer"
                aria-label="Tutup panduan instalasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs text-[#4D2F2D]">
              {(isInIframe || isInAppBrowser || (isIOS && !isIOSSafari)) && (
                <div className="p-3.5 rounded-xl bg-[#9E630B]/10 border border-[#9E630B]/40 space-y-2">
                  <p className="font-bold text-[#9E630B] flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {isInIframe
                        ? 'Sedang Dibuka di Dalam Preview Frame'
                        : isInAppBrowser
                        ? 'Sedang Dibuka di Browser Dalam Aplikasi (WA/IG)'
                        : 'Wajib Buka di Browser Safari (Bukan Chrome iPhone)'}
                    </span>
                  </p>
                  <p className="text-[#4D2F2D] leading-relaxed">
                    {isInIframe
                      ? 'Pemasangan aplikasi HP tidak bisa dijalankan dari dalam frame preview AI Studio. Buka langsung URL aplikasi di Chrome (Android) atau Safari (iPhone).'
                      : isInAppBrowser
                      ? 'Browser bawaan WhatsApp/Instagram memblokir pemasangan aplikasi. Salin tautan lalu buka di Chrome (Android) atau Safari (iPhone).'
                      : 'Apple hanya mengizinkan pemasangan aplikasi web melalui browser Safari. Salin tautan di bawah lalu tempel di Safari.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyCurrentUrl()}
                    className="w-full py-2 px-3 rounded-lg bg-[#F1ECE9] border border-[#9E630B]/50 text-[#9E630B] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>
                      {copiedUrl ? 'Tautan Berhasil Disalin!' : 'Salin Tautan Aplikasi (HTTPS)'}
                    </span>
                  </button>
                </div>
              )}

              {showGuideModal === 'ios' ? (
                <ol className="space-y-3">
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
                    <span className="w-6 h-6 rounded-full bg-[#F2B6C0]/30 text-[#A34257] font-bold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <div className="space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <span>Buka di Safari &amp; Ketuk Bagikan (Share)</span>
                        <Share className="w-3.5 h-3.5 text-[#A34257]" />
                      </p>
                      <p className="text-[#6D5854]">
                        Apple memblokir tombol unduh otomatis di iPhone. Ketuk ikon kotak dengan panah ke atas di bilah bawah Safari.
                      </p>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
                    <span className="w-6 h-6 rounded-full bg-[#F2B6C0]/30 text-[#A34257] font-bold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <div className="space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <span>Pilih &ldquo;Tambahkan ke Layar Utama&rdquo;</span>
                        <PlusSquare className="w-3.5 h-3.5 text-[#A34257]" />
                      </p>
                      <p className="text-[#6D5854]">
                        Gulir menu ke bawah lalu ketuk <strong>Add to Home Screen</strong>.
                      </p>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
                    <span className="w-6 h-6 rounded-full bg-[#24724B]/15 text-[#24724B] font-bold flex items-center justify-center shrink-0">
                      3
                    </span>
                    <div className="space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <span>Ketuk &ldquo;Tambah&rdquo; (Add)</span>
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#24724B]" />
                      </p>
                      <p className="text-[#6D5854]">
                        Ikon <strong>elcraft karyawan</strong> langsung muncul di layar utama iPhone tanpa App Store.
                      </p>
                    </div>
                  </li>
                </ol>
              ) : (
                <ol className="space-y-3">
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
                    <span className="w-6 h-6 rounded-full bg-[#F2B6C0]/30 text-[#A34257] font-bold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <div className="space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <span>Buka URL langsung di Google Chrome</span>
                        <MoreVertical className="w-3.5 h-3.5 text-[#A34257]" />
                      </p>
                      <p className="text-[#6D5854]">
                        Pastikan menggunakan URL aplikasi langsung di <strong>Chrome</strong> (bukan WhatsApp/IG/tab pratinjau), lalu ketuk ikon titik tiga di pojok kanan atas.
                      </p>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9]">
                    <span className="w-6 h-6 rounded-full bg-[#24724B]/15 text-[#24724B] font-bold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <div className="space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <span>Pilih &ldquo;Instal Aplikasi&rdquo; / &ldquo;Tambahkan ke Layar Utama&rdquo;</span>
                      </p>
                      <p className="text-[#6D5854]">
                        Konfirmasi pemasangan agar aplikasi <strong>elcraft karyawan</strong> terpasang dan bisa dibuka penuh dari layar utama Android.
                      </p>
                    </div>
                  </li>
                </ol>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowGuideModal(showGuideModal === 'ios' ? 'android' : 'ios')}
                  className="text-[11px] text-[#A34257] hover:underline cursor-pointer"
                >
                  {showGuideModal === 'ios' ? 'Lihat panduan Android' : 'Lihat panduan iPhone (Safari)'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowGuideModal(null)}
                  className="px-4 py-2 text-xs font-semibold text-[#4D2F2D] bg-[#F2B6C0] hover:bg-[#E89EA9] rounded-lg cursor-pointer"
                >
                  Mengerti
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
