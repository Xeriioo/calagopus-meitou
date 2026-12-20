import {
  faBoxArchive,
  faClockRotateLeft,
  faDownload,
  faEllipsis,
  faFloppyDisk,
  faPlay,
  faUpload,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import createDirectory from '@/api/server/files/createDirectory.ts';
import downloadFiles from '@/api/server/files/downloadFiles.ts';
import getFileUploadUrl from '@/api/server/files/getFileUploadUrl.ts';
import { patchUploadChunk, withFileParam } from '@/api/server/files/resumableUpload.ts';
import sendPowerAction from '@/api/server/sendPowerAction.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Table, { TableData, TableRow } from '@/elements/data-display/Table.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Progress from '@/elements/feedback/Progress.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Checkbox from '@/elements/input/Checkbox.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { Modal } from '@/elements/modals/Modal.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import { bytesToString } from '@/lib/format/size.ts';
import { formatDateTime } from '@/lib/format/time.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import {
  BACKUP_DIR,
  type Backup,
  type BackupSchedule,
  NEW_WORLD,
  SAVE_DIR,
  type Save,
  type SaveActionPayload,
  getSaves,
  queryKey,
  runSaveAction,
  saveBackupSchedule,
} from '../api.ts';
import { matches } from '../lib/world.ts';
import { useExtTranslations } from '../translations.ts';

const INTERVALS = [30, 60, 120, 180, 360, 720, 1440, 2880, 10080];
const UPLOAD_CHUNK = 8 * 1024 * 1024;
/** The select's value for "no choice": the newest save (a save folder cannot start with '@'). */
const NEWEST = '@newest';
const KIND_COLORS: Record<string, string> = {
  quicksave: 'blue',
  autosave: 'gray',
  shutdown: 'violet',
  panel: 'teal',
  manual: 'green',
  auto: 'teal',
  upload: 'orange',
  'before-load': 'yellow',
  'before-restore': 'yellow',
  'before-delete': 'red',
};

interface Props {
  serverUuid: string;
  running: boolean;
  canWorld: boolean;
  canRestart: boolean;
  canBackups: boolean;
  canDownload: boolean;
  canUpload: boolean;
}

/** The dialog open on the page, with what it acts on. */
type Dialog =
  | { kind: 'save' }
  | { kind: 'load' | 'import'; save: Save }
  | { kind: 'duplicate' | 'rename' | 'delete'; save: Save }
  | { kind: 'restore'; backup: Backup }
  | { kind: 'delete-backup'; backup: Backup };

export default function SavesTab({
  serverUuid,
  running,
  canWorld,
  canRestart,
  canBackups,
  canDownload,
  canUpload,
}: Props) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const key = queryKey(serverUuid, 'saves');
  const query = useQuery({ queryKey: key, queryFn: () => getSaves(serverUuid), refetchInterval: 20_000 });
  const [saveSearch, findSave] = useState('');
  const [archiveSearch, findArchive] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetPending, setResetPending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ name: string; percent: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /** Runs a save action with a toast; resolves to whether it succeeded. */
  const run = async (payload: SaveActionPayload, success?: string): Promise<boolean> => {
    setBusy(`${payload.action}:${payload.name ?? payload.file ?? ''}`);
    try {
      const result = await runSaveAction(serverUuid, payload);
      addToast(success ?? result.reply, 'success');
      if (result.backup) addToast(tExt('saves.backupMade', { file: result.backup }), 'info');
      return true;
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
      return false;
    } finally {
      setBusy(null);
      queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const newGame = async () => {
    if (busy || resetPending) return;
    setResetPending(true);
    let armed = false;
    try {
      const { backup } = await runSaveAction(serverUuid, { action: 'backup' });
      if (!backup) throw new Error(tExt('saves.next.noBackup', {}));
      addToast(tExt('saves.backupMade', { file: backup }), 'info');
      await runSaveAction(serverUuid, { action: 'start', name: NEW_WORLD });
      armed = true;
      await sendPowerAction(serverUuid, 'restart');
      addToast(tExt('restart.sent', {}), 'success');
    } catch (error) {
      addToast(armed ? tExt('saves.next.restartFailed', {}) : httpErrorToHuman(error), 'error');
    } finally {
      setConfirmReset(false);
      setResetPending(false);
      queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const download = async (root: string, path: string, directory: boolean) => {
    try {
      const { url } = await downloadFiles(serverUuid, root, [path], directory, directory ? 'zip' : 'tar_gz');
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    }
  };

  const uploadArchive = async (file: File) => {
    if (!/\.(tar\.gz|tgz|tar\.xz|tar\.zst|tar\.bz2|tar\.lz4|tar|zip|7z)$/i.test(file.name)) {
      addToast(tExt('saves.backups.badArchive', {}), 'error');
      return;
    }
    setUpload({ name: file.name, percent: 0 });
    try {
      await createDirectory(serverUuid, 'data/.meitou', 'backups').catch(() => undefined);
      const { url } = await getFileUploadUrl(serverUuid, BACKUP_DIR);
      const target = withFileParam(url, file.name);
      const controller = new AbortController();
      let offset = 0;
      do {
        const chunk = file.slice(offset, offset + UPLOAD_CHUNK);
        const isLast = offset + chunk.size >= file.size;
        offset = await patchUploadChunk(target, chunk, offset, file.size, isLast, controller.signal);
        setUpload({ name: file.name, percent: file.size ? Math.round((offset / file.size) * 100) : 100 });
      } while (offset < file.size);
      addToast(tExt('saves.backups.uploaded', { file: file.name }), 'success');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setUpload(null);
      queryClient.invalidateQueries({ queryKey: key });
    }
  };

  if (query.isError) return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  const data = query.data;
  if (!data) {
    return (
      <div className='flex justify-center p-10'>
        <Spinner />
      </div>
    );
  }

  const saves = data.saves.filter((save) => matches(saveSearch, save.name, save.kind, save.modified));
  const backups = data.backups.filter((file) => matches(archiveSearch, file.file, file.kind, file.save, file.created));
  const newest = data.saves[0]?.name;
  const totalSize = data.saves.reduce((sum, save) => sum + (save.size ?? 0), 0);
  const backupsSize = data.backups.reduce((sum, backup) => sum + backup.size, 0);
  const isBusy = (action: string, target: string) => busy === `${action}:${target}`;

  const nextStartLabel =
    data.next_start === NEW_WORLD
      ? tExt('saves.next.newWorld', {})
      : data.next_start
        ? tExt('saves.next.load', { save: data.next_start })
        : newest
          ? tExt('saves.next.continue', { save: newest })
          : tExt('saves.next.fresh', {});

  return (
    <div className='flex flex-col gap-4'>
      <TitleCard title={tExt('saves.next.title', {})} icon={<FontAwesomeIcon icon={faPlay} />}>
        <div className='flex flex-col gap-3'>
          <p className='text-sm'>{nextStartLabel}</p>
          {data.start_supported && running && canWorld && canRestart && canBackups && (
            <div className='flex flex-wrap items-center gap-2'>
              <Button size='xs' color='orange' disabled={!!busy} onClick={() => setConfirmReset(true)}>
                {tExt('saves.next.reset', {})}
              </Button>
              <span className='text-xs opacity-70'>{tExt('saves.next.recovery', {})}</span>
            </div>
          )}
          {!data.start_supported ? (
            <p className='text-xs opacity-60'>{tExt('saves.next.unsupported', {})}</p>
          ) : (
            canWorld && (
              <Select
                className='max-w-96'
                label={tExt('saves.next.choose', {})}
                description={tExt('saves.next.hint', {})}
                searchable
                allowDeselect={false}
                value={data.next_start ?? NEWEST}
                disabled={busy !== null}
                data={[
                  { value: NEWEST, label: tExt('saves.next.optionNewest', {}) },
                  { value: NEW_WORLD, label: tExt('saves.next.optionNew', {}) },
                  ...data.saves.map((save) => ({ value: save.name, label: save.name })),
                ]}
                onChange={(value) => {
                  void run({ action: 'start', name: !value || value === NEWEST ? '' : value });
                }}
              />
            )
          )}
        </div>
      </TitleCard>

      <TitleCard
        title={tExt('saves.title', { count: String(data.saves.length), size: bytesToString(totalSize) })}
        icon={<FontAwesomeIcon icon={faFloppyDisk} />}
      >
        {running && (canWorld || canBackups) && (
          <div className='mb-3 flex flex-wrap gap-2'>
            {canWorld && (
              <Button
                size='xs'
                leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
                onClick={() => setDialog({ kind: 'save' })}
              >
                {tExt('saves.saveAs', {})}
              </Button>
            )}
            {canBackups && (
              <Button
                size='xs'
                variant='default'
                leftSection={<FontAwesomeIcon icon={faBoxArchive} />}
                loading={isBusy('backup', '')}
                onClick={() => {
                  void run({ action: 'backup' });
                }}
              >
                {tExt('saves.snapshot', {})}
              </Button>
            )}
          </div>
        )}
        <TextInput
          className='mb-2'
          value={saveSearch}
          placeholder={tExt('tools.findSave', {})}
          onChange={(e) => findSave(e.currentTarget.value)}
        />
        {saves.length === 0 && data.saves.length > 0 ? (
          <p>{tExt('tools.noResults', {})}</p>
        ) : data.saves.length === 0 ? (
          <p className='text-sm opacity-70'>{tExt('saves.empty', {})}</p>
        ) : (
          <Table
            columns={[
              tExt('saves.columns.save', {}),
              tExt('saves.columns.modified', {}),
              tExt('saves.columns.size', {}),
              { name: '' },
            ]}
          >
            {saves.map((save) => (
              <TableRow key={save.name}>
                <TableData>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='font-medium'>{save.name}</span>
                    <Badge size='xs' variant='light' color={KIND_COLORS[save.kind] ?? 'gray'}>
                      {tExt(`saves.kinds.${save.kind}`, {})}
                    </Badge>
                    {save.name === newest && (
                      <Badge size='xs' variant='outline'>
                        {tExt('saves.newest', {})}
                      </Badge>
                    )}
                    {save.name === data.next_start && (
                      <Badge size='xs' color='blue'>
                        {tExt('saves.nextStart', {})}
                      </Badge>
                    )}
                  </div>
                </TableData>
                <TableData>{formatDateTime(save.modified)}</TableData>
                <TableData>{save.size !== null ? bytesToString(save.size) : '—'}</TableData>
                <TableData>
                  <Menu position='bottom-end' withinPortal>
                    <Menu.Target>
                      <ActionIcon
                        variant='subtle'
                        color='gray'
                        loading={busy?.endsWith(`:${save.name}`)}
                        aria-label={tExt('saves.columns.actions', {})}
                      >
                        <FontAwesomeIcon icon={faEllipsis} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      {canWorld && (
                        <>
                          <Menu.Item disabled={!running} onClick={() => setDialog({ kind: 'load', save })}>
                            {tExt('saves.actions.load', {})}
                          </Menu.Item>
                          <Menu.Item disabled={!running} onClick={() => setDialog({ kind: 'import', save })}>
                            {tExt('saves.actions.import', {})}
                          </Menu.Item>
                          {data.start_supported && (
                            <Menu.Item onClick={() => run({ action: 'start', name: save.name })}>
                              {tExt('saves.actions.startWith', {})}
                            </Menu.Item>
                          )}
                        </>
                      )}
                      {canBackups && (
                        <Menu.Item onClick={() => run({ action: 'backup', name: save.name })}>
                          {tExt('saves.actions.backup', {})}
                        </Menu.Item>
                      )}
                      {canDownload && (
                        <Menu.Item onClick={() => download(SAVE_DIR, save.name, true)}>
                          {tExt('saves.actions.download', {})}
                        </Menu.Item>
                      )}
                      {canBackups && (
                        <>
                          <Menu.Item onClick={() => setDialog({ kind: 'duplicate', save })}>
                            {tExt('saves.actions.duplicate', {})}
                          </Menu.Item>
                          <Menu.Item onClick={() => setDialog({ kind: 'rename', save })}>
                            {tExt('saves.actions.rename', {})}
                          </Menu.Item>
                          <Menu.Divider />
                          <Menu.Item color='red' onClick={() => setDialog({ kind: 'delete', save })}>
                            {tExt('saves.actions.delete', {})}
                          </Menu.Item>
                        </>
                      )}
                    </Menu.Dropdown>
                  </Menu>
                </TableData>
              </TableRow>
            ))}
          </Table>
        )}
        <p className='mt-3 text-xs opacity-60'>{tExt('saves.hint', {})}</p>
      </TitleCard>

      <TitleCard
        title={tExt('saves.backups.title', { count: String(data.backups.length), size: bytesToString(backupsSize) })}
        icon={<FontAwesomeIcon icon={faBoxArchive} />}
      >
        {canUpload && canBackups && (
          <div className='mb-3 flex flex-wrap items-center gap-3'>
            <input
              ref={fileInput}
              type='file'
              className='hidden'
              accept='.zip,.7z,.tar,.gz,.tgz,.xz,.zst,.bz2,.lz4'
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void uploadArchive(file);
              }}
            />
            <Button
              size='xs'
              variant='default'
              leftSection={<FontAwesomeIcon icon={faUpload} />}
              disabled={upload !== null}
              onClick={() => fileInput.current?.click()}
            >
              {tExt('saves.backups.upload', {})}
            </Button>
            {upload && (
              <div className='flex min-w-64 flex-1 flex-col gap-1'>
                <span className='text-xs opacity-70'>
                  {upload.name} · {upload.percent}%
                </span>
                <Progress value={upload.percent} hourglass={false} />
              </div>
            )}
          </div>
        )}
        <TextInput
          className='mb-2'
          value={archiveSearch}
          placeholder={tExt('tools.findArchive', {})}
          onChange={(e) => findArchive(e.currentTarget.value)}
        />
        {backups.length === 0 && data.backups.length > 0 ? (
          <p>{tExt('tools.noResults', {})}</p>
        ) : data.backups.length === 0 ? (
          <p className='text-sm opacity-70'>{tExt('saves.backups.empty', {})}</p>
        ) : (
          <Table
            columns={[
              tExt('saves.columns.archive', {}),
              tExt('saves.columns.created', {}),
              tExt('saves.columns.size', {}),
              { name: '' },
            ]}
          >
            {backups.map((backup) => (
              <TableRow key={backup.file}>
                <TableData>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='font-medium'>{backup.save ?? backup.file}</span>
                    <Badge size='xs' variant='light' color={KIND_COLORS[backup.kind] ?? 'gray'}>
                      {tExt(`saves.backupKinds.${backup.kind}` as 'saves.backupKinds.manual', {})}
                    </Badge>
                  </div>
                  {backup.save && <span className='font-mono text-xs opacity-50'>{backup.file}</span>}
                </TableData>
                <TableData>{formatDateTime(backup.created)}</TableData>
                <TableData>{bytesToString(backup.size)}</TableData>
                <TableData>
                  <Menu position='bottom-end' withinPortal>
                    <Menu.Target>
                      <ActionIcon
                        variant='subtle'
                        color='gray'
                        loading={busy?.endsWith(`:${backup.file}`)}
                        aria-label={tExt('saves.columns.actions', {})}
                      >
                        <FontAwesomeIcon icon={faEllipsis} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      {canBackups && (
                        <Menu.Item onClick={() => setDialog({ kind: 'restore', backup })}>
                          {tExt('saves.backups.restore', {})}
                        </Menu.Item>
                      )}
                      {canDownload && (
                        <Menu.Item
                          leftSection={<FontAwesomeIcon icon={faDownload} />}
                          onClick={() => download(BACKUP_DIR, backup.file, false)}
                        >
                          {tExt('saves.actions.download', {})}
                        </Menu.Item>
                      )}
                      {canBackups && (
                        <>
                          <Menu.Divider />
                          <Menu.Item color='red' onClick={() => setDialog({ kind: 'delete-backup', backup })}>
                            {tExt('saves.actions.delete', {})}
                          </Menu.Item>
                        </>
                      )}
                    </Menu.Dropdown>
                  </Menu>
                </TableData>
              </TableRow>
            ))}
          </Table>
        )}
        <p className='mt-3 text-xs opacity-60'>{tExt('saves.backups.hint', {})}</p>
      </TitleCard>

      <ScheduleCard
        serverUuid={serverUuid}
        schedule={data.schedule}
        lastRun={data.last_run}
        canEdit={canBackups}
        onSaved={() => queryClient.invalidateQueries({ queryKey: key })}
      />

      <Modal
        opened={confirmReset}
        onClose={() => !resetPending && setConfirmReset(false)}
        title={tExt('saves.next.reset', {})}
      >
        <div className='flex flex-col gap-4'>
          <p>{tExt('saves.next.warning', {})}</p>
          <div className='flex flex-wrap justify-end gap-2'>
            <Button variant='default' disabled={resetPending} onClick={() => setConfirmReset(false)}>
              {tExt('common.cancel', {})}
            </Button>
            <Button
              color='orange'
              loading={resetPending}
              disabled={!running || !data.start_supported || !!busy}
              onClick={newGame}
            >
              {tExt('saves.next.confirm', {})}
            </Button>
          </div>
        </div>
      </Modal>
      <SaveDialogs dialog={dialog} onClose={() => setDialog(null)} run={run} />
    </div>
  );
}

function ScheduleCard({
  serverUuid,
  schedule,
  lastRun,
  canEdit,
  onSaved,
}: {
  serverUuid: string;
  schedule: BackupSchedule;
  lastRun: { at: string; outcome: string; detail: string | null } | null;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const [busy, setBusy] = useState(false);

  const save = async (changes: Partial<BackupSchedule>) => {
    setBusy(true);
    try {
      await saveBackupSchedule(serverUuid, { ...schedule, ...changes });
      onSaved();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const intervalLabel = (minutes: number) =>
    minutes < 60
      ? tExt('updates.minutes', { count: String(minutes) })
      : minutes % 1440 === 0
        ? tExt('saves.schedule.days', { count: String(minutes / 1440) })
        : tExt('updates.hours', { count: String(minutes / 60) });

  return (
    <TitleCard title={tExt('saves.schedule.title', {})} icon={<FontAwesomeIcon icon={faClockRotateLeft} />}>
      <div className='flex flex-col gap-4'>
        <Switch
          label={tExt('saves.schedule.enabled', {})}
          description={tExt('saves.schedule.hint', {})}
          checked={schedule.enabled}
          disabled={!canEdit || busy}
          onChange={(event) => save({ enabled: event.currentTarget.checked })}
        />
        <div className='grid gap-4 md:grid-cols-3'>
          <Select
            label={tExt('saves.schedule.interval', {})}
            allowDeselect={false}
            disabled={!canEdit || busy || !schedule.enabled}
            value={String(schedule.interval_minutes)}
            data={[...new Set([...INTERVALS, schedule.interval_minutes])]
              .sort((a, b) => a - b)
              .map((minutes) => ({ value: String(minutes), label: intervalLabel(minutes) }))}
            onChange={(value) => value && save({ interval_minutes: Number(value) })}
          />
          <NumberInput
            label={tExt('saves.schedule.keep', {})}
            min={1}
            max={200}
            disabled={!canEdit || busy || !schedule.enabled}
            value={schedule.keep}
            onBlur={(event) => {
              const keep = Number(event.currentTarget.value);
              if (Number.isInteger(keep) && keep >= 1 && keep <= 200 && keep !== schedule.keep) void save({ keep });
            }}
          />
          <Switch
            className='self-end pb-2'
            label={tExt('saves.schedule.saveFirst', {})}
            checked={schedule.save_first}
            disabled={!canEdit || busy || !schedule.enabled}
            onChange={(event) => save({ save_first: event.currentTarget.checked })}
          />
        </div>
        <p className='text-xs opacity-60'>
          {lastRun
            ? tExt(`saves.schedule.outcome.${lastRun.outcome}` as 'saves.schedule.outcome.error', {
                when: formatDateTime(lastRun.at),
                detail: lastRun.detail ?? '',
              })
            : tExt('saves.schedule.never', {})}
        </p>
      </div>
    </TitleCard>
  );
}

function SaveDialogs({
  dialog,
  onClose,
  run,
}: {
  dialog: Dialog | null;
  onClose: () => void;
  run: (payload: SaveActionPayload, success?: string) => Promise<boolean>;
}) {
  const { t: tExt } = useExtTranslations();
  const [name, setName] = useState('');
  const [flag, setFlag] = useState(true);
  const [options, setOptions] = useState({
    reset_positions: false,
    no_buildings: false,
    no_research: false,
    no_dead_npcs: false,
    no_relations: false,
  });
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<Dialog | null>(null);

  // reset the fields each time another dialog opens
  if (dialog !== opened) {
    setOpened(dialog);
    // back up first (load, import), archive first (delete): on; replace (restore): off
    setFlag(dialog?.kind !== 'restore');
    setName(
      dialog?.kind === 'duplicate'
        ? `${dialog.save.name.split('/').pop()} (copy)`
        : dialog?.kind === 'rename'
          ? (dialog.save.name.split('/').pop() ?? '')
          : dialog?.kind === 'restore'
            ? (dialog.backup.save ?? dialog.backup.file.replace(/\.(tar\.\w+|tgz|tar|zip|7z)$/i, ''))
            : '',
    );
    setOptions({
      reset_positions: false,
      no_buildings: false,
      no_research: false,
      no_dead_npcs: false,
      no_relations: false,
    });
  }
  if (!dialog) return null;

  const submit = async (payload: SaveActionPayload) => {
    setBusy(true);
    const ok = await run(payload);
    setBusy(false);
    if (ok) onClose();
  };

  let title: string;
  let body: ReactNode = null;
  let confirm: string;
  let color = 'blue';
  let payload: SaveActionPayload;

  switch (dialog.kind) {
    case 'save':
      title = tExt('saves.dialogs.saveTitle', {});
      confirm = tExt('saves.saveAs', {});
      body = (
        <TextInput
          label={tExt('saves.dialogs.name', {})}
          description={tExt('saves.dialogs.saveHint', {})}
          placeholder='quicksave'
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      );
      payload = { action: 'save', name: name.trim() || null };
      break;
    case 'load':
    case 'import':
      title = tExt(dialog.kind === 'load' ? 'saves.dialogs.loadTitle' : 'saves.dialogs.importTitle', {
        save: dialog.save.name,
      });
      confirm = tExt(dialog.kind === 'load' ? 'saves.actions.load' : 'saves.actions.import', {});
      color = 'orange';
      body = (
        <div className='flex flex-col gap-3'>
          <p className='text-sm'>
            {tExt(dialog.kind === 'load' ? 'saves.dialogs.loadBody' : 'saves.dialogs.importBody', {})}
          </p>
          {dialog.kind === 'import' &&
            (Object.keys(options) as (keyof typeof options)[]).map((option) => (
              <Checkbox
                key={option}
                label={tExt(`saves.importOptions.${option}`, {})}
                checked={options[option]}
                onChange={(event) => setOptions({ ...options, [option]: event.currentTarget.checked })}
              />
            ))}
          <Checkbox
            label={tExt('saves.dialogs.backupFirst', {})}
            checked={flag}
            onChange={(event) => setFlag(event.currentTarget.checked)}
          />
        </div>
      );
      payload = {
        action: dialog.kind,
        name: dialog.save.name,
        backup_first: flag,
        ...(dialog.kind === 'import' ? options : {}),
      };
      break;
    case 'duplicate':
    case 'rename':
      title = tExt(dialog.kind === 'duplicate' ? 'saves.dialogs.duplicateTitle' : 'saves.dialogs.renameTitle', {
        save: dialog.save.name,
      });
      confirm = tExt(dialog.kind === 'duplicate' ? 'saves.actions.duplicate' : 'saves.actions.rename', {});
      body = (
        <TextInput
          label={tExt('saves.dialogs.newName', {})}
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      );
      payload = { action: dialog.kind, name: dialog.save.name, target: name.trim() };
      break;
    case 'delete':
      title = tExt('saves.dialogs.deleteTitle', { save: dialog.save.name });
      confirm = tExt('saves.actions.delete', {});
      color = 'red';
      body = (
        <div className='flex flex-col gap-3'>
          <p className='text-sm'>{tExt('saves.dialogs.deleteBody', {})}</p>
          <Checkbox
            label={tExt('saves.dialogs.archiveFirst', {})}
            checked={flag}
            onChange={(event) => setFlag(event.currentTarget.checked)}
          />
        </div>
      );
      payload = { action: 'delete', name: dialog.save.name, backup_first: flag };
      break;
    case 'restore':
      title = tExt('saves.dialogs.restoreTitle', { file: dialog.backup.file });
      confirm = tExt('saves.backups.restore', {});
      body = (
        <div className='flex flex-col gap-3'>
          <TextInput
            label={tExt('saves.dialogs.restoreAs', {})}
            description={tExt('saves.dialogs.restoreHint', {})}
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <Checkbox
            label={tExt('saves.dialogs.overwrite', {})}
            checked={flag}
            onChange={(event) => setFlag(event.currentTarget.checked)}
          />
        </div>
      );
      payload = { action: 'restore', file: dialog.backup.file, target: name.trim(), overwrite: flag };
      break;
    case 'delete-backup':
      title = tExt('saves.dialogs.deleteBackupTitle', { file: dialog.backup.file });
      confirm = tExt('saves.actions.delete', {});
      color = 'red';
      body = <p className='text-sm'>{tExt('saves.dialogs.deleteBackupBody', {})}</p>;
      payload = { action: 'delete-backup', file: dialog.backup.file };
      break;
  }

  return (
    <Modal opened onClose={onClose} title={title}>
      <form
        className='flex flex-col gap-4'
        onSubmit={(event) => {
          event.preventDefault();
          void submit(payload);
        }}
      >
        {body}
        <div className='flex justify-end gap-2'>
          <Button variant='default' onClick={onClose}>
            {tExt('common.cancel', {})}
          </Button>
          <Button type='submit' color={color} loading={busy}>
            {confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
