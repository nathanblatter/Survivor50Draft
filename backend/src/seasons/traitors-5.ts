import { SeasonSeed, TRAITORS_RULES } from './types';

/**
 * The Traitors (US) season 5. Premieres January 14, 2027 on Peacock; 23 players at Ardross Castle.
 * Everyone seeds as Faithful: once the show reveals the Traitors, add a "Traitors" group in
 * Admin → Cast and move them into it (the cards pick up its color).
 * Cast as announced by Peacock on September 18, 2026 (Wikipedia). Portraits are Peacock's official season 5 cast photos, cropped to card size.
 */
const seed: SeasonSeed = {
  show: { name: 'The Traitors', slug: 'traitors', description: 'Trust no one' },
  season: { number: 5, premiere_date: '2027-01-14' },
  tribes: [{ name: 'Faithful', color: '#C9A227' }],
  players: [
    { name: 'Bianca Del Rio', tribe: 'Faithful', occupation: "RuPaul's Drag Race 6", photo_url: '/cast-photos/t5-bianca-del-rio.jpg' },
    { name: 'Boman Martinez-Reid', tribe: 'Faithful', occupation: 'Content creator', photo_url: '/cast-photos/t5-boman-martinez-reid.jpg' },
    { name: 'Bronwyn Newport', tribe: 'Faithful', occupation: 'The Real Housewives of Salt Lake City', photo_url: '/cast-photos/t5-bronwyn-newport.jpg' },
    { name: 'Casey Wilson', tribe: 'Faithful', occupation: 'Actress', photo_url: '/cast-photos/t5-casey-wilson.jpg' },
    { name: 'Chloe Kim', tribe: 'Faithful', occupation: 'Professional snowboarder', photo_url: '/cast-photos/t5-chloe-kim.jpg' },
    { name: 'Cody Simpson', tribe: 'Faithful', occupation: 'Singer', photo_url: '/cast-photos/t5-cody-simpson.jpg' },
    { name: 'Craig Conover', tribe: 'Faithful', occupation: 'Southern Charm', photo_url: '/cast-photos/t5-craig-conover.jpg' },
    { name: 'Cynthia Bailey', tribe: 'Faithful', occupation: 'The Real Housewives of Atlanta', photo_url: '/cast-photos/t5-cynthia-bailey.jpg' },
    { name: 'Dominic Monaghan', tribe: 'Faithful', occupation: 'Actor', photo_url: '/cast-photos/t5-dominic-monaghan.jpg' },
    { name: "Emira D'Spain", tribe: 'Faithful', occupation: 'Next Gen NYC', photo_url: '/cast-photos/t5-emira-dspain.jpg' },
    { name: 'Gizelle Bryant', tribe: 'Faithful', occupation: 'The Real Housewives of Potomac', photo_url: '/cast-photos/t5-gizelle-bryant.jpg' },
    { name: 'Iain Stirling', tribe: 'Faithful', occupation: 'Comedian, Love Island narrator', photo_url: '/cast-photos/t5-iain-stirling.jpg' },
    { name: 'Jag Bains', tribe: 'Faithful', occupation: 'Big Brother 25', photo_url: '/cast-photos/t5-jag-bains.jpg' },
    { name: 'JaNa Craig', tribe: 'Faithful', occupation: 'Love Island USA 6', photo_url: '/cast-photos/t5-jana-craig.jpg' },
    { name: 'Joey Graziadei', tribe: 'Faithful', occupation: 'The Bachelorette 20', photo_url: '/cast-photos/t5-joey-graziadei.jpg' },
    { name: 'Johnny Sibilly', tribe: 'Faithful', occupation: 'Actor', photo_url: '/cast-photos/t5-johnny-sibilly.jpg' },
    { name: 'Kristin Chenoweth', tribe: 'Faithful', occupation: 'Actress, singer', photo_url: '/cast-photos/t5-kristin-chenoweth.jpg' },
    { name: 'Michele Fitzgerald', tribe: 'Faithful', occupation: 'Survivor: Kaôh Rōng', photo_url: '/cast-photos/t5-michele-fitzgerald.jpg' },
    { name: 'Q Burdette', tribe: 'Faithful', occupation: 'Survivor 46', photo_url: '/cast-photos/t5-q-burdette.jpg' },
    { name: 'Rachel Robinson', tribe: 'Faithful', occupation: 'Road Rules: Campus Crawl', photo_url: '/cast-photos/t5-rachel-robinson.jpg' },
    { name: 'Rashad Jennings', tribe: 'Faithful', occupation: 'Former NFL player', photo_url: '/cast-photos/t5-rashad-jennings.jpg' },
    { name: 'Taylor Hale', tribe: 'Faithful', occupation: 'Big Brother 24', photo_url: '/cast-photos/t5-taylor-hale.jpg' },
    { name: 'Whitney Leavitt', tribe: 'Faithful', occupation: 'The Secret Lives of Mormon Wives', photo_url: '/cast-photos/t5-whitney-leavitt.jpg' },
  ],
  scoringRules: TRAITORS_RULES,
  league: { name: 'Original League', invite_code: 'ogt5' },
};

export default seed;
