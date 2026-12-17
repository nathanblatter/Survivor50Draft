import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { api, TOKEN_KEY, PLAYER_TOKEN_KEY } from '../api';
import { Me } from '../types';

interface AuthContextType {
  isAdmin: boolean;
  /** Store the admin JWT handed back by /api/auth/callback (via /login#token=). */
  login: (token: string) => void;
  logout: () => void;
  /** The team owner signed in on this browser (their own passkey), or null. */
  me: Me | null;
  /** Store a player session handed back by the callback (via /login#player=) and load its team. */
  loginPlayer: (token: string) => Promise<Me | null>;
  logoutPlayer: () => void;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType>({
  isAdmin: false,
  login: () => {},
  logout: () => {},
  me: null,
  loginPlayer: async () => null,
  logoutPlayer: () => {},
  loading: true,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const checks: Promise<unknown>[] = [];
    if (localStorage.getItem(TOKEN_KEY)) {
      checks.push(api.verifyToken()
        .then(() => setIsAdmin(true))
        .catch(() => {
          localStorage.removeItem(TOKEN_KEY);
          setIsAdmin(false);
        }));
    }
    if (localStorage.getItem(PLAYER_TOKEN_KEY)) {
      checks.push(api.auth.me()
        .then(setMe)
        .catch(() => {
          localStorage.removeItem(PLAYER_TOKEN_KEY);
          setMe(null);
        }));
    }
    Promise.all(checks).finally(() => setLoading(false));
  }, []);

  const login = (token: string) => {
    localStorage.setItem(TOKEN_KEY, token);
    setIsAdmin(true);
  };

  const logout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setIsAdmin(false);
  };

  const loginPlayer = useCallback(async (token: string) => {
    localStorage.setItem(PLAYER_TOKEN_KEY, token);
    try {
      const mine = await api.auth.me();
      setMe(mine);
      return mine;
    } catch {
      localStorage.removeItem(PLAYER_TOKEN_KEY);
      setMe(null);
      return null;
    }
  }, []);

  const logoutPlayer = () => {
    localStorage.removeItem(PLAYER_TOKEN_KEY);
    setMe(null);
  };

  return (
    <AuthContext.Provider value={{ isAdmin, login, logout, me, loginPlayer, logoutPlayer, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

/** Where a signed-in team owner's league lives. */
export const leaguePath = (me: Me) => `/${me.show_slug}/${me.season.number}/leagues/${me.league.invite_code}`;
