import { describe, expect, it } from 'vitest';
import {
  advanceAfterShowdown,
  applyAction,
  createGame,
  evaluatePile,
  honestRange,
  projectView,
} from '../shared/engine.js';
import { chooseBotAction } from '../shared/bot.js';
import type { Card } from '../shared/types.js';

function makeThree(seed = 42) {
  return createGame(
    [
      { seat: 1, name: '阿鬼' },
      { seat: 2, name: '红桃' },
      { seat: 3, name: '老千' },
    ],
    seed,
  );
}

describe('《空膛加注》核心规则与防作弊验证', () => {
  it('honestRange & evaluatePile 准确区分真币、王牌钓鱼、假钞与黑桃雷', () => {
    const r2: Card = { id: 'a', kind: 'REAL', value: 2 };
    const r3: Card = { id: 'b', kind: 'REAL', value: 3 };
    const wild: Card = { id: 'c', kind: 'WILD', value: 0 };
    const fake: Card = { id: 'd', kind: 'FAKE', value: 3 };
    const bomb: Card = { id: 'e', kind: 'BOMB', value: 0 };

    expect(honestRange([r2, r3])).toEqual([5, 5]);
    expect(evaluatePile([r2, r3], 5)).toEqual({ isLie: false, hasBomb: false });
    expect(evaluatePile([r2, r3], 6)).toEqual({ isLie: true, hasBomb: false });

    // WILD 可合法宣称 1..4，适合高价钓鱼
    expect(honestRange([wild, r3])).toEqual([4, 7]);
    expect(evaluatePile([wild, r3], 7)).toEqual({ isLie: false, hasBomb: false });
    expect(evaluatePile([wild, r3], 8)).toEqual({ isLie: true, hasBomb: false });

    // 混入假钞或雷必然算撒谎
    expect(honestRange([r2, fake])).toBeNull();
    expect(evaluatePile([r2, fake], 2)).toEqual({ isLie: true, hasBomb: false });
    expect(evaluatePile([r2, bomb], 2)).toEqual({ isLie: true, hasBomb: true });
  });

  it('视角投影严格隔离暗牌与手牌，绝不泄露对手秘密', () => {
    const s = makeThree(101);
    const v1 = projectView(s, 1);
    expect(v1.self.hand).toHaveLength(5);
    expect(v1.players.every((p) => !('hand' in p))).toBe(true);
    expect(v1.players.every((p) => !('committed' in p))).toBe(true);

    // 玩家 1 扣牌后，玩家 2 在 COMMIT 阶段看不到玩家 1 的宣称和暗牌
    applyAction(s, {
      type: 'COMMIT',
      seat: 1,
      cardIds: [s.players[0]!.hand[0]!.id],
      claimedAmount: 3,
    });
    const v2 = projectView(s, 2);
    expect(v2.players[0]!.hasCommitted).toBe(true);
    expect(v2.players[0]!.claimedAmount).toBeNull();
  });

  it('钓鱼反杀：抓错诚实王牌者，抓鬼者赔钱扣枪且目标获赠道具', () => {
    const s = makeThree(777);
    s.players[0]!.hand = [
      { id: 'w1', kind: 'WILD', value: 0 },
      { id: 'w2', kind: 'REAL', value: 3 },
      ...s.players[0]!.hand.slice(2),
    ];
    applyAction(s, { type: 'COMMIT', seat: 1, cardIds: ['w1', 'w2'], claimedAmount: 7 });
    applyAction(s, { type: 'COMMIT', seat: 2, cardIds: [s.players[1]!.hand[0]!.id], claimedAmount: 2 });
    applyAction(s, { type: 'COMMIT', seat: 3, cardIds: [s.players[2]!.hand[0]!.id], claimedAmount: 2 });

    expect(s.phase).toBe('DECIDE');
    const chipsBefore1 = s.players[0]!.chips;
    const chipsBefore2 = s.players[1]!.chips;
    applyAction(s, { type: 'DECIDE', seat: 1, kind: 'HOLD' });
    applyAction(s, { type: 'DECIDE', seat: 2, kind: 'ACCUSE', targetSeat: 1 });
    applyAction(s, { type: 'DECIDE', seat: 3, kind: 'HOLD' });

    expect(s.phase).toBe('SHOWDOWN');
    expect(s.showdown!.accusations).toHaveLength(1);
    expect(s.showdown!.accusations[0]!.isLie).toBe(false);
    expect(s.showdown!.pulls.every((p) => p.seat === 2 && p.reason === 'FALSE_ACCUSE')).toBe(true);
    // 玩家 1 拿到赔付 + 最高宣称底池 + 1 个免费道具
    expect(s.players[0]!.chips).toBeGreaterThanOrEqual(chipsBefore1 + 30 + s.pot);
    expect(s.players[0]!.items).toHaveLength(1);
    expect(s.players[1]!.chips).toBe(chipsBefore2 - 30);
  });

  it('黑桃雷未被抓时成功窃金；被抓时先额外装 1 弹再扣扳机', () => {
    const s = makeThree(55);
    s.players[0]!.hand = [{ id: 'b1', kind: 'BOMB', value: 0 }, ...s.players[0]!.hand.slice(1)];
    applyAction(s, { type: 'COMMIT', seat: 1, cardIds: ['b1'], claimedAmount: 3 });
    applyAction(s, { type: 'COMMIT', seat: 2, cardIds: [s.players[1]!.hand[0]!.id], claimedAmount: 2 });
    applyAction(s, { type: 'COMMIT', seat: 3, cardIds: [s.players[2]!.hand[0]!.id], claimedAmount: 2 });

    // 没人抓 1 号 -> 暗雷窃金！
    applyAction(s, { type: 'DECIDE', seat: 1, kind: 'HOLD' });
    applyAction(s, { type: 'DECIDE', seat: 2, kind: 'HOLD' });
    applyAction(s, { type: 'DECIDE', seat: 3, kind: 'HOLD' });

    expect(s.showdown!.bombSteals).toHaveLength(1);
    expect(s.showdown!.bombSteals[0]!.seat).toBe(1);
    expect(s.showdown!.bombSteals[0]!.stolenTotal).toBe(40);

    // 再测被抓：装弹 +1 再扣枪
    const s2 = makeThree(56);
    s2.players[0]!.hand = [{ id: 'b2', kind: 'BOMB', value: 0 }, ...s2.players[0]!.hand.slice(1)];
    applyAction(s2, { type: 'COMMIT', seat: 1, cardIds: ['b2'], claimedAmount: 3 });
    applyAction(s2, { type: 'COMMIT', seat: 2, cardIds: [s2.players[1]!.hand[0]!.id], claimedAmount: 2 });
    applyAction(s2, { type: 'COMMIT', seat: 3, cardIds: [s2.players[2]!.hand[0]!.id], claimedAmount: 2 });
    applyAction(s2, { type: 'DECIDE', seat: 1, kind: 'HOLD' });
    applyAction(s2, { type: 'DECIDE', seat: 2, kind: 'ACCUSE', targetSeat: 1 });
    applyAction(s2, { type: 'DECIDE', seat: 3, kind: 'HOLD' });

    expect(s2.showdown!.pulls[0]!.reason).toBe('CAUGHT_BOMB');
    expect(s2.showdown!.pulls[0]!.bulletsBefore).toBe(2); // 1 初始 + 1 雷罚
  });

  it('换牌洗白、退弹、塞弹和双倍枪管能在同一轮生效', () => {
    const s = makeThree(88);
    s.players[0]!.items = ['UV_LENS', 'SWAP'];
    s.players[1]!.items = ['UNLOAD', 'VEST'];
    s.players[1]!.bullets = 3;
    s.players[2]!.items = ['LOAD_FOE', 'DOUBLE_BARREL'];

    s.players[0]!.hand = [
      { id: 'f1', kind: 'FAKE', value: 3 },
      { id: 'r3', kind: 'REAL', value: 3 },
      ...s.players[0]!.hand.slice(2),
    ];
    applyAction(s, { type: 'COMMIT', seat: 1, cardIds: ['f1'], claimedAmount: 3 });
    applyAction(s, { type: 'COMMIT', seat: 2, cardIds: [s.players[1]!.hand[0]!.id], claimedAmount: 2 });
    applyAction(s, { type: 'COMMIT', seat: 3, cardIds: [s.players[2]!.hand[0]!.id], claimedAmount: 2 });

    // 1 号先用换牌手把假钞洗白成真币 $3！
    applyAction(s, { type: 'USE_ITEM', seat: 1, item: 'SWAP', commitCardId: 'f1', handCardId: 'r3' });
    expect(s.players[0]!.committed[0]!.id).toBe('r3');
    // 2 号用退弹钳减到 2 发实弹
    applyAction(s, { type: 'USE_ITEM', seat: 2, item: 'UNLOAD' });
    expect(s.players[1]!.bullets).toBe(2);
    // 3 号用塞弹器给 2 号加回 1 发实弹
    applyAction(s, { type: 'USE_ITEM', seat: 3, item: 'LOAD_FOE', targetSeat: 2 });
    expect(s.players[1]!.bullets).toBe(3);

    // 3 号用双倍枪管抓洗白后的 1 号 -> 反杀连扣 2 枪！
    applyAction(s, { type: 'DECIDE', seat: 1, kind: 'HOLD' });
    applyAction(s, { type: 'DECIDE', seat: 2, kind: 'HOLD' });
    applyAction(s, { type: 'DECIDE', seat: 3, kind: 'ACCUSE', targetSeat: 1, doubleBarrel: true });

    const p3Pulls = s.showdown!.pulls.filter((x) => x.seat === 3);
    expect(p3Pulls.length).toBeGreaterThanOrEqual(1);
    expect(p3Pulls[0]!.totalPulls).toBe(2);
  });

  it('3 到 6 人完整自动对局均可稳定收尾到 GAME_OVER 且零异常', () => {
    for (const count of [3, 4, 5, 6]) {
      const styles = ['SHARK', 'GAMBLER', 'HUNTER', 'CAUTIOUS'] as const;
      const configs = Array.from({ length: count }, (_, i) => ({
        seat: i + 1,
        name: `测试${i + 1}`,
        isBot: true,
        botStyle: styles[i % styles.length],
      }));
      const s = createGame(configs, 2026 + count);
      let steps = 0;
      while (s.phase !== 'GAME_OVER' && steps < 400) {
        steps++;
        if (s.phase === 'SHOWDOWN') {
          advanceAfterShowdown(s);
          continue;
        }
        let acted = false;
        for (const p of s.players) {
          const act = chooseBotAction(projectView(s, p.seat), p.botStyle ?? 'SHARK', () => 0.42);
          if (act) {
            applyAction(s, act);
            acted = true;
            break;
          }
        }
        if (!acted) throw new Error(`死锁：${count}人 阶段 ${s.phase}`);
      }
      expect(s.phase).toBe('GAME_OVER');
      expect(s.winnerSeats.length).toBeGreaterThanOrEqual(1);
    }
  });
});
