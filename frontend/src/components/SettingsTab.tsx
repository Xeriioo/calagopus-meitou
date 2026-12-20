import { faMagnifyingGlass, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import classNames from 'classnames';
import { type ReactNode, useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import getVariables from '@/api/server/startup/getVariables.ts';
import updateVariables from '@/api/server/startup/updateVariables.ts';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { type SettingValue, getSettings, queryKey, saveSettings } from '../api.ts';
import {
  type PlayerMode,
  SETTING_GROUPS,
  STARTUP_FIELDS,
  type SettingField,
  type SettingGroup,
  type StartupField,
} from '../fields.ts';
import { recruitHours } from '../lib/world.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  version: string | null;
  serverUuid: string;
  canEdit: boolean;
  canStartup: boolean;
  onRestartRequired: () => void;
}

type SectionId = 'startup' | SettingGroup['id'];
type Value = boolean | number | string;

const SECTIONS: SectionId[] = ['startup', ...SETTING_GROUPS.map((group) => group.id)];

/**
 * Settings as a list of sections and their fields, each with what it does and its default: the egg's
 * startup variables first, then the world settings file (a field at its default leaves the file).
 */
export default function SettingsTab({ version, serverUuid, canEdit, canStartup, onRestartRequired }: Props) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: queryKey(serverUuid, 'settings'),
    queryFn: () => getSettings(serverUuid),
  });
  const startupQuery = useQuery({
    queryKey: queryKey(serverUuid, 'startup'),
    queryFn: () => getVariables(serverUuid),
  });
  const [section, setSection] = useState<SectionId>('startup');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Record<string, SettingValue>>({});
  const [startupDraft, setStartupDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const groups = SETTING_GROUPS.map((group) => ({
    ...group,
    fields: group.fields.map((field) =>
      field.key === 'barRecruitRespawn' ? { ...field, default: recruitHours(version) } : field,
    ),
  }));

  const label = (field: SettingField) =>
    tExt(`settings.fields.${field.key}.label` as 'settings.fields.serverName.label', {});
  const hint = (field: SettingField) =>
    tExt(`settings.fields.${field.key}.hint` as 'settings.fields.serverName.hint', {});
  const startupLabel = (field: StartupField) =>
    tExt(`settings.startup.${field.env}.label` as 'settings.startup.MOTD.label', {});
  const startupHint = (field: StartupField) =>
    tExt(`settings.startup.${field.env}.hint` as 'settings.startup.MOTD.hint', {});
  const optionText = (field: StartupField, option: string, part: 'label' | 'description') =>
    tExt(
      `settings.startup.${field.env}.options.${option}.${part}` as 'settings.startup.PLAYER_MODE.options.coop.label',
      {},
    );
  const groupLabel = (id: SectionId) => tExt(`settings.groups.${id}`, {});

  const variables = useMemo(
    () => new Map((startupQuery.data ?? []).map((variable) => [variable.envVariable, variable])),
    [startupQuery.data],
  );
  const savedStartup = (field: StartupField) => variables.get(field.env)?.value ?? field.default;
  const startupValue = (field: StartupField) => startupDraft[field.env] ?? savedStartup(field);
  const setStartup = (field: StartupField, value: string) =>
    setStartupDraft((previous) => {
      const next = { ...previous };
      if (value === savedStartup(field)) delete next[field.env];
      else next[field.env] = value;
      return next;
    });

  const stored = settingsQuery.data?.settings ?? {};
  const current = (field: SettingField): Value => {
    if (field.key in draft) return draft[field.key] ?? field.default;
    const value = stored[field.key];
    return typeof value === typeof field.default ? (value as Value) : field.default;
  };
  const set = (field: SettingField, value: Value) =>
    setDraft((previous) => ({ ...previous, [field.key]: value === field.default ? null : value }));
  const changes = Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => (value ?? null) !== (stored[key] ?? null)),
  );
  const changeCount = Object.keys(changes).length + Object.keys(startupDraft).length;

  const modeField = STARTUP_FIELDS[0];
  const savedMode = savedStartup(modeField) as PlayerMode;
  const mode = startupValue(modeField) as PlayerMode;
  const modeName = (value: PlayerMode) => tExt(`settings.modes.${value}`, {});

  const isChanged = (field: SettingField) => field.key in changes;
  const isCustom = (field: SettingField) => current(field) !== field.default;
  const countIn = (id: SectionId) =>
    id === 'startup'
      ? STARTUP_FIELDS.filter((field) => startupValue(field) !== field.default).length
      : (groups.find((group) => group.id === id)?.fields.filter(isCustom).length ?? 0);

  const save = async () => {
    setSaving(true);
    try {
      if (Object.keys(changes).length > 0) {
        await saveSettings(serverUuid, changes);
        onRestartRequired();
        await queryClient.invalidateQueries({ queryKey: queryKey(serverUuid, 'settings') });
        setDraft({});
      }
      if (Object.keys(startupDraft).length > 0) {
        await updateVariables(
          serverUuid,
          Object.entries(startupDraft).map(([envVariable, value]) => ({ envVariable, value })),
        );
      }
      addToast(tExt('settings.saved', {}), 'success');
      if (Object.keys(startupDraft).length) {
        onRestartRequired();
        await queryClient.invalidateQueries({ queryKey: queryKey(serverUuid, 'startup') });
        setStartupDraft({});
      }
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (settingsQuery.isError) return <Alert color='red'>{httpErrorToHuman(settingsQuery.error)}</Alert>;
  if (!settingsQuery.data) {
    return (
      <div className='flex justify-center p-10'>
        <Spinner />
      </div>
    );
  }

  const shown = (value: Value) => {
    if (typeof value === 'boolean') return value ? tExt('settings.on', {}) : tExt('settings.off', {});
    return value === '' ? tExt('settings.empty', {}) : String(value);
  };

  const worldControl = (field: SettingField) => {
    const value = current(field);
    switch (field.kind.type) {
      case 'switch':
        return (
          <Switch
            checked={value === true}
            disabled={!canEdit || saving}
            onChange={(event) => set(field, event.currentTarget.checked)}
          />
        );
      case 'text':
        return (
          <TextInput
            className='w-full'
            maxLength={field.kind.max}
            value={String(value)}
            disabled={!canEdit || saving}
            onChange={(event) => set(field, event.currentTarget.value || field.default)}
          />
        );
      default:
        return (
          <NumberInput
            className='w-full'
            min={field.kind.min}
            max={field.kind.max}
            step={field.kind.type === 'number' ? field.kind.step : 1}
            decimalScale={field.kind.type === 'number' ? 2 : 0}
            value={Number(value)}
            disabled={!canEdit || saving}
            onChange={(next) => set(field, typeof next === 'number' ? next : field.default)}
          />
        );
    }
  };

  const startupControl = (field: StartupField) => {
    const value = startupValue(field);
    const disabled = saving || !canStartup || !startupQuery.data;
    switch (field.kind.type) {
      case 'toggle':
        return (
          <Switch
            checked={value === '1'}
            disabled={disabled}
            onChange={(event) => setStartup(field, event.currentTarget.checked ? '1' : '0')}
          />
        );
      case 'integer':
        return (
          <NumberInput
            className='w-full'
            min={field.kind.min}
            max={field.kind.max}
            decimalScale={0}
            value={Number(value)}
            disabled={disabled}
            onChange={(next) => setStartup(field, typeof next === 'number' ? String(next) : field.default)}
          />
        );
      case 'text':
        return (
          <TextInput
            className='w-full'
            maxLength={field.kind.max}
            value={value}
            disabled={disabled}
            onChange={(event) => setStartup(field, event.currentTarget.value)}
          />
        );
      default:
        return null;
    }
  };

  const choice = (field: StartupField) => {
    if (field.kind.type !== 'choice') return null;
    const value = startupValue(field);
    const disabled = saving || !canStartup || !startupQuery.data;
    return (
      <div className='grid gap-2 sm:grid-cols-2 lg:grid-cols-3' role='radiogroup' aria-label={startupLabel(field)}>
        {field.kind.options.map((option) => {
          const selected = option === value;
          return (
            <button
              key={option}
              type='button'
              role='radio'
              aria-checked={selected}
              disabled={disabled}
              onClick={() => setStartup(field, option)}
              className={classNames(
                'flex flex-col gap-1 rounded-md border p-3 text-left transition-colors disabled:cursor-not-allowed',
                selected
                  ? 'border-(--mantine-primary-color-filled) bg-(--mantine-primary-color-light)'
                  : 'border-(--mantine-color-default-border) hover:bg-(--mantine-color-default-hover)',
              )}
            >
              <span className='flex items-center gap-2 text-sm font-semibold'>
                <span
                  className={classNames(
                    'size-3.5 shrink-0 rounded-full border-2',
                    selected
                      ? 'border-(--mantine-primary-color-filled) bg-(--mantine-primary-color-filled) shadow-[inset_0_0_0_2px_var(--mantine-color-body)]'
                      : 'border-(--mantine-color-dimmed)',
                  )}
                />
                {optionText(field, option, 'label')}
                {option === field.default && (
                  <span className='text-xs font-normal opacity-60'>{tExt('settings.defaultChoice', {})}</span>
                )}
              </span>
              <span className='text-xs leading-relaxed opacity-70'>{optionText(field, option, 'description')}</span>
            </button>
          );
        })}
      </div>
    );
  };

  const row = (key: string, title: string, description: string, meta: ReactNode, control: ReactNode, wide = false) => (
    <div
      key={key}
      className={classNames(
        'flex flex-col gap-3 border-b border-(--mantine-color-default-border) py-4 last:border-b-0',
        !wide && 'sm:flex-row sm:items-center sm:justify-between sm:gap-6',
      )}
    >
      <div className='min-w-0 flex-1'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-sm font-medium'>{title}</span>
          {meta}
        </div>
        <p className='mt-1 text-xs leading-relaxed opacity-70'>{description}</p>
      </div>
      <div className={classNames('shrink-0', !wide && 'sm:flex sm:w-56 sm:justify-end')}>{control}</div>
    </div>
  );

  const worldRow = (field: SettingField) =>
    row(
      field.key,
      label(field),
      hint(field),
      <>
        {field.mode && (
          <Badge size='xs' variant='light' color={field.mode === mode ? 'blue' : 'gray'}>
            {tExt('settings.onlyMode', { mode: modeName(field.mode) })}
          </Badge>
        )}
        {isChanged(field) && (
          <Badge size='xs' variant='light' color='yellow'>
            {tExt('settings.modified', {})}
          </Badge>
        )}
        <span className='text-xs opacity-50'>{tExt('settings.default', { value: shown(field.default) })}</span>
      </>,
      worldControl(field),
    );

  const startupRow = (field: StartupField) =>
    row(
      field.env,
      startupLabel(field),
      startupHint(field),
      <>
        {field.env in startupDraft && (
          <Badge size='xs' variant='light' color='yellow'>
            {tExt('settings.modified', {})}
          </Badge>
        )}
        {field.kind.type !== 'choice' && (
          <span className='text-xs opacity-50'>
            {tExt('settings.default', {
              value: field.kind.type === 'toggle' ? shown(field.default === '1') : shown(field.default),
            })}
          </span>
        )}
      </>,
      field.kind.type === 'choice' ? choice(field) : startupControl(field),
      field.kind.type === 'choice',
    );

  const startupNotices = (
    <>
      {startupQuery.isError && (
        <Alert color='red'>{tExt('settings.startupMissing', { error: httpErrorToHuman(startupQuery.error) })}</Alert>
      )}
      {startupQuery.data && !canStartup && <Alert color='gray'>{tExt('settings.startupReadOnly', {})}</Alert>}
      {mode !== savedMode && (
        <Alert
          color='yellow'
          icon={<FontAwesomeIcon icon={faTriangleExclamation} />}
          title={tExt('settings.modeChange.title', {})}
        >
          {tExt('settings.modeChange.description', { mode: modeName(mode) })}
        </Alert>
      )}
    </>
  );

  const sectionBody = (id: SectionId) => {
    if (id === 'startup') {
      return (
        <>
          {startupNotices}
          <div>{STARTUP_FIELDS.map(startupRow)}</div>
        </>
      );
    }
    const group = groups.find((candidate) => candidate.id === id);
    if (!group) return null;
    return (
      <>
        {id === 'coop' && mode !== 'coop' && <Alert color='gray'>{tExt('settings.modeNotActive', {})}</Alert>}
        <div>{group.fields.map(worldRow)}</div>
      </>
    );
  };

  const query = search.trim().toLowerCase();
  const matches = (...texts: string[]) => texts.some((text) => text.toLowerCase().includes(query));
  const results = query
    ? [
        ...STARTUP_FIELDS.filter((field) => matches(startupLabel(field), startupHint(field), field.env)).map(
          (field) => ({
            section: 'startup' as SectionId,
            node: startupRow(field),
          }),
        ),
        ...groups.flatMap((group) =>
          group.fields
            .filter((field) => matches(label(field), hint(field), field.key))
            .map((field) => ({ section: group.id as SectionId, node: worldRow(field) })),
        ),
      ]
    : [];

  return (
    <div className='flex flex-col gap-4'>
      <div className='grid gap-4 md:grid-cols-[14rem_minmax(0,1fr)]'>
        <nav className='flex flex-col gap-3'>
          <TextInput
            placeholder={tExt('settings.search', {})}
            leftSection={<FontAwesomeIcon icon={faMagnifyingGlass} className='opacity-60' />}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          <div className='flex gap-1 overflow-x-auto md:flex-col'>
            {SECTIONS.map((id) => {
              const count = countIn(id);
              const active = !query && id === section;
              return (
                <button
                  key={id}
                  type='button'
                  onClick={() => {
                    setSection(id);
                    setSearch('');
                  }}
                  className={classNames(
                    'flex shrink-0 items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors',
                    active
                      ? 'bg-(--mantine-primary-color-light) font-medium text-(--mantine-primary-color-light-color)'
                      : 'hover:bg-(--mantine-color-default-hover)',
                  )}
                >
                  <span className='truncate'>{groupLabel(id)}</span>
                  {count > 0 && <span className='text-xs tabular-nums opacity-60'>{count}</span>}
                </button>
              );
            })}
          </div>
        </nav>

        <Card className='flex flex-col gap-3'>
          {query ? (
            results.length === 0 ? (
              <p className='py-8 text-center text-sm opacity-60'>
                {tExt('settings.noResults', { query: search.trim() })}
              </p>
            ) : (
              <div>
                {results.map((result) => (
                  <div key={`${result.section}-${String(result.node?.key)}`}>
                    <p className='pt-3 text-xs font-medium uppercase tracking-wide opacity-50'>
                      {groupLabel(result.section)}
                    </p>
                    {result.node}
                  </div>
                ))}
              </div>
            )
          ) : (
            <>
              <div>
                <h3 className='text-base font-semibold'>{groupLabel(section)}</h3>
                <p className='mt-1 text-sm opacity-70'>
                  {tExt(`settings.groupHints.${section}`, {})}
                  {section !== 'startup' && <> {tExt('settings.hint', {})}</>}
                </p>
              </div>
              {sectionBody(section)}
            </>
          )}
        </Card>
      </div>

      {changeCount > 0 && (
        <div className='sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--mantine-color-default-border) bg-(--mantine-color-body) px-4 py-3 shadow-lg'>
          <span className='text-sm'>{tExt('settings.unsaved', { count: changeCount })}</span>
          <div className='flex gap-2'>
            <Button
              variant='default'
              onClick={() => {
                setDraft({});
                setStartupDraft({});
              }}
            >
              {tExt('common.cancel', {})}
            </Button>
            <Button loading={saving} onClick={save}>
              {tExt('common.save', {})}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
