import { ACTIVE_MODIFIERS, ITEM_IDS, ITEMS } from './items.js';
import type {
  AccusationResolution,
  BombStealOutcome,
  Card,
  ClientGameView,
  GameAction,
  GameState,
  ItemId,
  ModifierId,
  PlayerState,
  PublicPlayerView,
  RevolverPullOutcome,
  ShowdownReport,
} from './types.js';

export const STARTING_CHIPS = 60;
export const MAX_ROUNDS = 7;
export const HAND_SIZE = 5;
export const MAX_ITEMS = 2;
export const RED_LIGHT_ROUND = 4;

function emptyStats(): PlayerState['stats'] {
  return { bluffsSucceeded: 0, caughtLiars: 0, fishKills: 0, clicksSurvived: 0, vestBlocks: 0 };
}

// ── Deterministic PRNG (Mulberry32) ─────────────────────────────────────────

export function nextRand(state: GameState): number {
  let t = (state.rngState += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle<T>(state: GameState, arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand(state) * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function pickRandom<T>(state: GameState, arr: readonly T[]): T {
  return arr[Math.floor(nextRand(state) * arr.length)]!;
}

// ── Deck & Honesty Evaluation ───────────────────────────────────────────────

function makeDeck(state: GameState): Card[] {
  const cards: Card[] = [];
  const push = (kind: Card['kind'], value: number, count: number) => {
    for (let i = 0; i < count; i++) {
      cards.push({ id: `c${++state.nextCardSeq}`, kind, value });
    }
  };
  // 50-card balanced deck: 24 REAL (48%), 13 FAKE (26%), 7 WILD (14%), 6 BOMB (12%)
  push('REAL', 1, 8);
  push('REAL', 2, 9);
  push('REAL', 3, 7);
  push('FAKE', 3, 13);
  push('WILD', 0, 7);
  push('BOMB', 0, 6);
  return shuffle(state, cards);
}

function drawCard(state: GameState): Card {
  if (state.deck.length === 0) {
    state.deck = makeDeck(state);
  }
  return state.deck.pop()!;
}

/**
 * Computes the honest claim range [min, max] if cards contain ONLY REAL and WILD.
 * Returns null if any card is FAKE or BOMB (always dishonest under UV light).
 */
export function honestRange(cards: readonly Card[]): [number, number] | null {
  if (cards.length === 0) return null;
  let min = 0;
  let max = 0;
  for (const c of cards) {
    if (c.kind === 'FAKE' || c.kind === 'BOMB') return null;
    if (c.kind === 'REAL') {
      min += c.value;
      max += c.value;
    } else {
      // WILD can honestly represent $1..$4 (enables dramatic fishing traps!)
      min += 1;
      max += 4;
    }
  }
  return [min, Math.min(9, max)];
}

export function evaluatePile(cards: readonly Card[], claimedAmount: number): {
  isLie: boolean;
  hasBomb: boolean;
} {
  const hasBomb = cards.some((c) => c.kind === 'BOMB');
  const range = honestRange(cards);
  if (!range) return { isLie: true, hasBomb };
  const isLie = claimedAmount < range[0] || claimedAmount > range[1];
  return { isLie, hasBomb };
}

export function minCardsForModifier(modifier: ModifierId): number {
  return modifier === 'MIN_TWO' ? 2 : 1;
}

// ── State Creation & Round Lifecycle ────────────────────────────────────────

export interface SeatConfig {
  seat: number;
  name: string;
  isBot?: boolean;
  botStyle?: PlayerState['botStyle'];
}

export function createGame(configs: SeatConfig[], seed = 20261230, tutorial = false): GameState {
  if (configs.length < 3 || configs.length > 6) {
    throw new Error('需要 3 到 6 位玩家才能开局');
  }
  const state: GameState = {
    seed,
    rngState: seed >>> 0,
    round: 0,
    maxRounds: MAX_ROUNDS,
    phase: 'LOBBY',
    pot: 0,
    modifier: 'STANDARD',
    ghostOptions: null,
    redLight: false,
    deck: [],
    players: configs.map((c) => ({
      seat: c.seat,
      name: c.name,
      isBot: Boolean(c.isBot),
      botStyle: c.botStyle,
      online: true,
      ready: true,
      alive: true,
      eliminatedRound: null,
      chips: STARTING_CHIPS,
      bullets: 1,
      vest: false,
      hand: [],
      items: [],
      shopOffers: [],
      shopDone: false,
      committed: [],
      claimedAmount: null,
      decision: null,
      usedItemThisRound: false,
      peeks: [],
      ghostVote: null,
      ghostPeek: null,
      stats: emptyStats(),
    })),
    itemEvents: [],
    showdown: null,
    winnerSeats: [],
    winReason: '',
    nextCardSeq: 0,
    tutorial,
  };
  state.deck = makeDeck(state);
  beginNextRound(state);
  return state;
}

export function livingPlayers(state: GameState): PlayerState[] {
  return state.players.filter((p) => p.alive);
}

export function ghostPlayers(state: GameState): PlayerState[] {
  return state.players.filter((p) => !p.alive);
}

export function beginNextRound(state: GameState): void {
  state.round += 1;
  state.redLight = state.round >= RED_LIGHT_ROUND;
  state.itemEvents = [];
  state.showdown = null;

  for (const p of state.players) {
    p.committed = [];
    p.claimedAmount = null;
    p.decision = null;
    p.usedItemThisRound = false;
    p.peeks = [];
    p.shopOffers = [];
    p.shopDone = false;
    p.ghostVote = null;
    p.ghostPeek = null;
  }

  const ghosts = ghostPlayers(state);
  if (state.round === 1) {
    state.modifier = 'STANDARD';
    state.ghostOptions = null;
    startCommitPhase(state);
    return;
  }

  // From Round 2+, pick 2 candidate modifiers
  const shuffledMods = shuffle(state, ACTIVE_MODIFIERS);
  const optPair: [ModifierId, ModifierId] = [shuffledMods[0]!, shuffledMods[1]!];

  if (ghosts.length > 0 && ghosts.some((g) => !g.isBot)) {
    state.ghostOptions = optPair;
    state.phase = 'GHOST_VOTE';
  } else if (ghosts.length > 0) {
    // Only bot ghosts: let them pick instantly
    state.modifier = pickRandom(state, optPair);
    state.ghostOptions = null;
    startCommitPhase(state);
  } else {
    state.modifier = optPair[0];
    state.ghostOptions = null;
    startCommitPhase(state);
  }
}

export function finalizeGhostVote(state: GameState): void {
  if (state.phase !== 'GHOST_VOTE') return;
  const opts = state.ghostOptions ?? ['DOUBLE_POT', 'NO_COWARDS'];
  const counts = new Map<ModifierId, number>([
    [opts[0], 0],
    [opts[1], 0],
  ]);
  for (const g of ghostPlayers(state)) {
    if (g.ghostVote && counts.has(g.ghostVote)) {
      counts.set(g.ghostVote, (counts.get(g.ghostVote) ?? 0) + 1);
    }
  }
  const c0 = counts.get(opts[0]) ?? 0;
  const c1 = counts.get(opts[1]) ?? 0;
  state.modifier = c0 > c1 ? opts[0] : c1 > c0 ? opts[1] : pickRandom(state, opts);
  state.ghostOptions = null;
  startCommitPhase(state);
}

function startCommitPhase(state: GameState): void {
  const alive = livingPlayers(state);
  let pot = 40;
  for (const p of alive) {
    const ante = Math.min(10, p.chips);
    p.chips -= ante;
    pot += ante;
    // Refill each living player back up to 5 cards
    while (p.hand.length < HAND_SIZE) {
      p.hand.push(drawCard(state));
    }
    // Only the tutorial opens with a fixed example. Use the dealt IDs.
    if (state.tutorial && state.round === 1) {
      const opening: Card[] = [
        { id: p.hand[0]!.id, kind: 'REAL', value: 3 },
        { id: p.hand[1]!.id, kind: 'REAL', value: 2 },
        { id: p.hand[2]!.id, kind: 'WILD', value: 0 },
        { id: p.hand[3]!.id, kind: 'FAKE', value: 3 },
        { id: p.hand[4]!.id, kind: 'BOMB', value: 0 },
      ];
      if (p.seat === 1) p.hand = opening;
      else if (p.isBot) {
        p.hand[0] = opening[0]!;
        if (p.seat === 3) p.hand[2] = opening[2]!;
      }
    }
  }
  const mult = (state.modifier === 'DOUBLE_POT' ? 2 : 1) * (state.redLight ? 2 : 1);
  state.pot = pot * mult;
  state.phase = 'COMMIT';
}

function startDecidePhase(state: GameState): void {
  state.phase = 'DECIDE';
  const alive = livingPlayers(state);
  // Give each eliminated ghost 1 real random hidden-card peek so they can troll or help
  for (const g of ghostPlayers(state)) {
    const candidates = alive.filter((p) => p.committed.length > 0);
    if (candidates.length === 0) continue;
    const target = pickRandom(state, candidates);
    const idx = Math.floor(nextRand(state) * target.committed.length);
    g.ghostPeek = {
      targetSeat: target.seat,
      cardIndex: idx,
      card: target.committed[idx]!,
    };
  }
}

function pullRevolver(
  state: GameState,
  player: PlayerState,
  reason: RevolverPullOutcome['reason'],
  pullNumber: number,
  totalPulls: number,
): RevolverPullOutcome {
  const bulletsBefore = player.bullets;
  const chamberIndex = Math.floor(nextRand(state) * 6);
  const loadedHit = chamberIndex < player.bullets;

  const vestSaved = player.vest;
  const vestBlocked = vestSaved && loadedHit;
  const fired = loadedHit && !vestSaved;
  player.vest = false;
  if (fired) {
    player.alive = false;
    player.eliminatedRound = state.round;
  } else {
    player.bullets = Math.min(6, player.bullets + 1);
    if (vestBlocked) player.stats.vestBlocks += 1;
    else player.stats.clicksSurvived += 1;
  }
  return {
    seat: player.seat,
    name: player.name,
    reason,
    bulletsBefore,
    bulletsAfter: player.bullets,
    chamberIndex,
    vestSaved,
    vestBlocked,
    fired,
    pullNumber,
    totalPulls,
  };
}

function awardRandomItem(state: GameState, player: PlayerState): ItemId | null {
  if (player.items.length >= MAX_ITEMS) return null;
  const pool = ITEM_IDS.filter((id) => !player.items.includes(id));
  const picked = pickRandom(state, pool.length > 0 ? pool : ITEM_IDS);
  player.items.push(picked);
  return picked;
}

export function resolveShowdown(state: GameState): void {
  if (state.phase !== 'DECIDE') return;
  const alive = livingPlayers(state);
  const highStakes = state.modifier === 'HIGH_STAKES';
  // Each player can accuse once. Cap that liability at the opening balance,
  // so earlier awards or incoming payments cannot fund this same wave of fines.
  const startingChips = new Map(state.players.map((p) => [p.seat, p.chips]));

  // Ensure anyone who timed out has a fallback HOLD
  for (const p of alive) {
    if (!p.decision) p.decision = { kind: 'HOLD' };
  }

  // Group accusations by targetSeat
  const byTarget = new Map<number, PlayerState[]>();
  for (const p of alive) {
    if (p.decision?.kind === 'ACCUSE' && p.decision.targetSeat !== undefined) {
      const target = state.players.find((x) => x.seat === p.decision!.targetSeat && x.alive);
      if (target && target.seat !== p.seat) {
        const list = byTarget.get(target.seat) ?? [];
        list.push(p);
        byTarget.set(target.seat, list);
      }
    }
  }

  const accusations: AccusationResolution[] = [];
  const pulls: RevolverPullOutcome[] = [];
  const bombSteals: BombStealOutcome[] = [];
  const revealedHands: ShowdownReport['revealedHands'] = {};
  const caughtSeats = new Set<number>();

  // A player can both mis-accuse and get caught hiding a bomb. Load every
  // exposed bomb before anyone spins, regardless of which accusation ran first.
  for (const p of alive) {
    if (byTarget.has(p.seat) && p.committed.some((c) => c.kind === 'BOMB')) {
      p.bullets = Math.min(6, p.bullets + 1);
    }
  }

  // 1. Resolve every accused player under UV light
  for (const [targetSeat, accusers] of byTarget.entries()) {
    const target = state.players.find((p) => p.seat === targetSeat)!;
    const claimed = target.claimedAmount ?? 1;
    const { isLie, hasBomb } = evaluatePile(target.committed, claimed);
    revealedHands[target.seat] = {
      cards: [...target.committed],
      claimedAmount: claimed,
      isLie,
    };
    const doubleSeats = accusers
      .filter((a) => a.decision?.doubleBarrel)
      .map((a) => a.seat);

    if (isLie) {
      caughtSeats.add(target.seat);
      const normalBounty = Math.floor((55 + (accusers.length - 1) * 25) / accusers.length);
      const bountyEach = normalBounty * (highStakes ? 2 : 1);
      for (const a of accusers) {
        a.chips += bountyEach;
        a.stats.caughtLiars += 1;
      }
      const totalPulls = doubleSeats.length > 0 ? 2 : 1;
      for (let i = 1; i <= totalPulls; i++) {
        if (!target.alive) break;
        pulls.push(
          pullRevolver(
            state,
            target,
            hasBomb ? 'CAUGHT_BOMB' : 'CAUGHT_LIE',
            i,
            totalPulls,
          ),
        );
      }
      accusations.push({
        targetSeat: target.seat,
        targetName: target.name,
        accuserSeats: accusers.map((a) => a.seat),
        doubleBarrelSeats: doubleSeats,
        cards: [...target.committed],
        claimedAmount: claimed,
        isLie: true,
        hasBomb,
        bountyPerAccuser: bountyEach,
        penaltyPerFalseAccuser: 0,
        paidBySeat: {},
        freeItemAwarded: null,
      });
    } else {
      // Legendary fishing counter-kill! Every false accuser pays + pulls the trigger!
      const penalty = highStakes ? 60 : 30;
      const paidBySeat: Record<number, number> = {};
      for (const a of accusers) {
        const paid = Math.min(startingChips.get(a.seat)!, penalty);
        paidBySeat[a.seat] = paid;
        a.chips -= paid;
        target.chips += paid;
        target.stats.fishKills += 1;
        const totalPulls = a.decision?.doubleBarrel ? 2 : 1;
        for (let i = 1; i <= totalPulls; i++) {
          if (!a.alive) break;
          pulls.push(pullRevolver(state, a, 'FALSE_ACCUSE', i, totalPulls));
        }
      }
      const freeItem = awardRandomItem(state, target);
      accusations.push({
        targetSeat: target.seat,
        targetName: target.name,
        accuserSeats: accusers.map((a) => a.seat),
        doubleBarrelSeats: doubleSeats,
        cards: [...target.committed],
        claimedAmount: claimed,
        isLie: false,
        hasBomb: false,
        bountyPerAccuser: 0,
        penaltyPerFalseAccuser: penalty,
        paidBySeat,
        freeItemAwarded: freeItem,
      });
    }
  }

  // 2. Unaccused players: check Bomb steals & successful bluffs
  const unaccusedLiving = alive.filter((p) => p.alive && !byTarget.has(p.seat));
  for (const p of unaccusedLiving) {
    const claimed = p.claimedAmount ?? 1;
    const { isLie, hasBomb } = evaluatePile(p.committed, claimed);
    if (isLie) {
      p.stats.bluffsSucceeded += 1;
    }
    if (hasBomb) {
      revealedHands[p.seat] = {
        cards: [...p.committed],
        claimedAmount: claimed,
        isLie: true,
      };
      bombSteals.push({ seat: p.seat, name: p.name, stolenTotal: 0, victims: [] });
    }
  }

  // Simultaneous bombs share the same victim balance. Leave indivisible chips
  // with the victim and only credit bomb owners once every debit is final.
  const survivorsNow = livingPlayers(state);
  for (const victim of survivorsNow) {
    const thieves = bombSteals.filter((b) => b.seat !== victim.seat);
    if (!thieves.length) continue;
    const each = Math.min(20, Math.floor(victim.chips / thieves.length));
    if (!each) continue;
    victim.chips -= each * thieves.length;
    for (const bomb of thieves) {
      bomb.stolenTotal += each;
      bomb.victims.push(victim.seat);
    }
  }
  for (const bomb of bombSteals) {
    survivorsNow.find((p) => p.seat === bomb.seat)!.chips += bomb.stolenTotal;
  }

  // 3. Determine the payout leaders first. No one eligible for the pot lead
  // or already penalized for a caught lie can be punished for cowardice.
  let cowardPenalty: ShowdownReport['cowardPenalty'] = null;
  const caughtAccusers = new Set<number>(
    accusations.filter((a) => a.isLie).flatMap((a) => a.accuserSeats),
  );
  const eligibleForPot = survivorsNow.filter((p) => !caughtSeats.has(p.seat));
  const topClaim = Math.max(...eligibleForPot.map((p) => p.claimedAmount ?? 1));
  const noAccusations = byTarget.size === 0;
  if (eligibleForPot.length > 1 && (noAccusations || state.round >= 3)) {
    const cowardCandidates = eligibleForPot.filter(
      (p) => !caughtAccusers.has(p.seat) && (p.claimedAmount ?? 1) < topClaim,
    );
    if (cowardCandidates.length > 0) {
      const minClaim = Math.min(...cowardCandidates.map((p) => p.claimedAmount ?? 1));
      const lowestPool = cowardCandidates.filter((p) => (p.claimedAmount ?? 1) === minClaim);
      const lowest = pickRandom(state, lowestPool);
      const chipsLost = Math.min(lowest.chips, 20);
      lowest.chips -= chipsLost;
      const forcedSpin = (noAccusations && state.modifier === 'NO_COWARDS') || state.redLight;
      if (forcedSpin) {
        pulls.push(pullRevolver(state, lowest, 'COWARD', 1, 1));
      } else if (state.round >= 3) {
        lowest.bullets = Math.min(6, lowest.bullets + 1);
      }
      cowardPenalty = {
        seat: lowest.seat,
        name: lowest.name,
        chipsLost,
        forcedSpin,
      };
    }
  }

  // 4. Pot payout: highest claimedAmount among players who are still alive AND not caught lying
  const potWinners: ShowdownReport['potWinners'] = [];
  if (eligibleForPot.length > 0 && state.pot > 0) {
    const winners = eligibleForPot.filter((p) => (p.claimedAmount ?? 1) === topClaim);
    const share = Math.floor(state.pot / winners.length);
    for (const w of winners) {
      w.chips += share;
      potWinners.push({
        seat: w.seat,
        name: w.name,
        amount: share,
        claimedAmount: w.claimedAmount ?? 1,
      });
    }
  }

  state.showdown = {
    round: state.round,
    chipDeltaBySeat: Object.fromEntries(state.players.map((p) => [p.seat, p.chips - startingChips.get(p.seat)!])),
    accusations,
    pulls,
    bombSteals,
    potWinners,
    cowardPenalty,
    itemEvents: [...state.itemEvents],
    revealedHands,
  };
  state.phase = 'SHOWDOWN';
}

export function advanceAfterShowdown(state: GameState): void {
  if (state.phase !== 'SHOWDOWN') return;
  const alive = livingPlayers(state);

  // Check victory conditions
  if (alive.length <= 1 || state.round >= state.maxRounds) {
    finalizeGameOver(state);
    return;
  }

  // Prepare Black-Market Shop (3 random offers per living player)
  let anyoneCanShop = false;
  for (const p of alive) {
    const offers = shuffle(state, ITEM_IDS).slice(0, 3);
    p.shopOffers = offers;
    const canBuyAny =
      p.items.length < MAX_ITEMS && offers.some((id) => p.chips >= ITEMS[id].price);
    p.shopDone = !canBuyAny;
    if (canBuyAny) anyoneCanShop = true;
  }

  if (!anyoneCanShop) {
    beginNextRound(state);
  } else {
    state.phase = 'SHOP';
  }
}

function finalizeGameOver(state: GameState): void {
  state.phase = 'GAME_OVER';
  const alive = livingPlayers(state);
  if (alive.length === 1) {
    state.winnerSeats = [alive[0]!.seat];
    state.winReason = '最后幸存，独吞全场！';
    return;
  }
  if (alive.length > 1) {
    const maxChips = Math.max(...alive.map((p) => p.chips));
    const top = alive.filter((p) => p.chips === maxChips);
    state.winnerSeats = top.map((p) => p.seat);
    state.winReason = `打满 ${state.maxRounds} 轮，存活首富胜出！`;
    return;
  }
  // Rare mutual-kill on final showdown: highest chips among those eliminated this round
  const lastFallen = state.players.filter((p) => p.eliminatedRound === state.round);
  const pool = lastFallen.length > 0 ? lastFallen : state.players;
  const maxChips = Math.max(...pool.map((p) => p.chips));
  state.winnerSeats = pool.filter((p) => p.chips === maxChips).map((p) => p.seat);
  state.winReason = '同归于尽！本轮筹码最高者拿下遗嘱冠军！';
}

// ── Action Reducer ──────────────────────────────────────────────────────────

export function applyAction(state: GameState, action: GameAction): void {
  const player = state.players.find((p) => p.seat === action.seat);
  if (!player) throw new Error('无效席位');

  switch (action.type) {
    case 'GHOST_VOTE': {
      if (state.phase !== 'GHOST_VOTE') throw new Error('当前不是暗庄投票阶段');
      if (player.alive) throw new Error('仅出局玩家可参与暗庄投票');
      if (player.ghostVote !== null) throw new Error('本轮已锁定暗庄投票');
      if (!state.ghostOptions?.includes(action.modifier)) throw new Error('无效的规矩选项');
      player.ghostVote = action.modifier;
      if (ghostPlayers(state).every((g) => g.isBot || g.ghostVote !== null)) {
        finalizeGhostVote(state);
      }
      return;
    }

    case 'COMMIT': {
      if (state.phase !== 'COMMIT') throw new Error('当前不是扣牌阶段');
      if (!player.alive) throw new Error('已出局无法扣牌');
      if (player.committed.length > 0) throw new Error('本轮已提交扣牌');
      const minCards = minCardsForModifier(state.modifier);
      if (!Array.isArray(action.cardIds) || action.cardIds.length < minCards || action.cardIds.length > 3) {
        throw new Error(`本轮需扣下 ${minCards} 到 3 张牌`);
      }
      const uniqueIds = new Set(action.cardIds);
      if (uniqueIds.size !== action.cardIds.length) throw new Error('不能重复选择同一张牌');
      if (!Number.isInteger(action.claimedAmount) || action.claimedAmount < 1 || action.claimedAmount > 9) {
        throw new Error('宣称金额须为 1 到 9');
      }
      const chosen: Card[] = [];
      for (const cid of action.cardIds) {
        const idx = player.hand.findIndex((c) => c.id === cid);
        if (idx < 0) throw new Error('手牌中不存在该牌');
        chosen.push(player.hand[idx]!);
      }
      player.hand = player.hand.filter((c) => !uniqueIds.has(c.id));
      player.committed = chosen;
      player.claimedAmount = action.claimedAmount;

      if (livingPlayers(state).every((p) => p.committed.length > 0)) {
        startDecidePhase(state);
      }
      return;
    }

    case 'USE_ITEM': {
      if (state.phase !== 'DECIDE') throw new Error('只能在表态阶段使用道具');
      if (!player.alive) throw new Error('已出局无法使用道具');
      if (player.decision !== null) throw new Error('锁定表态后不能再用道具');
      if (player.usedItemThisRound) throw new Error('每轮最多主动发动 1 件道具');
      if (action.item === 'DOUBLE_BARREL') {
        throw new Error('双倍枪管请随「掀桌抓鬼」一同发动');
      }
      const itemIdx = player.items.indexOf(action.item);
      if (itemIdx < 0) throw new Error('你没有该道具');

      if (action.item === 'UV_LENS') {
        const target = state.players.find(
          (p) => p.seat === action.targetSeat && p.alive && p.seat !== player.seat,
        );
        if (!target || target.committed.length === 0) throw new Error('请选择有效对手');
        const unseenIndices = target.committed
          .map((_, idx) => idx)
          .filter((idx) => !player.peeks.some((pk) => pk.targetSeat === target.seat && pk.cardIndex === idx));
        const pickIdx =
          unseenIndices.length > 0
            ? pickRandom(state, unseenIndices)
            : Math.floor(nextRand(state) * target.committed.length);
        player.peeks.push({
          targetSeat: target.seat,
          cardIndex: pickIdx,
          card: target.committed[pickIdx]!,
        });
      } else if (action.item === 'UNLOAD') {
        if (player.bullets <= 1) throw new Error('当前仅剩 1 发保底实弹，无需退弹');
        player.bullets = Math.max(1, player.bullets - 1);
      } else if (action.item === 'VEST') {
        if (player.vest) throw new Error('已装备防弹马甲');
        player.vest = true;
      } else if (action.item === 'LOAD_FOE') {
        const target = state.players.find(
          (p) => p.seat === action.targetSeat && p.alive && p.seat !== player.seat,
        );
        if (!target) throw new Error('请选择有效对手');
        if (target.bullets >= 6) throw new Error('对手弹巢已满，请换个目标');
        target.bullets += 1;
      } else if (action.item === 'SWAP') {
        if ('newClaimedAmount' in action) throw new Error('换牌不能更改已锁定的报价');
        const cIdx = player.committed.findIndex((c) => c.id === action.commitCardId);
        const hIdx = player.hand.findIndex((c) => c.id === action.handCardId);
        if (cIdx < 0 || hIdx < 0) throw new Error('请选择要互换的暗牌和手牌');
        const tmp = player.committed[cIdx]!;
        player.committed[cIdx] = player.hand[hIdx]!;
        player.hand[hIdx] = tmp;
        // Invalidate the pile as a whole, never disclose which slot changed.
        for (const observer of state.players) {
          for (const peek of observer.peeks) {
            if (peek.targetSeat === player.seat) peek.invalidated = true;
          }
          if (observer.ghostPeek?.targetSeat === player.seat) observer.ghostPeek.invalidated = true;
        }
      }

      player.items.splice(itemIdx, 1);
      player.usedItemThisRound = true;
      state.itemEvents.push({
        seat: player.seat,
        name: player.name,
        item: action.item,
        targetSeat: ITEMS[action.item].needsTarget ? action.targetSeat : undefined,
      });
      return;
    }

    case 'DECIDE': {
      if (state.phase !== 'DECIDE') throw new Error('当前不是表态阶段');
      if (!player.alive) throw new Error('已出局无法表态');
      if (player.decision !== null) throw new Error('本轮已锁定表态');

      if (action.kind === 'ACCUSE') {
        const target = state.players.find(
          (p) => p.seat === action.targetSeat && p.alive && p.seat !== player.seat,
        );
        if (!target) throw new Error('请选择有效的掀桌目标');
        let doubleBarrel = false;
        if (action.doubleBarrel) {
          const idx = player.items.indexOf('DOUBLE_BARREL');
          if (idx < 0) throw new Error('你没有双倍枪管');
          player.items.splice(idx, 1);
          doubleBarrel = true;
          state.itemEvents.push({
            seat: player.seat,
            name: player.name,
            item: 'DOUBLE_BARREL',
            targetSeat: target.seat,
          });
        }
        player.decision = { kind: 'ACCUSE', targetSeat: target.seat, doubleBarrel };
      } else if (action.kind === 'HOLD') {
        player.decision = { kind: 'HOLD' };
      } else {
        throw new Error('无效的表态');
      }

      if (livingPlayers(state).every((p) => p.decision !== null)) {
        resolveShowdown(state);
      }
      return;
    }

    case 'SHOP_BUY': {
      if (state.phase !== 'SHOP') throw new Error('当前不是黑市补给阶段');
      if (!player.alive) throw new Error('已出局无法购买道具');
      if (player.shopDone) throw new Error('本轮补给已完成');

      if (action.item !== null) {
        if (!player.shopOffers.includes(action.item)) throw new Error('货架上没有该道具');
        if (player.items.length >= MAX_ITEMS) throw new Error('道具栏已满（上限 2 件）');
        const def = ITEMS[action.item];
        if (player.chips < def.price) throw new Error('筹码不足');
        player.chips -= def.price;
        player.items.push(action.item);
      }
      player.shopDone = true;

      if (livingPlayers(state).every((p) => p.shopDone)) {
        beginNextRound(state);
      }
      return;
    }
    default:
      throw new Error('无效的对局操作');
  }
}

/** Auto-fill timeout defaults for anyone who hasn't acted yet in current phase */
export function forcePhaseTimeout(state: GameState): void {
  if (state.phase === 'GHOST_VOTE') {
    finalizeGhostVote(state);
    return;
  }
  if (state.phase === 'COMMIT') {
    const minCards = minCardsForModifier(state.modifier);
    for (const p of livingPlayers(state)) {
      if (p.committed.length > 0) continue;
      const cards = p.hand.slice(0, Math.min(minCards, p.hand.length));
      const range = honestRange(cards);
      const claim = range ? range[1] : Math.min(9, cards.length * 2 + 1);
      applyAction(state, {
        type: 'COMMIT',
        seat: p.seat,
        cardIds: cards.map((c) => c.id),
        claimedAmount: Math.max(1, Math.min(9, claim)),
      });
      if (state.phase !== 'COMMIT') break;
    }
    return;
  }
  if (state.phase === 'DECIDE') {
    for (const p of livingPlayers(state)) {
      if (p.decision !== null) continue;
      applyAction(state, { type: 'DECIDE', seat: p.seat, kind: 'HOLD' });
      if (state.phase !== 'DECIDE') break;
    }
    return;
  }
  if (state.phase === 'SHOWDOWN') {
    advanceAfterShowdown(state);
    return;
  }
  if (state.phase === 'SHOP') {
    for (const p of livingPlayers(state)) {
      if (p.shopDone) continue;
      applyAction(state, { type: 'SHOP_BUY', seat: p.seat, item: null });
      if (state.phase !== 'SHOP') break;
    }
  }
}

// ── Strict Hidden-Information Projection ────────────────────────────────────

export function projectView(
  state: GameState,
  seat: number,
  phaseEndsAt: number | null = null,
): ClientGameView {
  const me = state.players.find((p) => p.seat === seat);
  if (!me) throw new Error(`席位 ${seat} 不存在`);

  const showClaims = state.phase !== 'COMMIT';
  const toPublic = (p: PlayerState): PublicPlayerView => ({
    seat: p.seat,
    name: p.name,
    isBot: p.isBot,
    online: p.online,
    ready: p.ready,
    alive: p.alive,
    eliminatedRound: p.eliminatedRound,
    chips: p.chips,
    bullets: p.bullets,
    vest: p.vest,
    handCount: p.hand.length,
    // A hidden accusation must not be identifiable by a disappearing barrel.
    itemCount: p.items.length + (state.phase === 'DECIDE' && p.seat !== seat && p.decision?.doubleBarrel ? 1 : 0),
    committedCount: p.committed.length,
    hasCommitted: p.committed.length > 0,
    claimedAmount: showClaims ? p.claimedAmount : null,
    hasDecided: p.decision !== null,
    shopDone: p.shopDone,
    ghostVoted: p.ghostVote !== null,
    // Deltas would otherwise identify an unchallenged bluff before game over.
    stats: p.seat === seat || state.phase === 'GAME_OVER' ? { ...p.stats } : emptyStats(),
  });

  const selfPub = toPublic(me);
  return {
    round: state.round,
    maxRounds: state.maxRounds,
    phase: state.phase,
    pot: state.pot,
    modifier: state.modifier,
    ghostOptions: state.ghostOptions,
    redLight: state.redLight,
    selfSeat: me.seat,
    self: {
      ...selfPub,
      claimedAmount: me.claimedAmount,
      hand: me.hand.map((c) => ({ ...c })),
      items: [...me.items],
      shopOffers: [...me.shopOffers],
      committed: me.committed.map((c) => ({ ...c })),
      decision: me.decision ? { ...me.decision } : null,
      usedItemThisRound: me.usedItemThisRound,
      peeks: me.peeks.map((pk) => ({ ...pk, card: { ...pk.card } })),
      ghostVote: me.ghostVote,
      ghostPeek: me.ghostPeek ? { ...me.ghostPeek, card: { ...me.ghostPeek.card } } : null,
    },
    players: state.players.map(toPublic),
    showdown: state.showdown,
    winnerSeats: [...state.winnerSeats],
    winReason: state.winReason,
    tutorial: state.tutorial,
    phaseEndsAt,
  };
}
