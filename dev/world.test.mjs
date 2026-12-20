import assert from 'node:assert/strict';
import test from 'node:test';
import { characters, distance, fetchSamples, matches, parseCoordinates, project, recruitHours, towns, unproject } from '../frontend/src/lib/world.ts';

test('map origin, orientation and coordinate round trips', () => {
  assert.deepEqual(project({ x: 0, z: 0 }), { x: 0.5, y: 0.5 });
  assert.deepEqual(unproject(0, 1), { x: -147456, z: 147456 });
  for (const point of [{ x: 551, z: -254 }, { x: -141445, z: 40332 }]) {
    const { x, y } = project(point);
    assert.deepEqual(unproject(x, y), point);
  }
});

test('town report retains coordinates and spaces in names', () => {
  const values = towns('12  The Hub  placed town  -10000, 20000\r\n13  Squin  The Guild  -45000, 1234');
  assert.deepEqual(values[0], { id: '12', name: 'The Hub', owner: 'placed town', x: -10000, z: 20000 });
  assert.equal(values[1].owner, 'The Guild');
  assert.deepEqual(towns('no towns'), []);
});

test('squad actions require a complete generated ID and known state', () => {
  const report = 'c:14.1  Beep  dead  -31000, 17000\nc:3.0  Burn II  down  0, 1\nc:7.2  A  up  1, 2';
  assert.deepEqual(characters(report).map(p => [p.id, p.state]), [['c:14.1','dead'],['c:3.0','down'],['c:7.2','up']]);
  assert.deepEqual(characters('c:7  A  up  1, 2\nc:0.1  A  unknown  0, 0'), []);
});

test('mixed search terms can match separate fields without accents', () => {
  assert.ok(matches('EQUIpe 42', 'Équipe', null, '1423'));
  assert.ok(!matches('clan 42', 'Clan'));
  assert.ok(matches('  ', undefined));
});

test('bar recruits changed at 0.38.1', () => {
  for (const version of ['v0.37.9', '0.38.0']) assert.equal(recruitHours(version), 0);
  for (const version of ['v0.38.1', '0.38.2', '0.39.0', '1.0.0']) assert.equal(recruitHours(version), 24);
});

test('map inputs accept copied coordinates and reject out-of-bounds markers', () => {
  for (const raw of ['X -30 · Z 40', '-30,40', '-30 40']) {
    assert.deepEqual(parseCoordinates(raw), { x: -30, z: 40 });
  }
  for (const raw of ['147457,0', 'town 1', '1e10,0']) assert.equal(parseCoordinates(raw), null);
  assert.equal(distance({x:-30,z:40},{x:0,z:0}),50);
});

test('load history only requests new samples, caps the window and resets after restart', async () => {
  const first = {started:1, most:2, samples:[[10],[20]]};
  const merged = await fetchSamples(first, async since => {
    assert.equal(since,20);
    return {...first,samples:[[20],[30]]};
  });
  assert.deepEqual(merged.samples,[[20],[30]]);
  const next = await fetchSamples(merged, async since => ({...first,started:2,samples:since?[]:[[40]]}));
  assert.deepEqual(next.samples, [[40]]);
});
