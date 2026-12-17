import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'fantasydraft-secret-key';

/**
 * Two kinds of session token are signed with JWT_SECRET, told apart by their claims:
 *  - the commissioner's: { admin: true } (7 days, minted after the Squawk OWNER passkey);
 *  - a team owner's:     { player: true, team_id, uid } (minted after a Squawk user passkey).
 * A valid signature alone is never enough: every check below looks at the claim it needs,
 * so a player token cannot open a commissioner route.
 */
export type Who =
  | { kind: 'admin' }
  | { kind: 'player'; teamId: number; uid: string }
  | { kind: 'anon' };

export const PLAYER_TOKEN_TTL = '120d';

export function signAdminToken(): string {
  return jwt.sign({ admin: true }, JWT_SECRET, { expiresIn: '7d' });
}

export function signPlayerToken(teamId: number, uid: string): string {
  return jwt.sign({ player: true, team_id: teamId, uid }, JWT_SECRET, { expiresIn: PLAYER_TOKEN_TTL });
}

/** Who a request's bearer token says it is. Never throws. */
export function whoIs(auth?: string): Who {
  if (!auth?.startsWith('Bearer ')) return { kind: 'anon' };
  try {
    const claims = jwt.verify(auth.slice(7), JWT_SECRET);
    if (typeof claims !== 'object' || claims === null) return { kind: 'anon' };
    if (claims.admin === true) return { kind: 'admin' };
    if (claims.player === true && Number.isInteger(claims.team_id) && typeof claims.uid === 'string') {
      return { kind: 'player', teamId: claims.team_id, uid: claims.uid };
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
