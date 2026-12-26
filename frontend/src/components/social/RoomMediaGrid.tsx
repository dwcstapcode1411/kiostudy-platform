'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Camera,
  CameraOff,
  Crown,
  EyeOff,
  Flag,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Monitor,
  MoreVertical,
  ShieldAlert,
  Sparkles,
  UserX,
  VolumeX,
  X,
} from 'lucide-react';
import AvatarSvg from '@/components/AvatarSvg';
import type { AvatarConfig, AvatarItem } from '@/contexts/AuthContext';

export interface MediaGridMember {
  socketId?: string;
  memberId: number;
  memberRole: 'HOST' | 'MEMBER';
  isAnonymous: boolean;
  displayName: string;
  avatarJson: AvatarConfig | null;
  focusedMinutes: number;
  peerVerifiedCount: number;
  camOn: boolean;
  micOn: boolean;
  speaking: boolean;
  deskMode: boolean;
  blurOn: boolean;
  schoolName?: string | null;
  className?: string | null;
}

interface RoomMediaGridProps {
  members: MediaGridMember[];
  avatarItems: AvatarItem[];
  mySocketId?: string | null;
  myMemberId: number | null;
  myIsAnonymous: boolean;
  isHost: boolean;
  allowCamera: boolean;
  allowMic: boolean;
  isMicLockedByFocus?: boolean;
  selfTabAway?: boolean;
  activeMediaCount: number;
  maxMediaSlots: number;
  localStream: MediaStream | null;
  remoteStreams: Record<number, MediaStream>;
  remoteStreamsBySocket?: Record<string, MediaStream>;
  camOn: boolean;
  micOn: boolean;
  blurOn: boolean;
  deskMode: boolean;
  pttHolding: boolean;
  isSpeakingLocal: boolean;
  remoteSpeakingMap: Record<number, boolean>;
  onToggleCamera: () => Promise<void>;
  onToggleMic: () => Promise<void>;
  onStartPushToTalk: () => Promise<void>;
  onStopPushToTalk: () => Promise<void>;
  onToggleBlur: () => void;
  onToggleDeskMode: () => void;
  onLeaveRoom: () => void;
  onForceMute: (targetMemberId: number, muteCam: boolean) => void;
  onTransferHost: (targetMemberId: number) => Promise<void>;
  onKickMember: (targetMemberId: number, banFromRoom: boolean, reason: string) => Promise<void>;
  onReportMember: (targetMemberId: number, reason: string) => Promise<void>;
}

/**
 * Component con chuyên biệt gắn srcObject chắc chắn vào <video> và <audio>
 * Không unmount sai lúc làm mất track, luôn gọi .play().catch(() => {}) để chạy mượt trên Chrome/Safari.
 */
function PeerVideoTile({
  stream,
  isLocal,
  hasLiveVideoTrack,
  blurOn,
}: {
  stream: MediaStream | null;
  isLocal: boolean;
  hasLiveVideoTrack: boolean;
  blurOn: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const trackCount = stream ? stream.getTracks().length : 0;
  const trackSignature = stream
    ? stream
        .getTracks()
        .map((t) => `${t.id}:${t.kind}:${t.readyState}:${t.enabled ? '1' : '0'}`)
        .join('|')
    : '';

  useEffect(() => {
    const videoEl = videoRef.current;
    if (videoEl) {
      if (stream && hasLiveVideoTrack) {
        if (videoEl.srcObject !== stream) {
          videoEl.srcObject = stream;
        }
        void videoEl.play().catch(() => undefined);
      } else {
        videoEl.srcObject = null;
      }
    }

    const audioEl = audioRef.current;
    if (audioEl && !isLocal) {
      const hasAudio = Boolean(
        stream && stream.getAudioTracks().some((t) => t.readyState === 'live')
      );
      if (stream && hasAudio && !hasLiveVideoTrack) {
        if (audioEl.srcObject !== stream) {
          audioEl.srcObject = stream;
        }
        void audioEl.play().catch(() => undefined);
      } else {
        audioEl.srcObject = null;
      }
    }
  }, [stream, isLocal, hasLiveVideoTrack, trackCount, trackSignature]);

  return (
    <>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal}
        className={`h-full w-full object-cover transition duration-300 ${
          isLocal ? '-scale-x-100' : ''
        } ${blurOn ? 'scale-105 blur-md' : ''} ${
          hasLiveVideoTrack && stream ? 'block' : 'hidden'
        }`}
      />
      {!isLocal && <audio ref={audioRef} autoPlay playsInline className="hidden" />}
    </>
  );
}

export default function RoomMediaGrid({
  members,
  avatarItems,
  mySocketId,
  myMemberId,
  myIsAnonymous,
  isHost,
  allowCamera,
  allowMic,
  isMicLockedByFocus = false,
  selfTabAway = false,
  activeMediaCount,
  maxMediaSlots,
  localStream,
  remoteStreams,
  remoteStreamsBySocket,
  camOn,
  micOn,
  blurOn,
  deskMode,
  pttHolding,
  isSpeakingLocal,
  remoteSpeakingMap,
  onToggleCamera,
  onToggleMic,
  onStartPushToTalk,
  onStopPushToTalk,
  onToggleBlur,
  onToggleDeskMode,
  onLeaveRoom,
  onForceMute,
  onTransferHost,
  onKickMember,
  onReportMember,
}: RoomMediaGridProps) {
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [kickTarget, setKickTarget] = useState<MediaGridMember | null>(null);
  const [banChecked, setBanChecked] = useState(false);
  const [kickReason, setKickReason] = useState('');
  const [reportTarget, setReportTarget] = useState<MediaGridMember | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);

  const gridColsClass =
    members.length <= 1
      ? 'grid-cols-1 max-w-md mx-auto'
      : members.length === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : members.length <= 4
          ? 'grid-cols-2'
          : 'grid-cols-2 lg:grid-cols-3';

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">
            Không gian Bàn học Trực tiếp ({members.length} trực tuyến)
          </h2>
          <p className="text-xs font-medium text-slate-500">
            Kết nối WebRTC P2P trực tiếp · Tối đa {maxMediaSlots} người bật Cam/Mic cùng lúc (đang dùng{' '}
            <span className="font-extrabold text-slate-800">
              {activeMediaCount}/{maxMediaSlots}
            </span>
            )
          </p>
        </div>

        {myIsAnonymous && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-extrabold text-indigo-800">
            <EyeOff className="h-3.5 w-3.5" />
            Bạn đang ở chế độ Ẩn danh (Camera đã khóa)
          </span>
        )}
      </div>

      {/* Lưới thành viên */}
      <div className={`grid gap-3.5 ${gridColsClass}`}>
        {members.map((m) => {
          const isSelf =
            (mySocketId && m.socketId ? m.socketId === mySocketId : false) ||
            (myMemberId !== null && m.memberId === myMemberId);
          const stream = isSelf
            ? localStream
            : (m.socketId && remoteStreamsBySocket?.[m.socketId]) ||
              remoteStreams[m.memberId] ||
              null;
          const effectiveCamOn = isSelf ? camOn : m.camOn;
          const effectiveMicOn = isSelf ? micOn : m.micOn;
          const effectiveBlurOn = isSelf ? blurOn : m.blurOn;
          const effectiveDeskMode = isSelf ? deskMode : m.deskMode;
          const isSpeaking = isSelf
            ? isSpeakingLocal
            : Boolean(remoteSpeakingMap[m.memberId] || m.speaking);
          const hasLiveVideoTrack = Boolean(
            effectiveCamOn &&
              stream &&
              stream.getVideoTracks().some((t) => t.readyState === 'live')
          );

          return (
            <div
              key={m.socketId || String(m.memberId)}
              className={`relative flex aspect-[16/10] flex-col items-center justify-center overflow-hidden rounded-2xl border-2 transition-all ${
                isSpeaking
                  ? 'border-emerald-500 bg-emerald-50/40 ring-4 ring-emerald-300/60'
                  : 'border-slate-200 bg-gradient-to-br from-slate-50 via-sky-50/40 to-emerald-50/30'
              }`}
            >
              {/* Video hoặc Audio ẩn không unmount sai lúc */}
              <PeerVideoTile
                stream={stream}
                isLocal={isSelf}
                hasLiveVideoTrack={hasLiveVideoTrack}
                blurOn={effectiveBlurOn}
              />

              {/* Khi tắt Camera -> Avatar SVG Gen Z + vòng sáng giọng nói */}
              {!hasLiveVideoTrack && (
                <div className="flex flex-col items-center justify-center px-3 text-center">
                  <div
                    className={`rounded-full p-1 transition-all duration-150 ${
                      isSpeaking
                        ? 'scale-105 bg-emerald-400/25 ring-4 ring-emerald-500 shadow-[0_0_24px_rgba(16,185,129,0.5)]'
                        : 'ring-2 ring-slate-200'
                    }`}
                  >
                    <AvatarSvg avatarJson={m.avatarJson} items={avatarItems} size="md" />
                  </div>
                  {isSpeaking && (
                    <span className="mt-2 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-extrabold text-white shadow-sm">
                      Đang nói...
                    </span>
                  )}
                </div>
              )}

              {/* Huy hiệu góc trên trái */}
              <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
                {m.memberRole === 'HOST' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-sm">
                    <Crown className="h-3 w-3" />
                    Chủ phòng
                  </span>
                )}
                {m.isAnonymous && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#1B3142] px-2 py-0.5 text-[10px] font-extrabold text-white shadow-sm">
                    <EyeOff className="h-3 w-3" />
                    Ẩn danh
                  </span>
                )}
                {effectiveDeskMode && hasLiveVideoTrack && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-700/90 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-sm">
                    <Monitor className="h-3 w-3" />
                    Góc bàn học
                  </span>
                )}
                {isSelf && selfTabAway && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-sm">
                    Đang rời tab
                  </span>
                )}
              </div>

              {/* Menu góc trên phải (3 chấm cho Host + nút Báo cáo kín đáo cho mọi thành viên) */}
              {!isSelf && (
                <div className="absolute right-2 top-2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setReportTarget(m);
                      setReportReason('');
                    }}
                    title="Báo cáo vi phạm"
                    className="rounded-lg bg-white/90 p-1.5 text-slate-600 shadow-sm ring-1 ring-slate-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Flag className="h-3.5 w-3.5" />
                  </button>

                  {isHost && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuId((prev) => (prev === m.memberId ? null : m.memberId))
                        }
                        title="Điều khiển Chủ phòng"
                        className="rounded-lg bg-white/90 p-1.5 text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-100"
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>

                      {openMenuId === m.memberId && (
                        <div className="absolute right-0 top-9 z-40 w-52 rounded-xl border border-slate-200 bg-white p-1.5 text-left shadow-xl">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              onForceMute(m.memberId, false);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                          >
                            <VolumeX className="h-3.5 w-3.5 text-amber-600" />
                            Tắt Mic từ xa
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              onForceMute(m.memberId, true);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                          >
                            <CameraOff className="h-3.5 w-3.5 text-amber-600" />
                            Tắt cả Cam &amp; Mic
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              void onTransferHost(m.memberId);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-bold text-amber-800 hover:bg-amber-50"
                          >
                            <Crown className="h-3.5 w-3.5 text-amber-600" />
                            Chuyển quyền Chủ phòng
                          </button>
                          <div className="my-1 border-t border-slate-100" />
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setKickTarget(m);
                              setBanChecked(false);
                              setKickReason('');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-50"
                          >
                            <UserX className="h-3.5 w-3.5" />
                            Kick khỏi phòng
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Thanh tên + trạng thái Mic/Cam ở đáy ô */}
              <div className="absolute inset-x-2.5 bottom-2.5 flex items-center justify-between gap-2 rounded-xl bg-slate-900/75 px-3 py-1.5 text-white backdrop-blur-sm">
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold">
                    {m.displayName} {isSelf ? '(Bạn)' : ''}
                  </div>
                  {!m.isAnonymous && (m.schoolName || m.className) && (
                    <div className="truncate text-[10px] text-slate-200">
                      {[m.className ? `Lớp ${m.className}` : null, m.schoolName]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    className={`rounded-md p-1 ${
                      effectiveMicOn ? 'bg-emerald-500 text-white' : 'bg-rose-600/90 text-white'
                    }`}
                    title={effectiveMicOn ? 'Mic đang bật' : 'Mic đang tắt'}
                  >
                    {effectiveMicOn ? <Mic className="h-3 w-3" /> : <MicOff className="h-3 w-3" />}
                  </span>
                  <span
                    className={`rounded-md p-1 ${
                      effectiveCamOn ? 'bg-sky-500 text-white' : 'bg-slate-700 text-slate-300'
                    }`}
                    title={effectiveCamOn ? 'Camera đang bật' : 'Camera đang tắt'}
                  >
                    {effectiveCamOn ? (
                      <Camera className="h-3 w-3" />
                    ) : (
                      <CameraOff className="h-3 w-3" />
                    )}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Thanh điều khiển Media dưới lưới Video */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Nút Camera */}
          <button
            type="button"
            disabled={myIsAnonymous || !allowCamera}
            onClick={() => void onToggleCamera()}
            title={
              myIsAnonymous
                ? 'Camera tự động khóa khi bạn tham gia ở chế độ Ẩn danh để bảo vệ danh tính'
                : !allowCamera
                  ? 'Chủ phòng hiện đang tắt Camera'
                  : camOn
                    ? 'Tắt Camera'
                    : 'Bật Camera bàn học'
            }
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              myIsAnonymous || !allowCamera
                ? 'cursor-not-allowed border border-slate-200 bg-slate-200 text-slate-500'
                : camOn
                  ? 'bg-sky-600 text-white shadow-sm hover:bg-sky-700'
                  : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
            }`}
          >
            {camOn ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
            <span>
              {myIsAnonymous
                ? 'Cam đã khóa (Ẩn danh)'
                : camOn
                  ? 'Tắt Camera'
                  : 'Bật Camera'}
            </span>
          </button>

          {/* Nút Mic — Tự động khóa khi pha Tập trung nghiêm túc hoặc Push-to-Talk khi Ẩn danh */}
          {isMicLockedByFocus ? (
            <button
              type="button"
              disabled
              title="Mic tự khóa trong pha Tập trung nghiêm túc — sẽ tự mở lại khi tới giờ giải lao"
              className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-extrabold text-indigo-800"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Mic khóa (Mở lại khi giải lao)</span>
            </button>
          ) : myIsAnonymous ? (
            <button
              type="button"
              disabled={!allowMic}
              onPointerDown={() => void onStartPushToTalk()}
              onPointerUp={() => void onStopPushToTalk()}
              onPointerLeave={() => {
                if (pttHolding) void onStopPushToTalk();
              }}
              className={`inline-flex select-none items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                !allowMic
                  ? 'cursor-not-allowed border border-slate-200 bg-slate-200 text-slate-500'
                  : pttHolding || micOn
                    ? 'bg-emerald-600 text-white shadow-md ring-2 ring-emerald-300'
                    : 'bg-[#1B3142] text-white hover:bg-slate-800'
              }`}
              title="Giữ phím Space hoặc nhấn giữ nút này để nói"
            >
              <Mic className="h-4 w-4" />
              <span>
                {pttHolding || micOn
                  ? 'Đang nói (Thả ra để tắt)...'
                  : 'Nhấn giữ / Giữ Space để nói'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!allowMic}
              onClick={() => void onToggleMic()}
              title={!allowMic ? 'Chủ phòng hiện đang tắt quyền Micro' : micOn ? 'Tắt Mic' : 'Bật Mic'}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                !allowMic
                  ? 'cursor-not-allowed border border-slate-200 bg-slate-200 text-slate-500'
                  : micOn
                    ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700'
                    : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
              }`}
            >
              {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              <span>{!allowMic ? 'Mic đã tắt' : micOn ? 'Tắt Mic' : 'Bật Mic'}</span>
            </button>
          )}

          {/* Làm mờ nền */}
          {!myIsAnonymous && (
            <>
              <button
                type="button"
                onClick={onToggleBlur}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                  blurOn
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{blurOn ? 'Đang mờ nền' : 'Làm mờ nền'}</span>
              </button>

              <button
                type="button"
                onClick={onToggleDeskMode}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                  deskMode
                    ? 'border-sky-600 bg-sky-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>Góc bàn học</span>
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onLeaveRoom}
          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-rose-700"
        >
          <LogOut className="h-4 w-4" />
          <span>Rời phòng</span>
        </button>
      </div>

      {/* Modal Kick / Ban */}
      {kickTarget && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-700">
                <Ban className="h-5 w-5" />
                <h3 className="text-base font-extrabold text-slate-900">
                  Mời {kickTarget.displayName} rời khỏi phòng
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setKickTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Lý do (tùy chọn)
                </label>
                <input
                  type="text"
                  value={kickReason}
                  onChange={(e) => setKickReason(e.target.value)}
                  placeholder="VD: Gây mất trật tự trong phiên tập trung"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={banChecked}
                  onChange={(e) => setBanChecked(e.target.checked)}
                  className="h-4 w-4 accent-rose-600"
                />
                <span className="text-xs font-extrabold text-rose-800">
                  Chặn không cho vào lại phòng này
                </span>
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={submittingAction}
                onClick={() => setKickTarget(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={submittingAction}
                onClick={async () => {
                  setSubmittingAction(true);
                  try {
                    await onKickMember(kickTarget.memberId, banChecked, kickReason);
                    setKickTarget(null);
                  } finally {
                    setSubmittingAction(false);
                  }
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {submittingAction
                  ? 'Đang xử lý...'
                  : banChecked
                    ? 'Kick & Chặn vĩnh viễn'
                    : 'Mời rời phòng'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Báo cáo vi phạm */}
      {reportTarget && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-700">
                <ShieldAlert className="h-5 w-5" />
                <h3 className="text-base font-extrabold text-slate-900">
                  Báo cáo vi phạm: {reportTarget.displayName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Hệ thống bảo mật ghi nhận báo cáo để đội ngũ kiểm duyệt xử lý ngay cả khi thành viên
              đang bật chế độ Ẩn danh.
            </p>
            <textarea
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Mô tả ngắn gọn hành vi vi phạm (tối thiểu 3 ký tự)..."
              className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={submittingAction}
                onClick={() => setReportTarget(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={submittingAction || reportReason.trim().length < 3}
                onClick={async () => {
                  setSubmittingAction(true);
                  try {
                    await onReportMember(reportTarget.memberId, reportReason.trim());
                    setReportTarget(null);
                  } finally {
                    setSubmittingAction(false);
                  }
                }}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {submittingAction ? 'Đang gửi...' : 'Gửi báo cáo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
