/**
 * Боти для тестування без друзів: заходять у кімнату за кодом і грають випадково.
 *
 *   npm run bots -- ABCD 5          # 5 ботів у кімнату ABCD
 *   npm run bots -- ABCD 5 --start  # і одразу почати гру (якщо бот стане адміном)
 *   npm run bots -- ABCD 4 --from=2 # боти з 2-го (якщо під bot1 ви зайшли самі)
 *
 * Для кімнати «лише для друзів» ботів не пустить — використовуйте приватну кімнату.
 */
import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, RoomStateDto, ServerToClientEvents } from '@jvof/shared';
import type { MafiaPlayerView, MafiaPublicState } from '@jvof/game-mafia';
import type { SpyPlayerView, SpyPublicState } from '@jvof/game-spyfall';

const API = process.env.API_URL ?? 'http://localhost:3001';
const [codeArg, countArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const autoStart = process.argv.includes('--start');
const fast = process.argv.includes('--fast');
if (!codeArg) {
  console.error('Використання: npm run bots -- <КОД_КІМНАТИ> [кількість] [--start]');
  process.exit(1);
}
const code = codeArg.toUpperCase();
const count = Number(countArg ?? 4);
const from = Math.max(1, Number(process.argv.find((a) => a.startsWith('--from='))?.slice(7) ?? 1)) - 1;
const NAMES = ['Бот Іван', 'Бот Марічка', 'Бот Тарас', 'Бот Оксана', 'Бот Петро', 'Бот Леся', 'Бот Остап', 'Бот Зоряна', 'Бот Богдан', 'Бот Христя', 'Бот Назар', 'Бот Ярина'];

async function api(path: string, body?: unknown, token?: string): Promise<any> {
  const res = await fetch(`${API}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${data.message ?? res.status}`);
  return data;
}

async function login(i: number): Promise<{ token: string; id: string }> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await loginOnce(i);
    } catch (e) {
      if (attempt >= 3 || !String(e).includes('Забагато')) throw e;
      console.log('⏳ Сервер обмежує частоту входів, чекаю хвилину...');
      await new Promise((r) => setTimeout(r, 61_000));
    }
  }
}

async function loginOnce(i: number): Promise<{ token: string; id: string }> {
  const email = `bot${i + 1}@bots.local`;
  const password = 'bot-password-123';
  try {
    const r = await api('/auth/login', { email, password });
    return { token: r.accessToken, id: r.user.id };
  } catch {
    const r = await api('/auth/register', { email, password, nickname: NAMES[i % NAMES.length] });
    return { token: r.accessToken, id: r.user.id };
  }
}

const pick = <T>(xs: T[]): T | undefined => xs[Math.floor(Math.random() * xs.length)];
const delay = (ms: number) => new Promise((r) => setTimeout(r, fast ? Math.min(ms, 30) : ms));

let startedOnce = false;

function runBot(name: string, token: string, id: string) {
  const s: Socket<ServerToClientEvents, ClientToServerEvents> = io(API, { auth: { token }, transports: ['websocket'] });
  let state: RoomStateDto | null = null;
  let view: MafiaPlayerView | null = null;
  let acted = '';

  const act = (action: unknown) => s.emit('game:action', { action }, (r) => !r.ok && console.log(`  ${name}: ${r.error}`));

  async function thinkSpy() {
    const g = state?.game?.publicState as SpyPublicState | undefined;
    const v = view as unknown as SpyPlayerView | null;
    if (!g || !v) return;
    const key = `${g.phase}:${g.askerId}:${g.accusation?.accusedId}:${g.questionCount}`;
    if (acted === key) return;
    const others = g.players.filter((p) => p.id !== id).map((p) => p.id);
    if (g.phase === 'QUESTIONS' && g.askerId === id) {
      acted = key;
      await delay(2500);
      if (v.isSpy && Math.random() < 0.15) act({ type: 'guess', locationId: pick(g.locations)!.id });
      else act({ type: 'ask', target: pick(others.filter((o) => !(g.lastQuestion?.from === o && g.lastQuestion.to === id))) });
    } else if (g.phase === 'ACCUSATION' && g.accusation && g.accusation.accusedId !== id && !g.accusation.votedIds.includes(id)) {
      acted = key;
      await delay(1500);
      act({ type: 'accuse_vote', yes: Math.random() < 0.7 });
    } else if (g.phase === 'FINAL_VOTE') {
      acted = key;
      await delay(1500);
      act({ type: 'final_vote', target: pick(others) });
    } else if (g.phase === 'QUESTIONS' && g.questionCount >= 4 && Math.random() < 0.1 && !g.players.find((p) => p.id === id)?.usedAccusation) {
      acted = key;
      act({ type: 'accuse', target: pick(others) });
    }
  }

  async function think() {
    if (state?.gameType === 'spyfall') return thinkSpy();
    const g = state?.game?.publicState as MafiaPublicState | undefined;
    const v = view;
    if (!g || !v || (!v.me?.alive && !(g.phase === 'EXECUTION' && g.execution?.targetId === id))) return;
    const key = `${g.phaseKey}:${g.phase}:${g.speakerId}:${g.voting?.round}:${g.voting?.currentId}`;
    if (acted === key) return;
    const others = g.players.filter((p) => p.alive && p.id !== id).map((p) => p.id);
    const mine =
      ((g.phase === 'DAY_DISCUSSION' || g.phase === 'DEFENSE') && g.speakerId === id) ||
      (g.phase === 'EXECUTION' && g.execution?.targetId === id && g.execution.speech);
    if (g.phase === 'ROLE_ASSIGN') {
      if (v.roleConfirmed) return;
      acted = key;
      await delay(800 + Math.random() * 2500);
      act({ type: 'confirm_role' });
    } else if (g.phase === 'NIGHT') {
      if (!v.night) return; // приватний стан ще не прийшов
      acted = key;
      await delay(1500 + Math.random() * 3000);
      const mates = new Set(v.teammates.map((t) => t.id));
      const victims = others.filter((o) => !mates.has(o));
      // «обхід»: свої постріли не видно, тож боти-мафія домовились заздалегідь — стріляють у найменший номер
      const sorted = [...victims].sort((a, b) => (g.players.find((p) => p.id === a)?.seat ?? 0) - (g.players.find((p) => p.id === b)?.seat ?? 0));
      const target = g.settings.shotRule === 'unanimous' && !v.night.maniac ? sorted[0] : pick(victims);
      if (v.night.canKill && target) act({ type: 'night', kind: 'kill', target });
      if (v.night.check) act({ type: 'night', kind: 'check', target: pick(others) });
      if (v.night.canHeal) act({ type: 'night', kind: 'heal', target: pick(v.night.cannotHealSelf ? others : [...others, id]) });
      if (v.night.canVisit) act({ type: 'night', kind: 'visit', target: pick(others.filter((o) => o !== v.night!.cannotVisitId)) });
    } else if (mine) {
      acted = key;
      await delay(2500);
      // половина ботів висуває когось, кого ще не висунули
      if (view?.canNominate && Math.random() < 0.5) {
        const free = others.filter((o) => !g.nominations.order.includes(o) && o !== g.alibiId);
        if (free.length) act({ type: 'nominate', target: pick(free) });
        await delay(800);
      }
      act({ type: 'end_speech' });
    } else if (g.phase === 'VOTING' && g.voting?.mode === 'sequential') {
      if (!v.canSeqVote || !g.voting.currentId) return;
      acted = key;
      await delay(800 + Math.random() * 2500);
      if (g.voting.currentId !== id && Math.random() < 0.4) act({ type: 'vote', target: g.voting.currentId });
      else act({ type: 'wait' });
    } else if (g.phase === 'TIE_VOTE') {
      acted = key;
      await delay(1000 + Math.random() * 2000);
      act({ type: 'tie_vote', yes: Math.random() < 0.5 });
    } else if (g.phase === 'VOTING') {
      acted = key;
      await delay(1000 + Math.random() * 3000);
      act({ type: 'vote', target: Math.random() < 0.15 ? 'skip' : pick(g.voting!.candidates.filter((c) => c !== id)) });
    }
  }

  s.on('connect', () => {
    s.emit('room:join', { code }, (r) => {
      if (!r.ok) return console.log(`✖ ${name}: ${r.error}`);
      console.log(`✔ ${name} у кімнаті ${code}`);
      s.emit('room:ready', { ready: true });
    });
  });
  s.on('connect_error', (e) => console.log(`✖ ${name}: ${e.message}`));
  s.on('room:state', (st) => {
    state = st;
    if (autoStart && !startedOnce && st.adminId === id && st.status === 'lobby' && st.members.filter((m) => m.role === 'player' && m.connected).length >= count) {
      startedOnce = true;
      setTimeout(() => s.emit('admin:start', (r) => console.log(r.ok ? `▶ ${name} почав гру` : `✖ старт: ${r.error}`)), 500);
    }
    const g = st.game?.publicState as { phase?: string; winner?: string | null } | undefined;
    const titles: Record<string, string> = { mafia: 'перемогла мафія', civilians: 'перемогли мирні', spy: 'переміг шпигун', locals: 'перемогли мешканці' };
    if (g?.phase === 'GAME_OVER' && st.adminId === id) console.log(`🏁 Кінець гри: ${g.winner ? titles[g.winner] : 'зупинено'}`);
    void think();
  });
  s.on('player:view', (v) => {
    view = v as MafiaPlayerView;
    void think();
  });
  s.on('room:kicked', () => {
    console.log(`👋 ${name} вигнали`);
    s.close();
  });
  return s;
}

const bots: { token: string; id: string }[] = [];
for (let i = from; i < from + count; i++) bots.push(await login(i));
bots.forEach((b, i) => runBot(NAMES[(i + from) % NAMES.length], b.token, b.id));
console.log(`Боти запущені (${count}). Ctrl+C — вийти.`);
process.on('SIGINT', () => process.exit(0));
