function eventTimes(event) {
  const start = Date.parse(event.start);
  const end = Date.parse(event.end);
  return { start, finish: end > start ? end : start };
}

export function farmEventStatus(event, now = Date.now()) {
  const { start, finish } = eventTimes(event);
  if (now < start) return 'upcoming';
  if (now < finish) return 'ongoing';
  return 'past';
}

export function splitFarmEvents(events, now = Date.now()) {
  const upcoming = [];
  const past = [];
  for (const event of events) {
    if (farmEventStatus(event, now) === 'past') past.push(event);
    else upcoming.push(event);
  }
  const chronological = (a, b) => Date.parse(a.start) - Date.parse(b.start);
  upcoming.sort(chronological);
  past.sort((a, b) => chronological(b, a));
  return { upcoming, past };
}

const localTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

export function pacificEventInput(timestamp) {
  if (!timestamp) return '';
  const parts = Object.fromEntries(localTime.formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function fromPacificEventInput(value, priorValue) {
  if (priorValue && pacificEventInput(priorValue) === value) return priorValue;
  const utc = Date.parse(value + 'Z');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(utc)) throw new Error('Enter a valid event date and time.');
  // sample the Pacific offset on either side of the selected day to detect skipped and repeated hours
  const offsets = new Set([-1, 1].map(day => {
    const sample = utc + day * 86_400_000;
    return sample - Date.parse(pacificEventInput(sample) + 'Z');
  }));
  const matches = [...offsets].map(offset => utc + offset).filter(candidate => pacificEventInput(candidate) === value);
  if (matches.length !== 1) throw new Error('Choose a time outside the daylight saving clock change.');
  return new Date(matches[0]).toISOString();
}
