import { faTerminal } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { runCommand } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

interface Entry {
  command: string;
  reply: string;
  failed: boolean;
}

const SHORTCUTS = ['help', 'status', 'players', 'saves', 'save'];

/** The server's console dispatcher (the same commands as RCON), with a short in-page transcript. */
export default function ConsoleTab({ serverUuid }: { serverUuid: string }) {
  const { t: tExt } = useExtTranslations();
  const [command, setCommand] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const history = useRef<string[]>([]);
  const cursor = useRef(-1);

  const run = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    setBusy(true);
    history.current = [trimmed, ...history.current.filter((item) => item !== trimmed)].slice(0, 50);
    cursor.current = -1;
    try {
      const reply = await runCommand(serverUuid, trimmed);
      setEntries((current) => [{ command: trimmed, reply, failed: false }, ...current].slice(0, 100));
      setCommand('');
    } catch (error) {
      setEntries((current) =>
        [{ command: trimmed, reply: httpErrorToHuman(error), failed: true }, ...current].slice(0, 100),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <TitleCard title={tExt('console.title', {})} icon={faTerminal}>
      <p className='mb-3 text-sm opacity-70'>{tExt('console.hint', {})}</p>
      <form
        className='flex gap-2'
        onSubmit={(event) => {
          event.preventDefault();
          run(command);
        }}
      >
        <TextInput
          className='flex-1'
          classNames={{ input: 'font-mono' }}
          placeholder='help'
          value={command}
          onChange={(event) => setCommand(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const next = cursor.current + (event.key === 'ArrowUp' ? 1 : -1);
            cursor.current = Math.max(-1, Math.min(history.current.length - 1, next));
            setCommand(cursor.current === -1 ? '' : history.current[cursor.current]);
          }}
        />
        <Button type='submit' loading={busy} leftSection={<FontAwesomeIcon icon={faTerminal} />}>
          {tExt('console.run', {})}
        </Button>
      </form>
      <div className='mt-2 flex flex-wrap gap-1'>
        {SHORTCUTS.map((shortcut) => (
          <Button key={shortcut} size='compact-xs' variant='default' disabled={busy} onClick={() => run(shortcut)}>
            <span className='font-mono'>{shortcut}</span>
          </Button>
        ))}
      </div>
      <div className='mt-4 flex max-h-[32rem] flex-col gap-3 overflow-y-auto'>
        {entries.map((entry, index) => (
          <div key={`${entries.length - index}`} className='font-mono text-xs'>
            <div className='opacity-60'>&gt; {entry.command}</div>
            <pre className={`mt-1 whitespace-pre-wrap break-words ${entry.failed ? 'text-red-500' : ''}`}>
              {entry.reply || tExt('console.noReply', {})}
            </pre>
          </div>
        ))}
      </div>
    </TitleCard>
  );
}
