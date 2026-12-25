import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { isAllowedOrigin } from './config/cors';
import { createRateLimiter } from './middleware/rateLimit';
import healthRouter from './routes/health';
import authRouter from './routes/auth';
import catalogRouter from './routes/catalog';
import usersRouter from './modules/users/users.routes';
import curriculumRouter from './modules/curriculum/curriculum.routes';
import socialRouter from './modules/social/social.routes';
import connectionsRouter from './modules/social/connections.routes';
import arenaRouter from './modules/arena/arena.routes';
import mentorsRouter from './modules/mentors/mentors.routes';
import contractsRouter from './modules/contracts/contracts.routes';
import { chatAttachmentsRouter, mentorInboxRouter } from './modules/contracts/chatAttachments.routes';
import billingRouter from './modules/billing/billing.routes';
import parentRouter from './modules/parent/parent.routes';
import adminRouter from './modules/admin/admin.routes';
import aiRouter from './modules/ai-engine/ai.routes';
import mentorGradingRouter from './modules/ai-engine/mentorGrading.routes';
import notificationsRouter from './modules/notifications/notifications.routes';
import journalRouter from './modules/journal/journal.routes';
import locationsRouter from './modules/locations/locations.routes';
import communityRouter from './modules/community/community.routes';
import schoolRouter from './modules/school/school.routes';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Header bảo mật cơ bản cho môi trường Production
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=()');
  next();
});

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyPrefix: 'auth',
  message: 'Bạn thao tác đăng nhập/đăng ký quá nhanh. Vui lòng thử lại sau ít phút.',
});

const aiRateLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 30,
  keyPrefix: 'ai',
  message: 'Bạn đang gửi yêu cầu AI quá nhanh. Vui lòng chờ một lát rồi thử lại.',
});

app.use(
  cors({
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin bị chặn bởi chính sách CORS: ${origin}`));
      }
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Luôn đảm bảo header Content-Type: application/json; charset=utf-8 cho toàn bộ API JSON
app.use((_req: Request, res: Response, next: NextFunction) => {
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return originalJson(body);
  }) as typeof res.json;
  next();
});

app.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    name: 'KIOSTUDY Platform API',
    version: '2.0.0',
    message: 'API Nền tảng học tập thông minh KIOSTUDY (Lớp 6–12 GDPT 2018)',
    endpoints: {
      health: '/api/health',
      auth: '/api/auth',
      catalog: '/api/catalog/overview',
      users: '/api/users',
      curriculum: '/api/curriculum',
      social: '/api/social',
      arena: '/api/arena',
      mentors: '/api/mentors',
      contracts: '/api/contracts',
      billing: '/api/billing',
      parent: '/api/parent',
      admin: '/api/admin',
      ai: '/api/ai',
    },
  });
});

app.use('/api/health', healthRouter);
app.use('/api/auth/login', authRateLimiter);
app.use('/api/auth/register', authRateLimiter);
app.use('/api/auth/forgot-password', authRateLimiter);
app.use('/api/auth', authRouter);
app.use('/api/catalog', catalogRouter);
app.use('/api/users', usersRouter);
app.use('/api/curriculum', curriculumRouter);
app.use('/api/social', connectionsRouter);
app.use('/api/social', socialRouter);
app.use('/api/arena', arenaRouter);
app.use('/api/mentors', mentorsRouter);
app.use('/api/mentor/ai-grading', aiRateLimiter, mentorGradingRouter);
app.use('/api/mentor', mentorInboxRouter);
app.use('/api/chat', chatAttachmentsRouter);
app.use('/api/contracts', contractsRouter);
app.use('/api/billing', billingRouter);
app.use('/api/parent', parentRouter);
app.use('/api/admin', adminRouter);
app.use('/api/ai', aiRateLimiter, aiRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/journal', journalRouter);
app.use('/api/locations', locationsRouter);
app.use('/api/community', communityRouter);
app.use('/api/school', schoolRouter);

app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: 'Không tìm thấy đường dẫn API yêu cầu.',
  });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[express] Unhandled error:', err);
  res.status(500).json({
    error: 'Lỗi máy chủ nội bộ.',
  });
});

export default app;
