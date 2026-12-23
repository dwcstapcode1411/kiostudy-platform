import { io, Socket } from 'socket.io-client';
import { API_BASE, getToken } from './api';

export type RealtimeNamespace =
  | '/study-room'
  | '/quiz-arena'
  | '/contract-chat'
  | '/notifications';

export function createNamespaceSocket(namespace: RealtimeNamespace): Socket {
  const token = getToken();
  return io(`${API_BASE}${namespace}`, {
    transports: ['websocket', 'polling'],
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: 5,
    auth: token ? { token } : undefined,
    extraHeaders: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
}

export function disconnectSocket(socket: Socket | null | undefined): void {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
}
