/**
 * The little of Stripe this app needs: one Checkout Session per league purchase, read back to
 * confirm payment, a refund when a buyer backs out, and webhook signature checks. Plain fetch against the REST API, no SDK.
 *
 * Off unless STRIPE_SECRET_KEY is set. STRIPE_WEBHOOK_SECRET is optional: without it the
 * purchase is still confirmed when the buyer returns from Checkout (the session is read back
 * from Stripe, never trusted from the browser).
 */

import { createHmac, timingSafeEqual } from 'crypto';

const KEY = process.env.STRIPE_SECRET_KEY || '';
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const BASE = (process.env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/+$/, '');

/** One-time price of a league, in cents. */
export const LEAGUE_PRICE_CENTS = Math.max(100, parseInt(process.env.LEAGUE_PRICE_CENTS || '2000', 10) || 2000);

export const stripeEnabled = (): boolean => Boolean(KEY);
export const webhookEnabled = (): boolean => Boolean(KEY && WEBHOOK_SECRET);

export interface CheckoutSession {
  id: string;
  url: string | null;
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number | null;
  payment_intent?: string | null;
  customer_details?: { email?: string | null } | null;
  metadata?: Record<string, string>;
}

export class StripeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function stripe<T>(method: 'GET' | 'POST', path: string, form?: Record<string, string>, idempotencyKey?: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${KEY}`,
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok) throw new StripeError(res.status, body?.error?.message || `Stripe answered ${res.status}`);
  return body as T;
}

export function createCheckoutSession(opts: { purchaseId: number; productName: string; description: string; successUrl: string; cancelUrl: string }): Promise<CheckoutSession> {
  return stripe<CheckoutSession>('POST', '/v1/checkout/sessions', {
    mode: 'payment',
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    client_reference_id: String(opts.purchaseId),
    'metadata[purchase_id]': String(opts.purchaseId),
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(LEAGUE_PRICE_CENTS),
    'line_items[0][price_data][product_data][name]': opts.productName,
    'line_items[0][price_data][product_data][description]': opts.description,
  });
}

export interface Refund { id: string; status: string; amount: number }

/**
 * Refund a purchase in full. The idempotency key is per purchase, so a retry after a crash
 * between Stripe and our database gets the same refund back instead of a second one.
 */
export function refundPayment(paymentIntent: string, purchaseId: number): Promise<Refund> {
  return stripe<Refund>('POST', '/v1/refunds', {
    payment_intent: paymentIntent,
    'metadata[purchase_id]': String(purchaseId),
  }, `refund-purchase-${purchaseId}`);
}

export function retrieveCheckoutSession(id: string): Promise<CheckoutSession> {
  return stripe<CheckoutSession>('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`);
}

/**
 * Check a webhook's Stripe-Signature header (t=<unix>,v1=<hex hmac of "t.payload">) and
 * return the parsed event, or null when it does not verify or is older than five minutes.
 */
export function verifyWebhook(payload: Buffer, header: string | undefined): { type: string; data: { object: CheckoutSession } } | null {
  if (!WEBHOOK_SECRET || !header) return null;
  const parts = new Map(header.split(',').map((p) => p.trim().split('=') as [string, string]));
  const t = parts.get('t');
  const sigs = header.split(',').map((p) => p.trim()).filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!t || sigs.length === 0 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return null;
  const expected = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.`).update(payload).digest();
  const ok = sigs.some((s) => {
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!ok) return null;
  try { return JSON.parse(payload.toString('utf8')); } catch { return null; }
}
