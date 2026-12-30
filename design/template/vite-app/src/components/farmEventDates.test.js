import test from 'node:test';
import assert from 'node:assert/strict';
import { farmEventStatus, splitFarmEvents } from './farmEventDates.js';

function event(day, endDay = day) {
  return {
    start: `2026-09-${day}T10:00:00-07:00`,
    end: `2026-09-${endDay}T13:00:00-07:00`
  };
}

test('events move to the archive at their end time, including multi-day events', () => {
  const tour = event('07', '09');
  assert.equal(farmEventStatus(tour, Date.parse('2026-09-07T16:59:00Z')), 'upcoming');
  assert.equal(farmEventStatus(tour, Date.parse('2026-09-07T17:00:00Z')), 'ongoing');
  assert.equal(farmEventStatus(tour, Date.parse('2026-09-09T19:59:00Z')), 'ongoing');
  assert.equal(farmEventStatus(tour, Date.parse('2026-09-09T20:00:00Z')), 'past');
  assert.equal(farmEventStatus({ start: tour.start }, Date.parse(tour.start)), 'past');
});

test('lists upcoming events soonest first and archived events newest first', () => {
  const items = [event('14'), event('04'), event('11'), event('07', '09'), event('05')];
  const result = splitFarmEvents(items, Date.parse('2026-09-08T19:30:00Z'));
  assert.deepEqual(result.upcoming, [items[3], items[2], items[0]]);
  assert.deepEqual(result.past, [items[4], items[1]]);
  assert.deepEqual(splitFarmEvents(items, Date.parse('2026-11-01T00:00:00Z')).upcoming, []);
});

test('round-trips Pacific times and rejects skipped and ambiguous clock times', async () => {
  const { fromPacificEventInput, pacificEventInput } = await import('./farmEventDates.js');
  assert.equal(fromPacificEventInput('2027-06-19T10:00'), '2027-06-19T17:00:00.000Z');
  assert.equal(fromPacificEventInput('2027-01-19T10:00'), '2027-01-19T18:00:00.000Z');
  assert.equal(pacificEventInput('2027-01-19T18:00:00.000Z'), '2027-01-19T10:00');
  assert.throws(() => fromPacificEventInput('2027-03-14T02:30'), /clock change/);
  assert.throws(() => fromPacificEventInput('2027-11-07T01:30'), /clock change/);
  assert.equal(fromPacificEventInput('2027-11-07T01:30', '2027-11-07T09:30:00.000Z'), '2027-11-07T09:30:00.000Z');
});
