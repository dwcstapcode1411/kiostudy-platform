'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type ProctorMode = 'STRICT_PROCTOR' | 'PRACTICE_PROCTOR' | 'OFF';

export interface ProctorEventItem {
  type: 'TAB_SWITCH' | 'WINDOW_BLUR' | 'FULLSCREEN_EXIT' | 'COPY_ATTEMPT' | 'AUTO_SUBMIT';
  timestamp: string;
  detail: string;
}

export interface ProctorSubmitPayload {
  proctor_mode: ProctorMode;
  proctor_warnings_count: number;
  tab_switch_count: number;
  fullscreen_exit_count: number;
  auto_submitted_by_proctor: boolean;
  terminated_reason: string | null;
  proctor_events_json: ProctorEventItem[];
}

interface UseExamProctorOptions {
  active: boolean;
  mode: ProctorMode;
  terminateOnFirstViolation?: boolean;
  onAutoSubmit: (payload: ProctorSubmitPayload) => void;
  onGentleWarning?: (message: string) => void;
}

function playProctorBeep() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    osc.frequency.setValueAtTime(520, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 500);
  } catch {
    // Browser blocked audio without gesture
  }
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  return Boolean(
    (document.fullscreenEnabled !== false && typeof el.requestFullscreen === 'function') ||
      typeof el.webkitRequestFullscreen === 'function'
  );
}

export function useExamProctor({
  active,
  mode,
  terminateOnFirstViolation = false,
  onAutoSubmit,
  onGentleWarning,
}: UseExamProctorOptions) {
  const maxViolations = terminateOnFirstViolation ? 1 : 2;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenSupported, setFullscreenSupported] = useState(true);
  const [warningOverlayOpen, setWarningOverlayOpen] = useState(false);
  const [warningMessage, setWarningMessage] = useState('');
  const [reenterCountdown, setReenterCountdown] = useState(8);

  const [violationCount, setViolationCount] = useState(0);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [fullscreenExitCount, setFullscreenExitCount] = useState(0);
  const [events, setEvents] = useState<ProctorEventItem[]>([]);

  const violationCountRef = useRef(0);
  const tabSwitchCountRef = useRef(0);
  const fullscreenExitCountRef = useRef(0);
  const eventsRef = useRef<ProctorEventItem[]>([]);
  const lastViolationAtRef = useRef(0);
  const autoSubmittedRef = useRef(false);
  const enteredFullscreenOnceRef = useRef(false);
  const suppressingFullscreenExitRef = useRef(false);
  const onAutoSubmitRef = useRef(onAutoSubmit);
  const onGentleWarningRef = useRef(onGentleWarning);

  onAutoSubmitRef.current = onAutoSubmit;
  onGentleWarningRef.current = onGentleWarning;

  useEffect(() => {
    setFullscreenSupported(isFullscreenSupported());
  }, []);

  const getFullscreenElement = (): Element | null => {
    if (typeof document === 'undefined') return null;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return doc.fullscreenElement || doc.webkitFullscreenElement || null;
  };

  const requestFullscreenSafely = useCallback(async (): Promise<boolean> => {
    if (typeof document === 'undefined') return false;
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    try {
      if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        await Promise.resolve(el.webkitRequestFullscreen());
      } else {
        setFullscreenSupported(false);
        return false;
      }
      enteredFullscreenOnceRef.current = true;
      setIsFullscreen(true);
      setWarningOverlayOpen(false);
      return true;
    } catch {
      setFullscreenSupported(false);
      return false;
    }
  }, []);

  const exitFullscreenSafely = useCallback(async () => {
    if (typeof document === 'undefined') return;
    suppressingFullscreenExitRef.current = true;
    try {
      const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
      if (getFullscreenElement()) {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await Promise.resolve(doc.webkitExitFullscreen());
        }
      }
      setIsFullscreen(false);
    } catch {
      // ignore
    } finally {
      setTimeout(() => {
        suppressingFullscreenExitRef.current = false;
      }, 400);
    }
  }, []);

  const buildPayload = useCallback(
    (autoSubmitted: boolean, reason: string | null): ProctorSubmitPayload => ({
      proctor_mode: mode,
      proctor_warnings_count: violationCountRef.current,
      tab_switch_count: tabSwitchCountRef.current,
      fullscreen_exit_count: fullscreenExitCountRef.current,
      auto_submitted_by_proctor: autoSubmitted,
      terminated_reason: reason,
      proctor_events_json: [...eventsRef.current],
    }),
    [mode]
  );

  const triggerAutoSubmit = useCallback(
    (reason: string) => {
      if (autoSubmittedRef.current) return;
      autoSubmittedRef.current = true;
      setWarningOverlayOpen(false);
      const ev: ProctorEventItem = {
        type: 'AUTO_SUBMIT',
        timestamp: new Date().toISOString(),
        detail: reason,
      };
      eventsRef.current = [...eventsRef.current.slice(-48), ev];
      setEvents(eventsRef.current);
      void exitFullscreenSafely();
      onAutoSubmitRef.current(buildPayload(true, reason));
    },
    [buildPayload, exitFullscreenSafely]
  );

  const recordViolation = useCallback(
    (kind: 'TAB_SWITCH' | 'WINDOW_BLUR' | 'FULLSCREEN_EXIT', detail: string) => {
      if (!active || mode === 'OFF' || autoSubmittedRef.current) return;
      const now = Date.now();
      // Chống trùng lặp 800ms khi sự kiện visibilitychange + window.blur bắn cùng lúc
      if (now - lastViolationAtRef.current < 800) return;
      lastViolationAtRef.current = now;

      if (kind === 'FULLSCREEN_EXIT') {
        fullscreenExitCountRef.current += 1;
        setFullscreenExitCount(fullscreenExitCountRef.current);
      } else {
        tabSwitchCountRef.current += 1;
        setTabSwitchCount(tabSwitchCountRef.current);
      }

      violationCountRef.current += 1;
      const nextCount = violationCountRef.current;
      setViolationCount(nextCount);

      const ev: ProctorEventItem = {
        type: kind,
        timestamp: new Date().toISOString(),
        detail,
      };
      eventsRef.current = [...eventsRef.current.slice(-48), ev];
      setEvents(eventsRef.current);

      playProctorBeep();

      if (mode === 'PRACTICE_PROCTOR') {
        onGentleWarningRef.current?.(`Nhắc nhở tập trung: ${detail}`);
        return;
      }

      // STRICT_PROCTOR: Kiểm tra chạm ngưỡng kết thúc tự động
      if (nextCount >= maxViolations) {
        const reason =
          kind === 'FULLSCREEN_EXIT'
            ? `Thoát chế độ Toàn màn hình (vi phạm ${nextCount}/${maxViolations})`
            : `Thoát sang tab hoặc ứng dụng khác (${tabSwitchCountRef.current} lần)`;
        triggerAutoSubmit(reason);
        return;
      }

      // Cảnh cáo lần đầu + đếm ngược 8 giây quay lại Toàn màn hình
      setWarningMessage(detail);
      setReenterCountdown(8);
      setWarningOverlayOpen(true);
    },
    [active, mode, maxViolations, triggerAutoSubmit]
  );

  // Lắng nghe visibilitychange, window.blur, fullscreenchange & chặn copy/chuột phải khi đang thi
  useEffect(() => {
    if (!active || mode === 'OFF') return;

    const handleVisibility = () => {
      if (document.hidden) {
        recordViolation('TAB_SWITCH', 'Bạn vừa chuyển sang tab hoặc ứng dụng khác.');
      }
    };

    const handleBlur = () => {
      // Nếu trang vẫn đang hiển thị bình thường do click vào nút trong trang thì bỏ qua;
      // chỉ tính blur khi trình duyệt mất focus ra cửa sổ ngoài
      setTimeout(() => {
        if (!active || autoSubmittedRef.current) return;
        if (!document.hasFocus() && !document.hidden) {
          recordViolation('WINDOW_BLUR', 'Cửa sổ làm bài vừa bị chuyển ra khỏi màn hình chính.');
        }
      }, 150);
    };

    const handleFullscreenChange = () => {
      const fsEl = getFullscreenElement();
      setIsFullscreen(Boolean(fsEl));
      if (
        !fsEl &&
        enteredFullscreenOnceRef.current &&
        !suppressingFullscreenExitRef.current &&
        !autoSubmittedRef.current
      ) {
        recordViolation('FULLSCREEN_EXIT', 'Bạn vừa thoát khỏi chế độ Toàn màn hình.');
      }
    };

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || target.isContentEditable;
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      onGentleWarningRef.current?.('Chế độ giám sát tạm khóa menu chuột phải trên đề thi.');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      if (e.key === 'F12' || (ctrlOrMeta && key === 'u')) {
        e.preventDefault();
        onGentleWarningRef.current?.('Phím tắt này bị tạm khóa trong chế độ giám sát bài thi.');
        return;
      }
      if (ctrlOrMeta && key === 'c' && !isEditableTarget(e.target)) {
        e.preventDefault();
        eventsRef.current = [
          ...eventsRef.current.slice(-48),
          {
            type: 'COPY_ATTEMPT',
            timestamp: new Date().toISOString(),
            detail: 'Thử sao chép nội dung đề thi (Ctrl+C).',
          },
        ];
        setEvents(eventsRef.current);
        onGentleWarningRef.current?.('Không thể sao chép nội dung đề khi đang giám sát.');
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange as EventListener);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange as EventListener);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [active, mode, recordViolation]);

  // Đếm ngược 8 giây trên lớp phủ cảnh cáo -> hết 8 giây chưa quay lại Toàn màn hình thì tự nộp bài
  useEffect(() => {
    if (!active || !warningOverlayOpen || autoSubmittedRef.current) return;
    if (reenterCountdown <= 0) {
      triggerAutoSubmit('Không quay lại chế độ Toàn màn hình trong 8 giây sau cảnh cáo');
      return;
    }
    const timer = setTimeout(() => {
      setReenterCountdown((prev) => prev - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [active, warningOverlayOpen, reenterCountdown, triggerAutoSubmit]);

  const dismissWarningAndReturnFullscreen = useCallback(async () => {
    if (fullscreenSupported) {
      await requestFullscreenSafely();
    }
    setWarningOverlayOpen(false);
  }, [fullscreenSupported, requestFullscreenSafely]);

  return {
    isFullscreen,
    fullscreenSupported,
    warningOverlayOpen,
    warningMessage,
    reenterCountdown,
    violationCount,
    maxViolations,
    tabSwitchCount,
    fullscreenExitCount,
    events,
    requestFullscreenSafely,
    exitFullscreenSafely,
    dismissWarningAndReturnFullscreen,
    getProctorPayload: () => buildPayload(false, null),
  };
}
