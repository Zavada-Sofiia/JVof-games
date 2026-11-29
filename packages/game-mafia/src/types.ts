import type { GameEventRecord, PhaseTimer } from '@jvof/game-core';

export type Role = 'civilian' | 'sheriff' | 'doctor' | 'prostitute' | 'maniac' | 'mafia' | 'don';
export type Team = 'civilians' | 'mafia' | 'maniac';
/** Хто переміг: команда або нічия (напр. мафія й маніяк убили одне одного) */
export type Winner = Team | 'draw';

export const ROLE_INFO: Record<Role, { title: string; team: Team; description: string }> = {
  civilian: { title: 'Мирний', team: 'civilians', description: 'Вдень обговорюєте й голосуєте. Ваша мета — знайти мафію.' },
  sheriff: { title: 'Шериф', team: 'civilians', description: 'Щоночі перевіряєте одного гравця: мафія він чи ні.' },
  doctor: {
    title: 'Лікар',
    team: 'civilians',
    description: 'Щоночі рятуєте одного гравця. Себе лікувати можна, але не дві ночі поспіль.',
  },
  prostitute: {
    title: 'Повія',
    team: 'civilians',
    description: 'Щоночі йдете до когось у гості: його нічна дія не спрацює (крім перевірки дона), а наступного дня в нього алібі — за нього не голосують.',
  },
  maniac: {
    title: 'Маніяк',
    team: 'maniac',
    description: 'Граєте сам за себе: щоночі вбиваєте кого завгодно. Перемагаєте, коли лишитесь удвох із кимось. Шериф бачить вас як «не мафію».',
  },
  mafia: { title: 'Мафія', team: 'mafia', description: 'Щоночі разом із командою обираєте жертву.' },
  don: {
    title: 'Дон',
    team: 'mafia',
    description: 'Голова мафії: остаточно вирішує, кого вбити, і щоночі може шукати шерифа.',
  },
};

export const TEAM_TITLE: Record<Team, string> = { civilians: 'Мирні', mafia: 'Мафія', maniac: 'Маніяк' };

export const ROLE_ORDER: Role[] = ['civilian', 'sheriff', 'doctor', 'prostitute', 'maniac', 'mafia', 'don'];

export type Phase =
  | 'ROLE_ASSIGN'
  | 'NIGHT'
  | 'DAY_ANNOUNCE'
  | 'DAY_DISCUSSION'
  | 'FREE_TALK'
  | 'DEFENSE'
  | 'VOTING'
  | 'TIE_VOTE'
  | 'EXECUTION'
  | 'GAME_OVER';

export const PHASE_TITLE: Record<Phase, string> = {
  ROLE_ASSIGN: 'Роздача ролей',
  NIGHT: 'Ніч',
  DAY_ANNOUNCE: 'Ранок',
  DAY_DISCUSSION: 'Обговорення',
  FREE_TALK: 'Вільна хвилина',
  DEFENSE: 'Виправдання',
  TIE_VOTE: 'Вигнати всіх?',
  VOTING: 'Голосування',
  EXECUTION: 'Вирок',
  GAME_OVER: 'Кінець гри',
};

export interface MafiaSettings {
  hostMode: 'auto' | 'human';
  speechSeconds: number;
  lastSpeech: boolean;
  lastSpeechSeconds: number;
  firstNightKill: boolean;
  doctorSelfHeal: boolean;
  nightSeconds: number;
  votingSeconds: number;
  rolesMode: 'auto' | 'manual';
  mafiaCount: number;
  don: boolean;
  sheriff: boolean;
  doctor: boolean;
  prostitute: boolean;
  maniac: boolean;
  /** Що відкривається, коли гравець вибуває */
  revealOnDeath: 'hidden' | 'team' | 'full';
  /** Таємне голосування: видно лише підсумок */
  secretVoting: boolean;
  /** Вільна хвилина після черги промов */
  freeMinute: boolean;
  freeMinuteSeconds: number;
  /** Висування кандидатів під час промов (голосують лише за висунутих) */
  nominations: boolean;
  selfNomination: boolean;
  /** Час на виправдання кожного кандидата (0 — без виправдань) */
  defenseSeconds: number;
  /** simple — кожен обирає кандидата; sequential — по черзі «За / Жду» */
  votingMode: 'simple' | 'sequential';
  /** Нічия: nobody — ніхто не йде; revote — переголосування; sport — промови, переголосування, голосування «вигнати всіх» */
  tieRule: 'nobody' | 'revote' | 'sport';
  /** Постріл мафії: don — вирішує дон; majority — більшість, нічию вирішує дон; unanimous — лише якщо всі обрали одну ціль */
  shotRule: 'don' | 'majority' | 'unanimous';
  fouls: boolean;
  foulLimit: number;
  deadVideo: boolean;
  allowSpectators: boolean;
}

export interface MafiaPlayer {
  id: string;
  nickname: string;
  seat: number;
  role: Role;
  alive: boolean;
  /** Ключ фази, коли гравець вибув (напр. "night-2", "day-1", "left") */
  diedAt: string | null;
}

export interface NightState {
  /** мафіозі -> обрана жертва */
  mafiaVotes: Record<string, string>;
  sheriffCheck: string | null;
  donCheck: string | null;
  doctorHeal: string | null;
  /** До кого пішла Повія (його нічна дія блокується, вдень у нього алібі) */
  visit: string | null;
  /** Кого обрав маніяк */
  maniacKill: string | null;
}

export type ChronicleEntry =
  | { kind: 'night'; round: number; killedIds: string[]; alibiId?: string | null }
  | { kind: 'vote'; round: number; voteRound: 1 | 2; votes: Record<string, string>; leaders: string[]; counts?: Record<string, number>; secret?: boolean }
  | { kind: 'execution'; round: number; targetId: string | null; targetIds?: string[]; outcome: 'executed' | 'tie' | 'nobody' }
  | { kind: 'nominations'; round: number; candidates: string[]; by: Record<string, string> }
  | { kind: 'tie_vote'; round: number; candidates: string[]; yes: number; no: number; expelled: boolean }
  | { kind: 'foul'; round: number; playerId: string; total: number }
  | { kind: 'left'; round: number; playerId: string };

export interface CheckRecord {
  by: 'sheriff' | 'don';
  actorId: string;
  round: number;
  targetId: string;
  /** sheriff: чи мафія; don: чи шериф; null — перевірку заблокувала Повія */
  result: boolean | null;
}

export interface MafiaState {
  settings: MafiaSettings;
  hostId: string | null;
  hostMode: 'auto' | 'human';
  players: MafiaPlayer[];
  roleCounts: Record<Role, number>;
  phase: Phase;
  round: number;
  timer: PhaseTimer;
  night: NightState;
  lastSelfHealRound: number | null;
  /** До кого Повія ходила минулої ночі (двічі поспіль не можна) */
  lastVisitTarget: string | null;
  /** Алібі на денне голосування */
  alibi: { round: number; playerId: string } | null;
  lastNight: { round: number; killedIds: string[] } | null;
  discussion: { order: string[]; index: number; timeUp: boolean };
  voting: {
    round: 1 | 2;
    candidates: string[];
    votes: Record<string, string>;
    mode: 'simple' | 'sequential';
    /** Покрокове: індекс кандидата, за якого зараз голосують */
    current: number;
    /** Покрокове: хто сказав «Жду» на поточному кандидаті */
    waited: string[];
  };
  /** Висунуті кандидати (у порядку висування) і хто кого висунув */
  nominations: { order: string[]; by: Record<string, string> };
  /** Черга виправдань (або 30-секундних промов при нічиї) */
  defense: { queue: string[]; index: number; kind: 'defense' | 'tie' };
  /** Голосування «вигнати всіх» при повторній нічиї (спортивні правила) */
  tieVote: { candidates: string[]; votes: Record<string, boolean> } | null;
  fouls: Record<string, number>;
  /** Хто підтвердив, що бачив свою роль */
  confirmed: string[];
  execution: { targetId: string | null; targetIds: string[]; outcome: 'executed' | 'tie' | 'nobody'; speech: boolean } | null;
  checks: CheckRecord[];
  chronicle: ChronicleEntry[];
  winner: Winner | null;
  aborted: boolean;
  /** Лічильник «моментів» гри для звукових сигналів */
  step: number;
  events: GameEventRecord[];
}

// ---------- Дії гравців ----------

export type MafiaAction =
  | { type: 'night'; kind: 'kill' | 'check' | 'heal' | 'visit'; target: string }
  | { type: 'vote'; target: string }
  /** Покрокове голосування: «Жду» — голос переходить до наступного кандидата */
  | { type: 'wait' }
  /** Висунути кандидата під час своєї промови (null — відкликати) */
  | { type: 'nominate'; target: string | null }
  /** Голосування «вигнати всіх» */
  | { type: 'tie_vote'; yes: boolean }
  | { type: 'confirm_role' }
  | { type: 'end_speech' };

// ---------- Що бачать клієнти ----------

export interface MafiaPublicPlayer {
  id: string;
  nickname: string;
  seat: number;
  alive: boolean;
  /** Відкривається в кінці гри (або одразу після смерті, якщо так налаштовано) */
  role: Role | null;
  /** Команда вибулого, якщо розкриття «лише команда» */
  team: Team | null;
}

export interface MafiaPublicState {
  phase: Phase;
  phaseKey: string;
  round: number;
  hostMode: 'auto' | 'human';
  hostId: string | null;
  paused: boolean;
  endsAt: number | null;
  remainingMs: number | null;
  players: MafiaPublicPlayer[];
  roleCounts: Record<Role, number>;
  speakerId: string | null;
  speakerTimeUp: boolean;
  order: string[];
  orderIndex: number;
  voting: {
    round: 1 | 2;
    candidates: string[];
    votedIds: string[];
    mode: 'simple' | 'sequential';
    /** Покрокове: за кого голосують зараз */
    currentId: string | null;
    /** Відкрите покрокове голосування: скільки голосів уже в кожного */
    counts: Record<string, number> | null;
  } | null;
  nominations: { order: string[]; by: Record<string, string> };
  defense: { queue: string[]; index: number; kind: 'defense' | 'tie' } | null;
  tieVote: { candidates: string[]; votedIds: string[] } | null;
  fouls: Record<string, number>;
  confirmedIds: string[];
  lastNight: { round: number; killedIds: string[] } | null;
  /** У кого сьогодні алібі (за нього не голосують) */
  alibiId: string | null;
  execution: { targetId: string | null; targetIds: string[]; outcome: 'executed' | 'tie' | 'nobody'; speech: boolean } | null;
  winner: Winner | null;
  aborted: boolean;
  chronicle: ChronicleEntry[];
  settings: MafiaSettings;
}

export interface MafiaPlayerView {
  kind: 'player' | 'host';
  me: { id: string; role: Role; team: Team; alive: boolean } | null;
  /** Для мафії: хто ще в команді */
  teammates: { id: string; role: Role }[];
  /** Мої результати перевірок (шериф/дон) */
  checks: CheckRecord[];
  night: {
    canKill: boolean;
    /** Я маніяк і вбиваю сам */
    maniac: boolean;
    check: 'sheriff' | 'don' | null;
    canHeal: boolean;
    cannotHealSelf: boolean;
    myKill: string | null;
    myCheck: string | null;
    myHeal: string | null;
    canVisit: boolean;
    myVisit: string | null;
    /** До кого не можна йти цієї ночі (був минулої) */
    cannotVisitId: string | null;
    /** Голоси команди мафії (бачать лише мафія та ведучий) */
    teamVotes: Record<string, string>;
    shotLocked: boolean;
  } | null;
  myVote: string | null;
  /** Покрокове: чи можу зараз сказати «За/Жду» */
  canSeqVote: boolean;
  myTieVote: boolean | null;
  /** Кого висунув я */
  myNomination: string | null;
  canNominate: boolean;
  roleConfirmed: boolean;
  /** Ролі всіх (ведучому — завжди, решті — в кінці гри) */
  roles: Record<string, Role> | null;
  /** Нічні дії (тільки ведучому) */
  hostNight: NightState | null;
  hostVotes: Record<string, string> | null;
}
