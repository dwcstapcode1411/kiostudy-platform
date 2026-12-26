'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { roomAudioEngine } from '@/lib/roomAudioEngine';

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

function buildRtcConfig(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [...DEFAULT_ICE_SERVERS];
  const rawExtra = process.env.NEXT_PUBLIC_ICE_SERVERS_JSON;
  if (rawExtra && rawExtra.trim()) {
    try {
      const parsed = JSON.parse(rawExtra) as RTCIceServer[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && item.urls) iceServers.push(item);
        }
      }
    } catch {
      console.warn('[WebRTC] NEXT_PUBLIC_ICE_SERVERS_JSON không hợp lệ, dùng STUN mặc định.');
    }
  }
  return { iceServers, iceCandidatePoolSize: 4 };
}

export interface WebRTCPeerRef {
  socketId: string;
  memberId: number;
}

export interface UseRoomWebRTCOptions {
  socket: Socket | null;
  mySocketId: string | null;
  myMemberId: number | null;
  myIsAnonymous: boolean;
  peers: WebRTCPeerRef[];
  onForceMuted?: (info: {
    muteMic: boolean;
    muteCam: boolean;
    reason?: string;
    byHostName?: string;
  }) => void;
  onMediaError?: (message: string) => void;
}

interface PeerEntry {
  socketId: string;
  memberId: number;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  restartedIceOnce: boolean;
  remoteStream: MediaStream;
}

export function useRoomWebRTC({
  socket,
  mySocketId,
  myMemberId,
  myIsAnonymous,
  peers,
  onForceMuted,
  onMediaError,
}: UseRoomWebRTCOptions) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<number, MediaStream>>({});
  const [remoteStreamsBySocket, setRemoteStreamsBySocket] = useState<Record<string, MediaStream>>(
    {}
  );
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
  const mySocketIdRef = useRef<string | null>(mySocketId);
  mySocketIdRef.current = mySocketId;

  const peersMapRef = useRef<Map<string, PeerEntry>>(new Map());
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const analysersRef = useRef<
    Map<string, { analyser: AnalyserNode; source: MediaStreamAudioSourceNode; memberId?: number }>
  >(new Map());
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
        // ignore audio graph disconnect error
      }
      analysersRef.current.delete(key);
    }
  }, []);

  const attachAnalyser = useCallback(
    (key: string, stream: MediaStream, memberId?: number) => {
      detachAnalyser(key);
      if (stream.getAudioTracks().length === 0) return;
      const ctx = ensureAnalyserCtx();
      if (!ctx) return;
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analysersRef.current.set(key, { analyser, source, memberId });
      } catch {
        // Ignore browser audio graph errors
      }
    },
    [detachAnalyser, ensureAnalyserCtx]
  );

  const publishRemoteStreamSnapshot = useCallback(
    (entry: PeerEntry) => {
      const liveTracks = entry.remoteStream.getTracks().filter((t) => t.readyState === 'live');
      const snapshot = new MediaStream(liveTracks);
      setRemoteStreamsBySocket((prev) => ({ ...prev, [entry.socketId]: snapshot }));
      setRemoteStreams((prev) => ({ ...prev, [entry.memberId]: snapshot }));
      if (snapshot.getAudioTracks().length > 0) {
        attachAnalyser(`remote:${entry.socketId}`, snapshot, entry.memberId);
      } else {
        detachAnalyser(`remote:${entry.socketId}`);
      }
    },
    [attachAnalyser, detachAnalyser]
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

  const closePeerBySocketId = useCallback(
    (remoteSocketId: string) => {
      const entry = peersMapRef.current.get(remoteSocketId);
      pendingCandidatesRef.current.delete(remoteSocketId);
      detachAnalyser(`remote:${remoteSocketId}`);

      if (entry) {
        try {
          entry.pc.onnegotiationneeded = null;
          entry.pc.ontrack = null;
          entry.pc.onicecandidate = null;
          entry.pc.oniceconnectionstatechange = null;
          entry.pc.onconnectionstatechange = null;
          entry.pc.close();
        } catch {
          // ignore
        }
        peersMapRef.current.delete(remoteSocketId);

        setRemoteStreamsBySocket((prev) => {
          if (!(remoteSocketId in prev)) return prev;
          const next = { ...prev };
          delete next[remoteSocketId];
          return next;
        });

        // Chỉ xóa remoteStreams[memberId] nếu không còn socket khác của member đó
        const stillHasMember = Array.from(peersMapRef.current.values()).some(
          (p) => p.memberId === entry.memberId
        );
        if (!stillHasMember) {
          setRemoteStreams((prev) => {
            if (!(entry.memberId in prev)) return prev;
            const next = { ...prev };
            delete next[entry.memberId];
            return next;
          });
          setRemoteSpeakingMap((prev) => {
            if (!(entry.memberId in prev)) return prev;
            const next = { ...prev };
            delete next[entry.memberId];
            return next;
          });
        }
      }
    },
    [detachAnalyser]
  );

  const flushPendingCandidates = useCallback(async (remoteSocketId: string, pc: RTCPeerConnection) => {
    const queue = pendingCandidatesRef.current.get(remoteSocketId);
    if (!queue || queue.length === 0) return;
    pendingCandidatesRef.current.delete(remoteSocketId);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('[WebRTC] addIceCandidate (queued) warning:', err);
      }
    }
  }, []);

  const syncTracksOnPeer = useCallback((entry: PeerEntry, stream: MediaStream | null) => {
    const { pc } = entry;
    if (pc.signalingState === 'closed') return;

    const activeTracks = stream ? stream.getTracks().filter((t) => t.readyState === 'live') : [];
    const senders = pc.getSenders();

    // Gỡ bỏ sender không còn trong local stream
    for (const sender of senders) {
      if (sender.track && !activeTracks.includes(sender.track)) {
        try {
          pc.removeTrack(sender);
        } catch (err) {
          console.warn('[WebRTC] removeTrack warning:', err);
        }
      }
    }

    // Thêm track mới chưa có trên peer connection -> tự kích hoạt onnegotiationneeded
    const currentSenderTracks = pc.getSenders().map((s) => s.track);
    for (const track of activeTracks) {
      if (!currentSenderTracks.includes(track) && stream) {
        try {
          pc.addTrack(track, stream);
        } catch (err) {
          console.warn('[WebRTC] addTrack warning:', err);
        }
      }
    }
  }, []);

  const sendOfferForPeer = useCallback(
    async (entry: PeerEntry, iceRestart = false) => {
      if (!socket || !socket.connected) return;
      const { pc, socketId: remoteSocketId, memberId } = entry;
      if (pc.signalingState === 'closed') return;
      if (entry.makingOffer) return;

      entry.makingOffer = true;
      try {
        const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
        if (pc.signalingState !== 'stable' && !iceRestart) return;
        await pc.setLocalDescription(offer);
        socket.emit('webrtc:offer', {
          targetSocketId: remoteSocketId,
          targetMemberId: memberId,
          sdp: pc.localDescription,
        });
      } catch (err) {
        console.warn('[WebRTC] createOffer/setLocalDescription failed:', err);
      } finally {
        entry.makingOffer = false;
      }
    },
    [socket]
  );

  const ensurePeerConnection = useCallback(
    (remoteSocketId: string, remoteMemberId: number): PeerEntry => {
      const existing = peersMapRef.current.get(remoteSocketId);
      if (existing && existing.pc.signalingState !== 'closed') {
        existing.memberId = remoteMemberId;
        return existing;
      }

      const pc = new RTCPeerConnection(buildRtcConfig());
      const mySid = mySocketIdRef.current || socket?.id || '';
      // Perfect Negotiation: peer có socketId nhỏ hơn đóng vai polite (chấp nhận rollback khi glare)
      const polite = mySid < remoteSocketId;

      const entry: PeerEntry = {
        socketId: remoteSocketId,
        memberId: remoteMemberId,
        pc,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        restartedIceOnce: false,
        remoteStream: new MediaStream(),
      };

      pc.onicecandidate = (evt) => {
        if (evt.candidate && socket && socket.connected) {
          socket.emit('webrtc:ice-candidate', {
            targetSocketId: remoteSocketId,
            targetMemberId: entry.memberId,
            candidate: evt.candidate,
          });
        }
      };

      pc.onnegotiationneeded = () => {
        void sendOfferForPeer(entry, false);
      };

      pc.ontrack = (evt) => {
        const track = evt.track;
        // Thay track cũ cùng loại (video/audio) nếu có để tránh kẹt khung hình cũ
        for (const oldTrack of entry.remoteStream.getTracks()) {
          if (oldTrack.kind === track.kind && oldTrack.id !== track.id) {
            entry.remoteStream.removeTrack(oldTrack);
          }
        }
        if (!entry.remoteStream.getTracks().some((t) => t.id === track.id)) {
          entry.remoteStream.addTrack(track);
        }

        const refreshSnapshot = () => {
          publishRemoteStreamSnapshot(entry);
        };
        track.onunmute = refreshSnapshot;
        track.onmute = refreshSnapshot;
        track.onended = () => {
          entry.remoteStream.removeTrack(track);
          publishRemoteStreamSnapshot(entry);
        };

        publishRemoteStreamSnapshot(entry);
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed') {
          if (!entry.restartedIceOnce) {
            entry.restartedIceOnce = true;
            try {
              pc.restartIce();
            } catch {
              // ignore
            }
            void sendOfferForPeer(entry, true);
          } else {
            closePeerBySocketId(remoteSocketId);
          }
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          entry.restartedIceOnce = false;
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'closed') {
          closePeerBySocketId(remoteSocketId);
        }
      };

      peersMapRef.current.set(remoteSocketId, entry);

      // Gắn toàn bộ track local hiện có vào kết nối P2P mới -> tự kích hoạt onnegotiationneeded!
      const curStream = localStreamRef.current;
      if (curStream && curStream.getTracks().length > 0) {
        syncTracksOnPeer(entry, curStream);
      }

      return entry;
    },
    [closePeerBySocketId, publishRemoteStreamSnapshot, sendOfferForPeer, socket, syncTracksOnPeer]
  );

  const syncLocalStreamToAllPeers = useCallback(
    (stream: MediaStream | null) => {
      const mySid = mySocketIdRef.current || socket?.id || '';
      for (const peer of peers) {
        if (!peer.socketId || peer.socketId === mySid) continue;
        const entry = ensurePeerConnection(peer.socketId, peer.memberId);
        syncTracksOnPeer(entry, stream);
      }
      // Đồng bộ cho cả những peer đã tồn tại trong map
      Array.from(peersMapRef.current.values()).forEach((entry) => {
        syncTracksOnPeer(entry, stream);
      });
    },
    [ensurePeerConnection, peers, socket, syncTracksOnPeer]
  );

  const requestMediaSlot = useCallback(
    (wantCam: boolean, wantMic: boolean): Promise<{ ok: boolean; error?: string; code?: string }> => {
      return new Promise((resolve) => {
        if (!socket || !socket.connected) {
          resolve({ ok: false, error: 'Chưa kết nối máy chủ phòng học.' });
          return;
        }
        socket.emit(
          'media:request_slot',
          { wantCam, wantMic },
          (res: { ok?: boolean; error?: string; code?: string }) => {
            resolve({ ok: Boolean(res?.ok), error: res?.error, code: res?.code });
          }
        );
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
      syncLocalStreamToAllPeers(localStreamRef.current);
    },
    [detachAnalyser, syncLocalStreamToAllPeers]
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
    syncLocalStreamToAllPeers(null);
  }, [detachAnalyser, syncLocalMediaState, syncLocalStreamToAllPeers]);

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

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onMediaErrorRef.current?.(
        'Trình duyệt không hỗ trợ Camera hoặc trang chưa chạy trên kết nối bảo mật HTTPS/localhost.'
      );
      return;
    }

    const slot = await requestMediaSlot(true, micOnRef.current);
    if (!slot.ok) {
      onMediaErrorRef.current?.(slot.error || 'Không thể bật Camera lúc này.');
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
      syncLocalStreamToAllPeers(merged);
      syncLocalMediaState({ camOn: true, micOn: micOnRef.current });
    } catch (err) {
      await requestMediaSlot(false, micOnRef.current);
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onMediaErrorRef.current?.(
          'Bạn đã từ chối quyền Camera. Hãy bấm biểu tượng ổ khóa trên thanh địa chỉ để cấp lại quyền.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        onMediaErrorRef.current?.('Không tìm thấy thiết bị Camera trên máy của bạn.');
      } else {
        onMediaErrorRef.current?.(
          'Không thể khởi động Camera. Hãy kiểm tra xem ứng dụng khác có đang chiếm Camera không.'
        );
      }
    }
  }, [
    myIsAnonymous,
    requestMediaSlot,
    stopTracksOfKind,
    syncLocalMediaState,
    syncLocalStreamToAllPeers,
  ]);

  const enableMicStream = useCallback(async (): Promise<boolean> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onMediaErrorRef.current?.(
        'Trình duyệt không hỗ trợ Micro hoặc trang chưa chạy trên HTTPS/localhost.'
      );
      return false;
    }

    const slot = await requestMediaSlot(camOnRef.current, true);
    if (!slot.ok) {
      onMediaErrorRef.current?.(slot.error || 'Không thể bật Micro lúc này.');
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
        syncLocalStreamToAllPeers(merged);
      }
      micOnRef.current = true;
      setMicOn(true);
      syncLocalMediaState({ camOn: camOnRef.current, micOn: true });
      return true;
    } catch (err) {
      await requestMediaSlot(camOnRef.current, false);
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onMediaErrorRef.current?.('Bạn đã từ chối quyền Micro trên trình duyệt.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        onMediaErrorRef.current?.('Không tìm thấy thiết bị Micro trên máy của bạn.');
      } else {
        onMediaErrorRef.current?.('Không thể khởi động Micro lúc này.');
      }
      return false;
    }
  }, [attachAnalyser, requestMediaSlot, syncLocalMediaState, syncLocalStreamToAllPeers]);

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

  // Đăng ký sự kiện WebRTC Signaling (Perfect Negotiation + ICE Queue) & Force Mute
  useEffect(() => {
    if (!socket) return;

    const onOffer = async (payload: {
      fromSocketId?: string;
      fromMemberId?: number;
      sdp?: RTCSessionDescriptionInit;
    }) => {
      if (!payload?.fromSocketId || !payload?.sdp) return;
      const entry = ensurePeerConnection(payload.fromSocketId, Number(payload.fromMemberId || 0));
      const { pc } = entry;

      try {
        const offerCollision = entry.makingOffer || pc.signalingState !== 'stable';
        entry.ignoreOffer = !entry.polite && offerCollision;
        if (entry.ignoreOffer) {
          return;
        }

        if (offerCollision) {
          await Promise.all([
            pc.setLocalDescription({ type: 'rollback' }),
            pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)),
          ]);
        } else {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        }

        await flushPendingCandidates(payload.fromSocketId, pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc:answer', {
          targetSocketId: payload.fromSocketId,
          targetMemberId: entry.memberId,
          sdp: pc.localDescription,
        });
      } catch (err) {
        console.warn('[WebRTC] onOffer failed:', err);
      }
    };

    const onAnswer = async (payload: {
      fromSocketId?: string;
      fromMemberId?: number;
      sdp?: RTCSessionDescriptionInit;
    }) => {
      if (!payload?.fromSocketId || !payload?.sdp) return;
      const entry = peersMapRef.current.get(payload.fromSocketId);
      if (!entry) return;
      const { pc } = entry;

      try {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          await flushPendingCandidates(payload.fromSocketId, pc);
        }
      } catch (err) {
        console.warn('[WebRTC] onAnswer failed:', err);
      }
    };

    const onIce = async (payload: {
      fromSocketId?: string;
      fromMemberId?: number;
      candidate?: RTCIceCandidateInit;
    }) => {
      if (!payload?.fromSocketId || !payload?.candidate) return;
      const entry = ensurePeerConnection(payload.fromSocketId, Number(payload.fromMemberId || 0));
      const { pc } = entry;

      if (!pc.remoteDescription || !pc.remoteDescription.type) {
        const list = pendingCandidatesRef.current.get(payload.fromSocketId) || [];
        list.push(payload.candidate);
        pendingCandidatesRef.current.set(payload.fromSocketId, list);
        return;
      }

      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch (err) {
        if (!entry.ignoreOffer) {
          console.warn('[WebRTC] addIceCandidate warning:', err);
        }
      }
    };

    const onPeerLeft = (payload: { socketId?: string }) => {
      if (payload?.socketId) {
        closePeerBySocketId(payload.socketId);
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
    socket.on('webrtc:peer_left', onPeerLeft);
    socket.on('media:force_muted', onForceMutedEvent);

    return () => {
      socket.off('webrtc:offer', onOffer);
      socket.off('webrtc:answer', onAnswer);
      socket.off('webrtc:ice-candidate', onIce);
      socket.off('webrtc:peer_left', onPeerLeft);
      socket.off('media:force_muted', onForceMutedEvent);
    };
  }, [closePeerBySocketId, ensurePeerConnection, flushPendingCandidates, socket, stopTracksOfKind]);

  // Đồng bộ Mesh Peer Connections khi có thành viên mới vào hoặc rời phòng
  // Đảm bảo người vào SAU vẫn nhận ngay Camera/Mic của người đã bật TRƯỚC đó!
  useEffect(() => {
    const mySid = mySocketId || socket?.id || '';
    if (!socket || !mySid) return;

    const activeSocketIds = new Set<string>();
    for (const p of peers) {
      if (!p.socketId || p.socketId === mySid) continue;
      activeSocketIds.add(p.socketId);

      const alreadyExisted = peersMapRef.current.has(p.socketId);
      const entry = ensurePeerConnection(p.socketId, p.memberId);
      // Nếu mình đang có Cam/Mic bật và bạn này mới vào -> gắn track để tự động phát Offer tới bạn mới
      if (!alreadyExisted && localStreamRef.current && localStreamRef.current.getTracks().length > 0) {
        syncTracksOnPeer(entry, localStreamRef.current);
      }
    }

    // Dọn kết nối của các peer đã rời phòng
    Array.from(peersMapRef.current.keys()).forEach((sid) => {
      if (!activeSocketIds.has(sid)) {
        closePeerBySocketId(sid);
      }
    });
  }, [closePeerBySocketId, ensurePeerConnection, mySocketId, myMemberId, peers, socket, syncTracksOnPeer]);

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
        if (!key.startsWith('remote:') || !item.memberId) return;
        item.analyser.getByteTimeDomainData(dataBuf);
        let sumSq = 0;
        for (let i = 0; i < dataBuf.length; i += 1) {
          const v = (dataBuf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / dataBuf.length);
        const speaking = rms > 0.03;
        if (speaking || !nextRemoteMap[item.memberId]) {
          nextRemoteMap[item.memberId] = speaking;
        }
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

  // Giải phóng hoàn toàn Camera, Mic và toàn bộ RTCPeerConnection khi rời trang
  useEffect(() => {
    const peersMap = peersMapRef.current;
    const pendingMap = pendingCandidatesRef.current;
    const analysersMap = analysersRef.current;

    return () => {
      const cur = localStreamRef.current;
      if (cur) {
        for (const t of cur.getTracks()) t.stop();
      }
      localStreamRef.current = null;
      Array.from(peersMap.values()).forEach((entry) => {
        try {
          entry.pc.close();
        } catch {
          // ignore
        }
      });
      peersMap.clear();
      pendingMap.clear();
      Array.from(analysersMap.values()).forEach((item) => {
        try {
          item.source.disconnect();
          item.analyser.disconnect();
        } catch {
          // ignore
        }
      });
      analysersMap.clear();
      if (analyserCtxRef.current) {
        void analyserCtxRef.current.close().catch(() => undefined);
      }
      roomAudioEngine.setVoiceDucking(false);
    };
  }, []);

  return {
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
    toggleCamera,
    toggleMic,
    startPushToTalk,
    stopPushToTalk,
    toggleBlur,
    toggleDeskMode,
    stopAllLocalMedia,
  };
}
