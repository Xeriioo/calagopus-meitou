import { faEllipsis, faUsers } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Table, { TableData, TableRow } from '@/elements/data-display/Table.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import EmptyState from '@/elements/feedback/EmptyState.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { Modal } from '@/elements/modals/Modal.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import type { Runner } from '../lib/useAction.ts';
import { type ActionName, type Player, getPlayers, queryKey } from '../api.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  serverUuid: string;
  canManage: boolean;
  act: Runner;
}

export default function PlayersTab({ serverUuid, canManage, act }: Props) {
  const { t: tExt } = useExtTranslations();
  const [banning, setBanning] = useState<Player | null>(null);
  const query = useQuery({
    queryKey: queryKey(serverUuid, 'players'),
    queryFn: () => getPlayers(serverUuid),
    refetchInterval: 3000,
  });

  if (query.isError) return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  const players = query.data?.players ?? [];
  const bans = query.data?.bans ?? [];
  const playerAction = (action: ActionName, player: Player) =>
    act(
      { action, target: player.identity },
      tExt(`players.done.${action}` as 'players.done.kick', { player: player.name }),
    );

  return (
    <div className='flex flex-col gap-4'>
      {players.length === 0 ? (
        <EmptyState icon={faUsers} title={tExt('players.title', {})} description={tExt('players.empty', {})} />
      ) : (
        <Table
          columns={[
            tExt('players.columns.player', {}),
            tExt('players.columns.faction', {}),
            tExt('players.columns.ping', {}),
            tExt('players.columns.identity', {}),
            { name: '' },
          ]}
        >
          {players.map((player) => (
            <TableRow key={player.identity}>
              <TableData>
                <div className='flex items-center gap-2'>
                  <span
                    className='inline-block h-2 w-2 shrink-0 rounded-full'
                    style={{
                      background: player.connected ? 'var(--mantine-color-green-6)' : 'var(--mantine-color-gray-6)',
                    }}
                    title={player.connected ? tExt('players.connected', {}) : tExt('players.away', {})}
                  />
                  <span className='font-medium'>{player.name}</span>
                  {player.host && <Badge color='yellow'>{tExt('players.host', {})}</Badge>}
                  {player.muted && (
                    <Badge color='gray' variant='light'>
                      {tExt('players.muted', {})}
                    </Badge>
                  )}
                </div>
              </TableData>
              <TableData>{player.faction || '—'}</TableData>
              <TableData>{player.connected ? `${player.ping} ms` : '—'}</TableData>
              <TableData>
                <span className='font-mono text-xs opacity-70'>{player.identity}</span>
              </TableData>
              <TableData>
                {canManage && (
                  <Menu position='bottom-end' withinPortal>
                    <Menu.Target>
                      <ActionIcon variant='subtle' color='gray' aria-label={tExt('players.columns.actions', {})}>
                        <FontAwesomeIcon icon={faEllipsis} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item disabled={!player.connected} onClick={() => playerAction('kick', player)}>
                        {tExt('players.actions.kick', {})}
                      </Menu.Item>
                      <Menu.Item onClick={() => playerAction(player.muted ? 'unmute' : 'mute', player)}>
                        {tExt(player.muted ? 'players.actions.unmute' : 'players.actions.mute', {})}
                      </Menu.Item>
                      <Menu.Item onClick={() => playerAction('unstuck', player)}>
                        {tExt('players.actions.unstuck', {})}
                      </Menu.Item>
                      <Menu.Divider />
                      <Menu.Item color='red' onClick={() => setBanning(player)}>
                        {tExt('players.actions.ban', {})}
                      </Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                )}
              </TableData>
            </TableRow>
          ))}
        </Table>
      )}

      <TitleCard title={tExt('players.bans', {})}>
        {bans.length === 0 ? (
          <p className='text-sm opacity-70'>{tExt('players.noBans', {})}</p>
        ) : (
          <Table
            columns={[
              tExt('players.columns.player', {}),
              tExt('players.columns.reason', {}),
              tExt('players.columns.until', {}),
              { name: '' },
            ]}
          >
            {bans.map((ban) => (
              <TableRow key={ban.identity}>
                <TableData>
                  <span className='font-medium'>{ban.name}</span>
                  <span className='ml-2 text-xs opacity-60'>{tExt('players.by', { name: ban.by })}</span>
                </TableData>
                <TableData>{ban.reason || '—'}</TableData>
                <TableData>
                  {ban.until ? new Date(ban.until).toLocaleString() : tExt('players.permanent', {})}
                </TableData>
                <TableData>
                  {canManage && (
                    <Button
                      size='xs'
                      variant='default'
                      onClick={() => {
                        void act(
                          { action: 'unban', target: ban.identity },
                          tExt('players.done.unban', { player: ban.name }),
                        );
                      }}
                    >
                      {tExt('players.actions.unban', {})}
                    </Button>
                  )}
                </TableData>
              </TableRow>
            ))}
          </Table>
        )}
      </TitleCard>

      <BanModal player={banning} onClose={() => setBanning(null)} act={act} />
    </div>
  );
}

function BanModal({ player, onClose, act }: { player: Player | null; onClose: () => void; act: Runner }) {
  const { t: tExt } = useExtTranslations();
  const [minutes, setMinutes] = useState<number>(0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <Modal opened={player !== null} onClose={onClose} title={tExt('players.banTitle', { player: player?.name ?? '' })}>
      <div className='flex flex-col gap-3'>
        <NumberInput
          label={tExt('players.banMinutes', {})}
          description={tExt('players.banMinutesHint', {})}
          min={0}
          value={minutes}
          onChange={(value) => setMinutes(typeof value === 'number' ? value : 0)}
        />
        <TextInput
          label={tExt('players.banReason', {})}
          maxLength={200}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
        />
        <div className='flex justify-end gap-2'>
          <Button variant='default' onClick={onClose}>
            {tExt('common.cancel', {})}
          </Button>
          <Button
            color='red'
            loading={busy}
            onClick={async () => {
              if (!player) return;
              setBusy(true);
              const ok = await act(
                { action: 'ban', target: player.identity, minutes, text: reason },
                tExt('players.done.ban', { player: player.name }),
              );
              setBusy(false);
              if (ok) {
                setReason('');
                setMinutes(0);
                onClose();
              }
            }}
          >
            {tExt('players.actions.ban', {})}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
