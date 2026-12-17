import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, JOIN_TOKEN_KEY } from '../api';
import { homePath, useAuth } from '../context/AuthContext';
import { decodeAssertionOptions, decodeCreationOptions, dismissed, encodeAssertion, encodeAttestation } from '../webauthn';

/**
 * Sign-in through Squawk (Nathan's auth service), by passkey only. Two kinds of people use it:
 * the commissioner (the Squawk OWNER passkey) and team owners (a passkey of their own, created
 * from a one-time link the commissioner texted them).
 *
 * 1. Plain /login: one button → /api/auth/start → Squawk /oauth/authorize.
 * 2. Squawk parks the request and sends the browser back to /login?login_challenge=…:
 *    - arriving from a /join link (its token is waiting in sessionStorage): "Create your
 *      passkey" trades the token for creation options, makes the passkey and registers it,
 *      which also completes the sign-in;
 *    - otherwise "Sign in with your passkey" (team owner) or "Commissioner sign-in" (owner).
 *    Each ends by following `redirect_to` (Squawk → our /api/auth/callback).
 * 3. The callback lands on /login#token=… (commissioner → /admin) or /login#player=…
 *    (anyone else → their league's draft room, or /me when they have more than one thing).
 */

const CALLBACK_ERRORS: Record<string, string> = {
  access_denied: 'Sign-in was cancelled.',
  state_mismatch: 'This sign-in attempt expired or was already used. Start over.',
  invalid_token: 'Squawk returned a token this site could not verify.',
  invalid_grant: 'The sign-in code was rejected. Start over.',
  invalid_request: 'Malformed sign-in response. Start over.',
  server_error: 'The sign-in service is unavailable. Try again shortly.',
  login_expired: 'This sign-in attempt expired. Start over.',
  no_team: 'This passkey is not linked to a team any more. Ask the commissioner for a new link.',
};

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [joinToken, setJoinToken] = useState<string | null>(() => sessionStorage.getItem(JOIN_TOKEN_KEY));
  const { login, loginPlayer, logoutPlayer, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const params = new URLSearchParams(location.search);
  const loginChallenge = params.get('login_challenge');
  const fragment = new URLSearchParams(location.hash.slice(1));
  const adminToken = fragment.get('token');
  const playerToken = fragment.get('player');
  const hasToken = Boolean(adminToken || playerToken);

  // 3. Session handed back by the callback in the fragment.
  useEffect(() => {
    if (adminToken) {
      // The owner passkey replaces any personal session on this browser: the owner is one person too.
      logoutPlayer();
      login(adminToken);
      navigate('/admin', { replace: true });
    } else if (playerToken) {
      sessionStorage.removeItem(JOIN_TOKEN_KEY);
      loginPlayer(playerToken).then(mine => {
        if (mine) navigate(homePath(mine), { replace: true });
        else {
          setError(CALLBACK_ERRORS.no_team);
          navigate('/login', { replace: true });
        }
      });
    }
  }, [adminToken, playerToken]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isAdmin && !hasToken && !loginChallenge) navigate('/admin', { replace: true });
  }, [isAdmin, hasToken, loginChallenge, navigate]);

  useEffect(() => {
    const code = params.get('error');
    if (code) setError(CALLBACK_ERRORS[code] ?? `Sign-in failed (${code}).`);
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loginChallenge || hasToken) return;
    api.auth.config().then(c => setEnabled(c.enabled)).catch(() => setEnabled(true));
  }, [loginChallenge, hasToken]);

  const startSquawk = () => {
    setBusy(true);
    window.location.assign(api.auth.startUrl);
  };

  /** Run one passkey step; a dismissed prompt is not an error. */
  const attempt = async (step: () => Promise<string>) => {
    setError(null);
    setBusy(true);
    try {
      window.location.assign(await step());
    } catch (err) {
      if (!dismissed(err)) setError(err instanceof Error ? err.message : 'Passkey sign-in failed.');
      setBusy(false);
    }
  };

  const createPasskey = () => attempt(async () => {
    try {
      const begin = await api.auth.inviteRedeem(joinToken!, loginChallenge!);
      const cred = await navigator.credentials.create({ publicKey: decodeCreationOptions(begin.options.publicKey) });
      if (!cred) throw new Error('No passkey was created.');
      const { redirect_to } = await api.auth.inviteFinish(begin.challenge_id, begin.user_id, encodeAttestation(cred as PublicKeyCredential));
      return redirect_to;
    } catch (err) {
      // A dead link will not come back to life: stop offering it and fall back to plain sign-in.
      if (err instanceof Error && /expired or was already used/.test(err.message)) {
        sessionStorage.removeItem(JOIN_TOKEN_KEY);
        setJoinToken(null);
      }
      throw err;
    }
  });

  const signInWithPasskey = () => attempt(async () => {
    const begin = await api.auth.passkeyBegin(loginChallenge!);
    const cred = await navigator.credentials.get({ publicKey: decodeAssertionOptions(begin.options.publicKey) });
    if (!cred) throw new Error('No credential returned.');
    return (await api.auth.passkeyFinish(begin.challenge_id, encodeAssertion(cred as PublicKeyCredential))).redirect_to;
  });

  const signInAsOwner = () => attempt(async () => {
    const begin = await api.auth.ownerBegin(loginChallenge!);
    const cred = await navigator.credentials.get({ publicKey: decodeAssertionOptions(begin.options.publicKey) });
    if (!cred) throw new Error('No credential returned.');
    return (await api.auth.ownerFinish(begin.challenge_id, encodeAssertion(cred as PublicKeyCredential))).redirect_to;
  });

  const joining = Boolean(loginChallenge && joinToken);
  let body: React.ReactNode;
  if (hasToken) {
    body = <p className="login-subtitle">Signing you in...</p>;
  } else if (joining) {
    body = (
      <button type="button" className="btn btn-primary btn-full" onClick={createPasskey} disabled={busy}>
        {busy ? 'Waiting for Face ID...' : 'Create your passkey'}
      </button>
    );
  } else if (loginChallenge) {
    body = (
      <>
        <button type="button" className="btn btn-primary btn-full" onClick={signInWithPasskey} disabled={busy}>
          {busy ? 'Waiting for passkey...' : 'Sign in with your passkey'}
        </button>
        <button type="button" className="btn btn-secondary btn-full" style={{ marginTop: '0.75rem' }} onClick={signInAsOwner} disabled={busy}>
          Commissioner sign-in
        </button>
      </>
    );
  } else if (enabled === false) {
    body = <p className="form-error">Sign-in is not configured on this server.</p>;
  } else {
    body = (
      <button type="button" className="btn btn-primary btn-full" onClick={startSquawk} disabled={busy || enabled === null}>
        {busy ? 'Redirecting...' : 'Sign in'}
      </button>
    );
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-torch">{joining ? '🔑' : '🔥'}</div>
        <h1 className="login-title">{joining ? 'SET UP SIGN-IN' : 'SIGN IN'}</h1>
        <p className="login-subtitle">
          {joining
            ? 'Save a passkey on this phone. It signs you in all season, in every league you are in: no password, just Face ID.'
            : 'Team owners and the commissioner sign in with a passkey.'}
        </p>
        <div className="login-form">
          {body}
          {error && <div className="form-error">{error}</div>}
        </div>
      </div>
    </div>
  );
}
