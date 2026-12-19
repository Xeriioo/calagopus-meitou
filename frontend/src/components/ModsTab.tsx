import { faArrowDown, faArrowUp, faCopy, faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { type InstalledMod, getModUpdates, getMods, queryKey, saveMods } from '../api.ts';
import { useExtTranslations } from '../translations.ts';
import ModSettingsCard from './ModSettingsCard.tsx';
import ModUpdatesCard from './ModUpdatesCard.tsx';
import ShareCard from './ShareCard.tsx';

const workshopUrl = (id: string) => `https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`;

interface Props {
  serverUuid: string;
  canEdit: boolean;
  canRestart: boolean;
  running: boolean;
  onRestartRequired: () => void;
}

export default function ModsTab({ serverUuid, canEdit, canRestart, running, onRestartRequired }: Props) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: queryKey(serverUuid, 'mods'), queryFn: () => getMods(serverUuid) });
  // same query as the updates card: tells which enabled mods wait for a Workshop update
  const updates = useQuery({
    queryKey: queryKey(serverUuid, 'mods', 'updates'),
    queryFn: () => getModUpdates(serverUuid),
    refetchInterval: 60_000,
  });
  const waiting = useMemo(
    () => new Set((updates.data?.pending ?? []).filter((item) => item.kind === 'update').map((item) => item.id)),
    [updates.data],
  );
  const [order, setOrder] = useState<string[] | null>(null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (query.data?.enabled) setOrder(query.data.enabled);
  }, [query.data]);

  const byEntry = useMemo(() => {
    const map = new Map<string, InstalledMod>();
    for (const mod of query.data?.installed ?? []) if (!map.has(mod.entry)) map.set(mod.entry, mod);
    return map;
  }, [query.data]);

  if (query.isError) return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  if (!query.data) {
    return (
      <div className='flex justify-center p-10'>
        <Spinner />
      </div>
    );
  }
  if (!query.data.inventory_found || query.data.enabled === null || order === null) {
    return <Alert color='blue'>{tExt('mods.notReady', {})}</Alert>;
  }

  const enabled = order;
  const dirty = enabled.join('\n') !== query.data.enabled.join('\n');
  const needle = search.trim().toLowerCase();
  const matches = (mod: InstalledMod) =>
    !needle ||
    mod.entry.toLowerCase().includes(needle) ||
    (mod.workshop?.title ?? mod.title ?? '').toLowerCase().includes(needle);
  const available = [...byEntry.values()].filter((mod) => !enabled.includes(mod.entry) && matches(mod));
  const missing = enabled.filter((entry) => !byEntry.has(entry));
  const titleOf = (id: string) => {
    for (const mod of byEntry.values())
      if (mod.workshop_id === id) return mod.workshop?.title ?? mod.title ?? mod.entry;
    return undefined;
  };

  const move = (index: number, by: number) =>
    setOrder((current) => {
      if (!current) return current;
      const next = [...current];
      const target = index + by;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const save = async () => {
    setSaving(true);
    try {
      const result = await saveMods(serverUuid, enabled);
      addToast(tExt('mods.saved', {}), 'success');
      if (result.restart_required) onRestartRequired();
      await queryClient.invalidateQueries({ queryKey: queryKey(serverUuid, 'mods') });
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  const copyList = async () => {
    const lines = enabled.map((entry, index) => {
      const mod = byEntry.get(entry);
      const id = mod?.workshop_id;
      return `${index + 1}. ${mod?.workshop?.title ?? mod?.title ?? entry}${id ? ` ${workshopUrl(id)}` : ''}`;
    });
    await navigator.clipboard.writeText(lines.join('\n'));
    addToast(tExt('mods.copied', {}), 'success');
  };

  const label = (entry: string) => {
    const mod = byEntry.get(entry);
    const title = mod?.workshop?.title ?? mod?.title;
    return (
      <div className='min-w-0'>
        <div className='truncate font-medium'>{title ?? entry.replace(/\.mod$/, '')}</div>
        <div className='flex items-center gap-1.5 truncate text-xs opacity-60'>
          <span className='truncate'>{entry}</span>
          {mod?.workshop_id && (
            <a
              href={workshopUrl(mod.workshop_id)}
              target='_blank'
              rel='noreferrer'
              className='shrink-0 hover:underline'
            >
              Workshop
            </a>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className='flex flex-col gap-4'>
      <Alert color='gray'>{tExt('mods.parity', {})}</Alert>
      {query.data.workshop_error && <Alert color='yellow'>{query.data.workshop_error}</Alert>}
      {missing.length > 0 && (
        <Alert color='red' title={tExt('mods.missingTitle', {})}>
          {tExt('mods.missing', { mods: missing.join(', ') })}
        </Alert>
      )}

      <ModUpdatesCard
        serverUuid={serverUuid}
        canEdit={canEdit}
        canRestart={canRestart}
        running={running}
        titleOf={titleOf}
      />

      <div className='grid gap-4 xl:grid-cols-2'>
        <TitleCard
          title={tExt('mods.enabled', { count: String(enabled.length) })}
          rightSection={
            <div className='flex gap-2'>
              <Button size='xs' variant='default' leftSection={<FontAwesomeIcon icon={faCopy} />} onClick={copyList}>
                {tExt('mods.copy', {})}
              </Button>
              {canEdit && (
                <>
                  {dirty && (
                    <Button size='xs' variant='default' onClick={() => setOrder(query.data?.enabled ?? [])}>
                      {tExt('common.cancel', {})}
                    </Button>
                  )}
                  <Button size='xs' disabled={!dirty} loading={saving} onClick={save}>
                    {tExt('common.save', {})}
                  </Button>
                </>
              )}
            </div>
          }
        >
          <ol className='flex max-h-[36rem] flex-col divide-y divide-[var(--mantine-color-default-border)] overflow-y-auto'>
            {enabled.map((entry, index) => {
              const mod = byEntry.get(entry);
              const stale = !!mod?.workshop_id && waiting.has(mod.workshop_id);
              return (
                <li key={entry} className='flex items-center gap-2 py-1.5'>
                  <span className='w-8 shrink-0 text-right font-mono text-xs opacity-50'>{index + 1}</span>
                  <div className='min-w-0 flex-1'>{label(entry)}</div>
                  {!mod && <Badge color='red'>{tExt('mods.notInstalled', {})}</Badge>}
                  {stale && (
                    <Badge size='xs' variant='light' color='blue'>
                      {tExt('mods.update', {})}
                    </Badge>
                  )}
                  {canEdit && (
                    <div className='flex shrink-0 gap-0.5'>
                      <ActionIcon variant='subtle' color='gray' disabled={index === 0} onClick={() => move(index, -1)}>
                        <FontAwesomeIcon icon={faArrowUp} />
                      </ActionIcon>
                      <ActionIcon
                        variant='subtle'
                        color='gray'
                        disabled={index === enabled.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <FontAwesomeIcon icon={faArrowDown} />
                      </ActionIcon>
                      <ActionIcon
                        variant='subtle'
                        color='red'
                        onClick={() => setOrder((current) => current?.filter((item) => item !== entry) ?? null)}
                      >
                        <FontAwesomeIcon icon={faXmark} />
                      </ActionIcon>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </TitleCard>

        <TitleCard title={tExt('mods.available', { count: String(available.length) })}>
          <TextInput
            className='mb-2'
            placeholder={tExt('mods.search', {})}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          {available.length === 0 ? (
            <p className='text-sm opacity-70'>{tExt('mods.noneAvailable', {})}</p>
          ) : (
            <ul className='flex max-h-[33rem] flex-col divide-y divide-[var(--mantine-color-default-border)] overflow-y-auto'>
              {available.map((mod) => (
                <li key={mod.entry} className='flex items-center gap-2 py-1.5'>
                  <div className='min-w-0 flex-1'>{label(mod.entry)}</div>
                  <Badge size='xs' variant='light' color='gray'>
                    {tExt(`mods.source.${mod.source}`, {})}
                  </Badge>
                  {canEdit && (
                    <ActionIcon
                      variant='subtle'
                      onClick={() => setOrder((current) => (current ? [...current, mod.entry] : current))}
                      aria-label={tExt('mods.add', {})}
                    >
                      <FontAwesomeIcon icon={faPlus} />
                    </ActionIcon>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className='mt-3 text-xs opacity-60'>{tExt('mods.newMods', {})}</p>
        </TitleCard>
      </div>

      <ModSettingsCard serverUuid={serverUuid} canEdit={canEdit} />

      <ShareCard serverUuid={serverUuid} canEdit={canEdit} />
    </div>
  );
}
