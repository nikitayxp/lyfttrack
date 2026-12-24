import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Colors } from '@/constants/Colors';
import { Radius } from '@/constants/Styles';
import { usePreferences } from '@/context/PreferencesContext';
import { useWorkoutContext } from '@/context/WorkoutContext';
import { getLocalizedExerciseName } from '@/utils/exerciseLocalization';

const palette = Colors.dark;

export function WorkoutDraftConflict({ removed, onReturn }: { removed: boolean; onReturn: () => void }) {
  const { t } = useTranslation();
  const { language } = usePreferences();
  const { activeExercises, workoutName, openLatestDraft } = useWorkoutContext();

  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function openSavedVersion() {
    if (busy) {
      return;
    }
    setBusy(true);
    setFailed(false);
    const opened = await openLatestDraft();
    if (!opened) {
      setFailed(true);
    } else if (removed) {
      onReturn();
    }
    setBusy(false);
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View accessibilityRole="alert">
        <Text accessibilityRole="header" style={styles.title}>
          {t(removed ? 'workout.draftRemoved' : 'workout.draftChanged')}
        </Text>
        <Text style={styles.description}>{t('workout.draftConflictInfo')}</Text>
      </View>
      <Pressable accessibilityRole="button" disabled={busy} onPress={openSavedVersion} style={styles.action}>
        <Text style={styles.label}>{t(removed ? 'workout.draftReturn' : 'workout.draftOpenLatest')}</Text>
      </Pressable>
      {failed ? <Text accessibilityRole="alert" style={styles.description}>{t('workout.draftReadError')}</Text> : null}
      {activeExercises.length > 0 ? (
        <View style={styles.copy}>
          <Text style={styles.caption}>{t('workout.draftLocalCopy')}</Text>
          {workoutName ? <Text selectable style={styles.name}>{workoutName}</Text> : null}
          {activeExercises.map(block => (
            <View key={block.id} style={styles.exercise}>
              <Text selectable style={styles.name}>{getLocalizedExerciseName(block.exercise, language)}</Text>
              {block.notes ? <Text selectable style={styles.text}>{block.notes}</Text> : null}
              {block.sets.map(set => {
                const side = set.side === 'left' ? t('workout.sideLeft') : set.side === 'right' ? t('workout.sideRight') : '';
                return (
                  <Text key={set.id} selectable style={styles.text}>
                    {set.completed ? '✓ ' : ''}{set.set_number} {side} · {set.weightInput || '—'} kg × {set.repsInput || '—'}
                    {set.rirInput ? ' · RIR ' + set.rirInput : ''}
                  </Text>
                );
              })}
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.bgPrimary },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: 20, paddingVertical: 36 },
  title: { color: palette.textPrimary, fontSize: 23, fontWeight: '700', lineHeight: 29 },
  description: { color: palette.textSecondary, marginTop: 10, fontSize: 15, lineHeight: 22 },
  action: { backgroundColor: palette.accent, borderRadius: Radius.card, marginTop: 20, padding: 14 },
  label: { color: palette.bgPrimary, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  copy: { marginTop: 32, gap: 12 },
  caption: { color: palette.textSecondary, fontSize: 14, fontWeight: '600' },
  exercise: { borderTopWidth: 1, borderTopColor: palette.border, paddingTop: 14, gap: 6 },
  name: { color: palette.textPrimary, fontWeight: '700', fontSize: 17 },
  text: { color: palette.textPrimary, fontSize: 15, lineHeight: 22, fontVariant: ['tabular-nums'] },
});
