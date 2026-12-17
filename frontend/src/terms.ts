import { useLocation } from 'react-router-dom';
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

/**
 * The site is Survivor's; other shows live in their own section under /<slug>, with their own
 * look and name, reached from a small footer link. Section = first path segment.
 */
export interface Section {
  slug: string;
  /** Short name for links, e.g. "Traitors". */
  label: string;
  /** Navbar wordmark outside a league. */
  brand: string;
  /** Footer line and browser tab title. */
  title: string;
  emoji: string;
  /** Class put on <body> so App.css can re-skin the section. */
  theme: string;
}

const SURVIVOR_SECTION: Section = { slug: 'survivor', label: 'Survivor', brand: 'SURVIVOR', title: 'Survivor Fantasy Draft', emoji: '🔥', theme: '' };
const OTHER_SECTIONS: Section[] = [
  { slug: 'traitors', label: 'Traitors', brand: 'THE TRAITORS', title: 'The Traitors Fantasy Draft', emoji: '🗡️', theme: 'theme-traitors' },
];
/** Sections other than the main one, for the footer links. */
export const SIDE_SECTIONS = OTHER_SECTIONS;

export function useSection(): Section {
  const first = useLocation().pathname.split('/')[1] || '';
  return OTHER_SECTIONS.find(s => s.slug === first) || SURVIVOR_SECTION;
}
