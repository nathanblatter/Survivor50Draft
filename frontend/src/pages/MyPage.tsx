import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { leaguePath, useAuth } from '../context/AuthContext';
import { Season } from '../types';

/** The signed-in person's own page: every team they own, every league they run, and starting a new one. */
export default function MyPage() {
  const { me, loading, refreshMe } = useAuth();
  const navigate = useNavigate();
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonId, setSeasonId] = useState(0);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (!loading && !me) navigate('/login', { replace: true }); }, [loading, me, navigate]);

  const canCommission = Boolean(me?.person.can_commission);
  useEffect(() => {
    if (!canCommission) return;
    api.getShows()
      .then(shows => Promise.all(shows.map(s => api.getSeasons(s.slug))))
      .then(lists => {
        const open = lists.flat().filter(s => !s.is_complete);
        setSeasons(open);
        setSeasonId(prev => prev || open[0]?.id || 0);
      })
      .catch(console.error);
  }, [canCommission]);

  if (loading || !me) return <div className="loading">Loading...</div>;

  const createLeague = async (e: React.FormEvent) => {
    e.preventDefault();
    const season = seasons.find(s => s.id === seasonId);
    if (!season || !name.trim()) return;
    setCreating(true);
    setError('');
    try {
      const league = await api.createLeague(season.id, { name: name.trim() });
      await refreshMe();
      navigate(`/${season.show_slug}/${season.season_number}/leagues/${league.invite_code}/manage`);
    } catch (err: any) {
      setError(err.message);
      setCreating(false);
    }
  };

  return (
    <div className="hof-page my-page">
      <div className="section-header">
        <h1 className="section-title">{me.person.name}</h1>
      </div>

      <section className="section">
        <h2 className="section-title">Your teams</h2>
        {me.teams.length === 0 && <div className="empty-state">No teams yet. When a commissioner adds you to a league, your team shows up here.</div>}
        {me.teams.map(t => (
          <Link key={t.id} to={leaguePath(t.league)} className="my-team-card">
            <div className="my-team-head">
              <span className="my-team-label">{t.league.show_name} {t.league.season_number}</span>
              <strong>{t.name}</strong>
            </div>
            <div className="my-team-stats"><span>{t.league.name}{t.league.season_complete ? ' · finished' : ''} &rarr;</span></div>
          </Link>
        ))}
      </section>

      {me.leagues.length === 0 && !canCommission && (
        <section className="section"><Link to="/start" className="btn btn-secondary">Start a league of your own</Link></section>
      )}

      {(me.leagues.length > 0 || canCommission) && (
        <section className="section">
          <h2 className="section-title">Leagues you run</h2>
          {me.leagues.length === 0 && <div className="empty-state">None yet. Start one below.</div>}
          {me.leagues.map(l => (
            <Link key={l.id} to={`${leaguePath(l)}/manage`} className="my-team-card">
              <div className="my-team-head">
                <span className="my-team-label">{l.show_name} {l.season_number} · commissioner</span>
                <strong>{l.name}</strong>
              </div>
              <div className="my-team-stats"><span>Manage teams and sign-ins &rarr;</span></div>
            </Link>
          ))}
          {!canCommission && <Link to="/start" className="btn btn-secondary">Start another league</Link>}
          {canCommission && (
            <form className="create-league-form" onSubmit={createLeague}>
              <h3>Start a league</h3>
              <p className="summary-desc">Your league drafts from the same cast and uses the same episode scores as every other league in that season. You run its teams and its draft.</p>
              <div className="form-row">
                <select className="form-select" value={seasonId} onChange={e => setSeasonId(parseInt(e.target.value))} aria-label="Season">
                  {seasons.length === 0 && <option value={0}>No open seasons</option>}
                  {seasons.map(s => <option key={s.id} value={s.id}>{s.show_name} {s.season_number}</option>)}
                </select>
                <input type="text" className="form-input" placeholder="League name (e.g. The In-Laws)" value={name} onChange={e => setName(e.target.value)} />
                <button type="submit" className="btn btn-primary" disabled={creating || !name.trim() || !seasonId}>{creating ? 'Creating...' : 'Create league'}</button>
              </div>
              {error && <div className="form-error">{error}</div>}
            </form>
          )}
        </section>
      )}
    </div>
  );
}
