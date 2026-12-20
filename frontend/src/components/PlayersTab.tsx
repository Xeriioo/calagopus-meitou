import { faEllipsis, faUsers } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import { useToast } from '@/providers/ToastProvider.tsx';
import type { Runner } from '../lib/useAction.ts';
import type { Place } from '../lib/world.ts';
import { type ActionName, type Player, getCharacters, runCommand, getPlayers, queryKey } from '../api.ts';
import { coordinates, matches } from '../lib/world.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  serverUuid: string;
  canManage: boolean;
  canConsole: boolean;
  locate: (point: Place) => void;
  act: Runner;
}

export default function PlayersTab({ serverUuid, canManage, canConsole, locate, act }: Props) {
  const { t: tExt } = useExtTranslations();
  const [search, setSearch] = useState('');
  const [roster, setRoster] = useState<Player | null>(null);
  const [sanction, setSanction] = useState<{ player: Player; action: 'ban' | 'warn' } | null>(null);
  const query = useQuery({
    queryKey: queryKey(serverUuid, 'players'),
    queryFn: () => getPlayers(serverUuid),
    refetchInterval: 3000,
  });

  if (query.isError) return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  const players = (query.data?.players ?? []).filter((p) => matches(search, p.name, p.faction, p.identity));
  const bans = (query.data?.bans ?? []).filter((b) => matches(search, b.name, b.identity, b.reason, b.by));
  const warnings = query.data?.warnings?.filter((w) => matches(search, w.name, w.identity, w.reason, w.by)) ?? null;
  const playerAction = (action: ActionName, player: Player) =>
    act(
      { action, target: player.identity },
      tExt(`players.done.${action}` as 'players.done.kick', { player: player.name }),
    );

  return (
    <div className='flex flex-col gap-4'>
      <TextInput
        className='max-w-md'
        placeholder={tExt('tools.playerSearch', {})}
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />
      {players.length === 0 ? (
        <EmptyState
          icon={faUsers}
          title={tExt('players.title', {})}
          description={tExt(search ? 'tools.noResults' : 'players.empty', {})}
        />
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
                <div className='flex items-center gap-1'>
                  <Button size='xs' variant='light' onClick={() => setRoster(player)}>
                    {tExt('tools.squad', {})}
                  </Button>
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
                        <Menu.Item
                          onClick={() =>
                            act(
                              { action: 'unstuck', target: player.identity, all: true },
                              tExt('players.done.unstuck', { player: player.name }),
                            )
                          }
                        >
                          {tExt('tools.unstuck', {})}
                        </Menu.Item>
                        <Menu.Divider />
                        {query.data?.warnings && (
                          <Menu.Item color='orange' onClick={() => setSanction({ player, action: 'warn' })}>
                            {tExt('players.actions.warn', {})}
                          </Menu.Item>
                        )}
                        <Menu.Item color='red' onClick={() => setSanction({ player, action: 'ban' })}>
                          {tExt('players.actions.ban', {})}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  )}
                </div>
              </TableData>
            </TableRow>
          ))}
        </Table>
      )}

      <TitleCard title={tExt('players.bans', {})}>
        {bans.length === 0 ? (
          <p className='text-sm opacity-70'>{tExt(search ? 'tools.noResults' : 'players.noBans', {})}</p>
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

      {warnings && (
        <TitleCard title={tExt('players.warnings', {})}>
          {warnings.length === 0 ? (
            <p className='text-sm opacity-70'>{tExt(search ? 'tools.noResults' : 'players.noWarnings', {})}</p>
          ) : (
            <Table
              columns={[
                tExt('players.columns.player', {}),
                tExt('players.columns.reason', {}),
                tExt('players.columns.date', {}),
                { name: '' },
              ]}
            >
              {warnings.map((warning) => (
                <TableRow key={warning.id}>
                  <TableData>
                    <span className='font-medium'>{warning.name}</span>
                    <span className='ml-2 text-xs opacity-60'>{tExt('players.by', { name: warning.by })}</span>
                  </TableData>
                  <TableData>{warning.reason}</TableData>
                  <TableData>{new Date(warning.at).toLocaleString()}</TableData>
                  <TableData>
                    {warning.seen ? (
                      <Badge color='green' variant='light'>
                        {tExt('players.confirmed', { date: new Date(warning.seen).toLocaleString() })}
                      </Badge>
                    ) : (
                      <Badge color='orange' variant='light'>
                        {tExt('players.unconfirmed', {})}
                      </Badge>
                    )}
                  </TableData>
                </TableRow>
              ))}
            </Table>
          )}
        </TitleCard>
      )}

      {roster && (
        <Squad
          serverUuid={serverUuid}
          player={roster}
          canConsole={canConsole}
          locate={locate}
          close={() => setRoster(null)}
        />
      )}
      {sanction && (
        <SanctionModal
          key={sanction.action + sanction.player.identity}
          {...sanction}
          onClose={() => setSanction(null)}
          act={act}
        />
      )}
    </div>
  );
}

function SanctionModal({
  player,
  action,
  onClose,
  act,
}: {
  player: Player;
  action: 'ban' | 'warn';
  onClose: () => void;
  act: Runner;
}) {
  const { t: tExt } = useExtTranslations();
  const [minutes, setMinutes] = useState<number>(0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const ban = action === 'ban';

  return (
    <Modal
      opened
      onClose={onClose}
      title={tExt(ban ? 'players.banTitle' : 'players.warnTitle', { player: player.name })}
    >
      <div className='flex flex-col gap-3'>
        {ban ? (
          <NumberInput
            label={tExt('players.banMinutes', {})}
            description={tExt('players.banMinutesHint', {})}
            min={0}
            value={minutes}
            onChange={(value) => setMinutes(typeof value === 'number' ? value : 0)}
          />
        ) : (
          <p className='text-sm opacity-70'>{tExt('players.warnHint', {})}</p>
        )}
        <TextInput
          label={tExt('players.banReason', {})}
          maxLength={200}
          required={!ban}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
        />
        <div className='flex justify-end gap-2'>
          <Button variant='default' onClick={onClose}>
            {tExt('common.cancel', {})}
          </Button>
          <Button
            color={ban ? 'red' : 'orange'}
            loading={busy}
            disabled={!ban && reason.trim() === ''}
            onClick={async () => {
              setBusy(true);
              const ok = await act(
                ban
                  ? { action, target: player.identity, minutes, text: reason }
                  : { action, target: player.identity, text: reason },
                tExt(`players.done.${action}`, { player: player.name }),
              );
              setBusy(false);
              if (ok) onClose();
            }}
          >
            {tExt(`players.actions.${action}`, {})}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Squad({
  serverUuid,
  player,
  canConsole,
  locate,
  close,
}: Pick<Props, 'serverUuid' | 'canConsole' | 'locate'> & { player: Player; close: () => void }) {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const client = useQueryClient();
  const [pending, setPending] = useState<{ name: string; id: string; action: 'heal' | 'wake' | 'resuscitate' } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: queryKey(serverUuid, 'squad', player.identity),
    queryFn: () => getCharacters(serverUuid, player.identity),
    refetchInterval: pending ? false : 5000,
  });
  const apply = async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      const members = await getCharacters(serverUuid, player.identity);
      const current = members.find((member) => member.id === pending.id && member.name === pending.name);
      if (
        !current ||
        (pending.action === 'resuscitate'
          ? current.state !== 'dead'
          : pending.action === 'wake'
            ? current.state !== 'down'
            : current.state === 'dead')
      ) {
        addToast(tExt('tools.changed', {}), 'error');
        await query.refetch();
        return;
      }
      const reply = await runCommand(serverUuid, pending.action + ' --id ' + pending.id);
      addToast(reply, /^(error|usage|unknown|no )/i.test(reply) ? 'error' : 'success');
      await client.invalidateQueries({ queryKey: queryKey(serverUuid, 'squad') });
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
      setPending(null);
    }
  };
  return (
    <Modal opened title={player.name + ' · ' + tExt('tools.squad', {})} onClose={close}>
      {query.isError && <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>}
      {query.isLoading && <p>{tExt('updates.loading', {})}</p>}
      {query.data?.length === 0 && <p>{tExt('tools.noResults', {})}</p>}
      {pending ? (
        <div className='flex flex-col gap-3'>
          <p>{tExt('tools.intervene', { action: tExt(`tools.${pending.action}`, {}), name: pending.name })}</p>
          <div className='flex justify-end gap-2'>
            <Button variant='default' disabled={busy} onClick={() => setPending(null)}>
              {tExt('common.cancel', {})}
            </Button>
            <Button color='orange' loading={busy} onClick={apply}>
              {tExt(`tools.${pending.action}`, {})}
            </Button>
          </div>
        </div>
      ) : (
        query.data?.map((member) => (
          <div
            key={member.id}
            className='flex flex-wrap items-center gap-2 border-b border-[var(--mantine-color-default-border)] py-2'
          >
            <div className='grow'>
              <strong>{member.name}</strong>{' '}
              <Badge color={member.state === 'dead' ? 'red' : member.state === 'down' ? 'orange' : 'green'}>
                {tExt(`tools.${member.state}`, {})}
              </Badge>
              <div className='font-mono text-xs opacity-70'>{coordinates(member)}</div>
            </div>
            <Button size='xs' variant='default' onClick={() => locate(member)}>
              {tExt('tabs.map', {})}
            </Button>
            {canConsole &&
              (member.state === 'dead'
                ? (['resuscitate'] as const)
                : member.state === 'down'
                  ? (['heal', 'wake'] as const)
                  : (['heal'] as const)
              ).map((action) => (
                <Button key={action} size='xs' variant='light' onClick={() => setPending({ ...member, action })}>
                  {tExt(`tools.${action}`, {})}
                </Button>
              ))}
          </div>
        ))
      )}
    </Modal>
  );
}
