import type { ClientGameView, ItemId, ModifierId } from '../../../shared/types.js';
import { ITEMS, MODIFIERS } from '../../../shared/items.js';
import { client } from '../net/client.js';
import { sound } from '../audio/sound.js';
import { Gear, Icon, Prop } from './Art.js';
import { CardView } from './Card.js';

const SHORT: Record<ItemId, string> = {
  UV_LENS: '偷看对手 1 张暗牌',
  VEST: '下次扣枪保命，空膛也碎甲',
  SWAP: '手牌换暗牌，废掉偷看',
  DOUBLE_BARREL: '抓鬼时让输家最多扣两枪',
  UNLOAD: '退 1 发弹，至少留 1 发',
  LOAD_FOE: '给对手多装 1 发弹',
};

export function Market({ game }: { game: ClientGameView }) {
  const me = game.self;
  const waiting = !me.alive || me.shopDone;
  const buy = (item: ItemId | null) => {
    sound.play(item ? 'item' : 'card');
    client.send({ type: 'ACTION', action: { type: 'SHOP_BUY', item } });
  };
  return (
    <section className="interlude market">
      <h2>{!me.alive ? '黑市营业中' : waiting ? '等待其他牌手' : '黑市补给'}</h2>
      <p>
        {!me.alive
          ? '下一轮由幽灵定规矩'
          : waiting
            ? me.items.length === 2
              ? '道具已满'
              : '本轮选购已结束'
            : `可买 1 件 · 下轮表态时使用 · 余额 $${me.chips}`}
      </p>
      <div className="shop-grid">
        {me.shopOffers.map((item) => (
          <button
            type="button"
            className="shop-tile"
            data-item={item}
            key={item}
            disabled={waiting || me.items.length >= 2 || me.chips < ITEMS[item].price}
            onClick={() => buy(item)}
            title={ITEMS[item].shortDesc}
          >
            <span className="shop-art">
              <Gear item={item} />
            </span>
            <b>{ITEMS[item].name}</b>
            <span>{SHORT[item]}</span>
            <strong>${ITEMS[item].price}</strong>
          </button>
        ))}
        {!me.alive && (
          <span className="waiting-ghost">
            <Prop name="ghost" />
          </span>
        )}
      </div>
      {!waiting && (
        <div className="action-dock">
          <button type="button" className="btn-ghost" onClick={() => buy(null)}>
            跳过 · 留着筹码
          </button>
        </div>
      )}
    </section>
  );
}

function VoteArt({ id }: { id: ModifierId }) {
  if (id === 'NO_COWARDS') return <Prop name="gun" />;
  if (id === 'MIN_TWO')
    return (
      <span className="two-backs">
        <CardView faceDown mini />
        <CardView faceDown mini />
      </span>
    );
  if (id === 'HIGH_STAKES')
    return (
      <>
        <Gear item="UV_LENS" />
        <Icon name="aim" size={42} />
      </>
    );
  return <Prop name="chips" />;
}

export function Vote({ game }: { game: ClientGameView }) {
  const { ghostVote, alive } = game.self;
  return (
    <section className="interlude ballot">
      <h2>幽灵暗庄</h2>
      <p>
        {alive ? '幽灵正在投票改变本轮规矩' : ghostVote ? '已投票 · 等待其他幽灵' : '选一条规矩 · 平票随机'}
      </p>
      <div className="action-dock">
        {game.ghostOptions?.map((id) => (
          <button
            className="shop-tile"
            key={id}
            type="button"
            disabled={alive || !!ghostVote}
            aria-pressed={ghostVote === id}
            onClick={() => {
              sound.play('item');
              client.send({ type: 'ACTION', action: { type: 'GHOST_VOTE', modifier: id } });
            }}
          >
            <span className="shop-art">
              <VoteArt id={id} />
            </span>
            <b>{MODIFIERS[id].name}</b>
            <span>{MODIFIERS[id].desc}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
