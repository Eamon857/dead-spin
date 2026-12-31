import type { ItemDef, ItemId, ModifierDef, ModifierId, StickerId } from './types.js';

export const ITEMS: Record<ItemId, ItemDef> = {
  UV_LENS: {
    id: 'UV_LENS',
    name: '紫外透视镜',
    price: 40,
    shortDesc: '偷看任意对手 1 张暗牌，看清真假再决定抓不抓。',
    timing: 'DECIDE',
    needsTarget: true,
  },
  UNLOAD: {
    id: 'UNLOAD',
    name: '退弹钳',
    price: 60,
    shortDesc: '立刻从自己弹巢退掉 1 发实弹（最低保留 1 发）。',
    timing: 'DECIDE',
    needsTarget: false,
  },
  DOUBLE_BARREL: {
    id: 'DOUBLE_BARREL',
    name: '双倍枪管',
    price: 50,
    shortDesc: '抓鬼时附加，不占主动道具次数。败者最多连扣两枪，多人同抓不叠加。',
    timing: 'DECIDE',
    needsTarget: false,
  },
  VEST: {
    id: 'VEST',
    name: '防弹马甲',
    price: 70,
    shortDesc: '下次扣枪必定保命，空膛也碎甲，之后实弹 +1（最多 6 发）。',
    timing: 'DECIDE',
    needsTarget: false,
  },
  SWAP: {
    id: 'SWAP',
    name: '老千换牌手',
    price: 45,
    shortDesc: '手牌与暗牌互换 1 张，报价锁定，此前对这堆牌的偷看失效。',
    timing: 'DECIDE',
    needsTarget: false,
  },
  LOAD_FOE: {
    id: 'LOAD_FOE',
    name: '顺手塞弹',
    price: 55,
    shortDesc: '给未满 6 发的对手加 1 发实弹，全桌可见。',
    timing: 'DECIDE',
    needsTarget: true,
  },
};

export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];

export const MODIFIERS: Record<ModifierId, ModifierDef> = {
  STANDARD: {
    id: 'STANDARD',
    name: '标准暗庄',
    desc: '扣 1–3 张牌，存活且未被抓包者中报价最高的赢底池，同价平分。',
  },
  DOUBLE_POT: {
    id: 'DOUBLE_POT',
    name: '双倍底池',
    desc: '本轮中央底池奖金翻倍，胆大者一把翻身！',
  },
  MIN_TWO: {
    id: 'MIN_TWO',
    name: '强行加注',
    desc: '本轮每人至少扣 2 张牌，想老实藏拙更难了。',
  },
  NO_COWARDS: {
    id: 'NO_COWARDS',
    name: '全员禁稳',
    desc: '无人抓鬼时，未赢底池者中报价最低的 1 人受怯场罚并扣 1 枪！',
  },
  HIGH_STAKES: {
    id: 'HIGH_STAKES',
    name: '重赏猎鬼',
    desc: '抓鬼赏金与钓鱼反杀赔付双双翻倍！',
  },
};

export const ACTIVE_MODIFIERS: ModifierId[] = [
  'DOUBLE_POT',
  'MIN_TWO',
  'NO_COWARDS',
  'HIGH_STAKES',
];

export const STICKERS: Record<
  StickerId,
  { id: StickerId; text: string; tone: 'amber' | 'pink' | 'cyan' | 'ghost'; ghostOnly?: boolean }
> = {
  SWEAT: { id: 'SWEAT', text: '汗流浃背', tone: 'amber' },
  ACTING: { id: 'ACTING', text: '这货在演', tone: 'pink' },
  FISHING: { id: 'FISHING', text: '钓鱼呢吧', tone: 'cyan' },
  SOLID: { id: 'SOLID', text: '纯真稳了', tone: 'amber' },
  PULL: { id: 'PULL', text: '请君扣枪', tone: 'pink' },
  GHOST_FAKE: { id: 'GHOST_FAKE', text: '暗庄报信：必假', tone: 'ghost', ghostOnly: true },
  GHOST_REAL: { id: 'GHOST_REAL', text: '暗庄报信：别抓', tone: 'ghost', ghostOnly: true },
};
