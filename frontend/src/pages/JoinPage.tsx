import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, JOIN_TOKEN_KEY } from '../api';

/**
 * Landing spot for a team owner's one-time link (/join#t=<token>), texted by the commissioner.
 * The token is taken out of the address bar straight away and held in sessionStorage for the
 * one round trip to Squawk and back; /login then trades it for a passkey.
 */
export default function JoinPage() {
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('t');
    if (!token) {
      setMissing(true);
      return;
    }
    sessionStorage.setItem(JOIN_TOKEN_KEY, token);
    window.history.replaceState(null, '', window.location.pathname);
    window.location.assign(api.auth.startUrl);
  }, []);

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-torch">🔑</div>
        <h1 className="login-title">CLAIM YOUR TEAM</h1>
        {missing ? (
          <>
            <p className="login-subtitle">This link is incomplete. Open the link from your text again, or ask the commissioner for a new one.</p>
            <Link to="/login" className="btn btn-secondary btn-full">I already have a passkey</Link>
          </>
        ) : (
          <p className="login-subtitle">One moment...</p>
        )}
      </div>
    </div>
  );
}
