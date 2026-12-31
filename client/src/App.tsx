import { useEffect, useState, useSyncExternalStore } from 'react';
import { ITEMS } from '../../shared/items.js';
import { client } from './net/client.js';
import { sound } from './audio/sound.js';
import { Entry, WaitingLobby } from './components/Lobby.js';
import { Table } from './components/Table.js';
import { CardView } from './components/Card.js';
import { Gear, Prop } from './components/Art.js';
import { CylinderMini } from './components/Icons.js';

function RulesDrawer({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', escape);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', escape);
    };
  }, [onClose]);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="rules-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="60秒规则速查"
      >
        <h2>
          <span>60 秒看懂牌桌</span>
          <button type="button" className="btn-ghost" aria-label="关闭规则" autoFocus onClick={onClose}>
            ×
          </button>
        </h2>
        <div className="rule-row">
          <Prop name="chips" />
          <div>
            <h3>活到最后，或第 7 轮最有钱</h3>
            <p>起手 $60。若全灭，比较最后出局者的筹码。同分并列。</p>
          </div>
        </div>
        <h3>扣 1–3 张，报 $1–9</h3>
        <p>幸存且没被抓包的最高报价赢底池，同价平分。</p>
        <div className="rule-examples">
          <div>
            <div className="showdown-cards-list">
              <CardView mini card={{ kind: 'REAL', id: 'three', value: 3 }} />
            </div>
            <b>报 $9 · 吹牛</b>
            <p>真钞得报总和</p>
          </div>
          <div>
            <div className="showdown-cards-list">
              <CardView mini card={{ kind: 'REAL', id: 'three', value: 3 }} />
              <CardView mini card={{ kind: 'WILD', id: 'star', value: 0 }} />
            </div>
            <b>报 $4–7 · 真</b>
            <p>★ 算 $1–4</p>
          </div>
          <div>
            <div className="showdown-cards-list">
              <CardView mini card={{ kind: 'FAKE', id: 'fake', value: 3 }} />
              <CardView mini card={{ kind: 'BOMB', id: 'bomb', value: 0 }} />
            </div>
            <b>含任一张</b>
            <p>怎么报都算谎</p>
          </div>
        </div>
        <div className="rule-row">
          <Prop name="gun" />
          <div>
            <h3>点对手抓鬼，或稳一手</h3>
            <p>
              抓中，他扣枪，你领赏。抓错，<strong>你赔钱、你扣枪</strong>。稳一手也能赢底池。
            </p>
          </div>
        </div>
        <div className="rule-row">
          <CylinderMini bullets={2} size={56} />
          <div>
            <h3>空膛活命，实弹出局</h3>
            <p>六孔从 1 发开始，活过一枪就多 1 发。防弹马甲可保一次命。</p>
          </div>
        </div>
        <div className="rule-row">
          <Prop name="ghost" />
          <div>
            <h3>出局后当幽灵暗庄</h3>
            <p>投票定下轮规矩，表态时偷看一张牌。点对手再贴纸报信，也能骗他们！</p>
          </div>
        </div>
        <details>
          <summary>暗雷收益与怯场惩罚</summary>
          <p>藏雷没被抓且活下来，从其他幸存者各偷最多 $20。被抓则先加一发实弹再扣枪。</p>
          <p>
            无人抓鬼时，或第 3 轮起，每轮排除底池赢家、被抓包和抓中者，剩余幸存者中报价最低的一人罚最多
            $20。第 3 轮还加一弹，第 4 轮起红灯翻倍底池并强制怯场者扣枪。
          </p>
        </details>
        <h3>黑市道具 · 最多持 2 件</h3>
        <p>每轮买 1 件或跳过。表态前可用 1 件，双倍枪管随抓鬼叠加。</p>
        <ul>
          {Object.values(ITEMS).map((it) => (
            <li key={it.id}>
              <Gear item={it.id} />
              <div>
                <strong>
                  {it.name} · ${it.price}
                </strong>
                <p>{it.shortDesc}</p>
              </div>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

export function App() {
  const net = useSyncExternalStore(client.subscribe, client.snapshot);
  const sfxOn = useSyncExternalStore(sound.subscribe, sound.isSfxOn);
  const bgmOn = useSyncExternalStore(sound.subscribe, sound.isBgmOn);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [knockAnim, setKnockAnim] = useState(false);

  useEffect(() => {
    const stopNet = client.watch();
    const stopAudio = sound.watch();
    return () => {
      stopNet();
      stopAudio();
    };
  }, []);

  useEffect(() => {
    if (!net.knockStamp) return;
    setKnockAnim(true);
    const t = window.setTimeout(() => setKnockAnim(false), 300);
    return () => clearTimeout(t);
  }, [net.knockStamp]);

  const recovering = Boolean(net.room && net.status !== 'connected');
  const redLight = Boolean(net.room?.game?.redLight);

  return (
    <div className="casino-shell" data-status={net.status} data-redlight={redLight} data-knock={knockAnim}>
      <div className="casino-content" inert={recovering || rulesOpen}>
        {!net.room ? (
          <Entry status={net.status} onOpenRules={() => setRulesOpen(true)} />
        ) : !net.room.game ? (
          <WaitingLobby room={net.room} onOpenRules={() => setRulesOpen(true)} />
        ) : (
          <Table
            key={net.room.code + '-' + net.room.matchId}
            room={net.room}
            stickers={net.stickers}
            effects={net.effects}
            onOpenRules={() => setRulesOpen(true)}
            sfxOn={sfxOn}
            bgmOn={bgmOn}
          />
        )}
      </div>

      {recovering && (
        <div className="network-banner" role="status">
          正在恢复原席… 断线超过 15 秒将由 AI 暂代
        </div>
      )}
      {rulesOpen && <RulesDrawer onClose={() => setRulesOpen(false)} />}
      {net.toast && (
        <div className="toast-banner" data-error={net.toast.isError} role="status">
          {net.toast.text}
        </div>
      )}
    </div>
  );
}
