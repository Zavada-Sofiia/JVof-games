import {
  GameError,
  SKIP,
  extendTimer,
  isControlAction,
  isPaused,
  noTimer,
  pauseTimer,
  remainingMs,
  resumeTimer,
  rotateOrder,
  shuffle,
  startTimer,
  tallyVotes,
  type ChatAccess,
  type ControlAction,
  type EngineContext,
  type GameEngine,
  type GameResult,
  type Player,
} from '@jvof/game-core';
import { getMafiaAudioPolicy } from './policy';
import { computeRoleCounts, normalizeMafiaSettings } from './settings';
import {
  ROLE_INFO,
  ROLE_ORDER,
  type MafiaAction,
  type MafiaPlayer,
  type MafiaPlayerView,
  type MafiaPublicState,
  type MafiaState,
  type NightState,
  type Phase,
  type Role,
  type Team,
  type Winner,
} from './types';

const ROLE_ASSIGN_MS = 60_000; // поки всі не підтвердять роль (або ведучий не перемкне)
const SEQ_STEP_MS = 15_000; // покрокове голосування: час на одного кандидата
const TIE_SPEECH_MS = 30_000; // спортивна нічия: 30 секунд кожному кандидату
const ANNOUNCE_MS = 7_000;
const EXECUTION_NO_SPEECH_MS = 6_000;

const sec = (s: number) => s * 1000;
export const teamOf = (r: Role): Team => ROLE_INFO[r].team;
const isMafia = (p: MafiaPlayer) => teamOf(p.role) === 'mafia';
const emptyNight = (): NightState => ({ mafiaVotes: {}, sheriffCheck: null, donCheck: null, doctorHeal: null, visit: null, maniacKill: null });

// ---------- допоміжне ----------

function player(s: MafiaState, id: string | null | undefined): MafiaPlayer | undefined {
  return id ? s.players.find((p) => p.id === id) : undefined;
}
const alive = (s: MafiaState) => s.players.filter((p) => p.alive);
const aliveWithRole = (s: MafiaState, role: Role) => s.players.find((p) => p.alive && p.role === role);

function log(s: MafiaState, ctx: EngineContext, type: string, actorId: string | null, payload: unknown) {
  s.events.push({ seq: s.events.length + 1, phase: phaseKey(s), type, actorId, payload, ts: ctx.now });
}

function phaseKey(s: MafiaState): string {
  switch (s.phase) {
    case 'NIGHT':
      return `night-${s.round}`;
    case 'ROLE_ASSIGN':
      return 'roles';
    case 'GAME_OVER':
      return 'over';
    default:
      return `day-${s.round}`;
  }
}

const killAllowed = (s: MafiaState) => s.round > 1 || s.settings.firstNightKill;

export function computeWinner(s: MafiaState): Winner | null {
  const living = alive(s);
  if (living.length === 0) return 'draw';
  const mafia = living.filter(isMafia).length;
  const maniac = living.some((p) => p.role === 'maniac') ? 1 : 0;
  const civ = living.length - mafia - maniac;
  if (mafia === 0 && maniac === 0) return 'civilians';
  if (maniac === 1 && mafia === 0 && living.length <= 2) return 'maniac';
  if (maniac === 1 && mafia >= 1 && civ === 0 && mafia === 1) return 'draw'; // мафія й маніяк сам на сам
  if (maniac === 0 && mafia >= civ) return 'mafia';
  return null;
}

// ---------- переходи між фазами ----------

function enter(s: MafiaState, phase: Phase, ctx: EngineContext, ms: number | null) {
  s.phase = phase;
  s.timer = startTimer(ctx.now, ms);
  s.step++;
  log(s, ctx, 'phase', null, { phase, round: s.round });
}

function enterNight(s: MafiaState, ctx: EngineContext) {
  s.night = emptyNight();
  enter(s, 'NIGHT', ctx, sec(s.settings.nightSeconds));
}

function enterDiscussion(s: MafiaState, ctx: EngineContext) {
  const living = alive(s).sort((a, b) => a.seat - b.seat);
  s.discussion = { order: rotateOrder(living, s.round - 1).map((p) => p.id), index: 0, timeUp: false };
  s.nominations = { order: [], by: {} };
  s.tieVote = null;
  enter(s, 'DAY_DISCUSSION', ctx, sec(s.settings.speechSeconds));
}

function enterVoting(s: MafiaState, ctx: EngineContext, round: 1 | 2, candidates: string[]): void {
  const mode = s.settings.votingMode;
  s.voting = { round, candidates, votes: {}, mode, current: 0, waited: [] };
  if (mode === 'sequential' && candidates.length === 1) {
    // Один кандидат: у покроковому голосуванні всі голоси дістаються йому.
    // Виняток — перший день: одну кандидатуру не голосують (класичне правило).
    if (s.round === 1 && round === 1) return noExecution(s, ctx);
    enter(s, 'VOTING', ctx, SEQ_STEP_MS);
    for (const p of alive(s)) s.voting.votes[p.id] = candidates[0];
    return resolveVoting(s, ctx);
  }
  enter(s, 'VOTING', ctx, mode === 'sequential' ? SEQ_STEP_MS : sec(s.settings.votingSeconds));
}

/** Хто ще не зафіксував голос (покрокове голосування) */
const seqFree = (s: MafiaState) =>
  alive(s)
    .map((p) => p.id)
    .filter((id) => s.voting.votes[id] === undefined);

const seqStepDone = (s: MafiaState) => seqFree(s).every((id) => s.voting.waited.includes(id));

/** Наступний кандидат; невикористані голоси дістаються останньому */
function seqAdvance(s: MafiaState, ctx: EngineContext): void {
  s.voting.current++;
  s.voting.waited = [];
  const last = s.voting.candidates.length - 1;
  if (s.voting.current >= last) {
    const lastId = s.voting.candidates[last];
    for (const id of seqFree(s)) s.voting.votes[id] = lastId;
    return resolveVoting(s, ctx);
  }
  s.timer = startTimer(ctx.now, SEQ_STEP_MS);
  s.step++;
}

function noExecution(s: MafiaState, ctx: EngineContext): void {
  s.execution = { targetId: null, targetIds: [], outcome: 'nobody', speech: false };
  s.chronicle.push({ kind: 'execution', round: s.round, targetId: null, targetIds: [], outcome: 'nobody' });
  log(s, ctx, 'execution', null, { targetId: null, targetIds: [], outcome: 'nobody' });
  enter(s, 'EXECUTION', ctx, EXECUTION_NO_SPEECH_MS);
}

// ---------- висування, виправдання, нічия ----------

function candidatesForToday(s: MafiaState): string[] {
  const alibi = alibiToday(s);
  const base = s.settings.nominations
    ? s.nominations.order
    : alive(s)
        .sort((a, b) => a.seat - b.seat)
        .map((p) => p.id);
  return base.filter((id) => player(s, id)?.alive && id !== alibi);
}

/** Після кола промов (і вільної хвилини): виправдання або одразу голосування */
function afterDiscussion(s: MafiaState, ctx: EngineContext): void {
  const candidates = candidatesForToday(s);
  if (s.settings.nominations) {
    s.chronicle.push({ kind: 'nominations', round: s.round, candidates, by: { ...s.nominations.by } });
    log(s, ctx, 'nominations', null, { candidates, by: s.nominations.by });
  }
  if (candidates.length === 0) return noExecution(s, ctx);
  if (s.settings.nominations && s.settings.defenseSeconds > 0) return enterDefense(s, ctx, candidates, 'defense');
  enterVoting(s, ctx, 1, candidates);
}

function enterDefense(s: MafiaState, ctx: EngineContext, queue: string[], kind: 'defense' | 'tie'): void {
  s.defense = { queue, index: 0, kind };
  s.discussion.timeUp = false;
  enter(s, 'DEFENSE', ctx, kind === 'tie' ? TIE_SPEECH_MS : sec(s.settings.defenseSeconds));
}

function nextDefender(s: MafiaState, ctx: EngineContext): void {
  const d = s.defense;
  let i = d.index + 1;
  while (i < d.queue.length && !player(s, d.queue[i])?.alive) i++;
  if (i >= d.queue.length) {
    const left = d.queue.filter((id) => player(s, id)?.alive);
    if (left.length === 0) return noExecution(s, ctx);
    return enterVoting(s, ctx, d.kind === 'tie' ? 2 : 1, left);
  }
  s.defense = { ...d, index: i };
  s.discussion.timeUp = false;
  s.timer = startTimer(ctx.now, d.kind === 'tie' ? TIE_SPEECH_MS : sec(s.settings.defenseSeconds));
  s.step++;
}

function enterTieVote(s: MafiaState, ctx: EngineContext, candidates: string[]): void {
  s.tieVote = { candidates, votes: {} };
  enter(s, 'TIE_VOTE', ctx, sec(s.settings.votingSeconds));
}

function resolveTieVote(s: MafiaState, ctx: EngineContext): void {
  const tv = s.tieVote!;
  const yes = Object.values(tv.votes).filter(Boolean).length;
  const no = Object.values(tv.votes).filter((v) => !v).length;
  const expelled = yes > alive(s).length / 2;
  s.chronicle.push({ kind: 'tie_vote', round: s.round, candidates: tv.candidates, yes, no, expelled });
  log(s, ctx, 'tie_vote_result', null, { candidates: tv.candidates, yes, no, expelled });
  s.tieVote = null;
  if (!expelled) {
    s.execution = { targetId: null, targetIds: [], outcome: 'tie', speech: false };
    s.chronicle.push({ kind: 'execution', round: s.round, targetId: null, targetIds: [], outcome: 'tie' });
    return enter(s, 'EXECUTION', ctx, EXECUTION_NO_SPEECH_MS);
  }
  for (const id of tv.candidates) kill(s, id);
  s.execution = { targetId: tv.candidates[0] ?? null, targetIds: tv.candidates, outcome: 'executed', speech: false };
  s.chronicle.push({ kind: 'execution', round: s.round, targetId: tv.candidates[0] ?? null, targetIds: tv.candidates, outcome: 'executed' });
  log(s, ctx, 'execution', null, { targetIds: tv.candidates, outcome: 'executed' });
  enter(s, 'EXECUTION', ctx, EXECUTION_NO_SPEECH_MS);
}

function finish(s: MafiaState, ctx: EngineContext, winner: Winner | null) {
  s.winner = winner;
  s.phase = 'GAME_OVER';
  s.timer = noTimer();
  s.step++;
  log(s, ctx, 'game_over', null, { winner, aborted: s.aborted });
}

function kill(s: MafiaState, id: string) {
  const p = player(s, id);
  if (p && p.alive) {
    p.alive = false;
    p.diedAt = phaseKey(s);
  }
}

/** У кого алібі на поточний день (Повія була в нього минулої ночі) */
function alibiToday(s: MafiaState): string | null {
  return s.alibi && s.alibi.round === s.round && player(s, s.alibi.playerId)?.alive ? s.alibi.playerId : null;
}

function resolveNight(s: MafiaState, ctx: EngineContext): string[] {
  // Повія: до кого пішла, той цієї ночі не діє
  const prostitute = aliveWithRole(s, 'prostitute');
  const visit = prostitute ? s.night.visit : null;
  const blocked = (id: string | undefined) => !!id && id === visit;

  const target = killAllowed(s) ? mafiaTarget(s, blocked) : null;
  const doctor = aliveWithRole(s, 'doctor');
  const heal = doctor && !blocked(doctor.id) ? s.night.doctorHeal : null;
  if (doctor && heal === doctor.id) s.lastSelfHealRound = s.round;

  // Перевірки розкриваються вранці. Повія може зірвати перевірку шерифа, але не дона.
  const sheriff = aliveWithRole(s, 'sheriff');
  if (sheriff && s.night.sheriffCheck) {
    const t = player(s, s.night.sheriffCheck)!;
    s.checks.push({ by: 'sheriff', actorId: sheriff.id, round: s.round, targetId: t.id, result: blocked(sheriff.id) ? null : isMafia(t) });
  }
  const don = aliveWithRole(s, 'don');
  if (don && s.night.donCheck) {
    const t = player(s, s.night.donCheck)!;
    s.checks.push({ by: 'don', actorId: don.id, round: s.round, targetId: t.id, result: t.role === 'sheriff' });
  }

  // Маніяк вбиває окремо від мафії (якщо його не заблокувала Повія)
  const maniac = aliveWithRole(s, 'maniac');
  const maniacTarget = killAllowed(s) && maniac && !blocked(maniac.id) ? s.night.maniacKill : null;

  const targets = [...new Set([target, maniacTarget].filter((t): t is string => !!t))];
  const killedIds = targets.filter((t) => t !== heal);
  const saved = targets.length > killedIds.length;
  for (const id of killedIds) kill(s, id);

  s.lastVisitTarget = visit;
  s.alibi = visit ? { round: s.round, playerId: visit } : null;
  const alibiId = visit && player(s, visit)?.alive ? visit : null;

  log(s, ctx, 'night_result', null, { targetId: target, maniacTargetId: maniacTarget, healId: heal, killedIds, killedId: killedIds[0] ?? null, saved, visitId: visit });
  s.lastNight = { round: s.round, killedIds };
  s.chronicle.push({ kind: 'night', round: s.round, killedIds, alibiId });
  return killedIds;
}

function resolveVoting(s: MafiaState, ctx: EngineContext): void {
  const { leaders, counts, skips } = tallyVotes(s.voting.votes, s.voting.candidates);
  const secret = s.settings.secretVoting;
  // таємне голосування: зберігаємо лише підсумок, а не хто за кого
  log(s, ctx, 'vote_result', null, { voteRound: s.voting.round, votes: secret ? {} : s.voting.votes, counts, skips, leaders, secret });
  s.chronicle.push({ kind: 'vote', round: s.round, voteRound: s.voting.round, votes: secret ? {} : { ...s.voting.votes }, leaders, counts, secret });

  if (leaders.length > 1) {
    const rule = s.settings.tieRule;
    if (rule === 'revote' && s.voting.round === 1) return enterVoting(s, ctx, 2, leaders);
    if (rule === 'sport' && s.voting.round === 1) return enterDefense(s, ctx, leaders, 'tie');
    if (rule === 'sport' && s.voting.round === 2) return enterTieVote(s, ctx, leaders);
  }
  let outcome: 'executed' | 'tie' | 'nobody' = 'nobody';
  let targetId: string | null = null;
  if (leaders.length === 1) {
    outcome = 'executed';
    targetId = leaders[0];
    kill(s, targetId);
  } else if (leaders.length > 1) outcome = 'tie';
  const speech = outcome === 'executed' && s.settings.lastSpeech;
  s.execution = { targetId, targetIds: targetId ? [targetId] : [], outcome, speech };
  s.chronicle.push({ kind: 'execution', round: s.round, targetId, targetIds: targetId ? [targetId] : [], outcome });
  log(s, ctx, 'execution', null, { targetId, outcome });
  enter(s, 'EXECUTION', ctx, speech ? sec(s.settings.lastSpeechSeconds) : EXECUTION_NO_SPEECH_MS);
}

/** Перейти до наступного кроку гри (таймер вийшов або ведучий натиснув «далі»). */
function advance(s: MafiaState, ctx: EngineContext): void {
  switch (s.phase) {
    case 'ROLE_ASSIGN':
      enterNight(s, ctx);
      return;
    case 'NIGHT':
      resolveNight(s, ctx);
      enter(s, 'DAY_ANNOUNCE', ctx, ANNOUNCE_MS);
      return;
    case 'DAY_ANNOUNCE': {
      const w = computeWinner(s);
      if (w) finish(s, ctx, w);
      else enterDiscussion(s, ctx);
      return;
    }
    case 'DAY_DISCUSSION':
      nextSpeaker(s, ctx);
      return;
    case 'FREE_TALK':
      afterDiscussion(s, ctx);
      return;
    case 'DEFENSE':
      nextDefender(s, ctx);
      return;
    case 'VOTING':
      if (s.voting.mode === 'sequential') seqAdvance(s, ctx);
      else resolveVoting(s, ctx);
      return;
    case 'TIE_VOTE':
      resolveTieVote(s, ctx);
      return;
    case 'EXECUTION': {
      const w = computeWinner(s);
      if (w) finish(s, ctx, w);
      else {
        s.round++;
        enterNight(s, ctx);
      }
      return;
    }
    case 'GAME_OVER':
      return;
  }
}

function nextSpeaker(s: MafiaState, ctx: EngineContext): void {
  const d = s.discussion;
  let i = d.index + 1;
  while (i < d.order.length && !player(s, d.order[i])?.alive) i++;
  if (i >= d.order.length) {
    if (s.settings.freeMinute) enter(s, 'FREE_TALK', ctx, sec(s.settings.freeMinuteSeconds));
    else afterDiscussion(s, ctx);
    return;
  }
  s.discussion = { ...d, index: i, timeUp: false };
  s.timer = startTimer(ctx.now, sec(s.settings.speechSeconds));
  s.step++;
}

function nightComplete(s: MafiaState): boolean {
  if (!killAllowed(s)) return false; // знайомча ніч триває до кінця таймера
  const don = aliveWithRole(s, 'don');
  const mafia = alive(s).filter(isMafia);
  const killDone =
    s.settings.shotRule === 'don' && don ? !!s.night.mafiaVotes[don.id] : mafia.every((m) => s.night.mafiaVotes[m.id]);
  const sheriffDone = !aliveWithRole(s, 'sheriff') || s.night.sheriffCheck !== null;
  const donDone = !don || s.night.donCheck !== null;
  const doctorDone = !aliveWithRole(s, 'doctor') || s.night.doctorHeal !== null;
  const visitDone = !aliveWithRole(s, 'prostitute') || s.night.visit !== null;
  const maniacDone = !aliveWithRole(s, 'maniac') || s.night.maniacKill !== null;
  return killDone && sheriffDone && donDone && doctorDone && visitDone && maniacDone;
}

const votingComplete = (s: MafiaState) => alive(s).every((p) => s.voting.votes[p.id] !== undefined);

/** Ціль мафії за правилом пострілу */
function mafiaTarget(s: MafiaState, blocked: (id: string | undefined) => boolean): string | null {
  const shooters = alive(s).filter((p) => isMafia(p) && !blocked(p.id));
  const votes = Object.fromEntries(shooters.filter((m) => s.night.mafiaVotes[m.id]).map((m) => [m.id, s.night.mafiaVotes[m.id]]));
  const don = shooters.find((p) => p.role === 'don');
  const living = alive(s).map((p) => p.id);
  switch (s.settings.shotRule) {
    case 'unanimous': {
      // спортивний «обхід»: влучання лише якщо всі живі стрільці обрали один дім
      const targets = shooters.map((m) => votes[m.id]);
      return shooters.length > 0 && targets.every((t) => t && t === targets[0]) ? targets[0] : null;
    }
    case 'majority': {
      const { leaders } = tallyVotes(votes, living);
      if (leaders.length === 1) return leaders[0];
      if (leaders.length > 1 && don && leaders.includes(votes[don.id])) return votes[don.id];
      return null; // нічия без голосу дона — промах
    }
    default: {
      if (don && votes[don.id]) return votes[don.id];
      const { leaders } = tallyVotes(votes, living);
      return leaders.length > 0 ? leaders[0] : null;
    }
  }
}

// ---------- службові дії ----------

function handleControl(s: MafiaState, a: ControlAction, ctx: EngineContext) {
  if (s.phase === 'GAME_OVER') return;
  switch (a.type) {
    case '@timeout': {
      if (isPaused(s.timer) || s.timer.endsAt === null || ctx.now < s.timer.endsAt - 50) return;
      if (s.hostMode === 'auto') return advance(s, ctx);
      // Ведучий-людина: фази перемикає ведучий, а таймер лише вимикає мікрофон тому, чий час вийшов.
      s.timer = { endsAt: null, pausedRemaining: null };
      if (s.phase === 'DAY_DISCUSSION' || s.phase === 'DEFENSE') s.discussion.timeUp = true;
      if (s.phase === 'EXECUTION' && s.execution) s.execution.speech = false;
      s.step++;
      return;
    }
    case '@next':
      return advance(s, ctx);
    case '@pause':
      s.timer = pauseTimer(s.timer, ctx.now);
      log(s, ctx, 'pause', null, {});
      return;
    case '@resume':
      s.timer = resumeTimer(s.timer, ctx.now);
      log(s, ctx, 'resume', null, {});
      return;
    case '@extend':
      s.timer = extendTimer(s.timer, Math.max(0, Math.min(a.ms, 300_000)));
      if (s.phase === 'DAY_DISCUSSION' || s.phase === 'DEFENSE') s.discussion.timeUp = false;
      return;
    case '@foul': {
      if (!s.settings.fouls) throw new GameError('Фоли вимкнено в налаштуваннях партії');
      const p = player(s, a.playerId);
      if (!p) throw new GameError('Гравця не знайдено');
      const total = Math.max(0, (s.fouls[p.id] ?? 0) + Math.sign(a.delta));
      s.fouls[p.id] = total;
      if (a.delta > 0) s.chronicle.push({ kind: 'foul', round: s.round, playerId: p.id, total });
      log(s, ctx, 'foul', p.id, { total, delta: Math.sign(a.delta) });
      s.step++;
      return;
    }
    case '@candidate': {
      if (s.phase !== 'DAY_DISCUSSION' && s.phase !== 'FREE_TALK') throw new GameError('Кандидатів можна змінювати до голосування');
      const p = player(s, a.playerId);
      if (!p || !p.alive) throw new GameError('Цей гравець уже вибув');
      const n = s.nominations;
      if (a.add && !n.order.includes(p.id)) {
        n.order.push(p.id);
        n.by[`host:${p.id}`] = p.id;
      } else if (!a.add) {
        n.order = n.order.filter((id) => id !== p.id);
        for (const [k, v] of Object.entries(n.by)) if (v === p.id) delete n.by[k];
      }
      log(s, ctx, 'candidate', null, { playerId: p.id, add: a.add });
      s.step++;
      return;
    }
    case '@stop':
      s.aborted = true;
      finish(s, ctx, null);
      return;
    case '@host_left':
      s.hostMode = 'auto';
      s.hostId = null;
      if (s.timer.endsAt === null && !isPaused(s.timer)) s.timer = startTimer(ctx.now, 10_000);
      log(s, ctx, 'host_left', null, {});
      return;
    case '@remove_player': {
      const p = player(s, a.playerId);
      if (!p || !p.alive) return;
      p.alive = false;
      p.diedAt = 'left';
      s.chronicle.push({ kind: 'left', round: s.round, playerId: p.id });
      log(s, ctx, 'player_left', p.id, {});
      delete s.voting.votes[p.id];
      delete s.night.mafiaVotes[p.id];
      s.nominations.order = s.nominations.order.filter((id) => id !== p.id);
      if (s.tieVote) delete s.tieVote.votes[p.id];
      const w = computeWinner(s);
      if (w) return finish(s, ctx, w);
      if (s.phase === 'DAY_DISCUSSION' && s.discussion.order[s.discussion.index] === p.id) nextSpeaker(s, ctx);
      else if (s.phase === 'DEFENSE' && s.defense.queue[s.defense.index] === p.id) nextDefender(s, ctx);
      else if (s.phase === 'VOTING' && s.voting.mode === 'sequential') {
        const wasCurrent = s.voting.candidates[s.voting.current] === p.id;
        const idx = s.voting.candidates.indexOf(p.id);
        s.voting.candidates = s.voting.candidates.filter((c) => c !== p.id);
        for (const [voter, target] of Object.entries(s.voting.votes)) if (target === p.id) delete s.voting.votes[voter];
        if (idx >= 0 && idx < s.voting.current) s.voting.current--;
        if (s.voting.candidates.length === 0) resolveVoting(s, ctx);
        else if (wasCurrent || s.voting.current >= s.voting.candidates.length - 1) {
          s.voting.current--;
          seqAdvance(s, ctx);
        }
      } else if (s.phase === 'VOTING') {
        s.voting.candidates = s.voting.candidates.filter((c) => c !== p.id);
        for (const [voter, target] of Object.entries(s.voting.votes)) if (target === p.id) delete s.voting.votes[voter];
        if (s.voting.candidates.length === 0) resolveVoting(s, ctx);
      }
      s.step++;
      return;
    }
  }
}

// ---------- дії гравців ----------

function handlePlayer(s: MafiaState, actorId: string, raw: unknown, ctx: EngineContext) {
  const a = raw as MafiaAction;
  const me = player(s, actorId);
  if (!me) throw new GameError('Ви не берете участі в цій партії');
  if (s.phase === 'GAME_OVER') throw new GameError('Гру завершено');
  if (isPaused(s.timer)) throw new GameError('Гру поставлено на паузу');
  // страчений формально вже вибув, але свою останню промову може завершити сам
  const lastWord = a?.type === 'end_speech' && s.phase === 'EXECUTION' && s.execution?.targetId === actorId;
  if (!me.alive && !lastWord) throw new GameError('Вибулі гравці не можуть діяти');

  switch (a?.type) {
    case 'end_speech': {
      if (s.phase === 'DAY_DISCUSSION' && s.discussion.order[s.discussion.index] === actorId) {
        log(s, ctx, 'end_speech', actorId, {});
        return nextSpeaker(s, ctx);
      }
      if (s.phase === 'DEFENSE' && s.defense.queue[s.defense.index] === actorId) {
        log(s, ctx, 'end_speech', actorId, { defense: true });
        return nextDefender(s, ctx);
      }
      if (lastWord) return advance(s, ctx);
      throw new GameError('Зараз не ваша черга говорити');
    }
    case 'night':
      return handleNight(s, me, a, ctx);
    case 'confirm_role': {
      if (s.phase !== 'ROLE_ASSIGN') return;
      if (!s.confirmed.includes(actorId)) s.confirmed.push(actorId);
      s.step++;
      if (s.hostMode === 'auto' && alive(s).every((p) => s.confirmed.includes(p.id))) advance(s, ctx);
      return;
    }
    case 'nominate': {
      if (!s.settings.nominations) throw new GameError('Висування вимкнено в налаштуваннях');
      if (s.phase !== 'DAY_DISCUSSION' || s.discussion.order[s.discussion.index] !== actorId) {
        throw new GameError('Висунути кандидата можна лише під час своєї промови');
      }
      const n = s.nominations;
      const mine = n.by[actorId];
      if (a.target === null) {
        if (mine) {
          delete n.by[actorId];
          if (!Object.values(n.by).includes(mine)) n.order = n.order.filter((id) => id !== mine);
        }
        s.step++;
        return;
      }
      const t = player(s, String(a.target));
      if (!t || !t.alive) throw new GameError('Вибулого висунути не можна');
      if (t.id === alibiToday(s)) throw new GameError('У цього гравця сьогодні алібі');
      if (t.id === actorId && !s.settings.selfNomination) throw new GameError('Самовисування вимкнено');
      if (n.order.includes(t.id) && mine !== t.id) throw new GameError('Цього гравця вже висунули');
      if (mine && mine !== t.id) n.order = n.order.filter((id) => id !== mine);
      n.by[actorId] = t.id;
      if (!n.order.includes(t.id)) n.order.push(t.id);
      log(s, ctx, 'nominate', actorId, { target: t.id });
      s.step++;
      return;
    }
    case 'tie_vote': {
      if (s.phase !== 'TIE_VOTE' || !s.tieVote) throw new GameError('Зараз не голосування «вигнати всіх»');
      s.tieVote.votes[actorId] = !!a.yes;
      log(s, ctx, 'tie_vote', actorId, { yes: !!a.yes });
      if (s.hostMode === 'auto' && alive(s).every((p) => s.tieVote!.votes[p.id] !== undefined)) resolveTieVote(s, ctx);
      return;
    }
    case 'wait': {
      if (s.phase !== 'VOTING' || s.voting.mode !== 'sequential') throw new GameError('Зараз не покрокове голосування');
      if (s.voting.votes[actorId] !== undefined) throw new GameError('Ваш голос уже зафіксовано');
      if (!s.voting.waited.includes(actorId)) s.voting.waited.push(actorId);
      if (s.hostMode === 'auto' && seqStepDone(s)) seqAdvance(s, ctx);
      else s.step++;
      return;
    }
    case 'vote': {
      if (s.phase !== 'VOTING') throw new GameError('Зараз не голосування');
      if (s.voting.mode === 'sequential') {
        const current = s.voting.candidates[s.voting.current];
        if (String(a.target) !== current) throw new GameError('Зараз голосують за іншого кандидата');
        if (current === actorId) throw new GameError('Не можна голосувати за себе — натисніть «Жду»');
        if (s.voting.votes[actorId] !== undefined) throw new GameError('Ваш голос уже зафіксовано');
        s.voting.votes[actorId] = current;
        log(s, ctx, 'vote', actorId, { target: current, voteRound: s.voting.round });
        if (s.hostMode === 'auto' && seqStepDone(s)) seqAdvance(s, ctx);
        else s.step++;
        return;
      }
      const target = String(a.target);
      if (target !== SKIP) {
        if (!s.voting.candidates.includes(target)) throw new GameError('За цього гравця зараз голосувати не можна');
        if (target === actorId) throw new GameError('Не можна голосувати за себе');
      }
      s.voting.votes[actorId] = target;
      log(s, ctx, 'vote', actorId, { target, voteRound: s.voting.round });
      if (s.hostMode === 'auto' && votingComplete(s)) advance(s, ctx);
      return;
    }
    default:
      throw new GameError('Невідома дія');
  }
}

function handleNight(s: MafiaState, me: MafiaPlayer, a: Extract<MafiaAction, { type: 'night' }>, ctx: EngineContext) {
  if (s.phase !== 'NIGHT') throw new GameError('Зараз не ніч');
  const target = player(s, a.target);
  if (!target || !target.alive) throw new GameError('Цей гравець уже вибув');

  if (a.kind === 'kill' && me.role === 'maniac') {
    if (!killAllowed(s)) throw new GameError('Перша ніч знайомча: ніхто не вбиває');
    if (target.id === me.id) throw new GameError('Себе вбивати не можна');
    s.night.maniacKill = target.id;
  } else if (a.kind === 'kill') {
    if (!isMafia(me)) throw new GameError('Вбивати може лише мафія');
    if (!killAllowed(s)) throw new GameError('Перша ніч знайомча: мафія нікого не вбиває');
    if (isMafia(target)) throw new GameError('Не можна обрати когось зі своєї команди');
    if (s.settings.shotRule === 'unanimous' && s.night.mafiaVotes[me.id]) throw new GameError('Постріл уже зроблено — змінити не можна');
    s.night.mafiaVotes[me.id] = target.id;
  } else if (a.kind === 'check') {
    if (me.role === 'sheriff') {
      if (s.night.sheriffCheck) throw new GameError('Цієї ночі ви вже перевіряли');
      if (target.id === me.id) throw new GameError('Перевіряти себе немає сенсу');
      s.night.sheriffCheck = target.id;
    } else if (me.role === 'don') {
      if (s.night.donCheck) throw new GameError('Цієї ночі ви вже перевіряли');
      if (target.id === me.id) throw new GameError('Перевіряти себе немає сенсу');
      s.night.donCheck = target.id;
    } else throw new GameError('Перевіряти можуть лише шериф і дон');
  } else if (a.kind === 'heal') {
    if (me.role !== 'doctor') throw new GameError('Лікувати може лише лікар');
    if (!killAllowed(s)) throw new GameError('Першої ночі ніхто не нападає, лікувати нема кого');
    if (target.id === me.id) {
      if (!s.settings.doctorSelfHeal) throw new GameError('За правилами цієї гри лікар не лікує себе');
      if (s.lastSelfHealRound === s.round - 1) throw new GameError('Не можна лікувати себе дві ночі поспіль');
    }
    s.night.doctorHeal = target.id;
  } else if (a.kind === 'visit') {
    if (me.role !== 'prostitute') throw new GameError('Ходити в гості може лише Повія');
    if (target.id === me.id) throw new GameError('До себе в гості не ходять');
    if (target.id === s.lastVisitTarget) throw new GameError('Не можна йти до того самого гравця дві ночі поспіль');
    s.night.visit = target.id;
  } else throw new GameError('Невідома нічна дія');

  log(s, ctx, 'night_action', me.id, { kind: a.kind, target: target.id });
  if (s.hostMode === 'auto' && nightComplete(s)) advance(s, ctx);
}

// ---------- ручна роздача ролей ----------

function countRoles(roles: Role[]): Record<Role, number> {
  const counts = Object.fromEntries(ROLE_ORDER.map((r) => [r, 0])) as Record<Role, number>;
  for (const r of roles) counts[r]++;
  return counts;
}

/** Перевіряє ручну роздачу: кожному гравцю роль, мафія є, гра не виграна з першої секунди */
export function validPreset(players: Player[], preset: unknown): Record<string, Role> | null {
  if (!preset || typeof preset !== 'object') return null;
  const p = preset as Record<string, unknown>;
  const roles = players.map((pl) => p[pl.id]);
  if (roles.some((r) => typeof r !== 'string' || !(ROLE_ORDER as string[]).includes(r as string))) {
    throw new GameError('Ручна роздача: не всім гравцям за столом призначено роль');
  }
  const counts = countRoles(roles as Role[]);
  for (const r of ['sheriff', 'doctor', 'prostitute', 'maniac', 'don'] as Role[]) {
    if (counts[r] > 1) throw new GameError(`Ручна роздача: роль «${ROLE_INFO[r].title}» може бути лише в одного гравця`);
  }
  const mafia = counts.mafia + counts.don;
  if (mafia === 0) throw new GameError('Ручна роздача: потрібна хоча б одна мафія');
  if (mafia * 2 >= players.length) throw new GameError('Ручна роздача: забагато мафії — мирних має бути більше');
  return Object.fromEntries(players.map((pl, i) => [pl.id, roles[i] as Role]));
}

// ---------- рушій ----------

export const mafiaEngine: GameEngine<MafiaState, MafiaPublicState, MafiaPlayerView> = {
  start(players: Player[], config: unknown, ctx) {
    const settings = normalizeMafiaSettings((config ?? {}) as Record<string, unknown>);
    const seated = [...players].sort((a, b) => a.seat - b.seat);
    // Ролі, роздані власницею сайту вручну, мають пріоритет над випадковою роздачею
    const preset = validPreset(seated, ctx.preset);
    const roleCounts = preset ? countRoles(seated.map((p) => preset[p.id])) : computeRoleCounts(players.length, settings);
    const roles = preset
      ? seated.map((p) => preset[p.id])
      : shuffle(
          ROLE_ORDER.flatMap((r) => Array<Role>(roleCounts[r]).fill(r)),
          ctx.random,
        );
    const s: MafiaState = {
      settings,
      hostId: settings.hostMode === 'human' ? ctx.hostId : null,
      hostMode: settings.hostMode === 'human' && ctx.hostId ? 'human' : 'auto',
      players: seated.map((p, i) => ({ id: p.id, nickname: p.nickname, seat: i + 1, role: roles[i], alive: true, diedAt: null })),
      roleCounts,
      phase: 'ROLE_ASSIGN',
      round: 1,
      timer: noTimer(),
      night: emptyNight(),
      lastSelfHealRound: null,
      lastVisitTarget: null,
      alibi: null,
      nominations: { order: [], by: {} },
      defense: { queue: [], index: 0, kind: 'defense' },
      tieVote: null,
      fouls: {},
      confirmed: [],
      lastNight: null,
      discussion: { order: [], index: 0, timeUp: false },
      voting: { round: 1, candidates: [], votes: {}, mode: settings.votingMode, current: 0, waited: [] },
      execution: null,
      checks: [],
      chronicle: [],
      winner: null,
      aborted: false,
      step: 0,
      events: [],
    };
    log(s, ctx, 'game_started', null, {
      settings,
      hostId: s.hostId,
      players: s.players.map((p) => ({ id: p.id, seat: p.seat, role: p.role })),
    });
    enter(s, 'ROLE_ASSIGN', ctx, ROLE_ASSIGN_MS);
    return s;
  },

  handleAction(state, actorId, action, ctx) {
    const s = structuredClone(state);
    if (actorId === null) {
      if (!isControlAction(action)) throw new GameError('Невідома службова дія');
      handleControl(s, action, ctx);
    } else {
      if (isControlAction(action)) throw new GameError('Ця дія доступна лише ведучому');
      handlePlayer(s, actorId, action, ctx);
    }
    return s;
  },

  getPublicState(s, now) {
    const over = s.phase === 'GAME_OVER';
    const speakerId =
      s.phase === 'DAY_DISCUSSION'
        ? (s.discussion.order[s.discussion.index] ?? null)
        : s.phase === 'DEFENSE'
          ? (s.defense.queue[s.defense.index] ?? null)
          : s.phase === 'EXECUTION' && s.execution?.speech
            ? s.execution.targetId
            : null;
    const v = s.voting;
    const seq = v.mode === 'sequential';
    const seqCounts = () => {
      const c: Record<string, number> = {};
      for (const t of Object.values(v.votes)) c[t] = (c[t] ?? 0) + 1;
      return c;
    };
    return {
      phase: s.phase,
      phaseKey: phaseKey(s),
      round: s.round,
      hostMode: s.hostMode,
      hostId: s.hostId,
      paused: isPaused(s.timer),
      endsAt: s.timer.endsAt,
      remainingMs: remainingMs(s.timer, now),
      players: s.players.map((p) => {
        const reveal = over || (!p.alive && s.settings.revealOnDeath === 'full');
        const revealTeam = over || (!p.alive && s.settings.revealOnDeath !== 'hidden');
        return { id: p.id, nickname: p.nickname, seat: p.seat, alive: p.alive, role: reveal ? p.role : null, team: revealTeam ? teamOf(p.role) : null };
      }),
      roleCounts: s.roleCounts,
      speakerId,
      speakerTimeUp: (s.phase === 'DAY_DISCUSSION' || s.phase === 'DEFENSE') && s.discussion.timeUp,
      order: s.phase === 'DAY_DISCUSSION' ? s.discussion.order : [],
      orderIndex: s.discussion.index,
      voting:
        s.phase === 'VOTING'
          ? {
              round: v.round,
              candidates: v.candidates,
              // покрокове: «відповіли на поточному кандидаті» = зафіксували голос або сказали «Жду»
              votedIds: seq ? [...Object.keys(v.votes), ...v.waited] : Object.keys(v.votes),
              mode: v.mode,
              currentId: seq ? (v.candidates[v.current] ?? null) : null,
              counts: seq && !s.settings.secretVoting ? seqCounts() : null,
            }
          : null,
      nominations: s.nominations,
      defense: s.phase === 'DEFENSE' ? s.defense : null,
      tieVote: s.phase === 'TIE_VOTE' && s.tieVote ? { candidates: s.tieVote.candidates, votedIds: Object.keys(s.tieVote.votes) } : null,
      fouls: s.fouls,
      confirmedIds: s.phase === 'ROLE_ASSIGN' ? s.confirmed : [],
      lastNight: s.lastNight,
      alibiId: s.phase !== 'NIGHT' && s.phase !== 'GAME_OVER' ? alibiToday(s) : null,
      execution: s.phase === 'EXECUTION' || over ? s.execution : null,
      winner: s.winner,
      aborted: s.aborted,
      chronicle: s.chronicle,
      settings: s.settings,
    };
  },

  getPlayerView(s, userId) {
    const over = s.phase === 'GAME_OVER';
    const allRoles = () => Object.fromEntries(s.players.map((p) => [p.id, p.role])) as Record<string, Role>;
    if (s.hostId && userId === s.hostId) {
      return {
        kind: 'host',
        me: null,
        teammates: [],
        checks: s.checks,
        night: null,
        myVote: null,
        canSeqVote: false,
        myTieVote: null,
        myNomination: null,
        canNominate: false,
        roleConfirmed: true,
        roles: allRoles(),
        hostNight: s.phase === 'NIGHT' ? s.night : null,
        // ведучий бачить, хто як голосує, навіть у таємному голосуванні
        hostVotes: s.phase === 'VOTING' ? s.voting.votes : null,
      };
    }
    const me = player(s, userId);
    if (!me) {
      return over
        ? { kind: 'player', me: null, teammates: [], checks: [], night: null, myVote: null, canSeqVote: false, myTieVote: null, myNomination: null, canNominate: false, roleConfirmed: true, roles: allRoles(), hostNight: null, hostVotes: null }
        : null;
    }
    const mafia = isMafia(me);
    const night =
      s.phase === 'NIGHT' && me.alive
        ? {
            canKill: (mafia || me.role === 'maniac') && killAllowed(s),
            maniac: me.role === 'maniac',
            check: me.role === 'sheriff' ? ('sheriff' as const) : me.role === 'don' ? ('don' as const) : null,
            canHeal: me.role === 'doctor' && killAllowed(s),
            cannotHealSelf: me.role === 'doctor' && (!s.settings.doctorSelfHeal || s.lastSelfHealRound === s.round - 1),
            myKill: me.role === 'maniac' ? s.night.maniacKill : (s.night.mafiaVotes[me.id] ?? null),
            myCheck: me.role === 'sheriff' ? s.night.sheriffCheck : me.role === 'don' ? s.night.donCheck : null,
            myHeal: me.role === 'doctor' ? s.night.doctorHeal : null,
            canVisit: me.role === 'prostitute',
            myVisit: me.role === 'prostitute' ? s.night.visit : null,
            cannotVisitId: me.role === 'prostitute' ? s.lastVisitTarget : null,
            // «обхід»: мафія не бачить пострілів своїх до кінця ночі
            teamVotes: mafia && s.settings.shotRule !== 'unanimous' ? s.night.mafiaVotes : {},
            shotLocked: mafia && s.settings.shotRule === 'unanimous' && !!s.night.mafiaVotes[me.id],
          }
        : null;
    return {
      kind: 'player',
      me: { id: me.id, role: me.role, team: teamOf(me.role), alive: me.alive },
      teammates: mafia ? s.players.filter((p) => isMafia(p) && p.id !== me.id).map((p) => ({ id: p.id, role: p.role })) : [],
      checks: s.checks.filter((c) => c.actorId === me.id),
      night,
      myVote: s.phase === 'VOTING' ? (s.voting.votes[me.id] ?? null) : null,
      canSeqVote:
        s.phase === 'VOTING' &&
        s.voting.mode === 'sequential' &&
        me.alive &&
        s.voting.votes[me.id] === undefined &&
        !s.voting.waited.includes(me.id),
      myTieVote: s.phase === 'TIE_VOTE' && s.tieVote ? (s.tieVote.votes[me.id] ?? null) : null,
      myNomination: s.nominations.by[me.id] ?? null,
      canNominate:
        s.settings.nominations && s.phase === 'DAY_DISCUSSION' && me.alive && s.discussion.order[s.discussion.index] === me.id,
      roleConfirmed: s.confirmed.includes(me.id),
      roles: over ? allRoles() : null,
      hostNight: null,
      hostVotes: null,
    };
  },

  getAudioPolicy: getMafiaAudioPolicy,

  getChatAccess(s, userId): ChatAccess {
    const over = s.phase === 'GAME_OVER';
    if (over) return { read: ['main', 'mafia', 'ghosts'], write: ['main'] };
    if (s.hostId && userId === s.hostId) return { read: ['main', 'mafia', 'ghosts'], write: ['main'] };
    const me = player(s, userId);
    if (!me) return { read: ['main'], write: [] };
    if (!me.alive) return { read: ['main', 'ghosts'], write: ['ghosts'] };
    const read = ['main'];
    const write = s.phase === 'NIGHT' ? [] : ['main'];
    if (isMafia(me)) {
      read.push('mafia');
      if (s.phase === 'NIGHT') write.push('mafia');
    }
    return { read, write };
  },

  getNextDeadline(s) {
    if (s.phase === 'GAME_OVER' || isPaused(s.timer)) return null;
    return s.timer.endsAt;
  },

  isOver: (s) => s.phase === 'GAME_OVER',

  getResult(s): GameResult | null {
    if (s.phase !== 'GAME_OVER') return null;
    return {
      winner: s.winner,
      players: s.players.map((p) => ({
        id: p.id,
        seat: p.seat,
        role: p.role,
        team: teamOf(p.role),
        isAlive: p.alive,
        diedAtPhase: p.diedAt,
        won: s.winner !== null && teamOf(p.role) === s.winner,
      })),
    };
  },

  getEvents: (s) => s.events,

  getPhaseKey: (s) => `${s.step}:${s.phase}`,
};
