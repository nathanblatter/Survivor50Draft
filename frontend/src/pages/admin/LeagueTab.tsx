import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { LeagueLogins, Team, TeamLogin } from '../../types';
import { useAdmin } from './AdminContext';

export default function LeagueTab() {
  const { season, league, leagues, refresh, flash, selectLeague } = useAdmin();
  const [teams, setTeams] = useState<Team[]>([]);
  const [newLeague, setNewLeague] = useState('');
  const [newCode, setNewCode] = useState('');
  const [teamName, setTeamName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editOwner, setEditOwner] = useState('');
  const [copied, setCopied] = useState(false);
  const [logins, setLogins] = useState<LeagueLogins | null>(null);
  const [phones, setPhones] = useState<Record<number, string>>({});
  const [lastText, setLastText] = useState<string | null>(null);
  const [working, setWorking] = useState<number | null>(null);

  const loadLogins = () => {
    if (!league) { setLogins(null); return; }
    api.getLeagueLogins(league.id).then(l => {
      setLogins(l);
      setPhones(Object.fromEntries(l.teams.map(t => [t.team_id, t.phone ?? ''])));
    }).catch(console.error);
  };
  useEffect(loadLogins, [league?.id, teams.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const savePhone = async (t: TeamLogin) => {
    const typed = (phones[t.team_id] ?? '').trim();
    if (typed === (t.phone ?? '')) return;
    try { await api.setTeamPhone(t.team_id, typed); loadLogins(); flash(typed ? `Number saved for ${t.owner_name}` : 'Number removed'); }
    catch (err: any) { flash(err.message, 'error'); }
  };

  /** Mint a fresh one-time link; with send, text it to the owner, otherwise copy it. */
  const invite = async (t: TeamLogin, send: boolean) => {
    if (send && !window.confirm(`Text ${t.owner_name} a sign-in link at ${t.phone}? It replaces any link you sent them before.`)) return;
    setWorking(t.team_id);
    try {
      const out = await api.inviteTeam(t.team_id, send);
      setLastText(out.text);
      if (send) {
        if (out.sent) flash(`Link texted to ${t.owner_name}`);
        else flash(`Not sent: ${out.send_error}. The link is below; copy it instead.`, 'error');
      } else {
        await navigator.clipboard.writeText(out.link).catch(() => undefined);
        flash(`Link for ${t.owner_name} copied. It works once and lasts 7 days.`);
      }
      loadLogins();
    } catch (err: any) { flash(err.message, 'error'); }
    finally { setWorking(null); }
  };

  const resetLogin = async (t: TeamLogin) => {
    if (!window.confirm(`Remove ${t.owner_name}'s passkey and sign them out? They will need a new link.`)) return;
    try { await api.resetTeamLogin(t.team_id); loadLogins(); loadTeams(); flash(`${t.owner_name}'s sign-in was reset`); }
    catch (err: any) { flash(err.message, 'error'); }
  };

  const loginStatus = (t: TeamLogin): { text: string; ok: boolean } => {
    if (t.claimed_at) return { text: `Signed in since ${new Date(t.claimed_at).toLocaleDateString()}`, ok: true };
    if (t.invite_open) return { text: `${t.invite_texted_at ? 'Link texted' : 'Link made'}, not used yet (expires ${new Date(t.invite_expires_at!).toLocaleDateString()})`, ok: false };
    if (t.invite_expires_at) return { text: 'Link expired or replaced', ok: false };
    return { text: 'No link yet', ok: false };
  };

  const loadTeams = () => { if (league) api.getLeagueTeams(league.id).then(setTeams).catch(console.error); else setTeams([]); };
  useEffect(loadTeams, [league?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const leagueUrl = season && league ? `${window.location.origin}/${season.show_slug}/${season.season_number}/leagues/${league.invite_code}` : '';

  const createLeague = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!season || !newLeague.trim()) return;
    try {
      const l = await api.createLeague(season.id, { name: newLeague.trim(), invite_code: newCode.trim() || undefined });
      await refresh();
      selectLeague(l.id);
      setNewLeague(''); setNewCode('');
      flash(`League "${l.name}" created`);
    } catch (err: any) { flash(err.message, 'error'); }
  };

  const createTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!league || !teamName.trim() || !ownerName.trim()) return;
    try {
      await api.createLeagueTeam(league.id, { name: teamName.trim(), owner_name: ownerName.trim() });
      setTeamName(''); setOwnerName('');
      loadTeams(); refresh();
      flash('Team added');
    } catch (err: any) { flash(err.message, 'error'); }
  };

  const saveTeam = async (id: number) => {
    try {
      await api.updateTeam(id, { name: editName, owner_name: editOwner });
      setEditing(null); loadTeams(); flash('Team updated');
    } catch (err: any) { flash(err.message, 'error'); }
  };

  const deleteTeam = async (t: Team) => {
    if (!window.confirm(`Delete ${t.name} and its draft picks?`)) return;
    try { await api.deleteTeam(t.id); loadTeams(); refresh(); flash('Team deleted'); } catch (err: any) { flash(err.message, 'error'); }
  };

  const renameLeague = async () => {
    if (!league) return;
    const name = window.prompt('League name', league.name);
    if (!name || name === league.name) return;
    try { await api.updateLeague(league.id, { name }); await refresh(); flash('League renamed'); } catch (err: any) { flash(err.message, 'error'); }
  };

  const deleteLeague = async () => {
    if (!league) return;
    if (!window.confirm(`Delete league "${league.name}" with its ${teams.length} teams and draft? Scoring events are season-wide and stay.`)) return;
    try { await api.deleteLeague(league.id); await refresh(); flash('League deleted'); } catch (err: any) { flash(err.message, 'error'); }
  };

  return (
    <div className="admin-tab-content">
      <div className="scoring-form">
        <h3>Leagues in {season?.show_name} {season?.season_number}</h3>
        <p className="summary-desc">Each league drafts its own teams from the same cast. Scoring is entered once per season and every league reads it.</p>
        <div className="admin-list">
          {leagues.map(l => (
            <div key={l.id} className={`admin-list-item ${league?.id === l.id ? 'selected' : ''}`} onClick={() => selectLeague(l.id)} style={{ cursor: 'pointer' }}>
              <strong>{l.name}</strong>
              <span className="badge">{l.team_count || 0} teams</span>
              <span className="text-muted">/{l.invite_code}</span>
            </div>
          ))}
          {leagues.length === 0 && <div className="empty-state">No leagues yet.</div>}
        </div>
        <form className="admin-form-row" style={{ marginTop: '1rem' }} onSubmit={createLeague}>
          <input className="form-input" placeholder="New league name" value={newLeague} onChange={e => setNewLeague(e.target.value)} />
          <input className="form-input" placeholder="Invite code (optional)" value={newCode} onChange={e => setNewCode(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={!newLeague.trim()}>Create league</button>
        </form>
      </div>

      {league && (
        <>
          <div className="scoring-form">
            <h3>{league.name}</h3>
            <div className="admin-league-actions">
              <button className="btn btn-secondary btn-small" onClick={() => navigator.clipboard.writeText(leagueUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}>
                {copied ? '✓ Copied' : '🔗 Copy invite link'}
              </button>
              {season && <Link className="btn btn-secondary btn-small" to={`/${season.show_slug}/${season.season_number}/leagues/${league.invite_code}/draft`}>Open draft room ↗</Link>}
              <button className="btn btn-secondary btn-small" onClick={renameLeague}>Rename</button>
              <button className="btn btn-danger btn-small" onClick={deleteLeague}>Delete league</button>
            </div>
            <p className="text-muted" style={{ marginTop: '0.75rem', fontSize: '0.85rem' }}>
              Draft order, roster size, pick clock, start/pause, and undo live in the draft room (you're the commissioner there).
            </p>
          </div>

          <form className="team-form" onSubmit={createTeam}>
            <h3>Add a team</h3>
            <div className="form-row-inline">
              <div className="form-group flex-1">
                <label>Team name</label>
                <input className="form-input" value={teamName} onChange={e => setTeamName(e.target.value)} placeholder="e.g. Blindside Brigade" />
              </div>
              <div className="form-group flex-1">
                <label>Manager</label>
                <input className="form-input" value={ownerName} onChange={e => setOwnerName(e.target.value)} placeholder="Who runs it" />
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={!teamName.trim() || !ownerName.trim()}>Add team</button>
            <p className="text-muted" style={{ marginTop: '0.75rem', fontSize: '0.85rem' }}>League members can also create their own team from the draft room.</p>
          </form>

          {logins && logins.teams.length > 0 && (
            <div className="scoring-form">
              <h3>Team sign-ins</h3>
              <p className="summary-desc">
                Text each owner a one-time link. They tap it, save a passkey with Face ID, and from then on the site knows them:
                only they can draft for their team, and their team is front and centre all season.
                {!logins.signin && ' Sign-in is not configured on this server.'}
                {logins.signin && !logins.texting && ' Texting is not set up on this server, so copy each link and send it yourself.'}
              </p>
              {logins.teams.map(t => {
                const status = loginStatus(t);
                return (
                  <div key={t.team_id} className="login-row">
                    <div className="login-who">
                      <strong>{t.owner_name}</strong>
                      <span className={`login-status ${status.ok ? 'ok' : ''}`}>{t.name} · {status.text}</span>
                    </div>
                    <input className="form-input" type="tel" inputMode="tel" autoComplete="off" placeholder="Mobile number" aria-label={`${t.owner_name}'s mobile number`}
                      value={phones[t.team_id] ?? ''} onChange={e => setPhones(p => ({ ...p, [t.team_id]: e.target.value }))}
                      onBlur={() => savePhone(t)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                    <div className="login-actions">
                      <button className="btn btn-primary btn-small" disabled={!logins.signin || !logins.texting || !t.phone || working === t.team_id} onClick={() => invite(t, true)}
                        title={!t.phone ? 'Add a mobile number first' : undefined}>
                        {t.claimed_at || t.invite_open ? 'Text a new link' : 'Text link'}
                      </button>
                      <button className="btn btn-secondary btn-small" disabled={!logins.signin || working === t.team_id} onClick={() => invite(t, false)}>Copy link</button>
                      {(t.claimed_at || t.invite_expires_at) && <button className="btn btn-danger btn-small" onClick={() => resetLogin(t)}>Reset</button>}
                    </div>
                  </div>
                );
              })}
              {lastText && <p className="login-preview"><strong>Last message:</strong> {lastText}</p>}
            </div>
          )}

          <div className="existing-teams">
            <h3>Teams ({teams.length})</h3>
            {teams.map(team => (
              <div key={team.id} className="admin-team-card">
                {editing === team.id ? (
                  <>
                    <div className="admin-team-edit">
                      <input className="form-input" value={editName} onChange={e => setEditName(e.target.value)} autoFocus />
                      <input className="form-input" value={editOwner} onChange={e => setEditOwner(e.target.value)} />
                    </div>
                    <div className="admin-team-actions">
                      <button onClick={() => saveTeam(team.id)} className="btn btn-primary btn-small">Save</button>
                      <button onClick={() => setEditing(null)} className="btn btn-secondary btn-small">Cancel</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="admin-team-info">
                      <strong>{team.name}</strong>
                      <span className="team-meta">{team.owner_name}{team.draft_order ? ` · drafts ${team.draft_order}${['st', 'nd', 'rd'][team.draft_order - 1] || 'th'}` : ''}</span>
                      <span className="team-meta">{team.players?.length || 0} players · {team.total_score.toFixed(1)} pts</span>
                    </div>
                    <div className="admin-team-actions">
                      <button onClick={() => { setEditing(team.id); setEditName(team.name); setEditOwner(team.owner_name); }} className="btn btn-secondary btn-small">Edit</button>
                      <button onClick={() => deleteTeam(team)} className="btn btn-danger btn-small">Delete</button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
