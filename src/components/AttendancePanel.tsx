import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Download,
  RefreshCw,
  Search,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import type {
  AttendanceRecord,
  AttendanceType,
  AuthUser,
  Employee,
} from '../types';
import { exportAttendanceExcel } from '../utils/brosExportImport';

export interface QueuedAttendancePayload {
  id: string;
  employeeId?: string;
  type: AttendanceType;
  photoDataUrl: string;
  captureMethod: 'live-camera';
  capturedAt: string;
  employeeName: string;
}

interface AttendancePanelProps {
  currentUser: AuthUser;
  authToken: string;
  employees: Employee[];
  attendance: AttendanceRecord[];
  offlineQueue: QueuedAttendancePayload[];
  isOnline: boolean;
  onAttendanceSaved: (record: AttendanceRecord) => void;
  onQueueOfflineAttendance: (payload: QueuedAttendancePayload) => void;
  onSyncOfflineQueue: () => Promise<void>;
}

export const AttendancePanel: React.FC<AttendancePanelProps> = ({
  currentUser,
  authToken,
  employees,
  attendance,
  offlineQueue,
  isOnline,
  onAttendanceSaved,
  onQueueOfflineAttendance,
  onSyncOfflineQueue,
}) => {
  const isManager = currentUser.role === 'owner' || currentUser.role === 'admin';
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.accountStatus === 'active'),
    [employees]
  );
  const [empSearch, setEmpSearch] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState(currentUser.id);
  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return activeEmployees;
    return activeEmployees.filter(
      (e) => e.name.toLowerCase().includes(q) || e.department.toLowerCase().includes(q)
    );
  }, [activeEmployees, empSearch]);

  useEffect(() => {
    if (activeEmployees.length > 0 && !activeEmployees.some((e) => e.id === selectedEmpId)) {
      const firstStaff = activeEmployees.find((e) => e.userRole !== 'owner') || activeEmployees[0];
      setSelectedEmpId(firstStaff.id);
    }
  }, [activeEmployees, selectedEmpId]);

  const [attendanceType, setAttendanceType] = useState<AttendanceType>('masuk');
  const [cameraActive, setCameraActive] = useState(false);
  const [capturedPhoto, setCapturedPhoto] = useState<string>('');
  const [capturedAtIso, setCapturedAtIso] = useState<string>('');
  const [cameraError, setCameraError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<AttendanceRecord | null>(null);

  // Pagination (10 per page)
  const [page, setPage] = useState(1);
  const pageSize = 10;

  useEffect(() => {
    setPage(1);
  }, [attendance.length]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const startLiveCamera = async () => {
    setCameraError('');
    setCapturedPhoto('');
    setCapturedAtIso('');
    stopCamera();
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Browser tidak mendukung akses kamera langsung. Gunakan Chrome/Safari HTTPS.');
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: 'user' }, width: { ideal: 720 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (exactErr) {
        if (exactErr instanceof Error && exactErr.name === 'OverconstrainedError') {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } },
            audio: false,
          });
        } else {
          throw exactErr;
        }
      }

      const videoTrack = stream.getVideoTracks()[0];
      const trackSettings = videoTrack?.getSettings?.();
      if (trackSettings?.facingMode === 'environment') {
        stream.getTracks().forEach((t) => t.stop());
        setCameraError('Hanya kamera depan yang diizinkan untuk absensi.');
        return;
      }

      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? `Kamera depan tidak tersedia atau izin ditolak: ${err.message}`
          : 'Gagal menyalakan kamera depan.'
      );
    }
  };

  const captureSelfieFromCamera = () => {
    if (!videoRef.current || !streamRef.current?.active) {
      setCameraError('Kamera depan belum aktif.');
      return;
    }
    const video = videoRef.current;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setCameraError('Tunggu hingga tampilan kamera depan muncul sebelum mengambil foto.');
      return;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    const scale = Math.min(1, 720 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // Stamp real-time capture timestamp directly onto the photo so gallery photos cannot be used
    const captureDate = new Date();
    const stampLabel = `LIVE · ${captureDate.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })} ${captureDate.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })}`;
    const barHeight = Math.max(26, Math.round(canvas.height * 0.07));
    ctx.fillStyle = 'rgba(77, 47, 45, 0.78)';
    ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);
    ctx.fillStyle = '#FAF7F5';
    ctx.font = `bold ${Math.max(12, Math.round(barHeight * 0.48))}px sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(stampLabel, 12, canvas.height - barHeight / 2);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.74);
    setCapturedPhoto(dataUrl);
    setCapturedAtIso(captureDate.toISOString());
    stopCamera();
  };

  const handleSubmitAttendance = async () => {
    setFeedback(null);
    if (!capturedPhoto || !capturedAtIso) {
      setFeedback({
        type: 'err',
        text: 'Ambil foto langsung dari kamera real-time terlebih dahulu (tidak bisa memakai foto dari galeri HP).',
      });
      return;
    }

    const targetEmp = activeEmployees.find((e) => e.id === selectedEmpId);
    const chosenEmpId = isManager && targetEmp ? targetEmp.id : currentUser.id;
    const chosenEmpName = isManager && targetEmp ? targetEmp.name : currentUser.name;

    if (!isOnline) {
      onQueueOfflineAttendance({
        id: `q-${Date.now()}`,
        employeeId: chosenEmpId,
        type: attendanceType,
        photoDataUrl: capturedPhoto,
        captureMethod: 'live-camera',
        capturedAt: capturedAtIso,
        employeeName: chosenEmpName,
      });
      setCapturedPhoto('');
      setCapturedAtIso('');
      setFeedback({
        type: 'warn',
        text: 'Sinyal offline terdeteksi. Foto kamera langsung disimpan ke antrean dan otomatis terkirim saat online.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/attendance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          employeeId: chosenEmpId,
          type: attendanceType,
          photoDataUrl: capturedPhoto,
          captureMethod: 'live-camera',
          capturedAt: capturedAtIso,
          source: 'live',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal menyimpan absensi.' });
        return;
      }
      onAttendanceSaved(data.record);
      setCapturedPhoto('');
      setCapturedAtIso('');
      setFeedback({
        type: 'ok',
        text: `Absen ${attendanceType === 'masuk' ? 'Masuk' : 'Pulang'} untuk ${
          data.record.employeeName
        } berhasil dicatat dengan foto kamera real-time!`,
      });
    } catch {
      onQueueOfflineAttendance({
        id: `q-${Date.now()}`,
        employeeId: chosenEmpId,
        type: attendanceType,
        photoDataUrl: capturedPhoto,
        captureMethod: 'live-camera',
        capturedAt: capturedAtIso,
        employeeName: chosenEmpName,
      });
      setCapturedPhoto('');
      setCapturedAtIso('');
      setFeedback({
        type: 'warn',
        text: 'Koneksi terputus saat mengirim. Absen masuk antrean offline untuk dikirim ulang otomatis.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(attendance.length / pageSize));
  const paginatedAttendance = attendance.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-6">
      {offlineQueue.length > 0 && (
        <div className="bg-[#FAF7F5] border border-[#9E630B]/50 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <CloudOff className="w-5 h-5 text-[#9E630B] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#9E630B]">
                {offlineQueue.length} Absen Menunggu Sinkronisasi Offline
              </p>
              <p className="text-xs text-[#6D5854]">
                Foto kamera real-time tersimpan aman di perangkat dan siap dikirim saat sinyal stabil.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!isOnline}
            onClick={() => void onSyncOfflineQueue()}
            className="px-4 py-2 text-xs font-semibold bg-[#DEC193] text-[#4D2F2D] rounded-xl cursor-pointer disabled:opacity-50 shrink-0"
          >
            {isOnline ? 'Sinkronkan Sekarang' : 'Menunggu Sinyal...'}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Real-Time Camera Form Only (No GPS, No Gallery Upload) */}
        <section className="lg:col-span-5 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold text-[#4D2F2D]">Absensi Foto Real-Time</h2>
            <p className="text-xs text-[#6D5854]">
              Tanpa GPS. Wajib mengambil foto langsung dari kamera depan saat ini (galeri HP &amp;
              kamera belakang tidak dapat digunakan).
            </p>
          </div>

          {isManager && activeEmployees.length > 0 && (
            <div className="space-y-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6D5854] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEmpSearch(val);
                    const match = activeEmployees.find((emp) =>
                      emp.name.toLowerCase().includes(val.trim().toLowerCase())
                    );
                    if (match) setSelectedEmpId(match.id);
                  }}
                  placeholder="Cari nama atau kelompok karyawan..."
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
                />
              </div>
              <select
                value={selectedEmpId}
                onChange={(e) => setSelectedEmpId(e.target.value)}
                className="w-full px-3 py-2.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] focus:border-[#A34257] rounded-xl text-[#4D2F2D] outline-none"
              >
                {filteredEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} — {emp.department}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            {(['masuk', 'pulang'] as AttendanceType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setAttendanceType(t)}
                className={`py-3 px-4 rounded-xl border text-sm font-semibold transition-all cursor-pointer ${
                  attendanceType === t
                    ? 'bg-[#F2B6C0] text-[#3B2321] border-[#A34257]'
                    : 'bg-[#F1ECE9] text-[#4D2F2D] border-[#D7CEC9] hover:border-[#A34257]/50'
                }`}
              >
                {t === 'masuk' ? 'Absen Masuk' : 'Absen Pulang'}
              </button>
            ))}
          </div>

          {/* Live Camera Only (Zero file/gallery input) */}
          <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4D2F2D] flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-[#A34257]" />
                <span>Kamera Depan (Selfie Real-Time)</span>
              </span>
              {!cameraActive && (
                <button
                  type="button"
                  onClick={() => void startLiveCamera()}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-lg cursor-pointer flex items-center gap-1.5"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>{capturedPhoto ? 'Foto Ulang' : 'Buka Kamera Depan'}</span>
                </button>
              )}
            </div>

            {cameraActive && (
              <div className="space-y-2.5">
                <div className="relative rounded-xl overflow-hidden bg-black aspect-square max-h-72 mx-auto border border-[#A34257]/50">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover scale-x-[-1]"
                  />
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-[#B83B44]/90 text-white text-[10px] font-bold tracking-wide">
                    LIVE KAMERA DEPAN
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={captureSelfieFromCamera}
                    className="flex-1 py-2.5 text-xs font-bold bg-[#C4D6CC] text-[#4D2F2D] rounded-xl cursor-pointer"
                  >
                    Ambil Foto Real-Time Sekarang
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-2.5 text-xs text-[#6D5854] bg-[#FAF7F5] border border-[#D7CEC9] rounded-xl cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              </div>
            )}

            {capturedPhoto && !cameraActive && (
              <div className="space-y-2">
                <img
                  src={capturedPhoto}
                  alt="Foto Absensi Real-Time"
                  className="w-48 h-48 object-cover rounded-xl mx-auto border-2 border-[#A34257]"
                />
                <p className="text-[11px] text-center text-[#24724B] font-medium">
                  Foto kamera real-time siap dikirim (berstempel waktu otomatis).
                </p>
              </div>
            )}

            {!cameraActive && !capturedPhoto && !cameraError && (
              <p className="text-[11px] text-[#6D5854]">
                Tekan &ldquo;Buka Kamera Depan&rdquo; untuk mengambil foto kehadiran secara langsung.
              </p>
            )}

            {cameraError && <p className="text-xs text-[#B83B44]">{cameraError}</p>}
          </div>

          {feedback && (
            <div
              className={`p-3 rounded-xl border text-xs ${
                feedback.type === 'ok'
                  ? 'bg-[#24724B]/10 border-[#24724B]/40 text-[#24724B]'
                  : feedback.type === 'warn'
                  ? 'bg-[#9E630B]/10 border-[#9E630B]/40 text-[#9E630B]'
                  : 'bg-[#B83B44]/10 border-[#B83B44]/40 text-[#B83B44]'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmitAttendance()}
            className="w-full py-3.5 px-4 rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            {submitting ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>
              {submitting
                ? 'Mengirim Absen...'
                : `Kirim Absen ${attendanceType === 'masuk' ? 'Masuk' : 'Pulang'}`}
            </span>
          </button>
        </section>

        {/* Right Column: Attendance History Table (No GPS columns) */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#A34257] shrink-0" />
                  <span>Riwayat Absensi Real-Time ({attendance.length})</span>
                </h3>
                <p className="text-xs text-[#6D5854]">
                  {isManager
                    ? 'Menampilkan foto kamera langsung beserta stempel waktu kehadiran karyawan.'
                    : 'Menampilkan riwayat absensi Anda pada periode terpilih.'}
                </p>
              </div>
              <button
                type="button"
                disabled={attendance.length === 0}
                onClick={() => void exportAttendanceExcel(attendance)}
                className="w-9 h-9 flex items-center justify-center text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                title="Ekspor riwayat absensi ke Excel"
                aria-label="Ekspor riwayat absensi ke Excel"
              >
                <Download className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                    <th className="py-2.5 px-3">Foto Live</th>
                    <th className="py-2.5 px-3">Karyawan</th>
                    <th className="py-2.5 px-3">Jenis</th>
                    <th className="py-2.5 px-3">Tanggal &amp; Jam</th>
                    <th className="py-2.5 px-3">Verifikasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D7CEC9]">
                  {paginatedAttendance.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#6D5854]">
                        Belum ada catatan absensi pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    paginatedAttendance.map((rec) => (
                      <tr key={rec.id} className="hover:bg-[#F1ECE9]/60">
                        <td className="py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => setPreviewPhoto(rec)}
                            className="w-10 h-10 rounded-full overflow-hidden border border-[#A34257]/60 cursor-pointer block"
                            title="Lihat foto absensi lebih besar"
                          >
                            <img
                              src={rec.photoUrl}
                              alt={rec.employeeName}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-semibold text-[#4D2F2D]">{rec.employeeName}</p>
                          <p className="text-[11px] text-[#6D5854]">
                            {rec.source === 'offline-sync'
                              ? 'Sinkron Offline'
                              : 'Foto Real-Time'}
                          </p>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                              rec.type === 'masuk'
                                ? 'bg-[#24724B]/15 text-[#24724B]'
                                : 'bg-[#9E630B]/15 text-[#9E630B]'
                            }`}
                          >
                            {rec.type === 'masuk' ? 'Masuk' : 'Pulang'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[#4D2F2D]">
                          <p>{rec.date}</p>
                          <p className="text-[11px] text-[#6D5854]">
                            {new Date(rec.timestamp).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#24724B]/10 text-[#24724B] text-[11px] font-semibold">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Kamera Langsung</span>
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 text-xs text-[#6D5854]">
                <span>
                  Halaman {page} dari {totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page === 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={page === totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="p-2 rounded-lg bg-[#F1ECE9] border border-[#D7CEC9] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Photo Inspection Modal */}
      {previewPhoto && (
        <div className="fixed inset-0 z-50 bg-[#3B2321]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#D7CEC9]">
              <div>
                <p className="text-sm font-bold text-[#4D2F2D]">{previewPhoto.employeeName}</p>
                <p className="text-xs text-[#6D5854]">
                  Absen {previewPhoto.type === 'masuk' ? 'Masuk' : 'Pulang'} · {previewPhoto.date}{' '}
                  {new Date(previewPhoto.timestamp).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1.5 text-[#6D5854] hover:text-[#4D2F2D] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <img
                src={previewPhoto.photoUrl}
                alt={previewPhoto.employeeName}
                className="w-full max-h-80 object-cover rounded-xl border border-[#D7CEC9]"
              />
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 text-[#24724B] font-semibold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Terverifikasi Kamera Langsung (Real-Time)</span>
                </span>
                <span className="text-[#6D5854]">
                  {previewPhoto.source === 'offline-sync' ? 'Sinkron Offline' : 'Live'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
