import { describe, expect, it } from 'vitest';
import {
  advanceAfterShowdown,
  applyAction,
  beginNextRound,
  createGame,
  forcePhaseTimeout,
  projectView,
} from '../shared/engine.js';
import { chooseBotAction } from '../shared/bot.js';
import type { CardKind, GameAction, GameState, ModifierId } from '../shared/types.js';

function newGame(count: number) {
  return createGame(Array.from({ length: count }, (_, i) => ({ seat: i + 1, name: '赌客' + (i + 1) })), 22);
}

function decidedPiles(
  piles: [CardKind, number][],
  { round = 1, modifier = 'STANDARD', ghosts = 0 }: { round?: number; modifier?: ModifierId; ghosts?: number } = {},
) {
  const state = newGame(piles.length + ghosts);
  state.round = round;
  state.redLight = round >= 4;
  state.modifier = modifier;
  for (const ghost of state.players.slice(piles.length)) {
    ghost.alive = false;
    ghost.eliminatedRound = round - 1;
  }
  piles.forEach(([kind, claimedAmount], index) => {
    const player = state.players[index]!;
    const card = player.hand[0]!;
    card.kind = kind;
    card.value = kind === 'REAL' ? claimedAmount : kind === 'FAKE' ? 3 : 0;
    applyAction(state, { type: 'COMMIT', seat: player.seat, cardIds: [card.id], claimedAmount });
  });
  return state;
}

function resolve(state: GameState, targets: number[] = []) {
  for (const p of state.players.filter((player) => player.alive)) {
    const targetSeat = targets[p.seat - 1];
    if (targetSeat) {
      applyAction(state, {
        type: 'DECIDE', seat: p.seat, kind: 'ACCUSE', targetSeat,
        doubleBarrel: p.items.includes('DOUBLE_BARREL'),
      });
    } else {
      applyAction(state, { type: 'DECIDE', seat: p.seat, kind: 'HOLD' });
    }
  }
  expect(state.phase).toBe('SHOWDOWN');
  return state.showdown!;
}

describe('报价、窥牌与逐席信息隔离', () => {
  it('未揭开的吹牛不能从对手战绩反推，终局才公开', () => {
    const state = decidedPiles([['FAKE', 3], ['REAL', 3], ['REAL', 3]], { round: 7 });
    expect(resolve(state).revealedHands).toEqual({});
    expect(projectView(state, 1).self.stats.bluffsSucceeded).toBe(1);
    expect(projectView(state, 2).players[0]!.stats.bluffsSucceeded).toBe(0);
    advanceAfterShowdown(state);
    expect(projectView(state, 2).players[0]!.stats.bluffsSucceeded).toBe(1);
    expect(state.winnerSeats).toEqual([1, 2, 3]);
  });

  it('两名幽灵只能各投一次，未投完前不能改票', () => {
    const state = newGame(4);
    for (const ghost of state.players.slice(2)) {
      ghost.alive = false;
      ghost.eliminatedRound = 1;
    }
    beginNextRound(state);
    const [a, b] = state.ghostOptions!;
    const vote = { type: 'GHOST_VOTE', seat: 3, modifier: a } as const;
    applyAction(state, vote);
    expect(() => applyAction(state, { ...vote, modifier: b })).toThrow('已锁定');
    expect(projectView(state, 4).players[2]).not.toHaveProperty('ghostVote');
    applyAction(state, { ...vote, seat: 4 });
    expect(state.modifier).toBe(a);
    expect(state.phase).toBe('COMMIT');
    forcePhaseTimeout(state);
    expect(projectView(state, 4).self.ghostPeek).not.toBeNull();
    expect(projectView(state, 1).self.ghostPeek).toBeNull();
  });

  it('换牌不改价，透视镜和幽灵的旧窥牌同时失效，不泄漏新牌', () => {
    const state = decidedPiles([['FAKE', 9], ['FAKE', 9], ['FAKE', 9]], { round: 2, ghosts: 1 });
    const ghost = state.players[3]!;
    const owner = state.players[ghost.ghostPeek!.targetSeat - 1]!;
    const observer = state.players.find((p) => p.alive && p !== owner)!;
    owner.items = ['SWAP'];
    observer.items = ['UV_LENS', 'DOUBLE_BARREL'];
    applyAction(state, { type: 'USE_ITEM', seat: observer.seat, item: 'UV_LENS', targetSeat: owner.seat });
    const swap: GameAction = {
      type: 'USE_ITEM', item: 'SWAP', seat: owner.seat,
      commitCardId: owner.committed[0]!.id, handCardId: owner.hand[0]!.id,
    };
    expect(() => applyAction(state, { ...swap, newClaimedAmount: 3 } as GameAction)).toThrow('报价');
    expect(owner.items).toEqual(['SWAP']);
    expect(observer.peeks[0]!.invalidated).toBeUndefined();
    applyAction(state, swap);
    expect(owner.claimedAmount).toBe(9);
    expect(projectView(state, ghost.seat).self.ghostPeek?.invalidated).toBe(true);
    const view = projectView(state, observer.seat);
    expect(view.self.peeks[0]).toMatchObject({ invalidated: true, card: { id: swap.commitCardId } });
    expect(JSON.stringify(view)).not.toContain('"' + swap.handCardId + '"');
    const targets: number[] = [];
    targets[observer.seat - 1] = owner.seat;
    const report = resolve(state, targets);
    expect(report.itemEvents.map((e) => e.item)).toEqual(['UV_LENS', 'SWAP', 'DOUBLE_BARREL']);
    expect(report.itemEvents[1]).not.toHaveProperty('handCardId');
    expect(report.accusations[0]!.doubleBarrelSeats).toEqual([observer.seat]);
    beginNextRound(state);
    expect(state.itemEvents).toEqual([]);
    expect(observer.peeks).toEqual([]);
  });

  it('满仓不消耗塞弹器或行动次数，机器人也会换目标', () => {
    const state = decidedPiles([['REAL', 1], ['REAL', 2], ['REAL', 3]]);
    const me = state.players[0]!;
    me.items = ['LOAD_FOE'];
    state.players[1]!.bullets = 6;
    const action = { type: 'USE_ITEM', seat: 1, item: 'LOAD_FOE', targetSeat: 2 } as const;
    expect(() => applyAction(state, action)).toThrow('已满');
    expect(me.usedItemThisRound).toBe(false);
    expect(me.items).toEqual(['LOAD_FOE']);
    expect(state.itemEvents).toHaveLength(0);
    const botAction = chooseBotAction(projectView(state, 1));
    expect(botAction).toEqual({ ...action, targetSeat: 3 });
    applyAction(state, botAction!);
    expect(state.players[2]!.bullets).toBe(2);
    expect(me.items).toEqual([]);
  });

  it('表态锁定后他席不能从道具数变化看出有人暗中发动双倍枪管', () => {
    const state = decidedPiles([['REAL', 1], ['REAL', 2], ['REAL', 3]]);
    state.players[0]!.items = ['DOUBLE_BARREL'];
    applyAction(state, { type: 'DECIDE', seat: 1, kind: 'ACCUSE', targetSeat: 2, doubleBarrel: true });
    expect(projectView(state, 1).self.itemCount).toBe(0);
    expect(projectView(state, 2).players[0]!.itemCount).toBe(1);
    forcePhaseTimeout(state);
    expect(projectView(state, 2).players[0]!.itemCount).toBe(0);
  });
});

describe('同步验钞与处决', () => {
  it('藏雷被抓且自己误抓，首枪已包含雷罚，不受验钞顺序影响', () => {
    const state = decidedPiles([['BOMB', 3], ['REAL', 2], ['REAL', 3]]);
    const report = resolve(state, [2, 1]);
    expect(report.pulls[0]).toMatchObject({ seat: 1, reason: 'FALSE_ACCUSE', bulletsBefore: 2 });
  });

  it('多人同抓藏雷，重赏按人翻倍，双枪不叠加，空膛耗甲后加弹', () => {
    const state = decidedPiles([['BOMB', 3], ['REAL', 2], ['REAL', 3], ['WILD', 4]], { modifier: 'HIGH_STAKES' });
    const victim = state.players[0]!;
    victim.items = ['VEST'];
    applyAction(state, { type: 'USE_ITEM', seat: 1, item: 'VEST' });
    state.players[1]!.items = ['DOUBLE_BARREL'];
    state.players[2]!.items = ['DOUBLE_BARREL'];
    const report = resolve(state, [0, 1, 1, 1]);
    expect(report.accusations[0]).toMatchObject({ bountyPerAccuser: 70, doubleBarrelSeats: [2, 3] });
    expect(report.pulls).toHaveLength(2);
    expect(report.pulls[0]).toMatchObject({ bulletsBefore: 2, bulletsAfter: 3, vestSaved: true, vestBlocked: false });
    expect(report.pulls[1]).toMatchObject({ bulletsBefore: 3, vestSaved: false });
    expect(victim.stats).toMatchObject({ vestBlocks: 0, clicksSurvived: 1 });
    expect(victim.vest).toBe(false);
  });

  it('满仓穿甲只挡第一发实弹，不计为空膛，第二枪淘汰', () => {
    const state = decidedPiles([['REAL', 1], ['REAL', 2], ['REAL', 3]]);
    const accuser = state.players[0]!;
    accuser.items = ['VEST', 'DOUBLE_BARREL'];
    accuser.bullets = 6;
    applyAction(state, { type: 'USE_ITEM', seat: 1, item: 'VEST' });
    const report = resolve(state, [2]);
    expect(report.pulls[0]).toMatchObject({ bulletsAfter: 6, vestSaved: true, vestBlocked: true, fired: false });
    expect(report.pulls[1]).toMatchObject({ vestSaved: false, vestBlocked: false, fired: true });
    expect(accuser.stats).toMatchObject({ vestBlocks: 1, clicksSurvived: 0 });
  });

  it.each([0, 1, 2])('三人循环误抓，以拍前余额同步赔付，全灭时只比较本轮出局者（偏移 %i）', (rich) => {
    const state = decidedPiles([['REAL', 1], ['REAL', 2], ['REAL', 3]], { round: 2, ghosts: 1 });
    state.players[3]!.chips = 999;
    state.players.slice(0, 3).forEach((p, index) => {
      p.bullets = 6;
      p.chips = index === rich ? 50 : 0;
    });
    const report = resolve(state, [2, 3, 1]);
    const receiver = (rich + 1) % 3;
    expect(report.chipDeltaBySeat).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, [rich + 1]: -30, [receiver + 1]: 30 });
    for (const acc of report.accusations) {
      const payer = acc.accuserSeats[0]!;
      expect(acc.paidBySeat).toEqual({ [payer]: payer === rich + 1 ? 30 : 0 });
    }
    advanceAfterShowdown(state);
    expect(state.winnerSeats).toEqual([receiver + 1]);
  });

  it('多人误抓按各自余额实付，唯一幸存者获胜', () => {
    const state = decidedPiles([['REAL', 3], ['REAL', 2], ['REAL', 1]], { modifier: 'HIGH_STAKES' });
    state.players[1]!.chips = 1;
    state.players[2]!.chips = 100;
    for (const p of state.players.slice(1)) p.bullets = 6;
    const report = resolve(state, [0, 1, 1]);
    expect(report.accusations[0]!.paidBySeat).toEqual({ 2: 1, 3: 60 });
    expect(report.chipDeltaBySeat).toEqual({ 1: 61 + state.pot, 2: -1, 3: -60 });
    advanceAfterShowdown(state);
    expect(state.winnerSeats).toEqual([1]);
  });

  it('同轮多雷平分受害者可付筹码，不重复抢刚偷来的钱', () => {
    const state = decidedPiles([['BOMB', 3], ['BOMB', 3], ['REAL', 3]]);
    state.players[0]!.chips = state.players[1]!.chips = 0;
    state.players[2]!.chips = 15;
    const report = resolve(state);
    expect(report.bombSteals.map((b) => b.stolenTotal)).toEqual([7, 7]);
    expect(report.bombSteals.map((b) => b.victims)).toEqual([[3], [3]]);
  });

  it('红灯下未被抓的雷先得手再受怯场罚，并扣枪', () => {
    const state = decidedPiles([['BOMB', 1], ['REAL', 2], ['WILD', 4]], { round: 4 });
    const report = resolve(state);
    expect(report.bombSteals[0]!.stolenTotal).toBe(40);
    expect(report.cowardPenalty).toMatchObject({ seat: 1, chipsLost: 20, forcedSpin: true });
    expect(report.pulls[0]!.reason).toBe('COWARD');
    expect(report.chipDeltaBySeat[1]).toBe(20);
  });

  it('最高报价被抓包后，真正的底池赢家与成功抓鬼者均不受怯场罚', () => {
    const state = decidedPiles([['REAL', 1], ['REAL', 2], ['FAKE', 9]], { round: 4 });
    state.players[2]!.vest = true;
    const report = resolve(state, [3]);
    expect(report.potWinners.map((w) => w.seat)).toEqual([2]);
    expect(report.cowardPenalty).toBeNull();
  });

  it('第 3 轮禁稳仅在无人抓鬼时强制扣枪，有人抓则沿用普通加弹', () => {
    const setup = () => decidedPiles([['REAL', 1], ['REAL', 2], ['REAL', 3], ['FAKE', 9]], {
      round: 3, modifier: 'NO_COWARDS',
    });
    expect(resolve(setup()).cowardPenalty).toMatchObject({ seat: 1, forcedSpin: true });
    const state = setup();
    expect(resolve(state, [0, 4]).cowardPenalty).toMatchObject({ seat: 1, forcedSpin: false });
    expect(state.players[0]!.bullets).toBe(2);
  });
});

describe('道具被拒绝时保留库存和行动权', () => {
  it.each([
    ['UV_LENS', '有效对手'], ['UNLOAD', '无需退弹'], ['VEST', '已装备'],
    ['LOAD_FOE', '有效对手'], ['SWAP', '互换'], ['DOUBLE_BARREL', '一同发动'],
  ] as const)('%s 不会因无效操作消耗', (item, message) => {
    const state = decidedPiles([['REAL', 1], ['REAL', 2], ['REAL', 3]]);
    const me = state.players[0]!;
    me.items = [item];
    me.vest = item === 'VEST';
    const before = structuredClone(state);
    expect(() => applyAction(state, { type: 'USE_ITEM', seat: 1, item, targetSeat: 1 })).toThrow(message);
    expect(state).toEqual(before);
  });

  it('教学首轮固定演示真牌虚报和王牌反杀，使用正常验牌规则', () => {
    const state = createGame([
      { seat: 1, name: '新手' }, { seat: 2, name: '虚报', isBot: true }, { seat: 3, name: '钓鱼', isBot: true },
    ], 117, true);
    const me = state.players[0]!;
    applyAction(state, { type: 'COMMIT', seat: 1, cardIds: [me.hand[0]!.id, me.hand[2]!.id], claimedAmount: 7 });
    for (const seat of [2, 3]) applyAction(state, chooseBotAction(projectView(state, seat))!);
    expect(state.phase).toBe('DECIDE');
    applyAction(state, { type: 'DECIDE', seat: 1, kind: 'HOLD' });
    for (const seat of [2, 3]) applyAction(state, chooseBotAction(projectView(state, seat))!);
    expect(state.showdown?.accusations).toEqual(expect.arrayContaining([
      expect.objectContaining({ targetSeat: 2, claimedAmount: 9, isLie: true }),
      expect.objectContaining({ targetSeat: 3, claimedAmount: 7, isLie: false }),
    ]));
  });
});
