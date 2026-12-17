import { Router, Request, Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import pool from '../db';
import { authMiddleware } from '../middleware/auth';
import { resolvePlayer, normalizeName as normalize } from '../lib/players';
import { fetchWikitext, parseSeason, episodeFacts, describeFacts } from '../lib/wikipedia';
import { showProfile } from '../lib/showProfiles';
import { proposalsFromWikipedia, Proposal, Eliminated, RosterForWiki, WIKI_EVENT_TYPES } from '../lib/wikipediaProposals';

/**
 * Scoring extraction: turn an episode into *proposed* scoring events for the commissioner to review.
 * Two sources, merged:
 *   - Wikipedia's season page (voting history + challenge tables) parsed deterministically — votes,
 *     tribe/individual wins, journeys, Shot in the Dark, fire-making, jury votes. Always right when present.
 *   - Recaps (EW, Parade, pasted notes) read by Claude for the narrative-only things: idols found, food,
 *     alliances. Claude is handed the Wikipedia facts as ground truth and told not to re-emit them.
 * Nothing is written here — the admin confirms and the batch endpoint commits.
 */
const router = Router();
const MODEL = 'claude-opus-5';

const EXTRACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['events', 'eliminated', 'alliances', 'summary', 'warnings'],
  properties: {
    events: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['player', 'event_type', 'count', 'evidence', 'confidence'],
        properties: {
          player: { type: 'string', description: 'Exact cast name from the roster' },
          event_type: { type: 'string', description: 'Exact event_type from the rules list' },
          count: { type: 'integer', description: 'How many times it applies (e.g. votes received), at least 1' },
          evidence: { type: 'string', description: 'Short quote or paraphrase from the source' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
    eliminated: {
      type: 'array',
      description: 'Players voted out or otherwise eliminated this episode, in boot order',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['player', 'votes_received', 'had_idol', 'how'],
        properties: {
          player: { type: 'string' },
          votes_received: { type: 'integer' },
          had_idol: { type: 'boolean', description: 'Went home holding an unplayed idol' },
          how: { type: 'string', description: 'How they left, in the show\'s own words: voted out / banished / murdered / medevac / quit / fire-making / rocks' },
        },
      },
    },
    alliances: {
      type: 'array',
      description: 'Alliances, voting blocs and named pairs/trios shown this episode (new, changed or broken)',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'members', 'status', 'evidence', 'confidence'],
        properties: {
          name: { type: 'string', description: 'The name used on screen or in the recap, or a short descriptive one (e.g. "Devin / Brady bromance")' },
          members: { type: 'array', items: { type: 'string' }, description: 'Exact cast names, at least 2' },
          status: { type: 'string', enum: ['new', 'updated', 'dissolved'], description: 'new = first seen this episode; updated = an existing alliance whose members changed; dissolved = broke up this episode' },
          evidence: { type: 'string', description: 'Short quote or paraphrase from the source' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
    summary: { type: 'string', description: '2-4 sentence factual summary of the episode' },
    warnings: { type: 'array', items: { type: 'string' }, description: 'Anything ambiguous or unverifiable that the commissioner should check' },
  },
} as const;

interface Extracted {
  events: { player: string; event_type: string; count: number; evidence: string; confidence: 'high' | 'medium' | 'low' }[];
  eliminated: { player: string; votes_received: number; had_idol: boolean; how: string }[];
  alliances: { name: string; members: string[]; status: 'new' | 'updated' | 'dissolved'; evidence: string; confidence: 'high' | 'medium' | 'low' }[];
  summary: string;
  warnings: string[];
}

// POST /api/seasons/:seasonId/scoring/extract  { episode, urls?: string[], text?: string }
router.post('/seasons/:seasonId/scoring/extract', authMiddleware, async (req: Request, res: Response) => {
  const seasonId = parseInt(req.params.seasonId as string);
  const { episode, urls = [], text = '', wikipedia = true } = req.body || {};
  if (!episode) { res.status(400).json({ error: 'episode is required' }); return; }
  const cleanUrls: string[] = (Array.isArray(urls) ? urls : []).map((u: string) => String(u).trim()).filter((u: string) => /^https?:\/\//i.test(u)).slice(0, 6);
  const wantWiki = wikipedia !== false;
  if (!wantWiki && cleanUrls.length === 0 && !String(text).trim()) { res.status(400).json({ error: 'Provide an article URL or pasted text, or enable Wikipedia' }); return; }
  const apiKey = process.env.ANTHROPIC_API_KEY;

  try {
    const seasonRes = await pool.query(`
      SELECT s.*, sh.name as show_name, sh.slug as show_slug FROM seasons s JOIN shows sh ON sh.id = s.show_id WHERE s.id = $1
    `, [seasonId]);
    if (seasonRes.rows.length === 0) { res.status(404).json({ error: 'Season not found' }); return; }
    const season = seasonRes.rows[0];
    const profile = showProfile(season.show_slug);
    const wikiTitle = typeof wikipedia === 'string' && wikipedia.trim() ? wikipedia.trim() : profile.wikipediaTitle(season.season_number);
    // Shows whose Wikipedia tables we can parse get exact facts from them; for the rest the page is one more source for Claude.
    const useWiki = wantWiki && profile.wikipediaTables && Boolean(wikiTitle);
    if (wantWiki && !profile.wikipediaTables && wikiTitle && cleanUrls.length < 6) {
      cleanUrls.unshift(`https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitle.replace(/ /g, '_'))}`);
    }
    const useClaude = cleanUrls.length > 0 || Boolean(String(text).trim());
    if (!useWiki && !useClaude) { res.status(400).json({ error: 'Provide an article URL or pasted text' }); return; }
    if (useClaude && !apiKey) { res.status(500).json({ error: 'ANTHROPIC_API_KEY not configured' }); return; }
    const playersRes = await pool.query(`
      SELECT p.id, p.name, p.nickname, p.tribe, p.is_eliminated, p.placement,
        (SELECT t.name FROM tribe_history th JOIN tribes t ON t.id = th.tribe_id WHERE th.player_id = p.id ORDER BY th.id LIMIT 1) as original_tribe
      FROM players p WHERE p.season_id = $1 ORDER BY p.name`, [seasonId]);
    const players = playersRes.rows;
    const rulesRes = await pool.query('SELECT event_type, points, description, is_variable FROM scoring_rules WHERE show_id = $1 ORDER BY id', [season.show_id]);
    const rules = rulesRes.rows;
    const tribesRes = await pool.query('SELECT name FROM tribes WHERE season_id = $1 AND is_active', [seasonId]);
    const alliancesRes = await pool.query(`
      SELECT a.id, a.name, a.is_active, a.formed_episode,
        COALESCE(array_agg(p.name ORDER BY p.name) FILTER (WHERE p.id IS NOT NULL), '{}') as members
      FROM alliances a
      LEFT JOIN alliance_members am ON am.alliance_id = a.id
      LEFT JOIN players p ON p.id = am.player_id
      WHERE a.season_id = $1 GROUP BY a.id ORDER BY a.id`, [seasonId]);
    const knownAlliances: { id: number; name: string; is_active: boolean; formed_episode: number | null; members: string[] }[] = alliancesRes.rows;

    // ── Wikipedia: deterministic facts ──
    const warnings: string[] = [];
    let wikiProposals: Proposal[] = [];
    let wikiEliminated: Eliminated[] = [];
    let wikiInfo: { title: string; facts: string } | null = null;
    if (useWiki) {
      const title = wikiTitle;
      try {
        const wikitext = await fetchWikitext(title);
        const wikiSeason = parseSeason(wikitext);
        warnings.push(...wikiSeason.warnings);
        const facts = episodeFacts(wikiSeason, Number(episode));
        if (!facts || (!facts.tribals.length && !facts.reward.length && !facts.immunity.length)) {
          warnings.push(`Wikipedia ("${title}") has nothing for episode ${episode} yet — editors usually fill the tables within a day of airing.`);
        } else {
          const outRes = await pool.query(`SELECT player_id, episode FROM scoring_events se JOIN players p ON p.id = se.player_id WHERE p.season_id = $1 AND se.event_type = 'placement'`, [seasonId]);
          const outEp = new Map<number, number>(outRes.rows.map((r: any) => [r.player_id, r.episode]));
          const idolRes = await pool.query('SELECT player_id FROM game_idols WHERE season_id = $1 AND is_active AND played_episode IS NULL', [seasonId]);
          const idolHolders = new Set<number>(idolRes.rows.map((r: any) => r.player_id));
          const rosterForWiki: RosterForWiki[] = players.map((p: any) => ({ id: p.id, name: p.name, nickname: p.nickname, tribe: p.tribe, out_episode: outEp.get(p.id) ?? null, has_idol: idolHolders.has(p.id) }));
          const built = proposalsFromWikipedia(facts, wikiSeason.jury, rosterForWiki, rules.map((r: any) => r.event_type));
          wikiProposals = built.proposals;
          wikiEliminated = built.eliminated;
          warnings.push(...built.warnings);
          wikiInfo = { title, facts: describeFacts(facts, wikiSeason.jury) };
        }
      } catch (err: any) {
        warnings.push(`Could not read Wikipedia ("${title}"): ${err.message}. Proposals below come from the recaps only.`);
      }
    }

    if (!useClaude) {
      res.json({
        episode,
        proposals: wikiProposals,
        eliminated: wikiEliminated,
        alliances: [],
        summary: wikiInfo ? `Scored from Wikipedia's "${wikiInfo.title}" tables. Paste a recap to also catch idols, food and alliances.` : 'Nothing could be read from Wikipedia for this episode.',
        warnings,
        usage: { input_tokens: 0, output_tokens: 0, model: 'wikipedia' },
        wikipedia: wikiInfo,
      });
      return;
    }

    const roster = players.map((p: any) => `- ${p.name}${p.nickname ? ` ("${p.nickname}")` : ''} — current tribe ${p.tribe}${p.original_tribe && p.original_tribe !== p.tribe ? `, started on ${p.original_tribe}` : ''}${p.is_eliminated ? ` (already out, placed ${p.placement})` : ''}`).join('\n');
    const ruleList = rules.map((r: any) => `- ${r.event_type}: ${r.description} (${r.is_variable ? 'variable' : `${parseFloat(r.points) > 0 ? '+' : ''}${parseFloat(r.points)}`})`).join('\n');
    const allianceList = knownAlliances.length
      ? knownAlliances.map(a => `- "${a.name}"${a.formed_episode ? ` (formed ep ${a.formed_episode})` : ''}${a.is_active ? '' : ' [dissolved]'}: ${a.members.join(', ') || 'no members'}`).join('\n')
      : '(none recorded yet)';

    const system = `You extract fantasy-league scoring events from ${season.show_name} episode recaps. Be precise and conservative: only record what the sources clearly state. Use exact names from the roster and exact event_type values from the rules. If the sources disagree or something is unclear, leave it out and add a warning instead of guessing.

Season: ${season.show_name} ${season.season_number}${season.name ? ` (${season.name})` : ''}. Cast size: ${season.cast_count}. Active groups: ${tribesRes.rows.map((t: any) => t.name).join(', ') || 'one group'}.

ROSTER
${roster}

SCORING RULES (event_type: meaning)
${ruleList}

HOW TO APPLY THE RULES
${profile.guidance}
- Only use rules that exist in the list. Never invent players.
${wikiInfo ? `
VERIFIED FACTS FROM WIKIPEDIA (ground truth — trust these over the recaps if they disagree)
${wikiInfo.facts}
These are already scored: do NOT emit any of these event types: ${WIKI_EVENT_TYPES.join(', ')}. Do not list the boot in "eliminated" either (already known). Focus on what only the recap shows: idols/advantages found or played, food, coin flips, journey task outcomes, and alliances.` : ''}

ALLIANCES (tracked separately from scoring — they are not events)
Known alliances so far:
${allianceList}
Report every alliance, voting bloc, pair or trio the sources describe as working together this episode, with its members. Reuse a known alliance's exact name and status "updated" if its membership changed or the sources add members; use "dissolved" if it broke up; use "new" for anything not in the list. Do not re-report a known alliance whose membership is unchanged. Prefer the name used on screen or in the recap; otherwise a short descriptive name.`;

    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (cleanUrls.length) {
      content.push({ type: 'text', text: `Episode ${episode} sources to read (fetch each one):\n${cleanUrls.map(u => `- ${u}`).join('\n')}` });
    }
    if (String(text).trim()) {
      content.push({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: String(text).slice(0, 200000) }, title: `Pasted notes for episode ${episode}` });
    }
    content.push({ type: 'text', text: `Extract every scoring event for Episode ${episode} from the sources above. Go through every rule in the list and record each time it applies: challenges and missions, every vote cast at ${profile.terms.council} (who received how many, who voted for the person who left), powers and advantages found or played, milestones if this is that episode, and everyone who left the game. Also list the alliances described in the sources. Return the structured result.` });

    const client = new Anthropic({ apiKey: apiKey! });
    const tools: Anthropic.Beta.BetaToolUnion[] = cleanUrls.length
      ? [{ type: 'web_fetch_20260209', name: 'web_fetch', max_uses: cleanUrls.length + 2, max_content_tokens: 60000 }]
      : [];

    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content }],
      tools,
      output_config: { format: { type: 'json_schema', schema: EXTRACTION_SCHEMA as unknown as Record<string, unknown> }, effort: 'high' },
    });
    const message = await stream.finalMessage();

    if (message.stop_reason === 'refusal') {
      res.status(422).json({ error: 'The model declined this request. Try pasting the article text instead of a link.' });
      return;
    }
    const textOut = message.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
    let parsed: Extracted;
    try {
      parsed = JSON.parse(textOut);
    } catch {
      res.status(502).json({ error: 'Could not parse the extraction result. Try again or paste the text.' });
      return;
    }

    const fetchErrors = message.content
      .filter((b: any) => b.type === 'web_fetch_tool_result' && b.content && !Array.isArray(b.content) && b.content.type === 'web_fetch_tool_result_error')
      .map((b: any) => `Could not fetch a source (${b.content.error_code}). Paste its text instead.`);

    const ruleSet = new Set(rules.map((r: any) => r.event_type));
    const wikiTypes = new Set(wikiInfo ? WIKI_EVENT_TYPES : []);
    const claudeProposals: Proposal[] = parsed.events
      .filter(e => !wikiTypes.has(e.event_type)) // Wikipedia already decided these
      .map(e => {
        const player = resolvePlayer(e.player, players);
        const known = ruleSet.has(e.event_type);
        return {
          player_id: player?.id ?? null,
          player_name: player?.name ?? e.player,
          event_type: e.event_type,
          count: Math.max(1, Math.min(20, e.count || 1)),
          evidence: e.evidence,
          confidence: e.confidence,
          problem: !player ? `Unknown player "${e.player}"` : !known ? `Unknown rule "${e.event_type}"` : null,
          source: 'claude' as const,
        };
      });
    const proposals = [...wikiProposals, ...claudeProposals];
    const claudeEliminated: Eliminated[] = parsed.eliminated.map(el => {
      const player = resolvePlayer(el.player, players);
      return { ...el, player_id: player?.id ?? null, player_name: player?.name ?? el.player };
    });
    const eliminated = wikiEliminated.length ? wikiEliminated : claudeEliminated;

    const alliances = (parsed.alliances || []).map(a => {
      const members = a.members.map(name => {
        const player = resolvePlayer(name, players);
        return { player_id: player?.id ?? null, player_name: player?.name ?? name };
      });
      const existing = knownAlliances.find(k => normalize(k.name) === normalize(a.name)) || null;
      const unknown = members.filter(m => !m.player_id).map(m => m.player_name);
      return {
        name: a.name,
        status: a.status,
        existing_id: existing?.id ?? null,
        members,
        evidence: a.evidence,
        confidence: a.confidence,
        problem: unknown.length ? `Unknown player${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}` : members.filter(m => m.player_id).length < 2 ? 'Fewer than two known members' : null,
      };
    });

    res.json({
      episode,
      proposals,
      eliminated,
      alliances,
      summary: parsed.summary,
      warnings: [...warnings, ...fetchErrors, ...(parsed.warnings || [])],
      usage: { input_tokens: message.usage.input_tokens, output_tokens: message.usage.output_tokens, model: message.model },
      wikipedia: wikiInfo,
    });
  } catch (err: any) {
    if (err instanceof Anthropic.APIError) {
      console.error('Extraction API error:', err.status, err.message);
      res.status(502).json({ error: `Claude API error (${err.status}): ${err.message}` });
      return;
    }
    console.error('Extraction error:', err);
    res.status(500).json({ error: err.message || 'Extraction failed' });
  }
});

export default router;
