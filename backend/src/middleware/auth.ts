import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';

export type RoleCode =
  | 'STUDENT'
  | 'PARENT'
  | 'MENTOR'
  | 'SCHOOL_ADMIN'
  | 'SUPER_ADMIN';

export interface AuthenticatedUser {
  id: number;
  email: string;
  full_name: string;
  role: RoleCode;
  school_name: string | null;
  province_id: number | null;
  district_id: number | null;
  school_id: number | null;
  enrollment_mode: 'SCHOOL' | 'INDEPENDENT';
  school_verify_status: 'UNVERIFIED' | 'PENDING' | 'VERIFIED';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function getJwtSecret(): string {
  return process.env.JWT_SECRET || 'kiostudy-dev-secret-change-in-production';
}

export function signAuthToken(payload: {
  sub: number;
  email: string;
  role: RoleCode;
}): string {
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: (process.env.JWT_EXPIRES_IN || '7d') as jwt.SignOptions['expiresIn'],
  });
}

export async function authenticateJWT(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'Thiếu token xác thực. Vui lòng đăng nhập lại.',
      });
      return;
    }

    const token = authHeader.slice(7).trim();
    const decoded = jwt.verify(token, getJwtSecret()) as unknown as {
      sub: number | string;
      email: string;
      role: RoleCode;
    };

    const userId = Number(decoded.sub);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(401).json({ error: 'Token không hợp lệ.' });
      return;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.email, u.full_name, u.school_name, u.is_active,
              u.province_id, u.district_id, u.school_id, u.enrollment_mode, u.school_verify_status,
              r.code AS role_code
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       LIMIT 1`,
      [userId]
    );

    if (rows.length === 0 || !rows[0].is_active) {
      res.status(401).json({
        error: 'Tài khoản không tồn tại hoặc đã bị tạm khóa.',
      });
      return;
    }

    const userRow = rows[0];
    req.user = {
      id: Number(userRow.id),
      email: String(userRow.email),
      full_name: String(userRow.full_name),
      role: userRow.role_code as RoleCode,
      school_name: userRow.school_name ? String(userRow.school_name) : null,
      province_id: userRow.province_id !== null ? Number(userRow.province_id) : null,
      district_id: userRow.district_id !== null ? Number(userRow.district_id) : null,
      school_id: userRow.school_id !== null ? Number(userRow.school_id) : null,
      enrollment_mode:
        String(userRow.enrollment_mode || 'INDEPENDENT') === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT',
      school_verify_status: (['UNVERIFIED', 'PENDING', 'VERIFIED'].includes(
        String(userRow.school_verify_status)
      )
        ? String(userRow.school_verify_status)
        : 'UNVERIFIED') as 'UNVERIFIED' | 'PENDING' | 'VERIFIED',
    };

    next();
  } catch (err) {
    res.status(401).json({
      error: 'Phiên đăng nhập đã hết hạn hoặc token không hợp lệ.',
    });
  }
}

export function requireRoles(...allowedRoles: RoleCode[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Chưa xác thực người dùng.' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: 'Bạn không có quyền thực hiện thao tác này.',
        required_roles: allowedRoles,
        current_role: req.user.role,
      });
      return;
    }

    next();
  };
}

export async function optionalAuthenticateJWT(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next();
      return;
    }

    const token = authHeader.slice(7).trim();
    const decoded = jwt.verify(token, getJwtSecret()) as unknown as {
      sub: number | string;
    };
    const userId = Number(decoded.sub);
    if (!Number.isInteger(userId) || userId <= 0) {
      next();
      return;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.email, u.full_name, u.school_name, u.is_active,
              u.province_id, u.district_id, u.school_id, u.enrollment_mode, u.school_verify_status,
              r.code AS role_code
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       LIMIT 1`,
      [userId]
    );

    if (rows.length > 0 && rows[0].is_active) {
      const userRow = rows[0];
      req.user = {
        id: Number(userRow.id),
        email: String(userRow.email),
        full_name: String(userRow.full_name),
        role: userRow.role_code as RoleCode,
        school_name: userRow.school_name ? String(userRow.school_name) : null,
        province_id: userRow.province_id !== null ? Number(userRow.province_id) : null,
        district_id: userRow.district_id !== null ? Number(userRow.district_id) : null,
        school_id: userRow.school_id !== null ? Number(userRow.school_id) : null,
        enrollment_mode:
          String(userRow.enrollment_mode || 'INDEPENDENT') === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT',
        school_verify_status: (['UNVERIFIED', 'PENDING', 'VERIFIED'].includes(
          String(userRow.school_verify_status)
        )
          ? String(userRow.school_verify_status)
          : 'UNVERIFIED') as 'UNVERIFIED' | 'PENDING' | 'VERIFIED',
      };
    }
  } catch {
    // Ignore invalid optional token and treat as guest
  }
  next();
}

export interface AuditLogInput {
  userId?: number | null;
  action: string;
  targetTable: string;
  targetId: string | number;
  oldValue?: unknown;
  newValue?: unknown;
}

export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, target_table, target_id, old_value, new_value)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        input.userId ?? null,
        input.action,
        input.targetTable,
        String(input.targetId),
        input.oldValue !== undefined ? JSON.stringify(input.oldValue) : null,
        input.newValue !== undefined ? JSON.stringify(input.newValue) : null,
      ]
    );
  } catch (error) {
    console.error('[auditLog] Failed to persist audit entry:', error);
  }
}

export function auditLog(action: string, targetTable: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        const targetId =
          (req.params && (req.params.id || req.params.code)) ||
          req.user?.id ||
          'anonymous';
        void writeAuditLog({
          userId: req.user?.id ?? null,
          action,
          targetTable,
          targetId,
          newValue: {
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
          },
        });
      }
    });
    next();
  };
}
