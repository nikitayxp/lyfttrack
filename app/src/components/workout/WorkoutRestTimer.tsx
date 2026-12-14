import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Colors } from '@/constants/Colors';
import { useWorkoutContext } from '@/context/WorkoutContext';

const color = Colors.dark;

export function formatRestTime(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map(part => String(part).padStart(2, '0'))
    .join(':');
}

function secondsUntil(deadlineMs: number) {
  return Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
}

type RestControlsProps = {
  deadlineMs: number | null;
  presetSeconds: number;
  startRest: (seconds: number) => void;
  skipRest: () => void;
};

function RestControls({ deadlineMs, presetSeconds, startRest, skipRest }: RestControlsProps) {
  const { t } = useTranslation();
  const [remainingSeconds, setRemainingSeconds] = useState(() => deadlineMs === null ? 0 : secondsUntil(deadlineMs));

  useEffect(() => {
    if (deadlineMs === null) {
      return;
    }

    const interval = setInterval(() => {
      const remaining = secondsUntil(deadlineMs);
      setRemainingSeconds(remaining);
      if (remaining === 0) {
        clearInterval(interval);
      }
    }, 250);
    return () => clearInterval(interval);
  }, [deadlineMs]);

  const isRunning = remainingSeconds > 0;
  const isComplete = deadlineMs !== null && !isRunning;
  const remainingTime = formatRestTime(remainingSeconds);
  const action = isRunning
    ? t('workout.skipRest')
    : t('workout.startRest', { time: formatRestTime(presetSeconds) });

  return (
    <View style={styles.row}>
      <View style={styles.readout}>
        <Text style={styles.label}>{t('workout.restTitle')}</Text>
        {isRunning ? (
          <Text style={styles.time} accessibilityLabel={t('workout.restRemaining', { time: remainingTime })}>
            {remainingTime}
          </Text>
        ) : isComplete ? (
          <Text accessibilityLiveRegion="polite" style={styles.complete}>{t('workout.restComplete')}</Text>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={isRunning ? skipRest : () => startRest(presetSeconds)}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      >
        <Text style={styles.actionText}>{action}</Text>
      </Pressable>
    </View>
  );
}

export function WorkoutRestTimer() {
  const { restDeadlineMs, restPresetSeconds, startRest, skipRest } = useWorkoutContext();

  return (
    <RestControls
      key={restDeadlineMs ?? 'idle'}
      deadlineMs={restDeadlineMs}
      presetSeconds={restPresetSeconds}
      startRest={startRest}
      skipRest={skipRest}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
  },
  readout: {
    flexShrink: 1,
    gap: 2,
  },
  label: {
    color: color.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  time: {
    color: color.accent,
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  complete: {
    color: color.successLight,
    fontSize: 13,
    fontWeight: '600',
  },
  action: {
    minHeight: 44,
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: color.borderStrong,
    borderRadius: 8,
    backgroundColor: color.surface,
  },
  actionText: {
    color: color.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.65,
  },
});
