/**
 * Admin sign-in through Squawk (owner passkey). No password login exists.
 *
 * Flow: GET /api/auth/start → 302 Squawk /oauth/authorize (PKCE) → Squawk parks
 * the request and sends the browser to our /login?login_challenge=… → the page
 * runs the owner passkey ceremony (proxied through /owner/begin + /owner/finish
 * with the service token) → Squawk redirects to GET /api/auth/callback?code&state
 * → exchange, verify the token is the OWNER's, mint this app's admin JWT and hand
 * it to the SPA as `/login#token=…` (fragment, never query string).
 *
 * Everyone else (team owners, other commissioners) signs in through the same flow with a
 * passkey of their own. The first time, they arrive from a one-time link (/join#t=…): the login
 * page trades the link's token for passkey-creation options (/invite/redeem), the
 * browser creates the passkey, and /invite/finish registers it, which also completes
 * the parked sign-in. Afterwards they use "Sign in with your passkey" (/passkey/*).
 * Either way the callback sees a token whose subject is "usr:<id>", finds the person
 * that Squawk user belongs to (people.squawk_user_id), and mints a session for them.
 *
 * Session tokens are made and told apart in middleware/auth.ts.
 */

import { Router, Request, Response } from 'express';
import dotenv from 'dotenv';
import { createHash, randomBytes } from 'crypto';
import pool from '../db';
import { hasAdminToken, signAdminToken, signPlayerToken } from '../middleware/auth';
import { actorOf } from '../lib/access';
import { SquawkClient, OwnerTokenVerifier, configFromEnv, mapSquawkError, OWNER_SUBJECT, USER_SUBJECT_PREFIX } from '../lib/squawk';

dotenv.config();

const STATE_TTL_MS = 5 * 60_000;
const LOGIN_PAGE = '/login';

const cfg = configFromEnv();
const squawk = new SquawkClient(cfg);
const enabled = squawk.enabled();
const verifier = enabled ? new OwnerTokenVerifier(cfg.issuer, cfg.serviceId) : null;
if (!enabled) console.warn('SQUAWK_ISSUER is not set: admin sign-in is disabled (no password fallback exists).');

// Pending authorizations: state -> PKCE verifier (single container; 5 min TTL).
const pending = new Map<string, { verifier: string; exp: number }>();
const sweep = () => {
  const now = Date.now();
  for (const [k, v] of pending) if (v.exp < now) pending.delete(k);
};
setInterval(sweep, 60_000).unref();

function str(v: unknown, max = 256): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : null;
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function sendSquawkError(res: Response, err: unknown): void {
  const m = mapSquawkError(err);
  if (m.status === 502) console.warn('squawk upstream error:', err instanceof Error ? err.message : String(err));
  if (m.retryAfter) res.setHeader('Retry-After', String(m.retryAfter));
  res.status(m.status).json(m.body);
}

const loginError = (res: Response, code: string) =>
  res.redirect(302, `${LOGIN_PAGE}?${new URLSearchParams({ error: code })}`);

const router = Router();

router.get('/config', (_req, res) => {
  res.json({ enabled });
});

router.get('/verify', (req: Request, res: Response) => {
  if (hasAdminToken(req.headers.authorization)) res.json({ valid: true });
  else res.status(401).json({ valid: false });
});

/**
 * Whoever is signed in (a person, or the site owner): every team they own and every league
 * they run. 401 when the token is not a live session (their sign-in was reset, or they were removed).
 */
router.get('/me', async (req: Request, res: Response) => {
  try {
    const actor = await actorOf(req);
    if (!actor) {
      res.status(401).json({ error: 'Not signed in' });
      return;
    }
    const league = `json_build_object('id', l.id, 'name', l.name, 'invite_code', l.invite_code, 'season_number', s.season_number,
      'show_slug', sh.slug, 'show_name', sh.name, 'season_complete', s.is_complete)`;
    const from = 'JOIN seasons s ON s.id = l.season_id JOIN shows sh ON sh.id = s.show_id';
    // Leagues they host or co-run; for the site owner, also the ones with no host of their own.
    const runs = `(l.commissioner_id = $1 OR ($2 AND l.commissioner_id IS NULL)
      OR EXISTS (SELECT 1 FROM league_commissioners lc WHERE lc.league_id = l.id AND lc.person_id = $1))`;
    const [teams, leagues] = await Promise.all([
      pool.query(`SELECT t.id, t.name, t.owner_name, ${league} AS league FROM teams t JOIN leagues l ON l.id = t.league_id ${from}
                  WHERE t.person_id = $1 ORDER BY s.is_complete, l.id DESC`, [actor.person.id]),
      pool.query(`SELECT ${league} AS league FROM leagues l ${from} WHERE ${runs} ORDER BY s.is_complete, l.id DESC`, [actor.person.id, actor.admin]),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      person: { id: actor.person.id, name: actor.person.name, can_commission: actor.admin || actor.person.can_commission, is_owner: actor.admin },
      teams: teams.rows,
      leagues: leagues.rows.map((r) => r.league),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load your account' });
  }
});

// Everything below needs Squawk.
router.use((_req, res, next) => {
  if (!enabled) return res.status(404).json({ error: 'not_found', message: 'Admin sign-in is not configured.' });
  next();
});

// ── start → Squawk → login page → callback ───────────────────────────────

router.get('/start', (_req, res) => {
  sweep();
  const verifierStr = randomBytes(48).toString('base64url'); // 64 chars, within RFC 7636's 43–128
  const challenge = createHash('sha256').update(verifierStr, 'ascii').digest('base64url');
  const state = randomBytes(24).toString('base64url');
  pending.set(state, { verifier: verifierStr, exp: Date.now() + STATE_TTL_MS });
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: squawk.redirectUri(),
    state,
    scope: 'admin',
    resource: cfg.resource,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  res.redirect(302, `${cfg.issuer}/oauth/authorize?${params}`);
});

router.get('/callback', async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const error = str(q.error);
  if (error) return loginError(res, error);
  const code = str(q.code, 512);
  const state = str(q.state);
  if (!code || !state) return loginError(res, 'invalid_request');
  const stashed = pending.get(state);
  pending.delete(state); // single use
  if (!stashed || stashed.exp < Date.now()) return loginError(res, 'state_mismatch');
  try {
    const tokens = await squawk.exchangeCode(code, stashed.verifier);
    const claims = await verifier!.verifyAccess(tokens.access_token ?? '');
    if (!claims) {
      console.warn('squawk access token failed verification');
      return loginError(res, 'invalid_token');
    }
    res.setHeader('Cache-Control', 'no-store');
    if (claims.sub === OWNER_SUBJECT) {
      console.log('admin signed in via squawk (owner)');
      return res.redirect(302, `${LOGIN_PAGE}#${new URLSearchParams({ token: signAdminToken() })}`);
    }
    // Anyone else is a person: the Squawk user this token names is theirs alone.
    const uid = claims.sub.slice(USER_SUBJECT_PREFIX.length);
    const person = await pool.query(
      'UPDATE people SET claimed_at = COALESCE(claimed_at, NOW()), invite_id = NULL WHERE squawk_user_id = $1 RETURNING id',
      [uid],
    );
    if (person.rows.length === 0) {
      console.warn('squawk user has no person here');
      return loginError(res, 'no_team');
    }
    console.log(`person ${person.rows[0].id} signed in via squawk`);
    res.redirect(302, `${LOGIN_PAGE}#${new URLSearchParams({ player: signPlayerToken(person.rows[0].id, uid) })}`);
  } catch (err) {
    const m = mapSquawkError(err);
    console.warn('squawk code exchange failed:', err instanceof Error ? err.message : String(err));
    loginError(res, m.body.error);
  }
});

// ── Owner passkey ceremony proxies ───────────────────────────────────────

router.post('/owner/begin', async (req, res) => {
  const loginChallenge = str(obj(req.body)?.login_challenge);
  if (!loginChallenge) {
    res.status(400).json({ error: 'invalid_request', message: 'A login challenge is required.' });
    return;
  }
  try {
    const out = await squawk.loginOwnerBegin(loginChallenge);
    res.json({ challenge_id: out.challenge_id, options: out.options });
  } catch (err) {
    sendSquawkError(res, err);
  }
});

router.post('/owner/finish', async (req, res) => {
  const body = obj(req.body) ?? {};
  const challengeId = str(body.challenge_id);
  const credential = obj(body.credential);
  if (!challengeId || !credential) {
    res.status(400).json({ error: 'invalid_request', message: 'A challenge id and a credential are required.' });
    return;
  }
  try {
    const out = await squawk.loginOwnerFinish(challengeId, credential);
    res.json({ redirect_to: out.redirect_to });
  } catch (err) {
    sendSquawkError(res, err);
  }
});

// ── Team owners: first passkey from an invite link, then passkey sign-in ──

router.post('/invite/redeem', async (req, res) => {
  const body = obj(req.body) ?? {};
  const token = str(body.token, 128);
  const loginChallenge = str(body.login_challenge);
  if (!token || !loginChallenge) {
    res.status(400).json({ error: 'invalid_request', message: 'An invite token and a login challenge are required.' });
    return;
  }
  try {
    const out = await squawk.redeemPasskeyInvite(token, loginChallenge);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ challenge_id: out.challenge_id, options: out.options, user_id: out.user.id });
  } catch (err) {
    sendSquawkError(res, err);
  }
});

router.post('/invite/finish', async (req, res) => {
  const body = obj(req.body) ?? {};
  const challengeId = str(body.challenge_id);
  const userId = str(body.user_id, 64);
  const credential = obj(body.credential);
  if (!challengeId || !userId || !credential) {
    res.status(400).json({ error: 'invalid_request', message: 'A challenge id, a user id and a credential are required.' });
    return;
  }
  try {
    const out = await squawk.finishPasskeyRegistration(userId, challengeId, credential, str(body.device, 60) ?? 'Passkey');
    if (!out.redirect_to) {
      res.status(409).json({ error: 'login_expired', message: 'Your passkey is saved, but this sign-in expired. Sign in with it now.' });
      return;
    }
    res.json({ redirect_to: out.redirect_to });
  } catch (err) {
    sendSquawkError(res, err);
  }
});

router.post('/passkey/begin', async (req, res) => {
  const loginChallenge = str(obj(req.body)?.login_challenge);
  if (!loginChallenge) {
    res.status(400).json({ error: 'invalid_request', message: 'A login challenge is required.' });
    return;
  }
  try {
    const out = await squawk.loginPasskeyBegin(loginChallenge);
    res.json({ challenge_id: out.challenge_id, options: out.options });
  } catch (err) {
    sendSquawkError(res, err);
  }
});

router.post('/passkey/finish', async (req, res) => {
  const body = obj(req.body) ?? {};
  const challengeId = str(body.challenge_id);
  const credential = obj(body.credential);
  if (!challengeId || !credential) {
    res.status(400).json({ error: 'invalid_request', message: 'A challenge id and a credential are required.' });
    return;
  }
  try {
    const out = await squawk.loginPasskeyFinish(challengeId, credential);
    res.json({ redirect_to: out.redirect_to });
  } catch (err) {
    sendSquawkError(res, err);
  }
});

export default router;
