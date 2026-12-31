import { ACTIVE_MODIFIERS, ITEMS, STICKERS } from '../shared/items.js';
import type { ClientActionPayload, ClientMessage, RoomPace } from '../shared/protocol.js';

type Fields = Record<string, unknown>;

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function only(fields: Fields, ...keys: string[]) {
  return Object.keys(fields).every((key) => key === 'type' || keys.includes(key));
}

function integer(value: unknown, max: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max;
}

function isCardId(value: unknown) {
  return typeof value === 'string' && /^c[1-9]\d{0,8}$/.test(value);
}

function isPace(value: unknown): value is RoomPace {
  return value === 'standard' || value === 'fast' || value === 'relaxed';
}

function isAction(value: unknown): value is ClientActionPayload {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'COMMIT':
      return only(value, 'cardIds', 'claimedAmount') && integer(value.claimedAmount, 9) &&
        Array.isArray(value.cardIds) && value.cardIds.length >= 1 && value.cardIds.length <= 3 &&
        value.cardIds.every(isCardId) && new Set(value.cardIds).size === value.cardIds.length;
    case 'DECIDE':
      if (value.kind === 'HOLD') return only(value, 'kind');
      return value.kind === 'ACCUSE' && only(value, 'kind', 'targetSeat', 'doubleBarrel') &&
        integer(value.targetSeat, 6) && (value.doubleBarrel === undefined || typeof value.doubleBarrel === 'boolean');
    case 'USE_ITEM':
      switch (value.item) {
        case 'UV_LENS':
        case 'LOAD_FOE':
          return only(value, 'item', 'targetSeat') && integer(value.targetSeat, 6);
        case 'VEST':
        case 'UNLOAD':
          return only(value, 'item');
        case 'SWAP':
          return only(value, 'item', 'handCardId', 'commitCardId') && isCardId(value.handCardId) &&
            isCardId(value.commitCardId) && value.handCardId !== value.commitCardId;
        default:
          return false;
      }
    case 'SHOP_BUY':
      return only(value, 'item') && (value.item === null ||
        (typeof value.item === 'string' && Object.hasOwn(ITEMS, value.item)));
    case 'GHOST_VOTE':
      return only(value, 'modifier') && ACTIVE_MODIFIERS.some((id) => id === value.modifier);
    default:
      return false;
  }
}

function isMessage(value: unknown): value is ClientMessage {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'PING':
    case 'ADD_BOT':
    case 'START':
    case 'LEAVE':
    case 'NEXT_STEP':
    case 'KNOCK':
      return only(value);
    case 'CREATE':
      return only(value, 'name', 'mode', 'pace') && typeof value.name === 'string' &&
        (value.mode === undefined || value.mode === 'room' || value.mode === 'solo' || value.mode === 'tutorial') &&
        (value.pace === undefined || isPace(value.pace));
    case 'JOIN':
      return only(value, 'name', 'code') && typeof value.name === 'string' && typeof value.code === 'string';
    case 'RECONNECT':
      // The session lookup treats empty/expired tokens as LEFT, including old clients.
      return only(value, 'code', 'token') && typeof value.code === 'string' &&
        typeof value.token === 'string' && value.token.length <= 64;
    case 'RENAME':
      return only(value, 'name') && typeof value.name === 'string';
    case 'SET_PACE':
      return only(value, 'pace') && isPace(value.pace);
    case 'REMOVE_BOT':
      return only(value, 'seat') && integer(value.seat, 6);
    case 'READY':
      return only(value, 'ready') && typeof value.ready === 'boolean';
    case 'PLAY_AGAIN':
      return only(value, 'matchId') && integer(value.matchId, Number.MAX_SAFE_INTEGER);
    case 'ACTION':
      return only(value, 'action') && isAction(value.action);
    case 'STICKER':
      return only(value, 'targetSeat', 'sticker') && integer(value.targetSeat, 6) &&
        typeof value.sticker === 'string' && Object.hasOwn(STICKERS, value.sticker);
    default:
      return false;
  }
}

export function parseMessage(raw: string): ClientMessage {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('消息格式错误');
  }
  if (!isMessage(value)) throw new Error('操作格式错误，请检查后重试');
  if ('name' in value) {
    value.name = value.name.trim().replace(/\s+/gu, ' ');
    if (!value.name) throw new Error('请先输入一个名字');
    if (Array.from(value.name).length > 10 || /[\p{Cc}\p{Cs}\p{Cf}]/u.test(value.name)) {
      throw new Error('名字最多 10 个字，请勿包含控制字符');
    }
  }
  if ('code' in value) {
    value.code = value.code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(value.code)) throw new Error('请输入 6 位房间邀请码');
  }
  return value;
}
