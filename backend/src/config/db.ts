import mysql, { Pool, PoolOptions, Connection, ConnectionOptions } from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

interface DbConnectionConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: {
    minVersion: 'TLSv1.2';
    rejectUnauthorized: boolean;
  };
}

function resolveDbConfig(): DbConnectionConfig {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  let host = process.env.DB_HOST || 'localhost';
  let port = Number(process.env.DB_PORT || 3306);
  let user = process.env.DB_USER || 'root';
  let password = process.env.DB_PASSWORD ?? '';
  let database = process.env.DB_NAME || 'kiostudy';

  if (databaseUrl) {
    const parsed = new URL(databaseUrl);
    host = parsed.hostname || host;
    port = parsed.port ? Number(parsed.port) : port;
    user = decodeURIComponent(parsed.username || user);
    password = decodeURIComponent(parsed.password || password);
    const dbPath = parsed.pathname.replace(/^\//, '');
    if (dbPath) {
      database = dbPath;
    }
  }

  const useSsl =
    process.env.DB_SSL === 'true' ||
    (databaseUrl ? databaseUrl.includes('ssl=true') || databaseUrl.includes('sslmode=require') : false);

  const config: DbConnectionConfig = {
    host,
    port,
    user,
    password,
    database,
  };

  if (useSsl) {
    config.ssl = {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
    };
  }

  return config;
}

const dbConfig = resolveDbConfig();

const poolOptions: PoolOptions = {
  host: dbConfig.host,
  port: dbConfig.port,
  user: dbConfig.user,
  password: dbConfig.password,
  database: dbConfig.database,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_POOL_LIMIT || 10),
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  timezone: '+07:00',
  ...(dbConfig.ssl ? { ssl: dbConfig.ssl } : {}),
};

export const pool: Pool = mysql.createPool(poolOptions);

export function getDbName(): string {
  return dbConfig.database;
}

export async function createSeedConnection(includeDatabase = true): Promise<Connection> {
  const connOptions: ConnectionOptions = {
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    ...(includeDatabase ? { database: dbConfig.database } : {}),
    charset: 'utf8mb4',
    multipleStatements: true,
    timezone: '+07:00',
    ...(dbConfig.ssl ? { ssl: dbConfig.ssl } : {}),
  };

  return mysql.createConnection(connOptions);
}

export async function checkDbConnection(): Promise<{
  connected: boolean;
  charset: string;
  collation: string;
}> {
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT @@character_set_connection AS charset, @@collation_connection AS collation"
  );
  const first = rows[0] || {};
  return {
    connected: true,
    charset: String(first.charset || 'utf8mb4'),
    collation: String(first.collation || 'utf8mb4_unicode_ci'),
  };
}
