import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Compass,
  ExternalLink,
  FileSpreadsheet,
  MapPin,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Video,
  X,
} from 'lucide-react';
import type {
  AttendanceRecord,
  AttendanceType,
  AuthUser,
  Employee,
  WorkLocationSetting,
} from '../types';
import { exportAttendanceExcel } from '../utils/brosExportImport';

export interface QueuedAttendancePayload {
  id: string;
  employeeId?: string;
  type: AttendanceType;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  photoDataUrl: string;
  capturedAt: string;
  employeeName: string;
}

interface AttendancePanelProps {
  currentUser: AuthUser;
  authToken: string;
  employees: Employee[];
  workLocation: WorkLocationSetting;
  attendance: AttendanceRecord[];
  offlineQueue: QueuedAttendancePayload[];
  isOnline: boolean;
  onAttendanceSaved: (record: AttendanceRecord) => void;
  onQueueOfflineAttendance: (payload: QueuedAttendancePayload) => void;
  onSyncOfflineQueue: () => Promise<void>;
  onWorkLocationUpdated: (setting: WorkLocationSetting) => void;
}

function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return Math.round(R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
}

export const AttendancePanel: React.FC<AttendancePanelProps> = ({
  currentUser,
  authToken,
  employees,
  workLocation,
  attendance,
  offlineQueue,
  isOnline,
  onAttendanceSaved,
  onQueueOfflineAttendance,
  onSyncOfflineQueue,
  onWorkLocationUpdated,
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
  const [cameraError, setCameraError] = useState('');

  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [coords, setCoords] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [gpsError, setGpsError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<AttendanceRecord | null>(null);

  // Geofence editor state (Owner/Admin)
  const [locForm, setLocForm] = useState<WorkLocationSetting>(workLocation);
  const [savingLoc, setSavingLoc] = useState(false);

  // Pagination (10 per page)
  const [page, setPage] = useState(1);
  const pageSize = 10;

  useEffect(() => {
    setLocForm(workLocation);
  }, [workLocation]);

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
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Browser tidak mendukung akses kamera langsung. Gunakan Chrome/Safari HTTPS.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false,
      });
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
          ? `Izin kamera ditolak atau tidak tersedia: ${err.message}`
          : 'Gagal menyalakan kamera langsung.'
      );
    }
  };

  const captureSelfieFromCamera = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    const scale = Math.min(1, 720 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    setCapturedPhoto(dataUrl);
    stopCamera();
  };

  const fetchGpsLocation = () => {
    setGpsError('');
    if (!navigator.geolocation) {
      setGpsStatus('error');
      setGpsError('Perangkat tidak mendukung GPS Geolocation.');
      return;
    }
    setGpsStatus('loading');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          acc: Math.round(pos.coords.accuracy || 0),
        });
        setGpsStatus('ready');
      },
      (err) => {
        setGpsStatus('error');
        setGpsError(
          err.code === 1
            ? 'Izin lokasi GPS ditolak. Aktifkan GPS browser (HTTPS wajib di HP).'
            : `Gagal mengunci titik GPS: ${err.message}`
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const distanceToOffice = useMemo(() => {
    if (!coords) return null;
    return haversineDistance(coords.lat, coords.lng, workLocation.latitude, workLocation.longitude);
  }, [coords, workLocation]);

  const handleSubmitAttendance = async () => {
    setFeedback(null);
    if (!coords) {
      setFeedback({ type: 'err', text: 'Ambil titik lokasi GPS terlebih dahulu.' });
      return;
    }
    if (!capturedPhoto) {
      setFeedback({
        type: 'err',
        text: 'Ambil foto selfie langsung dari kamera terlebih dahulu (tidak boleh unggah galeri).',
      });
      return;
    }

    const targetEmp = activeEmployees.find((e) => e.id === selectedEmpId);
    const chosenEmpId = isManager && targetEmp ? targetEmp.id : currentUser.id;
    const chosenEmpName = isManager && targetEmp ? targetEmp.name : currentUser.name;

    const nowIso = new Date().toISOString();
    if (!isOnline) {
      onQueueOfflineAttendance({
        id: `q-${Date.now()}`,
        employeeId: chosenEmpId,
        type: attendanceType,
        latitude: coords.lat,
        longitude: coords.lng,
        accuracyMeters: coords.acc,
        photoDataUrl: capturedPhoto,
        capturedAt: nowIso,
        employeeName: chosenEmpName,
      });
      setCapturedPhoto('');
      setFeedback({
        type: 'warn',
        text: 'Sinyal offline terdeteksi. Absen disimpan ke antrean lokal dan otomatis terkirim saat online.',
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
          latitude: coords.lat,
          longitude: coords.lng,
          accuracyMeters: coords.acc,
          photoDataUrl: capturedPhoto,
          capturedAt: nowIso,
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
      setFeedback({
        type: 'ok',
        text: `Absen ${attendanceType === 'masuk' ? 'Masuk' : 'Pulang'} untuk ${
          data.record.employeeName
        } berhasil dicatat secara real-time!`,
      });
    } catch {
      onQueueOfflineAttendance({
        id: `q-${Date.now()}`,
        employeeId: chosenEmpId,
        type: attendanceType,
        latitude: coords.lat,
        longitude: coords.lng,
        accuracyMeters: coords.acc,
        photoDataUrl: capturedPhoto,
        capturedAt: nowIso,
        employeeName: chosenEmpName,
      });
      setCapturedPhoto('');
      setFeedback({
        type: 'warn',
        text: 'Koneksi terputus saat mengirim. Absen masuk antrean offline untuk dikirim ulang otomatis.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveWorkLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLoc(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/settings/work-location', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(locForm),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal menyimpan pengaturan radius.' });
        return;
      }
      onWorkLocationUpdated(data.workLocation);
      setFeedback({ type: 'ok', text: 'Titik lokasi kerja & batas radius GPS berhasil diperbarui.' });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setSavingLoc(false);
    }
  };

  const useCurrentGpsForOffice = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      setLocForm((prev) => ({
        ...prev,
        latitude: Number(pos.coords.latitude.toFixed(6)),
        longitude: Number(pos.coords.longitude.toFixed(6)),
      }));
    });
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
                Data foto selfie dan koordinat GPS tersimpan aman di perangkat dan siap dikirim saat sinyal stabil.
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
        {/* Live Camera & GPS Form */}
        <section className="lg:col-span-5 bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-lg font-bold text-[#4D2F2D]">Absensi GPS & Kamera Langsung</h2>
            <p className="text-xs text-[#6D5854]">
              Catat kehadiran karyawan menggunakan kamera langsung saat ini (galeri foto dinonaktifkan).
            </p>
          </div>

          {isManager && activeEmployees.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#4D2F2D]">
                Pilih Karyawan yang Absen
              </label>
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

          {/* Step 1: GPS Location */}
          <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4D2F2D] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-[#A34257]" />
                <span>1. Kunci Titik Lokasi GPS</span>
              </span>
              <button
                type="button"
                onClick={fetchGpsLocation}
                className="px-3 py-1.5 text-xs font-semibold bg-[#FAF7F5] hover:bg-[#D7CEC9] text-[#A34257] border border-[#A34257]/40 rounded-lg cursor-pointer flex items-center gap-1.5"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>{gpsStatus === 'loading' ? 'Mencari GPS...' : coords ? 'Perbarui GPS' : 'Ambil GPS'}</span>
              </button>
            </div>

            {coords ? (
              <div className="text-xs space-y-1">
                <p className="text-[#24724B] font-medium">
                  Koordinat: {coords.lat.toFixed(6)}, {coords.lng.toFixed(6)} (Akurasi ±{coords.acc}m)
                </p>
                {distanceToOffice !== null && (
                  <p
                    className={
                      distanceToOffice <= workLocation.radiusMeters
                        ? 'text-[#6D5854]'
                        : 'text-[#B83B44] font-medium'
                    }
                  >
                    Jarak ke {workLocation.locationName}: {distanceToOffice}m (Batas:{' '}
                    {workLocation.radiusMeters}m
                    {workLocation.enforceRadius ? ' · Wajib Dalam Radius' : ' · Mode Pantau'})
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-[#6D5854]">
                Ketuk tombol &ldquo;Ambil GPS&rdquo; untuk merekam koordinat lokasi Anda.
              </p>
            )}
            {gpsError && <p className="text-xs text-[#B83B44]">{gpsError}</p>}
          </div>

          {/* Step 2: Live Camera Only */}
          <div className="p-4 rounded-xl bg-[#F1ECE9] border border-[#D7CEC9] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4D2F2D] flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-[#A34257]" />
                <span>2. Selfie Kamera Langsung</span>
              </span>
              {!cameraActive && (
                <button
                  type="button"
                  onClick={() => void startLiveCamera()}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-lg cursor-pointer flex items-center gap-1.5"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>{capturedPhoto ? 'Foto Ulang' : 'Buka Kamera'}</span>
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
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={captureSelfieFromCamera}
                    className="flex-1 py-2.5 text-xs font-bold bg-[#C4D6CC] text-[#4D2F2D] rounded-xl cursor-pointer"
                  >
                    Ambil Foto Selfie Sekarang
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
                  alt="Selfie Absensi"
                  className="w-44 h-44 object-cover rounded-xl mx-auto border-2 border-[#A34257]"
                />
                <p className="text-[11px] text-center text-[#24724B]">
                  Foto selfie kamera terkompresi siap dikirim.
                </p>
              </div>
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

        {/* Right Column: Manager Geofence Config + Attendance Log */}
        <div className="lg:col-span-7 space-y-6">
          {isManager && (
            <form
              onSubmit={(e) => void handleSaveWorkLocation(e)}
              className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#4D2F2D] flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[#A34257]" />
                    <span>Pengaturan Radius Lokasi Kerja (Owner / Admin)</span>
                  </h3>
                  <p className="text-xs text-[#6D5854]">
                    Tentukan titik workshop elcraft aksesoris dan batasan radius GPS opsional.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={useCurrentGpsForOffice}
                  className="px-3 py-1.5 text-xs font-medium text-[#A34257] bg-[#F1ECE9] border border-[#A34257]/40 rounded-lg cursor-pointer"
                >
                  Pakai Lokasi Saya Sekarang
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-[#6D5854] mb-1">Nama Lokasi</label>
                  <input
                    type="text"
                    value={locForm.locationName}
                    onChange={(e) => setLocForm((p) => ({ ...p, locationName: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6D5854] mb-1">Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={locForm.latitude}
                    onChange={(e) =>
                      setLocForm((p) => ({ ...p, latitude: Number(e.target.value) || 0 }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6D5854] mb-1">Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={locForm.longitude}
                    onChange={(e) =>
                      setLocForm((p) => ({ ...p, longitude: Number(e.target.value) || 0 }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-[#6D5854]">Radius (m):</label>
                    <input
                      type="number"
                      min={20}
                      max={10000}
                      value={locForm.radiusMeters}
                      onChange={(e) =>
                        setLocForm((p) => ({
                          ...p,
                          radiusMeters: Math.max(20, Number(e.target.value) || 150),
                        }))
                      }
                      className="w-24 px-2.5 py-1.5 text-xs bg-[#F1ECE9] border border-[#D7CEC9] rounded-lg text-[#4D2F2D]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[#4D2F2D] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={locForm.enforceRadius}
                      onChange={(e) =>
                        setLocForm((p) => ({ ...p, enforceRadius: e.target.checked }))
                      }
                      className="accent-[#A34257]"
                    />
                    <span>Wajibkan absen di dalam radius</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingLoc}
                  className="px-4 py-2 text-xs font-semibold bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] rounded-xl cursor-pointer flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingLoc ? 'Menyimpan...' : 'Simpan Pengaturan Lokasi'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Attendance History Table */}
          <section className="bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#4D2F2D] flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#A34257]" />
                  <span>Riwayat Absensi Real-Time ({attendance.length})</span>
                </h3>
                <p className="text-xs text-[#6D5854]">
                  {isManager
                    ? 'Menampilkan foto selfie kamera langsung, akurasi GPS, dan tautan Google Maps.'
                    : 'Menampilkan riwayat absensi Anda pada periode terpilih.'}
                </p>
              </div>
              <button
                type="button"
                disabled={attendance.length === 0}
                onClick={() => void exportAttendanceExcel(attendance)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#24724B] bg-[#F1ECE9] hover:bg-[#D7CEC9] border border-[#24724B]/40 rounded-xl cursor-pointer disabled:opacity-40 shrink-0"
                title="Ekspor riwayat absensi ke file Excel"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Ekspor Excel</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[660px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#D7CEC9] text-[#6D5854]">
                    <th className="py-2.5 px-3">Selfie</th>
                    <th className="py-2.5 px-3">Karyawan</th>
                    <th className="py-2.5 px-3">Jenis</th>
                    <th className="py-2.5 px-3">Waktu</th>
                    <th className="py-2.5 px-3">Koordinat & Akurasi</th>
                    <th className="py-2.5 px-3">Peta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D7CEC9]">
                  {paginatedAttendance.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#6D5854]">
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
                            title="Lihat foto selfie lebih besar"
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
                            {rec.withinRadius ? 'Dalam Radius' : `Luar Radius (${rec.distanceMeters ?? '-'}m)`}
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
                        <td className="py-2.5 px-3 text-[#6D5854]">
                          <p>
                            {rec.latitude.toFixed(5)}, {rec.longitude.toFixed(5)}
                          </p>
                          <p className="text-[11px]">Akurasi ±{rec.accuracyMeters}m</p>
                        </td>
                        <td className="py-2.5 px-3">
                          <a
                            href={`https://www.google.com/maps?q=${rec.latitude},${rec.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#A34257] hover:text-[#8C3448] font-medium"
                          >
                            <span>Buka Peta</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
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
                <span className="text-[#6D5854]">
                  GPS: {previewPhoto.latitude.toFixed(5)}, {previewPhoto.longitude.toFixed(5)} (±
                  {previewPhoto.accuracyMeters}m)
                </span>
                <a
                  href={`https://www.google.com/maps?q=${previewPhoto.latitude},${previewPhoto.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A34257] font-semibold flex items-center gap-1"
                >
                  <span>Google Maps</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
