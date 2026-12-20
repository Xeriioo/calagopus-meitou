import { faCircleArrowUp, faCircleCheck } from '@fortawesome/free-solid-svg-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import Markdown from 'react-markdown';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { installVersion, type Overview, queryKey } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  serverUuid: string;
  overview: Overview;
  canInstall: boolean;
}

export default function UpdateCard({ serverUuid, overview, canInstall }: Props) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const target = overview.newer[0] ?? null;
  const offline = overview.state === 'offline';

  const install = async () => {
    if (!target) return;
    try {
      await installVersion(serverUuid, target.tag);
      addToast(tExt('update.started', { version: target.tag }), 'success');
      setConfirming(false);
      window.setTimeout(() => queryClient.invalidateQueries({ queryKey: queryKey(serverUuid) }), 5000);
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    }
  };

  return (
    <TitleCard
      title={tExt('update.title', {})}
      icon={target ? faCircleArrowUp : faCircleCheck}
      rightSection={
        target && canInstall ? (
          <Button size='xs' disabled={!offline} onClick={() => setConfirming(true)}>
            {tExt('update.install', { version: target.tag })}
          </Button>
        ) : undefined
      }
    >
      <div className='flex flex-col gap-3'>
        <div className='flex flex-wrap items-center gap-2 text-sm'>
          <span className='opacity-70'>{tExt('update.installed', {})}</span>
          <Badge variant='light'>{overview.version ?? '—'}</Badge>
          {overview.latest && (
            <>
              <span className='opacity-70'>{tExt('update.latest', {})}</span>
              <Badge variant='light' color={target ? 'yellow' : 'green'}>
                {overview.latest.tag}
              </Badge>
            </>
          )}
          {!target && overview.latest && <span className='text-sm opacity-70'>{tExt('update.upToDate', {})}</span>}
        </div>
        {overview.releases_error && <Alert color='yellow'>{overview.releases_error}</Alert>}
        {!target && overview.latest && (
          <details>
            <summary className='cursor-pointer text-sm'>
              {tExt('update.showNotes', {})} · {overview.latest.tag}
            </summary>
            <div className='max-h-72 overflow-auto py-2 text-sm'>
              <Markdown>{overview.latest.notes}</Markdown>
            </div>
          </details>
        )}
        {target && (
          <>
            <p className='text-sm'>
              {tExt('update.behind', { count: String(overview.newer.length) })}{' '}
              {!offline && <span className='opacity-70'>{tExt('update.stopFirst', {})}</span>}
            </p>
            <p className='text-xs opacity-70'>{tExt('update.clients', {})}</p>
            <Button size='xs' variant='subtle' className='self-start' onClick={() => setExpanded((value) => !value)}>
              {tExt(expanded ? 'update.hideNotes' : 'update.showNotes', {})}
            </Button>
            {expanded && (
              <div className='flex max-h-96 flex-col gap-4 overflow-y-auto rounded-md border border-[var(--mantine-color-default-border)] p-3'>
                {overview.newer.map((release) => (
                  <section key={release.tag}>
                    <div className='mb-1 flex items-baseline gap-2'>
                      <a href={release.url} target='_blank' rel='noreferrer' className='font-semibold hover:underline'>
                        {release.name}
                      </a>
                      {release.published_at && (
                        <span className='text-xs opacity-60'>
                          {new Date(release.published_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <div className='prose-sm max-w-none text-sm [&_li]:ml-4 [&_li]:list-disc [&_p]:my-1'>
                      <Markdown>{release.notes}</Markdown>
                    </div>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <ConfirmationModal
        opened={confirming}
        onClose={() => setConfirming(false)}
        title={tExt('update.confirmTitle', { version: target?.tag ?? '' })}
        confirm={tExt('update.install', { version: target?.tag ?? '' })}
        onConfirmed={install}
      >
        {tExt('update.confirmBody', {})}
      </ConfirmationModal>
    </TitleCard>
  );
}
