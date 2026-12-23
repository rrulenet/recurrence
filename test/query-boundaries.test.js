import test from 'node:test';
import assert from 'node:assert/strict';
import { Temporal } from 'temporal-polyfill';
import { Recurrence, TemporalApiError, TEMPORAL_ERROR_CODES } from '../dist/index.mjs';

const instant = text => Temporal.Instant.from(text);
const stamp = value => value?.epochNanoseconds ?? null;
const stamps = values => values.map(stamp);
const first = instant('2026-10-25T00:30:00.123456789Z');
const second = first.add({ hours: 1 });
const third = second.add({ hours: 1 });
const paris = 'Europe/Paris';
const cadence = () => Recurrence.elapsed({ start: first, every: 'PT1H', count: 3, tzid: paris });

for (const kind of ['Instant', 'ZonedDateTime']) {
  test(`queries accept a local Temporal.${kind} without serializing it`, () => {
    const rule = cadence();
    const bound = kind === 'Instant' ? instant(second.toString()) : second.toZonedDateTimeISO(paris);
    Object.defineProperty(bound, 'toString', { value: () => assert.fail('Unexpected string conversion') });
    assert.equal(stamp(rule.after(bound, true)), stamp(second));
    assert.equal(stamp(rule.after(bound)), stamp(third));
    assert.equal(stamp(rule.before(bound)), stamp(first));
    assert.equal(rule.occursAt(bound), true);
    assert.deepEqual(stamps(rule.between(bound, third, true)), stamps([second, third]));
    assert.deepEqual(stamps(rule.takeAfter(bound, 2, true)), stamps([second, third]));
    assert.equal(rule.hasAnyBetween(first, bound), false);
    assert.equal(rule.hasAnyBetween(bound, bound, true), true);
  });

  test(`${kind} adapters use the validated string once per boundary`, () => {
    const rule = cadence();
    const zoned = second.toZonedDateTimeISO(paris);
    const isZoned = kind === 'ZonedDateTime';
    let calls = 0;
    const adapter = {
      epochMilliseconds: second.epochMilliseconds,
      // Extra fields are outside the structural contract.
      epochNanoseconds: stamp(first),
      toString: () => ++calls === 1 ? (isZoned ? zoned : second).toString() : first.toString(),
      ...(isZoned
        ? { timeZoneId: paris, toInstant: () => ({ epochMilliseconds: second.epochMilliseconds }) }
        : { toZonedDateTimeISO: zone => second.toZonedDateTimeISO(zone) }),
    };
    assert.equal(stamp(rule.after(adapter, true)), stamp(second));
    assert.equal(calls, 1);
    // A caller can reuse a mutable adapter for a different instant.
    adapter.epochMilliseconds = third.epochMilliseconds;
    adapter.toString = () => (isZoned ? third.toZonedDateTimeISO(paris) : third).toString();
    assert.equal(stamp(rule.after(adapter, true)), stamp(third));
  });
}

test('different zones, nanosecond bounds and both autumn passages compare by instant', () => {
  const values = [first, second, third];
  const rule = cadence();
  for (const point of values) {
    for (const zone of ['UTC', paris, 'Asia/Kathmandu']) {
      const bound = point.toZonedDateTimeISO(zone);
      const match = rule.after(bound, true);
      assert.equal(stamp(match), stamp(point));
      assert.equal(match.timeZoneId, paris);
      assert.equal(stamp(rule.after(bound.subtract({ nanoseconds: 1 }))), stamp(point));
      assert.equal(stamp(rule.before(bound.add({ nanoseconds: 1 }))), stamp(point));
      assert.equal(rule.occursAt(bound.add({ nanoseconds: 1 })), false);
    }
  }
  assert.equal(rule.after(third), null);
  assert.equal(rule.before(first), null);
});

test('mutable Date boundaries are read once per call, including before the Unix epoch', () => {
  const dates = Recurrence.dates([instant('1969-12-31T23:59:59.999Z'), instant('1970-01-01T00:00:00Z')]);
  const bound = new Date(-1);
  let reads = 0;
  bound.getTime = () => { reads++; return Date.prototype.getTime.call(bound); };
  assert.equal(dates.after(bound, true).epochMilliseconds, -1);
  assert.equal(reads, 1);
  bound.setTime(0);
  assert.equal(dates.after(bound, true).epochMilliseconds, 0);
  assert.equal(reads, 2);
  assert.equal(dates.after(bound), null);
});

test('structural adapters with inconsistent fields and unsupported bounds keep typed errors', () => {
  const rule = cadence();
  const valid = { epochMilliseconds: first.epochMilliseconds, toString: () => first.toString(), toZonedDateTimeISO: () => null };
  const zoned = { ...valid, timeZoneId: paris, toString: () => first.toZonedDateTimeISO(paris).toString(), toInstant: () => first };
  const check = (bound, code) => assert.throws(() => rule.after(bound),
    error => error instanceof TemporalApiError && error.code === code);
  for (const bound of [null, undefined, new Date(NaN)]) check(bound, TEMPORAL_ERROR_CODES.INVALID_DATE);
  for (const bound of [
    0, '2026-10-25', {}, Temporal.PlainDate.from('2026-10-25'),
    { ...valid, epochMilliseconds: second.epochMilliseconds },
    { ...valid, toString: () => 'invalid' },
    { ...valid, toString: () => { throw new Error('broken adapter'); } },
    { ...valid, toZonedDateTimeISO: undefined },
    { ...valid, timeZoneId: undefined },
    { ...zoned, timeZoneId: 'UTC' },
    { ...zoned, epochMilliseconds: NaN },
    { ...zoned, toInstant: undefined },
  ]) check(bound, TEMPORAL_ERROR_CODES.UNSUPPORTED_INPUT);
});

test('elapsed anchors retain their own values for future queries and serialization', () => {
  const start = instant(first.toString()), until = instant(third.toString());
  const rule = Recurrence.elapsed({ start, until, every: 'PT1H' });
  const expected = JSON.stringify(rule);
  for (const point of [start, until]) {
    Object.defineProperty(point, 'toString', { value: () => '2000-01-01T00:00:00Z' });
    Object.defineProperty(point, 'epochNanoseconds', { value: 0n });
  }
  assert.equal(JSON.stringify(rule), expected);
  assert.equal(stamp(rule.after(second)), stamp(third));
});

test('parsed sets and set algebra preserve exclusions and inclusive bounds', () => {
  const parsed = Recurrence.parse({ cache: false, rruleString: [
    'DTSTART;TZID=America/Chicago:20250308T090000',
    'RRULE:FREQ=DAILY;COUNT=4',
    'EXDATE;TZID=America/Chicago:20250309T090000',
  ].join('\n') });
  const extra = Recurrence.dates([instant('2025-03-10T18:00Z')]);
  const set = Recurrence.union(parsed, extra);
  const a = instant('2025-03-08T15:00Z');
  const b = instant('2025-03-10T14:00Z');
  assert.equal(stamp(set.after(a.toZonedDateTimeISO(paris))), stamp(b));
  assert.equal(stamp(set.after(b, true)), stamp(b));
  assert.equal(stamp(set.after(new Date(b.epochMilliseconds))), stamp(extra.first()));
  assert.equal(stamp(set.intersection(parsed).after(a)), stamp(b));
  assert.equal(stamp(set.difference(parsed).after(a)), stamp(extra.first()));
});
