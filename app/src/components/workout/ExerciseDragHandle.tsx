import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Colors } from '@/constants/Colors';

type Props = {
  index: number;
  name: string;
  begin: (index: number, localY: number) => void;
  drag: (dy: number) => void;
  end: (commit: boolean) => void;
};

export function ExerciseDragHandle({ index, name, begin, drag, end }: Props) {
  const { t } = useTranslation();
  const origin = useRef(0);

  return (
    <View
      onStartShouldSetResponder={() => true}
      onResponderGrant={event => {
        origin.current = event.nativeEvent.pageY;
        begin(index, event.nativeEvent.locationY + 12);
      }}
      onResponderMove={event => drag(event.nativeEvent.pageY - origin.current)}
      onResponderRelease={() => end(true)}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={() => end(false)}
      accessibilityLabel={t('accessibility.dragExercise', { name })}
      style={styles.handle}
    >
      <Ionicons name="reorder-three-outline" size={25} color={Colors.dark.textSecondary} />
    </View>
  );
}

const webGesture = Platform.select({ web: { touchAction: 'none' } });

const styles = StyleSheet.create({
  handle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    ...webGesture,
    userSelect: 'none',
    cursor: 'pointer',
  },
});
