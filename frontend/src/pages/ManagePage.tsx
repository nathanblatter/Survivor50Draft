import { useCallback, useState } from 'react';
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
        <LeagueManager
          league={league}
          leagueBase={leagueBase}
          flash={flash}
          onChanged={refresh}
          onDeleted={() => { refreshMe(); navigate(isAdmin ? '/admin' : '/me'); }}
          canClaimForSelf={!isAdmin}
        />
      </div>
    </div>
  );
}
