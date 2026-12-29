import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

import dotenv from 'dotenv';

dotenv.config();

/** Shortest JWT_SECRET the server will start with. */
const JWT_SECRET_MIN_LENGTH = 32;

/**
 * The signing key for every session token. It comes from the environment only: this repo is
 * public, so a default written here would let anyone mint a commissioner token wherever the
 * variable went missing. Without a usable value the process stops at startup, before it
 * listens. The value itself is never logged.
 */
function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not set. Refusing to start: set it in the environment (backend/.env for local dev).');
  }
  if (secret.length < JWT_SECRET_MIN_LENGTH) {
    throw new Error(`JWT_SECRET is too short (${secret.length} characters, minimum ${JWT_SECRET_MIN_LENGTH}). Refusing to start.`);
  }
  return secret;
}

const JWT_SECRET = requireJwtSecret();

/**
 * Two kinds of session token are signed with JWT_SECRET, told apart by their claims:
 *  - the commissioner's: { admin: true } (7 days, minted after the Squawk OWNER passkey);
 *  - a person's:         { player: true, pid, uid } (minted after their own Squawk passkey;
 *    pid is their row in `people`, which says which teams and leagues are theirs).
 * A valid signature alone is never enough: every check below looks at the claim it needs,
 * so a player token cannot open a commissioner route.
 */
export type Who =
  | { kind: 'admin' }
  | { kind: 'player'; personId: number; uid: string }
  | { kind: 'anon' };

export const PLAYER_TOKEN_TTL = '120d';

export function signAdminToken(): string {
  return jwt.sign({ admin: true }, JWT_SECRET, { expiresIn: '7d' });
}

export function signPlayerToken(personId: number, uid: string): string {
  return jwt.sign({ player: true, pid: personId, uid }, JWT_SECRET, { expiresIn: PLAYER_TOKEN_TTL });
}

/** Who a request's bearer token says it is. Never throws. */
export function whoIs(auth?: string): Who {
  if (!auth?.startsWith('Bearer ')) return { kind: 'anon' };
  try {
    const claims = jwt.verify(auth.slice(7), JWT_SECRET);
    if (typeof claims !== 'object' || claims === null) return { kind: 'anon' };
    if (claims.admin === true) return { kind: 'admin' };
    if (claims.player === true && Number.isInteger(claims.pid) && typeof claims.uid === 'string') {
      return { kind: 'player', personId: claims.pid, uid: claims.uid };
    }
  } catch { /* expired or forged */ }
  return { kind: 'anon' };
}

/** True when the request carries a valid commissioner token (for routes that are open but do more for the commissioner). */
export function hasAdminToken(auth?: string): boolean {
  return whoIs(auth).kind === 'admin';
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
  if (!hasAdminToken(authHeader)) {
    res.status(401).json({ error: 'Invalid token' });
    return;
  }
  req.isAdmin = true;
  next();
}
