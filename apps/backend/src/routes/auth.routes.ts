import { Router, type Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createHash, randomUUID } from 'node:crypto';
import { pool } from '../db';
import { limiter } from '../middleware/rateLimit';
import { requireAuth } from '../middleware/auth';
import { writeSecurityAudit } from '../services/securityAudit';

export const authRouter = Router();

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

function setTokenCookie(res: Response, token: string): void {
  res.cookie('token', token, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: 7_200_000,
    secure: isProduction()
  });
}

function clearTokenCookie(res: Response): void {
  res.clearCookie('token', {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: isProduction()
  });
}

function signToken(user: { id: string; role: string }, sessionId: string) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT secret missing');
  return jwt.sign({ sub: user.id, role: user.role, jti: sessionId }, secret, {
    expiresIn: '2h',
    issuer: 'database-knowledge-assistant',
    audience: 'database-knowledge-assistant-api',
    algorithm: 'HS256'
  });
}

async function respondWithToken(res: Response, status: number, user: { id: string; email: string; role: string }) {
  const sessionId = randomUUID();
  const token = signToken(user, sessionId);
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  await pool.query(
    'INSERT INTO auth_sessions(session_id_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [createHash('sha256').update(sessionId).digest('hex'), user.id, expiresAt]
  );
  setTokenCookie(res, token);
  return res.status(status).json({ user, token });
}

authRouter.post('/signup', limiter('auth-signup', 5, 60 * 60 * 1000), async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12) {
      return res.status(400).json({
        error: 'Valid email and password of at least 12 characters required.'
      });
    }

    if (password.length > 1024) return res.status(400).json({ error: 'Password is too long.' });
    const passwordHash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      'INSERT INTO users(email, password_hash) VALUES ($1, $2) RETURNING id, email, role, first_name, last_name',
      [email, passwordHash]
    );
    void writeSecurityAudit({ actorUserId: rows[0].id, eventType: 'auth.signup', outcome: 'success', requestId: req.requestId });

    return await respondWithToken(res, 201, rows[0]);
  } catch (error: any) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Email already registered.' });
    }
    next(error);
  }
});

authRouter.post('/login', limiter('auth-login', 10, 15 * 60 * 1000), async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    const { rows } = await pool.query(
      'SELECT id, email, role, password_hash, first_name, last_name FROM users WHERE email = $1',
      [email]
    );

    const user = rows[0];
    const dummyHash = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.4Yh9g3a6xH2nFmH0O8vH0k4CqY1vJ5y';
    const validPassword = await bcrypt.compare(password.slice(0, 1024), user?.password_hash || dummyHash);
    if (!user || !validPassword) {
      void writeSecurityAudit({ eventType: 'auth.login', outcome: 'denied', requestId: req.requestId });
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const { password_hash: _passwordHash, ...safeUser } = user;
    void writeSecurityAudit({ actorUserId: user.id, eventType: 'auth.login', outcome: 'success', requestId: req.requestId });
    return await respondWithToken(res, 200, safeUser);
  } catch (error) {
    next(error);
  }
});

authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const sessionHash = createHash('sha256').update(req.user!.sessionId).digest('hex');
    await pool.query(
      'UPDATE auth_sessions SET revoked_at = now() WHERE session_id_hash = $1 AND user_id = $2 AND revoked_at IS NULL',
      [sessionHash, req.user!.id]
    );
  } catch (error) {
    return next(error);
  }
  clearTokenCookie(res);
  return res.json({ ok: true });
});
