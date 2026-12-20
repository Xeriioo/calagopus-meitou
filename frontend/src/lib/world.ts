// Same projection as Meitou.Game.Ui.WorldMap.MapPoint, including positive Z towards the bottom.
const EXTENT = 147456;
export type Place = { name: string; x: number; z: number };
export const project = ({ x, z }: Pick<Place, 'x' | 'z'>) => ({ x: (x / EXTENT + 1) / 2, y: (z / EXTENT + 1) / 2 });
export const unproject = (x: number, y: number) => ({
  x: Math.round((2 * x - 1) * EXTENT),
  z: Math.round((2 * y - 1) * EXTENT),
});
export const coordinates = ({ x, z }: Pick<Place, 'x' | 'z'>) => 'X ' + x + ' · Z ' + z;
export const matches = (query: string, ...values: (string | null | undefined)[]) => {
  const clean = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const text = clean(values.join(' '));
  return clean(query)
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word));
};

// These are space-separated reports, not the JSON used for players and bans.
export function towns(reply: string) {
  return reply.split(/\r?\n/).flatMap((line) => {
    const m = /^(\d+)  (.+?)  (.+)  (-?\d+), (-?\d+)$/.exec(line);
    return m ? [{ id: m[1], name: m[2], owner: m[3], x: Number(m[4]), z: Number(m[5]) }] : [];
  });
}
export function characters(reply: string) {
  return reply.split(/\r?\n/).flatMap((line) => {
    const m = /^(c:\d+\.\d+)  (.*?)  (up|down|dead)  (-?\d+), (-?\d+)$/.exec(line);
    return m
      ? [{ id: m[1], name: m[2] || m[1], state: m[3] as 'up' | 'down' | 'dead', x: Number(m[4]), z: Number(m[5]) }]
      : [];
  });
}

export function recruitHours(version: string | null) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(version ?? '');
  if (!match) return 24;
  const [, major, minor, patch] = match.map(Number);
  return major > 0 || minor > 38 || (minor === 38 && patch >= 1) ? 24 : 0;
}
