/** Show-specific wording, sent by the API with every show. */
export interface ShowTerms {
  winner: string;
  cast: string;
  council: string;
  voted_out: string;
  tagline: string;
  emoji: string;
}

export interface Show {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  season_count?: number;
  terms?: ShowTerms;
}

export interface Season {
  id: number;
  show_id: number;
  season_number: number;
  name: string | null;
  cast_count: number;
  is_active: boolean;
  is_complete: boolean;
  current_episode: number;
  premiere_date: string | null;
  show_name?: string;
  show_slug?: string;
  player_count?: number;
  league_count?: number;
}

export interface League {
  id: number;
  season_id: number;
  name: string;
  invite_code: string;
  roster_size?: number | null;
  team_count?: number;
  /** The person who runs it; null = the site owner. */
  commissioner_id?: number | null;
  commissioner_name?: string | null;
  season_number?: number;
  season_name?: string;
  cast_count?: number;
  season_complete?: boolean;
  current_episode?: number;
  show_name?: string;
  show_slug?: string;
}

export interface TribeHistoryEntry {
  tribe_name: string;
  phase: string;
  episode: number | null;
}

export interface Tribe {
  id: number;
  season_id?: number;
  name: string;
  color: string;
  phase: string;
  introduced_episode: number | null;
  is_active: boolean;
  active_players?: number;
}

export interface Player {
  id: number;
  season_id?: number;
  name: string;
  nickname: string | null;
  original_seasons: string;
  tribe: string;
  photo_url: string | null;
  occupation?: string | null;
  hometown?: string | null;
  is_eliminated: boolean;
  placement: number | null;
  /** Left the game by quitting (derived from the quits_or_medevac event) — the cast page shames them for it. */
  quit?: boolean;
  total_points: number;
  team_id: number | null;
  pick_number?: number | null;
  /** Present when players were fetched for a league: the fantasy team that drafted them. */
  team_name?: string | null;
  team_owner?: string | null;
  /** The team's weekly mood emoji + label (see TeamWeek). */
  team_emoji?: string | null;
  team_mood?: string | null;
  tribe_history?: TribeHistoryEntry[];
}

/** How a team did in the latest scored episode, ranked within its league. */
export interface TeamWeek {
  episode: number | null;
  points: number;
  rank: number | null;
  emoji: string;
  label: string;
}

export interface Team {
  id: number;
  league_id?: number;
  name: string;
  owner_name: string;
  draft_order: number | null;
  /** Sits out the draft and is handed everyone left undrafted when it ends. */
  takes_leftovers?: boolean;
  /** The owner signed in with a passkey: only they (or the commissioner) pick for this team. */
  claimed?: boolean;
  players: Player[];
  total_score: number;
  week?: TeamWeek | null;
}

export interface TeamDetail extends Team {
  events: ScoringEvent[];
  recap: string | null;
}

export interface ScoringRule {
  id: number;
  show_id?: number;
  event_type: string;
  points: number;
  description: string;
  is_variable: boolean;
}

export interface ScoringEvent {
  id: number;
  player_id: number;
  player_name: string;
  event_type: string;
  points: number;
  episode: number | null;
  notes: string | null;
  /** Recorded for history but scored 0 (e.g. aired before the draft). */
  is_neutral: boolean;
  tribe: string;
  created_at: string;
}

export interface EventInput {
  player_id: number;
  event_type: string;
  episode?: number | null;
  notes?: string | null;
  placement?: number | null;
  /** Placement only: how many players share this finish (their points are averaged). */
  tied?: number;
  /** Record but score 0 (placement is never neutral). */
  neutral?: boolean;
}

export interface DraftState {
  league_id?: number;
  is_active: boolean;
  is_complete: boolean;
  current_pick: number;
  snake_draft?: boolean;
  seconds_per_pick?: number | null;
  pick_deadline?: string | null;
  roster_size: number;
  total_picks: number;
  round: number | null;
  order_set: boolean;
  on_the_clock_team_id: number | null;
  order: number[];
}

/**
 * What the draft page polls: everything the room shows, or `unchanged` when nothing has moved
 * since the version the page already holds.
 */
export type DraftRoom =
  | { version: string; unchanged: true }
  | { version: string; unchanged: false; state: DraftState; players: Player[]; teams: Team[] };

export interface Idol {
  id: number;
  player_id: number;
  player_name: string;
  tribe: string;
  label: string;
  found_episode: number | null;
  played_episode: number | null;
  is_active: boolean;
  notes: string | null;
}

export interface Advantage {
  id: number;
  player_id: number;
  player_name: string;
  tribe: string;
  advantage_type: string;
  found_episode: number | null;
  played_episode: number | null;
  is_active: boolean;
  notes: string | null;
}

export interface AllianceMember {
  id: number;
  name: string;
  tribe: string;
  is_eliminated: boolean;
}

export interface Alliance {
  id: number;
  name: string;
  formed_episode: number | null;
  is_active: boolean;
  notes: string | null;
  members: AllianceMember[] | null;
}

export interface Featured {
  season_id: number;
  season_number: number;
  season_name: string | null;
  premiere_date: string | null;
  current_episode: number;
  show_name: string;
  show_slug: string;
  terms?: ShowTerms;
  league_id: number | null;
  league_name: string | null;
  invite_code: string | null;
}

export interface HallOfFameEntry {
  league_id: number;
  league_name: string;
  invite_code: string;
  season_id: number;
  season_number: number;
  season_name: string | null;
  show_name: string;
  show_slug: string;
  team_count: number;
  champion: { id: number; name: string; owner_name: string; total_score: number; players: Player[] };
  runner_up: { id: number; name: string; owner_name: string; total_score: number } | null;
  sole_survivor: { name: string; photo_url: string | null } | null;
  /** What the show calls its winner, e.g. "Sole Survivor". */
  winner_title?: string;
}

export interface RecapStanding extends Team {
  rank: number;
  weeks_led: number;
  best_episode: { episode: number; points: number } | null;
}

export interface RecapHighlightPlayer {
  id: number;
  name: string;
  team_name: string;
  team_id: number;
  total_points: number;
  placement: number | null;
  photo_url: string | null;
}

export interface SeasonRecap {
  league: League;
  standings: RecapStanding[];
  episodes: number[];
  per_episode: Record<number, Record<number, number>>;
  cumulative: Record<number, Record<number, number>>;
  highlights: {
    biggest_episode: { team_id: number; team_name: string; episode: number; points: number } | null;
    mvp: RecapHighlightPlayer | null;
    bust: RecapHighlightPlayer | null;
    margin: number;
  };
  recaps: Record<number, string>;
}

export interface ExtractionProposal {
  player_id: number | null;
  player_name: string;
  event_type: string;
  count: number;
  evidence: string;
  confidence: 'high' | 'medium' | 'low';
  problem: string | null;
  /** Where the proposal came from: Wikipedia's tables (deterministic) or Claude reading the recaps. */
  source?: 'wikipedia' | 'claude';
}

export interface ExtractionAlliance {
  name: string;
  status: 'new' | 'updated' | 'dissolved';
  existing_id: number | null;
  members: { player_id: number | null; player_name: string }[];
  evidence: string;
  confidence: 'high' | 'medium' | 'low';
  problem: string | null;
}

export interface Extraction {
  episode: number;
  proposals: ExtractionProposal[];
  eliminated: { player_id: number | null; player_name: string; votes_received: number; had_idol: boolean; how: string }[];
  alliances: ExtractionAlliance[];
  summary: string;
  warnings: string[];
  usage: { input_tokens: number; output_tokens: number; model: string };
  /** Readable digest of what Wikipedia had for this episode (null when it was skipped or empty). */
  wikipedia: { title: string; facts: string } | null;
}

/** The signed-in team owner. */
/** A league as the signed-in person's account lists it. */
export interface MyLeague {
  id: number;
  name: string;
  invite_code: string;
  season_number: number;
  show_slug: string;
  show_name: string;
  season_complete: boolean;
}

/** The signed-in person: one account, every team they own and every league they run. */
export interface Me {
  /** is_owner: the site owner, signed in with the owner passkey. */
  person: { id: number; name: string; can_commission: boolean; is_owner: boolean };
  teams: { id: number; name: string; owner_name: string; league: MyLeague }[];
  leagues: MyLeague[];
}

/** Sign-in status of a person, as a commissioner sees it. */
export interface SignInStatus {
  person_id: number | null;
  phone: string | null;
  claimed_at: string | null;
  invite_expires_at: string | null;
  invite_texted_at: string | null;
  invite_open: boolean | null;
}

export interface TeamLogin extends SignInStatus {
  team_id: number;
  name: string;
  owner_name: string;
  /** This team belongs to the commissioner looking at it. */
  is_me: boolean;
  /** Its owner hosts this league, or co-runs it. */
  is_host: boolean;
  is_cohost: boolean;
}

export interface LeagueLogins {
  /** The server can send texts. */
  texting: boolean;
  /** Passkey sign-in is configured. */
  signin: boolean;
  /** The viewer may choose co-commissioners (the site owner or the league's host). */
  can_cohost: boolean;
  teams: TeamLogin[];
}

export interface PersonRow extends SignInStatus {
  person_id: number;
  name: string;
  can_commission: boolean;
  is_owner: boolean;
  team_count: number;
  leagues: { id: number; name: string }[];
}

export interface People {
  texting: boolean;
  signin: boolean;
  people: PersonRow[];
}

export interface TeamInvite {
  /** Null when the person already has a passkey, or when their link may only go to their own phone. */
  link: string | null;
  text: string;
  sent: boolean;
  send_error?: string;
  expires_at: string | null;
  /** They already have an account: nothing to claim, the text only tells them. */
  already: boolean;
}

export interface Purchase {
  id: number;
  buyer_name: string;
  league_name: string;
  amount_cents: number;
  status: 'pending' | 'fulfilled' | 'refunded';
  email: string | null;
  created_at: string;
  paid_at: string | null;
  refunded_at: string | null;
  invite_code: string | null;
  season_number: number;
  show_name: string;
  show_slug: string;
  /** The buyer has created their passkey. */
  signed_in: boolean | null;
}

/** Whether a league was bought and whether its buyer can still refund it themselves. */
export interface RefundStatus {
  paid: boolean;
  eligible: boolean;
  reason?: string;
  amount_cents?: number;
  deadline?: string;
}

export interface Purchases {
  enabled: boolean;
  price_cents: number;
  purchases: Purchase[];
}
