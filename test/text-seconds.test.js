import test from 'node:test';
import assert from 'node:assert/strict';
import { Recurrence } from '../dist/index.mjs';

const start = Temporal.ZonedDateTime.from('2026-04-14T00:00:00+02:00[Europe/Paris]');

for (const freq of ['HOURLY', 'MINUTELY', 'SECONDLY']) {
  test('Recurrence.toText keeps ' + freq + ' seconds through JSON and RFC serialization', () => {
    const rule = Recurrence.rule({ start, freq, byMinute: [15], bySecond: [0, 40], count: 2 });
    for (const value of [rule, Recurrence.fromJSON(rule.toJSON()), Recurrence.parse({ rruleString: rule.toString() })]) {
      assert.deepEqual(value.all().map(date => [date.minute, date.second]), [[15, 0], [15, 40]]);
      assert.match(value.toText(), /at minute 15 and at second 0 and 40 for 2 times/);
      assert.match(value.toText({ locale: 'fr' }), /à la minute 15 et à la seconde 0 et 40 pendant 2 occurrences/);
      assert.equal(value.isFullyConvertibleToText(), true);
    }
  });
}

test('Recurrence.toText describes second-level exclusions separately', () => {
  const rule = { freq: 'HOURLY', byMinute: [15], count: 2 };
  const schedule = new Recurrence({ start,
    include: [{ rule: { ...rule, bySecond: [10, 40] } }],
    exclude: [{ rule: { ...rule, bySecond: [40] } }],
  });
  assert.match(schedule.toText(), /at second 10 and 40.*excluding.*at second 40/);
  assert.deepEqual(schedule.all().map(value => value.second), [10]);
});
