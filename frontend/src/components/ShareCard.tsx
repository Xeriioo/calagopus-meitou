import { faArrowsRotate, faCopy, faLink } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { getShare, queryKey, saveShare } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  serverUuid: string;
  canEdit: boolean;
}

// the public mod list players open without a panel account
export default function ShareCard({ serverUuid, canEdit }: Props) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const key = queryKey(serverUuid, 'share');
  const query = useQuery({ queryKey: key, queryFn: () => getShare(serverUuid) });
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (query.data) setAddress(query.data.address);
  }, [query.data]);

  if (query.isError) return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  const data = query.data;
  const url = data?.path ? `${window.location.origin}${data.path}` : null;

  const save = async (payload: { enabled: boolean; regenerate?: boolean; address: string }) => {
    setBusy(true);
    try {
      queryClient.setQueryData(key, await saveShare(serverUuid, payload));
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <TitleCard title={tExt('share.title', {})} icon={<FontAwesomeIcon icon={faLink} />}>
      {!data ? (
        <p className='text-sm opacity-60'>{tExt('updates.loading', {})}</p>
      ) : (
        <div className='flex flex-col gap-4'>
          <p className='max-w-[70ch] text-sm opacity-70'>{tExt('share.hint', {})}</p>
          <Switch
            label={tExt('share.enabled', {})}
            checked={data.enabled}
            disabled={!canEdit || busy}
            onChange={(event) => save({ enabled: event.currentTarget.checked, address: data.address })}
          />
          {url && (
            <div className='flex flex-wrap items-end gap-2'>
              <TextInput className='min-w-0 flex-1' label={tExt('share.link', {})} value={url} readOnly />
              <Button
                variant='default'
                leftSection={<FontAwesomeIcon icon={faCopy} />}
                onClick={async () => {
                  await navigator.clipboard.writeText(url);
                  addToast(tExt('share.copied', {}), 'success');
                }}
              >
                {tExt('share.copy', {})}
              </Button>
              <Button
                variant='default'
                onClick={() => {
                  window.open(url, '_blank', 'noopener,noreferrer');
                }}
              >
                {tExt('share.open', {})}
              </Button>
              {canEdit && (
                <Button
                  variant='subtle'
                  color='gray'
                  leftSection={<FontAwesomeIcon icon={faArrowsRotate} />}
                  loading={busy}
                  onClick={() => save({ enabled: true, regenerate: true, address: data.address })}
                >
                  {tExt('share.renew', {})}
                </Button>
              )}
            </div>
          )}
          {data.enabled && canEdit && (
            <form
              className='flex flex-wrap items-end gap-2'
              onSubmit={(event) => {
                event.preventDefault();
                save({ enabled: true, address });
              }}
            >
              <TextInput
                className='max-w-80 flex-1'
                label={tExt('share.address', {})}
                description={tExt('share.addressHint', { address: data.default_address ?? '—' })}
                placeholder={data.default_address ?? ''}
                value={address}
                onChange={(event) => setAddress(event.currentTarget.value)}
              />
              <Button type='submit' variant='default' disabled={address === data.address} loading={busy}>
                {tExt('common.save', {})}
              </Button>
            </form>
          )}
        </div>
      )}
    </TitleCard>
  );
}
