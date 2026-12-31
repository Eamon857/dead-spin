import { advanceAfterShowdown, applyAction, createGame, projectView } from './engine.js';
import { chooseBotAction } from './bot.js';

const STYLES = ['SHARK', 'GAMBLER', 'HUNTER', 'CAUTIOUS'] as const;
type Style = (typeof STYLES)[number];

function runBatch(playerCount: number, games: number) {
  const styleWins: Record<Style, number> = { SHARK: 0, GAMBLER: 0, HUNTER: 0, CAUTIOUS: 0 };
  const styleGames: Record<Style, number> = { SHARK: 0, GAMBLER: 0, HUNTER: 0, CAUTIOUS: 0 };
  const seatWins = Array<number>(playerCount).fill(0);
  let totalRounds = 0;
  let totalAccusations = 0;
  let totalFishKills = 0;
  let totalBluffs = 0;
  let soleSurvivorWins = 0;

  for (let g = 0; g < games; g++) {
    // Rotate styles per game to remove seat bias
    const configs = Array.from({ length: playerCount }, (_, i) => {
      const style = STYLES[(g + i) % STYLES.length]!;
      return { seat: i + 1, name: `B${i + 1}`, isBot: true, botStyle: style };
    });
    const state = createGame(configs, 900000 + playerCount * 10000 + g);
    let seed = (g + 1) * 2654435761;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    let guard = 0;
    while (state.phase !== 'GAME_OVER' && guard < 500) {
      guard++;
      if (state.phase === 'SHOWDOWN') {
        totalAccusations += state.showdown?.accusations.length ?? 0;
        advanceAfterShowdown(state);
        continue;
      }
      for (const p of state.players) {
        const act = chooseBotAction(projectView(state, p.seat), p.botStyle ?? 'SHARK', rand);
        if (act) {
          applyAction(state, act);
          const nextPhase = state.phase as string;
          if (nextPhase === 'SHOWDOWN' || nextPhase === 'GAME_OVER') break;
        }
      }
    }
    if (state.phase !== 'GAME_OVER') throw new Error(`Game ${g} stalled at ${state.phase}`);

    totalRounds += state.round;
    if (state.players.filter((p) => p.alive).length === 1) soleSurvivorWins++;
    for (const p of state.players) {
      const st = p.botStyle!;
      styleGames[st] += 1;
      if (state.winnerSeats.includes(p.seat)) {
        styleWins[st] += 1 / state.winnerSeats.length;
        seatWins[p.seat - 1]! += 1 / state.winnerSeats.length;
      }
      totalFishKills += p.stats.fishKills;
      totalBluffs += p.stats.bluffsSucceeded;
    }
  }

  const maxSeatGap = Math.max(...seatWins.map((w) => Math.abs(w / games - 1 / playerCount)));
  const avgRounds = totalRounds / games;
  console.log(
    `[${playerCount}人 × ${games}局] 均轮=${avgRounds.toFixed(2)} | 吃鸡率=${((100 * soleSurvivorWins) / games).toFixed(1)}% | 均掀桌=${(totalAccusations / games).toFixed(2)}/局 | 均钓鱼=${(totalFishKills / games).toFixed(2)} | 均吹牛成功=${(totalBluffs / games).toFixed(2)} | 席位最大偏差=${(100 * maxSeatGap).toFixed(2)}%`,
  );
  const summary = STYLES.map(
    (s) => `${s}:${((100 * styleWins[s]) / Math.max(1, styleGames[s])).toFixed(1)}%`,
  ).join('  ');
  console.log(`   流派胜率: ${summary}`);

  if (maxSeatGap > 0.04) throw new Error(`${playerCount}人席位偏差过大: ${maxSeatGap}`);
  if (avgRounds < 3.5 || avgRounds > 6.9) throw new Error(`${playerCount}人平均轮数异常: ${avgRounds}`);
}

console.log('=== 《空膛加注 / DEAD SPIN》10,000 局数值平衡校验 ===');
for (const n of [3, 4, 5, 6]) {
  runBatch(n, 2500);
}
console.log('全部 10,000 局平衡与稳定性检查通过！');
