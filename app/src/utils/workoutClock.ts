export type WorkoutClock = {
  startedAtMs: number;
  sessionStartedAtMs: number;
  pausedAtMs: number | null;
};

type WorkoutClockSnapshot = {
  startTime: string;
  sessionStartTime?: string;
  pausedAt?: string;
};

export function startWorkoutClock(now: number): WorkoutClock {
  return { startedAtMs: now, sessionStartedAtMs: now, pausedAtMs: null };
}

export function toggleWorkoutClock(clock: WorkoutClock, now: number): WorkoutClock {
  if (clock.pausedAtMs === null) {
    return { ...clock, pausedAtMs: Math.max(clock.startedAtMs, now) };
  }
  return {
    ...clock,
    startedAtMs: clock.startedAtMs + Math.max(0, now - clock.pausedAtMs),
    pausedAtMs: null,
  };
}

function getEndTimeMs(clock: WorkoutClock, now: number) {
  return Math.max(clock.startedAtMs, clock.pausedAtMs ?? now);
}

export function getWorkoutElapsedSeconds(clock: WorkoutClock, now: number) {
  return Math.floor((getEndTimeMs(clock, now) - clock.startedAtMs) / 1000);
}

export function serializeWorkoutClock(clock: WorkoutClock) {
  return {
    startTime: new Date(clock.startedAtMs).toISOString(),
    sessionStartTime: new Date(clock.sessionStartedAtMs).toISOString(),
    pausedAt: clock.pausedAtMs === null ? undefined : new Date(clock.pausedAtMs).toISOString(),
  };
}

export function restoreWorkoutClock(snapshot: WorkoutClockSnapshot, now: number): WorkoutClock {
  const start = Date.parse(snapshot.startTime);
  const sessionStart = Date.parse(snapshot.sessionStartTime ?? snapshot.startTime);
  const pause = Date.parse(snapshot.pausedAt ?? '');
  const startedAtMs = Number.isFinite(start) ? start : now;
  return {
    startedAtMs,
    sessionStartedAtMs: Number.isFinite(sessionStart) ? sessionStart : startedAtMs,
    pausedAtMs: Number.isFinite(pause) && pause >= startedAtMs ? pause : null,
  };
}

export function getWorkoutSaveTimes(clock: WorkoutClock, now: number) {
  const { startTime, sessionStartTime } = serializeWorkoutClock(clock);
  return { startTime, sessionStartTime, endTime: new Date(getEndTimeMs(clock, now)).toISOString() };
}
