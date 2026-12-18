import { useEffect, useState } from 'react';
import { api } from '../../api';
import { People, PersonRow, Purchases } from '../../types';
import { useAdmin } from './AdminContext';
import LeagueManager, { signInStatus } from '../../components/LeagueManager';

export default function LeagueTab() {
  const { season, league, leagues, refresh, flash, selectLeague } = useAdmin();
  const [newLeague, setNewLeague] = useState('');
  const [newCode, setNewCode] = useState('');
  const [people, setPeople] = useState<People | null>(null);
  const [who, setWho] = useState('');
  const [phone, setPhone] = useState('');
  const [lastText, setLastText] = useState<string | null>(null);

  const loadPeople = () => { api.getPeople().then(setPeople).catch(console.error); };
  useEffect(loadPeople, []);
  const [sales, setSales] = useState<Purchases | null>(null);
  useEffect(() => { api.getPurchases().then(setSales).catch(console.error); }, []);
  const commissioners = (people?.people ?? []).filter(p => p.can_commission && !p.is_owner);
  const owner = people?.people.find(p => p.is_owner);
  const [myPhone, setMyPhone] = useState('');
  useEffect(() => { setMyPhone(owner?.phone ?? ''); }, [owner?.phone]);

  const saveMyPhone = async () => {
    if (myPhone.trim() === (owner?.phone ?? '')) return;
    try {
      const out = await api.setOwnerPhone(myPhone.trim());
      loadPeople();
      flash(out.merged_teams ? `Saved. ${out.merged_teams} team${out.merged_teams === 1 ? '' : 's'} someone had added under your number ${out.merged_teams === 1 ? 'is' : 'are'} yours now.` : 'Your number is saved');
    } catch (err: any) { flash(err.message, 'error'); }
  };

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

  /** Make the person with this number a commissioner (someone already in a league keeps their one account). */
  const addCommissioner = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const out = await api.addPerson({ name: who.trim(), phone: phone.trim(), can_commission: true });
      setWho(''); setPhone('');
      loadPeople();
      flash(out.existing ? `${out.name} already has that number here: same account, now a commissioner. Text them to let them know.` : `${out.name} added. Text them their link.`);
    } catch (err: any) { flash(err.message, 'error'); }
  };

  const tell = async (p: PersonRow, send: boolean) => {
    const what = p.claimed_at ? 'that they can run leagues now' : 'a sign-in link (it replaces any link sent before)';
    if (send && !window.confirm(`Text ${p.name} ${what} at ${p.phone}?`)) return;
    try {
      const out = await api.invitePerson(p.person_id, send);
      setLastText(out.text);
      if (send) flash(out.sent ? `Texted ${p.name}` : `Not sent: ${out.send_error}`, out.sent ? 'success' : 'error');
      else if (out.link) { await navigator.clipboard.writeText(out.link).catch(() => undefined); flash(`Link for ${p.name} copied. It works once and lasts 7 days.`); }
      loadPeople();
    } catch (err: any) { flash(err.message, 'error'); }
  };

  const demote = async (p: PersonRow) => {
    const keeps = p.leagues.length ? ` They keep running ${p.leagues.map(l => l.name).join(', ')} until you hand those over.` : '';
    if (!window.confirm(`Stop ${p.name} from starting new leagues?${keeps}`)) return;
    try { await api.updatePerson(p.person_id, { can_commission: false }); loadPeople(); flash(`${p.name} is no longer a commissioner`); }
    catch (err: any) { flash(err.message, 'error'); }
  };

  const reset = async (p: PersonRow) => {
    if (!window.confirm(`Remove ${p.name}'s passkey and sign them out everywhere? They will need a new link.`)) return;
    try { await api.resetPersonLogin(p.person_id); loadPeople(); flash(`${p.name}'s sign-in was reset`); }
    catch (err: any) { flash(err.message, 'error'); }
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
              {l.commissioner_name && <span className="badge">run by {l.commissioner_name}</span>}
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

      <div className="scoring-form">
        <h3>Commissioners</h3>
        <p className="summary-desc">
          People who can start and run their own leagues on any open season: their own teams, sign-ins and draft.
          Scoring, cast and seasons stay yours. Use the number they are already known by and they keep one account for everything.
        </p>
        {commissioners.map(p => {
          const status = signInStatus(p);
          return (
            <div key={p.person_id} className="login-row">
              <div className="login-who">
                <strong>{p.name}</strong>
                <span className={`login-status ${status.ok ? 'ok' : ''}`}>
                  {status.text} · {p.leagues.length ? `runs ${p.leagues.map(l => l.name).join(', ')}` : 'no leagues yet'}{p.team_count ? ` · ${p.team_count} team${p.team_count === 1 ? '' : 's'}` : ''}
                </span>
              </div>
              <span className="text-muted">{p.phone}</span>
              <div className="login-actions">
                <button className="btn btn-primary btn-small" disabled={!people?.signin || !people?.texting || !p.phone} onClick={() => tell(p, true)}>
                  {p.claimed_at ? 'Text a heads-up' : p.invite_open ? 'Text a new link' : 'Text link'}
                </button>
                {!p.claimed_at && <button className="btn btn-secondary btn-small" disabled={!people?.signin} onClick={() => tell(p, false)}>Copy link</button>}
                {(p.claimed_at || p.invite_expires_at) && <button className="btn btn-danger btn-small" onClick={() => reset(p)}>Reset</button>}
                <button className="btn btn-secondary btn-small" onClick={() => demote(p)}>Remove</button>
              </div>
            </div>
          );
        })}
        {commissioners.length === 0 && <div className="empty-state">Just you so far.</div>}
        <label className="league-runner">
          <span>Your own mobile number</span>
          <input className="form-input" style={{ width: 'auto' }} type="tel" inputMode="tel" autoComplete="off" placeholder="So others can add you" value={myPhone}
            onChange={e => setMyPhone(e.target.value)} onBlur={saveMyPhone} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          <span className="text-muted">When another commissioner adds you to their league by this number, the team lands on your owner sign-in: no second account.</span>
        </label>
        <form className="admin-form-row" style={{ marginTop: '1rem' }} onSubmit={addCommissioner}>
          <input className="form-input" placeholder="Name" value={who} onChange={e => setWho(e.target.value)} />
          <input className="form-input" type="tel" inputMode="tel" autoComplete="off" placeholder="Mobile number" value={phone} onChange={e => setPhone(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={!phone.trim()}>Add commissioner</button>
        </form>
        {lastText && <p className="login-preview"><strong>Last message:</strong> {lastText}</p>}
      </div>

      {sales && (
        <div className="scoring-form">
          <h3>League sales</h3>
          <p className="summary-desc">
            {sales.enabled
              ? `Strangers can buy a league for $${(sales.price_cents / 100).toFixed(2)} from the front page. Each sale creates their league with them as commissioner.`
              : 'Selling is off: the front page says "open soon". It turns on when STRIPE_SECRET_KEY is set on the server.'}
          </p>
          {sales.purchases.map(p => (
            <div key={p.id} className="login-row">
              <div className="login-who">
                <strong>{p.league_name}</strong>
                <span className={`login-status ${p.status === 'fulfilled' ? 'ok' : ''}`}>
                  {p.buyer_name}{p.email ? ` · ${p.email}` : ''} · {p.show_name} {p.season_number} · {p.status === 'fulfilled' ? `paid $${(p.amount_cents / 100).toFixed(2)}${p.signed_in ? '' : ', has not set up sign-in yet'}` : p.status === 'refunded' ? `refunded $${(p.amount_cents / 100).toFixed(2)}, league deleted` : 'did not finish paying'}
                </span>
              </div>
              <span className="text-muted">{new Date(p.paid_at ?? p.created_at).toLocaleDateString()}</span>
              <div className="login-actions">
                {p.invite_code && <a className="btn btn-secondary btn-small" href={`/${p.show_slug}/${p.season_number}/leagues/${p.invite_code}/manage`}>Open</a>}
                {p.status === 'fulfilled' && (
                  <button className="btn btn-danger btn-small" onClick={async () => {
                    if (!window.confirm(`Refund ${p.buyer_name} $${(p.amount_cents / 100).toFixed(2)} in full and delete "${p.league_name}"?`)) return;
                    try { await api.refundPurchase(p.id); setSales(await api.getPurchases()); } catch (err: any) { window.alert(err.message); }
                  }}>Refund</button>
                )}
              </div>
            </div>
          ))}
          {sales.purchases.length === 0 && <div className="empty-state">No sales yet.</div>}
        </div>
      )}

      {league && season && (
        <LeagueManager
          league={league}
          leagueBase={`/${season.show_slug}/${season.season_number}/leagues/${league.invite_code}`}
          flash={flash}
          onChanged={() => { refresh(); loadPeople(); }}
          onDeleted={() => { refresh(); }}
          commissioners={commissioners.map(p => ({ id: p.person_id, name: p.name }))}
        />
      )}
    </div>
  );
}
