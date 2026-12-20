import { faPlus, faSliders, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { type ModSettingsEntry, getModSettings, queryKey, saveModSettings } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

type LuaType = 'b' | 'n' | 's';
const luaType = (value: string): LuaType => (value.startsWith('b:') ? 'b' : value.startsWith('n:') ? 'n' : 's');

interface Row {
  key: string;
  value: string;
}

/** The values the server keeps for its code and KenshiLua mods (meitou.user.json, modSettings). */
export default function ModSettingsCard({ serverUuid, canEdit }: { serverUuid: string; canEdit: boolean }) {
  const { t: tExt } = useExtTranslations();
  const queryClient = useQueryClient();
  const key = queryKey(serverUuid, 'mods', 'settings');
  const query = useQuery({ queryKey: key, queryFn: () => getModSettings(serverUuid) });
  const [open, setOpen] = useState<string | null>(null);

  const data = query.data;
  return (
    <TitleCard title={tExt('modSettings.title', {})} icon={<FontAwesomeIcon icon={faSliders} />}>
      {query.isError ? (
        <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>
      ) : !data ? (
        <p className='text-sm opacity-60'>{tExt('updates.loading', {})}</p>
      ) : (
        <div className='flex flex-col gap-3'>
          <p className='max-w-[75ch] text-sm opacity-70'>{tExt('modSettings.hint', {})}</p>
          {!data.inventory_detailed && <Alert color='yellow'>{tExt('modSettings.reinstall', {})}</Alert>}
          {canEdit && !data.editable && <Alert color='blue'>{tExt('modSettings.stopFirst', {})}</Alert>}
          {data.mods.length === 0 ? (
            <p className='text-sm opacity-70'>{tExt('modSettings.none', {})}</p>
          ) : (
            <ul className='flex flex-col divide-y divide-[var(--mantine-color-default-border)]'>
              {data.mods.map((mod) => (
                <li key={mod.id} className='py-2'>
                  <button
                    type='button'
                    className='flex w-full items-center gap-2 text-left'
                    onClick={() => setOpen(open === mod.id ? null : mod.id)}
                  >
                    <span className='min-w-0 flex-1 truncate font-medium'>
                      {mod.title ?? mod.entry?.replace(/\.mod$/, '') ?? mod.id}
                    </span>
                    <Badge size='xs' variant='light' color={mod.kind === 'lua' ? 'grape' : 'blue'}>
                      {tExt(`modSettings.kinds.${mod.kind}`, {})}
                    </Badge>
                    {!mod.enabled && (
                      <Badge size='xs' variant='outline' color='gray'>
                        {tExt(mod.entry ? 'modSettings.disabled' : 'modSettings.unknown', {})}
                      </Badge>
                    )}
                    <span className='text-xs opacity-60'>
                      {tExt('modSettings.count', { count: String(Object.keys(mod.values).length) })}
                    </span>
                  </button>
                  {open === mod.id && (
                    <ModEditor
                      key={JSON.stringify(mod.values)}
                      serverUuid={serverUuid}
                      mod={mod}
                      editable={canEdit && data.editable}
                      onSaved={() => queryClient.invalidateQueries({ queryKey: key })}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </TitleCard>
  );
}

function ModEditor({
  serverUuid,
  mod,
  editable,
  onSaved,
}: {
  serverUuid: string;
  mod: ModSettingsEntry;
  editable: boolean;
  onSaved: () => void;
}) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const lua = mod.kind === 'lua';
  const [rows, setRows] = useState<Row[]>(() => Object.entries(mod.values).map(([key, value]) => ({ key, value })));
  const [busy, setBusy] = useState(false);
  const original = JSON.stringify(Object.entries(mod.values));
  const current = JSON.stringify(rows.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value]));
  const dirty = original !== current;

  const update = (index: number, change: Partial<Row>) =>
    setRows((list) => list.map((row, i) => (i === index ? { ...row, ...change } : row)));

  const save = async () => {
    const entries = rows.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value]);
    const values = Object.fromEntries(entries);
    if (entries.length !== Object.keys(values).length || rows.some((row) => !row.key.trim() && row.value)) {
      addToast(tExt('tools.invalidKeys', {}), 'error');
      return;
    }
    setBusy(true);
    try {
      await saveModSettings(serverUuid, mod.id, values);
      addToast(tExt('modSettings.saved', {}), 'success');
      onSaved();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className='mt-3 flex flex-col gap-2 pl-2'>
      <p className='font-mono text-xs opacity-50'>{mod.id}</p>
      {mod.presets.length > 0 && (
        <p className='text-xs opacity-60'>{tExt('modSettings.presets', { names: mod.presets.join(', ') })}</p>
      )}
      {rows.length === 0 && <p className='text-sm opacity-60'>{tExt('modSettings.defaults', {})}</p>}
      {rows.map((row, index) => (
        <div key={index} className='flex flex-wrap items-center gap-2'>
          <TextInput
            className='w-56'
            size='xs'
            placeholder={tExt('modSettings.key', {})}
            disabled={!editable}
            value={row.key}
            onChange={(event) => update(index, { key: event.currentTarget.value })}
          />
          {lua ? (
            <LuaValue value={row.value} disabled={!editable} onChange={(value) => update(index, { value })} />
          ) : (
            <TextInput
              className='min-w-48 flex-1'
              size='xs'
              placeholder={tExt('modSettings.value', {})}
              disabled={!editable}
              value={row.value}
              onChange={(event) => update(index, { value: event.currentTarget.value })}
            />
          )}
          {editable && (
            <ActionIcon
              variant='subtle'
              color='red'
              aria-label={tExt('modSettings.remove', {})}
              onClick={() => setRows((list) => list.filter((_, i) => i !== index))}
            >
              <FontAwesomeIcon icon={faXmark} />
            </ActionIcon>
          )}
        </div>
      ))}
      <p className='text-xs opacity-50'>{tExt(lua ? 'modSettings.luaHint' : 'modSettings.codeHint', {})}</p>
      {editable && (
        <div className='flex gap-2'>
          <Button
            size='xs'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faPlus} />}
            onClick={() => setRows((list) => [...list, { key: '', value: lua ? 's:' : '' }])}
          >
            {tExt('modSettings.add', {})}
          </Button>
          <Button size='xs' disabled={!dirty} loading={busy} onClick={save}>
            {tExt('common.save', {})}
          </Button>
          {rows.length > 0 && (
            <Button size='xs' variant='subtle' color='gray' onClick={() => setRows([])}>
              {tExt('modSettings.reset', {})}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** A KenshiLua value: `b:true`, `n:1.5` or `s:text`. */
function LuaValue({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t: tExt } = useExtTranslations();
  const type = luaType(value);
  const raw = value.slice(2);
  return (
    <div className='flex min-w-48 flex-1 items-center gap-2'>
      <Select
        className='w-28'
        size='xs'
        allowDeselect={false}
        disabled={disabled}
        value={type}
        data={(['b', 'n', 's'] as const).map((option) => ({
          value: option,
          label: tExt(`modSettings.luaTypes.${option}`, {}),
        }))}
        onChange={(next) => {
          if (!next || next === type) return;
          onChange(next === 'b' ? 'b:false' : next === 'n' ? 'n:0' : `s:${raw}`);
        }}
      />
      {type === 'b' ? (
        <Switch
          disabled={disabled}
          checked={raw === 'true'}
          onChange={(event) => onChange(`b:${event.currentTarget.checked}`)}
        />
      ) : (
        <TextInput
          className='flex-1'
          size='xs'
          disabled={disabled}
          inputMode={type === 'n' ? 'decimal' : undefined}
          value={raw}
          onChange={(event) => onChange(`${type}:${event.currentTarget.value}`)}
        />
      )}
    </div>
  );
}
