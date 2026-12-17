import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { DraftState, Team } from '../types';
import { Link, useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import LeagueManager from '../components/LeagueManager';

/** A league's own commissioner page: teams, sign-ins and the invite link. Scoring stays with the site owner. */
export default function ManagePage() {
  const { league, leagueBase, refresh } = useAppContext();
  const { runsLeague, isAdmin, loading, refreshMe } = useAuth();
  const navigate = useNavigate();
  const [message, setMessage] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const flash = useCallback((text: string, kind: 'success' | 'error' = 'success') => {
    setMessage({ text, kind });
    setTimeout(() => setMessage(null), kind === 'error' ? 6000 : 4000);
  }, []);

  const [teams, setTeams] = useState<Team[]>([]);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [tick, setTick] = useState(0);
  const leagueId = league?.id;
  const mine = runsLeague(leagueId);
  useEffect(() => {
    if (!leagueId || !mine) return;
    api.getLeagueTeams(leagueId).then(setTeams).catch(() => undefined);
    api.getLeagueDraftState(leagueId).then(setDraft).catch(() => undefined);
  }, [leagueId, mine, tick]);

  if (!league || loading) return <div className="loading">Loading...</div>;
  if (!runsLeague(league.id)) {
    return (
      <div className="hof-page">
        <div className="empty-state">
          Only this league's commissioner{league.commissioner_name ? `, ${league.commissioner_name},` : ''} can manage it. <Link to="/login">Sign in</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-page">
      <div className="admin-header compact">
        <h1 className="admin-title">Manage</h1>
        <p className="admin-subtitle">{league.name}</p>
      </div>
      {message && <div className={`toast ${message.kind}`}>{message.text}</div>}
      <div className="admin-tab-content">
        {(() => {
          const drafting = teams.filter(t => !t.takes_leftovers);
          const steps = [
            { done: drafting.length >= 2, title: 'Add your teams', hint: 'One per person or household, below. People can also add their own from the draft room.' },
            { done: drafting.length >= 2 && drafting.every(t => t.claimed), title: 'Get everyone signed in', hint: 'Under Team sign-ins, send each owner their one-time link. Take your own team with "This is me".' },
            { done: Boolean(draft?.order_set), title: 'Set the draft order and roster size', hint: 'In the draft room, as commissioner.', to: `${leagueBase}/draft` },
            { done: Boolean(draft?.is_active || draft?.is_complete || (draft?.current_pick ?? 1) > 1), title: 'Start the draft', hint: 'Pick a time, get everyone in the draft room, press Start.', to: `${leagueBase}/draft` },
          ];
          if (steps.every(s => s.done)) return null;
          const next = steps.findIndex(s => !s.done);
          return (
            <div className="scoring-form setup-list">
              <h3>Getting started</h3>
              <ol>
                {steps.map((s, i) => (
                  <li key={s.title} className={s.done ? 'done' : i === next ? 'next' : ''}>
                    <span className="setup-dot">{s.done ? '✓' : i + 1}</span>
                    <div>
                      <strong>{s.title}</strong>
                      {!s.done && <span>{s.hint} {s.to && <Link to={s.to}>Open the draft room &rarr;</Link>}</span>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          );
        })()}
        <LeagueManager
          league={league}
          leagueBase={leagueBase}
          flash={flash}
          onChanged={() => { refresh(); setTick(t => t + 1); }}
          onDeleted={() => { refreshMe(); navigate(isAdmin ? '/admin' : '/me'); }}
        />
      </div>
    </div>
  );
}
