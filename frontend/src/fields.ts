// The world settings the page edits, mirroring the backend's allowlist (meitou.rs SETTINGS).
// Defaults are Meitou's own, shown when the file leaves a key out.

export type SettingKind =
  | { type: 'switch' }
  | { type: 'integer'; min: number; max: number; step?: number }
  | { type: 'number'; min: number; max: number; step: number }
  | { type: 'text'; max: number };

export interface SettingField {
  key: string;
  kind: SettingKind;
  default: boolean | number | string;
}

export interface SettingGroup {
  id: 'server' | 'pvp' | 'factions' | 'survival' | 'world' | 'towns' | 'social';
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
      int('charactersPerPlayer', 1, 256, 10),
      int('coopFactionSize', 1, 256, 30),
      int('coopSquadSize', 1, 256, 20),
      int('coopMaxSquads', 1, 256, 10),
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
      int('bossRespawn', 0, 2400, 0),
      int('bossGuards', 1, 10, 1),
      int('bossGuardRespawn', 0, 2400, 0),
      int('nestRespawn', 0, 2400, 0),
      int('lootRespawn', 0, 2400, 0),
      int('uniqueRespawn', 0, 2400, 0),
      int('barRecruitRespawn', 0, 2400, 0),
      sw('noTakeovers'),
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

/** The installed copy's `lastUpdate` is older than the Workshop's upload, by more than an hour. */
export const workshopNewer = (lastUpdate: string | null, timeUpdated: number | null): boolean => {
  if (!lastUpdate || !timeUpdated) return false;
  const local = Date.parse(lastUpdate);
  return Number.isFinite(local) && timeUpdated * 1000 - local > 60 * 60 * 1000;
};
