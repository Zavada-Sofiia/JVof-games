import { useState } from 'react';
import {
  PHASE_TITLE,
  ROLE_INFO,
  ROLE_ORDER,
  TEAM_TITLE,
  type ChronicleEntry,
  type MafiaPlayerView,
  type MafiaPublicState,
  type Role,
} from '@jvof/game-mafia';
import type { ClientToServerEvents } from '@jvof/shared';
import { emitAck } from '../../lib/socket';
import { sounds } from '../../lib/sounds';
import { useCountdown } from '../../lib/useCountdown';
import { toastError } from '../../store/ui';
import type { ClientGame, GameProps } from '../types';

export const ROLE_EMOJI: Record<Role, string> = { civilian: '🙂', sheriff: '⭐', doctor: '💉', prostitute: '💋', maniac: '🔪', mafia: '🔫', don: '🎩' };

const pub = (p: GameProps) => p.publicState as MafiaPublicState;
const viewOf = (p: GameProps) => p.view as MafiaPlayerView | null;

// ---------- верхня панель: фаза й таймер ----------

function Bar(p: GameProps) {
  const g = pub(p);
  const left = useCountdown(g.endsAt, g.remainingMs, g.paused, p.serverNow);
  const night = g.phase === 'NIGHT';
  const title =
    g.phase === 'NIGHT' ? `${night ? '🌙' : ''} Ніч ${g.round}` : g.phase === 'GAME_OVER' ? '🏁 Кінець гри' : g.phase === 'ROLE_ASSIGN' ? '🎭 Роздача ролей' : `☀️ День ${g.round} · ${PHASE_TITLE[g.phase]}`;
  let sub = p.room.policy.note;
  if (g.phase === 'DAY_DISCUSSION' && g.speakerId) sub = g.speakerTimeUp ? `Час ${p.nick(g.speakerId)} вийшов` : `Говорить ${p.nick(g.speakerId)}`;
  if (g.phase === 'EXECUTION' && g.execution?.speech) sub = `Остання промова: ${p.nick(g.execution.targetId)}`;
  if (g.phase === 'FREE_TALK') sub = 'Вільна хвилина: говорять усі живі';
  if (g.phase === 'DEFENSE' && g.speakerId) sub = `${g.defense?.kind === 'tie' ? 'Промова при нічиї' : 'Виправдовується'}: ${p.nick(g.speakerId)}`;
  if (g.phase === 'VOTING' && g.voting?.currentId) sub = `Голосуємо за ${p.nick(g.voting.currentId)}`;
  if (g.phase === 'TIE_VOTE') sub = 'Знову нічия: виганяємо всіх кандидатів?';
  return (
    <div className={`phase-bar ${night ? 'night' : ''}`}>
      <div className="grow">
        <div className="phase-title">{title}</div>
        <div className="faint">{sub}</div>
      </div>
      {g.paused && <span className="badge warn">⏸ пауза</span>}
      <span className="badge">{g.hostMode === 'human' ? `Ведучий: ${p.nick(g.hostId)}` : 'Авто-ведучий'}</span>
      {left !== null && <span className={`timer ${left <= 5 ? 'low' : ''}`}>{formatTime(left)}</span>}
    </div>
  );
}

const formatTime = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// ---------- бокова панель гри ----------

function RoleCard({ role, alive, teammates, nick }: { role: Role; alive: boolean; teammates: { id: string; role: Role }[]; nick: GameProps['nick'] }) {
  const info = ROLE_INFO[role];
  return (
    <div className={`role-card ${info.team}`}>
      <div className="role-emoji">{ROLE_EMOJI[role]}</div>
      <div className="grow">
        <div className="faint">Ваша роль{!alive && ' · ви вибули'}</div>
        <div style={{ fontWeight: 800, fontSize: '1.15rem' }}>{info.title}</div>
        <div className="faint">{info.description}</div>
        {teammates.length > 0 && (
          <div style={{ marginTop: '0.3rem', fontSize: '0.9rem' }}>
            Ваша команда: {teammates.map((t) => `${nick(t.id)} (${ROLE_INFO[t.role].title})`).join(', ')}
          </div>
        )}
      </div>
    </div>
  );
}

function Targets({ ids, selected, onPick, nick, seat, disabled }: { ids: string[]; selected: string | null; onPick: (id: string) => void; nick: GameProps['nick']; seat: (id: string) => number; disabled?: boolean }) {
  return (
    <div className="targets">
      {ids.map((id) => (
        <button key={id} className={`btn sm ${selected === id ? 'selected' : ''}`} disabled={disabled} onClick={() => onPick(id)}>
          <b>{seat(id)}</b> {nick(id)}
        </button>
      ))}
    </div>
  );
}

const SHOT_HINT: Record<MafiaPublicState['settings']['shotRule'], string> = {
  don: 'Остаточно обирає дон (якщо він живий).',
  majority: 'Гине той, кого обрала більшість мафії; при нічиї вирішує дон.',
  unanimous: 'Один постріл без права змінити. Влучання — лише якщо вся мафія обрала одну ціль.',
};

function NightActions(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  const [busy, setBusy] = useState(false);
  if (!v?.night) return null;
  const n = v.night;
  const alive = g.players.filter((x) => x.alive);
  const seat = (id: string) => g.players.find((x) => x.id === id)?.seat ?? 0;
  const mates = new Set([p.meId, ...v.teammates.map((t) => t.id)]);
  const send = async (kind: 'kill' | 'check' | 'heal' | 'visit', target: string) => {
    setBusy(true);
    try {
      await p.act({ type: 'night', kind, target });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="col">
      {n.canKill && n.maniac && (
        <div className="card tight col">
          <h3>🔪 Кого вбити цієї ночі?</h3>
          <div className="faint">Ви граєте сам. Лікар може врятувати вашу жертву, а повія — заблокувати вас.</div>
          <Targets ids={alive.filter((x) => x.id !== p.meId).map((x) => x.id)} selected={n.myKill} onPick={(id) => send('kill', id)} nick={p.nick} seat={seat} disabled={busy} />
        </div>
      )}
      {n.canKill && !n.maniac && (
        <div className="card tight col">
          <h3>🔫 Кого вбити цієї ночі?</h3>
          <div className="faint">{SHOT_HINT[g.settings.shotRule]}</div>
          <Targets
            ids={alive.filter((x) => !mates.has(x.id)).map((x) => x.id)}
            selected={n.myKill}
            onPick={(id) => send('kill', id)}
            nick={p.nick}
            seat={seat}
            disabled={busy || n.shotLocked}
          />
          {n.shotLocked && <div className="faint">Постріл зроблено. Що обрали інші, дізнаєтесь уранці.</div>}
          {Object.keys(n.teamVotes).length > 0 && (
            <div className="faint">
              Вибір команди: {Object.entries(n.teamVotes).map(([who, t]) => `${p.nick(who)} → ${p.nick(t)}`).join('; ')}
            </div>
          )}
        </div>
      )}
      {n.check && (
        <div className="card tight col">
          <h3>{n.check === 'sheriff' ? '⭐ Кого перевірити?' : '🎩 Шукаємо шерифа: кого перевірити?'}</h3>
          {n.myCheck ? (
            <div className="banner">Перевіряєте {p.nick(n.myCheck)}. Результат дізнаєтесь уранці.</div>
          ) : (
            <Targets ids={alive.filter((x) => x.id !== p.meId).map((x) => x.id)} selected={null} onPick={(id) => send('check', id)} nick={p.nick} seat={seat} disabled={busy} />
          )}
        </div>
      )}
      {n.canHeal && (
        <div className="card tight col">
          <h3>💉 Кого врятувати?</h3>
          {n.cannotHealSelf && <div className="faint">Себе цієї ночі лікувати не можна.</div>}
          <Targets
            ids={alive.filter((x) => !(n.cannotHealSelf && x.id === p.meId)).map((x) => x.id)}
            selected={n.myHeal}
            onPick={(id) => send('heal', id)}
            nick={p.nick}
            seat={seat}
            disabled={busy}
          />
        </div>
      )}
      {n.canVisit && (
        <div className="card tight col">
          <h3>💋 До кого піти цієї ночі?</h3>
          <div className="faint">Його нічна дія не спрацює, а завтра в нього буде алібі на голосуванні.</div>
          <Targets
            ids={alive.filter((x) => x.id !== p.meId && x.id !== n.cannotVisitId).map((x) => x.id)}
            selected={n.myVisit}
            onPick={(id) => send('visit', id)}
            nick={p.nick}
            seat={seat}
            disabled={busy}
          />
          {n.cannotVisitId && <div className="faint">До {p.nick(n.cannotVisitId)} двічі поспіль не можна.</div>}
        </div>
      )}
      {!n.canKill && !n.check && !n.canHeal && !n.canVisit && (
        <div className="banner">{g.round === 1 && !g.settings.firstNightKill ? '🌙 Знайомча ніч. Мафія знайомиться, місто спить.' : '🌙 Місто спить. Чекайте ранку.'}</div>
      )}
    </div>
  );
}

function useSend(p: GameProps) {
  const [busy, setBusy] = useState(false);
  const send = async (action: unknown) => {
    setBusy(true);
    try {
      await p.act(action);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, send };
}

/** Покрокове голосування: кандидати по черзі, кожен відповідає «За» або «Жду» */
function SeqVoting(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  const { busy, send } = useSend(p);
  const vt = g.voting!;
  const cur = vt.currentId;
  const last = vt.candidates[vt.candidates.length - 1];
  const myVote = v?.myVote ?? null;
  const living = g.players.filter((x) => x.alive).length;
  return (
    <div className="card tight col">
      <h3>{vt.round === 2 ? '⚖️ Переголосування' : '🗳 Голосування'}: «За» чи «Жду»</h3>
      <div className="seq-list">
        {vt.candidates.map((id, i) => {
          const idx = vt.candidates.indexOf(cur ?? '');
          const state = id === cur ? 'current' : i < idx ? 'done' : 'next';
          return (
            <div key={id} className={`seq-item ${state}`}>
              <b>{g.players.find((x) => x.id === id)?.seat}</b> {p.nick(id)}
              {vt.counts && <span className="badge">{vt.counts[id] ?? 0}</span>}
              {myVote === id && <span className="badge accent">мій голос</span>}
            </div>
          );
        })}
      </div>
      {myVote ? (
        <div className="faint">Ваш голос зафіксовано: {p.nick(myVote)}.</div>
      ) : !v?.me?.alive ? (
        <div className="faint">Ви не голосуєте.</div>
      ) : v.canSeqVote && cur ? (
        <div className="row">
          <button className="btn primary grow" disabled={busy || cur === p.meId} onClick={() => send({ type: 'vote', target: cur })}>
            ✋ За {p.nick(cur)}
          </button>
          <button className="btn grow" disabled={busy} onClick={() => send({ type: 'wait' })}>
            ⏳ Жду
          </button>
        </div>
      ) : (
        <div className="faint">Чекаємо на інших…</div>
      )}
      <div className="faint">
        Відповіли: {vt.votedIds.length} з {living}. Невикористані голоси автоматично дістаються останньому кандидату ({p.nick(last)}).
      </div>
    </div>
  );
}

function TieVote(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  const { busy, send } = useSend(p);
  if (!g.tieVote) return null;
  const mine = v?.myTieVote ?? null;
  return (
    <div className="card tight col">
      <h3>⚖️ Знову нічия. Вигнати всіх?</h3>
      <div>Кандидати: {g.tieVote.candidates.map((id) => p.nick(id)).join(', ')}</div>
      <div className="faint">Усі кандидати підуть, якщо «так» скаже більшість живих гравців.</div>
      {v?.me?.alive ? (
        <div className="row">
          <button className={`btn grow ${mine === true ? 'selected' : ''}`} disabled={busy} onClick={() => send({ type: 'tie_vote', yes: true })}>
            👍 Так, вигнати всіх
          </button>
          <button className={`btn grow ${mine === false ? 'selected' : ''}`} disabled={busy} onClick={() => send({ type: 'tie_vote', yes: false })}>
            👎 Ні, лишити
          </button>
        </div>
      ) : (
        <div className="faint">Ви не голосуєте.</div>
      )}
      <div className="faint">
        Проголосували: {g.tieVote.votedIds.length} з {g.players.filter((x) => x.alive).length}
      </div>
    </div>
  );
}

/** Висування кандидата під час своєї промови */
function Nominate(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  const { busy, send } = useSend(p);
  const seat = (id: string) => g.players.find((x) => x.id === id)?.seat ?? 0;
  const mine = v?.myNomination ?? null;
  const taken = new Set(g.nominations.order.filter((id) => id !== mine));
  const ids = g.players
    .filter((x) => x.alive && !taken.has(x.id) && x.id !== g.alibiId && (g.settings.selfNomination || x.id !== p.meId))
    .map((x) => x.id);
  return (
    <div className="card tight col">
      <h3>👉 Кого висуваєте?</h3>
      <div className="faint">Можна змінити, поки триває ваша промова. Висувати не обов’язково.</div>
      <Targets ids={ids} selected={mine} onPick={(id) => send({ type: 'nominate', target: id })} nick={p.nick} seat={seat} disabled={busy} />
      {mine && (
        <button className="btn sm" disabled={busy} onClick={() => send({ type: 'nominate', target: null })}>
          Відкликати висування
        </button>
      )}
    </div>
  );
}

function Candidates(p: GameProps) {
  const g = pub(p);
  const n = g.nominations;
  if (!g.settings.nominations) return null;
  const byOf = (id: string) => Object.entries(n.by).find(([k, t]) => t === id && !k.startsWith('host:'))?.[0];
  return (
    <div className="card tight col">
      <h3>🎯 Кандидати{n.order.length ? ` (${n.order.length})` : ''}</h3>
      {n.order.length === 0 ? (
        <div className="faint">Поки нікого не висунули.</div>
      ) : (
        n.order.map((id) => {
          const by = byOf(id);
          return (
            <div key={id}>
              <b>{p.nick(id)}</b> <span className="faint">{by ? `висунув(ла) ${p.nick(by)}` : 'додав ведучий'}</span>
            </div>
          );
        })
      )}
    </div>
  );
}

/** Суддівство для адміна кімнати: фоли й кандидати */
function Judge(p: GameProps) {
  const g = pub(p);
  const [busy, setBusy] = useState(false);
  if (!p.isAdmin || g.phase === 'GAME_OVER') return null;
  const judge = async (payload: Parameters<ClientToServerEvents['admin:judge']>[0]) => {
    setBusy(true);
    try {
      await emitAck('admin:judge', payload);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const canEditCandidates = g.settings.nominations && (g.phase === 'DAY_DISCUSSION' || g.phase === 'FREE_TALK');
  const limit = g.settings.foulLimit;
  const over = g.players.filter((x) => x.alive && (g.fouls[x.id] ?? 0) >= limit);
  if (!g.settings.fouls && !canEditCandidates) return null;
  return (
    <details className="card tight" open={over.length > 0}>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>⚖️ Суддівство{g.settings.fouls ? ' · фоли' : ''}</summary>
      {over.map((x) => (
        <div key={x.id} className="banner" style={{ marginTop: '0.5rem' }}>
          ⚠️ У {p.nick(x.id)} {g.fouls[x.id]} фоли (межа {limit}). Вирішіть, чи виводити гравця з-за столу.
          <button
            className="btn sm danger"
            style={{ marginLeft: '0.5rem' }}
            disabled={busy}
            onClick={() => emitAck('admin:remove_from_game', { userId: x.id }).catch(toastError)}
          >
            🚪 Вивести
          </button>
        </div>
      ))}
      <div className="col" style={{ marginTop: '0.5rem', gap: '0.35rem' }}>
        {g.players
          .filter((x) => x.alive)
          .map((x) => {
            const f = g.fouls[x.id] ?? 0;
            const nominated = g.nominations.order.includes(x.id);
            return (
              <div key={x.id} className="row" style={{ gap: '0.4rem' }}>
                <span className="grow ellipsis" title={p.nick(x.id)}>
                  <b>{x.seat}</b> {p.nick(x.id)}
                </span>
                {g.settings.fouls && (
                  <>
                    <span className={`badge ${f >= limit ? 'warn' : ''}`} title="Фоли">
                      ⚠️ {f}/{limit}
                    </span>
                    <button className="btn sm" disabled={busy || f === 0} onClick={() => judge({ kind: 'foul', userId: x.id, delta: -1 })} aria-label="Зняти фол">
                      −
                    </button>
                    <button className="btn sm" disabled={busy} onClick={() => judge({ kind: 'foul', userId: x.id, delta: 1 })} aria-label="Дати фол">
                      +
                    </button>
                  </>
                )}
                {canEditCandidates && (
                  <button
                    className={`btn sm ${nominated ? 'selected' : ''}`}
                    disabled={busy}
                    title={nominated ? 'Прибрати з кандидатів' : 'Додати в кандидати'}
                    onClick={() => judge({ kind: 'candidate', userId: x.id, add: !nominated })}
                  >
                    {nominated ? '🎯' : '+🎯'}
                  </button>
                )}
              </div>
            );
          })}
      </div>
    </details>
  );
}

function Voting(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  const [busy, setBusy] = useState(false);
  if (!g.voting) return null;
  if (g.voting.mode === 'sequential') return <SeqVoting {...p} />;
  const seat = (id: string) => g.players.find((x) => x.id === id)?.seat ?? 0;
  const canVote = !!v?.me?.alive;
  const vote = async (target: string) => {
    setBusy(true);
    try {
      await p.act({ type: 'vote', target });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card tight col">
      <h3>{g.voting.round === 2 ? '⚖️ Переголосування між лідерами' : '🗳 Кого стратити?'}</h3>
      {canVote ? (
        <>
          <Targets ids={g.voting.candidates.filter((c) => c !== p.meId)} selected={v?.myVote ?? null} onPick={vote} nick={p.nick} seat={seat} disabled={busy} />
          <button className={`btn sm ${v?.myVote === 'skip' ? 'selected' : ''}`} disabled={busy} onClick={() => vote('skip')}>
            Утриматися
          </button>
        </>
      ) : (
        <div className="faint">Ви не голосуєте.</div>
      )}
      <div className="faint">
        Проголосували: {g.voting.votedIds.length} з {g.players.filter((x) => x.alive).length}
      </div>
    </div>
  );
}

function Chronicle({ entries, nick }: { entries: ChronicleEntry[]; nick: GameProps['nick'] }) {
  if (!entries.length) return null;
  return (
    <details className="card tight" open={false}>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Хроніка партії</summary>
      <div className="col" style={{ marginTop: '0.6rem', gap: '0.35rem', fontSize: '0.9rem' }}>
        {entries.map((e, i) => (
          <div key={i}>{chronicleText(e, nick)}</div>
        ))}
      </div>
    </details>
  );
}

export function chronicleText(e: ChronicleEntry, nick: (id: string | null | undefined) => string): string {
  switch (e.kind) {
    case 'night':
      return `🌙 Ніч ${e.round}: ${e.killedIds.length ? `загинули: ${e.killedIds.map((id) => nick(id)).join(', ')}` : 'ніхто не загинув'}${e.alibiId ? ` · алібі в ${nick(e.alibiId)}` : ''}`;
    case 'vote': {
      if (e.secret) {
        const counts = Object.entries(e.counts ?? {})
          .filter(([, c]) => c > 0)
          .map(([id, c]) => `${nick(id)} — ${c}`)
          .join(', ');
        return `🗳 День ${e.round}${e.voteRound === 2 ? ' (переголосування)' : ''}, таємно: ${counts || 'голосів немає'}`;
      }
      const votes = Object.entries(e.votes)
        .map(([who, t]) => `${nick(who)} → ${t === 'skip' ? 'утримався' : nick(t)}`)
        .join(', ');
      return `🗳 День ${e.round}${e.voteRound === 2 ? ' (переголосування)' : ''}: ${votes || 'ніхто не голосував'}`;
    }
    case 'execution': {
      const ids = e.targetIds?.length ? e.targetIds : e.targetId ? [e.targetId] : [];
      return `⚖️ День ${e.round}: ${e.outcome === 'executed' ? `${ids.length > 1 ? 'вигнано' : 'страчено'} ${ids.map((id) => nick(id)).join(', ')}` : e.outcome === 'tie' ? 'нічия — ніхто не страчений' : 'ніхто не страчений'}`;
    }
    case 'nominations':
      return `🎯 День ${e.round}: ${e.candidates.length ? `кандидати — ${e.candidates.map((id) => nick(id)).join(', ')}` : 'нікого не висунули'}`;
    case 'tie_vote':
      return `⚖️ День ${e.round}: «вигнати всіх?» — так ${e.yes}, ні ${e.no}${e.expelled ? '' : ' · лишаються'}`;
    case 'foul':
      return `⚠️ Фол: ${nick(e.playerId)} (${e.total})`;
    case 'left':
      return `🚪 ${nick(e.playerId)} покинув(ла) гру`;
  }
}

function Summary(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  const roles = v?.roles ?? Object.fromEntries(g.players.map((x) => [x.id, x.role]));
  return (
    <div className="col">
      <div className={`banner ${g.winner ?? ''}`}>
        {g.aborted
          ? 'Партію зупинено'
          : g.winner === 'mafia'
            ? '🔫 Перемогла мафія!'
            : g.winner === 'maniac'
              ? '🔪 Переміг маніяк!'
              : g.winner === 'draw'
                ? '🤝 Нічия!'
                : '🎉 Перемогли мирні!'}
      </div>
      <table className="table">
        <tbody>
          {g.players.map((x) => {
            const r = roles[x.id] as Role | null;
            return (
              <tr key={x.id} style={{ opacity: x.alive ? 1 : 0.6 }}>
                <td>{x.seat}</td>
                <td>{p.nick(x.id)}</td>
                <td>{r ? `${ROLE_EMOJI[r]} ${ROLE_INFO[r].title}` : '—'}</td>
                <td className="faint">{x.alive ? 'живий' : 'вибув'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {p.isAdmin && (
        <button className="btn primary" onClick={() => p.control('rematch').catch(toastError)}>
          Реванш
        </button>
      )}
    </div>
  );
}

function HostPanel(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  if (v?.kind !== 'host' || g.phase === 'GAME_OVER') return null;
  const night = v.hostNight;
  const has = (r: Role) => g.roleCounts[r] > 0;
  return (
    <div className="card tight col">
      <h3>🎙 Панель ведучого</h3>
      <button className="btn primary" onClick={() => p.control('next').catch(toastError)}>
        {g.phase === 'DAY_DISCUSSION' || g.phase === 'DEFENSE'
          ? 'Наступний промовець ▶'
          : g.phase === 'VOTING' && g.voting?.mode === 'sequential'
            ? 'Наступний кандидат ▶'
            : 'Наступна фаза ▶'}
      </button>
      <table className="table">
        <tbody>
          {g.players.map((x) => {
            const r = v.roles?.[x.id];
            return (
              <tr key={x.id} style={{ opacity: x.alive ? 1 : 0.5 }}>
                <td>{x.seat}</td>
                <td>{p.nick(x.id)}</td>
                <td>{r ? `${ROLE_EMOJI[r]} ${ROLE_INFO[r].title}` : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {night && (
        <div className="faint col" style={{ gap: '0.2rem' }}>
          <div>Мафія: {Object.entries(night.mafiaVotes).map(([a, t]) => `${p.nick(a)} → ${p.nick(t)}`).join('; ') || '—'}</div>
          {has('sheriff') && <div>Шериф перевіряє: {night.sheriffCheck ? p.nick(night.sheriffCheck) : '—'}</div>}
          {has('don') && <div>Дон перевіряє: {night.donCheck ? p.nick(night.donCheck) : '—'}</div>}
          {has('doctor') && <div>Лікар рятує: {night.doctorHeal ? p.nick(night.doctorHeal) : '—'}</div>}
          {has('prostitute') && <div>Повія йде до: {night.visit ? p.nick(night.visit) : '—'}</div>}
          {has('maniac') && <div>Маніяк: {night.maniacKill ? p.nick(night.maniacKill) : '—'}</div>}
        </div>
      )}
      {v.hostVotes && Object.keys(v.hostVotes).length > 0 && (
        <div className="faint">Голоси: {Object.entries(v.hostVotes).map(([a, t]) => `${p.nick(a)} → ${t === 'skip' ? 'утримався' : p.nick(t)}`).join('; ')}</div>
      )}
    </div>
  );
}

function Panel(p: GameProps) {
  const g = pub(p);
  const v = viewOf(p);
  const [ending, setEnding] = useState(false);
  const isSpeaker =
    ((g.phase === 'DAY_DISCUSSION' || g.phase === 'DEFENSE') && g.speakerId === p.meId) ||
    (g.phase === 'EXECUTION' && g.execution?.speech && g.execution.targetId === p.meId);
  const [confirming, setConfirming] = useState(false);
  const confirmRole = async () => {
    setConfirming(true);
    try {
      await p.act({ type: 'confirm_role' });
    } catch (e) {
      toastError(e);
    } finally {
      setConfirming(false);
    }
  };
  const endSpeech = async () => {
    setEnding(true);
    try {
      await p.act({ type: 'end_speech' });
    } catch (e) {
      toastError(e);
    } finally {
      setEnding(false);
    }
  };

  return (
    <div className="col">
      {v?.me && <RoleCard role={v.me.role} alive={v.me.alive} teammates={v.teammates} nick={p.nick} />}
      {!v?.me && v?.kind !== 'host' && g.phase !== 'GAME_OVER' && <div className="banner">👀 Ви дивитесь як глядач</div>}
      <HostPanel {...p} />

      {g.phase === 'ROLE_ASSIGN' && (
        <div className="card tight col">
          <div>Запам'ятайте свою роль. Ніч настане, щойно всі підтвердять.</div>
          {v?.me && !v.roleConfirmed && (
            <button className="btn primary lg" disabled={confirming} onClick={confirmRole}>
              ✅ Роль запам'ятав(ла)
            </button>
          )}
          {v?.roleConfirmed && v.me && <div className="faint">Готово, чекаємо на інших.</div>}
          <div className="faint">
            Підтвердили: {g.confirmedIds.length} з {g.players.length}
          </div>
        </div>
      )}
      {g.phase === 'NIGHT' && <NightActions {...p} />}
      {g.phase === 'DAY_ANNOUNCE' && g.lastNight && (
        <div className="banner">
          {g.lastNight.killedIds.length
            ? `☠️ Цієї ночі ${g.lastNight.killedIds.length > 1 ? 'загинули' : 'загинув(ла)'} ${g.lastNight.killedIds.map((id) => p.nick(id)).join(' і ')}`
            : '🌅 Цієї ночі ніхто не загинув'}
          {g.lastNight.killedIds.map((id) => {
            const pl = g.players.find((x) => x.id === id);
            return pl?.role ? (
              <div key={id} className="faint">
                {p.nick(id)} — {ROLE_EMOJI[pl.role]} {ROLE_INFO[pl.role].title}
              </div>
            ) : pl?.team ? (
              <div key={id} className="faint">
                {p.nick(id)} — {pl.team === 'mafia' ? 'мафія' : pl.team === 'maniac' ? 'маніяк' : 'мирний'}
              </div>
            ) : null;
          })}
        </div>
      )}
      {g.alibiId && (g.phase === 'DAY_ANNOUNCE' || g.phase === 'DAY_DISCUSSION' || g.phase === 'VOTING') && (
        <div className="banner">💋 У {p.nick(g.alibiId)} сьогодні алібі: за нього не голосують</div>
      )}
      {isSpeaker && (
        <button className="btn primary lg" onClick={endSpeech} disabled={ending}>
          Завершити промову
        </button>
      )}
      {g.phase === 'FREE_TALK' && <div className="banner">⏱ Вільна хвилина: усі живі говорять вільно. Далі — голосування.</div>}
      {g.phase === 'DAY_DISCUSSION' && (
        <div className="card tight col">
          <h3>Черга промов</h3>
          <ol style={{ margin: 0, paddingLeft: '1.3rem' }}>
            {g.order.map((id, i) => (
              <li key={id} style={{ fontWeight: i === g.orderIndex ? 800 : 400, opacity: i < g.orderIndex ? 0.5 : 1 }}>
                {p.nick(id)} {i === g.orderIndex && '🎤'}
              </li>
            ))}
          </ol>
        </div>
      )}
      {g.phase === 'DAY_DISCUSSION' && v?.canNominate && <Nominate {...p} />}
      {(g.phase === 'DAY_DISCUSSION' || g.phase === 'FREE_TALK') && <Candidates {...p} />}
      {g.phase === 'DEFENSE' && g.defense && (
        <div className="card tight col">
          <h3>{g.defense.kind === 'tie' ? '⚖️ Нічия: по 30 секунд кожному' : '🛡 Виправдання кандидатів'}</h3>
          <ol style={{ margin: 0, paddingLeft: '1.3rem' }}>
            {g.defense.queue.map((id, i) => (
              <li key={id} style={{ fontWeight: i === g.defense!.index ? 800 : 400, opacity: i < g.defense!.index ? 0.5 : 1 }}>
                {p.nick(id)} {i === g.defense!.index && '🎤'}
              </li>
            ))}
          </ol>
        </div>
      )}
      {g.phase === 'VOTING' && <Voting {...p} />}
      {g.phase === 'TIE_VOTE' && <TieVote {...p} />}
      {g.phase === 'EXECUTION' && g.execution && (
        <div className="banner">
          {g.execution.outcome === 'executed'
            ? g.execution.targetIds.length > 1
              ? `⚖️ Місто вигнало ${g.execution.targetIds.map((id) => p.nick(id)).join(', ')}`
              : `⚖️ Місто стратило ${p.nick(g.execution.targetId)}`
            : g.execution.outcome === 'tie'
              ? '⚖️ Нічия — ніхто не страчений'
              : '⚖️ Сьогодні ніхто не страчений'}
        </div>
      )}
      {g.phase === 'GAME_OVER' && <Summary {...p} />}
      <Judge {...p} />

      {v?.checks && v.checks.length > 0 && v.me && (
        <div className="card tight col">
          <h3>Мої перевірки</h3>
          {v.checks.map((c, i) => (
            <div key={i} className="faint">
              Ніч {c.round}: {p.nick(c.targetId)} —{' '}
              {c.result === null ? 'перевірку зірвала Повія 💋' : c.by === 'sheriff' ? (c.result ? 'мафія' : 'не мафія') : c.result ? 'шериф' : 'не шериф'}
            </div>
          ))}
        </div>
      )}

      <div className="faint">
        Склад:{' '}
        {ROLE_ORDER.filter((r) => g.roleCounts[r] > 0)
          .map((r) => `${ROLE_EMOJI[r]} ${ROLE_INFO[r].title} ×${g.roleCounts[r]}`)
          .join(' · ')}
      </div>
      <Chronicle entries={g.chronicle} nick={p.nick} />
    </div>
  );
}

// ---------- плитки та звуки ----------

export const mafiaClient: ClientGame = {
  Bar,
  Panel,
  tile(ps, view, userId) {
    const g = ps as MafiaPublicState;
    const v = view as MafiaPlayerView | null;
    const pl = g.players.find((x) => x.id === userId);
    if (!pl) return userId === g.hostId ? { badge: '🎙 ведучий' } : { badge: 'глядач' };
    const known: Role | null = pl.role ?? v?.roles?.[userId] ?? v?.teammates.find((t) => t.id === userId)?.role ?? (v?.me?.id === userId ? v.me.role : null);
    const teamLabel = !known && pl.team ? (pl.team === 'mafia' ? '🔫 мафія' : pl.team === 'maniac' ? '🔪 маніяк' : '🙂 мирний') : undefined;
    const fouls = g.fouls?.[userId] ?? 0;
    const tags = [
      g.nominations?.order.includes(userId) && pl.alive && g.phase !== 'NIGHT' ? '🎯 кандидат' : '',
      fouls > 0 ? `⚠️ ${fouls}` : '',
      g.phase === 'ROLE_ASSIGN' && g.confirmedIds?.includes(userId) ? '✅' : '',
    ].filter(Boolean);
    return {
      seat: pl.seat,
      dead: !pl.alive,
      turn: g.speakerId === userId,
      role: known ? `${ROLE_EMOJI[known]} ${ROLE_INFO[known].title}` : teamLabel,
      badge: tags.length ? tags.join(' · ') : undefined,
    };
  },
  order(ps, members) {
    const g = ps as MafiaPublicState;
    const seated = [...g.players].sort((a, b) => a.seat - b.seat).map((x) => x.id);
    const rest = members.map((m) => m.id).filter((id) => !seated.includes(id));
    return [...seated, ...rest];
  },
  onChange(prev, next, view, meId) {
    const a = prev as MafiaPublicState | null;
    const b = next as MafiaPublicState;
    if (!a || a.phaseKey !== b.phaseKey || a.phase !== b.phase) {
      if (b.phase === 'FREE_TALK') sounds.yourTurn();
      if (b.phase === 'TIE_VOTE') sounds.vote();
      if (b.phase === 'NIGHT') sounds.night();
      else if (b.phase === 'DAY_ANNOUNCE') sounds.day();
      else if (b.phase === 'VOTING') sounds.vote();
      else if (b.phase === 'GAME_OVER') sounds.gameOver();
    }
    if (b.speakerId === meId && a?.speakerId !== meId) sounds.yourTurn();
    void view;
  },
};

export { TEAM_TITLE };
