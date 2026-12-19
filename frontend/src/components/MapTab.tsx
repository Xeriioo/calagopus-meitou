import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { TransformComponent, TransformWrapper } from 'react-zoom-pan-pinch';
import { httpErrorToHuman } from '@/api/axios.ts';
import Badge from '@/elements/data-display/Badge.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Checkbox from '@/elements/input/Checkbox.tsx';
import { getLocations, getMapImage, getProperty, queryKey } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

type Layer = 'players' | 'outposts' | 'houses';

const PIN_COLORS: Record<Layer, string> = {
  players: 'var(--mantine-color-green-5)',
  outposts: 'var(--mantine-color-orange-5)',
  houses: 'var(--mantine-color-blue-5)',
};

export default function MapTab({ serverUuid }: { serverUuid: string }) {
  const { t: tExt } = useExtTranslations();
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ players: true, outposts: true, houses: true });
  const image = useQuery({
    queryKey: queryKey(serverUuid, 'map'),
    queryFn: () => getMapImage(serverUuid),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const locations = useQuery({
    queryKey: queryKey(serverUuid, 'locations'),
    queryFn: () => getLocations(serverUuid),
    refetchInterval: 1000,
  });
  const property = useQuery({
    queryKey: queryKey(serverUuid, 'property'),
    queryFn: () => getProperty(serverUuid),
    refetchInterval: 10000,
  });

  useEffect(() => {
    const url = image.data;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [image.data]);

  const pins = useMemo(
    () => [
      ...(layers.players
        ? (locations.data ?? []).map((player) => ({
            key: `p-${player.name}`,
            layer: 'players' as Layer,
            x: player.x,
            y: player.y,
            label: player.name,
            title: player.camera ? tExt('map.camera', { name: player.name }) : player.name,
          }))
        : []),
      ...(property.data ?? [])
        .filter((group) => layers[group.outpost ? 'outposts' : 'houses'])
        .map((group) => ({
          key: `g-${group.name}-${group.x}-${group.y}`,
          layer: (group.outpost ? 'outposts' : 'houses') as Layer,
          x: group.x,
          y: group.y,
          label: group.name,
          title: [group.name, group.owner, ...group.buildings].join('\n'),
        })),
    ],
    [layers, locations.data, property.data, tExt],
  );

  if (image.isError) return <Alert color='red'>{httpErrorToHuman(image.error)}</Alert>;

  return (
    <div className='grid gap-4 lg:grid-cols-[1fr_18rem]'>
      <div className='relative overflow-hidden rounded-md border border-[var(--mantine-color-default-border)] bg-black'>
        {image.data ? (
          <TransformWrapper minScale={1} maxScale={8} wheel={{ step: 0.15 }}>
            <TransformComponent wrapperStyle={{ width: '100%' }} contentStyle={{ width: '100%' }}>
              <div className='relative w-full'>
                <img
                  src={image.data}
                  alt={tExt('map.alt', {})}
                  className='block w-full select-none'
                  draggable={false}
                />
                {pins.map((pin) => (
                  <div
                    key={pin.key}
                    title={pin.title}
                    className='pointer-events-auto absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center'
                    style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
                  >
                    <span
                      className='block h-2.5 w-2.5 rounded-full ring-2 ring-black/70'
                      style={{ background: PIN_COLORS[pin.layer] }}
                    />
                    <span className='mt-0.5 whitespace-nowrap rounded bg-black/70 px-1 text-[10px] leading-4 text-white'>
                      {pin.label}
                    </span>
                  </div>
                ))}
              </div>
            </TransformComponent>
          </TransformWrapper>
        ) : (
          <div className='flex aspect-square items-center justify-center'>
            <Spinner />
          </div>
        )}
      </div>

      <div className='flex flex-col gap-4'>
        <TitleCard title={tExt('map.layers', {})}>
          <div className='flex flex-col gap-2'>
            {(['players', 'outposts', 'houses'] as Layer[]).map((layer) => (
              <Checkbox
                key={layer}
                label={
                  <span className='flex items-center gap-2'>
                    <span className='inline-block h-2.5 w-2.5 rounded-full' style={{ background: PIN_COLORS[layer] }} />
                    {tExt(`map.${layer}`, {})}
                  </span>
                }
                checked={layers[layer]}
                onChange={(event) => setLayers((current) => ({ ...current, [layer]: event.currentTarget.checked }))}
              />
            ))}
          </div>
          <p className='mt-3 text-xs opacity-60'>{tExt('map.zoomHint', {})}</p>
        </TitleCard>

        <TitleCard title={tExt('map.property', {})}>
          {(property.data ?? []).length === 0 ? (
            <p className='text-sm opacity-70'>{tExt('map.noProperty', {})}</p>
          ) : (
            <ul className='flex max-h-96 flex-col gap-2 overflow-y-auto text-sm'>
              {(property.data ?? []).map((group) => (
                <li key={`${group.name}-${group.x}-${group.y}`}>
                  <div className='flex items-center gap-2'>
                    <span className='font-medium'>{group.name}</span>
                    <Badge size='xs' variant='light' color={group.outpost ? 'orange' : 'blue'}>
                      {tExt(group.outpost ? 'map.outpost' : 'map.house', {})}
                    </Badge>
                  </div>
                  <div className='text-xs opacity-60'>{group.owner}</div>
                  {group.buildings.length > 0 && <div className='text-xs opacity-80'>{group.buildings.join(', ')}</div>}
                </li>
              ))}
            </ul>
          )}
        </TitleCard>
      </div>
    </div>
  );
}
