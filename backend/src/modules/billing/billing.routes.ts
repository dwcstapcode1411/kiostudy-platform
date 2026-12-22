import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, writeAuditLog } from '../../middleware/auth';

const router = Router();

const subscribeSchema = z.object({
  plan_code: z.enum(['FREE', 'PLUS', 'PRO', 'PARENT_REPORT_ADDON']),
  months: z.coerce.number().int().min(1).max(12).optional().default(1),
});

// GET /api/billing/plans
router.get('/plans', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [plans] = await pool.query<RowDataPacket[]>(
      `SELECT id, code, name, monthly_price, daily_ai_limit, trial_days, features_json, is_active
       FROM subscription_plans
       ORDER BY id ASC`
    );
    res.status(200).json({
      plans: plans.map((p) => ({
        ...p,
        monthly_price: Number(p.monthly_price),
        is_active: Boolean(p.is_active),
      })),
    });
  } catch (error) {
    console.error('[billing/plans] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách gói cước KIOSTUDY.' });
  }
});

// POST /api/billing/subscribe — Đăng ký / nâng cấp gói bằng MySQL Transaction (SELECT FOR UPDATE)
router.post(
  '/subscribe',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin đăng ký gói cước không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { plan_code, months } = parsed.data;
    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [planRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM subscription_plans WHERE code = ? LIMIT 1`,
        [plan_code]
      );
      if (planRows.length === 0 || !planRows[0].is_active) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: `Gói cước ${plan_code} hiện chưa khả dụng.` });
        return;
      }

      const plan = planRows[0];

      // Khóa các subscription hiện tại của user
      const [oldSubs] = await conn.query<RowDataPacket[]>(
        `SELECT id, plan_id, status FROM subscriptions WHERE user_id = ? FOR UPDATE`,
        [req.user!.id]
      );

      if (oldSubs.length > 0) {
        await conn.query(
          `UPDATE subscriptions
           SET status = 'EXPIRED'
           WHERE user_id = ? AND status IN ('ACTIVE', 'TRIAL')`,
          [req.user!.id]
        );
      }

      const isFree = plan_code === 'FREE';
      const subStatus = isFree ? 'TRIAL' : 'ACTIVE';
      const durationDays = isFree ? Number(plan.trial_days || 14) : months * 30;
      const totalAmount = Number((Number(plan.monthly_price) * months).toFixed(2));

      const [subRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO subscriptions (user_id, plan_id, status, started_at, expires_at)
         VALUES (?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))`,
        [req.user!.id, plan.id, subStatus, durationDays]
      );

      const txCode = `TX-SUB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
      await conn.query(
        `INSERT INTO transactions (tx_code, user_id, related_contract_id, tx_type, amount, description)
         VALUES (?, ?, NULL, 'SUBSCRIPTION', ?, ?)`,
        [
          txCode,
          req.user!.id,
          totalAmount,
          `Đăng ký gói ${plan.name} (${isFree ? `${durationDays} ngày dùng thử` : `${months} tháng`})`,
        ]
      );

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'SUBSCRIBE_PLAN',
        targetTable: 'subscriptions',
        targetId: subRes.insertId,
        newValue: {
          plan_code,
          status: subStatus,
          months,
          amount: totalAmount,
          tx_code: txCode,
        },
      });

      res.status(201).json({
        message: `Đã kích hoạt ${plan.name} thành công!`,
        subscription: {
          id: subRes.insertId,
          plan_code,
          plan_name: String(plan.name),
          status: subStatus,
          duration_days: durationDays,
          amount_paid: totalAmount,
          tx_code: txCode,
        },
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[billing/subscribe] Error:', error);
      res.status(500).json({ error: 'Không thể nâng cấp gói cước lúc này.' });
    }
  }
);

// GET /api/billing/my-transactions — Lịch sử giao dịch & biên lai điện tử của tài khoản đang đăng nhập
router.get(
  '/my-transactions',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT t.id, t.tx_code, t.related_contract_id, t.tx_type, t.amount, t.description, t.created_at,
                c.contract_code
         FROM transactions t
         LEFT JOIN contracts_3party c ON c.id = t.related_contract_id
         WHERE t.user_id = ?
         ORDER BY t.created_at DESC
         LIMIT 100`,
        [req.user!.id]
      );

      const transactions = rows.map((r) => ({
        id: Number(r.id),
        tx_code: String(r.tx_code),
        related_contract_id: r.related_contract_id ? Number(r.related_contract_id) : null,
        contract_code: r.contract_code ? String(r.contract_code) : null,
        tx_type: String(r.tx_type),
        amount: Number(r.amount),
        description: String(r.description || ''),
        created_at: r.created_at,
      }));

      const totalSubscription = transactions
        .filter((t) => t.tx_type === 'SUBSCRIPTION')
        .reduce((acc, t) => acc + t.amount, 0);
      const totalEscrow = transactions
        .filter((t) => t.tx_type === 'ESCROW_DEPOSIT')
        .reduce((acc, t) => acc + t.amount, 0);

      res.status(200).json({
        transactions,
        summary: {
          total_count: transactions.length,
          total_subscription: totalSubscription,
          total_escrow: totalEscrow,
        },
      });
    } catch (error) {
      console.error('[billing/my-transactions] Error:', error);
      res.status(500).json({ error: 'Không thể tải lịch sử giao dịch.' });
    }
  }
);

export default router;
