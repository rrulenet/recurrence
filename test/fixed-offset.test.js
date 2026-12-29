import test from 'node:test';
import assert from 'node:assert/strict';
import { Recurrence, TEMPORAL_ERROR_CODES } from '../dist/index.mjs';

const parse = rruleString => Recurrence.parse({ rruleString });
const utc = rule => rule.all().map(date => date.toInstant().toString());

test('fixed-offset calendar rules keep local dates and instants through RFC and JSON', () => {
  const text = [
    'DTSTART;TZID="-03:30":20260307T234500',
    'RRULE:FREQ=DAILY;INTERVAL=1;COUNT=3',
    'RDATE;TZID="-03:30":20260312T234500',
    'EXDATE;TZID="-03:30":20260308T234500',
  ].join('\n');
  const rule = parse(text);
  const restored = Recurrence.fromJSON(JSON.parse(JSON.stringify(rule)));
  assert.equal(restored.toString(), text);
  for (const value of [rule, restored, parse(restored.toString())]) {
    assert.equal(value.tzid, '-03:30');
    assert.deepEqual(utc(value), ['2026-03-08T03:15:00Z', '2026-03-10T03:15:00Z', '2026-03-13T03:15:00Z']);
  }
});

for (const [tzid, zone] of [['+0530', '+05:30'], ['-04', '-04:00'], ['-00:00', '+00:00']]) {
  test('equivalent Temporal offset spellings agree for ' + tzid, () => {
    const start = Temporal.Instant.from('2026-03-07T23:45Z').toZonedDateTimeISO(zone);
    const rule = Recurrence.rule({ start, tzid, freq: 'DAILY', count: 2 });
    assert.equal(rule.tzid, zone);
    assert.ok(rule.toString().startsWith('DTSTART;TZID="' + zone + '":'));
    assert.deepEqual(utc(parse(rule.toString())), utc(rule));
    assert.deepEqual(utc(Recurrence.fromJSON(rule.toJSON())), utc(rule));
  });
}

test('distinct offsets remain contradictory', () => {
  const start = Temporal.Instant.from('2026-03-07T23:45Z').toZonedDateTimeISO('+05:30');
  assert.throws(() => Recurrence.rule({ start, tzid: '-0530', freq: 'DAILY', count: 1 }),
    { code: TEMPORAL_ERROR_CODES.TZID_CONTRADICTION });
});
