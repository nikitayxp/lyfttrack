import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Colors } from '@/constants/Colors';
import { useWorkoutContext } from '@/context/WorkoutContext';
import { DEFAULT_REST_SECONDS } from '@/utils/workoutRest';
import { formatRestTime } from './WorkoutRestTimer';

const color = Colors.dark;

type Props = { blockId: string; seconds: number; manualSeconds?: number; name: string };

export function ExerciseRest({ blockId, seconds, manualSeconds, name }: Props) {
  const { t } = useTranslation();
  const { setExerciseRest, startRest } = useWorkoutContext();
  const [expanded, setExpanded] = useState(false);
  const enabled = seconds > 0;
  const duration = enabled ? seconds : manualSeconds || DEFAULT_REST_SECONDS;
  const time = formatRestTime(duration);

  function changeDuration(value: number) {
    setExerciseRest(blockId, value, enabled);
  }

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('workout.editRest', { name })}
        accessibilityValue={{ text: enabled ? time : t('workout.restOff') }}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={styles.trigger}
      >
        <Ionicons name="timer-outline" size={17} color={color.accentLight} />
        <Text style={styles.label}>{t('workout.exerciseRest')} · {enabled ? time : t('workout.restOff')}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color={color.accentLight} />
      </Pressable>
      {expanded && (
        <View style={styles.panel}>
          <View style={styles.row}>
            <Text style={styles.title}>{t('workout.autoRest')}</Text>
            <Switch
              accessibilityLabel={t('workout.autoRest')}
              value={enabled}
              onValueChange={on => setExerciseRest(blockId, duration, on)}
            />
          </View>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('workout.shorterRest')} style={styles.step}
              disabled={duration <= 15} onPress={() => changeDuration(Math.max(15, duration - 15))}>
              <Text style={[styles.label, duration <= 15 && styles.disabled]}>−15 s</Text>
            </Pressable>
            <Text style={styles.time}>{time}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('workout.longerRest')} style={styles.step}
              disabled={duration >= 900} onPress={() => changeDuration(Math.min(900, duration + 15))}>
              <Text style={[styles.label, duration >= 900 && styles.disabled]}>+15 s</Text>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" style={styles.start} onPress={() => {
            startRest(duration);
            setExpanded(false);
          }}>
            <Text style={styles.label}>{t('workout.startRest', { time })}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  trigger: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 6 },
  label: { color: color.accentLight, fontSize: 14, fontWeight: '600' },
  title: { color: color.textPrimary, flexShrink: 1, fontSize: 14 },
  time: { color: color.textPrimary, fontSize: 20, fontVariant: ['tabular-nums'], fontWeight: '700' },
  panel: { padding: 10, borderRadius: 12, marginBottom: 8, backgroundColor: color.bgPrimary, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44, gap: 4 },
  step: { minWidth: 60, minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surfaceAlt, borderRadius: 8 },
  start: { minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: color.accentSoft, borderRadius: 8 },
  disabled: { color: color.textMuted },
});
