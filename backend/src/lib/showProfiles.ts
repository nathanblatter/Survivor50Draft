/**
 * What differs between shows: the words on the page, where Wikipedia keeps the season, and how the
 * extractor should read an episode. Everything else (seasons, leagues, drafts, rules, scoring) is
 * the same engine. A show without a profile gets the generic one.
 */
export interface ShowTerms {
  /** Title of the season's winner, e.g. "Sole Survivor". */
  winner: string;
  /** Plural noun for the cast, e.g. "castaways". */
  cast: string;
  /** Where people are voted out, e.g. "Tribal Council". */
  council: string;
  /** Past participle for leaving by vote, e.g. "Voted out". */
  voted_out: string;
  /** One-line pitch on the landing page. */
  tagline: string;
  emoji: string;
}

export interface ShowProfile {
  terms: ShowTerms;
  /** Wikipedia page for a season. */
  wikipediaTitle: (seasonNumber: number) => string;
  /**
   * True when lib/wikipedia.ts can parse the season page's tables into exact votes and challenge
   * results. Otherwise the page is handed to Claude as one more source to read.
   */
  wikipediaTables: boolean;
  /** "How to apply the rules" section of the extractor's system prompt. */
  guidance: string;
}

const SURVIVOR: ShowProfile = {
  terms: {
    winner: 'Sole Survivor',
    cast: 'castaways',
    council: 'Tribal Council',
    voted_out: 'Voted out',
    tagline: 'Draft your castaways. Outscore your friends. Never hear the end of it.',
    emoji: '🔥',
  },
  wikipediaTitle: (n) => `Survivor ${n}`,
  wikipediaTables: true,
  guidance: `- tribe_wins_immunity / tribe_wins_reward: one event for EVERY member of the winning tribe(s) who played (list each player). If two tribes are safe in a three-tribe format, both tribes win immunity.
- wins_individual_immunity: the necklace winner(s). wins_individual_reward: the individual reward challenge winner. chosen_for_reward: players the winner brought along.
- receives_votes: count = number of votes cast against that player at tribal council (all players who received votes, not only the boot). vote_negated: count = votes against the player that were negated by an idol, advantage or Shot in the Dark (every player the idol/shot covered, e.g. both members of a pair).
- in_on_vote: every player who voted for the person who was actually eliminated (the majority). Do not include the eliminated player.
- placement: do NOT emit as an event; report boots in "eliminated" instead (the app computes placement).
- finds_idol / finds_advantage: when found this episode. idol_advantage_play: when an idol or advantage is played. correct_idol_play: an idol that negated votes. idol_misplay: an idol played that negated nothing. vote_out_with_idol: each majority voter when the boot went home with an unplayed idol; voted_out_with_idol: the boot in that case. wastes_advantage: a player whose advantage expires unused, is lost, or is handed to someone who lets it expire (both the giver and the holder).
- makes_merge: every player still in the game at the merge episode. makes_jury: each player when they become a juror (first juror episode onward, one event each). goes_on_journey: each player sent on a journey/summit.
- coin_flip_correct / coin_flip_wrong: the player who took the Open Era coin flip, by outcome (a wrong call also goes in "eliminated"). shot_in_the_dark_played: everyone who played a Shot in the Dark; shot_in_the_dark_hits: only if it landed. fails_journey_task: a journey/exile task or gamble the player lost (e.g. failed to earn the idol).
- votes_with_minority: every player at tribal who voted for someone other than the person eliminated (players who played a Shot in the Dark forfeit their vote and get neither in_on_vote nor votes_with_minority). survives_rocks / drawn_out_by_rocks: rock draws only. jury_vote_received: count = jury votes each finalist got at Final Tribal Council. perfect_game: the winner only, and only if nobody cast a vote against them all season and the jury vote was unanimous. provides_food: a player shown catching or gathering food for the tribe. quits_or_medevac: in addition to reporting them in "eliminated".`,
};

const TRAITORS: ShowProfile = {
  terms: {
    winner: 'Winner',
    cast: 'players',
    council: 'Round Table',
    voted_out: 'Banished',
    tagline: 'Draft your players. Trust no one. Outscore your friends.',
    emoji: '🗡️',
  },
  wikipediaTitle: (n) => `The Traitors (American TV series) season ${n}`,
  wikipediaTables: false,
  guidance: `- An episode usually has a murder (revealed at breakfast) and then a banishment at the Round Table. Report everyone who left in "eliminated" in the order they left: murdered players first, then the banished player. how = "murdered", "banished", "quit", or the endgame mechanic. placement: do NOT emit as an event (the app computes it from "eliminated").
- murdered: the player the Traitors murdered. banished_as_faithful / banished_as_traitor: the banished player, by the role they revealed.
- selected_as_traitor: each player chosen as a Traitor at the start. recruited_as_traitor: a Faithful who accepts recruitment or is forced to join. These are emitted once, in the episode it happens.
- murders_faithful: every Traitor who took part in the decision, once per player murdered this episode. survives_murder_attempt: a player the Traitors tried to murder who survived (shield, or another protection).
- wins_shield: each player who wins or is given a shield this episode. wins_power: any other individual power or advantage won or found (dagger, seer, extra vote).
- wins_mission: every player on a team that wins a mission outright; if the whole group plays together and adds money to the pot, every player who took part.
- receives_votes: count = Round Table votes cast against that player (everyone who received votes, not only the banished). in_on_vote: every player who voted for the person banished. votes_for_traitor: every FAITHFUL whose Round Table vote was for a player who is actually a Traitor at that moment, whether or not that Traitor was banished. traitor_votes_out_traitor: a Traitor who votes for a fellow Traitor who is banished that night.
- makes_finale: every player still in the game when the final episode's endgame begins. wins_as_faithful / wins_as_traitor: each winner at the end. quits_or_medevac: in addition to reporting them in "eliminated".
- Roles matter: use the roles the show has revealed to the audience by the end of this episode.`,
};

const GENERIC: ShowProfile = {
  terms: {
    winner: 'Winner',
    cast: 'players',
    council: 'the vote',
    voted_out: 'Eliminated',
    tagline: 'Draft your players. Outscore your friends. Never hear the end of it.',
    emoji: '🏆',
  },
  wikipediaTitle: () => '',
  wikipediaTables: false,
  guidance: `- placement: do NOT emit as an event; report everyone who left in "eliminated", in the order they left.
- Apply each rule exactly as its description reads, one event per player it applies to.`,
};

const PROFILES: Record<string, ShowProfile> = { survivor: SURVIVOR, traitors: TRAITORS };

export function showProfile(slug: string | null | undefined): ShowProfile {
  return (slug && PROFILES[slug]) || GENERIC;
}
