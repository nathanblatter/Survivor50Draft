/**
 * Buying a league.
 *
 * Anyone can start their own league by paying a one-time fee through Stripe Checkout; everyone
 * they invite plays free. (People the site owner made commissioners, and the site owner, start
 * leagues without paying, through POST /api/seasons/:id/leagues.)
 *
 *   POST /api/checkout {name, league_name, season_id} → {url}: a purchase row and a Checkout
 *     Session; the browser goes to Stripe.
 *   Stripe sends the buyer back to /start/done?session_id=…, which calls
 *   POST /api/checkout/complete {session_id}: the session is read back from Stripe, and if it
 *     is paid the purchase is fulfilled: the buyer becomes a person (unless they were signed
 *     in already) and their league is created with them as its commissioner. A new person is
 *     handed a one-time link to create their passkey.
 *   POST /api/stripe/webhook (optional) fulfils the same way, so a buyer who closes the tab
 *     after paying still has their league waiting.
 *
 * Refunds (support: call or text the number on the site, which rings the site owner):
 *   GET  /api/leagues/:leagueId/refund → whether the league was bought and can still be refunded.
 *   POST /api/leagues/:leagueId/refund → the buyer refunds in full and the league is deleted, while
 *     REFUND_DAYS have not passed and nobody has drafted yet. Self-serve, no questions asked.
 *   POST /api/purchases/:id/refund → the site owner refunds any paid purchase, any time.
 * A refunded purchase is never fulfilled again.
 *
 * Fulfilment is idempotent (one league per purchase, under a row lock). The session id in the
 * return URL is the buyer's proof until they have a passkey: it can mint their sign-in link,
 * and nothing else. Once they have signed in, it only tells them to sign in.
 */

import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import pool from '../db';
import type { PoolClient } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { ActorRequest, actorOf, leagueCommissioner } from '../lib/access';
import { configFromEnv, SquawkClient } from '../lib/squawk';
import { LEAGUE_PRICE_CENTS, StripeError, CheckoutSession, createCheckoutSession, refundPayment, retrieveCheckoutSession, stripeEnabled, verifyWebhook } from '../lib/stripe';
import { issueLink } from './people';

const cfg = configFromEnv();
const squawk = new SquawkClient(cfg);
const router = Router();

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

router.get('/checkout/config', (_req, res) => {
  // Selling needs both: Stripe to take the money and Squawk to give the buyer a sign-in.
  res.json({ enabled: stripeEnabled() && squawk.enabled(), price_cents: LEAGUE_PRICE_CENTS });
});

router.post('/checkout', async (req: Request, res: Response) => {
  if (!stripeEnabled() || !squawk.enabled()) {
    res.status(503).json({ error: 'Buying a league is not open yet' });
    return;
  }
  const leagueName = clean(req.body?.league_name, 100);
  const seasonId = parseInt(String(req.body?.season_id), 10);
  try {
    const actor = await actorOf(req);
    if (actor && (actor.admin || actor.person.can_commission)) {
      res.status(400).json({ error: 'You can start leagues without paying: use My leagues' });
      return;
    }
    const name = actor ? actor.person.name : clean(req.body?.name, 60);
    if (!name || !leagueName) {
      res.status(400).json({ error: 'Your name and a league name are required' });
      return;
    }
    const season = await pool.query(
      'SELECT s.id, s.season_number, sh.name AS show_name FROM seasons s JOIN shows sh ON sh.id = s.show_id WHERE s.id = $1 AND NOT s.is_complete',
      [seasonId],
    );
    if (season.rows.length === 0) {
      res.status(400).json({ error: 'Pick a season that is still open' });
      return;
    }
    const purchase = await pool.query(
      'INSERT INTO purchases (person_id, buyer_name, league_name, season_id, amount_cents) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [actor?.person.id ?? null, name, leagueName, seasonId, LEAGUE_PRICE_CENTS],
    );
    const s = season.rows[0];
    const session = await createCheckoutSession({
      purchaseId: purchase.rows[0].id,
      productName: `${s.show_name} ${s.season_number} fantasy league`,
      description: `"${leagueName}": one league for the whole season. Everyone you invite plays free.`,
      successUrl: `${cfg.siteUrl}/start/done?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${cfg.siteUrl}/start`,
    });
    await pool.query('UPDATE purchases SET stripe_session_id = $1 WHERE id = $2', [session.id, purchase.rows[0].id]);
    res.json({ url: session.url });
  } catch (err) {
    if (err instanceof StripeError) {
      console.warn('stripe checkout failed:', err.message);
      res.status(502).json({ error: 'The payment page could not be opened. Try again shortly.' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to start checkout' });
  }
});

interface Fulfilled { person_id: number; league_id: number }

/** Turn a paid session into a person and their league, exactly once. Null when it is not ours or not paid. */
async function fulfil(session: CheckoutSession): Promise<Fulfilled | null> {
  if (session.payment_status !== 'paid') return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM purchases WHERE stripe_session_id = $1 FOR UPDATE', [session.id]);
    const purchase = found.rows[0];
    if (!purchase || purchase.status === 'refunded') {
      await client.query('ROLLBACK');
      return null;
    }
    if (purchase.status === 'fulfilled' && purchase.person_id && purchase.league_id) {
      await client.query('COMMIT');
      return { person_id: purchase.person_id, league_id: purchase.league_id };
    }
    // The buyer was signed in, bought before, or is new.
    const personId: number = purchase.person_id
      ?? (await client.query('INSERT INTO people (name) VALUES ($1) RETURNING id', [purchase.buyer_name])).rows[0].id;
    // A refunded-and-deleted league is not recreated: a fulfilled purchase keeps its person.
    let leagueId: number | null = purchase.status === 'fulfilled' ? purchase.league_id : null;
    if (purchase.status !== 'fulfilled') {
      const league = await client.query(
        'INSERT INTO leagues (season_id, name, invite_code, commissioner_id) VALUES ($1, $2, $3, $4) RETURNING id',
        [purchase.season_id, purchase.league_name, crypto.randomBytes(4).toString('hex'), personId],
      );
      leagueId = league.rows[0].id;
      await client.query('INSERT INTO draft_state (league_id, is_active, is_complete, current_pick) VALUES ($1, false, false, 1)', [leagueId]);
    }
    await client.query(
      "UPDATE purchases SET status = 'fulfilled', person_id = $2, league_id = $3, paid_at = COALESCE(paid_at, NOW()), email = COALESCE($4, email) WHERE id = $1",
      [purchase.id, personId, leagueId, session.customer_details?.email ?? null],
    );
    await client.query('COMMIT');
    console.log(`purchase ${purchase.id} fulfilled: league ${leagueId} for person ${personId}`);
    return leagueId === null ? null : { person_id: personId, league_id: leagueId };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// {session_id} → {league_path, league_name, needs_passkey, link?}
router.post('/checkout/complete', async (req: Request, res: Response) => {
  const sessionId = clean(req.body?.session_id, 200);
  if (!stripeEnabled() || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    res.status(400).json({ error: 'That is not a checkout this site started' });
    return;
  }
  try {
    const refunded = await pool.query("SELECT 1 FROM purchases WHERE stripe_session_id = $1 AND status = 'refunded'", [sessionId]);
    if (refunded.rows.length) {
      res.status(410).json({ error: 'This league was refunded and no longer exists.' });
      return;
    }
    const done = await fulfil(await retrieveCheckoutSession(sessionId));
    if (!done) {
      res.status(402).json({ error: 'This payment has not gone through. If you were charged, wait a minute and reload.' });
      return;
    }
    const r = await pool.query(`
      SELECT l.name, l.invite_code, s.season_number, sh.slug, p.claimed_at
      FROM leagues l JOIN seasons s ON s.id = l.season_id JOIN shows sh ON sh.id = s.show_id, people p
      WHERE l.id = $1 AND p.id = $2
    `, [done.league_id, done.person_id]);
    const row = r.rows[0];
    if (!row) {
      res.status(404).json({ error: 'This league no longer exists' });
      return;
    }
    const out: { league_path: string; league_name: string; needs_passkey: boolean; link?: string } = {
      league_path: `/${row.slug}/${row.season_number}/leagues/${row.invite_code}`,
      league_name: row.name,
      needs_passkey: !row.claimed_at,
    };
    if (out.needs_passkey) {
      const person = (await pool.query('SELECT * FROM people WHERE id = $1', [done.person_id])).rows[0];
      out.link = (await issueLink(person)).link;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(out);
  } catch (err) {
    if (err instanceof StripeError) {
      res.status(err.status === 404 ? 404 : 502).json({ error: err.status === 404 ? 'That checkout was not found' : 'Could not confirm the payment. Reload in a moment.' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to finish setting up your league' });
  }
});

/** Stripe → us. Mounted with a raw body parser in index.ts, before express.json. */
export async function stripeWebhook(req: Request, res: Response): Promise<void> {
  const event = verifyWebhook(req.body as Buffer, req.headers['stripe-signature'] as string | undefined);
  if (!event) {
    res.status(400).json({ error: 'Bad signature' });
    return;
  }
  try {
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      await fulfil(event.data.object);
    }
    res.json({ received: true });
  } catch (err) {
    console.error('stripe webhook failed:', err);
    res.status(500).json({ error: 'Failed' }); // Stripe retries
  }
}

// Site owner: every purchase, newest first.
router.get('/purchases', authMiddleware, async (_req: Request, res: Response) => {
  try {
    const r = await pool.query(`
      SELECT pu.id, pu.buyer_name, pu.league_name, pu.amount_cents, pu.status, pu.email, pu.created_at, pu.paid_at, pu.refunded_at,
             l.invite_code, s.season_number, sh.name AS show_name, sh.slug AS show_slug, (p.claimed_at IS NOT NULL) AS signed_in
      FROM purchases pu
      JOIN seasons s ON s.id = pu.season_id JOIN shows sh ON sh.id = s.show_id
      LEFT JOIN leagues l ON l.id = pu.league_id LEFT JOIN people p ON p.id = pu.person_id
      WHERE pu.status <> 'pending' OR pu.created_at > NOW() - INTERVAL '2 days'
      ORDER BY pu.id DESC LIMIT 200
    `);
    res.json({ enabled: stripeEnabled(), price_cents: LEAGUE_PRICE_CENTS, purchases: r.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load purchases' });
  }
});

/** Days after paying in which the buyer can refund themselves, if nobody has drafted. */
export const REFUND_DAYS = 14;

interface RefundStatus {
  paid: boolean;
  eligible: boolean;
  /** Why not, in words for the buyer. */
  reason?: string;
  amount_cents?: number;
  /** ISO time the self-serve window closes. */
  deadline?: string;
}

/** The buyer's view of a purchase: can they refund it themselves right now? */
async function selfServeStatus(db: PoolClient | typeof pool, purchase: any, personId: number | null): Promise<RefundStatus> {
  const deadline = new Date(new Date(purchase.paid_at ?? purchase.created_at).getTime() + REFUND_DAYS * 86_400_000);
  const base = { paid: true, amount_cents: purchase.amount_cents, deadline: deadline.toISOString() };
  if (purchase.person_id !== personId) return { ...base, eligible: false, reason: 'Only the person who paid for this league can refund it.' };
  if (Date.now() > deadline.getTime()) return { ...base, eligible: false, reason: `Self-serve refunds close ${REFUND_DAYS} days after paying.` };
  const drafted = await db.query(`
    SELECT 1 FROM draft_state WHERE league_id = $1 AND (is_active OR is_complete)
    UNION ALL SELECT 1 FROM team_players tp JOIN teams t ON t.id = tp.team_id WHERE t.league_id = $1
    LIMIT 1
  `, [purchase.league_id]);
  if (drafted.rows.length) return { ...base, eligible: false, reason: 'The draft has started, so this league can no longer be refunded here.' };
  return { ...base, eligible: true };
}

class RefundRefused extends Error {}

/**
 * Refund a purchase in full and delete its league, under the purchase's row lock. The Stripe call
 * happens inside the transaction: if it fails nothing changes, and if the database fails after it
 * the per-purchase idempotency key makes the retry return the same refund.
 */
async function refund(purchaseId: number, by: { admin: true } | { personId: number }): Promise<{ league_name: string; amount_cents: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const purchase = (await client.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [purchaseId])).rows[0];
    if (!purchase || purchase.status !== 'fulfilled' || !purchase.stripe_session_id) throw new RefundRefused('There is no paid purchase to refund.');
    if (!('admin' in by)) {
      const st = await selfServeStatus(client, purchase, by.personId);
      if (!st.eligible) throw new RefundRefused(st.reason);
    }
    const session = await retrieveCheckoutSession(purchase.stripe_session_id);
    if (!session.payment_intent) throw new RefundRefused('Stripe has no payment for this purchase.');
    const r = await refundPayment(session.payment_intent, purchase.id);
    await client.query(
      "UPDATE purchases SET status = 'refunded', refunded_at = NOW(), stripe_refund_id = $2, league_id = NULL WHERE id = $1",
      [purchase.id, r.id],
    );
    if (purchase.league_id) await client.query('DELETE FROM leagues WHERE id = $1', [purchase.league_id]);
    await client.query('COMMIT');
    console.log(`purchase ${purchase.id} refunded (${r.id}, ${r.status}); league ${purchase.league_id} deleted`);
    return { league_name: purchase.league_name, amount_cents: purchase.amount_cents };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

function refundFailed(res: Response, err: unknown): void {
  if (err instanceof RefundRefused) {
    res.status(409).json({ error: err.message });
    return;
  }
  if (err instanceof StripeError) {
    console.warn('stripe refund failed:', err.message);
    res.status(502).json({ error: 'Stripe could not make the refund. Nothing was changed; try again shortly.' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'Failed to refund' });
}

// League commissioner: was this league bought, and can it still be refunded?
router.get('/leagues/:leagueId/refund', leagueCommissioner, async (req: ActorRequest, res: Response) => {
  try {
    const p = (await pool.query("SELECT * FROM purchases WHERE league_id = $1 AND status = 'fulfilled'", [req.params.leagueId])).rows[0];
    if (!p) {
      res.json({ paid: false, eligible: false } satisfies RefundStatus);
      return;
    }
    res.json(await selfServeStatus(pool, p, req.actor!.person.id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to check the refund' });
  }
});

// The buyer: refund in full and delete the league.
router.post('/leagues/:leagueId/refund', leagueCommissioner, async (req: ActorRequest, res: Response) => {
  if (!stripeEnabled()) {
    res.status(503).json({ error: 'Refunds are not available right now' });
    return;
  }
  try {
    const p = (await pool.query("SELECT id FROM purchases WHERE league_id = $1 AND status = 'fulfilled'", [req.params.leagueId])).rows[0];
    if (!p) {
      res.status(404).json({ error: 'This league was not bought, so there is nothing to refund.' });
      return;
    }
    res.json({ success: true, ...(await refund(p.id, { personId: req.actor!.person.id })) });
  } catch (err) {
    refundFailed(res, err);
  }
});

// Site owner: refund any paid purchase, any time, and delete its league.
router.post('/purchases/:id/refund', authMiddleware, async (req: Request, res: Response) => {
  const id = parseInt(String(req.params.id), 10);
  if (!stripeEnabled() || !Number.isInteger(id)) {
    res.status(400).json({ error: 'Cannot refund that' });
    return;
  }
  try {
    res.json({ success: true, ...(await refund(id, { admin: true })) });
  } catch (err) {
    refundFailed(res, err);
  }
});

export default router;
