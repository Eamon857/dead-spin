import { ITEMS } from './items.js';
import { honestRange, minCardsForModifier } from './engine.js';
import type { ClientGameView, GameAction, ItemId } from './types.js';

type BotStyle = 'SHARK' | 'GAMBLER' | 'HUNTER' | 'CAUTIOUS';

export function chooseBotAction(
  view: ClientGameView,
  style: BotStyle = 'SHARK',
  rand: () => number = Math.random,
): GameAction | null {
  const me = view.self;

  if (view.phase === 'GHOST_VOTE' && !me.alive && !me.ghostVote && view.ghostOptions) {
    const pick = view.ghostOptions[rand() < 0.5 ? 0 : 1]!;
    return { type: 'GHOST_VOTE', seat: me.seat, modifier: pick };
  }

  if (!me.alive) return null;

  // Both tutorial opponents expose a concrete counterexample to "real cards never lie".
  if (view.tutorial && view.round === 1 && me.isBot && (me.seat === 2 || me.seat === 3)) {
    const bluff = me.seat === 2;
    if (view.phase === 'COMMIT' && !me.hasCommitted) {
      const cards = bluff ? [me.hand[0]!] : [me.hand[0]!, me.hand[2]!];
      return { type: 'COMMIT', seat: me.seat, cardIds: cards.map((c) => c.id), claimedAmount: bluff ? 9 : 7 };
    }
    if (view.phase === 'DECIDE' && !me.hasDecided) {
      return { type: 'DECIDE', seat: me.seat, kind: 'ACCUSE', targetSeat: bluff ? 3 : 2 };
    }
  }

  if (view.phase === 'COMMIT' && !me.hasCommitted) {
    const minCards = minCardsForModifier(view.modifier);
    const reals = me.hand.filter((c) => c.kind === 'REAL').sort((a, b) => b.value - a.value);
    const wilds = me.hand.filter((c) => c.kind === 'WILD');
    const fakes = me.hand.filter((c) => c.kind === 'FAKE');
    const bombs = me.hand.filter((c) => c.kind === 'BOMB');

    // Strategy 1: Fishing trap with WILD cards!
    if (wilds.length >= 1 && (style === 'SHARK' || style === 'HUNTER' || rand() < 0.55)) {
      const pile = [...wilds.slice(0, 2)];
      for (const r of reals) {
        if (pile.length < Math.max(minCards, 2)) pile.push(r);
      }
      if (pile.length >= minCards) {
        const range = honestRange(pile)!;
        // Bait hunters by claiming top of honest wild range!
        return {
          type: 'COMMIT',
          seat: me.seat,
          cardIds: pile.map((c) => c.id),
          claimedAmount: range[1],
        };
      }
    }

    // Strategy 2: Honest strong real play when safe or high bullet risk
    const honestPool = [...reals, ...wilds];
    const dangerRatio = me.bullets / 6;
    const preferHonest =
      honestPool.length >= minCards &&
      (style === 'CAUTIOUS' || dangerRatio >= 0.5 || (reals.length >= 2 && rand() < 0.52));

    if (preferHonest) {
      const take = Math.min(honestPool.length, style === 'CAUTIOUS' ? Math.max(minCards, 2) : Math.max(minCards, rand() < 0.5 ? 2 : 1));
      const pile = honestPool.slice(0, take);
      const range = honestRange(pile)!;
      // Occasionally slightly under-or-top claim honestly
      return {
        type: 'COMMIT',
        seat: me.seat,
        cardIds: pile.map((c) => c.id),
        claimedAmount: range[1],
      };
    }

    // Strategy 3: Bold bluff (FAKE or BOMB mixed in!)
    const pile: typeof me.hand = [];
    if (bombs.length > 0 && (style === 'GAMBLER' || rand() < 0.35) && me.bullets <= 2) {
      pile.push(bombs[0]!);
    } else if (fakes.length > 0) {
      pile.push(fakes[0]!);
    }
    for (const c of [...reals, ...fakes.slice(1), ...wilds, ...bombs]) {
      if (pile.length >= Math.max(minCards, rand() < 0.65 ? 2 : 3)) break;
      if (!pile.some((x) => x.id === c.id)) pile.push(c);
    }
    while (pile.length < minCards && pile.length < me.hand.length) {
      const next = me.hand.find((c) => !pile.some((x) => x.id === c.id));
      if (next) pile.push(next);
    }
    // Claim plausibly high relative to card count (not absurdly impossible)
    const maxPlausible = Math.min(9, pile.length * 3 + (rand() < 0.25 ? 1 : 0));
    const minPlausible = Math.max(pile.length * 2, 2);
    const claim = Math.min(
      9,
      Math.max(minPlausible, Math.floor(minPlausible + rand() * (maxPlausible - minPlausible + 1))),
    );
    return {
      type: 'COMMIT',
      seat: me.seat,
      cardIds: pile.map((c) => c.id),
      claimedAmount: claim,
    };
  }

  if (view.phase === 'DECIDE' && !me.hasDecided) {
    const opponents = view.players.filter((p) => p.alive && p.seat !== me.seat);

    // Optional item usage before locking decision
    if (!me.usedItemThisRound && me.items.length > 0) {
      if (me.items.includes('UNLOAD') && me.bullets >= 3) {
        return { type: 'USE_ITEM', seat: me.seat, item: 'UNLOAD' };
      }
      if (me.items.includes('VEST') && !me.vest && me.bullets >= 2) {
        return { type: 'USE_ITEM', seat: me.seat, item: 'VEST' };
      }
      if (me.items.includes('UV_LENS') && opponents.length > 0) {
        const sus = [...opponents].sort(
          (a, b) =>
            (b.claimedAmount ?? 0) / Math.max(1, b.committedCount) -
            (a.claimedAmount ?? 0) / Math.max(1, a.committedCount),
        )[0]!;
        return { type: 'USE_ITEM', seat: me.seat, item: 'UV_LENS', targetSeat: sus.seat };
      }
      if (me.items.includes('LOAD_FOE') && opponents.length > 0) {
        const threat = opponents.filter((o) => o.bullets < 6).sort((a, b) => b.chips - a.chips)[0];
        if (threat) return { type: 'USE_ITEM', seat: me.seat, item: 'LOAD_FOE', targetSeat: threat.seat };
      }
    }

    // Check if UV_LENS already confirmed a liar!
    const caughtPeek = me.peeks.find((pk) => !pk.invalidated && (pk.card.kind === 'FAKE' || pk.card.kind === 'BOMB'));
    if (caughtPeek) {
      const targetAlive = opponents.some((o) => o.seat === caughtPeek.targetSeat);
      if (targetAlive) {
        const useDouble = me.items.includes('DOUBLE_BARREL');
        return {
          type: 'DECIDE',
          seat: me.seat,
          kind: 'ACCUSE',
          targetSeat: caughtPeek.targetSeat,
          doubleBarrel: useDouble,
        };
      }
    }

    // Evaluate suspicion score of each opponent
    let bestTarget: number | null = null;
    let bestSuspicion = 0;
    for (const opp of opponents) {
      const claim = opp.claimedAmount ?? 1;
      const count = Math.max(1, opp.committedCount);
      const ratio = claim / count;
      // If we peeked a WILD or REAL on them, lower suspicion
      const safePeek = me.peeks.find(
        (pk) => !pk.invalidated && pk.targetSeat === opp.seat && (pk.card.kind === 'WILD' || pk.card.kind === 'REAL'),
      );
      let score = 0;
      if (ratio > 3.0) score += 0.52;
      else if (ratio >= 2.6) score += 0.34;
      else if (claim >= 6) score += 0.25;
      else if (claim >= 4 && count === 2) score += 0.14;
      if (view.modifier === 'HIGH_STAKES' || view.modifier === 'NO_COWARDS' || view.redLight) {
        score += 0.1;
      }
      if (safePeek) score -= 0.32;
      if (style === 'HUNTER') score += 0.10;
      if (style === 'GAMBLER') score += 0.04;
      if (style === 'CAUTIOUS') score -= 0.06;
      // High bullet count makes bots slightly more cautious unless desperate
      if (me.bullets >= 4 && !me.vest) score -= 0.12;
      if (score > bestSuspicion) {
        bestSuspicion = score;
        bestTarget = opp.seat;
      }
    }

    if (bestTarget !== null && rand() < bestSuspicion * 0.78) {
      const useDouble = me.items.includes('DOUBLE_BARREL') && bestSuspicion >= 0.48;
      return {
        type: 'DECIDE',
        seat: me.seat,
        kind: 'ACCUSE',
        targetSeat: bestTarget,
        doubleBarrel: useDouble,
      };
    }
    return { type: 'DECIDE', seat: me.seat, kind: 'HOLD' };
  }

  if (view.phase === 'SHOP' && !me.shopDone) {
    const affordable = me.shopOffers.filter(
      (id) => me.items.length < 2 && me.chips >= ITEMS[id].price,
    );
    if (affordable.length === 0) {
      return { type: 'SHOP_BUY', seat: me.seat, item: null };
    }
    const priority: ItemId[] =
      me.bullets >= 3
        ? ['UNLOAD', 'VEST', 'UV_LENS', 'DOUBLE_BARREL', 'LOAD_FOE', 'SWAP']
        : ['UV_LENS', 'DOUBLE_BARREL', 'LOAD_FOE', 'VEST', 'UNLOAD', 'SWAP'];
    const best = priority.find((id) => affordable.includes(id)) ?? null;
    if (best && (me.chips >= ITEMS[best].price + 10 || me.bullets >= 3 || rand() < 0.7)) {
      return { type: 'SHOP_BUY', seat: me.seat, item: best };
    }
    return { type: 'SHOP_BUY', seat: me.seat, item: null };
  }

  return null;
}
