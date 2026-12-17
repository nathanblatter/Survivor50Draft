import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'fantasydraft-secret-key';

/** True when the request carries a valid commissioner token (for routes that are open but do more for the commissioner). */
export function hasAdminToken(auth?: string): boolean {
  if (!auth?.startsWith('Bearer ')) return false;
  try { jwt.verify(auth.slice(7), JWT_SECRET); return true; } catch { return false; }
}

export interface AuthRequest extends Request {
  isAdmin?: boolean;
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No token provided' });
    return;
  }

  const token = authHeader.split(' ')[1];
  try {
    jwt.verify(token, JWT_SECRET);
    req.isAdmin = true;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}
