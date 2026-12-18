import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { REFUND_DAYS, SUPPORT_PHONE, SUPPORT_TEL } from '../support';
import { useAuth } from '../context/AuthContext';
import { Season } from '../types';

export const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const steps = ['Your league', 'Pay once', 'Set it up'];
  return (
    <ol className="start-steps" aria-label="Progress">
      {steps.map((label, i) => (
        <li key={label} className={i + 1 < at ? 'done' : i + 1 === at ? 'current' : ''} aria-current={i + 1 === at ? 'step' : undefined}>
          <span className="start-step-dot">{i + 1 < at ? '✓' : i + 1}</span>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** Step 1 and 2 of starting a league: name it, pick the season, then pay through Stripe Checkout. */
export default function StartPage() {
  const { me, isAdmin, loading } = useAuth();
  const navigate = useNavigate();
  const [config, setConfig] = useState<{ enabled: boolean; price_cents: number } | null>(null);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonId, setSeasonId] = useState(0);
  const [name, setName] = useState('');
  const [leagueName, setLeagueName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The site owner and invited commissioners start leagues for free from their own page.
  const free = isAdmin || Boolean(me?.person.can_commission);
  useEffect(() => { if (!loading && free) navigate('/me', { replace: true }); }, [loading, free, navigate]);

  useEffect(() => {
    api.checkout.config().then(setConfig).catch(() => setConfig({ enabled: false, price_cents: 0 }));
    api.getShows()
      .then(shows => Promise.all(shows.map(s => api.getSeasons(s.slug))))
      .then(lists => {
        const open = lists.flat().filter(s => !s.is_complete);
        setSeasons(open);
        setSeasonId(open[0]?.id || 0);
      })
      .catch(console.error);
  }, []);

  if (loading || !config) return <div className="loading">Loading...</div>;

  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { url } = await api.checkout.start({ name: name.trim(), league_name: leagueName.trim(), season_id: seasonId });
      window.location.assign(url);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  const ready = Boolean(seasonId && leagueName.trim() && (me || name.trim()));

  return (
    <div className="start-page">
      <Steps at={1} />
      <h1 className="start-title">Start your league</h1>
      {!config.enabled ? (
        <div className="start-card">
          <p>New leagues are not open for purchase yet. Check back soon.</p>
          <Link to="/" className="btn btn-secondary">Back</Link>
        </div>
      ) : seasons.length === 0 ? (
        <div className="start-card"><p>No season is open for drafting right now. Check back when the next cast is announced.</p></div>
      ) : (
        <form className="start-card" onSubmit={pay}>
          {me ? (
            <p className="start-note">Signed in as <strong>{me.person.name}</strong>. The new league goes on your account.</p>
          ) : (
            <label className="start-field">
              <span>Your name</span>
              <input className="form-input" value={name} onChange={e => setName(e.target.value)} maxLength={60} autoComplete="name" placeholder="What your league knows you as" />
            </label>
          )}
          <label className="start-field">
            <span>Which season?</span>
            <select className="form-select" value={seasonId} onChange={e => setSeasonId(parseInt(e.target.value))}>
              {seasons.map(s => <option key={s.id} value={s.id}>{s.show_name} {s.season_number}{s.name ? ` · ${s.name}` : ''}</option>)}
            </select>
          </label>
          <label className="start-field">
            <span>League name</span>
            <input className="form-input" value={leagueName} onChange={e => setLeagueName(e.target.value)} maxLength={100} placeholder="e.g. The In-Laws" />
          </label>
          <div className="start-total">
            <span>One league, whole season. Everyone you invite plays free.</span>
            <strong>{money(config.price_cents)}</strong>
          </div>
          <button type="submit" className="btn btn-primary btn-full" disabled={!ready || busy}>
            {busy ? 'Opening secure checkout...' : `Continue to payment · ${money(config.price_cents)}`}
          </button>
          <p className="start-fine">Payment is handled by Stripe. This site never sees your card. Changed your mind? Refund yourself in full from your league's Manage page within {REFUND_DAYS} days, before the draft starts. Questions: <a href={`tel:${SUPPORT_TEL}`}>{SUPPORT_PHONE}</a>.{!me && <> Already in a league here? <Link to="/login">Sign in first</Link> so the new league joins your account.</>}</p>
          {error && <div className="form-error">{error}</div>}
        </form>
      )}
    </div>
  );
}

/** Step 3: back from Stripe. Confirms the payment, then hands a new buyer to passkey setup. */
export function StartDonePage() {
  const [params] = useSearchParams();
  const sessionId = params.get('session_id') || '';
  const { me, refreshMe } = useAuth();
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.checkout.complete>> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!sessionId) { setError('This page needs the link Stripe sent you back with.'); return; }
    api.checkout.complete(sessionId).then(r => { setResult(r); refreshMe(); }).catch((err: any) => setError(err.message));
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="start-page">
      <Steps at={3} />
      {error ? (
        <>
          <h1 className="start-title">Almost there</h1>
          <div className="start-card">
            <p>{error}</p>
            <button className="btn btn-secondary" onClick={() => window.location.reload()}>Try again</button>
          </div>
        </>
      ) : !result ? (
        <div className="loading">Confirming your payment...</div>
      ) : (
        <>
          <h1 className="start-title">{result.league_name} is yours</h1>
          <div className="start-card">
            {result.needs_passkey && result.link ? (
              <>
                <p>Payment received. One last thing: save a passkey so this league is tied to you. It takes a few seconds and there is no password to remember.</p>
                <a className="btn btn-primary btn-full" href={result.link}>Set up sign-in with Face ID</a>
                <p className="start-fine">Do this on the phone or computer you will run the league from. You can come back to this page if you get interrupted.</p>
              </>
            ) : me ? (
              <>
                <p>Payment received and your league is ready. Next: add your teams and invite everyone.</p>
                <Link className="btn btn-primary btn-full" to={`${result.league_path}/manage`}>Set up {result.league_name}</Link>
              </>
            ) : (
              <>
                <p>Your league is ready and waiting on your account.</p>
                <Link className="btn btn-primary btn-full" to="/login">Sign in to set it up</Link>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
