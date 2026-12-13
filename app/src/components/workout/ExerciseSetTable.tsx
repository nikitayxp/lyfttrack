import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, { FadeInDown } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { Colors } from '@/constants/Colors';
import { ACTIVE_OPACITY, HIT_SLOP, Radius } from '@/constants/Styles';
import { useAppToast } from '@/context/ToastContext';
import { useWorkoutContext } from '@/context/WorkoutContext';
import type { ActiveExercise, ActiveSet } from '@/hooks/useActiveWorkoutState';
import type { PreviousExercisePerformanceSet } from '@/services/exerciseReferences';
import { showAlert } from '@/utils/showAlert';
import { formatPreviousSetLabel, previousColumnWidthForSets, previousLabelFontSize, previousSetForRow } from '@/utils/previousPerformance';
import { getWorkoutTableLayout, WORKOUT_TABLE_COLUMNS } from '@/utils/workoutTableLayout';

const palette = Colors.dark;

type Props = {
  exercise: ActiveExercise;
  previousSets?: PreviousExercisePerformanceSet[];
  recordSetIds: ReadonlySet<string>;
  onToggle: (exercise: ActiveExercise, set: ActiveSet, previous?: PreviousExercisePerformanceSet) => void;
  onDelete: (target: { exerciseId: string; setId: string; setNumber: number }) => void;
};

export function ExerciseSetTable({ exercise, previousSets, recordSetIds, onToggle, onDelete }: Props) {
  const { t } = useTranslation();
  const { showToast } = useAppToast();
  const { updateSetInput, updateSetSide, updateExerciseNotes, markExerciseInteracted, addSet, updateSetType } = useWorkoutContext();
  const [tableRowWidth, setTableRowWidth] = useState(0);
  const [showSides, setShowSides] = useState(() => exercise.sets.some(set => set.side !== 'both'));
  const previousColumnWidth = Math.max(72, previousColumnWidthForSets(
    previousSets,
    exercise.sets.length,
    exercise.sets.map(set => set.set_number)
  ));
  const tableLayout = getWorkoutTableLayout(tableRowWidth, previousColumnWidth);

  return (
    <>
      <View style={styles.tools}>
        <TextInput
          accessibilityLabel={t('accessibility.exerciseNotes', { defaultValue: 'Exercise notes' })}
          value={exercise.notes ?? ''}
          onFocus={() => markExerciseInteracted(exercise.id)}
          onChangeText={(value) => updateExerciseNotes(exercise.id, value)}
          style={styles.exerciseNotesInput}
          placeholder={t('workout.exerciseNotesPlaceholder')}
          placeholderTextColor={palette.textMuted}
          multiline
          maxLength={1000}
        />
        <TouchableOpacity
          accessibilityRole="button"
          aria-expanded={showSides}
          onPress={() => setShowSides(!showSides)}
          style={styles.sidesButton}
        >
          <Text style={styles.sidesLabel}>{t('workout.sides')}</Text>
          <Ionicons name={showSides ? 'chevron-up' : 'chevron-down'} size={14} color={palette.textSecondary} />
        </TouchableOpacity>
      </View>

      <View
        style={[styles.tableRow, styles.tableHeaderRow]}
        onLayout={(event) => setTableRowWidth(event.nativeEvent.layout.width)}
      >
        <Text style={[styles.headerLabel, styles.cellSet, styles.headerSetLabel]}>{t('workout.setHeader')}</Text>
        {!tableLayout.stackPrevious ? <Text
          style={[
            styles.headerLabel,
            styles.cellPrevious,
            { width: previousColumnWidth },
          ]}
        >
          {t('workout.previousHeader')}
        </Text> : null}
        <Text style={[styles.headerLabel, styles.cellKg]}>kg</Text>
        <Text style={[styles.headerLabel, styles.cellReps]}>{t('workout.repsHeader')}</Text>
        <Text style={[styles.headerLabel, styles.cellRir]}>{t('workout.rirHeader')}</Text>
        <View style={styles.cellCheck}>
          <Ionicons name="checkmark" size={15} color={palette.textMuted} />
        </View>
      </View>

      {exercise.sets.map((setItem, setRowIndex) => {
        const previousSet = previousSetForRow(
          previousSets,
          setItem.set_number,
          setRowIndex
        );
        const previousLabel = formatPreviousSetLabel(previousSet);
        const setTypeLabel =
          setItem.set_type === 'warmup' ? 'W'
          : setItem.set_type === 'drop' ? 'D'
          : setItem.set_type === 'failure' ? 'F'
          : '';
        const setTypeColor =
          setItem.set_type === 'warmup' ? palette.setTypeWarmup
          : setItem.set_type === 'drop' ? palette.setTypeDrop
          : setItem.set_type === 'failure' ? palette.setTypeFailure
          : palette.textMuted;
        const nextSetType: 'normal' | 'warmup' | 'drop' | 'failure' =
          setItem.set_type === 'normal' ? 'warmup'
          : setItem.set_type === 'warmup' ? 'drop'
          : setItem.set_type === 'drop' ? 'failure'
          : 'normal';

        const requestDelete = () => {
          if (exercise.sets.length <= 1) {
            showAlert(showToast, t('workout.deleteSetTitle'), t('workout.deleteSetKeepOne'), 'error');
            return;
          }
          onDelete({ exerciseId: exercise.id, setId: setItem.id, setNumber: setItem.set_number ?? 0 });
        };
        const isRecordBreakingSet = recordSetIds.has(setItem.id);

        const previousCell = previousSet ? (
          <TouchableOpacity
            style={tableLayout.stackPrevious ? styles.previousBelowButton : [styles.cellPrevious, styles.previousColumnButton, { width: previousColumnWidth }]}
            activeOpacity={ACTIVE_OPACITY}
            onPress={() => {
              if (typeof previousSet.weight === 'number' && Number.isFinite(previousSet.weight)) {
                updateSetInput(exercise.id, setItem.id, 'weightInput', String(previousSet.weight));
              }
              if (typeof previousSet.reps === 'number' && Number.isFinite(previousSet.reps)) {
                updateSetInput(exercise.id, setItem.id, 'repsInput', String(Math.trunc(previousSet.reps)));
              }
              if (typeof previousSet.rir === 'number' && Number.isFinite(previousSet.rir)) {
                updateSetInput(exercise.id, setItem.id, 'rirInput', String(previousSet.rir));
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={t('workout.fillFromPrevious', { result: previousLabel })}
          >
            {tableLayout.stackPrevious && <Ionicons name="copy-outline" size={14} color={palette.textMuted} />}
            <Text
              style={[
                styles.previousCellText,
                styles.copyLabel,
                tableLayout.stackPrevious ? styles.previousBelowText : { fontSize: Math.max(12, previousLabelFontSize(previousLabel)) },
              ]}
              numberOfLines={1}
            >
              {tableLayout.stackPrevious ? `${t('workout.previousHeader')}: ${previousLabel}` : previousLabel}
            </Text>
          </TouchableOpacity>
        ) : (
          <Text
            style={[
              styles.previousCellText,
              styles.cellPrevious,
              { width: previousColumnWidth, fontSize: previousLabelFontSize('—') },
            ]}
            numberOfLines={1}
          >
            —
          </Text>
        );

        return (
          <View key={setItem.id} style={styles.setRowWrapper}>
            <Pressable
              style={[
                styles.tableRow,
                setItem.completed && styles.completedRow,
                isRecordBreakingSet && styles.recordRow,
              ]}
              onLongPress={requestDelete}
              delayLongPress={280}
              accessibilityHint={t('workout.deleteSetHint')}
            >
              <TouchableOpacity
                style={styles.cellSet}
                activeOpacity={ACTIVE_OPACITY}
                onPress={() => updateSetType(exercise.id, setItem.id, nextSetType)}
                onLongPress={requestDelete}
                delayLongPress={280}
                accessibilityRole="button"
                accessibilityLabel={t('accessibility.changeSetType', { defaultValue: 'Change set type' })}
                hitSlop={HIT_SLOP}
              >
                <Text style={styles.setNumberText}>{setItem.set_number ?? '-'}</Text>
                {!showSides && setItem.side !== 'both' ? (
                  <Text style={styles.sideLabel}>{t(setItem.side === 'left' ? 'workout.sideLeft' : 'workout.sideRight')}</Text>
                ) : null}
                {setTypeLabel ? (
                  <Text style={[styles.setSideBadge, { color: setTypeColor }]}>{setTypeLabel}</Text>
                ) : null}
              </TouchableOpacity>

              {!tableLayout.stackPrevious ? previousCell : null}

              <TextInput
                accessibilityLabel={t('accessibility.weightInput', { defaultValue: 'Weight' })}
                value={setItem.weightInput}
                onFocus={() => markExerciseInteracted(exercise.id)}
                onChangeText={(value) => updateSetInput(exercise.id, setItem.id, 'weightInput', value)}
                style={[styles.numericInput, styles.kgInput, setItem.completed && styles.numericInputCompleted]}
                keyboardType="decimal-pad"
                placeholder={typeof previousSet?.weight === 'number' && previousSet.weight > 0 ? String(previousSet.weight) : '0'}
                placeholderTextColor={palette.textMuted}
              />

              <TextInput
                accessibilityLabel={t('accessibility.repsInput', { defaultValue: 'Reps' })}
                value={setItem.repsInput}
                onFocus={() => markExerciseInteracted(exercise.id)}
                onChangeText={(value) => updateSetInput(exercise.id, setItem.id, 'repsInput', value)}
                style={[styles.numericInput, styles.cellReps, setItem.completed && styles.numericInputCompleted]}
                keyboardType="numeric"
                placeholder={typeof previousSet?.reps === 'number' && previousSet.reps > 0 ? String(Math.trunc(previousSet.reps)) : '0'}
                placeholderTextColor={palette.textMuted}
              />

              <TextInput
                accessibilityLabel={t('accessibility.rirInput', { defaultValue: 'RIR' })}
                value={setItem.rirInput}
                onFocus={() => markExerciseInteracted(exercise.id)}
                onChangeText={(value) => updateSetInput(exercise.id, setItem.id, 'rirInput', value)}
                style={[styles.numericInput, styles.cellRir, setItem.completed && styles.numericInputCompleted]}
                keyboardType="decimal-pad"
                placeholder={typeof previousSet?.rir === 'number' && previousSet.rir >= 0 ? String(previousSet.rir) : '0'}
                placeholderTextColor={palette.textMuted}
              />

              <View style={styles.cellCheck}>
                <TouchableOpacity
                  style={[styles.checkButton, setItem.completed && styles.checkButtonCompleted]}
                  activeOpacity={ACTIVE_OPACITY}
                  onPress={() => onToggle(exercise, setItem, previousSet)}
                  accessibilityRole="button"
                  accessibilityLabel={setItem.completed ? t('accessibility.markSetIncomplete', { defaultValue: 'Mark set incomplete' }) : t('accessibility.markSetComplete', { defaultValue: 'Mark set complete' })}
                  hitSlop={HIT_SLOP}
                >
                  <Ionicons
                    name={setItem.completed ? 'checkmark-circle' : 'ellipse-outline'}
                    size={22}
                    color={
                      isRecordBreakingSet
                        ? palette.warningText
                        : setItem.completed
                          ? palette.successLight
                          : palette.textMuted
                    }
                  />
                </TouchableOpacity>
              </View>
            </Pressable>

            {tableLayout.stackPrevious && previousSet ? (
              <View style={styles.previousBelowRow}>{previousCell}</View>
            ) : null}

            {isRecordBreakingSet ? (
              <Reanimated.View
                entering={FadeInDown.duration(220)}
                style={styles.recordBanner}
                accessibilityLiveRegion="polite"
              >
                <Ionicons name="trophy" size={13} color={palette.warningText} />
                <Text style={styles.recordBannerText}>{t('workout.newRecord')}</Text>
              </Reanimated.View>
            ) : null}

            {showSides ? <View
              style={styles.sideToggleRow}
              accessibilityRole="radiogroup"
              accessibilityLabel={t('workout.sidesForSet', { number: setItem.set_number })}
            >
              {([
                { key: 'both' as const, label: t('workout.sideBoth') },
                { key: 'left' as const, label: t('workout.sideLeft') },
                { key: 'right' as const, label: t('workout.sideRight') },
              ]).map((option) => {
                const isActive = setItem.side === option.key;
                return (
                  <TouchableOpacity
                    key={`${setItem.id}-${option.key}`}
                    style={[styles.sideToggleChip, isActive && styles.sideToggleChipActive]}
                    activeOpacity={ACTIVE_OPACITY}
                    onPress={() => updateSetSide(exercise.id, setItem.id, option.key)}
                    accessibilityRole="radio"
                    aria-checked={isActive}
                  >
                    <Text style={[styles.sideToggleText, isActive && styles.sideToggleTextActive]}>
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View> : null}
          </View>
        );
      })}

      <TouchableOpacity
        style={styles.addSetButton}
        activeOpacity={ACTIVE_OPACITY}
        onPress={() => addSet(exercise.id)}
        accessibilityRole="button"
        accessibilityLabel={t('accessibility.addSet', { defaultValue: 'Add set' })}
      >
        <Ionicons name="add" size={16} color={palette.textSecondary} />
        <Text style={styles.addSetText}>{t('workout.addSetAction')}</Text>
      </TouchableOpacity>
    </>
  );
}

const styles = StyleSheet.create({
  tools: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: palette.rowSeparator,
    marginBottom: 6,
  },
  sidesButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    minHeight: 44,
  },
  sidesLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: palette.textSecondary,
  },
  sideLabel: {
    fontSize: 11,
    color: palette.accentLight,
    fontWeight: '700',
  },
  copyLabel: {
    color: palette.accentLight,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: WORKOUT_TABLE_COLUMNS.padding,
    columnGap: WORKOUT_TABLE_COLUMNS.gap,
    borderBottomWidth: 1,
    borderBottomColor: palette.rowSeparator,
    minWidth: 0,
    overflow: 'hidden',
  },
  setRowWrapper: {
    marginBottom: 2,
  },
  sideToggleRow: {
    flexDirection: 'row',
    columnGap: 6,
    paddingLeft: 38,
    paddingBottom: 6,
    paddingTop: 2,
  },
  sideToggleChip: {
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
  },
  sideToggleChipActive: {
    borderColor: palette.accent,
    backgroundColor: palette.chipFillSelected,
  },
  sideToggleText: {
    color: palette.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  sideToggleTextActive: {
    color: palette.textPrimary,
  },
  tableHeaderRow: {
    borderBottomWidth: 1,
    borderColor: palette.rowSeparator,
    marginBottom: 4,
  },
  headerLabel: {
    color: palette.textMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  headerSetLabel: {
    minHeight: 0,
  },
  completedRow: {
    backgroundColor: palette.completedRowBg,
    borderRadius: Radius.md,
  },
  recordRow: {
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
    borderRadius: Radius.md,
  },
  recordBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    alignSelf: 'flex-start',
    marginTop: 4,
    marginLeft: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.32)',
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
  },
  recordBannerText: {
    color: palette.warningText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  cellSet: {
    width: WORKOUT_TABLE_COLUMNS.set,
    minWidth: WORKOUT_TABLE_COLUMNS.set,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    minHeight: 44,
  },
  setNumberText: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  setSideBadge: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    marginTop: 1,
  },
  exerciseNotesInput: {
    minHeight: 44,
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 6,
    paddingVertical: 8,
    color: palette.textPrimary,
    fontSize: 13,
    lineHeight: 18,
  },
  previousBelowRow: {
    marginTop: 4,
    marginLeft: WORKOUT_TABLE_COLUMNS.set + WORKOUT_TABLE_COLUMNS.gap,
  },
  previousBelowButton: {
    minHeight: 44,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 8,
    borderRadius: Radius.md,
    paddingHorizontal: 10,
    backgroundColor: palette.bgAlt,
  },
  previousBelowText: {
    flexShrink: 1,
    fontSize: 13,
  },
  previousColumnButton: {
    minHeight: 44,
  },
  cellPrevious: {
    flexGrow: 0,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previousCellText: {
    color: palette.textMuted,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  cellKg: {
    flex: 1.15,
    minWidth: WORKOUT_TABLE_COLUMNS.weight,
  },
  kgInput: {
    flex: 1.15,
    minWidth: WORKOUT_TABLE_COLUMNS.weight,
  },
  cellReps: {
    flex: 0.95,
    minWidth: WORKOUT_TABLE_COLUMNS.reps,
  },
  cellRir: {
    flex: 0.95,
    minWidth: WORKOUT_TABLE_COLUMNS.rir,
  },
  numericInput: {
    flex: 1,
    height: 44,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.inputStroke,
    backgroundColor: palette.inputFill,
    color: palette.textPrimary,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    paddingHorizontal: 2,
    fontVariant: ['tabular-nums'],
    minWidth: 0,
    flexShrink: 1,
  },
  numericInputCompleted: {
    borderColor: palette.completedBorder,
    backgroundColor: palette.completedFill,
  },
  cellCheck: {
    width: WORKOUT_TABLE_COLUMNS.complete,
    minWidth: WORKOUT_TABLE_COLUMNS.complete,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkButton: {
    width: WORKOUT_TABLE_COLUMNS.complete,
    height: 44,
    minWidth: WORKOUT_TABLE_COLUMNS.complete,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.inputStroke,
    backgroundColor: palette.inputFill,
  },
  checkButtonCompleted: {
    backgroundColor: palette.completedFill,
    borderColor: palette.completedBorder,
  },
  addSetButton: {
    marginTop: 4,
    minHeight: 44,
    borderRadius: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: palette.rowSeparator,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    columnGap: 6,
  },
  addSetText: {
    color: palette.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
});
