import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { Radius } from '@/constants/Styles';
import { Colors } from '@/constants/theme';
import type { WorkoutSetSide } from '@/services/workoutSession.types';

const palette = Colors.dark;

type SetRow = {
  id: string;
  number: number | null;
  side: WorkoutSetSide;
  weight: string;
  reps: string;
  rir: string;
  type: string;
  isRecord: boolean;
};

type Props = {
  notes: string | null;
  isOwnWorkout: boolean;
  rows: SetRow[];
};

export function WorkoutDetailSets({ notes, isOwnWorkout, rows }: Props) {
  const { t } = useTranslation();

  return (
    <>
      {isOwnWorkout && notes?.trim() ? (
        <Text style={styles.notes} selectable>{notes}</Text>
      ) : null}
      <View style={[styles.tableRow, styles.tableHeaderRow]}>
        <Text style={[styles.headerCell, styles.cellSet, styles.setHeading]}>{t('workoutDetails.tableSet')}</Text>
        <Text style={[styles.headerCell, styles.cellKg]}>kg</Text>
        <Text style={[styles.headerCell, styles.cellReps]}>{t('workoutDetails.tableReps')}</Text>
        <Text style={[styles.headerCell, styles.cellRir]}>{t('workoutDetails.tableRir')}</Text>
      </View>

      {rows.map((setItem) => {
        const { isRecord } = setItem;

        return (
          <View key={setItem.id} style={[styles.tableRow, isRecord && styles.recordRow]}>
            <View style={styles.cellSet}>
              <View style={styles.setNumberCell}>
                {isRecord ? <Ionicons name="trophy" size={12} color={palette.warningText} /> : null}
                <Text
                  style={[styles.valueCell, isRecord && styles.valueCellRecord]}
                  accessibilityLabel={
                    isRecord
                      ? t('workoutDetails.recordSetAccessibility', { set: setItem.number ?? 0 })
                      : undefined
                  }
                >
                  {setItem.number ?? '—'}
                </Text>
                {setItem.side === 'left' ? <Text style={styles.side}>{t('workoutDetails.leftSide')}</Text> : null}
                {setItem.side === 'right' ? <Text style={styles.side}>{t('workoutDetails.rightSide')}</Text> : null}
              </View>
              <Text style={styles.setType}>{setItem.type}</Text>
            </View>
            <Text style={[styles.valueCell, styles.cellKg, isRecord && styles.valueCellRecord]}>
              {setItem.weight}
            </Text>
            <Text style={[styles.valueCell, styles.cellReps, isRecord && styles.valueCellRecord]}>
              {setItem.reps}
            </Text>
            <Text style={[styles.valueCell, styles.cellRir]}>{setItem.rir}</Text>
          </View>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  notes: {
    color: palette.textPrimary,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 10,
  },
  tableHeaderRow: {
    borderRadius: 11,
    backgroundColor: palette.surfaceAlt,
    borderWidth: 1,
    borderColor: palette.inputStroke,
    marginBottom: 4,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: palette.inputFill,
  },
  headerCell: {
    color: palette.labelMuted,
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
    textTransform: 'uppercase',
    letterSpacing: 0.25,
  },
  valueCell: {
    color: palette.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  cellSet: {
    flex: 2,
    minWidth: 102,
  },
  setHeading: {
    textAlign: 'left',
  },
  setNumberCell: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 4,
  },
  side: {
    color: palette.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  setType: {
    color: palette.labelMuted,
    fontSize: 12,
    marginTop: 2,
  },
  recordRow: {
    backgroundColor: 'rgba(251, 191, 36, 0.10)',
    borderRadius: Radius.sm,
  },
  valueCellRecord: {
    color: palette.warningText,
  },
  cellKg: {
    flex: 1.4,
  },
  cellReps: {
    flex: 1,
  },
  cellRir: {
    flex: 0.85,
  },
});
