import { useEffect, useMemo, useRef, useState } from 'react';
import { RR_MATCHES, SESSION_BY_KEY, type PlayerId } from '../data/fixture';
import { computeDraft, type DraftPair, type DraftSlot } from '../lib/draft';
import { computeElo, type EloRow } from '../lib/elo';
import { copyText, draftText } from '../lib/share';
import { STORAGE_KEY } from '../lib/storage';
import { Card, speak } from '../components/ui';
import { useStore, useToast } from '../store';

const DRAFT_STORAGE_KEY = `${STORAGE_KEY}:draft-picks`;

function parsePicksParam(raw: string | null): PlayerId[] | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function loadSavedPicks(): PlayerId[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function DraftPage() {
  const { state, d, name } = useStore();
  const toast = useToast();
  const stageRef = useRef<HTMLDivElement>(null);

  const playerIds = useMemo(() => state.players.map((p) => p.id), [state.players]);
  const elo = useMemo(() => computeElo(d, playerIds), [d, playerIds]);
  const eloRankById = useMemo(() => new Map(elo.rows.map((r, i) => [r.id, i + 1])), [elo.rows]);
  const rrRowById = useMemo(() => new Map(d.rrStandings.map((r) => [r.id, r])), [d.rrStandings]);

  const readUrlPicks = () => parsePicksParam(new URLSearchParams(location.hash.split('?')[1] ?? '').get('picks'));
  const [picks, setPicks] = useState<PlayerId[]>(() => readUrlPicks() ?? loadSavedPicks());
  const [poolSort, setPoolSort] = useState<'elo' | 'order'>('elo');

  // Adopt shared #/draft?picks=... links navigated to via address bar or history.
  useEffect(() => {
    const onHash = () => {
      const fromUrl = readUrlPicks();
      if (fromUrl !== null) setPicks(fromUrl);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const board = useMemo(() => computeDraft(elo.rows, picks), [elo.rows, picks]);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(board.validPicks));
    } catch {
      /* storage unavailable */
    }
    const desiredHash = board.validPicks.length ? `#/draft?picks=${board.validPicks.join(',')}` : '#/draft';
    if (location.hash !== desiredHash && location.hash.startsWith('#/draft')) {
      history.replaceState(null, '', `${location.pathname}${location.search}${desiredHash}`);
    }
  }, [board.validPicks]);

  const h2hSummary = (a: PlayerId, b: PlayerId): string | null => {
    const match = RR_MATCHES.find((m) => {
      const rm = d.matches[m.id];
      return (rm.homeId === a && rm.awayId === b) || (rm.homeId === b && rm.awayId === a);
    });
    if (!match) return null;
    const rm = d.matches[match.id];
    const r = rm.result;
    if (!r || r.walkover || !rm.winnerId) return null;
    const round = SESSION_BY_KEY[match.sessionKey].shortLabel;
    return `Cup ${round}: ${name(rm.winnerId)} ${Math.max(r.home, r.away)}–${Math.min(r.home, r.away)}`;
  };

  const pickPartner = (partnerId: PlayerId) => {
    const prev = board.validPicks;
    const next = [...prev, partnerId];
    const nextBoard = computeDraft(elo.rows, next);
    setPicks(nextBoard.validPicks);

    const lastExplicit = nextBoard.pairs.find((p) => !p.auto && p.partner.id === partnerId);
    const autoPair = nextBoard.pairs.find((p) => p.auto);
    if (lastExplicit && autoPair && nextBoard.complete) {
      toast(
        `Team ${lastExplicit.team}: ${name(lastExplicit.picker.id)} & ${name(lastExplicit.partner.id)} · Team ${autoPair.team}: ${name(autoPair.picker.id)} & ${name(autoPair.partner.id)}`,
        () => setPicks(prev),
      );
    } else if (lastExplicit) {
      toast(`Team ${lastExplicit.team}: ${name(lastExplicit.picker.id)} & ${name(lastExplicit.partner.id)}`, () =>
        setPicks(prev),
      );
    }
  };

  const undoLast = () => {
    if (!board.validPicks.length) return;
    setPicks(board.validPicks.slice(0, -1));
  };

  const resetDraft = () => {
    const prev = board.validPicks;
    if (!prev.length) return;
    setPicks([]);
    toast('Draft cleared', () => setPicks(prev));
  };

  const announce = () => {
    const text = board.complete
      ? `Doubles teams are set. ${board.pairs
          .map((p) => `Team ${p.team}: ${name(p.picker.id)} and ${name(p.partner.id)}.`)
          .join(' ')}`
      : board.onTheClock
        ? `Pick ${board.pairs.length + 1}. ${name(board.onTheClock.id)} is on the clock.`
        : '';
    if (text && !speak(text)) toast("This browser can't do text-to-speech");
  };

  const shareUrl = () => {
    const query = board.validPicks.length ? `?picks=${board.validPicks.join(',')}` : '';
    return `${location.origin}${location.pathname}${location.search}#/draft${query}`;
  };

  const sortedAvailable: EloRow[] = useMemo(() => {
    if (poolSort === 'order') return [...board.available].reverse();
    return board.available;
  }, [board.available, poolSort]);

  const avgElos = board.pairs.map((p) => p.averageElo);
  const minAvg = avgElos.length ? Math.min(...avgElos) : 0;
  const maxAvg = avgElos.length ? Math.max(...avgElos) : 0;

  return (
    <div className="page">
      <div className="page-head">
        <h1>Doubles draft</h1>
        <span className="muted">
          Reverse Elo order · lowest rating picks first · {board.pairs.length} of {board.totalTeams} teams set
        </span>
        <div className="draft-head-actions">
          <button
            id="draft-undo-btn"
            className="btn btn-ghost btn-sm"
            disabled={!board.validPicks.length}
            onClick={undoLast}
            title="Undo the most recent partner pick"
          >
            ↩ Undo
          </button>
          <button
            id="draft-copy-teams-btn"
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              const ok = await copyText(draftText(board, name));
              toast(ok ? 'Doubles teams copied, ready for the group chat' : "Couldn't copy");
            }}
          >
            Copy for group chat
          </button>
          <button
            id="draft-copy-link-btn"
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              const ok = await copyText(shareUrl());
              toast(ok ? 'Shareable draft link copied' : "Couldn't copy link");
            }}
            title="Copy a link carrying the current picks so anyone opening it sees the same teams"
          >
            Copy link
          </button>
          <button
            id="draft-fullscreen-btn"
            className="btn btn-ghost btn-sm"
            onClick={() => stageRef.current?.requestFullscreen?.().catch(() => {})}
            title="Show the draft board full screen"
          >
            ⛶ Full screen
          </button>
          {board.validPicks.length > 0 && (
            <button id="draft-reset-btn" className="btn btn-danger-ghost btn-sm" onClick={resetDraft}>
              Reset
            </button>
          )}
        </div>
      </div>

      <div ref={stageRef} className="draft-stage">
        <div className="draft-layout">
          <div className="draft-main">
            {board.onTheClock ? (
              <section className="draft-banner" aria-live="polite">
                <div className="draft-banner-main">
                  <div className="eyebrow">
                    Pick {board.pairs.length + 1} of {Math.max(1, board.totalTeams - 1)} · Reverse Elo draft
                  </div>
                  <div className="draft-clock-headline">
                    <span className="draft-clock-name">{name(board.onTheClock.id)}</span>
                    <span className="draft-clock-sub">is on the clock</span>
                  </div>
                  <div className="draft-clock-meta">
                    <span className="tag tag-live">{Math.round(board.onTheClock.rating)} Elo</span>
                    <span className="muted small">
                      #{eloRankById.get(board.onTheClock.id)} on Elo · {board.available.length} eligible partners left
                    </span>
                  </div>
                  <div className="progress" aria-label={`${board.pairs.length} of ${board.totalTeams} teams formed`}>
                    <div
                      className="progress-bar"
                      style={{ width: `${(board.pairs.length / Math.max(1, board.totalTeams)) * 100}%` }}
                    />
                  </div>
                </div>
                <div className="draft-banner-side">
                  {board.onDeck && (
                    <div className="draft-ondeck">
                      <span className="eyebrow">Up next (if unpicked)</span>
                      <strong>{name(board.onDeck.id)}</strong>
                      <span className="muted small">{Math.round(board.onDeck.rating)} Elo</span>
                    </div>
                  )}
                  <button id="draft-announce-btn" className="btn btn-sm" onClick={announce}>
                    📣 Call pick
                  </button>
                </div>
              </section>
            ) : (
              <section className="draft-banner draft-banner-done" aria-live="polite">
                <div className="draft-banner-main">
                  <div className="eyebrow">All {board.totalTeams} doubles pairings confirmed</div>
                  <div className="draft-clock-headline">
                    <span className="draft-clock-name">Draft complete</span>
                  </div>
                  {board.pairs.length > 1 && (
                    <div className="muted small">
                      Team average Elo range: <strong>{Math.round(minAvg)}</strong>–<strong>{Math.round(maxAvg)}</strong>{' '}
                      ({Math.round(maxAvg - minAvg)} pt spread across the field)
                    </div>
                  )}
                </div>
                <div className="draft-banner-side">
                  <button id="draft-announce-done-btn" className="btn btn-sm" onClick={announce}>
                    📣 Read teams
                  </button>
                </div>
              </section>
            )}

            <Card
              title="Doubles teams"
              actions={
                <span className="muted small">
                  {board.complete ? 'All 6 pairs locked in' : 'Last 2 unpicked players pair automatically'}
                </span>
              }
            >
              <div className="draft-teams">
                {Array.from({ length: board.totalTeams }, (_, idx) => {
                  const teamNum = idx + 1;
                  const pair = board.pairs[idx];
                  if (pair) {
                    return <TeamCard key={teamNum} pair={pair} name={name} h2h={h2hSummary(pair.picker.id, pair.partner.id)} />;
                  }
                  const active = idx === board.pairs.length && board.onTheClock;
                  return (
                    <div key={teamNum} className={`draft-team draft-team-open ${active ? 'draft-team-active' : ''}`}>
                      <div className="court-top">
                        <span className="court-label">Team {teamNum}</span>
                        {active ? (
                          <span className="tag tag-live">Picking now</span>
                        ) : idx === board.totalTeams - 1 ? (
                          <span className="tag">Final pair</span>
                        ) : null}
                      </div>
                      {active && board.onTheClock ? (
                        <div className="draft-open-body">
                          <span className="draft-open-picker">{name(board.onTheClock.id)}</span>
                          <span className="muted small">&amp; choose a partner below…</span>
                        </div>
                      ) : (
                        <div className="court-free-text">Waiting for pick</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>

            {board.onTheClock && (
              <Card
                title={`Choose ${name(board.onTheClock.id)}’s partner`}
                actions={
                  <div className="seg seg-sm" role="tablist" aria-label="Sort available partners">
                    <button
                      role="tab"
                      aria-selected={poolSort === 'elo'}
                      className={poolSort === 'elo' ? 'on' : ''}
                      onClick={() => setPoolSort('elo')}
                    >
                      Highest Elo
                    </button>
                    <button
                      role="tab"
                      aria-selected={poolSort === 'order'}
                      className={poolSort === 'order' ? 'on' : ''}
                      onClick={() => setPoolSort('order')}
                    >
                      Lowest Elo
                    </button>
                  </div>
                }
              >
                <div className="draft-pool">
                  {sortedAvailable.map((candidate) => {
                    const rr = rrRowById.get(candidate.id);
                    const projectedAvg = (board.onTheClock!.rating + candidate.rating) / 2;
                    const h2h = h2hSummary(board.onTheClock!.id, candidate.id);
                    const isChampion = d.podium.champion === candidate.id;
                    const inFinalFour = d.rrSeeds.final && d.rrSeeds.ids.includes(candidate.id);
                    return (
                      <button
                        key={candidate.id}
                        id={`draft-pick-${candidate.id}`}
                        type="button"
                        className="draft-candidate"
                        onClick={() => pickPartner(candidate.id)}
                      >
                        <div className="draft-cand-top">
                          <span className="draft-cand-rank">#{eloRankById.get(candidate.id)} Elo</span>
                          <span className="draft-cand-elo">{Math.round(candidate.rating)}</span>
                        </div>
                        <div className="draft-cand-name-row">
                          <span className="draft-cand-name">{name(candidate.id)}</span>
                          {isChampion ? (
                            <span className="tag tag-gold">🏆 Champ</span>
                          ) : inFinalFour ? (
                            <span className="tag tag-q">FF</span>
                          ) : null}
                        </div>
                        <div className="draft-cand-meta muted small">
                          {rr && rr.played > 0 ? (
                            <span>
                              Cup RR: {rr.won}–{rr.lost} ({rr.diff >= 0 ? `+${rr.diff}` : rr.diff})
                            </span>
                          ) : (
                            <span>Starts on 1000 Elo</span>
                          )}
                          {h2h && <span>{h2h}</span>}
                        </div>
                        <div className="draft-cand-foot">
                          <span className="draft-proj">
                            Team avg <strong>{Math.round(projectedAvg)}</strong>
                          </span>
                          <span className="draft-pick-cta">Pick {name(candidate.id)} →</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Card>
            )}
          </div>

          <aside className="draft-side">
            <Card
              title="Draft order"
              actions={<span className="muted small">reverse Elo · 1st to 12th</span>}
            >
              <ol className="draft-order-list">
                {board.slots.map((slot) => (
                  <DraftOrderRow key={slot.row.id} slot={slot} onDeckId={board.onDeck?.id ?? null} name={name} />
                ))}
              </ol>
              <p className="muted small legend">
                Order is set by reversing the <a href="#/elo">Round Robin Elo</a> table, so the #12-rated player picks
                1st. Anyone already chosen as a partner joins that team and has their pick turn skipped.
              </p>
            </Card>
          </aside>
        </div>
      </div>
    </div>
  );
}

function TeamCard({
  pair,
  name,
  h2h,
}: {
  pair: DraftPair;
  name: (id: PlayerId | null) => string;
  h2h: string | null;
}) {
  return (
    <article className={`draft-team ${pair.auto ? 'draft-team-auto' : ''}`}>
      <div className="court-top">
        <span className="court-label">Team {pair.team}</span>
        <span className="draft-team-avg" title={`Combined Elo: ${Math.round(pair.combinedElo)}`}>
          Avg <strong>{Math.round(pair.averageElo)}</strong> Elo
        </span>
      </div>
      <div className="draft-pair-names">
        <div className="draft-member">
          <span className="draft-member-name">{name(pair.picker.id)}</span>
          <span className="muted small">
            {Math.round(pair.picker.rating)} · {pair.auto ? 'paired' : `pick #${pair.team}`}
          </span>
        </div>
        <span className="draft-amp" aria-hidden>
          &amp;
        </span>
        <div className="draft-member">
          <span className="draft-member-name">{name(pair.partner.id)}</span>
          <span className="muted small">{Math.round(pair.partner.rating)}</span>
        </div>
      </div>
      <div className="draft-team-foot muted small">
        <span>Combined {Math.round(pair.combinedElo)} Elo</span>
        {pair.auto ? <span className="tag tag-done">Final pair</span> : h2h ? <span>{h2h}</span> : null}
      </div>
    </article>
  );
}

function DraftOrderRow({
  slot,
  onDeckId,
  name,
}: {
  slot: DraftSlot;
  onDeckId: PlayerId | null;
  name: (id: PlayerId | null) => string;
}) {
  const { status, row } = slot;
  const isOnClock = status.kind === 'on-clock';
  const isDrafted = status.kind === 'drafted';
  const isPicked = status.kind === 'picked';
  const isOnDeck = status.kind === 'available' && row.id === onDeckId;

  return (
    <li
      className={[
        'draft-order-row',
        isOnClock ? 'is-clock' : '',
        isPicked ? 'is-picked' : '',
        isDrafted ? 'is-drafted' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span className="draft-slot-num">{slot.slot}</span>
      <div className="draft-slot-body">
        <div className="draft-slot-top">
          <span className="draft-slot-name">{name(row.id)}</span>
          <span className="draft-slot-elo muted small">{Math.round(row.rating)}</span>
        </div>
        <div className="draft-slot-note small">
          {status.kind === 'on-clock' && <span className="tag tag-live">On the clock · Pick #{status.pickNumber}</span>}
          {status.kind === 'picked' && (
            <span className="pos-diff">
              {status.auto ? `Paired with ${name(status.partnerId)}` : `Picked ${name(status.partnerId)}`} · T{status.team}
            </span>
          )}
          {status.kind === 'drafted' && (
            <span className="muted">
              {status.auto ? `Paired with ${name(status.byId)}` : `Picked by ${name(status.byId)} · turn skipped`} · T{status.team}
            </span>
          )}
          {status.kind === 'available' && (
            <span className="muted">{isOnDeck ? 'Up next if unpicked' : 'Available'}</span>
          )}
        </div>
      </div>
    </li>
  );
}
