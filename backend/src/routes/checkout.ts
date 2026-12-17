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
 * Fulfilment is idempotent (one league per purchase, under a row lock). The session id in the
 * return URL is the buyer's proof until they have a passkey: it can mint their sign-in link,
 * and nothing else. Once they have signed in, it only tells them to sign in.
 */

import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import pool from '../db';
import { authMiddleware } from '../middleware/auth';
import { actorOf } from '../lib/access';
import { configFromEnv, SquawkClient } from '../lib/squawk';
import { LEAGUE_PRICE_CENTS, StripeError, CheckoutSession, createCheckoutSession, retrieveCheckoutSession, stripeEnabled, verifyWebhook } from '../lib/stripe';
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
    if (!purchase) {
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
      SELECT pu.id, pu.buyer_name, pu.league_name, pu.amount_cents, pu.status, pu.email, pu.created_at, pu.paid_at,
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

export default router;
