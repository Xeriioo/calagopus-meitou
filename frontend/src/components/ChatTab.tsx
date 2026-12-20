import { faPaperPlane } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import type { Runner } from '../lib/useAction.ts';
import { getChat, queryKey } from '../api.ts';
import { matches } from '../lib/world.ts';
import { useExtTranslations } from '../translations.ts';

const CHANNEL_COLORS: Record<string, string> = { Global: 'blue', Faction: 'green', Local: 'gray' };

export default function ChatTab({
  serverUuid,
  canAnnounce,
  act,
}: {
  serverUuid: string;
  canAnnounce: boolean;
  act: Runner;
}) {
  const { t: tExt } = useExtTranslations();
  const [channel, setChannel] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const query = useQuery({
    queryKey: queryKey(serverUuid, 'chat'),
    queryFn: () => getChat(serverUuid),
    refetchInterval: 3000,
  });

  const lines = (query.data ?? []).filter(
    (line) => (!channel || line.channel === channel) && matches(search, line.sender, line.text),
  );
  const send = async () => {
    if (sending || !text.trim()) return;
    setSending(true);
    if (await act({ action: 'say', text }, tExt('chat.sent', {}))) setText('');
    setSending(false);
  };

  return (
    <div className='flex flex-col gap-4'>
      {canAnnounce && (
        <form
          className='flex gap-2'
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <TextInput
            className='flex-1'
            placeholder={tExt('chat.placeholder', {})}
            disabled={sending}
            maxLength={300}
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
          />
          <Button
            type='submit'
            disabled={!text.trim()}
            loading={sending}
            leftSection={<FontAwesomeIcon icon={faPaperPlane} />}
          >
            {tExt('chat.announce', {})}
          </Button>
        </form>
      )}
      {query.isError && <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>}
      <TitleCard title={tExt('chat.title', {})}>
        <div className='mb-3 flex flex-wrap gap-2'>
          <TextInput
            className='grow'
            placeholder={tExt('tools.chatSearch', {})}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          <Select
            clearable
            placeholder={tExt('tools.channels', {})}
            value={channel}
            onChange={setChannel}
            data={[...new Set((query.data ?? []).map((line) => line.channel))]}
          />
        </div>
        {lines.length === 0 ? (
          <p className='text-sm opacity-70'>{tExt(search || channel ? 'tools.noResults' : 'chat.empty', {})}</p>
        ) : (
          <ol className='flex max-h-[32rem] flex-col gap-1.5 overflow-y-auto text-sm'>
            {lines.map((line, index) => (
              <li key={`${line.time}-${index}`} className='flex flex-wrap items-baseline gap-2'>
                <time className='shrink-0 font-mono text-xs opacity-60'>
                  {new Date(line.time).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </time>
                <Badge size='xs' variant='light' color={CHANNEL_COLORS[line.channel] ?? 'gray'}>
                  {line.channel in CHANNEL_COLORS
                    ? tExt(`chat.channels.${line.channel.toLowerCase()}` as 'chat.channels.global', {})
                    : line.channel}
                </Badge>
                <span className={line.isAdmin ? 'font-semibold text-yellow-500' : 'font-semibold'}>{line.sender}</span>
                <span className='min-w-0 break-words'>{line.text}</span>
              </li>
            ))}
          </ol>
        )}
      </TitleCard>
    </div>
  );
}
