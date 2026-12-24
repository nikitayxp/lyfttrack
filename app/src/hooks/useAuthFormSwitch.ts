import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useRef } from 'react';

export function useAuthFormSwitch(target: 'sign-in' | 'sign-up') {
  const navigation = useNavigation();
  const switching = useRef(false);

  useFocusEffect(useCallback(() => {
    switching.current = false;
  }, []));

  return () => {
    if (switching.current) {
      return;
    }
    switching.current = true;
    const state = navigation.getState();
    if (state && state.routes[state.index - 1]?.name === target) {
      router.back();
      return;
    }
    router.push(`/(auth)/${target}`);
  };
}
