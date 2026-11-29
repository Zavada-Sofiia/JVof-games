import { useMemo } from 'react';
import type { RoomStateDto, RoomVisibility } from '@jvof/shared';
import { ROLE_INFO, ROLE_ORDER, computeRoleCounts, normalizeMafiaSettings, validPreset, type MafiaSettings, type Role } from '@jvof/game-mafia';
import { ROLE_EMOJI } from '../../games/mafia/client';
import { gameModules } from '../../games/registry';
import { emitAck } from '../../lib/socket';
import { useAuth } from '../../store/auth';
import { toastError } from '../../store/ui';
import { Avatar } from '../ui';
import { ChoiceCard, Segmented, SettingRow, Stepper, Toggle } from './controls';

const GAME_ICON: Record<string, string> = { mafia: '🎭', spyfall: '🕵️' };
const VIS: { value: RoomVisibility; label: string }[] = [
  { value: 'private', label: 'За кодом' },
  { value: 'friends', label: 'Для друзів' },
  { value: 'public', label: 'Публічна' },
];

/** Готові регламенти Мафії: одним кліком виставляють набір правил */
const PRESETS: { id: string; icon: string; title: string; hint: string; settings: Partial<MafiaSettings> }[] = [
  {
    id: 'city',
    icon: '🏙',
    title: 'Міська',
    hint: 'Додаткові ролі й гнучкі правила',
    settings: {
      rolesMode: 'auto',
      prostitute: true,
      maniac: false,
      freeMinute: true,
      firstNightKill: false,
      revealOnDeath: 'hidden',
      lastSpeech: true,
      nominations: true,
      votingMode: 'sequential',
      tieRule: 'nobody',
      shotRule: 'majority',
    },
  },
  {
    id: 'sport',
    icon: '🏆',
    title: 'Спортивна',
    hint: 'Класичний склад: мирні, шериф, мафія, дон',
    settings: {
      rolesMode: 'manual',
      mafiaCount: 2,
      don: true,
      sheriff: true,
      doctor: false,
      prostitute: false,
      maniac: false,
      freeMinute: false,
      firstNightKill: false,
      revealOnDeath: 'hidden',
      secretVoting: false,
      lastSpeech: true,
      speechSeconds: 60,
      nominations: true,
      selfNomination: false,
      defenseSeconds: 30,
      votingMode: 'sequential',
      tieRule: 'sport',
      shotRule: 'unanimous',
      fouls: true,
      foulLimit: 4,
    },
  },
];

const update = (patch: Record<string, unknown>) => emitAck('room:update', patch).catch(toastError);

/** Великий екран «Налаштування партії» для адміна в лобі */
export function LobbySetup({ state, presetRoles }: { state: RoomStateDto; presetRoles: Record<string, string> | null }) {
  const module = gameModules.find((g) => g.id === state.gameType)!;
  const setS = (patch: Record<string, unknown>) => update({ settings: { ...state.settings, ...patch } });

  return (
    <div className="lobby-setup">
      <div className="lobby-setup-main">
        <h1 className="setup-heading">Налаштування партії</h1>

        <section className="setup-section">
          <h2>🎲 Гра</h2>
          <div className="choice-grid">
            {gameModules.map((g) => (
              <ChoiceCard
                key={g.id}
                icon={GAME_ICON[g.id] ?? '🎮'}
                title={g.title}
                hint={`${g.minPlayers}–${g.maxPlayers} гравців`}
                active={g.id === state.gameType}
                onClick={() => g.id !== state.gameType && update({ gameType: g.id })}
              />
            ))}
          </div>
        </section>

        {state.gameType === 'mafia' ? <MafiaSetup state={state} presetRoles={presetRoles} setS={setS} /> : <SpyfallSetup state={state} setS={setS} />}
        {module && state.gameType !== 'mafia' && state.gameType !== 'spyfall' && <p className="faint">Для цієї гри окремого екрана налаштувань поки немає.</p>}
      </div>

      <aside className="lobby-setup-side">
        <Summary state={state} presetRoles={presetRoles} />
        <div className="card tight col">
          <h3 style={{ margin: 0 }}>Кімната</h3>
          <Segmented options={VIS} value={state.visibility} onChange={(v) => update({ visibility: v })} />
          <SettingRow icon="👥" title="Максимум гравців">
            <Stepper label="Максимум гравців" value={state.maxPlayers} min={module.minPlayers} max={module.maxPlayers} onChange={(v) => update({ maxPlayers: v })} />
          </SettingRow>
          <SettingRow icon="👀" title="Глядачі" hint="Друзі можуть дивитися партію">
            <Toggle label="Глядачі" checked={state.settings.allowSpectators !== false} onChange={(v) => setS({ allowSpectators: v })} />
          </SettingRow>
        </div>
      </aside>
    </div>
  );
}

// ---------- Мафія ----------

function playersAtTable(state: RoomStateDto) {
  const human = state.settings.hostMode === 'human';
  return state.members.filter((m) => m.role === 'player' && !(human && m.isAdmin));
}

function MafiaSetup({ state, presetRoles, setS }: { state: RoomStateDto; presetRoles: Record<string, string> | null; setS: (p: Record<string, unknown>) => void }) {
  const s = normalizeMafiaSettings(state.settings);
  const isOwner = useAuth((st) => st.user?.isOwner ?? false);
  const activePreset = PRESETS.find((p) => Object.entries(p.settings).every(([k, v]) => (s as unknown as Record<string, unknown>)[k] === v))?.id ?? 'custom';
  const manual = s.rolesMode === 'manual';
  const toggleRole = (key: 'don' | 'sheriff' | 'doctor' | 'prostitute' | 'maniac') =>
    setS(key === 'prostitute' || key === 'maniac' ? { [key]: !s[key] } : { rolesMode: 'manual', [key]: !(manual ? s[key] : true) });

  const roleCard = (key: 'don' | 'sheriff' | 'doctor' | 'prostitute' | 'maniac', hint: string) => {
    const on = key === 'prostitute' || key === 'maniac' || manual ? s[key] : true;
    return <ChoiceCard key={key} icon={ROLE_EMOJI[key]} title={ROLE_INFO[key].title} hint={hint} active={on} onClick={() => toggleRole(key)} />;
  };

  return (
    <>
      <section className="setup-section">
        <h2>📜 Регламент</h2>
        <div className="choice-grid">
          {PRESETS.map((p) => (
            <ChoiceCard key={p.id} icon={p.icon} title={p.title} hint={p.hint} active={activePreset === p.id} onClick={() => setS(p.settings)} />
          ))}
          <ChoiceCard icon="🛠" title="Власний" hint="Налаштуйте все нижче як хочете" active={activePreset === 'custom'} />
        </div>
      </section>

      <section className="setup-section">
        <h2>🎭 Склад ролей</h2>
        <SettingRow icon="🔫" title="Мафія" hint={manual ? 'Скільки мафії (дон входить у кількість)' : 'Автоматично за кількістю гравців'}>
          <Segmented
            options={[{ value: 0, label: 'Авто' }, ...[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))]}
            value={manual ? s.mafiaCount : 0}
            onChange={(n) => setS(n === 0 ? { rolesMode: 'auto' } : { rolesMode: 'manual', mafiaCount: n })}
          />
        </SettingRow>
        <div className="choice-grid three">
          {roleCard('don', 'Шукає шерифа')}
          {roleCard('sheriff', 'Шукає мафію')}
          {roleCard('doctor', 'Рятує від пострілу')}
          {roleCard('prostitute', 'Блокує дію')}
          {roleCard('maniac', 'Грає сам')}
        </div>
        {!manual && <div className="faint">У режимі «Авто» дон, шериф і лікар додаються самі. Натисніть на роль, щоб налаштувати склад вручну.</div>}
      </section>

      <section className="setup-section">
        <h2>⚙️ Правила</h2>
        <div className="settings-grid">
          <SettingRow icon="🎙" title="Ведучий" hint={s.hostMode === 'human' ? 'Адмін веде й не грає' : 'Сервер веде за таймерами'}>
            <Segmented
              options={[
                { value: 'auto', label: 'Авто' },
                { value: 'human', label: 'Людина' },
              ]}
              value={s.hostMode}
              onChange={(v) => setS({ hostMode: v })}
            />
          </SettingRow>
          <SettingRow icon="💬" title="Промова" hint="Час виступу">
            <Stepper label="Промова" value={s.speechSeconds} min={15} max={180} step={5} unit="с" onChange={(v) => setS({ speechSeconds: v })} />
          </SettingRow>
          <SettingRow icon="🌙" title="Ніч" hint="Тривалість ночі">
            <Stepper label="Ніч" value={s.nightSeconds} min={15} max={180} step={5} unit="с" onChange={(v) => setS({ nightSeconds: v })} />
          </SettingRow>
          <SettingRow icon="🗳" title="Голосування" hint="Час на голос">
            <Stepper label="Голосування" value={s.votingSeconds} min={10} max={120} step={5} unit="с" onChange={(v) => setS({ votingSeconds: v })} />
          </SettingRow>
          <SettingRow icon="🎯" title="Висування кандидатів" hint="Голосують лише за висунутих під час промов">
            <Toggle label="Висування кандидатів" checked={s.nominations} onChange={(v) => setS({ nominations: v })} />
          </SettingRow>
          {s.nominations && (
            <>
              <SettingRow icon="🙋" title="Самовисування">
                <Toggle label="Самовисування" checked={s.selfNomination} onChange={(v) => setS({ selfNomination: v })} />
              </SettingRow>
              <SettingRow icon="🛡" title="Виправдання" hint="Час кожному кандидату; 0 — без виправдань">
                <Stepper label="Виправдання" value={s.defenseSeconds} min={0} max={90} step={5} unit="с" onChange={(v) => setS({ defenseSeconds: v })} />
              </SettingRow>
            </>
          )}
          <SettingRow icon="✋" title="Тип голосування" hint={s.votingMode === 'sequential' ? 'По кандидатах: «За» або «Жду»' : 'Кожен одразу обирає кандидата'}>
            <Segmented
              options={[
                { value: 'sequential', label: 'За / Жду' },
                { value: 'simple', label: 'Звичайне' },
              ]}
              value={s.votingMode}
              onChange={(v) => setS({ votingMode: v })}
            />
          </SettingRow>
          <SettingRow
            icon="⚖️"
            title="Нічия"
            hint={{ nobody: 'Ніхто не покидає місто', revote: 'Переголосування між лідерами', sport: 'По 30 с промови → переголосування → «вигнати всіх?»' }[s.tieRule]}
          >
            <select className="input compact" value={s.tieRule} onChange={(e) => setS({ tieRule: e.target.value })}>
              <option value="nobody">Ніхто не йде</option>
              <option value="revote">Переголосування</option>
              <option value="sport">Спортивна</option>
            </select>
          </SettingRow>
          <SettingRow
            icon="🔫"
            title="Постріл мафії"
            hint={{ majority: 'Більшість мафії, нічию вирішує дон', don: 'Остаточно обирає дон', unanimous: 'Влучання, лише якщо всі обрали одну ціль' }[s.shotRule]}
          >
            <select className="input compact" value={s.shotRule} onChange={(e) => setS({ shotRule: e.target.value })}>
              <option value="majority">Більшістю</option>
              <option value="don">Дон</option>
              <option value="unanimous">Одноголосно</option>
            </select>
          </SettingRow>
          <SettingRow icon="⚠️" title="Фоли" hint="Адмін ставить фоли; на межі вирішує, чи виводити">
            <Toggle label="Фоли" checked={s.fouls} onChange={(v) => setS({ fouls: v })} />
          </SettingRow>
          {s.fouls && (
            <SettingRow icon="🔢" title="Межа фолів">
              <Stepper label="Межа фолів" value={s.foulLimit} min={2} max={6} onChange={(v) => setS({ foulLimit: v })} />
            </SettingRow>
          )}
          <SettingRow icon="⏱" title="Вільна хвилина" hint="Після промов усі говорять вільно">
            <Toggle label="Вільна хвилина" checked={s.freeMinute} onChange={(v) => setS({ freeMinute: v })} />
          </SettingRow>
          {s.freeMinute && (
            <SettingRow icon="⏳" title="Тривалість вільної хвилини">
              <Stepper label="Вільна хвилина" value={s.freeMinuteSeconds} min={30} max={180} step={10} unit="с" onChange={(v) => setS({ freeMinuteSeconds: v })} />
            </SettingRow>
          )}
          <SettingRow icon="🕯" title="Остання промова" hint="Страчений каже останнє слово">
            <Toggle label="Остання промова" checked={s.lastSpeech} onChange={(v) => setS({ lastSpeech: v })} />
          </SettingRow>
          {s.lastSpeech && (
            <SettingRow icon="⏳" title="Тривалість останньої промови">
              <Stepper label="Остання промова" value={s.lastSpeechSeconds} min={10} max={120} step={5} unit="с" onChange={(v) => setS({ lastSpeechSeconds: v })} />
            </SettingRow>
          )}
          <SettingRow icon="🤫" title="Таємне голосування" hint="Видно лише підсумок">
            <Toggle label="Таємне голосування" checked={s.secretVoting} onChange={(v) => setS({ secretVoting: v })} />
          </SettingRow>
          <SettingRow icon="🪦" title="Роль загиблого">
            <select className="input compact" value={s.revealOnDeath} onChange={(e) => setS({ revealOnDeath: e.target.value })}>
              <option value="hidden">Не розкривати</option>
              <option value="team">Лише команду</option>
              <option value="full">Повністю</option>
            </select>
          </SettingRow>
          <SettingRow icon="🔫" title="Постріл першої ночі" hint="Інакше перша ніч знайомча">
            <Toggle label="Постріл першої ночі" checked={s.firstNightKill} onChange={(v) => setS({ firstNightKill: v })} />
          </SettingRow>
          <SettingRow icon="💉" title="Лікар лікує себе" hint="Не дві ночі поспіль">
            <Toggle label="Лікар лікує себе" checked={s.doctorSelfHeal} onChange={(v) => setS({ doctorSelfHeal: v })} />
          </SettingRow>
          <SettingRow icon="📷" title="Камери вибулих" hint="Вимкнено — камера вбитого гасне одразу">
            <Toggle label="Камери вибулих" checked={s.deadVideo} onChange={(v) => setS({ deadVideo: v })} />
          </SettingRow>
        </div>
      </section>

      {isOwner && <ManualRoles state={state} presetRoles={presetRoles} />}
    </>
  );
}

/** Ручна роздача ролей — бачить і робить лише власниця сайту */
function ManualRoles({ state, presetRoles }: { state: RoomStateDto; presetRoles: Record<string, string> | null }) {
  const players = playersAtTable(state);
  const roles = presetRoles ?? {};
  const save = (next: Record<string, string> | null) => emitAck('admin:assign_roles', { roles: next }).catch(toastError);
  const problem = useMemo(() => {
    if (!presetRoles) return null;
    try {
      validPreset(
        players.map((m, i) => ({ id: m.id, nickname: m.nickname, seat: i + 1 })),
        presetRoles,
      );
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }, [players, presetRoles]);

  return (
    <section className="setup-section owner-only">
      <h2>🔐 Ролі вручну</h2>
      <p className="faint" style={{ marginTop: 0 }}>
        Видно лише вам. Якщо роздати ролі всім за столом, у найближчій партії вони будуть саме такими (одноразово), а склад вище ігнорується.
      </p>
      <div className="assign-grid">
        {players.map((m, i) => (
          <div key={m.id} className="assign-row">
            <span className="seat-num">{String(i + 1).padStart(2, '0')}</span>
            <Avatar user={m} size={28} />
            <span className="grow name">{m.nickname}</span>
            <select
              className="input compact"
              value={roles[m.id] ?? ''}
              onChange={(e) => {
                const next = { ...roles };
                if (e.target.value) next[m.id] = e.target.value;
                else delete next[m.id];
                void save(Object.keys(next).length ? next : null);
              }}
              aria-label={`Роль для ${m.nickname}`}
            >
              <option value="">— випадково —</option>
              {ROLE_ORDER.map((r) => (
                <option key={r} value={r}>
                  {ROLE_EMOJI[r]} {ROLE_INFO[r].title}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      {presetRoles && (
        <div className="row wrap" style={{ marginTop: '0.6rem' }}>
          {problem ? <span className="error-text grow">⚠️ {problem}</span> : <span className="grow" style={{ color: 'var(--success)' }}>✓ Роздачу збережено, вона спрацює на старті</span>}
          <button className="btn sm ghost" onClick={() => save(null)}>
            Скасувати роздачу
          </button>
        </div>
      )}
    </section>
  );
}

// ---------- Шпигун ----------

function SpyfallSetup({ state, setS }: { state: RoomStateDto; setS: (p: Record<string, unknown>) => void }) {
  const st = state.settings as { roundMinutes?: number; voteSeconds?: number; roles?: boolean };
  return (
    <section className="setup-section">
      <h2>⚙️ Правила</h2>
      <div className="settings-grid">
        <SettingRow icon="⏱" title="Тривалість раунду">
          <Stepper label="Раунд" value={st.roundMinutes ?? 8} min={3} max={15} unit="хв" onChange={(v) => setS({ roundMinutes: v })} />
        </SettingRow>
        <SettingRow icon="🗳" title="Час на голосування">
          <Stepper label="Голосування" value={st.voteSeconds ?? 30} min={10} max={90} step={5} unit="с" onChange={(v) => setS({ voteSeconds: v })} />
        </SettingRow>
        <SettingRow icon="🎭" title="Ролі в локації" hint="«Хірург» у лікарні, «Клоун» у цирку">
          <Toggle label="Ролі в локації" checked={!!st.roles} onChange={(v) => setS({ roles: v })} />
        </SettingRow>
      </div>
    </section>
  );
}

// ---------- підсумок ----------

function Summary({ state, presetRoles }: { state: RoomStateDto; presetRoles: Record<string, string> | null }) {
  const players = playersAtTable(state);
  const n = players.length;
  let counts: Partial<Record<Role, number>> | null = null;
  let error: string | null = null;
  if (state.gameType === 'mafia') {
    if (presetRoles && players.every((m) => presetRoles[m.id])) {
      counts = {};
      for (const m of players) counts[presetRoles[m.id] as Role] = (counts[presetRoles[m.id] as Role] ?? 0) + 1;
    } else {
      try {
        counts = computeRoleCounts(Math.max(n, 4), normalizeMafiaSettings(state.settings));
      } catch (e) {
        error = (e as Error).message;
      }
    }
  }
  const ready = players.filter((m) => m.ready || m.isAdmin).length;
  return (
    <div className="card tight col">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>
          Партія
        </h3>
        <span className={`badge ${error ? 'danger' : 'success'}`}>{error ? 'є проблема' : `${ready}/${n} готові`}</span>
      </div>
      <div className="faint">
        {n} {n === 1 ? 'гравець' : n >= 2 && n <= 4 ? 'гравці' : 'гравців'} за столом
        {state.gameType === 'mafia' && n < 4 && ' · для розрахунку взято 4'}
      </div>
      {counts && (
        <div className="list">
          {ROLE_ORDER.filter((r) => (counts![r] ?? 0) > 0).map((r) => (
            <div key={r} className="list-item" style={{ padding: '0.35rem 0.4rem' }}>
              <span>{ROLE_EMOJI[r]}</span>
              <span className="grow">{ROLE_INFO[r].title}</span>
              <b>{counts![r]}</b>
            </div>
          ))}
        </div>
      )}
      {presetRoles && <div className="badge accent" style={{ alignSelf: 'flex-start' }}>🔐 ролі роздано вручну</div>}
      {error && <div className="error-text">{error}</div>}
    </div>
  );
}
