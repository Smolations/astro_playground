// Per-body ephemeris streaming for the system view (#4).
//
// Every body used to share one 40-day window, which suits moons but leaves a
// planet's trail a sliver: 40 days of Neptune's 165-year orbit. Each body now
// streams windows sized to its own period:
//
// - History: the first window reaches one period into the past, so the trail
//   is a whole orbit the moment the view opens (and after a "Now" jump),
//   rather than growing from nothing. The API clamps it to the kernels'
//   coverage, so Pluto's trail reaches back to 1800 (about 90% of an orbit).
// - Forward: at least a period, at least MIN_WINDOW_DAYS, and at least
//   WALL_SECONDS_AHEAD of wall time at the current speed, so a fast clock
//   (the slider reaches 10,000×) doesn't outrun the fetches.
//
// The period is the osculating one (vis-viva) from a single state vector and
// the system's dominant mass; it only sizes windows, so a few per cent off is
// fine. The dominant body (the Sun among the planets, a planet among its
// moons) isn't on a Keplerian orbit about the barycenter, so it gets no
// history and the minimum window.

const DAY = 86400;
const MIN_WINDOW_DAYS = 40;
export const SAMPLES = 1000;
const HISTORY_PERIODS = 1.05;
const FORWARD_PERIODS = 1.2;
const WALL_SECONDS_AHEAD = 30;
// Prefetch the next window once this fraction of the current one is left.
const PREFETCH_FRACTION = 0.4;
// After a failed fetch (past the kernels' coverage, or the API down), wait
// this long before trying again rather than refetching every frame.
const RETRY_MS = 5000;

// A window more than this many times longer than the current speed needs
// (the clock was fast, then slowed) is reloaded at the current instant: its
// samples are too far apart for a moon at the slower speed.
const COARSE_FACTOR = 4;

// TDB - UTC since the 2017 leap second: 32.184 s + 37 leap seconds. Good to
// the second for any date the app renders near now (only window edges use it).
const TDB_MINUS_UTC = 69.184;
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

// UTC string (the API's format) of an ephemeris time.
export function etToUtc(et) {
  return new Date(J2000_MS + (et - TDB_MINUS_UTC) * 1000).toISOString().replace(/\.\d+Z$/, '');
}

// UTC string (the API's format) `seconds` after `utc`.
export function utcPlus(utc, seconds) {
  return new Date(Date.parse(`${utc}Z`) + seconds * 1000).toISOString().replace(/\.\d+Z$/, '');
}

// Osculating orbital period (ephemeris seconds) of a state vector about a mass
// with gravitational parameter `mu` (km³/s²), or null when it isn't bound.
export function osculatingPeriod(s, mu) {
  if (!(mu > 0)) return null;
  const r = Math.hypot(s.x, s.y, s.z);
  const energy = (s.vx * s.vx + s.vy * s.vy + s.vz * s.vz) / 2 - mu / r;
  if (!(r > 0) || energy >= 0) return null;
  const a = -mu / (2 * energy);
  return 2 * Math.PI * Math.sqrt((a * a * a) / mu);
}

export default class OrbitStream {
  // fetchSamples(startUtc, stopUtc) -> Promise<samples>, clamped to coverage.
  constructor({ fetchSamples, periodEt = null }) {
    this.fetchSamples = fetchSamples;
    this.periodEt = periodEt;
    this.orbit = null; // attached once the scene is built
    this.samples = null; // the latest loaded window, until attached
    this.stopUtc = null;
    this.forwardEt = MIN_WINDOW_DAYS * DAY;
    this._pending = null;
    this._streaming = false;
    this._retryAt = 0;
  }

  historyEt() {
    return this.periodEt ? HISTORY_PERIODS * this.periodEt : 0;
  }

  // Forward span for a clock running at `rateEt` ephemeris s per wall s.
  forwardSpanEt(rateEt) {
    return Math.max(
      MIN_WINDOW_DAYS * DAY,
      this.periodEt ? FORWARD_PERIODS * this.periodEt : 0,
      (rateEt || 0) * WALL_SECONDS_AHEAD
    );
  }

  // Load the window around `anchorUtc`: a period of history, then forward.
  // Replaces the buffer (a fresh start, as at mount or on "Now").
  async load(anchorUtc, rateEt) {
    const forward = this.forwardSpanEt(rateEt);
    const stopUtc = utcPlus(anchorUtc, forward);
    const samples = await this.fetchSamples(utcPlus(anchorUtc, -this.historyEt()), stopUtc);
    if (!samples || !samples.length) throw new Error('no samples');
    this.samples = samples;
    this.stopUtc = stopUtc;
    this.forwardEt = forward;
    this._pending = null;
    if (this.orbit) this.orbit.setBuffer(samples);
    return samples;
  }

  attach(orbit) {
    this.orbit = orbit;
    if (this.samples) orbit.setBuffer(this.samples);
  }

  get endEt() {
    const b = this.orbit && this.orbit.bounds();
    return b ? b.endEt : -Infinity;
  }

  // Prefetch the next contiguous window as the clock nears this one's end;
  // swap it in once the clock gets there (so playback never jumps).
  update(et, rateEt) {
    const b = this.orbit && this.orbit.bounds();
    if (!b) return;
    const coarse = this.forwardEt > COARSE_FACTOR * this.forwardSpanEt(rateEt);
    if (coarse && !this._streaming && Date.now() >= this._retryAt) {
      // Too coarse for this speed: reload around now (with history, so the
      // new buffer covers the clock and the trail).
      this._streaming = true;
      this.load(etToUtc(et), rateEt)
        .catch(() => {
          this._retryAt = Date.now() + RETRY_MS;
        })
        .finally(() => {
          this._streaming = false;
        });
      return;
    }
    const due = et > b.endEt - this.forwardEt * PREFETCH_FRACTION;
    if (due && !this._streaming && !this._pending && Date.now() >= this._retryAt) {
      this._streaming = true;
      const forward = this.forwardSpanEt(rateEt);
      const startUtc = this.stopUtc;
      const stopUtc = utcPlus(startUtc, forward);
      this.fetchSamples(startUtc, stopUtc)
        .then((samples) => {
          if (samples && samples.length > 1) this._pending = { samples, stopUtc, forward };
        })
        .catch(() => {
          // Past the kernels' coverage the clock stops at the buffer's end.
          this._retryAt = Date.now() + RETRY_MS;
        })
        .finally(() => {
          this._streaming = false;
        });
    }
    if (this._pending && et >= b.endEt) {
      const p = this._pending;
      this._pending = null;
      this.orbit.setBuffer(p.samples);
      this.stopUtc = p.stopUtc;
      this.forwardEt = p.forward;
    }
  }
}
