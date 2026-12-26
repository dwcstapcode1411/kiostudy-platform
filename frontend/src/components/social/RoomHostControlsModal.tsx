'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crown,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Settings,
  Shield,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';

export interface RoomSettingsState {
  is_locked: boolean;
  require_host_approval: boolean;
  max_members: number;
  max_media_slots: number;
  room_mode: 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
  allow_camera: boolean;
  allow_mic: boolean;
  allow_anonymous: boolean;
  auto_mute_in_focus: boolean;
  allow_break_games: boolean;
}

export interface HostTransferCandidate {
  member_id: number;
  display_name: string;
  is_anonymous: boolean;
  member_role: 'HOST' | 'MEMBER';
}

interface RoomHostControlsModalProps {
  open: boolean;
  initialTab?: 'settings' | 'transfer';
  roomCode?: string;
  visibility?: 'PUBLIC' | 'FRIENDS_SCHOOL' | 'PRIVATE';
  onlineCount?: number;
  settings: RoomSettingsState;
  candidates: HostTransferCandidate[];
  myMemberId: number | null;
  saving?: boolean;
  togglingLock?: boolean;
  onClose: () => void;
  onToggleLock?: (nextLocked: boolean) => Promise<void>;
  onSaveSettings: (next: RoomSettingsState) => Promise<void>;
  onTransferHost: (targetMemberId: number) => Promise<void>;
  onRequestRegenerateCode?: () => void;
  onRequestDeleteRoom: () => void;
}

export default function RoomHostControlsModal({
  open,
  initialTab = 'settings',
  roomCode,
  visibility,
  onlineCount = 1,
  settings,
  candidates,
  myMemberId,
  saving = false,
  togglingLock = false,
  onClose,
  onToggleLock,
  onSaveSettings,
  onTransferHost,
  onRequestRegenerateCode,
  onRequestDeleteRoom,
}: RoomHostControlsModalProps) {
  const [tab, setTab] = useState<'settings' | 'transfer'>(initialTab);
  const [draft, setDraft] = useState<RoomSettingsState>(settings);
  const [selectedCandidateId, setSelectedCandidateId] = useState<number | null>(null);
  const [localLockBusy, setLocalLockBusy] = useState(false);

  const prevOpenRef = useRef(false);
  const minAllowedMembers = Math.max(2, Math.min(12, onlineCount));

  // Chữ ký bất biến của settings từ server — CHỈ đồng bộ lại draft khi modal vừa mở
  // hoặc khi settings thực sự thay đổi từ server/socket (KHÔNG bao giờ bị reset bởi nhịp tick 400ms của Pomodoro!)
  const settingsSignature = useMemo(
    () =>
      JSON.stringify([
        Boolean(settings.is_locked),
        Boolean(settings.require_host_approval),
        Number(settings.max_members),
        Number(settings.max_media_slots),
        settings.room_mode,
        Boolean(settings.allow_camera),
        Boolean(settings.allow_mic),
        Boolean(settings.allow_anonymous),
        Boolean(settings.auto_mute_in_focus),
        Boolean(settings.allow_break_games),
      ]),
    [settings]
  );

  const otherMembers = useMemo(
    () => candidates.filter((c) => c.member_id !== myMemberId),
    [candidates, myMemberId]
  );

  // Chỉ đồng bộ tab & draft khi mở modal từ trạng thái đóng
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (justOpened) {
      setTab(initialTab);
      setDraft({ ...settings });
      setSelectedCandidateId(otherMembers[0]?.member_id ?? null);
    }
  }, [open, initialTab, settings, otherMembers]);

  // Nếu settings thay đổi từ Socket (ví dụ nút Khóa/Mở nhanh hoặc đồng bộ từ tab khác) khi modal đang mở
  useEffect(() => {
    if (!open) return;
    setDraft({ ...settings });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsSignature]);

  // Giữ selectedCandidateId luôn hợp lệ nếu danh sách người online thay đổi mà KHÔNG reset tab hay draft
  useEffect(() => {
    if (!open) return;
    setSelectedCandidateId((prev) => {
      if (prev && otherMembers.some((m) => m.member_id === prev)) return prev;
      return otherMembers[0]?.member_id ?? null;
    });
  }, [open, otherMembers]);

  if (!open) return null;

  const isLockLoading = togglingLock || localLockBusy;

  async function handleQuickLockClick() {
    const nextLocked = !draft.is_locked;
    setDraft((prev) => ({ ...prev, is_locked: nextLocked }));
    if (onToggleLock) {
      setLocalLockBusy(true);
      try {
        await onToggleLock(nextLocked);
      } catch {
        // Khôi phục lại nếu API lỗi
        setDraft((prev) => ({ ...prev, is_locked: !nextLocked }));
      } finally {
        setLocalLockBusy(false);
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Quản trị Chủ phòng"
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1B3142] text-white">
              <Settings className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Quản trị Chủ phòng</h3>
              <p className="text-xs font-medium text-slate-500">
                Điều chỉnh nội quy, quyền Cam/Mic và bàn giao quyền điều hành realtime
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 gap-2 border-b border-slate-100 bg-white px-5 py-2.5">
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              tab === 'settings'
                ? 'bg-[#1B3142] text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Cài đặt phòng
          </button>
          <button
            type="button"
            onClick={() => setTab('transfer')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              tab === 'transfer'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Crown className="h-3.5 w-3.5" />
            Chuyển quyền Chủ phòng ({otherMembers.length})
          </button>
        </div>

        {/* Scrollable Body — luôn có đệm đáy rộng rãi để không cắt bất kỳ checkbox nào */}
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 pb-8">
          {tab === 'settings' ? (
            <>
              {/* Khóa / Mở phòng tức thì */}
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center gap-2.5">
                  {draft.is_locked ? (
                    <Lock className="h-5 w-5 shrink-0 text-rose-600" />
                  ) : (
                    <Unlock className="h-5 w-5 shrink-0 text-emerald-600" />
                  )}
                  <div>
                    <div className="text-sm font-extrabold text-slate-900">
                      {draft.is_locked ? 'Phòng đang khóa' : 'Phòng đang mở đón thành viên'}
                    </div>
                    <div className="text-xs text-slate-500">
                      Khi khóa, người mới không thể tham gia thêm
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isLockLoading || saving}
                  onClick={() => void handleQuickLockClick()}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold text-white transition disabled:opacity-60 ${
                    draft.is_locked
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {isLockLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{draft.is_locked ? 'Mở khóa phòng' : 'Khóa phòng'}</span>
                </button>
              </div>

              {/* Nội quy & Giới hạn sĩ số */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="host-room-mode-select"
                    className="mb-1 block text-xs font-bold text-slate-700"
                  >
                    Nội quy phòng
                  </label>
                  <select
                    id="host-room-mode-select"
                    value={draft.room_mode}
                    onChange={(e) => {
                      const nextMode = e.target.value as 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
                      setDraft((p) => ({
                        ...p,
                        room_mode: nextMode,
                        // Chọn Tập trung nghiêm túc -> tự động tích sẵn Tự tắt Mic trong pha Tập trung
                        auto_mute_in_focus:
                          nextMode === 'STRICT_FOCUS' ? true : p.auto_mute_in_focus,
                      }));
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-[#3B7A14] focus:outline-none"
                  >
                    <option value="STRICT_FOCUS">Tập trung nghiêm túc</option>
                    <option value="OPEN_DISCUSSION">Thảo luận mở (Game mở mọi lúc)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="host-max-members-input"
                    className="mb-1 block text-xs font-bold text-slate-700"
                  >
                    Giới hạn sĩ số ({minAllowedMembers}–12 người)
                  </label>
                  <input
                    id="host-max-members-input"
                    type="number"
                    min={minAllowedMembers}
                    max={12}
                    value={draft.max_members}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      const clamped = Math.max(
                        minAllowedMembers,
                        Math.min(12, Number.isFinite(raw) ? raw : minAllowedMembers)
                      );
                      setDraft((p) => ({
                        ...p,
                        max_members: clamped,
                      }));
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-[#3B7A14] focus:outline-none"
                  />
                </div>
              </div>

              {/* Công tắc quyền */}
              <div className="space-y-2">
                {[
                  {
                    key: 'require_host_approval' as const,
                    label: 'Bật chế độ Gõ cửa chờ duyệt (Waiting Room)',
                    desc: 'Người lạ nhập mã phải chờ bạn chấp nhận mới được vào phòng (Bạn thân có vé mời vẫn vào thẳng)',
                  },
                  {
                    key: 'allow_camera' as const,
                    label: 'Cho phép bật Camera',
                    desc: 'Thành viên không ẩn danh được bật Cam bàn học (tối đa 6 slot). Tắt đi sẽ cưỡng chế tắt Cam ngay.',
                  },
                  {
                    key: 'allow_mic' as const,
                    label: 'Cho phép bật Micro',
                    desc: 'Cho phép trao đổi giọng nói P2P trong phòng. Tắt đi sẽ tắt Mic toàn phòng ngay.',
                  },
                  {
                    key: 'auto_mute_in_focus' as const,
                    label: 'Tự tắt Mic khi đang chạy pha Tập trung',
                    desc: 'Khóa Mic trong phiên Pomodoro Học và tự động mở lại khi sang giờ giải lao',
                  },
                  {
                    key: 'allow_anonymous' as const,
                    label: 'Cho phép thành viên vào chế độ Ẩn danh',
                    desc: 'Hiện biệt danh thú học thuật, tự động khóa Camera để bảo vệ riêng tư',
                  },
                  {
                    key: 'allow_break_games' as const,
                    label: 'Bật 4 Mini-game học thuật giờ giải lao',
                    desc: 'Đấu trí 5 câu, Đoán thuật ngữ, Giảng lại 60s, Lật thẻ Flashcard',
                  },
                ].map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer select-none items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 transition hover:border-slate-300 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900">{item.label}</div>
                      <div className="text-[11px] leading-snug text-slate-500">{item.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(draft[item.key])}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, [item.key]: e.target.checked }))
                      }
                      className="h-4 w-4 shrink-0 cursor-pointer rounded accent-[#3B7A14]"
                    />
                  </label>
                ))}
              </div>

              {/* Đổi mã phòng mới tức thì */}
              {onRequestRegenerateCode && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-950">
                        <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>
                          Đổi mã phòng mới {roomCode ? `(Hiện tại: ${roomCode})` : ''}
                          {visibility === 'PRIVATE' ? ' · Phòng Riêng tư' : ''}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-amber-900/90">
                        Vô hiệu hóa ngay mã phòng &amp; lời mời cũ bị lộ; các bạn đang ngồi trong
                        phòng không bị gián đoạn.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRequestRegenerateCode();
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-amber-700"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Đổi mã mới
                    </button>
                  </div>
                </div>
              )}

              {/* Vùng nguy hiểm: Giải tán phòng */}
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-extrabold text-rose-800">
                      Xóa / Giải tán phòng học
                    </div>
                    <div className="text-[11px] text-rose-700">
                      Hệ thống tự lưu phút tập trung đang chạy (&ge; 5 phút) trước khi đóng phòng.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onRequestDeleteRoom();
                    }}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-rose-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Xóa phòng
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-slate-600">
                Chọn một thành viên đang trực tuyến trong phòng để bàn giao quyền Chủ phòng. Sau khi
                chuyển, bạn sẽ trở thành thành viên bình thường.
              </p>
              {otherMembers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs font-semibold text-slate-500">
                  Chưa có thành viên nào khác đang trực tuyến để chuyển quyền Chủ phòng.
                </div>
              ) : (
                <div className="space-y-2">
                  {otherMembers.map((m) => {
                    const selected = selectedCandidateId === m.member_id;
                    return (
                      <button
                        key={m.member_id}
                        type="button"
                        onClick={() => setSelectedCandidateId(m.member_id)}
                        className={`flex w-full items-center justify-between rounded-2xl border p-3 text-left transition ${
                          selected
                            ? 'border-amber-500 bg-amber-50 text-slate-900 shadow-sm'
                            : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <div className="text-sm font-extrabold text-slate-900">
                            {m.display_name}
                          </div>
                          <div className="text-[11px] font-semibold text-slate-500">
                            {m.is_anonymous ? 'Đang bật chế độ Ẩn danh' : 'Thành viên công khai'}
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
                            selected ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {selected ? 'Đã chọn' : 'Chọn'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            disabled={saving || isLockLoading}
            onClick={onClose}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
          >
            Đóng
          </button>
          {tab === 'settings' ? (
            <button
              type="button"
              disabled={saving || isLockLoading}
              onClick={() => void onSaveSettings(draft)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B7A14] px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{saving ? 'Đang lưu...' : 'Lưu cài đặt phòng'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={saving || !selectedCandidateId}
              onClick={() => {
                if (selectedCandidateId) void onTransferHost(selectedCandidateId);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{saving ? 'Đang bàn giao...' : 'Bàn giao quyền Chủ phòng'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
