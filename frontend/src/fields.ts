// The world settings the page edits, mirroring the backend's allowlist (meitou.rs SETTINGS).
// Defaults are Meitou's own, shown when the file leaves a key out.

export type SettingKind =
  | { type: 'switch' }
  | { type: 'integer'; min: number; max: number; step?: number }
  | { type: 'number'; min: number; max: number; step: number }
  | { type: 'text'; max: number };

export type PlayerMode = 'clans' | 'coop';

export interface SettingField {
  key: string;
  kind: SettingKind;
  default: boolean | number | string;
  /** The setting only applies in this player mode. */
  mode?: PlayerMode;
}

export interface SettingGroup {
  id: 'server' | 'pvp' | 'factions' | 'coop' | 'survival' | 'world' | 'towns' | 'social';
  fields: SettingField[];
}

const sw = (key: string, def = false): SettingField => ({ key, kind: { type: 'switch' }, default: def });
const int = (key: string, min: number, max: number, def: number): SettingField => ({
  key,
  kind: { type: 'integer', min, max },
  default: def,
});
const num = (key: string, min: number, max: number, def: number, step = 0.05): SettingField => ({
  key,
  kind: { type: 'number', min, max, step },
  default: def,
});

export const SETTING_GROUPS: SettingGroup[] = [
  {
    id: 'server',
    fields: [
      { key: 'serverName', kind: { type: 'text', max: 48 }, default: 'Meitou server' },
      sw('public'),
      int('publicPort', 1, 65535, 30000),
      sw('noFeedbackSaves'),
      sw('releaseNormalSpeed'),
    ],
  },
  {
    id: 'pvp',
    fields: [
      { key: 'pvpZone', kind: { type: 'text', max: 200 }, default: 'Bast' },
      sw('mutualWar'),
      sw('noSparring'),
      int('maxCoalitionFactions', 0, 64, 0),
      sw('warOpenReinforcements'),
      int('bossLootClaimSeconds', 0, 600, 120),
      sw('noBossAssassination'),
    ],
  },
  {
    id: 'factions',
    fields: [
      sw('freezeOffline'),
      sw('noOfflineRaids'),
      sw('offlineCagesOpen'),
      sw('allowNonLatinNames'),
      { ...int('charactersPerPlayer', 1, 2048, 10), mode: 'clans' },
    ],
  },
  {
    id: 'coop',
    fields: [
      { ...int('coopFactionSize', 1, 2048, 30), mode: 'coop' },
      { ...int('coopSquadSize', 1, 2048, 20), mode: 'coop' },
      { ...int('coopMaxSquads', 1, 2048, 10), mode: 'coop' },
    ],
  },
  {
    id: 'survival',
    fields: [
      num('interactionTime', 0.01, 100, 1),
      num('bedHealRate', 0.25, 10, 2),
      num('bedrollHealRate', 0.25, 10, 2),
      sw('learnInPlace'),
      int('blueprintRecovery', 0, 60, 0),
    ],
  },
  {
    id: 'world',
    fields: [
      int('bossAttackSlots', 1, 5, 1),
      int('bossLeash', 0, 500, 500),
      int('bossRespawn', 0, 2400, 0),
      int('bossGuards', 1, 10, 1),
      int('bossGuardRespawn', 0, 2400, 0),
      int('nestRespawn', 0, 2400, 0),
      int('lootRespawn', 0, 2400, 0),
      int('uniqueRespawn', 0, 2400, 0),
      int('barRecruitRespawn', 0, 2400, 0),
      sw('noTakeovers'),
      sw('npcRelationsChange'),
    ],
  },
  {
    id: 'towns',
    fields: [
      sw('vendorRespawn'),
      sw('dailyRestock'),
      sw('perPlayerVendorCats'),
      sw('noPlayerShops'),
      sw('noLandlords'),
      int('reclaimNotice', 0, 2400, 24),
      int('maxHousesPerTown', 0, 1000, 0),
      sw('freeBuildingMoves'),
    ],
  },
  {
    id: 'social',
    fields: [
      sw('noCameraLeash'),
      sw('localHiddenSlots'),
      sw('sharedHiddenSlots'),
      int('chatLocalRadius', 1, 100000, 2250),
      sw('noVoice'),
      int('voiceRadius', 1, 100000, 2250),
      sw('noMeitouChatHighlight'),
    ],
  },
];

// The egg's startup variables shown with the world settings; they apply at the next start.
export type StartupKind =
  | { type: 'choice'; options: string[] }
  | { type: 'toggle' }
  | { type: 'integer'; min: number; max: number }
  | { type: 'text'; max: number };

export interface StartupField {
  env: 'PLAYER_MODE' | 'MAX_PLAYERS' | 'PAUSE_WHEN_EMPTY' | 'MOTD' | 'NAV_PREBAKE' | 'MODS_AUTO_UPDATE';
  kind: StartupKind;
  default: string;
}

export const STARTUP_FIELDS: StartupField[] = [
  { env: 'PLAYER_MODE', kind: { type: 'choice', options: ['coop', 'clans'] }, default: 'clans' },
  { env: 'MAX_PLAYERS', kind: { type: 'integer', min: 0, max: 200 }, default: '8' },
  { env: 'PAUSE_WHEN_EMPTY', kind: { type: 'toggle' }, default: '1' },
  { env: 'MOTD', kind: { type: 'text', max: 200 }, default: '' },
  { env: 'NAV_PREBAKE', kind: { type: 'choice', options: ['none', 'towns', 'all'] }, default: 'towns' },
  { env: 'MODS_AUTO_UPDATE', kind: { type: 'toggle' }, default: '1' },
];

export const formatBytes = (bytes: number): string => {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
};
