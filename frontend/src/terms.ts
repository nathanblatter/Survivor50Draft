import { useEffect, useState } from 'react';
import { api } from './api';
import { Show, ShowTerms } from './types';

/** Used before a show has loaded, and for a server that doesn't send terms yet. */
export const NEUTRAL_TERMS: ShowTerms = {
  winner: 'Winner',
  cast: 'players',
  council: 'the vote',
  voted_out: 'Eliminated',
  tagline: 'Draft your players. Outscore your friends. Never hear the end of it.',
  emoji: '🏆',
};

/** The words to use for a show (its winner's title, what it calls its cast, where it votes). */
export function termsOf(show: Pick<Show, 'terms'> | null | undefined): ShowTerms {
  return show?.terms || NEUTRAL_TERMS;
}

let showsCache: Promise<Show[]> | null = null;

/** Every show on the site, fetched once per page load (the list is tiny and rarely changes). */
export function useShows(): Show[] {
  const [shows, setShows] = useState<Show[]>([]);
  useEffect(() => {
    showsCache ??= api.getShows().catch(() => { showsCache = null; return []; });
    let live = true;
    showsCache.then(s => { if (live) setShows(s); });
    return () => { live = false; };
  }, []);
  return shows;
}
