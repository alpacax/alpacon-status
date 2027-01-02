import { serverTime } from '../site/clock.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { current, DAY, historyFor, ids, parseStatus, totals } from '../site/status.js';

const now = Date.parse('2027-01-05T06:08:00Z');
const min = 60_000;
const today = Math.floor(now / DAY) * DAY;
const iso = (t) => new Date(t).toISOString();
function feed(changes = {}) {
  const components = {};
  for (const id of ids) {
    const state = changes[id] ?? 'up';
    const since = iso(state === 'up' ? now - 95 * DAY : now - 10 * min);
    components[id] = { state, since, down: [], unknown: [] };
    if (state !== 'up') components[id][state].push([since, null]);
  }
  return { version: 1, started_at: iso(now - 95 * DAY), checked_at: iso(now), components };
}
const windowFor = (...components) => ({ start: now - 20 * min, end: now + min, components });
const ap = 'ap1-api',
  cmd = 'ap1-commands',
  session = 'ap1-sessions';
const allUnknown = Object.fromEntries(ids.map((id) => [id, 'unknown']));
for (const [label, changes, windows, title, region, restUp = false] of [
  ['healthy', {}, [], 'up', 'up'],
  ['one', { [ap]: 'down' }, [], 'down', 'outageSome', true],
  ['two', { [ap]: 'down', [cmd]: 'down' }, [], 'down', 'outageSome', true],
  ['all in AP1', { [ap]: 'down', [cmd]: 'down', [session]: 'down' }, [], 'down', 'down', true],
  ['global', { console: 'down' }, [], 'down', 'up', true],
  ['two regions', { [ap]: 'down', 'us1-api': 'down' }, [], 'down', 'outageSome', true],
  ['one missing', { [ap]: 'unknown' }, [], 'partial', 'unknown'],
  ['all missing', allUnknown, [], 'unknown', 'unknown'],
  ['missing and down', { [ap]: 'unknown', ai: 'down' }, [], 'down', 'unknown'],
  ['planned with gap', { [ap]: 'down', docs: 'unknown' }, [windowFor(ap)], 'planned', 'planned'],
  ['unrelated maintenance', { [ap]: 'down' }, [windowFor(cmd)], 'down', 'outageSome', true],
  ['mixed', { [ap]: 'down', [cmd]: 'down' }, [windowFor(cmd)], 'down', 'outageSome'],
  ['overrun', { [ap]: 'down' }, [{ ...windowFor(ap), end: now }], 'down', 'outageSome', true],
  ['no downtime during maintenance', {}, [windowFor(ap)], 'up', 'up'],
])
  test(label, () => {
    const result = current(parseStatus(feed(changes)), windows, now);
    assert.deepEqual([result.title, result.regions[0], result.restUp], [title, region, restUp]);
  });
test('five-minute limit and missing or invalid data', () => {
  const status = parseStatus(feed());
  assert.equal(current(status, [], now + 5 * min).title, 'up');
  for (const raw of [
    null,
    {},
    { ...feed(), checked_at: 'bad' },
    { ...feed(), version: 2 },
    { ...feed(), components: {} },
    feed({ ai: 'down' }),
  ]) {
    if (raw?.components?.ai?.down.length) raw.components.ai.down[0][1] = 'bad';
    assert.equal(parseStatus(raw), null);
    assert.equal(current(parseStatus(raw), [], now).title, 'unknown');
  }
  assert.deepEqual(current(status, [], now + 5 * min + 1).states, allUnknown);
});
test('server date plus age and local fallback', () => {
  const date = new Date(now).toUTCString();
  assert.equal(serverTime(new Headers({ date, age: '400' }), now + DAY), now + 400000);
  assert.equal(serverTime(new Headers({ date }), now + DAY), now);
  assert.equal(serverTime(new Headers(), now + DAY), now + DAY);
});
function row(down = [], unknown = [], windows = [], start = now - 95 * DAY) {
  return historyFor('ai', { start, checked: now, items: { ai: { down, unknown } } }, windows, now);
}
test('first reading and 90 UTC days', () => {
  const { days, minutes } = row([], [], [], now);
  assert.equal(days.length, 90);
  assert.equal(days[0].date, today - 89 * DAY);
  assert.equal(days.at(-1).state, 'up');
  assert.equal(days.at(-2).state, 'none');
  assert.equal(minutes, 0);
  assert.equal(historyFor('ai', null, [], now).minutes, null);
});
test('day priority, clipping and overlapping windows', () => {
  const windows = [
    { ...windowFor('ai'), start: today, end: today + min },
    { ...windowFor('ai'), start: today + min / 2, end: today + 2 * min },
  ];
  const { days, minutes } = row([[today - min, today + 3 * min]], [[now - min, now]], windows);
  assert.equal(minutes, 2);
  assert.equal(days.at(-2).state, 'short');
  assert.equal(days.at(-1).state, 'short');
  assert.deepEqual(days.at(-1).outages, [[today + 2 * min, today + 3 * min]]);
  assert.equal(totals(days.at(-1).planned), 2);
  assert.equal(totals(days.at(-1).maintenance), 2);
  assert.equal(row([], [[now - min, now]], windows).days.at(-1).state, 'planned');
  assert.equal(row([], [], windows).days.at(-2).state, 'up');
});
test('gaps use measured time only, including a stale tail', () => {
  assert.equal(row([], [[now - min, now]]).days.at(-1).state, 'gap');
  assert.equal(row([], [[now - min + 1, now]]).days.at(-1).state, 'up');
  assert.equal(row([], [[now - 1, now]], [], now - 1).days.at(-1).state, 'unknown');
  const stale = historyFor('ai', parseStatus(feed()), [], now + 2 * DAY);
  assert.deepEqual(
    stale.days.slice(-3).map((d) => d.state),
    ['gap', 'unknown', 'unknown'],
  );
});
test('zero duration belongs to exactly one day and uses half-open windows', () => {
  const down = [[today, today]];
  const { days, minutes } = row(down);
  assert.equal(days.at(-2).state, 'up');
  assert.equal(days.at(-1).state, 'short');
  assert.equal(minutes, 'less');
  assert.equal(row(down, [], [{ ...windowFor('ai'), start: today }]).minutes, 0);
  assert.equal(
    row(down, [], [{ ...windowFor('ai'), start: today - min, end: today }]).minutes,
    'less',
  );
});
test('round only once, across the entire period', () => {
  assert.equal(row([[today - 1, today + 1]]).minutes, 1);
  assert.equal(totals([[0, 60000.001]]), 2);
  assert.equal(
    totals([
      [0, 30000],
      [60000, 90000],
    ]),
    1,
  );
});
test('no checked time cannot imply zero downtime', () => {
  const status = feed();
  status.started_at = status.checked_at;
  for (const item of Object.values(status.components)) {
    item.since = status.checked_at;
    item.state = 'unknown';
    item.unknown = [[item.since, null]];
  }
  const row = historyFor('console', parseStatus(status), [], now);
  assert.equal(row.days.at(-1).state, 'unknown');
  assert.equal(row.minutes, null);
});
test('full unknown time at microsecond precision', () => {
  const start = now - 1500.123;
  assert.equal(row([], [[start, now]], [], start).days.at(-1).state, 'unknown');
});
test('only a complete nonoverlapping history with valid state transitions is trusted', () => {
  const raw = feed({ ai: 'down' });
  raw.components.ai.down.push([iso(now), iso(now)]);
  assert.equal(parseStatus(raw), null);
  const overlap = feed();
  overlap.components.ai.since = iso(now);
  overlap.components.ai.unknown = [[iso(now - min), iso(now)]];
  overlap.components.ai.down = [[iso(now - min), iso(now)]];
  assert.equal(parseStatus(overlap), null);
  const truncated = feed();
  truncated.components.ai.since = iso(now);
  assert.equal(parseStatus(truncated), null);
});

test('open outage notices override the headline and suppress duplicate checks only', () => {
  const incident = { type: 'outage', start: now, components: [ap] };
  const status = parseStatus(feed({ [ap]: 'down', [cmd]: 'down' }));
  const result = current(status, [incident], now);
  assert.deepEqual(result.automatic, [cmd]);
  assert.deepEqual(result.down, [ap, cmd]);
  assert.equal(result.restUp, false);
  for (const checks of [parseStatus(feed()), null]) {
    const named = current(checks, [incident, windowFor(ap)], now);
    assert.equal(named.title, 'down');
    assert.equal(named.regions[0], 'outageSome');
    assert.deepEqual(named.down, [ap]);
    assert.deepEqual(named.automatic, []);
    assert.equal(named.restUp, false);
    assert.deepEqual(historyFor(ap, checks, [incident], now), historyFor(ap, checks, [], now));
    const general = current(checks, [{ ...incident, components: [] }], now);
    assert.equal(general.title, 'down');
    assert.equal(general.generic, true);
  }
});

test('history separates planned downtime from unchecked time', () => {
  const first = today - DAY;
  const history = row(
    [[now - 10 * min, now]],
    [[first, first + 3 * min]],
    [{ ...windowFor('ai'), created_at: now - 4 * min }],
    first,
  );
  assert.equal(history.minutes, 6);
  assert.equal(history.planned, 4);
  assert.equal(history.missing, 3);
  const past = { ...windowFor('ai'), end: now - min, created_at: now };
  assert.equal(row([[now - 2 * min, now]], [], [past]).minutes, 2);
  assert.equal(row([], [], [past]).days.at(-1).state, 'up');
});

test('unavailable notices cannot support an all-clear or qualify a measured outage', () => {
  const healthy = parseStatus(feed());
  assert.equal(current(healthy, null, now).title, 'partial');
  assert.equal(current(healthy, [], now).title, 'up');
  const outage = current(parseStatus(feed({ ai: 'down' })), null, now);
  assert.equal(outage.title, 'down');
  assert.equal(outage.restUp, false);
  assert.equal(current(null, null, now).title, 'unknown');
});

test('only notices loaded within five minutes can support the headline', () => {
  const healthy = parseStatus(feed());
  const failure = parseStatus(feed({ [ap]: 'down' }));
  const cutoff = now - 5 * min;
  for (const loaded of [cutoff + 1, cutoff]) {
    assert.equal(current(healthy, [], now, loaded).title, 'up');
    assert.equal(current(failure, [], now, loaded).restUp, true);
  }
  const expired = cutoff - 1;
  assert.equal(current(healthy, [], now, expired).title, 'partial');
  assert.equal(current(failure, [], now, expired).restUp, false);
  const window = windowFor(ap);
  const incident = { type: 'outage', start: now - 10 * min, components: [cmd] };
  const general = { ...incident, components: [] };
  const cached = current(failure, [window, incident, general], now, expired);
  assert.deepEqual(cached.incidents, [incident, general]);
  assert.deepEqual(cached.upcoming, [window]);
  assert.equal(cached.title, 'down');
  assert.deepEqual(cached.down, [ap]);
  assert.equal(cached.generic, false);
  assert.equal(current(healthy, [incident], now, expired).title, 'partial');
  assert.equal(current(null, [general], now, expired).title, 'unknown');
});

test('short outages use the full unrounded day of unplanned downtime', () => {
  for (const [elapsed, state] of [
    [29 * min, 'short'],
    [30 * min - 1, 'short'],
    [30 * min, 'down'],
  ]) {
    const spans = [
      [today, today + 10 * min],
      [now - elapsed + 10 * min, now],
    ];
    assert.equal(row(spans).days.at(-1).state, state);
  }
  assert.equal(row([[now - 49 * min, now]], [], [windowFor('ai')]).days.at(-1).state, 'short');
});

test('short outages distinguish unchecked time from confirmed working time', () => {
  const start = today - DAY;
  for (const [down, missing, state, unchecked] of [
    [5 * min, 20 * 60 * min, 'short', 'gap'],
    [2 * min, min, 'short', 'gap'],
    [2 * min, min - 1, 'short', null],
    [5 * min, DAY - 5 * min, 'short', 'unknown'],
    [30 * min, 20 * 60 * min, 'down', null],
  ]) {
    const end = start + down;
    const history = row([[start, end]], [[end, end + missing]]);
    const day = history.days.at(-2);
    assert.equal(day.state, state);
    assert.equal(day.unchecked, unchecked);
    assert.equal(history.minutes, down / min);
    assert.equal(history.missing, Math.ceil(missing / min));
  }
  const first = now - 3 * min;
  const partial = row([[first, now - min]], [[now - min, now]], [], first);
  assert.equal(partial.days.at(-1).unchecked, 'unknown');
});

test('30 and 90 days clip all three totals at the first UTC midnight', () => {
  const first = today - 29 * DAY;
  const down = [
    [first - 2 * min, first + min],
    [now - 2 * min, now],
  ];
  const unknown = [
    [first - DAY, first - DAY + 3 * min],
    [today, today + min],
  ];
  const windows = [{ components: ['ai'], start: first - min, end: first }];
  const status = { start: today - 95 * DAY, checked: now, items: { ai: { down, unknown } } };
  for (const [count, expected] of [
    [30, [3, 0, 1]],
    [90, [4, 1, 4]],
  ]) {
    const history = historyFor('ai', status, windows, now, count);
    assert.equal(history.days.length, count);
    assert.deepEqual([history.minutes, history.planned, history.missing], expected);
  }
});
test("the previous page's record continues five services before the current checks", () => {
  const raw = feed();
  raw.started_at = '2026-12-31T01:01:37.523756Z';
  raw.checked_at = iso(now);
  for (const item of Object.values(raw.components)) item.since = raw.started_at;
  const status = parseStatus(raw);
  const on = (id, day) => {
    const date = Date.parse(day);
    return historyFor(id, status, [], now).days.find((d) => d.date === date);
  };
  for (const id of ids) {
    const five = ['ap1-api', 'us1-api', 'console', 'docs', 'website'].includes(id);
    assert.equal(on(id, '2026-12-01').state, five ? 'up' : 'none', id);
    assert.equal(on(id, '2026-12-31').state, 'up', id);
  }
  assert.equal(on('console', '2026-12-19').state, 'short');
  assert.equal(historyFor('console', status, [], now).minutes, 7);
  assert.equal(historyFor('us1-api', status, [], now).minutes, 6);
  assert.equal(historyFor('docs', status, [], now).minutes, 0);
  // A record that starts at another moment has nothing to continue from.
  raw.started_at = '2027-01-01T00:00:00.000000Z';
  for (const item of Object.values(raw.components)) item.since = raw.started_at;
  assert.equal(historyFor('console', parseStatus(raw), [], now).days[0].state, 'none');
});
test('the bundled fonts cover every Korean letter in the copy', () => {
  const read = (name) => readFileSync(new URL('../site/' + name, import.meta.url), 'utf8');
  const covered = new Set(
    [...read('fonts.css').matchAll(/U\+([0-9A-F]{4})\b/g)].map(([, hex]) =>
      String.fromCodePoint(parseInt(hex, 16)),
    ),
  );
  const letters = new Set((read('copy.js') + read('index.html')).match(/[가-힣]/g));
  assert.deepEqual(
    [...letters].filter((letter) => !covered.has(letter)),
    [],
  );
});
