import { faBook, faTerminal } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { queryKey, runCommand } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

interface Entry {
  command: string;
  reply: string;
  failed: boolean;
}

interface HelpEntry {
  name: string;
  usage: string;
  summary: string;
}

const SHORTCUTS = ['help', 'status', 'players', 'saves', 'towns', 'save'];
const HISTORY_SIZE = 50;

/** `usage - summary` lines of the server's `help`. */
const parseHelp = (text: string): HelpEntry[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes(' - ') && !line.startsWith('<'))
    .map((line) => {
      const split = line.indexOf(' - ');
      const usage = line.slice(0, split);
      return { name: usage.split(' ')[0], usage, summary: line.slice(split + 3) };
    });

/** The server's console dispatcher (the same commands as RCON), with a transcript and the command list. */
export default function ConsoleTab({ serverUuid }: { serverUuid: string }) {
  const { t: tExt } = useExtTranslations();
  const storageKey = `bzh.clem.meitou:console:${serverUuid}`;
  const [record, setRecord] = useState(() => {
    try {
      return localStorage.getItem(storageKey) !== null;
    } catch {
      return false;
    }
  });
  const [command, setCommand] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [saved] = useState<string[]>(() => {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      return Array.isArray(data) ? data.filter((value) => typeof value === 'string').slice(0, HISTORY_SIZE) : [];
    } catch {
      return [];
    }
  });
  const history = useRef<string[]>(saved);
  const cursor = useRef(-1);

  const help = useQuery({
    queryKey: queryKey(serverUuid, 'console', 'help'),
    queryFn: async () => parseHelp(await runCommand(serverUuid, 'help')),
    staleTime: Infinity,
    enabled: showHelp,
  });
  const commands = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (help.data ?? []).filter(
      (entry) => !needle || entry.usage.toLowerCase().includes(needle) || entry.summary.toLowerCase().includes(needle),
    );
  }, [help.data, filter]);

  const run = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    history.current = [trimmed, ...history.current.filter((item) => item !== trimmed)].slice(0, HISTORY_SIZE);
    try {
      if (record) localStorage.setItem(storageKey, JSON.stringify(history.current));
    } catch {
      // storage full or disabled: the history stays in memory
    }
    cursor.current = -1;
    try {
      const reply = await runCommand(serverUuid, trimmed);
      const failed = /^(error|usage:|unknown command)/i.test(reply.trim());
      setEntries((current) => [{ command: trimmed, reply, failed }, ...current].slice(0, 100));
      setCommand((current) => (current.trim() === trimmed ? '' : current));
    } catch (error) {
      setEntries((current) =>
        [{ command: trimmed, reply: httpErrorToHuman(error), failed: true }, ...current].slice(0, 100),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className='grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]'>
      <TitleCard title={tExt('console.title', {})} icon={<FontAwesomeIcon icon={faTerminal} />}>
        <p className='mb-3 text-sm opacity-70'>{tExt('console.hint', {})}</p>
        <div className='mb-2 flex flex-wrap items-center gap-2'>
          <label className='text-xs'>
            <input
              type='checkbox'
              checked={record}
              onChange={(event) => {
                const enabled = event.currentTarget.checked;
                setRecord(enabled);
                try {
                  if (enabled) {
                    history.current = [];
                    cursor.current = -1;
                    localStorage.setItem(storageKey, '[]');
                  } else localStorage.removeItem(storageKey);
                } catch {
                  setRecord(false);
                }
              }}
            />{' '}
            {tExt('tools.remember', {})}
          </label>
          <Button
            size='compact-xs'
            variant='subtle'
            disabled={busy}
            onClick={() => {
              history.current = [];
              cursor.current = -1;
              setEntries([]);
              setCommand('');
              setRecord(false);
              try {
                localStorage.removeItem(storageKey);
              } catch {
                /* Browser storage disabled. */
              }
            }}
          >
            {tExt('tools.clear', {})}
          </Button>
        </div>
        <form
          className='flex gap-2'
          onSubmit={(event) => {
            event.preventDefault();
            run(command);
          }}
        >
          <TextInput
            ref={input}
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
          <Button
            size='compact-xs'
            variant='subtle'
            leftSection={<FontAwesomeIcon icon={faBook} />}
            onClick={() => setShowHelp((shown) => !shown)}
          >
            {tExt(showHelp ? 'console.hideCommands' : 'console.showCommands', {})}
          </Button>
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

      {showHelp && (
        <TitleCard title={tExt('console.commands', {})} icon={<FontAwesomeIcon icon={faBook} />}>
          <TextInput
            className='mb-2'
            size='xs'
            placeholder={tExt('console.filter', {})}
            value={filter}
            onChange={(event) => setFilter(event.currentTarget.value)}
          />
          {help.isError ? (
            <p className='text-sm text-red-500'>{httpErrorToHuman(help.error)}</p>
          ) : (
            <ul className='flex max-h-[34rem] flex-col gap-2 overflow-y-auto'>
              {commands.map((entry) => (
                <li key={entry.usage}>
                  <button
                    type='button'
                    className='w-full text-left'
                    onClick={() => {
                      setCommand(`${entry.name} `);
                      input.current?.focus();
                    }}
                  >
                    <code className='text-xs font-semibold'>{entry.usage}</code>
                    <span className='block text-xs opacity-60'>{entry.summary}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </TitleCard>
      )}
    </div>
  );
}
