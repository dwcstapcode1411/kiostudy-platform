'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { roomAudioEngine } from '@/lib/roomAudioEngine';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export interface UseRoomWebRTCOptions {
  socket: Socket | null;
  myMemberId: number | null;
  myIsAnonymous: boolean;
  peerMemberIds: number[];
  onForceMuted?: (info: { muteMic: boolean; muteCam: boolean; reason?: string; byHostName?: string }) => void;
  onMediaError?: (message: string) => void;
}

export function useRoomWebRTC({
  socket,
  myMemberId,
  myIsAnonymous,
  peerMemberIds,
  onForceMuted,
  onMediaError,
}: UseRoomWebRTCOptions) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<number, MediaStream>>({});
  const [camOn, setCamOn] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [blurOn, setBlurOn] = useState(false);
  const [deskMode, setDeskMode] = useState(false);
  const [isSpeakingLocal, setIsSpeakingLocal] = useState(false);
  const [remoteSpeakingMap, setRemoteSpeakingMap] = useState<Record<number, boolean>>({});
  const [pttHolding, setPttHolding] = useState(false);

  const localStreamRef = useRef<MediaStream | null>(null);
  const camOnRef = useRef(false);
  const micOnRef = useRef(false);
  const blurOnRef = useRef(false);
  const deskModeRef = useRef(false);
  const pcsRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const analysersRef = useRef<Map<string, { analyser: AnalyserNode; source: MediaStreamAudioSourceNode }>>(
    new Map()
  );
  const lastLocalSpeakRef = useRef(false);
  const onForceMutedRef = useRef(onForceMuted);
  const onMediaErrorRef = useRef(onMediaError);
  onForceMutedRef.current = onForceMuted;
  onMediaErrorRef.current = onMediaError;

  const ensureAnalyserCtx = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    if (!analyserCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      analyserCtxRef.current = new Ctx();
    }
    if (analyserCtxRef.current.state === 'suspended') {
      void analyserCtxRef.current.resume().catch(() => undefined);
    }
    return analyserCtxRef.current;
  }, []);

  const detachAnalyser = useCallback((key: string) => {
    const item = analysersRef.current.get(key);
    if (item) {
      try {
        item.source.disconnect();
        item.analyser.disconnect();
      } catch {
        // ignore
      }
      analysersRef.current.delete(key);
    }
  }, []);

  const attachAnalyser = useCallback(
    (key: string, stream: MediaStream) => {
      detachAnalyser(key);
      if (stream.getAudioTracks().length === 0) return;
      const ctx = ensureAnalyserCtx();
      if (!ctx) return;
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analysersRef.current.set(key, { analyser, source });
      } catch {
        // Ignore browser audio graph errors
      }
    },
    [detachAnalyser, ensureAnalyserCtx]
  );

  const syncLocalMediaState = useCallback(
    (patch: {
      camOn?: boolean;
      micOn?: boolean;
      speaking?: boolean;
      deskMode?: boolean;
      blurOn?: boolean;
    }) => {
      if (!socket || !socket.connected) return;
      socket.emit('media:state_change', {
        camOn: patch.camOn ?? camOnRef.current,
        micOn: patch.micOn ?? micOnRef.current,
        speaking: patch.speaking ?? lastLocalSpeakRef.current,
        deskMode: patch.deskMode ?? deskModeRef.current,
        blurOn: patch.blurOn ?? blurOnRef.current,
      });
    },
    [socket]
  );

  const closePeerConnection = useCallback(
    (peerMemberId: number) => {
      const pc = pcsRef.current.get(peerMemberId);
      if (pc) {
        try {
          pc.ontrack = null;
          pc.onicecandidate = null;
          pc.close();
        } catch {
          // ignore
        }
        pcsRef.current.delete(peerMemberId);
      }
      detachAnalyser(`remote:${peerMemberId}`);
      setRemoteStreams((prev) => {
        if (!(peerMemberId in prev)) return prev;
        const copy = { ...prev };
        delete copy[peerMemberId];
        return copy;
      });
      setRemoteSpeakingMap((prev) => {
        if (!(peerMemberId in prev)) return prev;
        const copy = { ...prev };
        delete copy[peerMemberId];
        return copy;
      });
    },
    [detachAnalyser]
  );

  const getOrCreatePeerConnection = useCallback(
    (peerMemberId: number): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerMemberId);
      if (existing && existing.signalingState !== 'closed') {
        return existing;
      }

      const pc = new RTCPeerConnection(RTC_CONFIG);

      pc.onicecandidate = (evt) => {
        if (evt.candidate && socket) {
          socket.emit('webrtc:ice-candidate', {
            targetMemberId: peerMemberId,
            candidate: evt.candidate,
          });
        }
      };

      pc.ontrack = (evt) => {
        const stream = evt.streams[0] || new MediaStream([evt.track]);
        setRemoteStreams((prev) => ({ ...prev, [peerMemberId]: stream }));
        attachAnalyser(`remote:${peerMemberId}`, stream);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeerConnection(peerMemberId);
        }
      };

      // Gắn track local hiện có vào kết nối P2P mới
      const curStream = localStreamRef.current;
      if (curStream) {
        for (const track of curStream.getTracks()) {
          pc.addTrack(track, curStream);
        }
      }

      pcsRef.current.set(peerMemberId, pc);
      return pc;
    },
    [attachAnalyser, closePeerConnection, socket]
  );

  const renegotiateWithPeers = useCallback(
    async (stream: MediaStream | null) => {
      if (!socket || !myMemberId) return;
      const targets = peerMemberIds.filter((id) => id !== myMemberId);
      for (const peerId of targets) {
        const pc = getOrCreatePeerConnection(peerId);
        // Xóa sender cũ không còn trong stream
        const activeTracks = stream ? stream.getTracks() : [];
        for (const sender of pc.getSenders()) {
          if (sender.track && !activeTracks.includes(sender.track)) {
            try {
              pc.removeTrack(sender);
            } catch {
              // ignore
            }
          }
        }
        // Thêm track mới nếu chưa có
        const existingTracks = pc.getSenders().map((s) => s.track);
        for (const track of activeTracks) {
          if (!existingTracks.includes(track) && stream) {
            try {
              pc.addTrack(track, stream);
            } catch {
              // ignore
            }
          }
        }

        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('webrtc:offer', {
            targetMemberId: peerId,
            sdp: pc.localDescription,
          });
        } catch {
          // Ignore transient negotiation race
        }
      }
    },
    [getOrCreatePeerConnection, myMemberId, peerMemberIds, socket]
  );

  const requestMediaSlot = useCallback(
    (wantCam: boolean, wantMic: boolean): Promise<{ ok: boolean; error?: string; code?: string }> => {
      return new Promise((resolve) => {
        if (!socket || !socket.connected) {
          resolve({ ok: false, error: 'Chưa kết nối máy chủ phòng học.' });
          return;
        }
        socket.emit('media:request_slot', { wantCam, wantMic }, (res: { ok?: boolean; error?: string; code?: string }) => {
          resolve({ ok: Boolean(res?.ok), error: res?.error, code: res?.code });
        });
      });
    },
    [socket]
  );

  const stopTracksOfKind = useCallback(
    async (kind: 'video' | 'audio') => {
      const cur = localStreamRef.current;
      if (!cur) return;
      const toStop = kind === 'video' ? cur.getVideoTracks() : cur.getAudioTracks();
      for (const t of toStop) {
        t.stop();
        cur.removeTrack(t);
      }
      if (kind === 'audio') {
        detachAnalyser('local');
        setIsSpeakingLocal(false);
        lastLocalSpeakRef.current = false;
      }
      if (cur.getTracks().length === 0) {
        localStreamRef.current = null;
        setLocalStream(null);
      } else {
        const cloned = new MediaStream(cur.getTracks());
        localStreamRef.current = cloned;
        setLocalStream(cloned);
      }
      await renegotiateWithPeers(localStreamRef.current);
    },
    [detachAnalyser, renegotiateWithPeers]
  );

  const stopAllLocalMedia = useCallback(() => {
    const cur = localStreamRef.current;
    if (cur) {
      for (const t of cur.getTracks()) {
        t.stop();
      }
    }
    localStreamRef.current = null;
    setLocalStream(null);
    camOnRef.current = false;
    micOnRef.current = false;
    setCamOn(false);
    setMicOn(false);
    setPttHolding(false);
    setIsSpeakingLocal(false);
    lastLocalSpeakRef.current = false;
    detachAnalyser('local');
    syncLocalMediaState({ camOn: false, micOn: false, speaking: false });
    void renegotiateWithPeers(null);
  }, [detachAnalyser, renegotiateWithPeers, syncLocalMediaState]);

  const toggleCamera = useCallback(async () => {
    if (myIsAnonymous) {
      onMediaErrorRef.current?.(
        'Bạn đang ở chế độ Ẩn danh nên Camera bị khóa để bảo vệ danh tính.'
      );
      return;
    }

    const nextCam = !camOnRef.current;
    if (!nextCam) {
      camOnRef.current = false;
      setCamOn(false);
      await stopTracksOfKind('video');
      await requestMediaSlot(false, micOnRef.current);
      syncLocalMediaState({ camOn: false, micOn: micOnRef.current });
      return;
    }

    const slot = await requestMediaSlot(true, micOnRef.current);
    if (!slot.ok) {
      onMediaErrorRef.current?.(slot.error || 'Không thể bật Camera lúc này.');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      await requestMediaSlot(false, micOnRef.current);
      onMediaErrorRef.current?.('Trình duyệt hiện không hỗ trợ truy cập Camera.');
      return;
    }

    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { max: 24 },
        },
        audio: false,
      });
      const existingAudio = localStreamRef.current?.getAudioTracks() || [];
      const merged = new MediaStream([...existingAudio, ...camStream.getVideoTracks()]);
      localStreamRef.current = merged;
      setLocalStream(merged);
      camOnRef.current = true;
      setCamOn(true);
      await renegotiateWithPeers(merged);
      syncLocalMediaState({ camOn: true, micOn: micOnRef.current });
    } catch (err) {
      await requestMediaSlot(false, micOnRef.current);
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError') {
        onMediaErrorRef.current?.('Bạn đã từ chối quyền Camera. Hãy cấp quyền trên thanh địa chỉ trình duyệt.');
      } else if (name === 'NotFoundError') {
        onMediaErrorRef.current?.('Không tìm thấy thiết bị Camera trên máy của bạn.');
      } else {
        onMediaErrorRef.current?.('Không thể khởi động Camera. Kiểm tra xem ứng dụng khác có đang dùng Camera không.');
      }
    }
  }, [myIsAnonymous, renegotiateWithPeers, requestMediaSlot, stopTracksOfKind, syncLocalMediaState]);

  const enableMicStream = useCallback(async (): Promise<boolean> => {
    const slot = await requestMediaSlot(camOnRef.current, true);
    if (!slot.ok) {
      onMediaErrorRef.current?.(slot.error || 'Không thể bật Mic lúc này.');
      return false;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      await requestMediaSlot(camOnRef.current, false);
      onMediaErrorRef.current?.('Trình duyệt không hỗ trợ truy cập Micro.');
      return false;
    }

    try {
      const existingAudio = localStreamRef.current?.getAudioTracks() || [];
      if (existingAudio.length > 0 && existingAudio[0].readyState === 'live') {
        existingAudio[0].enabled = true;
      } else {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        const existingVideo = localStreamRef.current?.getVideoTracks() || [];
        const merged = new MediaStream([...existingVideo, ...audioStream.getAudioTracks()]);
        localStreamRef.current = merged;
        setLocalStream(merged);
        attachAnalyser('local', merged);
        await renegotiateWithPeers(merged);
      }
      micOnRef.current = true;
      setMicOn(true);
      syncLocalMediaState({ camOn: camOnRef.current, micOn: true });
      return true;
    } catch (err) {
      await requestMediaSlot(camOnRef.current, false);
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError') {
        onMediaErrorRef.current?.('Bạn đã từ chối quyền Micro trên trình duyệt.');
      } else if (name === 'NotFoundError') {
        onMediaErrorRef.current?.('Không tìm thấy thiết bị Micro trên máy.');
      } else {
        onMediaErrorRef.current?.('Không thể khởi động Micro lúc này.');
      }
      return false;
    }
  }, [attachAnalyser, renegotiateWithPeers, requestMediaSlot, syncLocalMediaState]);

  const disableMicStream = useCallback(async () => {
    micOnRef.current = false;
    setMicOn(false);
    setPttHolding(false);
    await stopTracksOfKind('audio');
    await requestMediaSlot(camOnRef.current, false);
    syncLocalMediaState({ camOn: camOnRef.current, micOn: false, speaking: false });
  }, [requestMediaSlot, stopTracksOfKind, syncLocalMediaState]);

  const toggleMic = useCallback(async () => {
    if (micOnRef.current) {
      await disableMicStream();
    } else {
      await enableMicStream();
    }
  }, [disableMicStream, enableMicStream]);

  // Push-to-Talk cho chế độ Ẩn danh (nhấn giữ nút hoặc giữ phím Space)
  const startPushToTalk = useCallback(async () => {
    if (pttHolding) return;
    setPttHolding(true);
    const ok = await enableMicStream();
    if (!ok) setPttHolding(false);
  }, [enableMicStream, pttHolding]);

  const stopPushToTalk = useCallback(async () => {
    setPttHolding(false);
    if (micOnRef.current) {
      await disableMicStream();
    }
  }, [disableMicStream]);

  const toggleBlur = useCallback(() => {
    const next = !blurOnRef.current;
    blurOnRef.current = next;
    setBlurOn(next);
    syncLocalMediaState({ blurOn: next });
  }, [syncLocalMediaState]);

  const toggleDeskMode = useCallback(() => {
    const next = !deskModeRef.current;
    deskModeRef.current = next;
    setDeskMode(next);
    syncLocalMediaState({ deskMode: next });
  }, [syncLocalMediaState]);

  // Lắng nghe phím Space cho Push-to-Talk khi đang ở chế độ Ẩn danh
  useEffect(() => {
    if (!myIsAnonymous) return;

    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isEditable(e.target)) {
        e.preventDefault();
        void startPushToTalk();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEditable(e.target)) {
        e.preventDefault();
        void stopPushToTalk();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [myIsAnonymous, startPushToTalk, stopPushToTalk]);

  // Đăng ký sự kiện WebRTC Signaling & Force Mute từ Socket.IO
  useEffect(() => {
    if (!socket) return;

    const onOffer = async (payload: { fromMemberId?: number; sdp?: RTCSessionDescriptionInit }) => {
      if (!payload?.fromMemberId || !payload?.sdp) return;
      const pc = getOrCreatePeerConnection(payload.fromMemberId);
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc:answer', {
          targetMemberId: payload.fromMemberId,
          sdp: pc.localDescription,
        });
      } catch {
        // Ignore race condition
      }
    };

    const onAnswer = async (payload: { fromMemberId?: number; sdp?: RTCSessionDescriptionInit }) => {
      if (!payload?.fromMemberId || !payload?.sdp) return;
      const pc = pcsRef.current.get(payload.fromMemberId);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      } catch {
        // ignore
      }
    };

    const onIce = async (payload: { fromMemberId?: number; candidate?: RTCIceCandidateInit }) => {
      if (!payload?.fromMemberId || !payload?.candidate) return;
      const pc = getOrCreatePeerConnection(payload.fromMemberId);
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // ignore
      }
    };

    const onForceMutedEvent = async (payload: {
      muteMic?: boolean;
      muteCam?: boolean;
      reason?: string;
      byHostName?: string;
    }) => {
      if (payload.muteMic && micOnRef.current) {
        micOnRef.current = false;
        setMicOn(false);
        setPttHolding(false);
        await stopTracksOfKind('audio');
      }
      if (payload.muteCam && camOnRef.current) {
        camOnRef.current = false;
        setCamOn(false);
        await stopTracksOfKind('video');
      }
      onForceMutedRef.current?.({
        muteMic: Boolean(payload.muteMic),
        muteCam: Boolean(payload.muteCam),
        reason: payload.reason,
        byHostName: payload.byHostName,
      });
    };

    socket.on('webrtc:offer', onOffer);
    socket.on('webrtc:answer', onAnswer);
    socket.on('webrtc:ice-candidate', onIce);
    socket.on('media:force_muted', onForceMutedEvent);

    return () => {
      socket.off('webrtc:offer', onOffer);
      socket.off('webrtc:answer', onAnswer);
      socket.off('webrtc:ice-candidate', onIce);
      socket.off('media:force_muted', onForceMutedEvent);
    };
  }, [getOrCreatePeerConnection, socket, stopTracksOfKind]);

  // Dọn kết nối P2P của thành viên đã rời phòng
  useEffect(() => {
    const activeSet = new Set(peerMemberIds);
    for (const peerId of Array.from(pcsRef.current.keys())) {
      if (!activeSet.has(peerId)) {
        closePeerConnection(peerId);
      }
    }
  }, [closePeerConnection, peerMemberIds]);

  // Giám sát âm lượng giọng nói bằng AnalyserNode -> vòng sáng xanh + Auto-Ducking nhạc nền
  useEffect(() => {
    const dataBuf = new Uint8Array(128);
    const interval = setInterval(() => {
      let anySpeaking = false;

      // Local mic speaking check
      const localItem = analysersRef.current.get('local');
      let localActive = false;
      if (localItem && micOnRef.current) {
        localItem.analyser.getByteTimeDomainData(dataBuf);
        let sumSq = 0;
        for (let i = 0; i < dataBuf.length; i += 1) {
          const v = (dataBuf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / dataBuf.length);
        localActive = rms > 0.035;
      }

      if (localActive !== lastLocalSpeakRef.current) {
        lastLocalSpeakRef.current = localActive;
        setIsSpeakingLocal(localActive);
        syncLocalMediaState({ speaking: localActive });
      }
      if (localActive) anySpeaking = true;

      // Remote peers speaking check
      const nextRemoteMap: Record<number, boolean> = {};
      Array.from(analysersRef.current.entries()).forEach(([key, item]) => {
        if (!key.startsWith('remote:')) return;
        const pid = Number(key.slice(7));
        item.analyser.getByteTimeDomainData(dataBuf);
        let sumSq = 0;
        for (let i = 0; i < dataBuf.length; i += 1) {
          const v = (dataBuf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / dataBuf.length);
        const speaking = rms > 0.03;
        nextRemoteMap[pid] = speaking;
        if (speaking) anySpeaking = true;
      });
      setRemoteSpeakingMap(nextRemoteMap);

      // Kích hoạt Auto-Ducking hạ nhạc nền xuống 15% khi bất kỳ ai nói
      roomAudioEngine.setVoiceDucking(anySpeaking);
    }, 150);

    return () => {
      clearInterval(interval);
    };
  }, [syncLocalMediaState]);

  // Giải phóng hoàn toàn Camera, Mic và RTCPeerConnection khi rời trang
  useEffect(() => {
    return () => {
      const cur = localStreamRef.current;
      if (cur) {
        for (const t of cur.getTracks()) t.stop();
      }
      Array.from(pcsRef.current.values()).forEach((pc) => {
        try {
          pc.close();
        } catch {
          // ignore
        }
      });
      pcsRef.current.clear();
      Array.from(analysersRef.current.values()).forEach((item) => {
        try {
          item.source.disconnect();
          item.analyser.disconnect();
        } catch {
          // ignore
        }
      });
      analysersRef.current.clear();
      if (analyserCtxRef.current) {
        void analyserCtxRef.current.close().catch(() => undefined);
      }
      roomAudioEngine.setVoiceDucking(false);
    };
  }, []);

  return {
    localStream,
    remoteStreams,
    camOn,
    micOn,
    blurOn,
    deskMode,
    pttHolding,
    isSpeakingLocal,
    remoteSpeakingMap,
    toggleCamera,
    toggleMic,
    startPushToTalk,
    stopPushToTalk,
    toggleBlur,
    toggleDeskMode,
    stopAllLocalMedia,
  };
}
