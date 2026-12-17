/**
 * People and their sign-ins.
 *
 * A person is one human with one passkey account (Squawk user "person-<id>"), found by their
 * mobile number. Teams point at the person who owns them and leagues at the person who runs
 * them, so someone in three leagues, or running one and playing in another, signs in once.
 *
 * A league's commissioner links teams to people by typing a number: a number the site already
 * knows links the existing person instead of making a second account. The first time, the
 * person gets a one-time link that creates their passkey; after that a new team just shows up
 * on their account and the text only says so.
 *
 * A one-time link is the key to a whole account, so a commissioner who is not the site owner
 * never sees the link of a person who also belongs somewhere else: it can only be texted to
 * that person's own phone. Phone numbers are only returned to a league's commissioner.
 */

import { Router, Request, Response } from 'express';
import pool from '../db';
import { authMiddleware } from '../middleware/auth';
import { Actor, ActorRequest, Person, leagueCommissioner, ownerPerson, teamCommissioner } from '../lib/access';
import { SquawkClient, SquawkError, configFromEnv } from '../lib/squawk';
import { normalizePhone, sendText, textingEnabled } from '../lib/texting';

const cfg = configFromEnv();
const squawk = new SquawkClient(cfg);
const router = Router();

const INVITE_TTL_SECONDS = 7 * 24 * 3600;
/** Who "the site owner" is in a text, when a league has no commissioner of its own. */
const SITE_OWNER = 'Nathan';

interface TeamRow {
  id: number; name: string; owner_name: string; person_id: number | null;
  league_id: number; league_name: string; invite_code: string; host: string | null;
  show_name: string; show_slug: string; season_number: number;
}

async function loadTeam(teamId: number): Promise<TeamRow | null> {
  const r = await pool.query(`
    SELECT t.id, t.name, t.owner_name, t.person_id, l.id AS league_id, l.name AS league_name, l.invite_code,
           c.name AS host, sh.name AS show_name, sh.slug AS show_slug, s.season_number
    FROM teams t
    JOIN leagues l ON l.id = t.league_id
    JOIN seasons s ON s.id = l.season_id
    JOIN shows sh ON sh.id = s.show_id
    LEFT JOIN people c ON c.id = l.commissioner_id
    WHERE t.id = $1 AND NOT t.takes_leftovers
  `, [teamId]);
  return r.rows[0] ?? null;
}

async function loadPerson(id: number | null): Promise<Person | null> {
  if (id === null) return null;
  const r = await pool.query('SELECT * FROM people WHERE id = $1', [id]);
  return r.rows[0] ?? null;
}

const first = (name: string) => name.trim().split(/\s+/)[0];
const leagueUrl = (t: TeamRow) => `${cfg.siteUrl}/${t.show_slug}/${t.season_number}/leagues/${t.invite_code}`;

/** The texts people get. Kept short: about one segment plus the link. */
export function teamText(team: TeamRow, person: Pick<Person, 'name'>, link: string | null): string {
  const show = team.show_name.replace(/^The /, '');
  const host = first(team.host ?? SITE_OWNER);
  return link
    ? `${first(person.name)}, you're in ${host}'s ${show} ${team.season_number} fantasy draft. Tap to claim team "${team.name}" and set up Face ID sign-in: ${link}`
    : `${first(person.name)}, ${host} added you to "${team.league_name}", a ${show} ${team.season_number} fantasy league. Team "${team.name}" is on your account now: ${leagueUrl(team)}`;
}

export function commissionerText(person: Pick<Person, 'name'>, link: string | null): string {
  return link
    ? `${first(person.name)}, ${SITE_OWNER} made you a commissioner on his fantasy draft site, so you can run your own league. Tap to set up Face ID sign-in: ${link}`
    : `${first(person.name)}, ${SITE_OWNER} made you a commissioner on his fantasy draft site. Start your own league here: ${cfg.siteUrl}/me`;
}

/**
 * True when this person belongs to more than the acting commissioner's own leagues: they own a
 * team in someone else's league, or run (or may run) leagues. The site owner is never limited.
 */
async function sharedWithOthers(person: Person, actor: Actor): Promise<boolean> {
  if (actor.admin) return false;
  if (person.can_commission || person.is_owner) return true;
  const r = await pool.query(`
    SELECT 1 FROM teams t JOIN leagues l ON l.id = t.league_id
    WHERE t.person_id = $1 AND l.commissioner_id IS DISTINCT FROM $2
      AND NOT EXISTS (SELECT 1 FROM league_commissioners lc WHERE lc.league_id = l.id AND lc.person_id = $2)
    UNION ALL SELECT 1 FROM leagues WHERE commissioner_id = $1
    UNION ALL SELECT 1 FROM league_commissioners WHERE person_id = $1
    LIMIT 1
  `, [person.id, actor.person.id]);
  return r.rows.length > 0;
}

/** Mint a fresh one-time link for a person without a passkey, replacing any unused one. */
export async function issueLink(person: Person): Promise<{ link: string; expires_at: string }> {
  if (person.invite_id) {
    // Best effort: the old link may already be used or expired, which is fine.
    await squawk.revokePasskeyInvite(person.invite_id).catch(() => undefined);
  }
  const invite = await squawk.mintPasskeyInvite(`person-${person.id}`, person.name, INVITE_TTL_SECONDS);
  await pool.query(
    'UPDATE people SET squawk_user_id = $2, invite_id = $3, invite_expires_at = $4, invite_texted_at = NULL WHERE id = $1',
    [person.id, invite.user.id, invite.id, invite.expires_at],
  );
  // The token rides in the fragment, so it never reaches a server log or a Referer header.
  return { link: `${cfg.siteUrl}/join#t=${invite.token}`, expires_at: invite.expires_at };
}

/** Remove a person's passkey account, open link and claim. Their sessions end with it. */
async function resetSignIn(person: Person): Promise<void> {
  if (person.invite_id) await squawk.revokePasskeyInvite(person.invite_id).catch(() => undefined);
  if (person.squawk_user_id) {
    await squawk.deleteUser(person.squawk_user_id).catch((err) => {
      if (!(err instanceof SquawkError && err.status === 404)) throw err;
    });
  }
  await pool.query(
    'UPDATE people SET squawk_user_id = NULL, invite_id = NULL, invite_expires_at = NULL, invite_texted_at = NULL, claimed_at = NULL WHERE id = $1',
    [person.id],
  );
}

/** A person nobody points at any more, who never signed in, is forgotten (and so is their number). */
async function forgetIfUnused(personId: number | null): Promise<void> {
  if (personId === null) return;
  const person = await loadPerson(personId);
  if (!person || person.claimed_at || person.can_commission || person.is_owner) return;
  const used = await pool.query(
    'SELECT 1 FROM teams WHERE person_id = $1 UNION ALL SELECT 1 FROM leagues WHERE commissioner_id = $1 UNION ALL SELECT 1 FROM league_commissioners WHERE person_id = $1 LIMIT 1',
    [personId],
  );
  if (used.rows.length > 0) return;
  await resetSignIn(person).catch(() => undefined);
  await pool.query('DELETE FROM people WHERE id = $1', [personId]);
}

function squawkFailure(res: Response, err: unknown, what: string): void {
  if (err instanceof SquawkError) {
    console.warn(`squawk ${what} failed:`, err.message);
    const detail = err.code === 'service_not_configured'
      ? 'Squawk has no passkey domain for this site yet: set rp_id and origins on the "survivor" service in the Squawk console.'
      : `The sign-in service refused (${err.code}).`;
    res.status(502).json({ error: detail });
    return;
  }
  console.error(err);
  res.status(500).json({ error: `Failed to ${what}` });
}

interface Delivery { link: string | null; text: string; sent: boolean; send_error?: string; expires_at: string | null; already: boolean }

/**
 * Get a person their way in: a one-time link if they have no passkey yet, otherwise just the
 * news. `showLink` false keeps the link out of the response (it still goes to their phone).
 */
async function deliver(person: Person, send: boolean, showLink: boolean, write: (link: string | null) => string): Promise<Delivery> {
  let link: string | null = null;
  let expires: string | null = null;
  if (!person.claimed_at) {
    const issued = await issueLink(person);
    link = issued.link;
    expires = issued.expires_at;
  }
  const text = write(link);
  const out: Delivery = { link: showLink ? link : null, text: showLink ? text : write(link ? '(their one-time link)' : null), sent: false, expires_at: expires, already: !link };
  if (!send) return out;
  const result = await sendText(person.phone!, text);
  if (result.ok) {
    out.sent = true;
    if (link) await pool.query('UPDATE people SET invite_texted_at = NOW() WHERE id = $1', [person.id]);
  } else {
    out.send_error = result.error;
  }
  return out;
}

/**
 * Texts go out from the site owner's own number, so only he and the commissioners he invited
 * may send them. Someone who bought a league copies links and sends them from their own phone.
 */
const mayText = (actor: Actor): boolean => actor.admin || actor.person.can_commission;

function checkSend(res: Response, person: Person | null, send: boolean, who: string): boolean {
  if (send && !person?.phone) {
    res.status(400).json({ error: `Add ${who}'s mobile number first` });
    return false;
  }
  if (send && !textingEnabled()) {
    res.status(503).json({ error: 'Texting is not configured on this server; copy the link instead' });
    return false;
  }
  return true;
}

const STATUS_COLUMNS = `
  p.id AS person_id, p.phone, p.claimed_at, p.invite_expires_at, p.invite_texted_at,
  (p.invite_id IS NOT NULL AND p.invite_expires_at > NOW()) AS invite_open`;

// ── GET /api/leagues/:leagueId/logins ── every drafting team's owner and their sign-in status
router.get('/leagues/:leagueId/logins', leagueCommissioner, async (req: ActorRequest, res: Response) => {
  try {
    const r = await pool.query(`
      SELECT t.id AS team_id, t.name, t.owner_name, ${STATUS_COLUMNS},
        (p.id IS NOT NULL AND p.id = l.commissioner_id) AS is_host,
        EXISTS (SELECT 1 FROM league_commissioners lc WHERE lc.league_id = t.league_id AND lc.person_id = p.id) AS is_cohost
      FROM teams t JOIN leagues l ON l.id = t.league_id LEFT JOIN people p ON p.id = t.person_id
      WHERE t.league_id = $1 AND NOT t.takes_leftovers
      ORDER BY t.draft_order NULLS LAST, t.id
    `, [req.params.leagueId]);
    const me = req.actor!.person.id;
    const host = await pool.query('SELECT commissioner_id FROM leagues WHERE id = $1', [req.params.leagueId]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      texting: textingEnabled() && mayText(req.actor!),
      signin: squawk.enabled(),
      // Only the site owner or the league's host chooses who co-runs it.
      can_cohost: req.actor!.admin || host.rows[0]?.commissioner_id === me,
      teams: r.rows.map((row) => ({ ...row, is_me: row.person_id === me })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load sign-ins' });
  }
});

// ── PUT /api/teams/:id/phone ── {phone} ("" unlinks). Links the team to whoever has that number.
router.put('/teams/:id/phone', teamCommissioner, async (req: ActorRequest, res: Response) => {
  const teamId = parseInt(req.params.id as string);
  const raw = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const phone = raw === '' ? null : normalizePhone(raw);
  if (raw !== '' && !phone) {
    res.status(400).json({ error: 'Enter a 10-digit US mobile number' });
    return;
  }
  try {
    const team = await loadTeam(teamId);
    if (!team) {
      res.status(404).json({ error: 'Team not found' });
      return;
    }
    let person: Person | null = null;
    let existing = false;
    if (phone) {
      const found = await pool.query('SELECT * FROM people WHERE phone = $1', [phone]);
      existing = found.rows.length > 0;
      // A team whose owner got a copied link before we had their number keeps that account.
      const current = existing ? null : await loadPerson(team.person_id);
      if (current && current.phone === null && !(await sharedWithOthers(current, req.actor!))) {
        person = (await pool.query('UPDATE people SET phone = $1 WHERE id = $2 RETURNING *', [phone, current.id])).rows[0];
      }
      person = person ?? found.rows[0] ?? (await pool.query(
        'INSERT INTO people (name, phone) VALUES ($1, $2) ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone RETURNING *',
        [team.owner_name, phone],
      )).rows[0];
    }
    await pool.query('UPDATE teams SET person_id = $1 WHERE id = $2', [person?.id ?? null, teamId]);
    if (team.person_id !== (person?.id ?? null)) await forgetIfUnused(team.person_id);
    res.json({ team_id: teamId, phone, known_as: existing && person ? person.name : null, claimed: Boolean(person?.claimed_at) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save the number' });
  }
});

// ── PUT /api/teams/:id/mine ── a commissioner takes a team in their own league for themselves
router.put('/teams/:id/mine', teamCommissioner, async (req: ActorRequest, res: Response) => {
  try {
    const team = await loadTeam(parseInt(req.params.id as string));
    if (!team) {
      res.status(404).json({ error: 'Team not found' });
      return;
    }
    await pool.query('UPDATE teams SET person_id = $1 WHERE id = $2', [req.actor!.person.id, team.id]);
    if (team.person_id !== req.actor!.person.id) await forgetIfUnused(team.person_id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to link the team' });
  }
});

// ── PUT /api/teams/:id/cohost ── {on}: the team's owner co-runs this league (or stops)
router.put('/teams/:id/cohost', teamCommissioner, async (req: ActorRequest, res: Response) => {
  try {
    const team = await loadTeam(parseInt(req.params.id as string));
    if (!team || team.person_id === null) {
      res.status(400).json({ error: 'Link this team to its owner first (add their number)' });
      return;
    }
    const host = (await pool.query('SELECT commissioner_id FROM leagues WHERE id = $1', [team.league_id])).rows[0].commissioner_id;
    if (!req.actor!.admin && host !== req.actor!.person.id) {
      res.status(403).json({ error: 'Only the league\'s host can choose co-commissioners' });
      return;
    }
    if (req.body?.on === true) {
      await pool.query('INSERT INTO league_commissioners (league_id, person_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [team.league_id, team.person_id]);
    } else {
      await pool.query('DELETE FROM league_commissioners WHERE league_id = $1 AND person_id = $2', [team.league_id, team.person_id]);
    }
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update co-commissioners' });
  }
});

// ── POST /api/teams/:id/invite ── {send?: boolean} → {link, text, sent, send_error?, already}
router.post('/teams/:id/invite', teamCommissioner, async (req: ActorRequest, res: Response) => {
  const send = req.body?.send === true;
  if (!squawk.enabled()) {
    res.status(503).json({ error: 'Sign-in is not configured on this server' });
    return;
  }
  try {
    const team = await loadTeam(parseInt(req.params.id as string));
    if (!team) {
      res.status(404).json({ error: 'Team not found' });
      return;
    }
    let person = await loadPerson(team.person_id);
    if (send && !mayText(req.actor!)) {
      res.status(403).json({ error: 'Copy the link and send it yourself: texting from this site is for invited commissioners' });
      return;
    }
    if (!checkSend(res, person, send, team.owner_name)) return;
    if (!person) {
      // Copying a link for someone whose number we do not have: they still get one account.
      person = (await pool.query('INSERT INTO people (name) VALUES ($1) RETURNING *', [team.owner_name])).rows[0] as Person;
      await pool.query('UPDATE teams SET person_id = $1 WHERE id = $2', [person.id, team.id]);
    }
    const shared = await sharedWithOthers(person, req.actor!);
    if (shared && !person.claimed_at && !send) {
      res.status(403).json({ error: `${first(person.name)} is also in another league, so their link can only be texted to their own phone` });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(await deliver(person, send, !shared, (link) => teamText(team, person!, link)));
  } catch (err) {
    squawkFailure(res, err, 'create the link');
  }
});

// ── DELETE /api/teams/:id/login ── remove the owner's passkey so they can start over
router.delete('/teams/:id/login', teamCommissioner, async (req: ActorRequest, res: Response) => {
  try {
    const team = await loadTeam(parseInt(req.params.id as string));
    const person = team ? await loadPerson(team.person_id) : null;
    if (!team || !person) {
      res.status(404).json({ error: 'No sign-in to reset' });
      return;
    }
    if (await sharedWithOthers(person, req.actor!)) {
      res.status(403).json({ error: `${first(person.name)} is also in another league: only ${SITE_OWNER} can reset their sign-in` });
      return;
    }
    await resetSignIn(person);
    res.json({ success: true });
  } catch (err) {
    squawkFailure(res, err, 'reset the sign-in');
  }
});

// ── Site owner only: everyone with an account or a number, and who may run leagues ──

router.get('/people', authMiddleware, async (_req: Request, res: Response) => {
  try {
    const r = await pool.query(`
      SELECT p.name, p.can_commission, p.is_owner, ${STATUS_COLUMNS},
        (SELECT COUNT(*)::int FROM teams t WHERE t.person_id = p.id) AS team_count,
        COALESCE((SELECT json_agg(json_build_object('id', l.id, 'name', l.name) ORDER BY l.id) FROM leagues l WHERE l.commissioner_id = p.id), '[]') AS leagues
      FROM people p ORDER BY p.is_owner DESC, p.can_commission DESC, p.name
    `);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ texting: textingEnabled(), signin: squawk.enabled(), people: r.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load people' });
  }
});

// {phone}: the site owner's own number, so a commissioner who types it finds him instead of
// making a second Nathan. A stray person someone already made with that number is folded in.
router.put('/people/owner/phone', authMiddleware, async (req: Request, res: Response) => {
  const raw = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const phone = raw === '' ? null : normalizePhone(raw);
  if (raw !== '' && !phone) {
    res.status(400).json({ error: 'Enter a 10-digit US mobile number' });
    return;
  }
  try {
    const owner = await ownerPerson();
    let merged = 0;
    if (phone) {
      const other = (await pool.query('SELECT * FROM people WHERE phone = $1 AND id <> $2', [phone, owner.id])).rows[0] as Person | undefined;
      if (other?.claimed_at) {
        res.status(409).json({ error: `${other.name} already signed in with that number` });
        return;
      }
      if (other) {
        merged = (await pool.query('UPDATE teams SET person_id = $1 WHERE person_id = $2', [owner.id, other.id])).rowCount ?? 0;
        await resetSignIn(other).catch(() => undefined);
        await pool.query('DELETE FROM people WHERE id = $1', [other.id]);
      }
    }
    await pool.query('UPDATE people SET phone = $1 WHERE id = $2', [phone, owner.id]);
    res.json({ phone, merged_teams: merged });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save your number' });
  }
});

// {name, phone, can_commission?}: the person with that number, created if new.
router.post('/people', authMiddleware, async (req: Request, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
  const phone = normalizePhone(req.body?.phone);
  if (!phone) {
    res.status(400).json({ error: 'Enter a 10-digit US mobile number' });
    return;
  }
  try {
    const found = await pool.query('SELECT * FROM people WHERE phone = $1', [phone]);
    if (found.rows.length === 0 && !name) {
      res.status(400).json({ error: 'Enter their name' });
      return;
    }
    const person = found.rows[0] ?? (await pool.query('INSERT INTO people (name, phone) VALUES ($1, $2) RETURNING *', [name, phone])).rows[0];
    if (req.body?.can_commission === true) await pool.query('UPDATE people SET can_commission = TRUE WHERE id = $1', [person.id]);
    res.status(found.rows.length ? 200 : 201).json({ person_id: person.id, name: person.name, existing: found.rows.length > 0 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save the person' });
  }
});

// {name?, can_commission?}. Taking the role away leaves their leagues with them until handed over or deleted.
router.patch('/people/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 100) : null;
    const can = typeof req.body?.can_commission === 'boolean' ? req.body.can_commission : null;
    const r = await pool.query(
      'UPDATE people SET name = COALESCE($2, name), can_commission = COALESCE($3, can_commission) WHERE id = $1 RETURNING id',
      [req.params.id, name, can],
    );
    if (r.rows.length === 0) {
      res.status(404).json({ error: 'Person not found' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update the person' });
  }
});

// {send?}: tell a commissioner they can run leagues, with a one-time link if they have no passkey yet.
router.post('/people/:id/invite', authMiddleware, async (req: Request, res: Response) => {
  const send = req.body?.send === true;
  if (!squawk.enabled()) {
    res.status(503).json({ error: 'Sign-in is not configured on this server' });
    return;
  }
  try {
    const person = await loadPerson(parseInt(req.params.id as string));
    if (!person) {
      res.status(404).json({ error: 'Person not found' });
      return;
    }
    if (!checkSend(res, person, send, person.name)) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json(await deliver(person, send, true, (link) => commissionerText(person, link)));
  } catch (err) {
    squawkFailure(res, err, 'create the link');
  }
});

router.delete('/people/:id/login', authMiddleware, async (req: Request, res: Response) => {
  try {
    const person = await loadPerson(parseInt(req.params.id as string));
    if (person?.is_owner) {
      res.status(400).json({ error: 'That is you: the owner passkey is managed in Squawk' });
      return;
    }
    if (!person) {
      res.status(404).json({ error: 'Person not found' });
      return;
    }
    await resetSignIn(person);
    res.json({ success: true });
  } catch (err) {
    squawkFailure(res, err, 'reset the sign-in');
  }
});

// Forget a person entirely. Their teams stay (unowned) and their leagues go back to the site owner.
router.delete('/people/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const person = await loadPerson(parseInt(req.params.id as string));
    if (person?.is_owner) {
      res.status(400).json({ error: 'That is you: the owner passkey is managed in Squawk' });
      return;
    }
    if (!person) {
      res.status(404).json({ error: 'Person not found' });
      return;
    }
    await resetSignIn(person);
    await pool.query('DELETE FROM people WHERE id = $1', [person.id]);
    res.json({ success: true });
  } catch (err) {
    squawkFailure(res, err, 'remove the person');
  }
});

export default router;
