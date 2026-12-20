import { AreaChart } from '@mantine/charts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import { getLive, getLoad, queryKey, type LoadReply } from '../api.ts';
import { formatBytes } from '../fields.ts';
import { fetchSamples } from '../lib/world.ts';
import { useExtTranslations } from '../translations.ts';

type Json = Record<string, unknown>;
const pick = (value: unknown, key: string): Json | undefined => {
  const inner = (value as Json | undefined)?.[key];
  return inner && typeof inner === 'object' ? (inner as Json) : undefined;
};
const numberOf = (value: Json | undefined, key: string): number | undefined =>
  typeof value?.[key] === 'number' ? (value[key] as number) : undefined;

const time = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The world's tick time and the updates sent to players since the server started, plus live figures. */
export default function LoadTab({ serverUuid }: { serverUuid: string }) {
  const { t: tExt } = useExtTranslations();
  const [minutes, setMinutes] = useState(60);
  const client = useQueryClient();
  const key = queryKey(serverUuid, 'load');
  const load = useQuery({
    queryKey: key,
    queryFn: () => fetchSamples(client.getQueryData<LoadReply>(key), (since) => getLoad(serverUuid, since)),
    refetchInterval: 10000,
  });
  const live = useQuery({
    queryKey: queryKey(serverUuid, 'live'),
    queryFn: () => getLive(serverUuid),
    refetchInterval: 5000,
  });

  const data = useMemo(
    () =>
      (load.data?.samples ?? [])
        .filter((row) => row[0] >= (load.data?.samples.at(-1)?.[0] ?? 0) - minutes * 60)
        .map(([at, tick, sends, players]) => ({
          t: time(at),
          tick,
          sends: Math.round(sends * 10) / 10,
          players,
        })),
    [load.data, minutes],
  );

  const sample = (live.data?.sample ?? live.data) as Json | undefined;
  const tick = pick(sample, 'tick');
  const network = pick(sample, 'network');
  const process = pick(sample, 'process');
  const characters = pick(sample, 'characters');
  const world = pick(sample, 'world');

  const durations = data.map((row) => row.tick).sort((a, b) => a - b);
  const p95 = durations[Math.ceil(durations.length * 0.95) - 1];
  const budget = load.data?.tickBudget ?? 0;
  const tiles: { label: string; value: string | undefined }[] = [
    { label: tExt('load.tick', {}), value: numberOf(tick, 'ms')?.toFixed(1).concat(' ms') },
    { label: tExt('load.speed', {}), value: numberOf(tick, 'speed')?.toString().concat('x') },
    { label: tExt('load.players', {}), value: numberOf(network, 'players')?.toString() },
    {
      label: tExt('load.bandwidth', {}),
      value:
        numberOf(network, 'bytesPerSecond') !== undefined
          ? `${formatBytes(numberOf(network, 'bytesPerSecond') ?? 0)}/s`
          : undefined,
    },
    { label: tExt('load.alive', {}), value: numberOf(characters, 'alive')?.toLocaleString() },
    { label: tExt('load.towns', {}), value: numberOf(world, 'towns')?.toLocaleString() },
    {
      label: tExt('load.memory', {}),
      value:
        numberOf(process, 'workingSet') !== undefined ? formatBytes(numberOf(process, 'workingSet') ?? 0) : undefined,
    },
    { label: tExt('load.cores', {}), value: numberOf(process, 'cores')?.toFixed(2) },
    { label: tExt('tools.tickRate', {}), value: numberOf(tick, 'perSecond')?.toFixed(1) },
    { label: tExt('tools.simulated', {}), value: numberOf(characters, 'simulated')?.toLocaleString() },
    { label: tExt('tools.buildings', {}), value: numberOf(world, 'buildings')?.toLocaleString() },
    { label: tExt('tools.items', {}), value: numberOf(world, 'items')?.toLocaleString() },
  ];

  return (
    <div className='flex flex-col gap-4'>
      {(load.isError || live.isError) && <Alert color='red'>{httpErrorToHuman(load.error ?? live.error)}</Alert>}
      <div className='grid grid-cols-2 gap-3 md:grid-cols-4'>
        {tiles.map((tile) => (
          <div key={tile.label} className='rounded-md border border-[var(--mantine-color-default-border)] px-3 py-2'>
            <div className='text-xs opacity-60'>{tile.label}</div>
            <div className='font-mono text-lg tabular-nums'>{tile.value ?? '—'}</div>
          </div>
        ))}
      </div>
      <div className='flex flex-wrap items-center gap-2'>
        {[15, 60, 360, 1440].map((m) => (
          <Button size='xs' key={m} variant={minutes === m ? 'filled' : 'default'} onClick={() => setMinutes(m)}>
            {m < 60 ? m + ' min' : m / 60 + ' h'}
          </Button>
        ))}
        {p95 != null && (
          <span className='text-sm'>
            {tExt('tools.percentile', {
              ms: String(p95),
              count: String(data.filter((row) => row.tick > budget).length),
              total: String(data.length),
            })}
          </span>
        )}
      </div>
      <TitleCard title={tExt('load.tickChart', { budget: String(load.data?.tickBudget ?? 33.3) })}>
        <AreaChart
          h={180}
          data={data}
          dataKey='t'
          series={[{ name: 'tick', label: tExt('load.tick', {}), color: 'var(--chart-series-1)' }]}
          referenceLines={load.data ? [{ y: load.data.tickBudget, label: tExt('load.budget', {}) }] : []}
          curveType='monotone'
          withDots={false}
          unit=' ms'
        />
      </TitleCard>
      <TitleCard title={tExt('load.sendChart', { target: String(load.data?.sendTarget ?? 15) })}>
        <AreaChart
          h={180}
          data={data}
          dataKey='t'
          series={[
            { name: 'sends', label: tExt('load.sends', {}), color: 'var(--chart-series-2)' },
            { name: 'players', label: tExt('load.players', {}), color: 'var(--chart-series-3)' },
          ]}
          referenceLines={load.data ? [{ y: load.data.sendTarget, label: tExt('load.target', {}) }] : []}
          curveType='monotone'
          withDots={false}
        />
      </TitleCard>
    </div>
  );
}
