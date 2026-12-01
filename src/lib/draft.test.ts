import { describe, expect, it } from 'vitest';
import { computeDraft } from './draft';
import { computeElo } from './elo';
import { PUBLISHED } from './storage';
import { derive } from './tournament';

describe('computeDraft', () => {
  const state = PUBLISHED!;
  const ids = state.players.map((p) => p.id);
  const elo = computeElo(derive(state), ids);

  it('gives Savo (lowest Elo) the 1st pick and orders all 12 slots in reverse Elo', () => {
    const board = computeDraft(elo.rows, []);
    expect(board.totalTeams).toBe(6);
    expect(board.complete).toBe(false);
    expect(board.onTheClock?.id).toBe('savo');
    expect(board.onDeck?.id).toBe('fazz');
    expect(board.slots[0]).toMatchObject({
      slot: 1,
      eloRank: 12,
      status: { kind: 'on-clock', pickNumber: 1 },
    });
    expect(board.slots[0].row.id).toBe('savo');
    expect(board.slots[11].row.id).toBe('tmog');
    // Highest-Elo candidates appear first in the available partner pool.
    expect(board.available.map((r) => r.id)).toEqual([
      'tmog',
      'ass',
      'ritz',
      'shlok',
      'garch',
      'abi',
      'abhi',
      'kuvindu',
      'hitesh',
      'vik',
      'fazz',
    ]);
  });

  it('skips the turn of anyone already drafted as a partner', () => {
    // Pick 1: Savo picks Fazz (#2 in draft order). Fazz's turn is skipped so Vik gets Pick #2.
    const board = computeDraft(elo.rows, ['fazz']);
    expect(board.pairs).toHaveLength(1);
    expect(board.pairs[0]).toMatchObject({
      team: 1,
      auto: false,
    });
    expect(board.pairs[0].picker.id).toBe('savo');
    expect(board.pairs[0].partner.id).toBe('fazz');
    expect(board.slots[1].status).toEqual({ kind: 'drafted', team: 1, byId: 'savo', auto: false });
    expect(board.onTheClock?.id).toBe('vik');
    expect(board.available.some((r) => r.id === 'savo' || r.id === 'fazz' || r.id === 'vik')).toBe(false);
  });

  it('auto-pairs the final 2 players once 5 picks are made', () => {
    const board = computeDraft(elo.rows, ['tmog', 'ass', 'ritz', 'shlok', 'garch']);
    expect(board.validPicks).toEqual(['tmog', 'ass', 'ritz', 'shlok', 'garch']);
    expect(board.complete).toBe(true);
    expect(board.onTheClock).toBeNull();
    expect(board.available).toEqual([]);
    expect(board.pairs).toHaveLength(6);
    expect(board.pairs.map((p) => [p.picker.id, p.partner.id, p.auto])).toEqual([
      ['savo', 'tmog', false],
      ['fazz', 'ass', false],
      ['vik', 'ritz', false],
      ['hitesh', 'shlok', false],
      ['kuvindu', 'garch', false],
      ['abhi', 'abi', true],
    ]);
  });

  it('ignores self-picks, duplicate picks, unknown IDs, and extra picks past completion', () => {
    const board = computeDraft(elo.rows, [
      'savo', // invalid: self-pick
      'nobody', // invalid: unknown
      'tmog', // valid #1 (savo + tmog)
      'tmog', // invalid: already drafted
      'ass', // valid #2 (fazz + ass)
      'ritz', // valid #3 (vik + ritz)
      'shlok', // valid #4 (hitesh + shlok)
      'garch', // valid #5 (kuvindu + garch) -> abhi + abi auto-paired
      'abi', // ignored: already complete
    ]);
    expect(board.validPicks).toEqual(['tmog', 'ass', 'ritz', 'shlok', 'garch']);
    expect(board.complete).toBe(true);
    expect(board.pairs).toHaveLength(6);
  });
});
