import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { DarkTheme, router, Stack, ThemeProvider, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import * as WebBrowser from 'expo-web-browser';
import { useTranslation } from 'react-i18next';
import { Colors } from '@/constants/theme';
import { trainingColors } from '@/constants/trainingColors';
import { AbsoluteFill } from '@/constants/Styles';
import { DEVICE_FRAME, DEVICE_FRAME_WIDTH, isPhoneBrowser } from '@/constants/deviceFrame';
import { applyPendingTermsAcceptance } from '@/services/authService';
import { needsOptionalOnboarding, needsUsernameReview } from '@/services/authSetup';
import { retryAuthSessionBootstrap, subscribeAuthSession } from '@/services/authSessionStore';
import { getWebVisibleViewportHeight } from '@/utils/webVisibleViewport';
import NeuralBackground from '@/components/ui/flow-field-background';
import { SplashLoader } from '@/components/ui/SplashLoader';
import { AppButton } from '@/components/ui/AppButton';
import { MinimizedWorkoutBar } from '@/components/workout/MinimizedWorkoutBar';
import { AppToastHost } from '@/components/common/AppToastHost';
import { ConfirmHost } from '@/components/common/ConfirmHost';
import { PreferencesProvider } from '@/context/PreferencesContext';
import { ConfirmProvider } from '@/context/ConfirmContext';
import { ToastProvider } from '@/context/ToastContext';
import { WorkoutProvider } from '@/context/WorkoutContext';
import type { Session } from '@supabase/supabase-js';

function useWebVisibleViewportHeight(enabled: boolean): number | null {
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }

    const visualViewport = window.visualViewport;
    const viewportStyle = typeof document !== 'undefined' ? document.documentElement.style : null;
    const heightProperty = '--app-visible-viewport-height';
    const topProperty = '--app-visible-viewport-top';
    const previousHeight = viewportStyle?.getPropertyValue(heightProperty);
    const previousTop = viewportStyle?.getPropertyValue(topProperty);

    const update = () => {
      window.scrollTo(0, 0);
      const nextHeight = getWebVisibleViewportHeight(window.innerHeight, visualViewport?.height ?? window.innerHeight);
      setHeight(nextHeight);
      viewportStyle?.setProperty(heightProperty, `${nextHeight}px`);
      viewportStyle?.setProperty(topProperty, `${Math.max(0, visualViewport?.offsetTop ?? 0)}px`);
    };

    update();
    visualViewport?.addEventListener('resize', update);
    visualViewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);

    return () => {
      visualViewport?.removeEventListener('resize', update);
      visualViewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      if (previousHeight) viewportStyle?.setProperty(heightProperty, previousHeight);
      else viewportStyle?.removeProperty(heightProperty);
      if (previousTop) viewportStyle?.setProperty(topProperty, previousTop);
      else viewportStyle?.removeProperty(topProperty);
    };
  }, [enabled]);

  return height;
}

const palette = Colors.dark;
const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: palette.bgPrimary,
    card: palette.bgPrimary,
    text: palette.textPrimary,
    border: palette.border,
    primary: palette.accent,
  },
};

const subscribeToBrowserDevice = () => () => {};
const getPhoneBrowserSnapshot = () => typeof window !== 'undefined' && isPhoneBrowser(window.navigator);
const getServerPhoneBrowserSnapshot = () => false;

const webViewportFill: ViewStyle = {
  width: '100%',
  height: '100%',
  overflow: 'hidden',
};

const desktopShellWebShadow = {
  boxShadow: '0px 24px 64px rgba(0, 0, 0, 0.42)',
} as any;

WebBrowser.maybeCompleteAuthSession();

const AUTH_SIGN_IN_ROUTE = '/(auth)/sign-in';
const AUTHENTICATED_HOME_ROUTE = '/(tabs)';

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: palette.bgPrimary,
  },
  webRoot: {
    flex: 1,
    position: 'relative',
    backgroundColor: palette.bgPrimary,
  },
  activeWorkoutWebRoot: {
    backgroundColor: trainingColors.bgPrimary,
  },
  webRootDesktop: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  safeArea: {
    flex: 1,
  },
  safeAreaWeb: {
    flex: 1,
    width: '100%',
    height: '100%',
    minHeight: '100%',
    backgroundColor: palette.bgPrimary,
  },
  webFlowLayer: {
    ...AbsoluteFill,
    zIndex: 0,
  },
  pointerEventsNone: {
    pointerEvents: 'none' as any,
  },
  webBlueAuraTop: {
    position: 'absolute',
    width: 520,
    height: 520,
    borderRadius: 520,
    top: -220,
    left: -120,
    opacity: 0.36,
    zIndex: 1,
    pointerEvents: 'none' as any,
  },
  webBlueAuraBottom: {
    position: 'absolute',
    width: 560,
    height: 560,
    borderRadius: 560,
    bottom: -250,
    right: -140,
    opacity: 0.28,
    zIndex: 1,
    pointerEvents: 'none' as any,
  },
  deviceMockup: {
    width: DEVICE_FRAME_WIDTH,
    height: DEVICE_FRAME.height,
    maxHeight: `calc(var(--app-visible-viewport-height, 100vh) * ${DEVICE_FRAME.maxHeightVh / 100})` as ViewStyle['maxHeight'],
    margin: 'auto' as any,
    backgroundColor: palette.bgPrimary,
    borderRadius: DEVICE_FRAME.radius,
    overflow: 'hidden',
    borderWidth: DEVICE_FRAME.border,
    borderColor: palette.surfaceAlt,
    zIndex: 10,
    alignSelf: 'center',
    shadowColor: palette.bgPrimary,
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.34,
    shadowRadius: 28,
    elevation: 20,
    transform: [{ translateY: 0 }],
  },
  mobileAppFrame: {
    flex: 1,
    width: '100%',
    height: '100%',
    minHeight: 0,
  },
  authGuardLoadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authRecovery: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 32,
    gap: 16,
  },
  authRecoveryText: {
    color: palette.textSecondary,
    textAlign: 'center',
  },
});

export default function RootLayout() {
  const { t } = useTranslation();
  const isWeb = Platform.OS === 'web';
  const phoneBrowser = useSyncExternalStore(subscribeToBrowserDevice, getPhoneBrowserSnapshot, getServerPhoneBrowserSnapshot);
  const showsDeviceFrame = isWeb && !phoneBrowser;
  const webVisibleViewportHeight = useWebVisibleViewportHeight(isWeb);
  const segments: readonly string[] = useSegments();
  const rootSegment = String(segments[0] ?? '');
  const childSegment = String(segments[1] ?? '');
  const [session, setSession] = useState<Session | null>(null);
  const [isAuthBootstrapPending, setIsAuthBootstrapPending] = useState(true);
  const [hasAuthBootstrapTimedOut, setHasAuthBootstrapTimedOut] = useState(false);
  const isTabsRoute = rootSegment === '(tabs)';
  const isActiveWorkoutRoute = rootSegment === 'workout' && childSegment === 'active';
  const inAuthGroup = rootSegment === '(auth)';
  const isOAuthCallbackRoute = rootSegment === 'callback' || childSegment === 'callback';
  const isResetPasswordRoute = inAuthGroup && childSegment === 'reset-password';
  const isVerifyEmailChangeRoute = inAuthGroup && childSegment === 'verify-email-change';
  const isCompleteProfileRoute = inAuthGroup && childSegment === 'complete-profile';
  const isOnboardingRoute = inAuthGroup && childSegment === 'onboarding';
  const isLegalRoute = rootSegment === 'legal';
  const isAuthLikeRoute = inAuthGroup || isOAuthCallbackRoute;
  const safeAreaStyle = isWeb ? styles.safeAreaWeb : styles.safeArea;

  useEffect(() => {
    if (!isWeb || typeof document === 'undefined') {
      return;
    }

    const html = document.documentElement;
    const body = document.body;
    const root = document.getElementById('root');

    const previous = {
      htmlHeight: html.style.height,
      htmlMinHeight: html.style.minHeight,
      htmlBackground: html.style.backgroundColor,
      htmlOverflow: html.style.overflow,
      htmlOverscrollBehavior: html.style.overscrollBehavior,
      bodyHeight: body.style.height,
      bodyMinHeight: body.style.minHeight,
      bodyMargin: body.style.margin,
      bodyBackground: body.style.backgroundColor,
      bodyOverflow: body.style.overflow,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
      bodyPosition: body.style.position,
      bodyInset: body.style.inset,
      bodyWidth: body.style.width,
      bodyTouchAction: body.style.touchAction,
      rootHeight: root?.style.height ?? '',
      rootMinHeight: root?.style.minHeight ?? '',
      rootDisplay: root?.style.display ?? '',
      rootFlexDirection: root?.style.flexDirection ?? '',
      rootBackground: root?.style.backgroundColor ?? '',
      rootOverflow: root?.style.overflow ?? '',
    };

    html.style.height = '100%';
    html.style.minHeight = '100%';
    html.style.backgroundColor = palette.bgPrimary;
    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';

    body.style.height = '100%';
    body.style.minHeight = '100%';
    body.style.margin = '0';
    body.style.backgroundColor = palette.bgPrimary;
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';

    if (!showsDeviceFrame) {
      body.style.position = 'fixed';
      body.style.inset = '0';
      body.style.width = '100%';
      body.style.touchAction = 'manipulation';
    }

    if (root) {
      root.style.height = '100%';
      root.style.minHeight = '100%';
      root.style.display = 'flex';
      root.style.flexDirection = 'column';
      root.style.backgroundColor = palette.bgPrimary;
      root.style.overflow = 'hidden';
    }

    return () => {
      html.style.height = previous.htmlHeight;
      html.style.minHeight = previous.htmlMinHeight;
      html.style.backgroundColor = previous.htmlBackground;
      html.style.overflow = previous.htmlOverflow;
      html.style.overscrollBehavior = previous.htmlOverscrollBehavior;

      body.style.height = previous.bodyHeight;
      body.style.minHeight = previous.bodyMinHeight;
      body.style.margin = previous.bodyMargin;
      body.style.backgroundColor = previous.bodyBackground;
      body.style.overflow = previous.bodyOverflow;
      body.style.overscrollBehavior = previous.bodyOverscrollBehavior;
      body.style.position = previous.bodyPosition;
      body.style.inset = previous.bodyInset;
      body.style.width = previous.bodyWidth;
      body.style.touchAction = previous.bodyTouchAction;

      if (root) {
        root.style.height = previous.rootHeight;
        root.style.minHeight = previous.rootMinHeight;
        root.style.display = previous.rootDisplay;
        root.style.flexDirection = previous.rootFlexDirection;
        root.style.backgroundColor = previous.rootBackground;
        root.style.overflow = previous.rootOverflow;
      }
    };
  }, [isWeb, showsDeviceFrame]);

  useEffect(() => {
    if (!isWeb || typeof document === 'undefined') {
      return;
    }

    document.body.classList.toggle('desktop-mockup-active', showsDeviceFrame);

    return () => {
      document.body.classList.remove('desktop-mockup-active');
    };
  }, [isWeb, showsDeviceFrame]);

  useEffect(() => subscribeAuthSession((next, event) => {
    setSession(next.session);
    setIsAuthBootstrapPending(next.isPending);
    setHasAuthBootstrapTimedOut(next.hasTimedOut);
    if (event === 'SIGNED_IN' && next.session) {
      void applyPendingTermsAcceptance();
    }
  }), []);

  useEffect(() => {
    if (isAuthBootstrapPending) {
      return;
    }

    if (session) {
      // Stay on reset / email-change flows. Do NOT stay on /callback — after
      // setSession the guard must send the user to complete-profile / onboarding / tabs.
      if (isResetPasswordRoute || isVerifyEmailChangeRoute) {
        return;
      }

      if (needsUsernameReview(session.user)) {
        if (!isCompleteProfileRoute) {
          router.replace('/(auth)/complete-profile');
        }
        return;
      }

      if (needsOptionalOnboarding(session.user)) {
        if (!isOnboardingRoute) {
          router.replace('/(auth)/onboarding');
        }
        return;
      }

      if (isAuthLikeRoute) {
        router.replace(AUTHENTICATED_HOME_ROUTE);
      }

      return;
    }

    if (!isAuthLikeRoute && !isLegalRoute) {
      router.replace(AUTH_SIGN_IN_ROUTE);
    }
  }, [
    isAuthBootstrapPending,
    isAuthLikeRoute,
    isCompleteProfileRoute,
    isLegalRoute,
    isOAuthCallbackRoute,
    isOnboardingRoute,
    isResetPasswordRoute,
    isVerifyEmailChangeRoute,
    session,
  ]);

  if (isAuthBootstrapPending) {
    return (
      <View style={styles.root}>
        <SplashLoader />
        {hasAuthBootstrapTimedOut ? (
          <View style={styles.authRecovery}>
            <Text style={styles.authRecoveryText}>{t('auth.bootstrapSlow')}</Text>
            <AppButton label={t('common.retry')} onPress={retryAuthSessionBootstrap} />
          </View>
        ) : null}
        <StatusBar style="light" />
      </View>
    );
  }

  const layout = (
    <PreferencesProvider>
      <ToastProvider>
        <ConfirmProvider>
          <WorkoutProvider currentUserId={session?.user.id ?? null}>
            <View style={safeAreaStyle} testID="app-safe-area">
              <ThemeProvider value={navigationTheme}>
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: {
                    backgroundColor: palette.bgPrimary,
                  },
                }}
              >
                <Stack.Screen name="(auth)" options={{ headerShown: false }} />
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen
                  name="workout/active"
                  options={{
                    headerShown: false,
                    presentation: isWeb ? 'card' : 'fullScreenModal',
                    animation: 'slide_from_bottom',
                    statusBarStyle: 'light',
                  }}
                />
                <Stack.Screen
                  name="workout/[id]"
                  options={{
                    headerShown: false,
                    animation: 'slide_from_right',
                    statusBarStyle: 'light',
                  }}
                />
                <Stack.Screen
                  name="workout/edit/[id]"
                  options={{
                    headerShown: false,
                    animation: 'slide_from_right',
                    statusBarStyle: 'light',
                  }}
                />
                <Stack.Screen
                  name="exercise/[id]"
                  options={{
                    headerShown: false,
                    animation: 'slide_from_right',
                    statusBarStyle: 'light',
                  }}
                />
                <Stack.Screen
                  name="legal/terms"
                  options={{
                    headerShown: false,
                    animation: 'slide_from_right',
                    statusBarStyle: 'light',
                  }}
                />
                <Stack.Screen
                  name="legal/privacy"
                  options={{
                    headerShown: false,
                    animation: 'slide_from_right',
                    statusBarStyle: 'light',
                  }}
                />
              </Stack>
              <MinimizedWorkoutBar visible={isTabsRoute} />
              <AppToastHost aboveTabBar={isTabsRoute} />
              <ConfirmHost />
              </ThemeProvider>
            </View>
          </WorkoutProvider>
        </ConfirmProvider>
      </ToastProvider>
    </PreferencesProvider>
  );

  if (isWeb) {
    const visibleWebShellStyle: ViewStyle = {
      height: webVisibleViewportHeight ?? '100dvh',
      maxHeight: webVisibleViewportHeight ?? '100dvh',
      top: 'var(--app-visible-viewport-top, 0px)',
      overflow: 'hidden',
    };

    return (
      <View
        testID="app-web-shell"
        style={[
          styles.webRoot,
          showsDeviceFrame && styles.webRootDesktop,
          isActiveWorkoutRoute && styles.activeWorkoutWebRoot,
          webViewportFill,
          visibleWebShellStyle,
        ]}
      >
        {!isActiveWorkoutRoute ? (
          <>
            <View style={[styles.webFlowLayer, styles.pointerEventsNone]}>
              <NeuralBackground color="#3B82F6" trailOpacity={0.12} speed={0.35} />
            </View>

            <LinearGradient
              colors={['rgba(59,130,246,0.50)', 'rgba(59,130,246,0.00)']}
              start={{ x: 0.4, y: 0.2 }}
              end={{ x: 0.85, y: 0.9 }}
              style={[styles.webBlueAuraTop, styles.pointerEventsNone]}
            />

            <LinearGradient
              colors={['rgba(56,189,248,0.42)', 'rgba(56,189,248,0.00)']}
              start={{ x: 0.2, y: 0.15 }}
              end={{ x: 0.8, y: 0.85 }}
              style={[styles.webBlueAuraBottom, styles.pointerEventsNone]}
            />
          </>
        ) : null}

        <View
          testID={showsDeviceFrame ? 'app-device-frame' : 'app-mobile-frame'}
          style={showsDeviceFrame ? [styles.deviceMockup, desktopShellWebShadow] : styles.mobileAppFrame}
        >
          {layout}
        </View>
        <StatusBar style="light" />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {layout}
      <StatusBar style="light" />
    </View>
  );
}
