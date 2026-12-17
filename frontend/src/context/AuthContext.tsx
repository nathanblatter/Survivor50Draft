import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { api, TOKEN_KEY, PLAYER_TOKEN_KEY } from '../api';
import { Me, MyLeague } from '../types';

interface AuthContextType {
  isAdmin: boolean;
  /** Store the admin JWT handed back by /api/auth/callback (via /login#token=). */
  login: (token: string) => void;
  logout: () => void;
  /** Whoever is signed in on this browser, the site owner included: teams they own, leagues they run. Null when signed out. */
  me: Me | null;
  /** Re-read the account after it changed (a league was created, a team linked). */
  refreshMe: () => Promise<void>;
  /** Their team in a league, if they have one there. */
  myTeamIn: (leagueId: number | undefined) => Me['teams'][number] | null;
  /** True for the site owner everywhere, and for a person in the leagues they run. */
  runsLeague: (leagueId: number | undefined) => boolean;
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
  refreshMe: async () => {},
  myTeamIn: () => null,
  runsLeague: () => false,
  loginPlayer: async () => null,
  logoutPlayer: () => {},
  loading: true,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  /** Load whoever is signed in: the owner session if there is one, otherwise the person's. */
  const loadMe = useCallback(() => api.auth.me().then(setMe).catch(() => setMe(null)), []);

  useEffect(() => {
    (async () => {
      if (localStorage.getItem(TOKEN_KEY)) {
        await api.verifyToken()
          .then(() => setIsAdmin(true))
          .catch(() => {
            localStorage.removeItem(TOKEN_KEY);
            setIsAdmin(false);
          });
      }
      if (localStorage.getItem(TOKEN_KEY)) await loadMe();
      else if (localStorage.getItem(PLAYER_TOKEN_KEY)) {
        await api.auth.me().then(setMe).catch(() => {
          localStorage.removeItem(PLAYER_TOKEN_KEY);
          setMe(null);
        });
      }
    })().finally(() => setLoading(false));
  }, [loadMe]);

  const login = (token: string) => {
    localStorage.setItem(TOKEN_KEY, token);
    setIsAdmin(true);
    loadMe();
  };

  const logout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setIsAdmin(false);
    if (localStorage.getItem(PLAYER_TOKEN_KEY)) loadMe();
    else setMe(null);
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
    if (localStorage.getItem(TOKEN_KEY)) loadMe();
    else setMe(null);
  };

  const refreshMe = useCallback(async () => {
    if (localStorage.getItem(TOKEN_KEY) || localStorage.getItem(PLAYER_TOKEN_KEY)) await loadMe();
  }, [loadMe]);

  const myTeamIn = useCallback((leagueId: number | undefined) => me?.teams.find(t => t.league.id === leagueId) ?? null, [me]);
  const runsLeague = useCallback(
    (leagueId: number | undefined) => isAdmin || Boolean(leagueId && me?.leagues.some(l => l.id === leagueId)),
    [isAdmin, me],
  );

  return (
    <AuthContext.Provider value={{ isAdmin, login, logout, me, refreshMe, myTeamIn, runsLeague, loginPlayer, logoutPlayer, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

/** Where a league lives. */
export const leaguePath = (l: MyLeague) => `/${l.show_slug}/${l.season_number}/leagues/${l.invite_code}`;

/** Where to send someone right after sign-in: straight to their league when there is only one thing to see. */
export const homePath = (me: Me) => {
  if (me.person.can_commission) return '/me';
  if (me.teams.length === 1 && me.leagues.length === 0) return `${leaguePath(me.teams[0].league)}/draft`;
  // Someone who just bought their league: straight to setting it up.
  if (me.teams.length === 0 && me.leagues.length === 1) return `${leaguePath(me.leagues[0])}/manage`;
  return '/me';
};
