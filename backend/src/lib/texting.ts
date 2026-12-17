/**
 * Texts go out through the calling agent's number (Nathan's Twilio line): POST /api/texts on its
 * Tailscale-only door. Nothing here retries; a text either went or the caller is told why not.
 */

const BASE = (process.env.CALLING_AGENT_URL ?? '').replace(/\/+$/, '');

export const textingEnabled = (): boolean => Boolean(BASE);

/** +1XXXXXXXXXX for a US number typed any usual way, or null. The calling agent applies the full rules. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (/[A-Za-z]/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return digits.length === 10 ? `+1${digits}` : null;
}

export async function sendText(to: string, body: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!BASE) return { ok: false, error: 'Texting is not configured on this server (CALLING_AGENT_URL).' };
  try {
    const resp = await fetch(`${BASE}/api/texts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Calling-Agent': 'survivor-draft' },
      body: JSON.stringify({ to, body, source: 'survivor-draft' }),
      signal: AbortSignal.timeout(15_000),
    });
    if (resp.ok) return { ok: true };
    const data = (await resp.json().catch(() => ({}))) as { error?: unknown };
    return { ok: false, error: typeof data.error === 'string' ? data.error : `The texting service answered ${resp.status}.` };
  } catch {
    return { ok: false, error: 'The texting service could not be reached.' };
  }
}
