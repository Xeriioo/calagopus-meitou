import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { type SettingValue, getSettings, queryKey, saveSettings } from '../api.ts';
import { SETTING_GROUPS, type SettingField } from '../fields.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  serverUuid: string;
  canEdit: boolean;
  onRestartRequired: () => void;
}

/** The world settings file, grouped; a field left at its default is removed from the file. */
export default function SettingsTab({ serverUuid, canEdit, onRestartRequired }: Props) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: queryKey(serverUuid, 'settings'), queryFn: () => getSettings(serverUuid) });
  const [draft, setDraft] = useState<Record<string, SettingValue>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => setDraft({}), [query.data]);

  if (query.isError) return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  if (!query.data) {
    return (
      <div className='flex justify-center p-10'>
        <Spinner />
      </div>
    );
  }

  const stored = query.data.settings;
  const current = (field: SettingField): boolean | number | string => {
    if (field.key in draft) return draft[field.key] ?? field.default;
    const value = stored[field.key];
    return typeof value === typeof field.default ? (value as boolean | number | string) : field.default;
  };
  const set = (field: SettingField, value: boolean | number | string) =>
    setDraft((previous) => ({ ...previous, [field.key]: value === field.default ? null : value }));
  const changes = Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => (value ?? null) !== (stored[key] ?? null)),
  );
  const dirty = Object.keys(changes).length > 0;

  const save = async () => {
    setSaving(true);
    try {
      const result = await saveSettings(serverUuid, changes);
      addToast(tExt('settings.saved', {}), 'success');
      if (result.restart_required) onRestartRequired();
      await queryClient.invalidateQueries({ queryKey: queryKey(serverUuid, 'settings') });
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  const input = (field: SettingField) => {
    const label = tExt(`settings.fields.${field.key}.label` as 'settings.fields.serverName.label', {});
    const description = tExt(`settings.fields.${field.key}.hint` as 'settings.fields.serverName.hint', {});
    const value = current(field);
    switch (field.kind.type) {
      case 'switch':
        return (
          <Switch
            label={label}
            description={description}
            checked={value === true}
            disabled={!canEdit}
            onChange={(event) => set(field, event.currentTarget.checked)}
          />
        );
      case 'text':
        return (
          <TextInput
            label={label}
            description={description}
            maxLength={field.kind.max}
            value={String(value)}
            disabled={!canEdit}
            onChange={(event) => set(field, event.currentTarget.value || field.default)}
          />
        );
      default:
        return (
          <NumberInput
            label={label}
            description={description}
            min={field.kind.min}
            max={field.kind.max}
            step={field.kind.type === 'number' ? field.kind.step : 1}
            decimalScale={field.kind.type === 'number' ? 2 : 0}
            value={Number(value)}
            disabled={!canEdit}
            onChange={(next) => set(field, typeof next === 'number' ? next : field.default)}
          />
        );
    }
  };

  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-sm opacity-70'>{tExt('settings.hint', {})}</p>
        {canEdit && (
          <div className='flex gap-2'>
            {dirty && (
              <Button variant='default' onClick={() => setDraft({})}>
                {tExt('common.cancel', {})}
              </Button>
            )}
            <Button disabled={!dirty} loading={saving} onClick={save}>
              {tExt('common.save', {})}
            </Button>
          </div>
        )}
      </div>
      <div className='grid gap-4 lg:grid-cols-2'>
        {SETTING_GROUPS.map((group) => (
          <TitleCard key={group.id} title={tExt(`settings.groups.${group.id}`, {})}>
            <div className='flex flex-col gap-4'>
              {group.fields.map((field) => (
                <div key={field.key}>{input(field)}</div>
              ))}
            </div>
          </TitleCard>
        ))}
      </div>
    </div>
  );
}
