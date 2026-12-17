import { Router, Request, Response } from 'express';
import pool from '../db';
import { ActorRequest, actorOf, leagueCommissioner } from '../lib/access';
import crypto from 'crypto';

const router = Router();

const MAX_LEAGUES_PER_PERSON = 10;

function generateInviteCode(): string {
  return crypto.randomBytes(4).toString('hex');
}

const LEAGUE_SELECT = `
  SELECT l.*, s.season_number, s.name as season_name, s.cast_count, s.is_complete as season_complete,
    s.current_episode, sh.name as show_name, sh.slug as show_slug,
    (SELECT COUNT(*)::int FROM teams t WHERE t.league_id = l.id) as team_count,
    (SELECT p.name FROM people p WHERE p.id = l.commissioner_id) as commissioner_name
  FROM leagues l
  JOIN seasons s ON s.id = l.season_id
  JOIN shows sh ON sh.id = s.show_id
`;

// List leagues for a season
router.get('/seasons/:seasonId/leagues', async (req: Request, res: Response) => {
  try {
    const result = await pool.query(`${LEAGUE_SELECT} WHERE l.season_id = $1 ORDER BY l.id`, [req.params.seasonId]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch leagues' });
  }
});

// Create league for a season
// The site owner, or a person the site owner made a commissioner (who then runs the new league).
router.post('/seasons/:seasonId/leagues', async (req: Request, res: Response) => {
  const { seasonId } = req.params;
  const { name, invite_code } = req.body;
  const actor = await actorOf(req).catch(() => null);
  if (!actor) {
    res.status(401).json({ error: 'Sign in first' });
    return;
  }
  if (!actor.admin && !actor.person.can_commission) {
    res.status(403).json({ error: 'Ask Nathan to make you a commissioner first' });
    return;
  }
  if (!actor.admin) {
    const mine = await pool.query('SELECT COUNT(*)::int AS n FROM leagues WHERE commissioner_id = $1', [actor.person.id]);
    if (mine.rows[0].n >= MAX_LEAGUES_PER_PERSON) {
      res.status(409).json({ error: `You already run ${MAX_LEAGUES_PER_PERSON} leagues` });
      return;
    }
  }
  if (!name) {
    res.status(400).json({ error: 'name is required' });
    return;
  }
  const seasonCheck = await pool.query('SELECT id FROM seasons WHERE id = $1', [seasonId]);
  if (seasonCheck.rows.length === 0) {
    res.status(404).json({ error: 'Season not found' });
    return;
  }
  const code = (invite_code || generateInviteCode()).toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'INSERT INTO leagues (season_id, name, invite_code, commissioner_id) VALUES ($1, $2, $3, $4) RETURNING *',
      [seasonId, String(name).trim().slice(0, 100), code, actor.admin ? null : actor.person.id]
    );
    await client.query(
      'INSERT INTO draft_state (league_id, is_active, is_complete, current_pick) VALUES ($1, false, false, 1)',
      [result.rows[0].id]
    );
    await client.query('COMMIT');
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      res.status(409).json({ error: 'That invite code is already taken' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to create league' });
  } finally {
    client.release();
  }
});

// Get league by ID
router.get('/leagues/:leagueId(\\d+)', async (req: Request, res: Response) => {
  try {
    const result = await pool.query(`${LEAGUE_SELECT} WHERE l.id = $1`, [req.params.leagueId]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'League not found' });
      return;
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch league' });
  }
});

// Look up league by invite code
router.get('/leagues/join/:inviteCode', async (req: Request, res: Response) => {
  try {
    const result = await pool.query(`${LEAGUE_SELECT} WHERE l.invite_code = $1`, [req.params.inviteCode]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'League not found' });
      return;
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch league' });
  }
});

// Update league
// body: { name?, commissioner_id? }. Handing a league to someone else (commissioner_id, null = the site owner) is the site owner's call.
router.patch('/leagues/:leagueId', leagueCommissioner, async (req: ActorRequest, res: Response) => {
  try {
    const { name, commissioner_id } = req.body;
    const handOver = commissioner_id !== undefined;
    if (!name && !handOver) {
      res.status(400).json({ error: 'Provide name to update' });
      return;
    }
    if (handOver && !req.actor!.admin) {
      res.status(403).json({ error: 'Only Nathan can change who runs a league' });
      return;
    }
    if (handOver && commissioner_id !== null) {
      const p = await pool.query('SELECT 1 FROM people WHERE id = $1 AND can_commission', [commissioner_id]);
      if (p.rows.length === 0) {
        res.status(400).json({ error: 'That person is not a commissioner' });
        return;
      }
    }
    const result = await pool.query(
      'UPDATE leagues SET name = COALESCE($1, name), commissioner_id = CASE WHEN $2 THEN $3::int ELSE commissioner_id END WHERE id = $4 RETURNING *',
      [name ? String(name).trim().slice(0, 100) : null, handOver, handOver ? commissioner_id : null, req.params.leagueId],
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'League not found' });
      return;
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update league' });
  }
});

// Delete league
router.delete('/leagues/:leagueId', leagueCommissioner, async (req: Request, res: Response) => {
  try {
    const result = await pool.query('DELETE FROM leagues WHERE id = $1 RETURNING *', [req.params.leagueId]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'League not found' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete league' });
  }
});

export default router;
