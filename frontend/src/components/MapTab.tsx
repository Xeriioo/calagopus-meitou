import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchRef } from 'react-zoom-pan-pinch';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Checkbox from '@/elements/input/Checkbox.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { getLocations, getMapImage, getProperty, getTowns, queryKey } from '../api.ts';
import { coordinates, distance, parseCoordinates, matches, type Place, project, unproject } from '../lib/world.ts';
import { useExtTranslations } from '../translations.ts';

const colors = { players: '#5ee292', outposts: '#ffab53', houses: '#66baff', towns: '#f8e6ab', target: '#fa7197' };
type Layer = keyof typeof colors;
type Pin = Place & { id: string; layer: Layer; detail: string };
const layers = ['players', 'outposts', 'houses', 'towns'] as const;

export default function MapTab({ serverUuid, target }: { serverUuid: string; target: Place | null }) {
  const { t: tExt } = useExtTranslations();
  const [visible, setVisible] = useState({ players: true, outposts: true, houses: true, towns: true });
  const [labels, setLabels] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, select] = useState<string | null>(target ? 'target' : null);
  const [following, follow] = useState(false);
  const [origin, setOrigin] = useState<Place | null>(null);
  const point = parseCoordinates(search);
  const [marker, setMarker] = useState(target);
  const [url, setUrl] = useState('');
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const transform = useRef<ReactZoomPanPinchRef>(null);
  const image = useQuery({
    queryKey: queryKey(serverUuid, 'map'),
    queryFn: () => getMapImage(serverUuid),
    staleTime: Infinity,
  });
  const players = useQuery({
    queryKey: queryKey(serverUuid, 'locations'),
    queryFn: () => getLocations(serverUuid),
    refetchInterval: 1000,
  });
  const property = useQuery({
    queryKey: queryKey(serverUuid, 'property'),
    queryFn: () => getProperty(serverUuid),
    refetchInterval: 10000,
  });
  const towns = useQuery({
    queryKey: queryKey(serverUuid, 'towns'),
    queryFn: () => getTowns(serverUuid),
    staleTime: 60000,
    enabled: visible.towns,
  });
  useEffect(() => {
    if (!image.data) return;
    const src = URL.createObjectURL(image.data);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [image.data]);
  const pins: Pin[] = [
    ...(marker ? [{ ...marker, id: 'target', layer: 'target' as const, detail: '' }] : []),
    ...(players.data ?? []).map((p, i) => ({
      ...unproject(p.x, p.y),
      id: 'player-' + p.name + '-' + (players.data ?? []).slice(0, i).filter((other) => other.name === p.name).length,
      layer: 'players' as const,
      name: p.name,
      detail: p.camera ? tExt('map.camera', { name: p.name }) : '',
    })),
    ...(property.data ?? []).map((p) => ({
      ...unproject(p.x, p.y),
      id: 'property-' + p.name + '-' + p.x + '-' + p.y,
      name: p.name,
      layer: p.outpost ? ('outposts' as const) : ('houses' as const),
      detail: [p.owner, ...p.buildings].join(' · '),
    })),
    ...(towns.data ?? []).map((p) => ({
      ...p,
      id: 'town-' + p.id,
      layer: 'towns' as const,
      detail: '#' + p.id + (p.owner === 'placed town' ? '' : ' · ' + p.owner),
    })),
  ];
  const shown = pins.filter(
    (p) =>
      (p.layer === 'target' || visible[p.layer]) &&
      (!search.trim() || matches(search, p.name, p.detail, coordinates(p))),
  );
  const active = pins.find((p) => p.id === selected);
  const center = (p: Place, scale = 4) => {
    if (!canvas.current || !transform.current) return;
    const { x, y } = project(p);
    const offset = (v: number) => Math.min(0, Math.max(1 - scale, 0.5 - scale * v));
    void transform.current.setTransform(
      canvas.current.clientWidth * offset(x),
      canvas.current.clientHeight * offset(y),
      scale,
      200,
    );
  };
  const focus = (p: Pin) => {
    follow(false);
    select(p.id);
    center(p);
  };
  const jump = () => {
    if (!point) return;
    const pin = { ...point, name: tExt('tools.marker', {}), layer: 'target' as const, id: 'target', detail: '' };
    setSearch('');
    setMarker(pin);
    focus(pin);
  };
  const px = active?.x,
    pz = active?.z;
  useEffect(() => {
    if (ready && following && px != null && pz != null)
      center({ x: px, z: pz, name: '' }, Math.max(2, transform.current?.state.scale ?? 4));
  }, [ready, following, px, pz]);
  useEffect(() => {
    if (ready && target) center(target);
  }, [ready, target]);
  const error = players.error ?? property.error ?? towns.error;
  if (image.isError) return <Alert color='red'>{httpErrorToHuman(image.error)}</Alert>;
  return (
    <div className='flex flex-col gap-3'>
      {error && <Alert color='yellow'>{httpErrorToHuman(error)}</Alert>}
      <div className='flex flex-wrap items-center gap-3'>
        {layers.map((layer) => (
          <Checkbox
            key={layer}
            label={
              <span style={{ borderBottom: '2px solid ' + colors[layer] }}>
                {layer === 'towns' ? tExt('tools.towns', {}) : tExt(`map.${layer}`, {})} ·{' '}
                {pins.filter((p) => p.layer === layer).length}
              </span>
            }
            checked={visible[layer]}
            onChange={() => {
              setVisible((old) => ({ ...old, [layer]: !old[layer] }));
              if (active?.layer === layer) {
                select(null);
                follow(false);
              }
            }}
          />
        ))}
        <Checkbox label={tExt('tools.labels', {})} checked={labels} onChange={() => setLabels(!labels)} />
      </div>
      <div className='grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]'>
        <div className='relative isolate mx-auto w-full max-w-[80vh] overflow-hidden rounded-lg bg-black'>
          {url ? (
            <TransformWrapper
              ref={transform}
              minScale={1}
              maxScale={12}
              wheel={{ step: 0.14 }}
              doubleClick={{ disabled: true }}
              onPanningStart={() => follow(false)}
              onTransform={(_, state) => canvas.current?.style.setProperty('--pin-scale', String(1 / state.scale))}
            >
              <TransformComponent wrapperStyle={{ width: '100%' }} contentStyle={{ width: '100%' }}>
                <div
                  ref={canvas}
                  className='relative aspect-square w-full'
                  onDoubleClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMarker({
                      ...unproject((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height),
                      name: tExt('tools.marker', {}),
                    });
                    follow(false);
                    select('target');
                    setSearch('');
                  }}
                >
                  <img
                    src={url}
                    alt={tExt('map.alt', {})}
                    onLoad={() => setReady(true)}
                    draggable={false}
                    className='block w-full select-none'
                  />
                  {origin && active && (
                    <svg
                      aria-hidden
                      className='pointer-events-none absolute inset-0 h-full w-full'
                      viewBox='0 0 1000 1000'
                    >
                      <line
                        x1={project(origin).x * 1000}
                        y1={project(origin).y * 1000}
                        x2={project(active).x * 1000}
                        y2={project(active).y * 1000}
                        stroke='#fff'
                        strokeWidth='2'
                        strokeDasharray='5 4'
                        vectorEffect='non-scaling-stroke'
                      />
                      <circle
                        cx={project(origin).x * 1000}
                        cy={project(origin).y * 1000}
                        r='4'
                        fill='white'
                        stroke='black'
                      />
                    </svg>
                  )}
                  {shown.map((p) => {
                    const { x, y } = project(p);
                    const picked = selected === p.id;
                    return (
                      <button
                        type='button'
                        key={p.id}
                        title={p.name + ' · ' + coordinates(p)}
                        aria-label={p.name}
                        onClick={() => focus(p)}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className='absolute flex h-5 w-5 items-center justify-center'
                        style={{
                          left: x * 100 + '%',
                          top: y * 100 + '%',
                          transform: 'translate(-50%, -50%) scale(var(--pin-scale,1))',
                          zIndex: picked ? 6 : p.layer === 'towns' ? 1 : 3,
                        }}
                      >
                        <span
                          className='rounded-full ring-2 ring-black/80'
                          style={{
                            background: colors[p.layer],
                            width: picked ? 15 : p.layer === 'towns' ? 7 : 11,
                            height: picked ? 15 : p.layer === 'towns' ? 7 : 11,
                            outline: picked ? '2px solid white' : '',
                          }}
                        />
                        {(picked || (labels && (p.layer !== 'towns' || search.trim()))) && (
                          <span className='pointer-events-none absolute top-full whitespace-nowrap rounded bg-black/80 px-1 text-xs text-white'>
                            {p.name}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </TransformComponent>
            </TransformWrapper>
          ) : (
            <div className='flex aspect-square items-center justify-center'>
              <Spinner />
            </div>
          )}
          <div className='absolute bottom-2 left-2 z-10 flex gap-1'>
            <Button
              size='xs'
              variant='default'
              aria-label={tExt('tools.zoomIn', {})}
              onClick={() => transform.current?.zoomIn()}
            >
              +
            </Button>
            <Button
              size='xs'
              variant='default'
              aria-label={tExt('tools.zoomOut', {})}
              onClick={() => transform.current?.zoomOut()}
            >
              −
            </Button>
            <Button
              size='xs'
              variant='default'
              onClick={() => {
                follow(false);
                select(null);
                setMarker(null);
                setOrigin(null);
                setSearch('');
                void transform.current?.resetTransform();
              }}
            >
              {tExt('tools.resetMap', {})}
            </Button>
          </div>
        </div>
        <TitleCard title={tExt('tools.explore', {})}>
          <div className='flex flex-col gap-3'>
            {active && (
              <div className='rounded border-l-4 bg-black/10 p-3 text-sm' style={{ borderColor: colors[active.layer] }}>
                <strong>{active.name}</strong>
                <div className='select-all font-mono text-xs'>{coordinates(active)}</div>
                <div className='max-h-24 overflow-auto text-xs opacity-80'>{active.detail}</div>
                {!origin && (
                  <Button size='compact-xs' variant='light' onClick={() => setOrigin(active)}>
                    {tExt('tools.measure', {})}
                  </Button>
                )}
                {active.layer === 'players' && (
                  <Checkbox
                    className='mt-2'
                    checked={following}
                    label={tExt('tools.follow', {})}
                    onChange={() => follow(!following)}
                  />
                )}
              </div>
            )}
            {origin && (
              <div className='flex flex-wrap items-center justify-between gap-1 text-xs'>
                <span>
                  {tExt('tools.from', { name: origin.name })} ·{' '}
                  {active && distance(origin, active) > 0
                    ? tExt('tools.units', { value: distance(origin, active).toLocaleString() })
                    : tExt('tools.destination', {})}
                </span>
                <Button size='compact-xs' variant='default' onClick={() => setOrigin(null)}>
                  {tExt('common.cancel', {})}
                </Button>
              </div>
            )}
            <TextInput
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (point) jump();
                  else if (shown.length) focus(shown[0]);
                }
              }}
              placeholder={tExt('tools.mapSearch', {})}
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                follow(false);
                select(null);
              }}
            />
            {point && (
              <Button variant='light' size='xs' onClick={jump}>
                {tExt('tools.goto', {})} · {coordinates(point)}
              </Button>
            )}
            <div className='max-h-96 overflow-auto'>
              {!point && !shown.length && <p className='text-sm'>{tExt('tools.noResults', {})}</p>}
              {shown.map((p) => (
                <button
                  type='button'
                  key={p.id}
                  className='block w-full rounded px-2 py-1 text-left text-sm hover:bg-black/10'
                  style={{ background: selected === p.id ? 'var(--mantine-color-default-hover)' : undefined }}
                  onClick={() => focus(p)}
                >
                  <span style={{ color: colors[p.layer] }}>● </span>
                  {p.name}
                  <div className='truncate text-xs opacity-60'>{p.detail || coordinates(p)}</div>
                </button>
              ))}
            </div>
            <p className='text-xs opacity-70'>{tExt('tools.mapHelp', {})}</p>
          </div>
        </TitleCard>
      </div>
    </div>
  );
}
