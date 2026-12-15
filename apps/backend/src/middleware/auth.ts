import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
import { pool } from '../db';

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        role: 'user' | 'admin';
      sessionId: string;
      };
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token =
    authHeader.startsWith('Bearer ') ? authHeader.slice(7) : readTokenCookie(req) || '';

  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT secret missing');

    const payload = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: 'database-knowledge-assistant',
      audience: 'database-knowledge-assistant-api'
    }) as jwt.JwtPayload;
    if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string' ||
        (payload.role !== 'user' && payload.role !== 'admin')) {
      return res.status(401).json({ error: 'Invalid token.' });
    }

    const sessionHash = createHash('sha256').update(payload.jti).digest('hex');
    const session = await pool.query(
      `SELECT 1 FROM auth_sessions
       WHERE session_id_hash = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
      [sessionHash, payload.sub]
    );
    if (!session.rowCount) return res.status(401).json({ error: 'Invalid or expired token.' });

    req.user = {
      id: payload.sub,
      role: payload.role,
      sessionId: payload.jti
    };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

function readTokenCookie(req: Request): string | null {
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)token=([^;]*)/);
  return match ? match[1] : null;
}
