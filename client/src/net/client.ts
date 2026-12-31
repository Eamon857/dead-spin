import type { ClientMessage, RoomSnapshot, ServerMessage } from '../../../shared/protocol.js';
import { ITEMS } from '../../../shared/items.js';
import type { ItemId, StickerPop } from '../../../shared/types.js';
import { sound } from '../audio/sound.js';

export interface NetState {
  status: 'connecting' | 'connected' | 'reconnecting';
  room: RoomSnapshot | null;
  toast: { text: string; isError: boolean; id: number } | null;
  stickers: StickerPop[];
  effects: { id: number; text: string; seat: number; item?: ItemId; targetSeat?: number }[];
  knockStamp: number;
}

const TOKEN_KEY = 'deadspin.session';
type Session = { code: string; token: string };

function readSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY);
    const requested = new URLSearchParams(location.search).get('room')?.toUpperCase();
    const saved: Session | null = raw && JSON.parse(raw);
    if (saved && /^[a-f0-9]{32}$/.test(saved.token) && /^[A-Z0-9]{6}$/.test(saved.code)
      && (!requested || requested === saved.code)) return { code: saved.code, token: saved.token };
  } catch { /* Storage is optional in private tabs. */ }
  return null;
}

class GameClient {
  private ws: WebSocket | null = null;
  private session = readSession();
  private retry?: number;
  private timeout?: number;
  private attempt = 0;
  private toastTimer?: number;
  private nextId = 0;
  private listeners = new Set<() => void>();
  private state: NetState = {
    status: 'connecting', room: null, toast: null, stickers: [], effects: [], knockStamp: 0,
  };

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  snapshot = () => this.state;

  private update(patch: Partial<NetState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((f) => f());
  }

  notify(text: string, isError = false) {
    window.clearTimeout(this.toastTimer);
    this.update({ toast: { text, isError, id: ++this.nextId } });
    this.toastTimer = window.setTimeout(() => this.update({ toast: null }), 3200);
  }

  private setSession(session: Session | null) {
    this.session = session;
    try {
      if (session) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch { /* The live tab retains its in-memory token. */ }
    const url = new URL(location.href);
    if (session) url.searchParams.set('room', session.code);
    else url.searchParams.delete('room');
    history.replaceState(null, '', url);
  }

  private resetRoom() {
    this.setSession(null);
    this.update({ room: null, stickers: [], effects: [], knockStamp: 0, toast: null });
  }

  private connected() {
    window.clearTimeout(this.timeout);
    this.attempt = 0;
    if (this.state.status !== 'connected') this.update({ status: 'connected' });
  }

  // Do not wait for the old TCP close handshake when a phone changes networks.
  private abandon(ws: WebSocket | null) {
    if (ws !== this.ws) return;
    this.ws = null;
    window.clearTimeout(this.timeout);
    ws?.close();
    this.update({ status: 'reconnecting' });
    if (navigator.onLine) this.connect();
  }

  // A mobile tab can resume with an apparently open but stale TCP connection.
  private probe = () => {
    if (document.hidden || !navigator.onLine) return;
    const ws = this.ws;
    if (!ws) return this.connect();
    if (ws.readyState !== WebSocket.OPEN || this.state.status !== 'connected') return;
    ws.send(JSON.stringify({ type: 'PING' }));
    window.clearTimeout(this.timeout);
    this.timeout = window.setTimeout(() => this.abandon(ws), 5000);
  };

  watch() {
    const offline = () => this.abandon(this.ws);
    window.addEventListener('offline', offline);
    window.addEventListener('online', this.probe);
    window.addEventListener('pageshow', this.probe);
    document.addEventListener('visibilitychange', this.probe);
    const interval = window.setInterval(this.probe, 25_000);
    this.connect();
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', this.probe);
      window.removeEventListener('pageshow', this.probe);
      document.removeEventListener('visibilitychange', this.probe);
    };
  }

  private connect() {
    if (this.ws || !navigator.onLine) return;
    window.clearTimeout(this.retry);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    this.timeout = window.setTimeout(() => this.abandon(ws), 75_000);

    ws.addEventListener('open', () => {
      if (ws !== this.ws) return;
      if (this.session) {
        // Only STATE confirms that the old seat has actually been restored.
        ws.send(JSON.stringify({ type: 'RECONNECT', ...this.session }));
        window.clearTimeout(this.timeout);
        this.timeout = window.setTimeout(() => this.abandon(ws), 8000);
      } else this.connected();
    });
    ws.addEventListener('message', (event) => {
      if (ws !== this.ws) return;
      let msg: ServerMessage;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      this.receive(msg);
    });
    ws.addEventListener('close', (event) => {
      if (ws !== this.ws) return;
      window.clearTimeout(this.timeout);
      this.ws = null;
      if (event.code === 4001) {
        // Reopen a clean foyer connection, never contend for the replaced seat.
        this.resetRoom();
        this.notify('席位已在另一页面恢复，请在新页面继续。');
      }
      this.update({ status: 'reconnecting' });
      const delay = Math.min(8000, 650 * 2 ** Math.min(this.attempt++, 4));
      this.retry = window.setTimeout(() => this.connect(), delay + Math.random() * 300);
    });
  }

  private receive(msg: ServerMessage) {
    switch (msg.type) {
      case 'PONG':
        window.clearTimeout(this.timeout);
        return;
      case 'WELCOME':
        this.setSession({ code: msg.code, token: msg.token });
        return;
      case 'STATE': {
        const room = msg.room;
        const old = this.state.room;
        const game = room.game;
        const fresh = old?.code !== room.code || old.matchId !== room.matchId;
        if (game?.phaseEndsAt != null) {
          // Keep a stable local deadline across snapshots of the same phase.
          const prev = old?.game;
          game.phaseEndsAt = !fresh && prev?.round === game.round && prev.phase === game.phase && prev.phaseEndsAt
            ? prev.phaseEndsAt : Date.now() + (game.phaseEndsAt - room.serverNow);
        }
        const changedPhase = fresh || old.game?.phase !== game?.phase || old.game?.round !== game?.round;
        this.connected();
        this.update({ room, ...(changedPhase ? { stickers: [], effects: [], toast: null } : {}) });
        return;
      }
      case 'LEFT': {
        const restoring = this.state.status !== 'connected';
        this.resetRoom();
        this.connected();
        if (restoring) this.notify('原房间或席位已失效，请重新组桌。', true);
        else if ('text' in msg && typeof msg.text === 'string') this.notify(msg.text);
        return;
      }
      case 'STICKER': {
        const pop = msg.pop;
        if (pop.fromSeat !== this.state.room?.selfSeat) sound.play('sticker');
        const next = this.state.stickers.filter((s) => s.targetSeat !== pop.targetSeat);
        this.update({ stickers: [...next, pop] });
        window.setTimeout(() => {
          this.update({ stickers: this.state.stickers.filter((s) => s.id !== pop.id) });
        }, 3200);
        return;
      }
      case 'KNOCK':
        if (msg.fromSeat !== this.state.room?.selfSeat) sound.play('knock');
        this.update({ knockStamp: Date.now() });
        this.effect(`${msg.fromName} 拍了拍桌子！`, msg.fromSeat);
        return;
      case 'ITEM_FX': {
        const target = this.state.room?.members.find((m) => m.seat === msg.targetSeat)?.name;
        const labels: Record<string, string> = {
          UV_LENS: `透视了 ${target ?? '对手'} 的暗牌`,
          UNLOAD: '退掉了 1 发实弹',
          VEST: '穿上了防弹马甲',
          SWAP: '调换了 1 张暗牌',
          LOAD_FOE: `给 ${target ?? '对手'} 塞了 1 发实弹`,
        };
        this.effect(`${msg.name} ${labels[msg.item] ?? '使用了道具'}`, msg.seat,
          Object.hasOwn(ITEMS, msg.item) ? msg.item as ItemId : undefined, msg.targetSeat);
        return;
      }
      case 'NOTICE': this.notify(msg.text); return;
      case 'ERROR': this.notify(msg.text, true); return;
    }
  }

  private effect(text: string, seat: number, item?: ItemId, targetSeat?: number) {
    const id = ++this.nextId;
    this.update({ effects: [...this.state.effects.slice(-5), { id, text, seat, item, targetSeat }] });
    window.setTimeout(() => {
      this.update({ effects: this.state.effects.filter((fx) => fx.id !== id) });
    }, 3200);
  }

  send(msg: ClientMessage) {
    if (this.state.status !== 'connected' || this.ws?.readyState !== WebSocket.OPEN) {
      this.notify('正在恢复连接，请稍候…', true);
      return;
    }
    this.ws.send(JSON.stringify(msg));
  }
}

export const client = new GameClient();
