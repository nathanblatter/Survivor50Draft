/**
 * Team sign-ins, run by the commissioner: who each team's owner is on the phone, and the
 * one-time link that lets them create a passkey for it.
 *
 * A link is a Squawk passkey invite for the username "team-<id>". Squawk keeps the account
 * and the passkeys; this app keeps which Squawk user belongs to which team (team_logins) and
 * the phone number the link is texted to. Phone numbers are only ever returned to the
 * commissioner. Inviting again replaces the previous unused link.
 */

import { Router, Request, Response } from 'express';
import pool from '../db';
import { authMiddleware } from '../middleware/auth';
import { SquawkClient, SquawkError, configFromEnv } from '../lib/squawk';
import { normalizePhone, sendText, textingEnabled } from '../lib/texting';

const cfg = configFromEnv();
const squawk = new SquawkClient(cfg);
const router = Router();

const INVITE_TTL_SECONDS = 7 * 24 * 3600;

interface TeamRow {
  id: number; name: string; owner_name: string; league_name: string; show_name: string; season_number: number;
  phone: string | null; squawk_user_id: string | null; invite_id: string | null; invite_expires_at: Date | null;
}

async function loadTeam(teamId: number): Promise<TeamRow | null> {
  const r = await pool.query(`
    SELECT t.id, t.name, t.owner_name, l.name AS league_name, sh.name AS show_name, s.season_number,
           tl.phone, tl.squawk_user_id, tl.invite_id, tl.invite_expires_at
    FROM teams t
    JOIN leagues l ON l.id = t.league_id
    JOIN seasons s ON s.id = l.season_id
    JOIN shows sh ON sh.id = s.show_id
    LEFT JOIN team_logins tl ON tl.team_id = t.id
    WHERE t.id = $1 AND NOT t.takes_leftovers
  `, [teamId]);
  return r.rows[0] ?? null;
}

/** The text a team owner gets. Kept short: one segment plus the link. */
export function inviteText(team: Pick<TeamRow, 'owner_name' | 'name' | 'show_name' | 'season_number'>, link: string): string {
  const first = team.owner_name.trim().split(/\s+/)[0];
  const show = team.show_name.replace(/^The /, '');
  return `${first}, you're in Nathan's ${show} ${team.season_number} fantasy draft. Tap to claim team "${team.name}" and set up Face ID sign-in: ${link}`;
}

// ── GET /api/leagues/:leagueId/logins ── every drafting team's sign-in status
router.get('/leagues/:leagueId/logins', authMiddleware, async (req: Request, res: Response) => {
  try {
    const r = await pool.query(`
      SELECT t.id AS team_id, t.name, t.owner_name, tl.phone, tl.claimed_at, tl.invite_expires_at, tl.invite_texted_at,
             (tl.invite_id IS NOT NULL AND tl.invite_expires_at > NOW()) AS invite_open
      FROM teams t LEFT JOIN team_logins tl ON tl.team_id = t.id
      WHERE t.league_id = $1 AND NOT t.takes_leftovers
      ORDER BY t.draft_order NULLS LAST, t.id
    `, [req.params.leagueId]);
    res.json({ texting: textingEnabled(), signin: squawk.enabled(), teams: r.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load sign-ins' });
  }
});

// ── PUT /api/teams/:id/phone ── {phone} ("" clears it)
router.put('/teams/:id/phone', authMiddleware, async (req: Request, res: Response) => {
  const teamId = parseInt(req.params.id as string);
  const raw = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const phone = raw === '' ? null : normalizePhone(raw);
  if (raw !== '' && !phone) {
    res.status(400).json({ error: 'Enter a 10-digit US mobile number' });
    return;
  }
  try {
    if (!(await loadTeam(teamId))) {
      res.status(404).json({ error: 'Team not found' });
      return;
    }
    await pool.query(
      'INSERT INTO team_logins (team_id, phone) VALUES ($1, $2) ON CONFLICT (team_id) DO UPDATE SET phone = $2',
      [teamId, phone],
    );
    res.json({ team_id: teamId, phone });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save the number' });
  }
});

// ── POST /api/teams/:id/invite ── {send?: boolean} → {link, text, sent, send_error?}
// Mints a fresh one-time link (replacing any unused one). With send, also texts it to the team's number.
router.post('/teams/:id/invite', authMiddleware, async (req: Request, res: Response) => {
  const teamId = parseInt(req.params.id as string);
  const send = req.body?.send === true;
  if (!squawk.enabled()) {
    res.status(503).json({ error: 'Sign-in is not configured on this server' });
    return;
  }
  try {
    const team = await loadTeam(teamId);
    if (!team) {
      res.status(404).json({ error: 'Team not found' });
      return;
    }
    if (send && !team.phone) {
      res.status(400).json({ error: `Add ${team.owner_name}'s mobile number first` });
      return;
    }
    if (send && !textingEnabled()) {
      res.status(503).json({ error: 'Texting is not configured on this server; copy the link instead' });
      return;
    }
    if (team.invite_id) {
      // Best effort: the old link may already be used or expired, which is fine.
      await squawk.revokePasskeyInvite(team.invite_id).catch(() => undefined);
    }
    const invite = await squawk.mintPasskeyInvite(`team-${team.id}`, team.owner_name, INVITE_TTL_SECONDS);
    await pool.query(`
      INSERT INTO team_logins (team_id, squawk_user_id, invite_id, invite_expires_at, invite_texted_at)
      VALUES ($1, $2, $3, $4, NULL)
      ON CONFLICT (team_id) DO UPDATE SET squawk_user_id = $2, invite_id = $3, invite_expires_at = $4, invite_texted_at = NULL
    `, [team.id, invite.user.id, invite.id, invite.expires_at]);
    // The token rides in the fragment, so it never reaches a server log or a Referer header.
    const link = `${cfg.siteUrl}/join#t=${invite.token}`;
    const text = inviteText(team, link);
    res.setHeader('Cache-Control', 'no-store');
    if (!send) {
      res.json({ link, text, sent: false, expires_at: invite.expires_at });
      return;
    }
    const result = await sendText(team.phone!, text);
    if (result.ok) await pool.query('UPDATE team_logins SET invite_texted_at = NOW() WHERE team_id = $1', [team.id]);
    res.json({ link, text, sent: result.ok, send_error: result.ok ? undefined : result.error, expires_at: invite.expires_at });
  } catch (err) {
    if (err instanceof SquawkError) {
      console.warn('squawk invite failed:', err.message);
      const detail = err.code === 'service_not_configured'
        ? 'Squawk has no passkey domain for this site yet: set rp_id and origins on the "survivor" service in the Squawk console.'
        : `The sign-in service refused (${err.code}).`;
      res.status(502).json({ error: detail });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to create the link' });
  }
});

// ── DELETE /api/teams/:id/login ── sign the owner out for good: passkeys, link and claim are removed
router.delete('/teams/:id/login', authMiddleware, async (req: Request, res: Response) => {
  const teamId = parseInt(req.params.id as string);
  try {
    const team = await loadTeam(teamId);
    if (!team) {
      res.status(404).json({ error: 'Team not found' });
      return;
    }
    if (team.invite_id) await squawk.revokePasskeyInvite(team.invite_id).catch(() => undefined);
    if (team.squawk_user_id) {
      await squawk.deleteUser(team.squawk_user_id).catch((err) => {
        if (!(err instanceof SquawkError && err.status === 404)) throw err;
      });
    }
    await pool.query(
      'UPDATE team_logins SET squawk_user_id = NULL, invite_id = NULL, invite_expires_at = NULL, invite_texted_at = NULL, claimed_at = NULL WHERE team_id = $1',
      [teamId],
    );
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reset the sign-in' });
  }
});

export default router;
