import { faGaugeHigh } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useState } from 'react';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import type { Runner } from '../lib/useAction.ts';
import { useExtTranslations } from '../translations.ts';

const SPEEDS = ['pause', '0.25', '0.5', '1', '1.5', '2', '3', '5', '10', 'auto'] as const;
const HOURS = ['+1', '+6', '+24'] as const;
const WEATHER = ['off', 'none', 'dust', 'acid'] as const;

/** The world clock of the running server: held speed, moving time forward and forced weather. */
export default function WorldControls({ act, paused }: { act: Runner; paused: boolean | undefined }) {
  const { t: tExt } = useExtTranslations();
  const [busy, setBusy] = useState<string | null>(null);
  const [clock, setClock] = useState('');

  const speedLabel = (speed: (typeof SPEEDS)[number]) =>
    speed === 'pause' || speed === 'auto' ? tExt(`worldControls.speeds.${speed}`, {}) : `${speed}×`;

  const send = async (action: 'speed' | 'time' | 'weather', value: string, done: string) => {
    setBusy(`${action}:${value}`);
    await act({ action, name: value }, done);
    setBusy(null);
  };

  return (
    <TitleCard title={tExt('worldControls.title', {})} icon={<FontAwesomeIcon icon={faGaugeHigh} />}>
      <div className='flex flex-col gap-4'>
        <div>
          <div className='mb-1 text-sm font-medium'>
            {tExt('worldControls.speed', {})}
            {paused !== undefined && (
              <span className='ml-2 text-xs font-normal opacity-60'>
                {tExt(paused ? 'stats.paused' : 'stats.runningClock', {})}
              </span>
            )}
          </div>
          <div className='flex flex-wrap gap-1'>
            {SPEEDS.map((speed) => (
              <Button
                key={speed}
                size='xs'
                variant={speed === 'auto' ? 'light' : 'default'}
                loading={busy === `speed:${speed}`}
                disabled={busy !== null}
                onClick={() => send('speed', speed, tExt('worldControls.speedSet', { speed: speedLabel(speed) }))}
              >
                {speedLabel(speed)}
              </Button>
            ))}
          </div>
          <p className='mt-1 text-xs opacity-60'>{tExt('worldControls.speedHint', {})}</p>
        </div>

        <div>
          <div className='mb-1 text-sm font-medium'>{tExt('worldControls.time', {})}</div>
          <form
            className='flex flex-wrap items-center gap-1'
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && clock.trim()) void send('time', clock.trim(), tExt('worldControls.timeMoved', {}));
            }}
          >
            {HOURS.map((hours) => (
              <Button
                key={hours}
                type='button'
                size='xs'
                variant='default'
                loading={busy === `time:${hours}`}
                disabled={busy !== null}
                onClick={() => send('time', hours, tExt('worldControls.timeMoved', {}))}
              >
                {tExt('worldControls.hours', { count: hours.slice(1) })}
              </Button>
            ))}
            <TextInput
              size='xs'
              className='w-24'
              placeholder='06:00'
              value={clock}
              onChange={(event) => setClock(event.currentTarget.value)}
            />
            <Button size='xs' type='submit' variant='default' disabled={busy !== null || !clock.trim()}>
              {tExt('worldControls.go', {})}
            </Button>
          </form>
          <p className='mt-1 text-xs opacity-60'>{tExt('worldControls.timeHint', {})}</p>
        </div>

        <Select
          className='max-w-64'
          label={tExt('worldControls.weather', {})}
          placeholder={tExt('worldControls.weatherPick', {})}
          disabled={busy !== null}
          value={null}
          data={WEATHER.map((value) => ({ value, label: tExt(`worldControls.weathers.${value}`, {}) }))}
          onChange={(value) => value && send('weather', value, tExt('worldControls.weatherSet', {}))}
        />
      </div>
    </TitleCard>
  );
}
