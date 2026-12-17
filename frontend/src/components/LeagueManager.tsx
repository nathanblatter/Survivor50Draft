import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { League, LeagueLogins, SignInStatus, Team, TeamLogin } from '../types';

/** How far along someone's sign-in is, in words. */
export function signInStatus(p: SignInStatus): { text: string; ok: boolean } {
  if (p.claimed_at) return { text: 'Has an account', ok: true };
  if (p.invite_open) return { text: `${p.invite_texted_at ? 'Link texted' : 'Link made'}, not used yet (expires ${new Date(p.invite_expires_at!).toLocaleDateString()})`, ok: false };
  if (p.invite_expires_at) return { text: 'Link expired or replaced', ok: false };
  return { text: p.person_id ? 'No link yet' : 'No number yet', ok: false };
}

interface Props {
  league: League;
  /** URL of the league, without the origin. */
  leagueBase: string;
  flash: (text: string, kind?: 'success' | 'error') => void;
  /** Teams or the league itself changed. */
  onChanged: () => void;
  onDeleted: () => void;
  /** The site owner sees who runs the league and can hand it to a commissioner. */
  commissioners?: { id: number; name: string }[];
}

/**
 * Everything a league's commissioner does outside the draft room: the invite link, teams,
 * and who owns each team. Used by the site owner in Admin and by a league's own commissioner
 * on its Manage page; the server decides who is allowed.
 */
export default function LeagueManager({ league, leagueBase, flash, onChanged, onDeleted, commissioners }: Props) {
  const [teams, setTeams] = useState<Team[]>([]);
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

  const load = () => {
    api.getLeagueTeams(league.id).then(setTeams).catch(console.error);
    api.getLeagueLogins(league.id).then(l => {
      setLogins(l);
      setPhones(Object.fromEntries(l.teams.map(t => [t.team_id, t.phone ?? ''])));
    }).catch(console.error);
  };
  useEffect(() => { setLastText(null); load(); }, [league.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (work: () => Promise<unknown>, done?: string) => {
    try { await work(); load(); onChanged(); if (done) flash(done); }
    catch (err: any) { flash(err.message, 'error'); }
  };

  const createTeam = (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamName.trim() || !ownerName.trim()) return;
    run(async () => {
      await api.createLeagueTeam(league.id, { name: teamName.trim(), owner_name: ownerName.trim() });
      setTeamName(''); setOwnerName('');
    }, 'Team added');
  };

  const saveTeam = (id: number) => run(async () => { await api.updateTeam(id, { name: editName, owner_name: editOwner }); setEditing(null); }, 'Team updated');

  const deleteTeam = (t: Team) => {
    if (window.confirm(`Delete ${t.name} and its draft picks?`)) run(() => api.deleteTeam(t.id), 'Team deleted');
  };

  const renameLeague = () => {
    const name = window.prompt('League name', league.name);
    if (name && name !== league.name) run(() => api.updateLeague(league.id, { name }), 'League renamed');
  };

  const deleteLeague = async () => {
    if (!window.confirm(`Delete league "${league.name}" with its ${teams.length} teams and draft? Scoring events are season-wide and stay.`)) return;
    try { await api.deleteLeague(league.id); flash('League deleted'); onDeleted(); } catch (err: any) { flash(err.message, 'error'); }
  };

  const handOver = (value: string) => {
    const id = value === '' ? null : parseInt(value);
    const who = id === null ? 'you' : commissioners?.find(c => c.id === id)?.name;
    run(() => api.updateLeague(league.id, { commissioner_id: id }), `${league.name} is now run by ${who}`);
  };

  const savePhone = async (t: TeamLogin) => {
    const typed = (phones[t.team_id] ?? '').trim();
    if (typed === (t.phone ?? '')) return;
    try {
      const out = await api.setTeamPhone(t.team_id, typed);
      load();
      if (!typed) flash('Number removed');
      else if (out.known_as) flash(`That is ${out.known_as}'s number${out.claimed ? ', who already has an account' : ''}: ${t.name} is theirs now, no second sign-in needed.`);
      else flash(`Number saved for ${t.owner_name}`);
    } catch (err: any) { flash(err.message, 'error'); }
  };

  /** Get the owner in: a one-time link if they have no passkey yet, otherwise a heads-up text. */
  const invite = async (t: TeamLogin, send: boolean) => {
    const what = t.claimed_at ? 'a heads-up that this team is on their account' : 'a sign-in link (it replaces any link sent before)';
    if (send && !window.confirm(`Text ${t.owner_name} ${what} at ${t.phone}?`)) return;
    setWorking(t.team_id);
    try {
      const out = await api.inviteTeam(t.team_id, send);
      setLastText(out.text);
      if (send) {
        if (out.sent) flash(`Texted ${t.owner_name}`);
        else flash(`Not sent: ${out.send_error}.${out.link ? ' The link is below; copy it instead.' : ''}`, 'error');
      } else if (out.link) {
        await navigator.clipboard.writeText(out.link).catch(() => undefined);
        flash(`Link for ${t.owner_name} copied. It works once and lasts 7 days.`);
      }
      load();
    } catch (err: any) { flash(err.message, 'error'); }
    finally { setWorking(null); }
  };

  const resetLogin = (t: TeamLogin) => {
    if (!window.confirm(`Remove ${t.owner_name}'s passkey and sign them out everywhere? They will need a new link.`)) return;
    run(() => api.resetTeamLogin(t.team_id), `${t.owner_name}'s sign-in was reset`);
  };

  const fullUrl = window.location.origin + leagueBase;

  return (
    <>
      <div className="scoring-form">
        <h3>{league.name}</h3>
        <div className="admin-league-actions">
          <button className="btn btn-secondary btn-small" onClick={() => navigator.clipboard.writeText(fullUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}>
            {copied ? '✓ Copied' : '🔗 Copy invite link'}
          </button>
          <Link className="btn btn-secondary btn-small" to={`${leagueBase}/draft`}>Open draft room ↗</Link>
          <button className="btn btn-secondary btn-small" onClick={renameLeague}>Rename</button>
          <button className="btn btn-danger btn-small" onClick={deleteLeague}>Delete league</button>
        </div>
        {commissioners && (
          <label className="league-runner">
            <span>Run by</span>
            <select className="form-select" value={league.commissioner_id ?? ''} onChange={e => handOver(e.target.value)}>
              <option value="">You</option>
              {commissioners.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <p className="text-muted" style={{ marginTop: '0.75rem', fontSize: '0.85rem' }}>
          Draft order, roster size, pick clock, start/pause, and undo live in the draft room (you're the commissioner there).
          Episode scoring is entered once for the whole season and every league reads it.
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
            Add each owner's mobile number and text them. Someone new gets a one-time link to save a passkey with Face ID;
            someone who already has an account (from another league here) just gets this team added to it.
            From then on only they can draft for their team. A couple or friends running the league together? Make the other one a co-commissioner.
            {!logins.signin && ' Sign-in is not configured on this server.'}
            {logins.signin && !logins.texting && ' Texting is not set up on this server, so copy each link and send it yourself.'}
          </p>
          {logins.teams.map(t => {
            const status = signInStatus(t);
            return (
              <div key={t.team_id} className="login-row">
                <div className="login-who">
                  <strong>{t.owner_name}{t.is_me ? ' (you)' : ''}</strong>
                  <span className={`login-status ${status.ok ? 'ok' : ''}`}>{t.name} · {t.is_me ? 'On your account' : status.text}{t.is_host ? ' · commissioner' : t.is_cohost ? ' · co-commissioner' : ''}</span>
                </div>
                {t.is_me ? <span /> : (
                  <input className="form-input" type="tel" inputMode="tel" autoComplete="off" placeholder="Mobile number" aria-label={`${t.owner_name}'s mobile number`}
                    value={phones[t.team_id] ?? ''} onChange={e => setPhones(p => ({ ...p, [t.team_id]: e.target.value }))}
                    onBlur={() => savePhone(t)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                )}
                <div className="login-actions">
                  {!t.is_me && (
                    <button className="btn btn-primary btn-small" disabled={!logins.signin || !logins.texting || !t.phone || working === t.team_id} onClick={() => invite(t, true)}
                      title={!t.phone ? 'Add a mobile number first' : undefined}>
                      {t.claimed_at ? 'Text a heads-up' : t.invite_open ? 'Text a new link' : 'Text link'}
                    </button>
                  )}
                  {!t.is_me && !t.claimed_at && <button className="btn btn-secondary btn-small" disabled={!logins.signin || working === t.team_id} onClick={() => invite(t, false)}>Copy link</button>}
                  {!t.is_me && !t.person_id && !logins.teams.some(x => x.is_me) && <button className="btn btn-secondary btn-small" onClick={() => run(() => api.claimTeamAsMine(t.team_id), `${t.name} is your team`)}>This is me</button>}
                  {logins.can_cohost && t.person_id && !t.is_host && !(t.is_me && !t.is_cohost) && (
                    <button className="btn btn-secondary btn-small" title="Co-commissioners can manage this league's teams, sign-ins and draft"
                      onClick={() => run(() => api.setTeamCohost(t.team_id, !t.is_cohost), t.is_cohost ? `${t.owner_name} no longer co-runs this league` : `${t.owner_name} now co-runs this league`)}>
                      {t.is_cohost ? 'Remove co-commissioner' : 'Make co-commissioner'}
                    </button>
                  )}
                  {!t.is_me && (t.claimed_at || t.invite_expires_at) && <button className="btn btn-danger btn-small" onClick={() => resetLogin(t)}>Reset</button>}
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
  );
}
