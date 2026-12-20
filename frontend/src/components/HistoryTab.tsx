import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Table, { TableData, TableRow } from '@/elements/data-display/Table.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import type { Place } from '../lib/world.ts';
import { getHistory, queryKey } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

const PAGE = 50;

/** The server's record of character actions (fights, thefts, admin edits...), newest first. */
export default function HistoryTab({ serverUuid, locate }: { serverUuid: string; locate: (point: Place) => void }) {
  const { t: tExt } = useExtTranslations();
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [kind, setKind] = useState('');
  const [character, setCharacter] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors[cursors.length - 1] ?? '';

  const query = useQuery({
    queryKey: queryKey(serverUuid, 'history', kind, applied, character, before),
    queryFn: () => getHistory(serverUuid, { q: applied, character, before, kind }),
    refetchInterval: before || applied || character ? false : 5000,
  });
  const rows = (query.data ?? []).slice(0, PAGE);
  const next = (query.data ?? []).length > PAGE ? (query.data ?? [])[PAGE - 1].id : null;

  return (
    <div className='flex flex-col gap-3'>
      <form
        className='flex flex-wrap items-end gap-2'
        onSubmit={(event) => {
          event.preventDefault();
          setCursors([]);
          setApplied(search.trim());
        }}
      >
        <TextInput
          className='w-full sm:w-80'
          placeholder={tExt('history.search', {})}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <Select
          clearable
          placeholder={tExt('tools.events', {})}
          data={(['Death', 'Health', 'Combat', 'Admin', 'Task', 'Name', 'Observed'] as const).map((value) => ({
            value,
            label: tExt(`tools.${value}`, {}),
          }))}
          value={kind || null}
          onChange={(value) => {
            setKind(value ?? '');
            setCursors([]);
          }}
        />
        <Button type='submit' variant='default'>
          {tExt('history.filter', {})}
        </Button>
        {(applied || character || kind) && (
          <Button
            variant='subtle'
            onClick={() => {
              setSearch('');
              setKind('');
              setApplied('');
              setCharacter('');
              setCursors([]);
            }}
          >
            {tExt('history.reset', {})}
          </Button>
        )}
      </form>
      {query.isError && <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>}
      {character && <Badge>{character}</Badge>}
      <Table
        columns={[
          tExt('history.columns.character', {}),
          tExt('history.columns.event', {}),
          tExt('history.columns.when', {}),
        ]}
      >
        {rows.map((entry) => (
          <TableRow key={entry.id}>
            <TableData>
              <button
                type='button'
                className='font-medium hover:underline'
                title={entry.character}
                onClick={() => {
                  setCharacter(entry.character);
                  setCursors([]);
                }}
              >
                {entry.name || entry.character}
              </button>
              {entry.faction && <div className='text-xs opacity-60'>{entry.faction}</div>}
            </TableData>
            <TableData>
              <div>{entry.detail}</div>
              <div className='mt-0.5 flex items-center gap-2 text-xs opacity-60'>
                <Badge
                  size='xs'
                  variant='light'
                  color={entry.kind === 'Death' ? 'red' : entry.kind === 'Combat' ? 'orange' : 'gray'}
                >
                  {entry.kind}
                </Badge>
                {entry.character && entry.x != null && entry.z != null && (
                  <button
                    type='button'
                    className='font-mono hover:underline'
                    onClick={() => locate({ name: entry.name || entry.character, x: entry.x!, z: entry.z! })}
                  >
                    {tExt('tabs.map', {})} · X {Math.round(entry.x)} Z {Math.round(entry.z)}
                  </button>
                )}
              </div>
            </TableData>
            <TableData>
              <div>{new Date(entry.time).toLocaleString()}</div>
              {entry.stamp && <div className='text-xs opacity-60'>{entry.stamp}</div>}
            </TableData>
          </TableRow>
        ))}
      </Table>
      {rows.length === 0 && !query.isLoading && <p className='text-sm opacity-70'>{tExt('history.empty', {})}</p>}
      <div className='flex justify-between'>
        <Button variant='default' disabled={cursors.length === 0} onClick={() => setCursors((c) => c.slice(0, -1))}>
          {tExt('history.newer', {})}
        </Button>
        <Button
          variant='default'
          disabled={!next}
          onClick={() => {
            if (next) setCursors((c) => [...c, next]);
          }}
        >
          {tExt('history.older', {})}
        </Button>
      </div>
    </div>
  );
}
