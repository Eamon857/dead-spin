import type { ClientGameView, GameAction, StickerId, StickerPop } from './types.js';

export type RoomPace = 'relaxed' | 'standard' | 'fast';

export interface LobbyMember {
  seat: number;
  name: string;
  isBot: boolean;
  /** Disconnected human covered by AI until their token reconnects. */
  managed: boolean;
  online: boolean;
  ready: boolean;
}

export interface RoomSnapshot {
  code: string;
  matchId: number;
  /** At game over, PLAY_AGAIN reopens this lobby if a human is missing. */
  needsLobby: boolean;
  serverNow: number;
  hostSeat: number;
  selfSeat: number;
  pace: RoomPace;
  tutorial: boolean;
  members: LobbyMember[];
  game: ClientGameView | null;
}

export type ClientActionPayload = GameAction extends infer U
  ? U extends GameAction
    ? Omit<U, 'seat'>
    : never
  : never;

export type ClientMessage =
  | { type: 'PING' }
  | { type: 'CREATE'; name: string; mode?: 'room' | 'solo' | 'tutorial'; pace?: RoomPace }
  | { type: 'JOIN'; code: string; name: string }
  | { type: 'RECONNECT'; code: string; token: string }
  | { type: 'RENAME'; name: string }
  | { type: 'SET_PACE'; pace: RoomPace }
  | { type: 'ADD_BOT' }
  | { type: 'REMOVE_BOT'; seat: number }
  | { type: 'READY'; ready: boolean }
  | { type: 'START' }
  | { type: 'PLAY_AGAIN'; matchId: number }
  | { type: 'LEAVE' }
  | { type: 'ACTION'; action: ClientActionPayload }
  | { type: 'NEXT_STEP' }
  | { type: 'STICKER'; targetSeat: number; sticker: StickerId }
  | { type: 'KNOCK' };

export type ServerMessage =
  | { type: 'PONG' }
  | { type: 'WELCOME'; code: string; seat: number; token: string }
  | { type: 'STATE'; room: RoomSnapshot }
  | { type: 'STICKER'; pop: StickerPop }
  | { type: 'KNOCK'; fromSeat: number; fromName: string }
  | { type: 'ITEM_FX'; seat: number; name: string; item: string; targetSeat?: number }
  | { type: 'NOTICE'; text: string }
  | { type: 'ERROR'; text: string }
  | { type: 'LEFT'; text?: string };
