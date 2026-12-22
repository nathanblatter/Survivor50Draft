import type { Request, Response } from 'express';
import pool from '../db';

// How long a health request waits for Postgres before answering "unavailable".
const DB_TIMEOUT_MS = 2000;

// pg gives up on this one query after the timeout (a per-query option that
// @types/pg does not list), and the pool then throws that connection away
// instead of handing a dead one to the next request.
const PROBE = { text: 'SELECT 1', query_timeout: DB_TIMEOUT_MS };

// One probe at a time on the app's own pool. Health requests that arrive while a
// probe is still out share it, so a hung database costs one waiting query, not
// one per request (Docker asks every 10 seconds, natebot every 5 minutes, and
// the route is public).
let probe: Promise<void> | null = null;
let lastOk: boolean | null = null;

function probeDb(): Promise<void> {
  if (!probe) {
    const p = pool.query(PROBE).then(() => undefined);
    probe = p;
    const clear = () => { if (probe === p) probe = null; };
    p.then(clear, clear);
  }
  return probe;
}

// The outer timer covers what the query timeout cannot: waiting for a free or new
// connection, which the pool does not bound.
function dbAnswers(): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), DB_TIMEOUT_MS);
    probeDb().then(
      () => { clearTimeout(timer); resolve(true); },
      () => { clearTimeout(timer); resolve(false); },
    );
  });
}

// 200 only when Postgres answers a trivial query; 503 otherwise. The body never
// carries the error: this route is public, and pg errors can name the host.
export async function healthHandler(_req: Request, res: Response) {
  const ok = await dbAnswers();
  if (ok !== lastOk) {
    if (!ok) console.error('health: database is not answering');
    else if (lastOk === false) console.log('health: database is answering again');
    lastOk = ok;
  }
  res.set('Cache-Control', 'no-store');
  res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'unavailable' });
}
