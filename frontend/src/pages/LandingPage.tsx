import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { Featured, Season } from '../types';
import { money } from './StartPage';
import { REFUND_DAYS, SUPPORT_PHONE, SUPPORT_TEL } from '../support';

/** A made-up league, so a visitor sees what a week looks like before buying. */
const SAMPLE = [
  { team: 'Blindside Brigade', owner: 'Maya', pts: 212.5, mood: '🔥' },
  { team: 'Idol Hands', owner: 'Dev', pts: 198.0, mood: '😎' },
  { team: 'The Tribe Has Spoken', owner: 'Priya', pts: 171.5, mood: '😬' },
  { team: 'Snuffed Torches', owner: 'Jon', pts: 124.0, mood: '💀' },
];

const STEPS = [
  { n: '1', title: 'Start your league', body: 'Pick the show and season, name your league, pay once. It takes about a minute.' },
  { n: '2', title: 'Invite your people', body: 'Send each person their link. They sign in with Face ID or a fingerprint: no passwords, no app to install.' },
  { n: '3', title: 'Draft, then watch', body: 'Run a live snake draft of the cast. After every episode the points are posted and the standings move.' },
];

const FEATURES = [
  { icon: '🎯', title: 'A real draft room', body: 'Snake order, a pick clock, live updates on every phone. The commissioner can pause, undo, or pick for someone who is running late.' },
  { icon: '📺', title: 'Scoring is done for you', body: 'Every vote, idol, challenge win and blindside is scored for the whole season. Nobody keeps a spreadsheet.' },
  { icon: '🔑', title: 'No passwords', body: 'Everyone signs in with the passkey on their own phone. One account covers every league they are in.' },
  { icon: '📈', title: 'A reason to text the group', body: 'Standings, a week-by-week race chart, and a mood for every team after each episode.' },
  { icon: '👑', title: 'A season that is remembered', body: 'When the finale airs, your league gets a full recap and its champion goes on the wall.' },
  { icon: '🤝', title: 'Run it your way', body: 'Any number of teams, co-commissioners, and a spare team to take the cast nobody drafted.' },
];

const FAQ = [
  { q: 'Do the people I invite pay anything?', a: 'No. The commissioner pays once for the league. Everyone else joins free.' },
  { q: 'Do I have to score the episodes?', a: 'No. Scores for the whole season are entered centrally after each episode, and every league reads them.' },
  { q: 'What do my friends need?', a: 'A phone or computer with a browser. They tap the link you send, save a passkey with Face ID or a fingerprint, and they are in.' },
  { q: 'The season already started. Is it too late?', a: 'No. Points are counted for the whole season, so a late draft still works. Most leagues draft before the premiere so nobody knows who goes home first.' },
  { q: 'Can two of us run the league?', a: 'Yes. The person who starts it can make anyone in the league a co-commissioner.' },
  { q: 'What if I change my mind?', a: `Refund yourself in full from your league's Manage page any time in the first ${REFUND_DAYS} days, as long as the draft has not started. After that, call or text ${SUPPORT_PHONE}.` },
  { q: 'Who do I contact with a problem?', a: `Call or text ${SUPPORT_PHONE}. A real person answers.` },
];

/** The front door: what this is, how it works, and a way to start a league. */
export default function LandingPage() {
  const { me } = useAuth();
  const [price, setPrice] = useState<{ enabled: boolean; price_cents: number } | null>(null);
  const [featured, setFeatured] = useState<Featured | null>(null);
  const [open, setOpen] = useState<Season[]>([]);

  useEffect(() => {
    api.checkout.config().then(setPrice).catch(() => setPrice({ enabled: false, price_cents: 0 }));
    api.getFeatured('survivor').then(setFeatured).catch(() => {});
    api.getShows()
      .then(shows => Promise.all(shows.map(s => api.getSeasons(s.slug))))
      .then(lists => setOpen(lists.flat().filter(s => !s.is_complete)))
      .catch(() => {});
  }, []);

  const free = Boolean(me?.person.can_commission);
  const cta = free
    ? { to: '/me', label: 'Start a league' }
    : price?.enabled
      ? { to: '/start', label: `Start your league · ${money(price.price_cents)}` }
      : { to: '/start', label: 'Start your league' };
  const priceLine = price?.enabled ? `${money(price.price_cents)} once per league. Everyone you invite plays free.` : 'New leagues open soon.';
  const max = SAMPLE[0].pts;

  return (
    <div className="lp">
      {me && (
        <Link to="/me" className="lp-welcome">
          <span>Welcome back, {me.person.name.split(' ')[0]}</span>
          <strong>Your teams and leagues &rarr;</strong>
        </Link>
      )}

      <section className="lp-hero">
        <div className="lp-hero-copy">
          <p className="lp-eyebrow">Fantasy leagues for Survivor and The Traitors</p>
          <h1>Draft the cast.<br />Outscore your friends.</h1>
          <p className="lp-lede">
            A private fantasy league for your watch party. Everyone drafts players from the cast, the points land after every episode,
            and the group chat takes it from there.
          </p>
          <div className="lp-actions">
            <Link to={cta.to} className="btn btn-primary lp-cta">{cta.label}</Link>
            <a href="#how" className="btn btn-secondary">How it works</a>
          </div>
          <p className="lp-fine">{priceLine}{!me && <> Already in a league? <Link to="/login">Sign in</Link>.</>}</p>
        </div>

        <div className="lp-demo" aria-label="Example league standings">
          <div className="lp-demo-head">
            <span>After episode 7</span>
            <span className="lp-demo-tag">Example league</span>
          </div>
          {SAMPLE.map((t, i) => (
            <div key={t.team} className="lp-demo-row">
              <span className="lp-demo-rank">{i === 0 ? '👑' : `#${i + 1}`}</span>
              <div className="lp-demo-team">
                <strong>{t.mood} {t.team}</strong>
                <span>{t.owner}</span>
                <i style={{ width: `${Math.round((t.pts / max) * 100)}%` }} />
              </div>
              <span className="lp-demo-pts">{t.pts.toFixed(1)}</span>
            </div>
          ))}
          <div className="lp-demo-feed">
            <span>+12</span> Maya's pick found an idol &nbsp;·&nbsp; <span>+8</span> Dev's pick won immunity &nbsp;·&nbsp; <span className="neg">out</span> Jon lost his last player
          </div>
        </div>
      </section>

      <section className="lp-section" id="how">
        <h2>How it works</h2>
        <div className="lp-steps">
          {STEPS.map(s => (
            <div key={s.n} className="lp-step">
              <span className="lp-step-n">{s.n}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-section">
        <h2>Everything a league needs</h2>
        <div className="lp-features">
          {FEATURES.map(f => (
            <div key={f.title} className="lp-feature">
              <span className="lp-feature-icon">{f.icon}</span>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      {open.length > 0 && (
        <section className="lp-section">
          <h2>Drafting now</h2>
          <div className="lp-shows">
            {open.map(s => (
              <Link key={s.id} to={`/${s.show_slug}/${s.season_number}`} className={`lp-show lp-show-${s.show_slug}`}>
                <span className="lp-show-name">{s.show_name}</span>
                <span className="lp-show-num">{s.season_number}</span>
                <span className="lp-show-meta">{s.name || 'New season'} · see the cast &rarr;</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="lp-section lp-pricing">
        <div className="lp-price-card">
          <p className="lp-eyebrow">One price</p>
          <div className="lp-price">{price?.enabled ? money(price.price_cents) : 'Soon'}<span>{price?.enabled ? ' once per league' : ''}</span></div>
          <ul>
            <li>The whole season, from draft night to the finale</li>
            <li>Everyone you invite plays free</li>
            <li>Every episode scored for you</li>
            <li>Co-commissioners, any number of teams</li>
            <li>A season recap and a place in the Hall of Fame</li>
          </ul>
          <Link to={cta.to} className="btn btn-primary btn-full lp-cta">{cta.label}</Link>
        </div>
        <div className="lp-faq">
          <h2>Questions</h2>
          {FAQ.map(f => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {featured && (
        <p className="lp-peek">Want to look around first? <Link to={`/${featured.show_slug}/${featured.season_number}`}>Browse {featured.show_name} {featured.season_number} &rarr;</Link></p>
      )}
      <p className="lp-disclaimer">Questions? Call or text <a href={`tel:${SUPPORT_TEL}`}>{SUPPORT_PHONE}</a>. An unofficial, fan-made game. Not affiliated with or endorsed by the networks or producers of Survivor or The Traitors.</p>
    </div>
  );
}
