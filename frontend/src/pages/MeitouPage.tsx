import {
  faArrowsRotate,
  faBoxArchive,
  faChartLine,
  faClockRotateLeft,
  faComments,
  faFloppyDisk,
  faGear,
  faMap,
  faPuzzlePiece,
  faTerminal,
  faUsers,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import sendPowerAction from '@/api/server/sendPowerAction.ts';
import Button from '@/elements/buttons/Button.tsx';
import ServerContentContainer from '@/elements/containers/ServerContentContainer.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import EmptyState from '@/elements/feedback/EmptyState.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Tabs from '@/elements/layout/Tabs.tsx';
import { useServerPermissions } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import type { Place } from '../lib/world.ts';
import { getOverview, queryKey } from '../api.ts';
import ChatTab from '../components/ChatTab.tsx';
import ConsoleTab from '../components/ConsoleTab.tsx';
import HistoryTab from '../components/HistoryTab.tsx';
import LoadTab from '../components/LoadTab.tsx';
import MapTab from '../components/MapTab.tsx';
import ModsTab from '../components/ModsTab.tsx';
import PlayersTab from '../components/PlayersTab.tsx';
import SavesTab from '../components/SavesTab.tsx';
import SettingsTab from '../components/SettingsTab.tsx';
import UpdateCard from '../components/UpdateCard.tsx';
import WorldControls from '../components/WorldControls.tsx';
import useAction from '../lib/useAction.ts';
import { useExtTranslations } from '../translations.ts';

const STATE_COLORS = { offline: 'red', starting: 'yellow', stopping: 'yellow', running: 'green' } as const;

export default function MeitouPage() {
  const serverUuid = useServerStore((state) => state.server.uuid);
  return <ServerPage key={serverUuid} serverUuid={serverUuid} />;
}

function ServerPage({ serverUuid }: { serverUuid: string }) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const liveState = useServerStore((state) => state.state);
  const act = useAction(serverUuid);
  const [restartRequired, setRestartRequired] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [tab, setTab] = useState<string | null>(null);
  const [target, setTarget] = useState<Place | null>(null);
  const locate = (point: Place) => {
    setTarget(point);
    setTab('map');
  };
  const [saving, setSaving] = useState(false);

  const [
    canPlayers,
    canChat,
    canWorld,
    canBackups,
    canConsole,
    canMods,
    canSettings,
    canRestart,
    canStartup,
    canInstall,
    canDownload,
    canUpload,
  ] = useServerPermissions([
    'meitou.players',
    'meitou.chat',
    'meitou.world',
    'meitou.backups',
    'meitou.console',
    'meitou.mods',
    'meitou.settings',
    'control.restart',
    'startup.update',
    'settings.install',
    'files.read-content',
    'files.create',
  ]);

  const overviewQuery = useQuery({
    queryKey: queryKey(serverUuid),
    queryFn: () => getOverview(serverUuid),
    refetchInterval: 15000,
  });

  // the websocket knows about power changes first; a fresh start has read the saved files
  const previousState = useRef(liveState);
  useEffect(() => {
    if (previousState.current === liveState) return;
    previousState.current = liveState;
    if (liveState === 'running') setRestartRequired(false);
    queryClient.invalidateQueries({ queryKey: queryKey(serverUuid) });
  }, [liveState, queryClient, serverUuid]);

  const title = tExt('title', {});
  const overview = overviewQuery.data;

  if (!overview) {
    return (
      <ServerContentContainer title={title}>
        {overviewQuery.isError ? (
          <Alert color='red' title={tExt('common.loadError', {})}>
            {httpErrorToHuman(overviewQuery.error)}
          </Alert>
        ) : (
          <div className='flex justify-center p-10'>
            <Spinner />
          </div>
        )}
      </ServerContentContainer>
    );
  }

  if (!overview.detected) {
    return (
      <ServerContentContainer title={title}>
        <EmptyState
          icon={faMap}
          title={tExt('notDetected.title', {})}
          description={tExt('notDetected.description', {})}
        />
      </ServerContentContainer>
    );
  }

  const running = overview.state === 'running';
  const status = overview.status;
  const accessible =
    tab && (running || ['mods', 'settings', 'saves'].includes(tab)) && (tab !== 'console' || canConsole);
  const currentTab = accessible ? tab : running ? 'players' : 'saves';
  const restart = () => {
    setRestarting(true);
    sendPowerAction(serverUuid, 'restart')
      .then(() => {
        addToast(tExt('restart.sent', {}), 'success');
        setRestartRequired(false);
      })
      .catch((error) => addToast(httpErrorToHuman(error), 'error'))
      .finally(() => setRestarting(false));
  };
  const save = async () => {
    setSaving(true);
    await act({ action: 'save' }, tExt('world.saved', {}));
    setSaving(false);
  };

  const stats: { label: string; value: ReactNode }[] = [
    {
      label: tExt('stats.state', {}),
      value: <Badge color={STATE_COLORS[overview.state]}>{tExt(`states.${overview.state}`, {})}</Badge>,
    },
    {
      label: tExt('stats.players', {}),
      value: status?.players ? `${status.players.length} / ${status.maxPlayers || '∞'}` : '—',
    },
    {
      label: tExt('stats.time', {}),
      value:
        status?.day !== undefined
          ? tExt('stats.dayClock', { day: String(status.day), clock: status.clock ?? '' })
          : '—',
    },
    {
      label: tExt('stats.clock', {}),
      value: status ? tExt(status.paused ? 'stats.paused' : 'stats.runningClock', {}) : '—',
    },
  ];

  return (
    <ServerContentContainer
      title={title}
      contentRight={
        <div className='flex gap-2'>
          {running && canWorld && (
            <Button
              variant='default'
              leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
              loading={saving}
              onClick={save}
            >
              {tExt('world.save', {})}
            </Button>
          )}
          <Button
            variant='default'
            leftSection={<FontAwesomeIcon icon={faArrowsRotate} />}
            loading={overviewQuery.isFetching}
            onClick={() => queryClient.invalidateQueries({ queryKey: queryKey(serverUuid) })}
          >
            {tExt('common.refresh', {})}
          </Button>
        </div>
      }
    >
      <div className='flex flex-col gap-4'>
        <div className='grid grid-cols-2 gap-3 md:grid-cols-4'>
          {stats.map((stat) => (
            <div key={stat.label} className='rounded-md border border-[var(--mantine-color-default-border)] px-3 py-2'>
              <div className='text-xs opacity-60'>{stat.label}</div>
              <div className='mt-0.5 font-medium'>{stat.value}</div>
            </div>
          ))}
        </div>

        {overview.admin_error && <Alert color='yellow'>{overview.admin_error}</Alert>}

        {restartRequired && overview.state !== 'offline' && (
          <Alert color='blue' title={tExt('restart.title', {})}>
            <div className='flex flex-col items-start gap-2'>
              <span>{tExt('restart.description', {})}</span>
              {canRestart && (
                <Button size='xs' loading={restarting} onClick={restart}>
                  {tExt('restart.button', {})}
                </Button>
              )}
            </div>
          </Alert>
        )}

        <UpdateCard serverUuid={serverUuid} overview={overview} canInstall={canStartup && canInstall} />

        <Tabs
          value={currentTab}
          onChange={(value) => {
            setTarget(null);
            setTab(value);
          }}
          keepMounted={false}
        >
          <Tabs.List className='flex-wrap'>
            <Tabs.Tab value='players' disabled={!running} leftSection={<FontAwesomeIcon icon={faUsers} />}>
              {tExt('tabs.players', {})}
            </Tabs.Tab>
            <Tabs.Tab value='chat' disabled={!running} leftSection={<FontAwesomeIcon icon={faComments} />}>
              {tExt('tabs.chat', {})}
            </Tabs.Tab>
            <Tabs.Tab value='map' disabled={!running} leftSection={<FontAwesomeIcon icon={faMap} />}>
              {tExt('tabs.map', {})}
            </Tabs.Tab>
            <Tabs.Tab value='saves' leftSection={<FontAwesomeIcon icon={faBoxArchive} />}>
              {tExt('tabs.saves', {})}
            </Tabs.Tab>
            <Tabs.Tab value='load' disabled={!running} leftSection={<FontAwesomeIcon icon={faChartLine} />}>
              {tExt('tabs.load', {})}
            </Tabs.Tab>
            <Tabs.Tab value='history' disabled={!running} leftSection={<FontAwesomeIcon icon={faClockRotateLeft} />}>
              {tExt('tabs.history', {})}
            </Tabs.Tab>
            {canConsole && (
              <Tabs.Tab value='console' disabled={!running} leftSection={<FontAwesomeIcon icon={faTerminal} />}>
                {tExt('tabs.console', {})}
              </Tabs.Tab>
            )}
            <Tabs.Tab value='mods' leftSection={<FontAwesomeIcon icon={faPuzzlePiece} />}>
              {tExt('tabs.mods', {})}
            </Tabs.Tab>
            <Tabs.Tab value='settings' leftSection={<FontAwesomeIcon icon={faGear} />}>
              {tExt('tabs.settings', {})}
            </Tabs.Tab>
          </Tabs.List>

          <div className='pt-4'>
            {running && (
              <>
                <Tabs.Panel value='players'>
                  <PlayersTab
                    locate={locate}
                    canConsole={canConsole}
                    serverUuid={serverUuid}
                    canManage={canPlayers}
                    act={act}
                  />
                </Tabs.Panel>
                <Tabs.Panel keepMounted value='chat'>
                  <ChatTab serverUuid={serverUuid} canAnnounce={canChat} act={act} />
                </Tabs.Panel>
                <Tabs.Panel value='map'>
                  <MapTab target={target} serverUuid={serverUuid} />
                </Tabs.Panel>
                <Tabs.Panel value='load'>
                  <LoadTab serverUuid={serverUuid} />
                </Tabs.Panel>
                <Tabs.Panel keepMounted value='history'>
                  <HistoryTab locate={locate} serverUuid={serverUuid} />
                </Tabs.Panel>
                {canConsole && (
                  <Tabs.Panel keepMounted value='console'>
                    <ConsoleTab serverUuid={serverUuid} />
                  </Tabs.Panel>
                )}
              </>
            )}
            <Tabs.Panel keepMounted value='saves'>
              <div className='flex flex-col gap-4'>
                {running && canWorld && <WorldControls act={act} paused={status?.paused} />}
                <SavesTab
                  serverUuid={serverUuid}
                  running={running}
                  canWorld={canWorld}
                  canRestart={canRestart}
                  canBackups={canBackups}
                  canDownload={canDownload}
                  canUpload={canUpload}
                />
              </div>
            </Tabs.Panel>
            <Tabs.Panel keepMounted value='mods'>
              <ModsTab
                serverUuid={serverUuid}
                canEdit={canMods}
                canRestart={canRestart}
                running={running}
                onRestartRequired={() => setRestartRequired(true)}
              />
            </Tabs.Panel>
            <Tabs.Panel keepMounted value='settings'>
              <SettingsTab
                version={overview.version}
                serverUuid={serverUuid}
                canEdit={canSettings}
                canStartup={canStartup}
                onRestartRequired={() => setRestartRequired(true)}
              />
            </Tabs.Panel>
          </div>
        </Tabs>
      </div>
    </ServerContentContainer>
  );
}
