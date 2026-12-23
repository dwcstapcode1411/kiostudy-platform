import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { createSeedConnection, ensureProductionSchema, getDbName } from './config/db';

dotenv.config();

function resolveDatabaseFile(filename: string): string {
  const candidates = [
    path.resolve(__dirname, '../../database', filename),
    path.resolve(process.cwd(), '../database', filename),
    path.resolve(process.cwd(), 'database', filename),
    path.resolve('/app/database', filename),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Không tìm thấy file ${filename}. Đã tìm tại: ${candidates.join(', ')}`
  );
}

async function runSeed() {
  const schemaPath = resolveDatabaseFile('schema.sql');
  const seedPath = resolveDatabaseFile('seed_data.sql');

  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const seedSql = fs.readFileSync(seedPath, 'utf8');

  const dbName = getDbName();
  console.log(`[seed] Đang kết nối MySQL/TiDB (database: ${dbName}, charset: utf8mb4)...`);
  const conn = await createSeedConnection(false);

  try {
    await conn.query('SET NAMES utf8mb4;');
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`
    );
    await conn.query(`USE \`${dbName}\`;`);

    console.log(`[seed] Đang chạy schema: ${schemaPath}`);
    await conn.query(schemaSql);

    console.log(`[seed] Đang nạp dữ liệu mẫu: ${seedPath}`);
    await conn.query(seedSql);

    await ensureProductionSchema();

    const [tableRows] = await conn.query(
      `SELECT COUNT(*) AS table_count FROM information_schema.tables WHERE table_schema = ?`,
      [dbName]
    );
    const tableCount = Number((tableRows as Array<{ table_count: number }>)[0]?.table_count || 0);

    const [rows] = await conn.query(
      `SELECT u.email, r.code AS role_code, u.full_name
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       ORDER BY u.id ASC`
    );

    console.log(`[seed] Hoàn tất nạp ${tableCount} bảng & dữ liệu mẫu tiếng Việt KIOSTUDY!`);
    console.table(rows);
  } finally {
    await conn.end();
  }
}

runSeed()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('[seed] Lỗi khi khởi tạo CSDL:', error);
    process.exit(1);
  });
