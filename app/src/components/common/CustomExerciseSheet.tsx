import { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { DismissibleBottomSheet } from '@/components/common/DismissibleBottomSheet';
import { Colors } from '@/constants/Colors';
import {
  EXERCISE_EQUIPMENT_OPTIONS,
  EXERCISE_EQUIPMENT_TRANSLATION_KEY,
  EXERCISE_MUSCLE_OPTIONS,
  EXERCISE_MUSCLE_TRANSLATION_KEY,
} from '@/constants/exerciseCatalog';
import type { ExerciseEquipmentKey, ExerciseMuscleKey } from '@/constants/exerciseCatalog';
import { ACTIVE_OPACITY, Radius } from '@/constants/Styles';
import { useAppToast } from '@/context/ToastContext';
import { createExercise } from '@/services/exerciseCatalogService';
import type { ExerciseCatalogItem } from '@/services/exerciseCatalogService';
import { getErrorMessage } from '@/services/workoutService';
import { INPUT_LIMITS, sanitizeText } from '@/utils/inputValidation';
import { showAlert } from '@/utils/showAlert';

const palette = Colors.dark;

type CustomExerciseSheetProps = {
  visible: boolean;
  onClose: () => void;
  onCreated: (exercise: ExerciseCatalogItem) => void | Promise<void>;
  variant?: 'library' | 'template' | 'active';
  sheetStyle?: StyleProp<ViewStyle>;
};

export function CustomExerciseSheet({
  visible, onClose, onCreated, variant = 'library', sheetStyle,
}: CustomExerciseSheetProps) {
  const { t } = useTranslation();
  const { showToast } = useAppToast();
  const [name, setName] = useState('');
  const [muscle, setMuscle] = useState<ExerciseMuscleKey | null>(null);
  const [equipment, setEquipment] = useState<ExerciseEquipmentKey | null>(null);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const active = variant === 'active';
  const form = formStyles[variant];

  async function submit() {
    if (submitting.current) {
      return;
    }
    const normalizedName = sanitizeText(name, { maxLength: INPUT_LIMITS.nameMax, allowEmpty: false });
    if (!normalizedName || !muscle || !equipment) {
      const validationKey = !normalizedName ? 'validation.exerciseNameRequired'
        : !muscle ? 'validation.selectMuscleGroup' : 'validation.selectEquipment';
      showAlert(showToast, t('validation.title'), t(validationKey), 'error');
      return;
    }

    submitting.current = true;
    setSaving(true);
    try {
      const exercise = await createExercise({ name: normalizedName, muscleGroup: muscle, equipment });
      setName('');
      setMuscle(null);
      setEquipment(null);
      onClose();
      await onCreated(exercise);
    } catch (error) {
      showAlert(showToast, t('exercise.errors.create'), getErrorMessage(error), 'error');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function renderOptions<Key extends string>(
    label: string,
    options: readonly Key[],
    labels: Record<Key, string>,
    selected: Key | null,
    select: (key: Key) => void
  ) {
    return (
      <>
        <Text style={form.optionLabel}>{label}</Text>
        <View style={form.optionGrid}>
          {options.map(key => {
            const isSelected = selected === key;
            const option = t(labels[key]);
            return (
              <TouchableOpacity
                key={key}
                style={[form.optionChip, isSelected && form.optionChipSelected]}
                onPress={() => select(key)}
                activeOpacity={ACTIVE_OPACITY}
                accessibilityRole="button"
                accessibilityLabel={option}
                accessibilityState={{ selected: isSelected }}
              >
                <Text style={[form.optionText, isSelected && form.optionTextSelected]}>{option}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </>
    );
  }

  return (
    <DismissibleBottomSheet visible={visible} onClose={onClose} scrollable={active} sheetStyle={sheetStyle}>
      <Text style={form.title}>{t('workout.createExercise')}</Text>
      <TextInput
        accessibilityLabel={active
          ? t('accessibility.newExerciseName', { defaultValue: 'New exercise name' })
          : t('accessibility.exerciseName', { defaultValue: 'Exercise name' })}
        value={name}
        onChangeText={value => setName(value.slice(0, INPUT_LIMITS.nameMax))}
        placeholder={t('workout.name')}
        placeholderTextColor={palette.textMuted}
        style={form.input}
        autoCapitalize="words"
        maxLength={INPUT_LIMITS.nameMax}
      />
      {renderOptions(t('workout.muscleGroup'), EXERCISE_MUSCLE_OPTIONS, EXERCISE_MUSCLE_TRANSLATION_KEY, muscle, setMuscle)}
      {renderOptions(t('workout.equipment'), EXERCISE_EQUIPMENT_OPTIONS, EXERCISE_EQUIPMENT_TRANSLATION_KEY, equipment, setEquipment)}
      <View style={form.buttons}>
        <TouchableOpacity
          style={form.cancel}
          onPress={onClose}
          activeOpacity={ACTIVE_OPACITY}
          accessibilityRole="button"
          accessibilityLabel={t('common.cancel')}
        >
          <Text style={form.cancelText}>{t('common.cancel')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[form.create, saving && form.createDisabled]}
          onPress={() => void submit()}
          activeOpacity={ACTIVE_OPACITY}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel={t('common.create')}
        >
          {saving ? <ActivityIndicator size="small" color={active ? palette.bgPrimary : palette.textPrimary} />
            : <Text style={form.createText}>{t('common.create')}</Text>}
        </TouchableOpacity>
      </View>
    </DismissibleBottomSheet>
  );
}

const styles = StyleSheet.create({
  title: {
    color: palette.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 14,
  },
  input: {
    backgroundColor: palette.inputBackground,
    borderWidth: 1,
    borderColor: palette.inputBorder,
    color: palette.textPrimary,
    borderRadius: Radius.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
    fontSize: 15,
    fontWeight: '500',
  },
  buttons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    columnGap: 10,
    marginTop: 6,
  },
  cancel: {
    flex: 1,
    minHeight: 46,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: palette.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.bgPrimary,
  },
  cancelText: {
    color: palette.textSecondary,
    fontSize: 15,
    fontWeight: '700',
  },
  create: {
    flex: 1,
    minHeight: 46,
    borderRadius: Radius.card,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.accent,
  },
  createDisabled: {
    opacity: 0.75,
  },
  createText: {
    color: palette.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  optionLabel: {
    color: palette.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
    marginTop: 4,
    marginLeft: 2,
  },
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  optionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.inputBorder,
    backgroundColor: palette.inputBackground,
  },
  optionChipSelected: {
    borderColor: palette.accent,
    backgroundColor: `${palette.accent}1F`,
  },
  optionText: {
    color: palette.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  optionTextSelected: {
    color: palette.accent,
    fontWeight: '700',
  },
  titleTemplate: {
    color: palette.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 12,
  },
  buttonsTemplate: {
    flexDirection: 'row',
    columnGap: 10,
    marginTop: 10,
    paddingTop: 4,
  },
  cancelTemplate: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: palette.inputBorder,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelTextTemplate: {
    color: palette.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  createTemplate: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.card,
    backgroundColor: palette.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createDisabledTemplate: {
    opacity: 0.7,
  },
  optionLabelTemplate: {
    color: palette.labelMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.35,
    marginBottom: 6,
    marginTop: 2,
  },
  optionGridTemplate: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 8,
    rowGap: 8,
    marginBottom: 10,
  },
  optionChipTemplate: {
    minHeight: 34,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: palette.inputStroke,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  optionChipSelectedTemplate: {
    borderColor: palette.accent,
    backgroundColor: palette.chipFillSelected,
  },
  optionTextTemplate: {
    color: palette.chipText,
    fontSize: 12,
    fontWeight: '700',
  },
  optionTextSelectedTemplate: {
    color: palette.chipTextSelected,
  },
  createTextActive: {
    color: palette.bgPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  optionLabelActive: {
    color: palette.labelMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.35,
    marginBottom: 6,
    marginLeft: 2,
  },
  optionGridActive: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 8,
    rowGap: 8,
    marginBottom: 12,
  },
  optionChipActive: {
    minHeight: 34,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: palette.chipBorder,
    backgroundColor: palette.inputFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
});

const formStyles = {
  library: {
    title: styles.title,
    input: styles.input,
    buttons: styles.buttons,
    cancel: styles.cancel,
    cancelText: styles.cancelText,
    create: styles.create,
    createDisabled: styles.createDisabled,
    createText: styles.createText,
    optionLabel: styles.optionLabel,
    optionGrid: styles.optionGrid,
    optionChip: styles.optionChip,
    optionChipSelected: styles.optionChipSelected,
    optionText: styles.optionText,
    optionTextSelected: styles.optionTextSelected,
  },
  template: {
    title: styles.titleTemplate,
    input: styles.input,
    buttons: styles.buttonsTemplate,
    cancel: styles.cancelTemplate,
    cancelText: styles.cancelTextTemplate,
    create: styles.createTemplate,
    createDisabled: styles.createDisabledTemplate,
    createText: styles.createText,
    optionLabel: styles.optionLabelTemplate,
    optionGrid: styles.optionGridTemplate,
    optionChip: styles.optionChipTemplate,
    optionChipSelected: styles.optionChipSelectedTemplate,
    optionText: styles.optionTextTemplate,
    optionTextSelected: styles.optionTextSelectedTemplate,
  },
  active: {
    title: styles.titleTemplate,
    input: styles.input,
    buttons: styles.buttons,
    cancel: styles.cancel,
    cancelText: styles.cancelText,
    create: styles.create,
    createDisabled: styles.createDisabled,
    createText: styles.createTextActive,
    optionLabel: styles.optionLabelActive,
    optionGrid: styles.optionGridActive,
    optionChip: styles.optionChipActive,
    optionChipSelected: styles.optionChipSelectedTemplate,
    optionText: styles.optionTextTemplate,
    optionTextSelected: styles.optionTextSelectedTemplate,
  },
};
