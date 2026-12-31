export type CardKind = 'REAL' | 'FAKE' | 'WILD' | 'BOMB';

export interface Card {
  id: string;
  kind: CardKind;
  /** Printed face value: 1|2|3 for REAL, 3 decoy for FAKE, 0 for WILD/BOMB */
  value: number;
}

export type ItemId =
  | 'UV_LENS'
  | 'UNLOAD'
  | 'DOUBLE_BARREL'
  | 'VEST'
  | 'SWAP'
  | 'LOAD_FOE';

export interface ItemDef {
  id: ItemId;
  name: string;
  price: number;
  shortDesc: string;
  timing: 'DECIDE';
  needsTarget: boolean;
}

export type ModifierId =
  | 'STANDARD'
  | 'DOUBLE_POT'
  | 'MIN_TWO'
  | 'NO_COWARDS'
  | 'HIGH_STAKES';

export interface ModifierDef {
  id: ModifierId;
  name: string;
  desc: string;
}

export type StickerId =
  | 'SWEAT'
  | 'ACTING'
  | 'FISHING'
  | 'SOLID'
  | 'PULL'
  | 'GHOST_FAKE'
  | 'GHOST_REAL';

export interface StickerPop {
  id: string;
  fromSeat: number;
  fromName: string;
  targetSeat: number;
  sticker: StickerId;
  isGhost: boolean;
  createdAt: number;
}

export type Phase =
  | 'LOBBY'
  | 'GHOST_VOTE'
  | 'COMMIT'
  | 'DECIDE'
  | 'SHOWDOWN'
  | 'SHOP'
  | 'GAME_OVER';

export interface Decision {
  kind: 'HOLD' | 'ACCUSE';
  targetSeat?: number;
  doubleBarrel?: boolean;
}

export interface PeekRecord {
  targetSeat: number;
  cardIndex: number;
  card: Card;
  /** A swap invalidates the earlier glimpse without revealing the replacement. */
  invalidated?: boolean;
}

export interface PlayerState {
  seat: number;
  name: string;
  isBot: boolean;
  botStyle?: 'SHARK' | 'GAMBLER' | 'HUNTER' | 'CAUTIOUS';
  online: boolean;
  ready: boolean;
  alive: boolean;
  eliminatedRound: number | null;
  chips: number;
  bullets: number; // 1..6
  vest: boolean;
  hand: Card[];
  items: ItemId[];
  shopOffers: ItemId[];
  shopDone: boolean;
  // Current round hidden & public submission
  committed: Card[];
  claimedAmount: number | null;
  decision: Decision | null;
  usedItemThisRound: boolean;
  peeks: PeekRecord[];
  ghostVote: ModifierId | null;
  ghostPeek: PeekRecord | null;
  // Stats for end-of-match awards
  stats: {
    bluffsSucceeded: number;
    caughtLiars: number;
    fishKills: number;
    clicksSurvived: number;
    vestBlocks: number;
  };
}

export interface RevolverPullOutcome {
  seat: number;
  name: string;
  reason: 'CAUGHT_LIE' | 'CAUGHT_BOMB' | 'FALSE_ACCUSE' | 'COWARD';
  bulletsBefore: number;
  bulletsAfter: number;
  chamberIndex: number; // 0..5 visual stop slot
  vestSaved: boolean; // vest was consumed on this pull, including blanks
  vestBlocked: boolean; // a live round actually hit the vest
  fired: boolean; // true = BANG eliminated
  pullNumber: number;
  totalPulls: number;
}

export interface AccusationResolution {
  targetSeat: number;
  targetName: string;
  accuserSeats: number[];
  doubleBarrelSeats: number[];
  cards: Card[];
  claimedAmount: number;
  isLie: boolean;
  hasBomb: boolean;
  bountyPerAccuser: number;
  penaltyPerFalseAccuser: number;
  paidBySeat: Record<number, number>;
  freeItemAwarded: ItemId | null;
}

export interface BombStealOutcome {
  seat: number;
  name: string;
  stolenTotal: number;
  victims: number[];
}

export interface ShowdownReport {
  round: number;
  /** Net change from immediately before adjudication through pot payout. */
  chipDeltaBySeat: Record<number, number>;
  accusations: AccusationResolution[];
  pulls: RevolverPullOutcome[];
  bombSteals: BombStealOutcome[];
  potWinners: { seat: number; name: string; amount: number; claimedAmount: number }[];
  cowardPenalty: { seat: number; name: string; chipsLost: number; forcedSpin: boolean } | null;
  itemEvents: { seat: number; name: string; item: ItemId; targetSeat?: number }[];
  revealedHands: Record<number, { cards: Card[]; claimedAmount: number; isLie: boolean }>;
}

export interface GameState {
  seed: number;
  rngState: number;
  round: number;
  maxRounds: number;
  phase: Phase;
  pot: number;
  modifier: ModifierId;
  ghostOptions: [ModifierId, ModifierId] | null;
  redLight: boolean;
  deck: Card[];
  players: PlayerState[];
  itemEvents: ShowdownReport['itemEvents'];
  showdown: ShowdownReport | null;
  winnerSeats: number[];
  winReason: string;
  nextCardSeq: number;
  tutorial: boolean;
}

// ── Client-projected view (strict hidden-information firewall) ──────────────

export interface PublicPlayerView {
  seat: number;
  name: string;
  isBot: boolean;
  online: boolean;
  ready: boolean;
  alive: boolean;
  eliminatedRound: number | null;
  chips: number;
  bullets: number;
  vest: boolean;
  handCount: number;
  itemCount: number;
  committedCount: number;
  hasCommitted: boolean;
  claimedAmount: number | null;
  hasDecided: boolean;
  shopDone: boolean;
  ghostVoted: boolean;
  stats: PlayerState['stats'];
}

export interface SelfPlayerView extends PublicPlayerView {
  hand: Card[];
  items: ItemId[];
  shopOffers: ItemId[];
  committed: Card[];
  decision: Decision | null;
  usedItemThisRound: boolean;
  peeks: PeekRecord[];
  ghostVote: ModifierId | null;
  ghostPeek: PeekRecord | null;
}

export interface ClientGameView {
  round: number;
  maxRounds: number;
  phase: Phase;
  pot: number;
  modifier: ModifierId;
  ghostOptions: [ModifierId, ModifierId] | null;
  redLight: boolean;
  selfSeat: number;
  self: SelfPlayerView;
  players: PublicPlayerView[];
  showdown: ShowdownReport | null;
  winnerSeats: number[];
  winReason: string;
  tutorial: boolean;
  phaseEndsAt: number | null;
}

// ── Player Actions ──────────────────────────────────────────────────────────

export type GameAction =
  | { type: 'GHOST_VOTE'; seat: number; modifier: ModifierId }
  | { type: 'COMMIT'; seat: number; cardIds: string[]; claimedAmount: number }
  | {
      type: 'USE_ITEM';
      seat: number;
      item: ItemId;
      targetSeat?: number;
      commitCardId?: string;
      handCardId?: string;
    }
  | { type: 'DECIDE'; seat: number; kind: 'HOLD' | 'ACCUSE'; targetSeat?: number; doubleBarrel?: boolean }
  | { type: 'SHOP_BUY'; seat: number; item: ItemId | null };
