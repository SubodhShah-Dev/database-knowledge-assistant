import 'dotenv/config';
import express from 'express';
import { randomUUID } from 'node:crypto';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { pool } from './db';
import { authRouter } from './routes/auth.routes';
import { modelsRouter } from './routes/models.routes';
import { connectionsRouter } from './routes/connections.routes';
import { conversationsRouter } from './routes/conversations.routes';
import { questionsRouter } from './routes/questions.routes';
import { recoveryRouter } from './routes/recovery.routes';
import { userApiKeysRouter } from './routes/userApiKeys.routes';
import { userModelsRouter } from './routes/userModels.routes';
import { profileRouter } from './routes/profile.routes';
import { LlmUnavailableError } from './services/llm';
import { limiter } from './middleware/rateLimit';

export const app = express();

declare global {
  namespace Express {
    interface Request { requestId: string; }
  }
}

const proxyHops = process.env.TRUST_PROXY_HOPS;
if (proxyHops && (!/^\d+$/.test(proxyHops) || Number(proxyHops) > 10)) {
  throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 10.');
}
app.set('trust proxy', proxyHops ? Number(proxyHops) : false);


app.use(helmet());
app.use((req, res, next) => {
  const requestId = randomUUID();
  res.setHeader('X-Request-Id', requestId);
  (req as express.Request & { requestId: string }).requestId = requestId;
  next();
});
const frontendOrigins =
  (process.env.FRONTEND_ORIGIN || 'http://localhost:5173,http://localhost:4173,http://127.0.0.1:4173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({ origin: frontendOrigins, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(morgan('tiny'));
app.use('/api', limiter('api-ip', 600, 15 * 60 * 1000));

app.get('/api/health', async (_req, res) => {
  let dbStatus = 'unknown';
  try {
    await pool.query('SELECT 1');
    dbStatus = 'connected';
  } catch {
    dbStatus = 'disconnected';
  }
  const healthy = dbStatus === 'connected';
  res.status(healthy ? 200 : 503).json({
    ok: healthy,
    message: healthy ? 'API is running' : 'API is running but the database is unreachable',
    database: dbStatus,
    timestamp: new Date().toISOString()
  });
});

app.use('/api/auth', authRouter);
app.use('/api/models', modelsRouter);
app.use('/api/connections', connectionsRouter);
app.use('/api/conversations', conversationsRouter);
app.use('/api/questions', limiter('questions-ip', 100, 15 * 60 * 1000), questionsRouter);
app.use('/api/recovery', recoveryRouter);
app.use('/api/user/api-keys', userApiKeysRouter);
app.use('/api/user/models', userModelsRouter);
app.use('/api/user/profile', profileRouter);

app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(err);
  if (err instanceof LlmUnavailableError) {
    return res
      .status(503)
      .json({ error: 'The language model is unavailable right now. Please try again in a moment.' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  console.error(
    'Unhandled server error:',
    JSON.stringify({
      code: err?.code,
      status: err?.status,
      message: String(err?.message ?? err).slice(0, 500)
    })
  );
  res.status(500).json({ error: 'Unexpected server error.' });
});
