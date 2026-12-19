import { faArrowsRotate, faClockRotateLeft, faPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { formatDateTime } from '@/lib/format/time.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { addWorkshopMod, getModUpdates, queryKey, saveAutoUpdate, updateModsNow } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

const INTERVALS = [15, 30, 60, 180, 360, 720, 1440];
const workshopUrl = (id: string) => `https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`;
const day = (unix: number | null) => (unix ? new Date(unix * 1000).toLocaleDateString() : '—');

interface Props {
  serverUuid: string;
  canEdit: boolean;
  canRestart: boolean;
  running: boolean;
  /** Title of an installed Workshop mod, for the history. */
  titleOf: (id: string) => string | undefined;
}

// Workshop updates of the enabled mods: what waits, automatic restarts, adding by link, history
export default function ModUpdatesCard({ serverUuid, canEdit, canRestart, running, titleOf }: Props) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const key = queryKey(serverUuid, 'mods', 'updates');
  const query = useQuery({ queryKey: key, queryFn: () => getModUpdates(serverUuid), refetchInterval: 60_000 });
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState<'add' | 'update' | 'settings' | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKey(serverUuid, 'mods') });

  const run = async (kind: 'add' | 'update' | 'settings', action: () => Promise<void>) => {
    setBusy(kind);
    try {
      await action();
      await refresh();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  if (query.isError) return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  const data = query.data;
  const pending = data?.pending ?? [];
  const updates = pending.filter((item) => item.kind === 'update');
  const additions = pending.filter((item) => item.kind === 'add');
  const titles = new Map(pending.flatMap((item) => (item.title ? [[item.id, item.title] as const] : [])));

  const lastCheck = data?.last_check
    ? tExt(`updates.outcome.${data.last_check.outcome}` as 'updates.outcome.up-to-date', {
        when: formatDateTime(data.last_check.at),
        detail: data.last_check.detail ?? '',
      })
    : tExt('updates.neverChecked', {});

  return (
    <TitleCard
      title={tExt('updates.title', {})}
      icon={<FontAwesomeIcon icon={faArrowsRotate} />}
      rightSection={
        canEdit && canRestart ? (
          <Button
            size='xs'
            disabled={!data || pending.length === 0}
            loading={busy === 'update'}
            onClick={() =>
              run('update', async () => {
                const result = await updateModsNow(serverUuid);
                addToast(tExt(result.restarted ? 'updates.restarted' : 'updates.atNextStart', {}), 'success');
              })
            }
          >
            {running ? tExt('updates.restartNow', {}) : tExt('updates.applyNext', {})}
          </Button>
        ) : undefined
      }
    >
      {!data ? (
        <p className='text-sm opacity-60'>{tExt('updates.loading', {})}</p>
      ) : (
        <div className='flex flex-col gap-4'>
          {!data.tracking && <Alert color='blue'>{tExt('updates.notTracking', {})}</Alert>}

          <div className='flex flex-wrap items-baseline gap-x-6 gap-y-1'>
            <span className='text-sm font-medium'>
              {pending.length === 0
                ? tExt('updates.upToDate', {})
                : tExt('updates.waiting', { count: String(updates.length), added: String(additions.length) })}
            </span>
            <span className='text-xs opacity-60'>{lastCheck}</span>
          </div>

          {pending.length > 0 && (
            <ul className='flex max-h-64 flex-col divide-y divide-[var(--mantine-color-default-border)] overflow-y-auto'>
              {pending.map((item) => (
                <li key={`${item.kind}-${item.id}`} className='flex items-center gap-3 py-1.5 text-sm'>
                  <a
                    href={workshopUrl(item.id)}
                    target='_blank'
                    rel='noreferrer'
                    className='min-w-0 flex-1 truncate hover:underline'
                  >
                    {item.title ?? item.id}
                  </a>
                  <span className='shrink-0 font-mono text-xs opacity-60'>
                    {item.kind === 'add' ? tExt('updates.new', {}) : `${day(item.installed)} → ${day(item.workshop)}`}
                  </span>
                  {item.kind === 'add' && (
                    <Badge size='xs' variant='light'>
                      {tExt('updates.queued', {})}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canEdit && (
            <div className='grid gap-4 md:grid-cols-2'>
              <div className='flex flex-col gap-2'>
                <Switch
                  label={tExt('updates.auto', {})}
                  description={tExt('updates.autoHint', {})}
                  checked={data.auto_update.enabled}
                  disabled={busy === 'settings'}
                  onChange={(event) => {
                    const enabled = event.currentTarget.checked;
                    run('settings', async () => {
                      await saveAutoUpdate(serverUuid, { ...data.auto_update, enabled });
                    });
                  }}
                />
                <Select
                  label={tExt('updates.interval', {})}
                  className='max-w-56'
                  disabled={!data.auto_update.enabled || busy === 'settings'}
                  value={String(data.auto_update.interval_minutes)}
                  allowDeselect={false}
                  data={INTERVALS.map((minutes) => ({
                    value: String(minutes),
                    label:
                      minutes < 60
                        ? tExt('updates.minutes', { count: String(minutes) })
                        : tExt('updates.hours', { count: String(minutes / 60) }),
                  }))}
                  onChange={(value) =>
                    value &&
                    run('settings', async () => {
                      await saveAutoUpdate(serverUuid, { ...data.auto_update, interval_minutes: Number(value) });
                    })
                  }
                />
              </div>
              <form
                className='flex flex-col gap-2'
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!link.trim()) return;
                  run('add', async () => {
                    const item = await addWorkshopMod(serverUuid, link);
                    setLink('');
                    addToast(tExt('updates.added', { title: item.title }), 'success');
                  });
                }}
              >
                <TextInput
                  label={tExt('updates.addLabel', {})}
                  description={tExt('updates.addHint', {})}
                  placeholder='https://steamcommunity.com/sharedfiles/filedetails/?id=…'
                  value={link}
                  onChange={(event) => setLink(event.currentTarget.value)}
                />
                <div>
                  <Button
                    type='submit'
                    size='xs'
                    variant='default'
                    leftSection={<FontAwesomeIcon icon={faPlus} />}
                    loading={busy === 'add'}
                    disabled={!link.trim()}
                  >
                    {tExt('updates.add', {})}
                  </Button>
                </div>
              </form>
            </div>
          )}

          {data.history.length > 0 && (
            <div>
              <Button
                size='xs'
                variant='subtle'
                color='gray'
                leftSection={<FontAwesomeIcon icon={faClockRotateLeft} />}
                onClick={() => setShowHistory((value) => !value)}
              >
                {tExt(showHistory ? 'updates.hideHistory' : 'updates.showHistory', {
                  count: String(data.history.length),
                })}
              </Button>
              {showHistory && (
                <ul className='mt-2 flex max-h-64 flex-col divide-y divide-[var(--mantine-color-default-border)] overflow-y-auto text-sm'>
                  {data.history.slice(0, 100).map((entry, index) => (
                    <li key={`${entry.at}-${entry.id}-${index}`} className='flex items-center gap-3 py-1.5'>
                      <span className='w-36 shrink-0 font-mono text-xs opacity-60'>
                        {formatDateTime(entry.at * 1000)}
                      </span>
                      <a
                        href={workshopUrl(entry.id)}
                        target='_blank'
                        rel='noreferrer'
                        className='min-w-0 flex-1 truncate hover:underline'
                      >
                        {titles.get(entry.id) ?? titleOf(entry.id) ?? entry.id}
                      </a>
                      <Badge
                        size='xs'
                        variant='light'
                        color={entry.kind === 'failed' ? 'red' : entry.kind === 'added' ? 'blue' : 'gray'}
                      >
                        {tExt(`updates.kind.${entry.kind}` as 'updates.kind.updated', {})}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </TitleCard>
  );
}
