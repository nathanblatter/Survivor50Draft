/**
 * Who may run a league.
 *
 * The site owner (the Squawk OWNER passkey → admin token) runs everything. Everyone else is a
 * person: one row in `people`, one passkey account, however many teams and leagues they have.
 * A person runs the leagues whose commissioner_id is theirs, and nothing else: scoring, cast
 * and seasons stay with the site owner, because every league in a season shares them.
 */

import { Request, Response, NextFunction } from 'express';
import pool from '../db';
import { whoIs } from '../middleware/auth';

export interface Person {
  id: number;
  name: string;
  phone: string | null;
  can_commission: boolean;
  squawk_user_id: string | null;
  invite_id: string | null;
  invite_expires_at: Date | null;
  claimed_at: Date | null;
}

export type Actor = { admin: true; person: null } | { admin: false; person: Person };

export interface ActorRequest extends Request {
  actor?: Actor;
}

/**
 * The signed-in admin or person behind a request, or null. A player token only counts while
 * its person still exists and still has the passkey account the token was minted for, so
 * resetting someone's sign-in ends their sessions.
 */
export async function actorOf(req: Request): Promise<Actor | null> {
  const who = whoIs(req.headers.authorization);
  if (who.kind === 'admin') return { admin: true, person: null };
  if (who.kind !== 'player') return null;
  const r = await pool.query('SELECT * FROM people WHERE id = $1 AND squawk_user_id = $2 AND claimed_at IS NOT NULL', [who.personId, who.uid]);
  return r.rows[0] ? { admin: false, person: r.rows[0] } : null;
}

export async function runsLeague(actor: Actor | null, leagueId: number): Promise<boolean> {
  if (!actor) return false;
  if (actor.admin) return true;
  const r = await pool.query('SELECT 1 FROM leagues WHERE id = $1 AND commissioner_id = $2', [leagueId, actor.person.id]);
  return r.rows.length > 0;
}

function gate(leagueOf: (req: Request) => Promise<number | null>) {
  return async (req: ActorRequest, res: Response, next: NextFunction) => {
    try {
      const actor = await actorOf(req);
      if (!actor) {
        res.status(401).json({ error: 'Sign in first' });
        return;
      }
      const leagueId = await leagueOf(req);
      if (leagueId === null) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      if (!(await runsLeague(actor, leagueId))) {
        res.status(403).json({ error: 'Only this league\'s commissioner can do that' });
        return;
      }
      req.actor = actor;
      next();
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to check access' });
    }
  };
}

const int = (v: unknown): number | null => {
  const n = parseInt(String(v), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** For /leagues/:leagueId/... routes: the site owner or that league's commissioner. */
export const leagueCommissioner = gate(async (req) => {
  const id = int(req.params.leagueId);
  if (id === null) return null;
  const r = await pool.query('SELECT 1 FROM leagues WHERE id = $1', [id]);
  return r.rows.length ? id : null;
});

/** For /teams/:id/... routes: the site owner or the commissioner of the team's league. */
export const teamCommissioner = gate(async (req) => {
  const id = int(req.params.id);
  if (id === null) return null;
  const r = await pool.query('SELECT league_id FROM teams WHERE id = $1', [id]);
  return r.rows[0]?.league_id ?? null;
});
