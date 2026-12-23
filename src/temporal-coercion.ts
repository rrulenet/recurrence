import { Temporal } from 'temporal-polyfill';

import { TEMPORAL_ERROR_CODES, recurrenceError } from './errors.ts';
import type { RecurrenceDateLike, TemporalDateLike } from './types.ts';

export type TimezoneResolution = {
  explicitTzid?: string | null;
  inferredTzid?: string | null;
};

export type CoercedTemporalDateLike = {
  date: Date;
  zonedDateTime: Temporal.ZonedDateTime;
};

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isObject(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function validateOptionsObject(
  value: unknown,
  context: 'constructor' | 'parse' | 'rule' | 'dates' | 'elapsed',
): asserts value is Record<string, unknown> | undefined {
  if (value === undefined) return;
  if (isPlainObject(value)) return;
  const label = context === 'constructor' ? 'new Recurrence()' : `Recurrence.${context}()`;
  recurrenceError(TEMPORAL_ERROR_CODES.INVALID_OPTIONS, `${label} expects a plain options object`);
}

// Adapters from other Temporal implementations only guarantee milliseconds
// on toInstant(). Validate and use the same string for finer precision.
function parseTemporalLike(value: unknown): Temporal.Instant | Temporal.ZonedDateTime {
  if (value instanceof Temporal.Instant || value instanceof Temporal.ZonedDateTime) return value;
  if (!isObject(value) || typeof value.epochMilliseconds !== 'number' || typeof value.toString !== 'function') {
    recurrenceError(TEMPORAL_ERROR_CODES.UNSUPPORTED_INPUT, 'Unsupported Temporal input kind');
  }
  try {
    if (typeof value.timeZoneId === 'string' && typeof value.toInstant === 'function') {
      const zoned = Temporal.ZonedDateTime.from(value.toString());
      if (zoned.epochMilliseconds === value.epochMilliseconds && zoned.timeZoneId === value.timeZoneId) return zoned;
    } else if (!('timeZoneId' in value) && typeof value.toZonedDateTimeISO === 'function') {
      const instant = Temporal.Instant.from(value.toString());
      if (instant.epochMilliseconds === value.epochMilliseconds) return instant;
    }
  } catch {
    // Report malformed adapter strings through the same public error.
  }
  recurrenceError(TEMPORAL_ERROR_CODES.UNSUPPORTED_INPUT, 'Unsupported Temporal input kind');
}

export function validateTzid(tzid: string) {
  try {
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(tzid);
  } catch {
    recurrenceError(TEMPORAL_ERROR_CODES.INVALID_TZID, 'Invalid tzid');
  }
}

export function createTimezoneResolution(tzid?: string | null): TimezoneResolution {
  if (tzid !== undefined && tzid !== null) validateTzid(tzid);
  return { explicitTzid: tzid };
}

export function resolveTzid(nextTzid: string, resolution: TimezoneResolution): string {
  validateTzid(nextTzid);

  if (resolution.explicitTzid && resolution.explicitTzid !== nextTzid) {
    recurrenceError(TEMPORAL_ERROR_CODES.TZID_CONTRADICTION, 'ZonedDateTime versus tzid contradiction');
  }

  if (resolution.inferredTzid && resolution.inferredTzid !== nextTzid) {
    recurrenceError(
      TEMPORAL_ERROR_CODES.CONFLICTING_ZONED_DATETIMES,
      'Multiple conflicting ZonedDateTime values in one call',
    );
  }

  resolution.inferredTzid = nextTzid;
  return nextTzid;
}

export function finalizeTzid(resolution: TimezoneResolution): string | null | undefined {
  if (resolution.explicitTzid !== undefined && resolution.explicitTzid !== null) {
    validateTzid(resolution.explicitTzid);
    return resolution.explicitTzid;
  }
  return resolution.inferredTzid;
}

export function collectTemporalDateLikeTimezone(
  value: RecurrenceDateLike | null | undefined,
  resolution: TimezoneResolution,
): void {
  if (value == null || typeof value === 'string' || value instanceof Date) return;
  const parsed = parseTemporalLike(value);
  if (parsed instanceof Temporal.ZonedDateTime) resolveTzid(parsed.timeZoneId, resolution);
}

function dateInstant(value: Date): Temporal.Instant {
  const ms = value.getTime();
  if (Number.isNaN(ms)) recurrenceError(TEMPORAL_ERROR_CODES.INVALID_DATE, 'Invalid date');
  return Temporal.Instant.fromEpochMilliseconds(ms);
}

export function coerceTemporalDateLikeForTzid(
  value: TemporalDateLike | null | undefined,
  tzid?: string | null,
): CoercedTemporalDateLike | null | undefined {
  if (value == null) return value;
  const parsed = value instanceof Date ? dateInstant(value) : parseTemporalLike(value);
  const zonedDateTime = parsed instanceof Temporal.Instant
    ? parsed.toZonedDateTimeISO(tzid ?? 'UTC')
    : Temporal.Instant.from(parsed).toZonedDateTimeISO(tzid ?? parsed.timeZoneId);
  return { date: new Date(zonedDateTime.epochMilliseconds), zonedDateTime };
}

export function coerceBoundary(value: TemporalDateLike): Temporal.Instant {
  // A query compares instants. No calendar or presentation zone is needed.
  if (value instanceof Date) return dateInstant(value);
  if (value == null) recurrenceError(TEMPORAL_ERROR_CODES.INVALID_DATE, 'Invalid date');
  const parsed = parseTemporalLike(value);
  return parsed instanceof Temporal.Instant ? parsed : Temporal.Instant.from(parsed);
}

export function coerceCalendarDateLikeForTzid(
  value: RecurrenceDateLike | null | undefined,
  tzid?: string | null,
): CoercedTemporalDateLike | null | undefined {
  if (typeof value !== 'string') return coerceTemporalDateLikeForTzid(value, tzid);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) recurrenceError(TEMPORAL_ERROR_CODES.INVALID_DATE, 'Expected an ISO calendar date (YYYY-MM-DD)');
  try {
    const zonedDateTime = Temporal.PlainDate.from(value).toZonedDateTime(tzid ?? 'UTC');
    return { date: new Date(zonedDateTime.epochMilliseconds), zonedDateTime };
  } catch {
    recurrenceError(TEMPORAL_ERROR_CODES.INVALID_DATE, 'Invalid ISO calendar date');
  }
}
