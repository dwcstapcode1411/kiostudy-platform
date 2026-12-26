'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CloudRain,
  Headphones,
  Music,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import {
  type FocusAmbienceMode,
  type RoomAudioSettings,
  roomAudioEngine,
} from '@/lib/roomAudioEngine';

const AMBIENCE_OPTIONS: Array<{
  id: FocusAmbienceMode;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'OFF', label: 'Tắt', desc: 'Yên tĩnh hoàn toàn', icon: VolumeX },
  { id: 'LOFI', label: 'Lo-fi êm dịu', desc: 'Hợp âm nhẹ dễ tập trung', icon: Music },
  { id: 'RAIN', label: 'Mưa rơi', desc: 'Tiếng mưa đều thư giãn', icon: CloudRain },
  { id: 'BROWN_NOISE', label: 'Brown Noise', desc: 'Tiếng ồn trầm lọc tạp âm', icon: Waves },
];

export default function RoomAudioMixer() {
  const [open, setOpen] = useState(false);
  const [audio, setAudio] = useState<RoomAudioSettings>(() => roomAudioEngine.getState());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return roomAudioEngine.subscribe(setAudio);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          void roomAudioEngine.unlockAudio();
          setOpen((v) => !v);
        }}
        className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-extrabold shadow-sm transition ${
          audio.muted
            ? 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200'
            : audio.isDucking
              ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
              : 'border-sky-200 bg-white text-slate-800 hover:bg-sky-50'
        }`}
        title="Bộ trộn âm thanh & nhạc tập trung"
      >
        {audio.muted ? (
          <VolumeX className="h-4 w-4 text-slate-500" />
        ) : (
          <Headphones className="h-4 w-4 text-sky-600" />
        )}
        <span className="hidden sm:inline">Âm thanh</span>
        {audio.isDucking && !audio.muted && (
          <span className="inline-flex h-2 w-2 rounded-full bg-amber-500" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-12 z-50 w-80 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl ring-1 ring-slate-900/5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Bộ trộn Âm thanh cá nhân</h3>
              <p className="text-[11px] font-medium text-slate-500">
                Chỉ phát trên thiết bị của bạn (Web Audio API)
              </p>
            </div>
            <button
              type="button"
              onClick={() => roomAudioEngine.setMuted(!audio.muted)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                audio.muted
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {audio.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>{audio.muted ? 'Đang tắt' : 'Tắt tiếng'}</span>
            </button>
          </div>

          {audio.isDucking && !audio.muted && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900">
              🎙️ Đang tự hạ nhạc nền xuống 15% khi có người nói (Auto-Ducking)
            </div>
          )}

          {audio.breakBgmActive && !audio.muted && (
            <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-800">
              🎮 Nhạc nền Mini-game đang bật
            </div>
          )}

          {/* Chọn âm thanh tập trung */}
          <div className="mt-3.5">
            <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-slate-600">
              Âm thanh tập trung (Pha Học)
            </div>
            <div className="grid grid-cols-2 gap-2">
              {AMBIENCE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = audio.focusAmbience === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => roomAudioEngine.setFocusAmbience(opt.id)}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                      active
                        ? 'border-[#1B3142] bg-[#1B3142] text-white shadow-sm'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-extrabold">
                      <Icon className="h-3.5 w-3.5" />
                      <span>{opt.label}</span>
                    </div>
                    <span
                      className={`mt-0.5 text-[10px] font-medium ${
                        active ? 'text-sky-100' : 'text-slate-500'
                      }`}
                    >
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2 Thanh trượt độc lập */}
          <div className="mt-4 space-y-3">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs font-bold text-slate-700">
                <span>Nhạc nền &amp; Tập trung</span>
                <span className="font-mono text-sky-700">{Math.round(audio.musicVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(audio.musicVolume * 100)}
                onChange={(e) => roomAudioEngine.setMusicVolume(Number(e.target.value) / 100)}
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-sky-600"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs font-bold text-slate-700">
                <span>Hiệu ứng Game &amp; Chuông</span>
                <span className="font-mono text-emerald-700">
                  {Math.round(audio.sfxVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(audio.sfxVolume * 100)}
                onChange={(e) => roomAudioEngine.setSfxVolume(Number(e.target.value) / 100)}
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-emerald-600"
              />
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => {
                void roomAudioEngine.unlockAudio();
                roomAudioEngine.playSfx('pomodoro_bell');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-[11px] font-extrabold text-slate-700 hover:bg-slate-200"
            >
              <Bell className="h-3.5 w-3.5 text-amber-600" />
              Thử tiếng chuông
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg bg-[#1B3142] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-slate-800"
            >
              Xong
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
