import type { PlayerId } from '../data/fixture';
import type { EloRow } from './elo';

export interface DraftPair {
  /** 1-indexed team / pick number (1..6). */
  team: number;
  picker: EloRow;
  partner: EloRow;
  /** True for the last pair formed automatically when only two players remain. */
  auto: boolean;
  combinedElo: number;
  averageElo: number;
}

export type DraftSlotStatus =
  | { kind: 'on-clock'; pickNumber: number }
  | { kind: 'picked'; team: number; partnerId: PlayerId; auto: boolean }
  | { kind: 'drafted'; team: number; byId: PlayerId; auto: boolean }
  | { kind: 'available' };

export interface DraftSlot {
  /** 1-indexed position in the reverse-Elo draft order (1 = lowest Elo = 1st pick). */
  slot: number;
  /** 1-indexed rank on the Elo table (1 = highest Elo). */
  eloRank: number;
  row: EloRow;
  status: DraftSlotStatus;
}

export interface DraftBoard {
  /** Players in reverse-Elo order (lowest Elo first) with live draft status. */
  slots: DraftSlot[];
  /** Validated explicit partner picks applied so far. */
  validPicks: PlayerId[];
  /** Completed doubles pairs in pick order. */
  pairs: DraftPair[];
  /** Total doubles pairs to form (floor(N / 2)). */
  totalTeams: number;
  /** Lowest-Elo unpicked player currently choosing a partner, or null when complete. */
  onTheClock: EloRow | null;
  /** Next lowest-Elo unpicked player after `onTheClock`, or null. */
  onDeck: EloRow | null;
  /** Eligible partners for `onTheClock`, ordered highest Elo first. */
  available: EloRow[];
  complete: boolean;
}

/**
 * Resolves a reverse-Elo doubles partner draft from `eloRows` (ordered highest
 * to lowest rating, as returned by `computeElo`) and the list of chosen partner
 * IDs so far.
 *
 * At each step the lowest-rated remaining player is on the clock and may pick
 * any other remaining player. Anyone already drafted as a partner is off the
 * board and has their own pick skipped. When only two players remain, they are
 * paired automatically as the final team.
 */
export function computeDraft(eloRows: EloRow[], rawPicks: PlayerId[]): DraftBoard {
  const reverseOrder = [...eloRows].reverse();
  const byId = new Map(eloRows.map((r) => [r.id, r]));
  const eloRankById = new Map(eloRows.map((r, i) => [r.id, i + 1]));
  const totalTeams = Math.floor(eloRows.length / 2);

  const taken = new Set<PlayerId>();
  const validPicks: PlayerId[] = [];
  const pairs: DraftPair[] = [];
  const statusById = new Map<PlayerId, DraftSlotStatus>();

  const recordPair = (picker: EloRow, partner: EloRow, auto: boolean) => {
    const team = pairs.length + 1;
    const combinedElo = picker.rating + partner.rating;
    pairs.push({
      team,
      picker,
      partner,
      auto,
      combinedElo,
      averageElo: combinedElo / 2,
    });
    taken.add(picker.id);
    taken.add(partner.id);
    statusById.set(picker.id, { kind: 'picked', team, partnerId: partner.id, auto });
    statusById.set(partner.id, { kind: 'drafted', team, byId: picker.id, auto });
  };

  for (const partnerId of rawPicks) {
    const remainingCount = reverseOrder.length - taken.size;
    // Stop if fewer than 3 players remain (2 remaining are paired automatically).
    if (remainingCount <= 2) break;
    const picker = reverseOrder.find((r) => !taken.has(r.id));
    const partner = byId.get(partnerId);
    if (!picker || !partner || partner.id === picker.id || taken.has(partner.id)) continue;
    validPicks.push(partner.id);
    recordPair(picker, partner, false);
  }

  const remainingReverse = reverseOrder.filter((r) => !taken.has(r.id));
  if (remainingReverse.length === 2) {
    recordPair(remainingReverse[0], remainingReverse[1], true);
  }

  const stillFree = reverseOrder.filter((r) => !taken.has(r.id));
  const complete = stillFree.length < 2;
  const onTheClock = complete ? null : stillFree[0];
  const onDeck = complete ? null : (stillFree[1] ?? null);

  if (onTheClock) {
    statusById.set(onTheClock.id, { kind: 'on-clock', pickNumber: pairs.length + 1 });
  }

  const available = onTheClock
    ? eloRows.filter((r) => !taken.has(r.id) && r.id !== onTheClock.id)
    : [];

  const slots: DraftSlot[] = reverseOrder.map((row, idx) => ({
    slot: idx + 1,
    eloRank: eloRankById.get(row.id)!,
    row,
    status: statusById.get(row.id) ?? { kind: 'available' },
  }));

  return {
    slots,
    validPicks,
    pairs,
    totalTeams,
    onTheClock,
    onDeck,
    available,
    complete,
  };
}
