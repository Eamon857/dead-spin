import { randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  advanceAfterShowdown,
  applyAction,
  createGame,
  forcePhaseTimeout,
  projectView,
} from '../shared/engine.js';
import { chooseBotAction } from '../shared/bot.js';
import { STICKERS } from '../shared/items.js';
import { showdownDuration } from '../shared/timing.js';
import { parseMessage } from './validation.js';
import type {
  RoomPace,
  RoomSnapshot,
  ServerMessage,
} from '../shared/protocol.js';
import type { GameAction, GameState, StickerId } from '../shared/types.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const BOT_NAMES = ['老K', '红桃七', '花猫', '黑桃A', '鬼手', '白手套'];
const BOT_STYLES = ['SHARK', 'GAMBLER', 'HUNTER', 'CAUTIOUS'] as const;
const RECONNECT_GRACE = 15_000;
const MAX_ROOMS = 256;

// The arrays never exceed their window limits and socket entries are weak.
function take(times: number[], limit: number, interval: number): boolean {
  const now = Date.now();
  while (times.length && times[0]! <= now - interval) times.shift();
  if (times.length >= limit) return false;
  times.push(now);
  return true;
}

interface SocketBudget {
  messages: number[];
  actions: number[];
  stickers: number[];
  knocks: number[];
  warnedAt: number;
}

interface SeatSlot {
  seat: number;
  name: string;
  isBot: boolean;
  botStyle?: (typeof BOT_STYLES)[number];
  token: string;
  ws: WebSocket | null;
  online: boolean;
  ready: boolean;
  managed: boolean;
  /** A departed player's AI substitute is only eligible for the current match. */
  replacement?: boolean;
  graceTimer?: NodeJS.Timeout;
}

interface Room {
  code: string;
  hostSeat: number;
  pace: RoomPace;
  tutorial: boolean;
  seats: SeatSlot[];
  game: GameState | null;
  phaseEndsAt: number | null;
  phaseTimer: NodeJS.Timeout | null;
  botTimers: Map<number, NodeJS.Timeout>;
  showdownVotes: Set<number>;
  matchId: number;
  lastActivity: number;
}

function needsLobby(room: Room): boolean {
  return room.game?.phase === 'GAME_OVER' && room.seats.some((s) => s.replacement || !s.online);
}

function uniqueName(room: Room, name: string, seat: number): string {
  let candidate = name;
  while (room.seats.some((s) => s.name === candidate)) {
    const suffix = String(seat++);
    candidate = Array.from(name).slice(0, 10 - suffix.length).join('') + suffix;
  }
  return candidate;
}

function genCode(existing: Map<string, Room>): string {
  for (let tries = 0; tries < 50; tries++) {
    let code = '';
    const bytes = randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
    }
    if (!existing.has(code)) return code;
  }
  throw new Error('暂时无法分配房间号，请稍后再试');
}

function send(ws: WebSocket | null, msg: ServerMessage): void {
  if (!ws || ws.readyState !== 1) return;
  // A stalled phone should reconnect to a fresh snapshot instead of queuing
  // every obsolete one in the server's memory.
  if (ws.bufferedAmount > 256 * 1024) {
    ws.terminate();
    return;
  }
  ws.send(JSON.stringify(msg));
}

export class RoomManager {
  private rooms = new Map<string, Room>();
  private socketIndex = new Map<WebSocket, { room: Room; seat: number }>();
  private budgets = new WeakMap<WebSocket, SocketBudget>();
  private createsByIp = new Map<string, number[]>();
  private sweepTimer: NodeJS.Timeout;

  constructor() {
    this.sweepTimer = setInterval(() => this.sweepIdle(), 30_000);
    this.sweepTimer.unref();
  }

  close(): void {
    clearInterval(this.sweepTimer);
    for (const room of this.rooms.values()) this.destroyRoom(room, '牌桌服务已关闭');
    this.createsByIp.clear();
  }

  stats() {
    return {
      rooms: this.rooms.size,
      connections: this.socketIndex.size,
    };
  }

  private clearTimers(room: Room): void {
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    for (const t of room.botTimers.values()) clearTimeout(t);
    room.botTimers.clear();
    room.showdownVotes.clear();
    room.phaseEndsAt = null;
  }

  private destroyRoom(room: Room, text: string): void {
    this.clearTimers(room);
    this.rooms.delete(room.code);
    for (const slot of room.seats) {
      clearTimeout(slot.graceTimer);
      if (!slot.ws) continue;
      this.socketIndex.delete(slot.ws);
      send(slot.ws, { type: 'LEFT', text });
      slot.ws = null;
    }
  }

  private sweepIdle(): void {
    const now = Date.now();
    for (const [ip, times] of this.createsByIp) {
      if (now - times.at(-1)! >= 60_000) this.createsByIp.delete(ip);
    }
    for (const room of this.rooms.values()) {
      const anyOnline = room.seats.some((s) => !s.isBot && s.online);
      const ttl = anyOnline ? 45 * 60_000 : 3 * 60_000;
      if (now - room.lastActivity >= ttl) {
        this.destroyRoom(room, '牌桌已因空闲关闭，请重新建房');
      }
    }
  }

  private broadcastState(room: Room): void {
    const serverNow = Date.now();
    const returnToLobby = needsLobby(room);
    const members = room.seats.map((s) => ({
      seat: s.seat,
      name: s.name,
      isBot: s.isBot,
      managed: s.managed,
      online: s.online,
      ready: s.ready,
    }));
    for (const s of room.seats) {
      if (s.isBot || !s.ws) continue;
      const snap: RoomSnapshot = {
        code: room.code,
        matchId: room.matchId,
        needsLobby: returnToLobby,
        serverNow,
        hostSeat: room.hostSeat,
        selfSeat: s.seat,
        pace: room.pace,
        tutorial: room.tutorial,
        members,
        game: room.game ? projectView(room.game, s.seat, room.phaseEndsAt) : null,
      };
      send(s.ws, { type: 'STATE', room: snap });
    }
  }

  private broadcastAll(room: Room, msg: ServerMessage): void {
    for (const s of room.seats) {
      if (!s.isBot && s.ws) send(s.ws, msg);
    }
  }

  private schedulePhase(room: Room): void {
    this.clearTimers(room);
    const g = room.game;
    if (!g || g.phase === 'GAME_OVER') return;

    const unlimited = room.pace === 'relaxed' || room.tutorial;
    const msByPhase = (): number | null => {
      if (g.phase === 'SHOWDOWN') {
        const pullCount = g.showdown?.pulls.length ?? 0;
        const accCount = g.showdown?.accusations.length ?? 0;
        return showdownDuration(pullCount, accCount);
      }
      if (unlimited) return null;
      if (g.phase === 'GHOST_VOTE') return 7_000;
      if (g.phase === 'COMMIT') return room.pace === 'fast' ? 12_000 : 18_000;
      if (g.phase === 'DECIDE') return room.pace === 'fast' ? 14_000 : 20_000;
      if (g.phase === 'SHOP') return room.pace === 'fast' ? 9_000 : 13_000;
      return null;
    };

    const duration = msByPhase();
    if (duration !== null) {
      room.phaseEndsAt = Date.now() + duration;
      room.phaseTimer = setTimeout(() => {
        if (!room.game) return;
        const prev = room.game.phase;
        const prevRound = room.game.round;
        forcePhaseTimeout(room.game);
        if (room.game.phase !== prev || room.game.round !== prevRound) {
          this.schedulePhase(room);
        }
        this.broadcastState(room);
      }, duration);
    }

    this.scheduleBots(room);
  }

  private scheduleBots(room: Room): void {
    const g = room.game;
    if (!g || g.phase === 'SHOWDOWN' || g.phase === 'GAME_OVER') return;

    for (const slot of room.seats) {
      this.scheduleBot(room, slot, 450 + Math.floor(Math.random() * 1100));
    }
  }

  private scheduleBot(room: Room, slot: SeatSlot, delay: number): void {
    if ((!slot.isBot && !slot.managed) || room.botTimers.has(slot.seat)) return;
    const timer = setTimeout(() => {
      room.botTimers.delete(slot.seat);
      if (slot.isBot || slot.managed) this.runSingleBot(room, slot);
    }, delay);
    room.botTimers.set(slot.seat, timer);
  }

  private runSingleBot(room: Room, slot: SeatSlot): void {
    const g = room.game;
    if (!g || g.phase === 'SHOWDOWN' || g.phase === 'GAME_OVER') return;
    const prevPhase = g.phase;
    const prevRound = g.round;

    const act = chooseBotAction(projectView(g, slot.seat, room.phaseEndsAt), slot.botStyle ?? 'SHARK');
    if (!act) return;

    try {
      applyAction(g, act);
      if (act.type === 'USE_ITEM') {
        this.broadcastAll(room, {
          type: 'ITEM_FX',
          seat: slot.seat,
          name: slot.name,
          item: act.item,
          targetSeat: act.targetSeat,
        });
        // Bot used an item in DECIDE -> schedule its actual HOLD/ACCUSE decision next!
        this.scheduleBot(room, slot, 650);
      } else if (act.type === 'DECIDE' && act.kind === 'ACCUSE' && act.targetSeat && Math.random() < 0.45) {
        const sticker: StickerId = Math.random() < 0.5 ? 'ACTING' : 'PULL';
        this.broadcastAll(room, {
          type: 'STICKER',
          pop: {
            id: randomBytes(4).toString('hex'),
            fromSeat: slot.seat,
            fromName: slot.name,
            targetSeat: act.targetSeat,
            sticker,
            isGhost: false,
            createdAt: Date.now(),
          },
        });
      }
      if (g.phase !== prevPhase || g.round !== prevRound) {
        this.schedulePhase(room);
      }
      this.broadcastState(room);
    } catch {
      // Phase already moved on; ignore stale bot action
    }
  }

  private nextSeatNumber(room: Room): number {
    for (let seat = 1; seat <= 6; seat++) {
      if (!room.seats.some((s) => s.seat === seat)) return seat;
    }
    throw new Error('牌桌已满（最多 6 人）');
  }

  private addBotSeat(room: Room): void {
    const seat = this.nextSeatNumber(room);
    const used = new Set(room.seats.map((s) => s.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) ?? `赌客${seat}`;
    room.seats.push({
      seat,
      name,
      isBot: true,
      botStyle: BOT_STYLES[(seat - 1) % BOT_STYLES.length],
      token: randomBytes(12).toString('hex'),
      ws: null,
      online: true,
      ready: true,
      managed: false,
    });
    room.seats.sort((a, b) => a.seat - b.seat);
  }

  private startMatch(room: Room, rematch = false): void {
    if (room.seats.length < 3) throw new Error('至少需要 3 人才能开局（可点「＋ 添加 AI」）');
    if (!rematch) {
      if (room.seats.some((s) => !s.online)) throw new Error('有朋友掉线，等候重连或释放席位');
      if (room.seats.some((s) => !s.isBot && s.seat !== room.hostSeat && !s.ready)) {
        throw new Error('还有朋友未点击「准备」');
      }
    }
    // Build first. A failed rematch must leave the completed match intact.
    const tutorial = !rematch && room.tutorial;
    const configs = room.seats.map(({ seat, name, isBot, botStyle }) => ({ seat, name, isBot, botStyle }));
    const game = createGame(configs, randomBytes(4).readUInt32BE(0), tutorial);
    for (const s of room.seats) s.ready = true;
    room.matchId++;
    room.game = game;
    room.tutorial = tutorial;
    this.schedulePhase(room);
    this.broadcastState(room);
  }

  private reopenLobby(room: Room): void {
    this.clearTimers(room);
    room.game = null;
    room.tutorial = false;
    // An existing grace timer expires at its original deadline. It now finds
    // a lobby and releases the seat, instead of assigning a new substitute.
    room.seats = room.seats.filter((s) => !s.replacement && (s.online || s.graceTimer));
    for (const slot of room.seats) slot.ready = slot.isBot || slot.seat === room.hostSeat;
    this.broadcastState(room);
  }

  private electHost(room: Room): void {
    const host = room.seats.find((s) => s.seat === room.hostSeat);
    if (host && !host.isBot && (host.online || host.graceTimer)) return;
    room.hostSeat = room.seats.find((s) => !s.isBot && s.online)?.seat ?? 0;
  }

  private vacate(room: Room, slot: SeatSlot, permanent: boolean): void {
    if (!room.game) {
      room.seats = room.seats.filter((s) => s !== slot);
    } else if (permanent) {
      // Explicit LEAVE forfeits the seat. Transport failures keep the token.
      slot.isBot = true;
      slot.replacement = true;
      slot.online = true;
      slot.botStyle = 'SHARK';
      slot.token = '';
      const player = room.game.players.find((p) => p.seat === slot.seat)!;
      player.isBot = true;
      player.online = true;
      player.botStyle = slot.botStyle;
    } else {
      slot.managed = true;
    }
    if (!room.seats.some((s) => !s.isBot)) {
      this.destroyRoom(room, '所有玩家已离桌');
      return;
    }
    this.electHost(room);
    this.scheduleBots(room);
    this.broadcastState(room);
  }

  private detachSocket(ws: WebSocket, permanent: boolean): void {
    const info = this.socketIndex.get(ws);
    if (!info) return;
    this.socketIndex.delete(ws);
    const { room, seat } = info;
    const slot = room.seats.find((s) => s.seat === seat);
    if (!slot || slot.ws !== ws) return;
    slot.ws = null;
    room.lastActivity = Date.now();
    if (permanent) {
      this.vacate(room, slot, true);
      return;
    }
    slot.online = false;
    const player = room.game?.players.find((p) => p.seat === seat);
    if (player) player.online = false;
    // Grace spans phase changes, so it is independent from bot and phase timers.
    slot.graceTimer = setTimeout(() => {
      slot.graceTimer = undefined;
      this.vacate(room, slot, false);
    }, RECONNECT_GRACE);
    this.broadcastState(room);
  }

  handleDisconnect(ws: WebSocket): void {
    this.detachSocket(ws, false);
  }

  private attach(ws: WebSocket, room: Room, slot: SeatSlot): void {
    clearTimeout(slot.graceTimer);
    slot.graceTimer = undefined;
    clearTimeout(room.botTimers.get(slot.seat));
    room.botTimers.delete(slot.seat);
    if (slot.ws && slot.ws !== ws) {
      this.socketIndex.delete(slot.ws);
      slot.ws.close(4001, 'Session replaced');
    }
    slot.ws = ws;
    slot.online = true;
    slot.managed = false;
    const player = room.game?.players.find((p) => p.seat === slot.seat);
    if (player) player.online = true;
    this.electHost(room);
    room.lastActivity = Date.now();
    this.socketIndex.set(ws, { room, seat: slot.seat });
    send(ws, { type: 'WELCOME', code: room.code, seat: slot.seat, token: slot.token });
  }

  handleMessage(ws: WebSocket, raw: string, ip = 'local'): void {
    if (ws.readyState !== 1) return;
    let budget = this.budgets.get(ws);
    if (!budget) {
      budget = { messages: [], actions: [], stickers: [], knocks: [], warnedAt: -Infinity };
      this.budgets.set(ws, budget);
    }
    if (!take(budget.messages, 24, 1000)) {
      if (Date.now() - budget.warnedAt >= 1000) {
        budget.warnedAt = Date.now();
        send(ws, { type: 'ERROR', text: '操作过快，请稍后再试' });
      }
      return;
    }

    try {
      const msg = parseMessage(raw);
      if (msg.type === 'PING') {
        send(ws, { type: 'PONG' });
        return;
      }
      if (msg.type === 'CREATE') {
        if (this.rooms.size >= MAX_ROOMS) throw new Error('牌桌暂时已满，请稍后再试');
        const times = this.createsByIp.get(ip) ?? [];
        if (!take(times, 12, 60_000)) throw new Error('建房过于频繁，请稍后再试');
        this.createsByIp.set(ip, times);
        const code = genCode(this.rooms);
        const mode = msg.mode ?? 'room';
        const host: SeatSlot = {
          seat: 1, name: msg.name, isBot: false, token: randomBytes(16).toString('hex'),
          ws: null, online: true, ready: true, managed: false,
        };
        const room: Room = {
          code,
          hostSeat: 1,
          pace: msg.pace ?? (mode === 'tutorial' ? 'relaxed' : 'standard'),
          tutorial: mode === 'tutorial',
          seats: [host],
          game: null,
          phaseEndsAt: null,
          phaseTimer: null,
          botTimers: new Map(),
          showdownVotes: new Set(),
          matchId: 0,
          lastActivity: Date.now(),
        };
        this.detachSocket(ws, true);
        this.rooms.set(code, room);
        this.attach(ws, room, host);
        if (mode === 'room') {
          this.broadcastState(room);
        } else {
          this.addBotSeat(room);
          this.addBotSeat(room);
          if (mode === 'solo') this.addBotSeat(room);
          this.startMatch(room);
        }
        return;
      }

      if (msg.type === 'JOIN') {
        const room = this.rooms.get(msg.code);
        if (!room) throw new Error('房间号不存在或已关闭');
        if (this.socketIndex.get(ws)?.room === room) throw new Error('你已在该桌');
        if (room.game) throw new Error('该桌已开局，请另开新桌');
        const seat = this.nextSeatNumber(room);
        const slot: SeatSlot = {
          seat, name: uniqueName(room, msg.name, seat), isBot: false,
          token: randomBytes(16).toString('hex'), ws: null, online: true, ready: false, managed: false,
        };
        this.detachSocket(ws, true);
        room.seats.push(slot);
        room.seats.sort((a, b) => a.seat - b.seat);
        this.attach(ws, room, slot);
        this.broadcastState(room);
        return;
      }

      if (msg.type === 'RECONNECT') {
        const room = this.rooms.get(msg.code);
        const slot = room?.seats.find((s) => !s.isBot && s.token === msg.token);
        const existing = this.socketIndex.get(ws);
        if (!room || !slot) {
          if (existing) throw new Error('该席位已失效，你仍在原桌');
          send(ws, { type: 'LEFT', text: '牌桌或席位已失效，请重新入桌' });
          return;
        }
        if (existing?.room === room && existing.seat !== slot.seat) {
          throw new Error('你已在该桌');
        }
        if (existing && existing.room !== room) this.detachSocket(ws, true);
        this.attach(ws, room, slot);
        this.broadcastState(room);
        return;
      }

      const info = this.socketIndex.get(ws);
      if (!info) throw new Error('请先加入房间');
      const { room, seat } = info;
      const me = room.seats.find((s) => s.seat === seat);
      if (!me || me.ws !== ws) throw new Error('席位已失效');
      room.lastActivity = Date.now();

      switch (msg.type) {
        case 'LEAVE': {
          this.detachSocket(ws, true);
          send(ws, { type: 'LEFT' });
          return;
        }
        case 'RENAME': {
          if (room.game) throw new Error('开局后不能改名');
          const next = msg.name;
          if (room.seats.some((s) => s.seat !== seat && s.name === next)) {
            throw new Error('同桌已有重名');
          }
          me.name = next;
          this.broadcastState(room);
          return;
        }
        case 'SET_PACE': {
          if (room.hostSeat !== seat || room.game) throw new Error('仅桌主在开局前可调节节奏');
          if (room.pace === msg.pace) return;
          room.pace = msg.pace;
          this.broadcastState(room);
          return;
        }
        case 'ADD_BOT': {
          if (room.hostSeat !== seat || room.game) throw new Error('仅桌主在开局前可添加 AI');
          this.addBotSeat(room);
          this.broadcastState(room);
          return;
        }
        case 'REMOVE_BOT': {
          if (room.hostSeat !== seat || room.game) throw new Error('仅桌主可移除 AI');
          const idx = room.seats.findIndex((s) => s.seat === msg.seat && s.isBot);
          if (idx >= 0) {
            room.seats.splice(idx, 1);
            this.broadcastState(room);
          }
          return;
        }
        case 'READY': {
          if (room.game || me.ready === msg.ready) return;
          me.ready = msg.ready;
          this.broadcastState(room);
          return;
        }
        case 'START': {
          if (room.hostSeat !== seat || room.game) throw new Error('仅桌主可开始对局');
          this.startMatch(room);
          return;
        }
        case 'PLAY_AGAIN': {
          if (room.hostSeat !== seat) throw new Error('仅桌主可发起下一局');
          if (room.game?.phase !== 'GAME_OVER' || msg.matchId !== room.matchId) {
            throw new Error('只能在本局结束后再来一局');
          }
          if (needsLobby(room)) this.reopenLobby(room);
          else this.startMatch(room, true);
          return;
        }
        case 'NEXT_STEP': {
          if (!room.game || room.game.phase !== 'SHOWDOWN') return;
          room.showdownVotes.add(seat);
          const activeHumans = room.seats.filter((s) => !s.isBot && s.online);
          if (activeHumans.every((h) => room.showdownVotes.has(h.seat))) {
            advanceAfterShowdown(room.game);
            this.schedulePhase(room);
            this.broadcastState(room);
          }
          return;
        }
        case 'ACTION': {
          if (!take(budget.actions, 12, 1000)) throw new Error('操作过快，请稍后再试');
          if (!room.game) throw new Error('对局尚未开始');
          const prevPhase = room.game.phase;
          const prevRound = room.game.round;
          const fullAction: GameAction = { ...msg.action, seat };
          applyAction(room.game, fullAction);
          if (fullAction.type === 'USE_ITEM') {
            this.broadcastAll(room, {
              type: 'ITEM_FX',
              seat,
              name: me.name,
              item: fullAction.item,
              targetSeat: fullAction.targetSeat,
            });
          }
          if (room.game.phase !== prevPhase || room.game.round !== prevRound) {
            this.schedulePhase(room);
          }
          this.broadcastState(room);
          return;
        }
        case 'STICKER': {
          const def = STICKERS[msg.sticker];
          if (!room.seats.some((s) => s.seat === msg.targetSeat)) throw new Error('请选择有效席位');
          if (!take(budget.stickers, 1, 800)) throw new Error('贴纸冷却中');
          const gp = room.game?.players.find((p) => p.seat === seat);
          const isGhost = gp ? !gp.alive : false;
          if (def.ghostOnly && !isGhost) throw new Error('仅幽灵可以使用此贴纸');
          this.broadcastAll(room, {
            type: 'STICKER',
            pop: {
              id: randomBytes(4).toString('hex'),
              fromSeat: seat,
              fromName: me.name,
              targetSeat: msg.targetSeat,
              sticker: msg.sticker,
              isGhost,
              createdAt: Date.now(),
            },
          });
          return;
        }
        case 'KNOCK': {
          if (!take(budget.knocks, 1, 1500)) throw new Error('拍桌冷却中');
          this.broadcastAll(room, { type: 'KNOCK', fromSeat: seat, fromName: me.name });
          return;
        }
      }
    } catch (err) {
      send(ws, { type: 'ERROR', text: err instanceof Error ? err.message : '操作无效' });
    }
  }
}
