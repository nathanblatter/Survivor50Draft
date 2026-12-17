import { SeasonSeed, TRAITORS_RULES } from './types';

/**
 * The Traitors (US) season 5. Premieres January 14, 2027 on Peacock; 23 players at Ardross Castle.
 * Everyone seeds as Faithful: once the show reveals the Traitors, add a "Traitors" group in
 * Admin → Cast and move them into it (the cards pick up its color).
 * Cast as announced by Peacock on September 18, 2026 (Wikipedia). No photos yet.
 */
const seed: SeasonSeed = {
  show: { name: 'The Traitors', slug: 'traitors', description: 'Trust no one' },
  season: { number: 5, premiere_date: '2027-01-14' },
  tribes: [{ name: 'Faithful', color: '#C9A227' }],
  players: [
    { name: 'Bianca Del Rio', tribe: 'Faithful', occupation: "RuPaul's Drag Race 6" },
    { name: 'Boman Martinez-Reid', tribe: 'Faithful', occupation: 'Content creator' },
    { name: 'Bronwyn Newport', tribe: 'Faithful', occupation: 'The Real Housewives of Salt Lake City' },
    { name: 'Casey Wilson', tribe: 'Faithful', occupation: 'Actress' },
    { name: 'Chloe Kim', tribe: 'Faithful', occupation: 'Professional snowboarder' },
    { name: 'Cody Simpson', tribe: 'Faithful', occupation: 'Singer' },
    { name: 'Craig Conover', tribe: 'Faithful', occupation: 'Southern Charm' },
    { name: 'Cynthia Bailey', tribe: 'Faithful', occupation: 'The Real Housewives of Atlanta' },
    { name: 'Dominic Monaghan', tribe: 'Faithful', occupation: 'Actor' },
    { name: "Emira D'Spain", tribe: 'Faithful', occupation: 'Next Gen NYC' },
    { name: 'Gizelle Bryant', tribe: 'Faithful', occupation: 'The Real Housewives of Potomac' },
    { name: 'Iain Stirling', tribe: 'Faithful', occupation: 'Comedian, Love Island narrator' },
    { name: 'Jag Bains', tribe: 'Faithful', occupation: 'Big Brother 25' },
    { name: 'JaNa Craig', tribe: 'Faithful', occupation: 'Love Island USA 6' },
    { name: 'Joey Graziadei', tribe: 'Faithful', occupation: 'The Bachelorette 20' },
    { name: 'Johnny Sibilly', tribe: 'Faithful', occupation: 'Actor' },
    { name: 'Kristin Chenoweth', tribe: 'Faithful', occupation: 'Actress, singer' },
    { name: 'Michele Fitzgerald', tribe: 'Faithful', occupation: 'Survivor: Kaôh Rōng' },
    { name: 'Q Burdette', tribe: 'Faithful', occupation: 'Survivor 46' },
    { name: 'Rachel Robinson', tribe: 'Faithful', occupation: 'Road Rules: Campus Crawl' },
    { name: 'Rashad Jennings', tribe: 'Faithful', occupation: 'Former NFL player' },
    { name: 'Taylor Hale', tribe: 'Faithful', occupation: 'Big Brother 24' },
    { name: 'Whitney Leavitt', tribe: 'Faithful', occupation: 'The Secret Lives of Mormon Wives' },
  ],
  scoringRules: TRAITORS_RULES,
  league: { name: 'Original League', invite_code: 'ogt5' },
};

export default seed;
