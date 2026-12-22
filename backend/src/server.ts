import http from 'http';
import dotenv from 'dotenv';
import app from './app';
import { pool } from './config/db';
import { initRealtimeServer } from './modules/realtime/socket';

dotenv.config();

const PORT = Number(process.env.PORT || 5000);

const server = http.createServer(app);
const { closeRealtime } = initRealtimeServer(server);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[KIOSTUDY Backend] Server running at http://0.0.0.0:${PORT}`);
});

async function gracefulShutdown(signal: string) {
  console.log(`[KIOSTUDY Backend] Received ${signal}, closing gracefully...`);
  await closeRealtime();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
