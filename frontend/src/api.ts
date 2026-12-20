import { z } from 'zod';
import { axiosInstance } from '@/api/axios.ts';
import { characters, towns } from './lib/world.ts';

// the panel's axios instance does not transform keys: payloads go out and come back as the backend
// writes them (snake_case for the extension's own fields, camelCase inside Meitou's answers)

export const apiBase = (serverUuid: string) => `/api/client/servers/${serverUuid}/meitou`;
export const queryKey = (serverUuid: string, ...rest: unknown[]) => ['bzh.clem.meitou', serverUuid, ...rest] as const;

export const SERVER_STATES = ['offline', 'starting', 'stopping', 'running'] as const;
export type ServerState = (typeof SERVER_STATES)[number];

const releaseSchema = z.object({
  tag: z.string(),
  name: z.string(),
  notes: z.string(),
  url: z.string(),
  published_at: z.string().nullable(),
});

const statusSchema = z
  .object({
    version: z.string().optional(),
    players: z.array(z.string()).optional(),
    maxPlayers: z.number().optional(),
    day: z.number().optional(),
    clock: z.string().optional(),
    daytime: z.boolean().optional(),
    paused: z.boolean().optional(),
  })
  .passthrough();

const overviewSchema = z.object({
  detected: z.boolean(),
  state: z.enum(SERVER_STATES),
  version: z.string().nullable(),
  latest: releaseSchema.nullable(),
  newer: z.array(releaseSchema),
  releases_error: z.string().nullable(),
  status: statusSchema.nullable(),
  admin_error: z.string().nullable(),
});

export type Release = z.infer<typeof releaseSchema>;
export type Overview = z.infer<typeof overviewSchema>;

export const getOverview = async (serverUuid: string): Promise<Overview> => {
  const { data } = await axiosInstance.get(apiBase(serverUuid));
  return overviewSchema.parse(data);
};

const playerSchema = z.object({
  seat: z.number(),
  identity: z.string(),
  name: z.string(),
  faction: z.string(),
  ping: z.number(),
  host: z.boolean(),
  connected: z.boolean(),
  muted: z.boolean(),
});

const banSchema = z.object({
  identity: z.string(),
  name: z.string(),
  reason: z.string(),
  by: z.string(),
  at: z.string(),
  until: z.string().optional(),
});

const warningSchema = z.object({
  id: z.number(),
  identity: z.string(),
  name: z.string(),
  reason: z.string(),
  by: z.string(),
  at: z.string(),
  seen: z.string().optional(),
});

export type Player = z.infer<typeof playerSchema>;
export type Ban = z.infer<typeof banSchema>;
export type Warning = z.infer<typeof warningSchema>;

/** `warnings` is null on servers older than Meitou 0.39. */
export const getPlayers = async (
  serverUuid: string,
): Promise<{ players: Player[]; bans: Ban[]; warnings: Warning[] | null }> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/players`);
  return z
    .object({
      players: z.array(playerSchema),
      bans: z.array(banSchema),
      warnings: z.array(warningSchema).nullable().default(null),
    })
    .parse(data);
};

export const SAVE_DIR = 'data/save';
export const BACKUP_DIR = 'data/.meitou/backups';
export const NEW_WORLD = '@new';

const saveSchema = z.object({
  name: z.string(),
  kind: z.enum(['quicksave', 'autosave', 'shutdown', 'panel', 'manual']),
  modified: z.string(),
  size: z.number().nullable(),
});
export type Save = z.infer<typeof saveSchema>;

const backupSchema = z.object({
  file: z.string(),
  kind: z.string(),
  save: z.string().nullable(),
  created: z.string(),
  size: z.number(),
});
export type Backup = z.infer<typeof backupSchema>;

const scheduleSchema = z.object({
  enabled: z.boolean(),
  interval_minutes: z.number(),
  keep: z.number(),
  save_first: z.boolean(),
});
export type BackupSchedule = z.infer<typeof scheduleSchema>;

const savesSchema = z.object({
  saves: z.array(saveSchema),
  backups: z.array(backupSchema),
  next_start: z.string().nullable(),
  start_supported: z.boolean(),
  schedule: scheduleSchema,
  last_run: z.object({ at: z.string(), outcome: z.string(), detail: z.string().nullable() }).nullable(),
});
export type Saves = z.infer<typeof savesSchema>;

export const getSaves = async (serverUuid: string): Promise<Saves> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/saves`);
  return savesSchema.parse(data);
};

export type SaveActionName =
  | 'save'
  | 'load'
  | 'import'
  | 'start'
  | 'backup'
  | 'restore'
  | 'duplicate'
  | 'rename'
  | 'delete'
  | 'delete-backup';

export interface SaveActionPayload {
  action: SaveActionName;
  name?: string | null;
  target?: string;
  file?: string;
  backup_first?: boolean;
  overwrite?: boolean;
  reset_positions?: boolean;
  no_buildings?: boolean;
  no_research?: boolean;
  no_dead_npcs?: boolean;
  no_relations?: boolean;
}

export const runSaveAction = async (serverUuid: string, payload: SaveActionPayload) => {
  const { data } = await axiosInstance.post(`${apiBase(serverUuid)}/saves/actions`, payload);
  return z.object({ reply: z.string(), backup: z.string().nullable() }).parse(data);
};

export const saveBackupSchedule = async (serverUuid: string, schedule: BackupSchedule) => {
  const { data } = await axiosInstance.put(`${apiBase(serverUuid)}/saves/schedule`, schedule);
  return scheduleSchema.parse(data);
};

const modSettingsSchema = z.object({
  id: z.string(),
  kind: z.enum(['code', 'lua']),
  entry: z.string().nullable(),
  title: z.string().nullable(),
  enabled: z.boolean(),
  values: z.record(z.string(), z.string()),
  presets: z.array(z.string()),
});
export type ModSettingsEntry = z.infer<typeof modSettingsSchema>;

const modSettingsViewSchema = z.object({
  mods: z.array(modSettingsSchema),
  config_found: z.boolean(),
  inventory_detailed: z.boolean(),
  editable: z.boolean(),
});
export type ModSettingsView = z.infer<typeof modSettingsViewSchema>;

export const getModSettings = async (serverUuid: string): Promise<ModSettingsView> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/mods/settings`);
  return modSettingsViewSchema.parse(data);
};

export const saveModSettings = async (serverUuid: string, id: string, values: Record<string, string>) => {
  await axiosInstance.put(`${apiBase(serverUuid)}/mods/settings`, { id, values });
};

const chatSchema = z.object({
  channel: z.string(),
  sender: z.string(),
  text: z.string(),
  isAdmin: z.boolean(),
  time: z.string(),
});
export type ChatLine = z.infer<typeof chatSchema>;

const locationSchema = z.object({ name: z.string(), x: z.number(), y: z.number(), camera: z.boolean().optional() });
export type Location = z.infer<typeof locationSchema>;

const propertySchema = z.object({
  name: z.string(),
  owner: z.string(),
  outpost: z.boolean(),
  x: z.number(),
  y: z.number(),
  buildings: z.array(z.string()),
});
export type Property = z.infer<typeof propertySchema>;

const historySchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  name: z.string().nullish(),
  character: z.string(),
  faction: z.string().nullish(),
  detail: z.string(),
  kind: z.string(),
  x: z.number().nullish(),
  z: z.number().nullish(),
  time: z.union([z.number(), z.string()]),
  stamp: z.string().nullish(),
});
export type HistoryEntry = z.infer<typeof historySchema>;

// [Unix seconds, tick ms, sends a second, players]
const loadSchema = z.object({
  started: z.number(),
  tickBudget: z.number(),
  sendTarget: z.number(),
  every: z.number(),
  most: z.number(),
  samples: z.array(z.array(z.number())),
});
export type LoadReply = z.infer<typeof loadSchema>;

const view = async (serverUuid: string, name: string, params?: Record<string, string>) => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/live/${name}`, { params });
  return data as unknown;
};

const report = async (serverUuid: string, name: string, params?: Record<string, string>) =>
  z.object({ reply: z.string() }).parse(await view(serverUuid, name, params)).reply;
export const getTowns = async (serverUuid: string) => towns(await report(serverUuid, 'towns'));
export const getCharacters = async (serverUuid: string, player: string) =>
  characters(await report(serverUuid, 'characters', { player }));

export const getChat = async (serverUuid: string) => z.array(chatSchema).parse(await view(serverUuid, 'chat'));
export const getLocations = async (serverUuid: string) =>
  z.array(locationSchema).parse(await view(serverUuid, 'locations'));
export const getProperty = async (serverUuid: string) =>
  z.array(propertySchema).parse(await view(serverUuid, 'property'));
export const getHistory = async (serverUuid: string, params: Record<string, string>) =>
  z.array(historySchema).parse(await view(serverUuid, 'history', params));
export const getLoad = async (serverUuid: string, since?: number) =>
  loadSchema.parse(await view(serverUuid, 'load', since ? { since: String(since) } : undefined));
export const getLive = async (serverUuid: string) =>
  z.record(z.string(), z.unknown()).parse((await view(serverUuid, 'live')) || {});

export const getMapImage = async (serverUuid: string): Promise<Blob> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/map.png`, { responseType: 'blob' });
  return data as Blob;
};

export type ActionName =
  | 'kick'
  | 'warn'
  | 'ban'
  | 'unban'
  | 'mute'
  | 'unmute'
  | 'unstuck'
  | 'say'
  | 'save'
  | 'speed'
  | 'time'
  | 'weather';

export interface ActionPayload {
  action: ActionName;
  target?: string;
  minutes?: number;
  text?: string;
  name?: string;
  all?: boolean;
}

export const runAction = async (serverUuid: string, payload: ActionPayload): Promise<string> => {
  const { data } = await axiosInstance.post(`${apiBase(serverUuid)}/actions`, payload);
  return z.object({ reply: z.string() }).parse(data).reply;
};

export const runCommand = async (serverUuid: string, command: string): Promise<string> => {
  const { data } = await axiosInstance.post(`${apiBase(serverUuid)}/console`, { command });
  return z.object({ reply: z.string() }).parse(data).reply;
};

const workshopSchema = z.object({
  id: z.string(),
  title: z.string(),
  preview_url: z.string().nullable(),
  time_updated: z.number().nullable(),
  file_size: z.number().nullable(),
});

const modSchema = z.object({
  entry: z.string(),
  source: z.enum(['workshop', 'local']),
  workshop_id: z.string().nullable(),
  title: z.string().nullable(),
  last_update: z.string().nullable(),
  code_id: z.string().nullish(),
  lua: z.boolean().optional(),
  workshop: workshopSchema.nullable(),
});
export type InstalledMod = z.infer<typeof modSchema>;

const modsSchema = z.object({
  enabled: z.array(z.string()).nullable(),
  installed: z.array(modSchema),
  inventory_found: z.boolean(),
  workshop_error: z.string().nullable(),
});
export type Mods = z.infer<typeof modsSchema>;

const mutationSchema = z.object({ restart_required: z.boolean() });

export const getMods = async (serverUuid: string): Promise<Mods> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/mods`);
  return modsSchema.parse(data);
};

export const saveMods = async (serverUuid: string, enabled: string[]) => {
  const { data } = await axiosInstance.put(`${apiBase(serverUuid)}/mods`, { enabled });
  return mutationSchema.parse(data);
};

export type SettingValue = boolean | number | string | null;

export const getSettings = async (serverUuid: string) => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/settings`);
  return z.object({ settings: z.record(z.string(), z.unknown()), exists: z.boolean() }).parse(data);
};

export const saveSettings = async (serverUuid: string, changes: Record<string, SettingValue>) => {
  const { data } = await axiosInstance.put(`${apiBase(serverUuid)}/settings`, { changes });
  return mutationSchema.parse(data);
};

/** Installs another Meitou release: sets the egg's VERSION variable, then reinstalls (data/ is kept). */
export const installVersion = async (serverUuid: string, tag: string) => {
  await axiosInstance.put(`/api/client/servers/${serverUuid}/startup/variables`, {
    variables: [{ env_variable: 'VERSION', value: tag }],
  });
  await axiosInstance.post(`/api/client/servers/${serverUuid}/settings/install`, {
    truncate_directory: false,
    start_on_completion: false,
  });
};

const pendingSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  kind: z.enum(['update', 'add']),
  installed: z.number().nullable(),
  workshop: z.number().nullable(),
});

const modHistorySchema = z.object({
  at: z.number(),
  id: z.string(),
  kind: z.string(),
  previous: z.number().nullable(),
  current: z.number().nullable(),
});

const autoUpdateSchema = z.object({ enabled: z.boolean(), interval_minutes: z.number() });

const updatesSchema = z.object({
  pending: z.array(pendingSchema),
  queued: z.array(z.string()),
  history: z.array(modHistorySchema),
  auto_update: autoUpdateSchema,
  last_check: z
    .object({
      at: z.string(),
      pending: z.number(),
      outcome: z.string(),
      detail: z.string().nullable(),
    })
    .nullable(),
  tracking: z.boolean(),
});

export type PendingMod = z.infer<typeof pendingSchema>;
export type ModHistoryEntry = z.infer<typeof modHistorySchema>;
export type AutoUpdate = z.infer<typeof autoUpdateSchema>;
export type ModUpdates = z.infer<typeof updatesSchema>;

export const getModUpdates = async (serverUuid: string): Promise<ModUpdates> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/mods/updates`);
  return updatesSchema.parse(data);
};

export const saveAutoUpdate = async (serverUuid: string, settings: AutoUpdate): Promise<AutoUpdate> => {
  const { data } = await axiosInstance.put(`${apiBase(serverUuid)}/mods/auto-update`, settings);
  return autoUpdateSchema.parse(data);
};

export const updateModsNow = async (serverUuid: string): Promise<{ restarted: boolean }> => {
  const { data } = await axiosInstance.post(`${apiBase(serverUuid)}/mods/update`, {});
  return z.object({ restarted: z.boolean() }).parse(data);
};

export const addWorkshopMod = async (serverUuid: string, item: string): Promise<{ id: string; title: string }> => {
  const { data } = await axiosInstance.post(`${apiBase(serverUuid)}/mods/workshop`, { item });
  return z.object({ id: z.string(), title: z.string() }).parse(data);
};

const shareSchema = z.object({
  enabled: z.boolean(),
  path: z.string().nullable(),
  address: z.string(),
  default_address: z.string().nullable(),
});

export type ShareLink = z.infer<typeof shareSchema>;

export const getShare = async (serverUuid: string): Promise<ShareLink> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/share`);
  return shareSchema.parse(data);
};

export const saveShare = async (
  serverUuid: string,
  payload: { enabled: boolean; regenerate?: boolean; address: string },
): Promise<ShareLink> => {
  const { data } = await axiosInstance.put(`${apiBase(serverUuid)}/share`, payload);
  return shareSchema.parse(data);
};
