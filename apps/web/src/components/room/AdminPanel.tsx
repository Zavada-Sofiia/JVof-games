import { useState } from 'react';
import type { RoomMemberDto, RoomStateDto } from '@jvof/shared';
import { emitAck } from '../../lib/socket';
import { toast, toastError } from '../../store/ui';
import { Avatar, Modal } from '../ui';

const run = (p: Promise<unknown>, ok?: string) =>
  p.then(() => ok && toast(ok, 'success')).catch(toastError);

type Ctl = 'next' | 'pause' | 'resume' | 'extend' | 'stop' | 'rematch';
const control = (type: Ctl, seconds?: number) => run(emitAck('admin:control', { type, seconds }));

/** Вкладка «Адмін»: усе керування кімнатою й партією в одному місці */
export function AdminPanel({ state, meId }: { state: RoomStateDto; meId: string }) {
  const [kick, setKick] = useState<RoomMemberDto | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const playing = state.status === 'playing';
  const ps = state.game?.publicState as { paused?: boolean; players?: { id: string; alive: boolean }[] } | undefined;
  const inGame = (id: string) => !!ps?.players?.some((p) => p.id === id && p.alive);
  const others = state.members.filter((m) => m.id !== meId);
  const allMicMuted = others.length > 0 && others.every((m) => m.adminMutedMic);

  return (
    <div className="col" style={{ gap: '1rem' }}>
      <div className="card tight col">
        <h3 style={{ margin: 0 }}>🎮 Партія</h3>
        {!playing && (
          <div className="row wrap">
            {state.status === 'over' ? (
              <button className="btn primary grow" onClick={() => control('rematch')}>
                🔁 Реванш
              </button>
            ) : (
              <button className="btn primary grow" onClick={() => run(emitAck('admin:start'))}>
                ▶ Почати гру
              </button>
            )}
          </div>
        )}
        {playing && (
          <div className="admin-actions">
            {ps?.paused ? (
              <button className="btn" onClick={() => control('resume')}>
                ▶ Продовжити
              </button>
            ) : (
              <button className="btn" onClick={() => control('pause')}>
                ⏸ Пауза
              </button>
            )}
            <button className="btn" onClick={() => control('next')}>
              ⏭ Наступна фаза
            </button>
            <button className="btn" onClick={() => control('extend', 30)}>
              +30 с
            </button>
            <button className="btn" onClick={() => control('extend', 60)}>
              +1 хв
            </button>
            <button className="btn danger" onClick={() => setConfirmStop(true)}>
              ⏹ Зупинити
            </button>
          </div>
        )}
        {state.status === 'lobby' && <div className="faint">Правила й склад ролей — на головному екрані ліворуч.</div>}
      </div>

      <div className="card tight col">
        <h3 style={{ margin: 0 }}>🔊 Звук і чат</h3>
        <div className="admin-actions">
          <button className="btn" onClick={() => run(emitAck('admin:mute_all', { kind: 'mic', muted: !allMicMuted }))}>
            {allMicMuted ? '🎙 Повернути мікрофони всім' : '🔇 Вимкнути мікрофони всім'}
          </button>
          <button className="btn" onClick={() => run(emitAck('admin:mute_all', { kind: 'cam', muted: false }))}>
            📷 Повернути камери всім
          </button>
          <button className="btn" onClick={() => run(emitAck('admin:clear_chat'), 'Чат очищено')}>
            🧹 Очистити чат
          </button>
        </div>
      </div>

      <div className="card tight col">
        <h3 style={{ margin: 0 }}>👥 Учасники ({state.members.length})</h3>
        <div className="list">
          {state.members.map((m) => (
            <div key={m.id} className="admin-member">
              <div className="row">
                <Avatar user={m} size={30} />
                <div className="grow">
                  <div className="name">
                    {m.nickname} {m.id === meId && <span className="faint">(ви)</span>}
                  </div>
                  <div className="faint">
                    {m.isAdmin ? '👑 адмін · ' : ''}
                    {m.role === 'spectator' ? 'глядач' : 'гравець'}
                    {playing && (inGame(m.id) ? ' · у грі' : ps?.players?.some((p) => p.id === m.id) ? ' · вибув' : '')}
                    {!m.connected && ' · немає зв’язку'}
                  </div>
                </div>
              </div>
              {m.id !== meId && (
                <div className="admin-actions small">
                  <button className={`btn sm ${m.adminMutedMic ? 'off' : ''}`} onClick={() => run(emitAck('admin:mute', { userId: m.id, kind: 'mic', muted: !m.adminMutedMic }))}>
                    {m.adminMutedMic ? '🔇 мік вимкнено' : '🎙 мікрофон'}
                  </button>
                  <button className={`btn sm ${m.adminMutedCam ? 'off' : ''}`} onClick={() => run(emitAck('admin:mute', { userId: m.id, kind: 'cam', muted: !m.adminMutedCam }))}>
                    {m.adminMutedCam ? '🚫 камеру вимкнено' : '📷 камера'}
                  </button>
                  {!playing && (
                    <button className="btn sm" onClick={() => run(emitAck('admin:set_role', { userId: m.id, role: m.role === 'player' ? 'spectator' : 'player' }))}>
                      {m.role === 'player' ? '👀 у глядачі' : '🪑 за стіл'}
                    </button>
                  )}
                  {playing && inGame(m.id) && (
                    <button className="btn sm" onClick={() => run(emitAck('admin:remove_from_game', { userId: m.id }), `${m.nickname} вибуває з партії`)}>
                      🚪 вивести з партії
                    </button>
                  )}
                  <button className="btn sm" onClick={() => run(emitAck('admin:transfer', { userId: m.id }))}>
                    👑 передати права
                  </button>
                  <button className="btn sm danger" onClick={() => setKick(m)}>
                    ✕ вигнати
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {state.adminLog.length > 0 && (
        <details className="card tight">
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>📋 Журнал дій адміна</summary>
          <div className="col" style={{ marginTop: '0.5rem', gap: '0.25rem' }}>
            {[...state.adminLog].reverse().map((e, i) => (
              <div key={i} className="faint">
                {new Date(e.ts).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })} · {e.text}
              </div>
            ))}
          </div>
        </details>
      )}

      {kick && (
        <Modal title={`Вигнати ${kick.nickname}?`} onClose={() => setKick(null)}>
          <p className="muted">Якщо йде гра, гравець вибуде з партії.</p>
          <div className="row wrap">
            <span className="spacer" />
            <button className="btn" onClick={() => setKick(null)}>
              Скасувати
            </button>
            <button className="btn danger" onClick={() => run(emitAck('admin:kick', { userId: kick.id, ban: false })).then(() => setKick(null))}>
              Вигнати
            </button>
            <button className="btn danger" onClick={() => run(emitAck('admin:kick', { userId: kick.id, ban: true })).then(() => setKick(null))}>
              Вигнати назавжди
            </button>
          </div>
        </Modal>
      )}
      {confirmStop && (
        <Modal title="Зупинити партію?" onClose={() => setConfirmStop(false)}>
          <p>Партія завершиться без переможця.</p>
          <div className="row">
            <span className="spacer" />
            <button className="btn" onClick={() => setConfirmStop(false)}>
              Ні
            </button>
            <button
              className="btn danger"
              onClick={() => {
                void control('stop');
                setConfirmStop(false);
              }}
            >
              Зупинити
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
