import { GameError, normalizeBySchema, type SettingsField } from '@jvof/game-core';
import type { MafiaSettings, Role } from './types';

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 16;

export const mafiaSettingsSchema: SettingsField[] = [
  {
    key: 'hostMode',
    label: 'Ведучий',
    type: 'select',
    default: 'auto',
    options: [
      { value: 'auto', label: 'Авто-ведучий (сервер веде за таймерами)' },
      { value: 'human', label: 'Ведучий-людина (адмін веде й не грає)' },
    ],
  },
  { key: 'speechSeconds', label: 'Час на промову', type: 'number', default: 60, min: 15, max: 180, step: 5, unit: 'с' },
  { key: 'lastSpeech', label: 'Остання промова страченого', type: 'boolean', default: true },
  { key: 'lastSpeechSeconds', label: 'Тривалість останньої промови', type: 'number', default: 30, min: 10, max: 120, step: 5, unit: 'с' },
  { key: 'nightSeconds', label: 'Тривалість ночі', type: 'number', default: 45, min: 15, max: 180, step: 5, unit: 'с' },
  { key: 'votingSeconds', label: 'Час на голосування', type: 'number', default: 30, min: 10, max: 120, step: 5, unit: 'с' },
  {
    key: 'firstNightKill',
    label: 'Вбивство в першу ніч',
    type: 'boolean',
    default: false,
    hint: 'За замовчуванням перша ніч знайомча: мафія нікого не вбиває',
  },
  {
    key: 'doctorSelfHeal',
    label: 'Лікар може лікувати себе',
    type: 'boolean',
    default: true,
    hint: 'Але не дві ночі поспіль',
  },
  {
    key: 'rolesMode',
    label: 'Склад ролей',
    type: 'select',
    default: 'auto',
    options: [
      { value: 'auto', label: 'Автоматично за кількістю гравців' },
      { value: 'manual', label: 'Вручну' },
    ],
  },
  { key: 'mafiaCount', label: 'Мафія (разом із доном)', type: 'number', default: 2, min: 1, max: 5, hint: 'Лише для ручного складу' },
  { key: 'don', label: 'Дон', type: 'boolean', default: true, hint: 'Лише для ручного складу' },
  { key: 'sheriff', label: 'Шериф', type: 'boolean', default: true, hint: 'Лише для ручного складу' },
  { key: 'doctor', label: 'Лікар', type: 'boolean', default: true, hint: 'Лише для ручного складу' },
  {
    key: 'prostitute',
    label: 'Повія',
    type: 'boolean',
    default: false,
    hint: 'Додаткова роль мирних (від 6 гравців): вночі блокує дію гравця, вдень у нього алібі на голосуванні',
  },
  {
    key: 'maniac',
    label: 'Маніяк',
    type: 'boolean',
    default: false,
    hint: 'Додаткова роль (від 7 гравців): грає сам за себе й щоночі вбиває',
  },
  {
    key: 'revealOnDeath',
    label: 'Роль загиблого',
    type: 'select',
    default: 'hidden',
    options: [
      { value: 'hidden', label: 'Не розкривати' },
      { value: 'team', label: 'Лише команду (мафія / мирний)' },
      { value: 'full', label: 'Розкривати роль повністю' },
    ],
  },
  { key: 'secretVoting', label: 'Таємне голосування', type: 'boolean', default: false, hint: 'Видно лише скільки голосів, а не хто за кого' },
  { key: 'freeMinute', label: 'Вільна хвилина', type: 'boolean', default: false, hint: 'Після черги промов усі живі говорять вільно' },
  { key: 'freeMinuteSeconds', label: 'Тривалість вільної хвилини', type: 'number', default: 60, min: 30, max: 180, step: 10, unit: 'с' },
  { key: 'nominations', label: 'Висування кандидатів', type: 'boolean', default: true, hint: 'Голосують лише за висунутих під час промов' },
  { key: 'selfNomination', label: 'Самовисування', type: 'boolean', default: false },
  { key: 'defenseSeconds', label: 'Виправдання кандидата', type: 'number', default: 30, min: 0, max: 90, step: 5, unit: 'с', hint: '0 — без виправдань' },
  {
    key: 'votingMode',
    label: 'Тип голосування',
    type: 'select',
    default: 'sequential',
    options: [
      { value: 'sequential', label: 'Покрокове: «За / Жду» по кандидатах' },
      { value: 'simple', label: 'Звичайне: кожен обирає кандидата' },
    ],
  },
  {
    key: 'tieRule',
    label: 'Нічия',
    type: 'select',
    default: 'nobody',
    options: [
      { value: 'nobody', label: 'Ніхто не йде' },
      { value: 'revote', label: 'Переголосування між лідерами' },
      { value: 'sport', label: 'Спортивна: промови, переголосування, «вигнати всіх?»' },
    ],
  },
  {
    key: 'shotRule',
    label: 'Постріл мафії',
    type: 'select',
    default: 'majority',
    options: [
      { value: 'majority', label: 'Більшість мафії, нічию вирішує дон' },
      { value: 'don', label: 'Остаточно вирішує дон' },
      { value: 'unanimous', label: 'Одноголосно (спортивний «обхід»)' },
    ],
  },
  { key: 'fouls', label: 'Фоли', type: 'boolean', default: true },
  { key: 'foulLimit', label: 'Межа фолів', type: 'number', default: 4, min: 2, max: 6 },
  { key: 'deadVideo', label: 'Камери вибулих видно', type: 'boolean', default: false, hint: 'За замовчуванням камера вбитого вимикається одразу' },
  { key: 'allowSpectators', label: 'Друзі можуть дивитися як глядачі', type: 'boolean', default: true },
];

export function normalizeMafiaSettings(raw: Record<string, unknown>): MafiaSettings {
  return normalizeBySchema(mafiaSettingsSchema, raw) as unknown as MafiaSettings;
}

export function defaultRoleCounts(n: number): Record<Role, number> {
  const mafiaTotal = n <= 5 ? 1 : Math.floor(n / 3);
  const don = mafiaTotal >= 2 ? 1 : 0;
  const sheriff = n >= 4 ? 1 : 0;
  const doctor = n >= 5 ? 1 : 0;
  return {
    don,
    mafia: mafiaTotal - don,
    sheriff,
    doctor,
    prostitute: 0,
    maniac: 0,
    civilian: n - mafiaTotal - sheriff - doctor,
  };
}

/** Склад ролей для n гравців з урахуванням налаштувань. Кидає GameError, якщо склад неможливий. */
export function computeRoleCounts(n: number, s: MafiaSettings): Record<Role, number> {
  if (n < MIN_PLAYERS) throw new GameError(`Для Мафії потрібно щонайменше ${MIN_PLAYERS} гравці`);
  if (n > MAX_PLAYERS) throw new GameError(`Для Мафії можна не більше ${MAX_PLAYERS} гравців`);
  if (s.rolesMode === 'auto') {
    const counts = defaultRoleCounts(n);
    if (s.prostitute && n >= 6 && counts.civilian > 0) {
      counts.prostitute = 1;
      counts.civilian--;
    }
    if (s.maniac && n >= 7 && counts.civilian > 0) {
      counts.maniac = 1;
      counts.civilian--;
    }
    return counts;
  }
  const mafiaTotal = s.mafiaCount;
  const don = s.don ? 1 : 0;
  const counts: Record<Role, number> = {
    don,
    mafia: mafiaTotal - don,
    sheriff: s.sheriff ? 1 : 0,
    doctor: s.doctor ? 1 : 0,
    prostitute: s.prostitute ? 1 : 0,
    maniac: s.maniac ? 1 : 0,
    civilian: 0,
  };
  counts.civilian = n - mafiaTotal - counts.sheriff - counts.doctor - counts.prostitute - counts.maniac;
  if (counts.mafia < 0) throw new GameError('Мафії має бути щонайменше стільки ж, скільки донів');
  if (counts.civilian < 0) throw new GameError('Ролей більше, ніж гравців');
  if (mafiaTotal * 2 >= n) throw new GameError('Забагато мафії: мирних має бути більше');
  return counts;
}
