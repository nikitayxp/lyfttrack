import { getErrorMessage } from '@/services/serviceErrors';
import type { WorkoutFeedItem } from '@/services/workoutCardReadModel';
import { useProfileWorkoutHistory } from '@/hooks/useProfileWorkoutHistory';
import { useWorkoutComments } from '@/hooks/useWorkoutComments';
import { useWorkoutLikes } from '@/hooks/useWorkoutLikes';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  DeviceEventEmitter,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { Colors } from '@/constants/theme';
import { AbsoluteFill, ACTIVE_OPACITY, Radius } from '@/constants/Styles';
import { WORKOUTS_IMPORTED_EVENT } from '@/services/import/importEvents';
import { EmptyState } from '@/components/common/EmptyState';
import { FeedCommentsModal } from '@/components/feed/FeedCommentsModal';
import { WorkoutFeedCard } from '@/components/feed/WorkoutFeedCard';
import { getProfile, type ProfileRow } from '@/services/profileService';
import { addWeight, getWeightHistory, parseBodyWeightInput, type BodyMeasurementEntry } from '@/services/measurementService';
import { getAllTimePRs, type AllTimePR } from '@/services/statsService';
import { getSessionUserOrThrow } from '@/services/authUserService';
import { HistoryJumpBar } from '@/components/history/HistoryJumpBar';
import { getUserWorkoutMonthBuckets, type WorkoutMonthBucket } from '@/services/workoutService';
import { useAppToast } from '@/context/ToastContext';
import { useWorkoutContext } from '@/context/WorkoutContext';
import { useWorkoutDelete, WORKOUT_DELETED_EVENT } from '@/hooks/useWorkoutDelete';
import { TrophyRoom, TrophyRoomPreview } from '@/components/profile/TrophyRoom';
import { BodyWeightChart } from '@/components/profile/BodyWeightChart';
import { sanitizeDecimalText } from '@/utils/inputValidation';
import { showAlert } from '@/utils/showAlert';

const palette = Colors.dark;
const SCREEN_BG = palette.bgPrimary;
const CARD_BG = palette.surface;
const MAX_WEIGHT_HISTORY_ITEMS = 30;

function createWeightUiTraceId(scope: 'profile'): string {
  return `${scope}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function initialsFromName(value: string): string {
  return value
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

function formatWeightKg(value: number | string | null | undefined, language: string): string {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value.replace(',', '.').trim())
        : Number.NaN;

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return '--';
  }

  return parsed.toLocaleString(language, { maximumFractionDigits: 2, useGrouping: false });
}

function formatDateShort(value: string, locale: string): string {
  const timestamp = new Date(value).getTime();

  if (!Number.isFinite(timestamp)) {
    return '--';
  }

  const resolvedLocale = locale.startsWith('en') ? 'en-US' : 'pt-PT';

  return new Date(timestamp).toLocaleDateString(resolvedLocale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

type WeightTrend = 'up' | 'down' | 'flat' | null;

function getWeightTrend(
  latest: BodyMeasurementEntry | null,
  previous: BodyMeasurementEntry | null
): { trend: WeightTrend; deltaKg: number | null } {
  if (!latest || !previous) {
    return { trend: null, deltaKg: null };
  }

  const delta = Number((latest.weight - previous.weight).toFixed(2));

  if (!Number.isFinite(delta) || delta === 0) {
    return {
      trend: 'flat',
      deltaKg: 0,
    };
  }

  if (delta > 0) {
    return {
      trend: 'up',
      deltaKg: Math.abs(delta),
    };
  }

  return {
    trend: 'down',
    deltaKg: Math.abs(delta),
  };
}

function mergeWeightEntryIntoHistory(
  currentHistory: BodyMeasurementEntry[],
  entry: BodyMeasurementEntry
): BodyMeasurementEntry[] {
  const byId = new Map<string, BodyMeasurementEntry>();

  byId.set(entry.id, entry);

  for (const existingEntry of currentHistory) {
    if (!byId.has(existingEntry.id)) {
      byId.set(existingEntry.id, existingEntry);
    }
  }

  return [...byId.values()]
    .sort((a, b) => {
      const aTimestamp = new Date(a.recorded_at ?? a.created_at).getTime();
      const bTimestamp = new Date(b.recorded_at ?? b.created_at).getTime();
      return bTimestamp - aTimestamp;
    })
    .slice(0, MAX_WEIGHT_HISTORY_ITEMS);
}

type SkeletonCardProps = {
  compact?: boolean;
  lines?: number;
};

function SkeletonCard({ compact = false, lines = 3 }: SkeletonCardProps) {
  const [opacity] = useState(() => new Animated.Value(0.35));

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.75,
          duration: 700,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.35,
          duration: 700,
          useNativeDriver: true,
        }),
      ])
    );

    animation.start();

    return () => {
      animation.stop();
    };
  }, [opacity]);

  return (
    <View style={[styles.skeletonCard, compact && styles.skeletonCardCompact]}>
      {Array.from({ length: lines }).map((_, index) => (
        <Animated.View
          key={`skeleton-${index}`}
          style={[
            styles.skeletonLine,
            index === 0 ? styles.skeletonLineWide : styles.skeletonLineNarrow,
            { opacity },
          ]}
        />
      ))}
    </View>
  );
}

export default function ProfileScreen() {
  const { t, i18n } = useTranslation();
  const { showToast } = useAppToast();
  const { activeExercises } = useWorkoutContext();
  const { confirmAndDelete } = useWorkoutDelete();
  const migrationPath = 'supabase/migrations/20260407000000_fix_body_measurements_rls.sql';
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [email, setEmail] = useState('');

  const [weightHistory, setWeightHistory] = useState<BodyMeasurementEntry[]>([]);
  const [allTimePrs, setAllTimePrs] = useState<AllTimePR[]>([]);
  const [trophySelection, setTrophySelection] = useState<{ exerciseId: string | null } | null>(null);
  const openTrophy = useCallback((record: AllTimePR) => setTrophySelection({ exerciseId: record.exerciseId }), []);
  const openTrophyCollection = useCallback(() => setTrophySelection({ exerciseId: null }), []);
  useEffect(() => setTrophySelection(null), [authUserId]);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [recordsFailed, setRecordsFailed] = useState(false);
  const [weightFailed, setWeightFailed] = useState(false);
  const [isLoadingWeight, setIsLoadingWeight] = useState(true);
  const weightRequestRef = useRef(0);
  const recordsRequestRef = useRef(0);

  const [isLoadingRecords, setIsLoadingRecords] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isWeightModalVisible, setIsWeightModalVisible] = useState(false);
  const [weightInput, setWeightInput] = useState('');
  const [isSavingWeight, setIsSavingWeight] = useState(false);
  const [historySearchInput, setHistorySearchInput] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [historyPeriodKey, setHistoryPeriodKey] = useState<string | null>(null);
  const [historyMonths, setHistoryMonths] = useState<WorkoutMonthBucket[]>([]);
  const bootstrapRequestRef = useRef(0);
  const hasFocusedProfileRef = useRef(false);
  const { optimisticLikeState, handleToggleLike, retainWorkoutLikes } = useWorkoutLikes(
    error => showAlert(showToast, t('profile.likeUpdateError'), getErrorMessage(error), 'error'),
  );
  const {
    commentCountByWorkoutId, comments: selectedWorkoutComments, hasMoreComments,
    isCommentsLoading, isLoadingMoreComments, commentsError, isSendingComment,
    selectedWorkoutForComments, commentInputValue, setCommentInputValue,
    openCommentsModal, closeCommentsModal, sendComment, retryComments, loadMoreComments, retainWorkoutComments,
  } = useWorkoutComments(message => showAlert(showToast, t('profile.commentAddError'), message, 'error'));

  const resetHistoryInteractions = useCallback((data: WorkoutFeedItem[]) => {
    retainWorkoutLikes(data);
    retainWorkoutComments(data);
  }, [retainWorkoutComments, retainWorkoutLikes]);

  const { workouts, historyError, isLoadingHistory, isLoadingMore, reloadHistory, loadNextHistoryPage, removeWorkout, stopInitialLoad } =
    useProfileWorkoutHistory(authUserId, historyPeriodKey, historySearch, resetHistoryInteractions);

  const displayName = useMemo(() => {
    const profileName = profile?.full_name?.trim() || profile?.username?.trim() || '';
    const emailName = email.split('@')[0] ?? '';

    return profileName || emailName || t('profile.athleteFallback');
  }, [email, profile?.full_name, profile?.username, t]);

  const profileUsername = profile?.username;
  const profileAvatarUrl = profile?.avatar_url;
  const usernameHandle = useMemo(() => {
    if (profileUsername?.trim()) {
      return `@${profileUsername}`;
    }

    return t('profile.athleteHandleFallback');
  }, [profileUsername, t]);

  const initials = useMemo(() => initialsFromName(displayName), [displayName]);

  const latestWeightEntry = weightHistory[0] ?? null;
  const previousWeightEntry = weightHistory[1] ?? null;
  const uiLanguage = i18n.resolvedLanguage ?? i18n.language ?? 'pt';
  const weightTrend = useMemo(
    () => getWeightTrend(latestWeightEntry, previousWeightEntry),
    [latestWeightEntry, previousWeightEntry]
  );
  const weightTrendText = useMemo(() => {
    if (weightTrend.trend === null || weightTrend.deltaKg === null) {
      return t('profile.trendNeedAnotherEntry');
    }

    if (weightTrend.trend === 'flat') {
      return t('profile.trendStable');
    }

    const delta = formatWeightKg(weightTrend.deltaKg, uiLanguage);

    if (weightTrend.trend === 'up') {
      return t('profile.trendUp', { delta });
    }

    return t('profile.trendDown', { delta });
  }, [t, uiLanguage, weightTrend.deltaKg, weightTrend.trend]);

  const loadWeights = useCallback(async () => {
    const request = ++weightRequestRef.current;
    setIsLoadingWeight(true);
    setWeightFailed(false);
    try {
      const entries = await getWeightHistory();
      if (request !== weightRequestRef.current) {
        return;
      }
      setWeightHistory(current => {
        if (current.some(entry => entry.id.startsWith('optimistic-'))) {
          console.warn('Weight history refreshed while a measurement was being saved.');
          return current;
        }
        return entries;
      });
    } catch {
      if (request === weightRequestRef.current) {
        setWeightFailed(true);
      }
    } finally {
      if (request === weightRequestRef.current) {
        setIsLoadingWeight(false);
      }
    }
  }, []);

  const loadRecords = useCallback(async () => {
    const request = ++recordsRequestRef.current;
    setIsLoadingRecords(true);
    setRecordsFailed(false);
    try {
      const records = await getAllTimePRs(uiLanguage.startsWith('pt') ? 'pt' : 'en');
      if (request === recordsRequestRef.current) {
        setAllTimePrs(records);
      }
    } catch {
      if (request === recordsRequestRef.current) {
        setRecordsFailed(true);
      }
    } finally {
      if (request === recordsRequestRef.current) {
        setIsLoadingRecords(false);
      }
    }
  }, [uiLanguage]);

  const bootstrap = useCallback(async () => {
    const request = ++bootstrapRequestRef.current;
    setIsLoadingRecords(true);
    setProfileError(null);
    setRecordsFailed(false);
    setIsLoadingWeight(true);
    setWeightFailed(false);

    const authUserRequest = getSessionUserOrThrow();
    const profileRequest = getProfile().then(
      data => ({ data, error: null }),
      error => ({ data: null, error: getErrorMessage(error) }),
    );

    const authUser = await authUserRequest.catch(error => {
      if (request === bootstrapRequestRef.current) {
        setProfileError(getErrorMessage(error));
        setIsLoadingWeight(false);
        setIsLoadingRecords(false);
        setWeightFailed(true);
        setRecordsFailed(true);
        stopInitialLoad();
      }
      return null;
    });
    if (!authUser || request !== bootstrapRequestRef.current) return;

    const initialHistoryRequest = reloadHistory(authUser.id);
    setAuthUserId(authUser.id);
    setEmail(authUser.email ?? '');
    try {
      await Promise.all([
        initialHistoryRequest,
        profileRequest.then(({ data, error }) => {
          if (request !== bootstrapRequestRef.current) return;
          if (data) setProfile(data);
          if (error) setProfileError(error);
        }),
        loadWeights(),
        loadRecords(),
        getUserWorkoutMonthBuckets(authUser.id).then(months => {
          if (request === bootstrapRequestRef.current) setHistoryMonths(months);
        }),
      ]);
    } catch (error) {
      if (request === bootstrapRequestRef.current) setProfileError(getErrorMessage(error));
    }
  }, [loadRecords, loadWeights, reloadHistory, stopInitialLoad]);

  useEffect(() => {
    const handle = setTimeout(() => {
      setHistorySearch(historySearchInput.trim());
    }, 300);

    return () => clearTimeout(handle);
  }, [historySearchInput]);

  const bootstrapRef = useRef(bootstrap);
  useLayoutEffect(() => {
    bootstrapRef.current = bootstrap;
  }, [bootstrap]);
  useEffect(() => {
    void bootstrapRef.current();
    return () => {
      bootstrapRequestRef.current += 1;
      recordsRequestRef.current += 1;
      weightRequestRef.current += 1;
    };
  }, []);

  const handleDeleteWorkout = useCallback(
    async (workoutId: string) => {
      if (!(await confirmAndDelete(workoutId))) {
        return;
      }

      removeWorkout(workoutId);

      if (authUserId) {
        await reloadHistory(authUserId);
      }
    },
    [authUserId, confirmAndDelete, reloadHistory, removeWorkout]
  );

  const refreshProfileCard = useCallback(async () => {
    try {
      const profileData = await getProfile();
      setProfile(profileData);
      setProfileError(null);
    } catch (error) {
      setProfileError(getErrorMessage(error));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedProfileRef.current) {
        hasFocusedProfileRef.current = true;
        return;
      }
      void refreshProfileCard();
    }, [refreshProfileCard])
  );

  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(WORKOUTS_IMPORTED_EVENT, () => {
      void bootstrap();
    });

    const deleteSub = DeviceEventEmitter.addListener(
      WORKOUT_DELETED_EVENT,
      ({ workoutId }: { workoutId: string }) => {
        removeWorkout(workoutId);
      }
    );

    return () => {
      subscription.remove();
      deleteSub.remove();
    };
  }, [bootstrap, removeWorkout]);

  const onRefresh = useCallback(async () => {
    if (!authUserId || isLoadingHistory || isRefreshing) {
      return;
    }

    setIsRefreshing(true);
    try {
      await Promise.all([
        reloadHistory(authUserId),
        loadWeights(),
        loadRecords(),
        getUserWorkoutMonthBuckets(authUserId).then(setHistoryMonths),
      ]);
    } catch (error) {
      setProfileError(getErrorMessage(error));
    } finally {
      setIsRefreshing(false);
    }
  }, [authUserId, isLoadingHistory, isRefreshing, loadRecords, loadWeights, reloadHistory]);

  const onEndReached = useCallback(() => {
    if (authUserId && !isRefreshing) {
      void loadNextHistoryPage(authUserId);
    }
  }, [authUserId, isRefreshing, loadNextHistoryPage]);

  const handleOpenStats = useCallback(() => {
    router.push('/(tabs)/stats' as any);
  }, []);

  const handleOpenFriends = useCallback(() => {
    router.push('/(tabs)/social' as any);
  }, []);

  const handleEditProfile = useCallback(() => {
    router.push('/(tabs)/profile/edit' as any);
  }, []);

  const handleOpenSettings = useCallback(() => {
    router.push('/(tabs)/profile/settings' as any);
  }, []);

  const handleStartFreeWorkout = useCallback(() => {
    router.push('/workout/active' as any);
  }, []);

  const openWeightModal = useCallback(() => {
    const initialValue = latestWeightEntry ? formatWeightKg(latestWeightEntry.weight, uiLanguage) : '';
    setWeightInput(initialValue === '--' ? '' : initialValue);
    setIsWeightModalVisible(true);
  }, [latestWeightEntry, uiLanguage]);

  const closeWeightModal = useCallback(() => {
    if (isSavingWeight) {
      return;
    }

    setIsWeightModalVisible(false);
    setWeightInput('');
  }, [isSavingWeight]);

  const handleSaveWeight = useCallback(async () => {
    if (isSavingWeight) {
      return;
    }

    const traceId = createWeightUiTraceId('profile');
    const submittedWeightInput = weightInput;
    let parsedValue: number;

    console.info('[weight-save-trace] profile_submit_start', {
      traceId,
      submittedWeightInput,
    });

    try {
      parsedValue = parseBodyWeightInput(submittedWeightInput);

      console.info('[weight-save-trace] profile_validation_ok', {
        traceId,
        parsedValue,
      });
    } catch (error: any) {
      console.warn('[weight-save-trace] profile_validation_failed', {
        traceId,
        message: error?.message ?? 'unknown',
      });

      showAlert(showToast, t('profile.validationTitle'), error?.message || t('profile.invalidWeight'), 'error');
      return;
    }

    const optimisticTimestamp = new Date().toISOString();
    const optimisticEntry: BodyMeasurementEntry = {
      id: `optimistic-${optimisticTimestamp}`,
      user_id: authUserId ?? profile?.id ?? latestWeightEntry?.user_id ?? 'pending-user',
      weight: parsedValue,
      created_at: optimisticTimestamp,
      recorded_at: optimisticTimestamp,
    };

    weightRequestRef.current += 1;
    setIsLoadingWeight(false);
    setIsSavingWeight(true);
    setWeightHistory((currentHistory) => mergeWeightEntryIntoHistory(currentHistory, optimisticEntry));
    setIsWeightModalVisible(false);
    setWeightInput('');

    try {
      console.info('[weight-save-trace] profile_save_request', {
        traceId,
        parsedValue,
        optimisticEntryId: optimisticEntry.id,
      });

      const savedEntry = await addWeight(parsedValue);
      const refreshRequest = ++weightRequestRef.current;
      setIsLoadingWeight(false);
      setWeightFailed(false);

      console.info('[weight-save-trace] profile_save_success', {
        traceId,
        savedEntryId: savedEntry.id,
        savedWeight: savedEntry.weight,
      });

      setWeightHistory((currentHistory) => {
        const withoutOptimistic = currentHistory.filter((entry) => entry.id !== optimisticEntry.id);
        return mergeWeightEntryIntoHistory(withoutOptimistic, savedEntry);
      });

      showAlert(showToast, t('profile.weightSavedTitle'), t('profile.weightSavedDescription'));

      void (async () => {
        try {
          const nextHistory = await getWeightHistory();
          if (refreshRequest !== weightRequestRef.current) {
            return;
          }
          console.info('[weight-save-trace] profile_refresh_after_save_ok', {
            traceId,
            count: nextHistory.length,
          });

          setWeightHistory((currentHistory) => {
            if (nextHistory.length === 0 && currentHistory.length > 0) {
              console.warn('[weight-save-trace] profile_refresh_after_save_empty_preserved', {
                traceId,
                currentCount: currentHistory.length,
              });
              return currentHistory;
            }

            return nextHistory;
          });
        } catch (refreshError) {
          console.warn('[weight-save-trace] profile_refresh_after_save_failed', {
            traceId,
            message: getErrorMessage(refreshError),
          });
        }
      })();
    } catch (error) {
      const message = getErrorMessage(error);
      const isRlsFailure = message.includes('42501') || message.toLowerCase().includes('row-level security');

      console.error('[weight-save-trace] profile_save_failed', {
        traceId,
        message,
      });

      setWeightHistory((currentHistory) => currentHistory.filter((entry) => entry.id !== optimisticEntry.id));
      setWeightInput(submittedWeightInput);

      showAlert(
        showToast,
        isRlsFailure ? t('profile.rlsMissingTitle') : t('profile.weightSaveError'),
        isRlsFailure
          ? t('profile.rlsMissingDescription', { message, migrationPath })
          : message,
        'error'
      );
    } finally {
      console.info('[weight-save-trace] profile_submit_end', {
        traceId,
      });

      setIsSavingWeight(false);
    }
  }, [authUserId, isSavingWeight, latestWeightEntry?.user_id, migrationPath, profile?.id, showToast, t, weightInput]);

  const headerComponent = useMemo(() => {
    return (
      <View style={styles.headerWrap}>
        {profileError ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>{t('profile.loadProfileErrorTitle')}</Text>
            <Text style={styles.errorText}>{profileError}</Text>
            <TouchableOpacity 
              style={styles.retryButton} 
              activeOpacity={ACTIVE_OPACITY} 
              onPress={() => void bootstrap()}
              accessibilityRole="button"
              accessibilityLabel={t('profile.retryAction')}
            >
              <Text style={styles.retryButtonText}>{t('profile.retryAction')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.heroCard}>
          <View style={styles.heroTopBar}>
            <View style={styles.avatarFrame}>
              {profileAvatarUrl ? (
                <Image source={{ uri: profileAvatarUrl }} style={styles.avatarImage} />
              ) : (
                <Text style={styles.avatarFallbackText}>{initials}</Text>
              )}
            </View>
            <View style={styles.identity}>
              <Text style={styles.displayName} numberOfLines={2}>{displayName}</Text>
              <Text style={styles.handle} numberOfLines={1}>{usernameHandle}</Text>
            </View>
            <TouchableOpacity
              style={styles.settingsButton}
              activeOpacity={ACTIVE_OPACITY}
              onPress={handleOpenSettings}
              accessibilityRole="button"
              accessibilityLabel={t('profile.quickActions.settings', { defaultValue: 'Settings' })}
            >
              <Ionicons name="settings-outline" size={18} color={palette.textPrimary} />
            </TouchableOpacity>
          </View>

          <View style={styles.quickActionsGrid}>
            <TouchableOpacity
              style={styles.quickActionTile}
              activeOpacity={ACTIVE_OPACITY}
              onPress={handleOpenStats}
              accessibilityRole="button"
              accessibilityLabel={t('profile.quickActions.stats')}
            >
              <Ionicons name="stats-chart-outline" size={18} color={palette.accent} />
              <Text style={styles.quickActionTileText}>{t('profile.quickActions.stats')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.quickActionTile}
              activeOpacity={ACTIVE_OPACITY}
              onPress={handleOpenFriends}
              accessibilityRole="button"
              accessibilityLabel={t('profile.quickActions.friends')}
            >
              <Ionicons name="people-outline" size={18} color={palette.accent} />
              <Text style={styles.quickActionTileText}>{t('profile.quickActions.friends')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.quickActionTile}
              activeOpacity={ACTIVE_OPACITY}
              onPress={handleEditProfile}
              accessibilityRole="button"
              accessibilityLabel={t('profile.quickActions.editProfile')}
            >
              <Ionicons name="create-outline" size={18} color={palette.accent} />
              <Text style={styles.quickActionTileText}>{t('profile.quickActions.editProfile')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.bodyProgressCard}>
          <View style={styles.bodyProgressHeaderRow}>
            <Text style={styles.bodyProgressTitle}>{t('profile.bodyProgressTitle')}</Text>
            {latestWeightEntry && !weightFailed && (
              <TouchableOpacity
                style={styles.weightAddButton}
                activeOpacity={ACTIVE_OPACITY}
                onPress={openWeightModal}
                disabled={isSavingWeight}
                accessibilityRole="button"
                accessibilityLabel={t('profile.logWeightTitle')}
              >
                <Ionicons name="add" size={22} color={palette.accentLight} />
              </TouchableOpacity>
            )}
          </View>

          {isLoadingWeight && !latestWeightEntry ? (
            <ActivityIndicator accessibilityLabel={t('common.loading')} color={palette.accentLight} />
          ) : weightFailed ? (
            <>
              <Text accessibilityRole="alert" style={styles.bodyProgressSubtitle}>{t('profile.weightUnavailable')}</Text>
              <TouchableOpacity style={styles.weightAction} accessibilityRole="button" accessibilityLabel={t('profile.retryWeight')} onPress={() => void loadWeights()}>
                <Text style={styles.weightActionText}>{t('profile.retryAction')}</Text>
              </TouchableOpacity>
            </>
          ) : !latestWeightEntry ? (
            <>
              <Text style={styles.bodyProgressSubtitle}>{t('profile.firstWeight')}</Text>
              <TouchableOpacity style={styles.weightAction} accessibilityRole="button" onPress={openWeightModal} accessibilityLabel={t('profile.logWeightTitle')}>
                <Text style={styles.weightActionText}>{t('profile.logWeightTitle')}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.bodyWeightPrimaryRow}>
                <Text style={styles.bodyWeightValue}>{`${formatWeightKg(latestWeightEntry.weight, uiLanguage)} kg`}</Text>
                <Text style={styles.bodyWeightMeta}>{formatDateShort(latestWeightEntry.recorded_at, uiLanguage)}</Text>
              </View>
              <Text style={styles.bodyTrendText}>{weightTrendText}</Text>
              {previousWeightEntry && <BodyWeightChart entries={weightHistory} language={uiLanguage} />}
            </>
          )}
        </View>

        <TrophyRoomPreview
          key={authUserId ?? 'guest'}
          records={allTimePrs}
          language={uiLanguage}
          loading={isLoadingRecords}
          error={recordsFailed ? t('profile.recordsUnavailable') : null}
          onRetry={() => void loadRecords()}
          onSelect={openTrophy}
          onBrowse={openTrophyCollection}
        />

        <View style={styles.sectionTitleRow}>
          <Text style={styles.sectionTitle}>{t('profile.workoutsTitle')}</Text>
        </View>

        <HistoryJumpBar
          months={historyMonths}
          selectedPeriodKey={historyPeriodKey}
          onSelectPeriod={setHistoryPeriodKey}
          query={historySearchInput}
          onChangeQuery={setHistorySearchInput}
          searchPlaceholder={t('historyJump.searchPlaceholder')}
          allLabel={t('historyJump.all')}
          locale={uiLanguage}
        />

        {historyError ? (
          <View style={styles.historyErrorCard}>
            <Text style={styles.historyErrorTitle}>{t('profile.historyErrorTitle')}</Text>
            <Text style={styles.historyErrorText}>{historyError}</Text>
          </View>
        ) : null}
      </View>
    );
  }, [
    allTimePrs,
    openTrophy,
    openTrophyCollection,
    authUserId,
    loadRecords,
    loadWeights,
    bootstrap,
    displayName,
    handleEditProfile,
    handleOpenFriends,
    handleOpenSettings,
    handleOpenStats,
    historyError,
    historyMonths,
    historyPeriodKey,
    historySearchInput,
    initials,
    isLoadingRecords,
    latestWeightEntry,
    openWeightModal,
    recordsFailed,
    isLoadingWeight,
    weightFailed,
    isSavingWeight,
    profileAvatarUrl,
    profileError,
    t,
    uiLanguage,
    weightTrendText,
    usernameHandle,
    weightHistory,
    previousWeightEntry,
  ]);

  const emptyComponent = useMemo(() => {
    if (isLoadingHistory) {
      return <SkeletonCard lines={3} />;
    }

    if (historyError) {
      return (
        <EmptyState
          icon="alert-circle-outline"
          title={t('profile.historyUnavailableTitle')}
          description={historyError}
          containerStyle={styles.statusCard}
          descriptionStyle={styles.statusText}
        />
      );
    }

    if (historyPeriodKey || historySearch) {
      return (
        <EmptyState
          icon="search-outline"
          title={t('historyJump.noResultsTitle')}
          description={t('historyJump.noResultsDescription')}
          containerStyle={styles.statusCard}
          descriptionStyle={styles.statusText}
        />
      );
    }

    return (
      <EmptyState
        icon="barbell-outline"
        title={t('profile.noWorkoutsTitle')}
        description={t('profile.noWorkoutsDescription')}
        actionLabel={t('profile.startWorkoutAction')}
        onActionPress={handleStartFreeWorkout}
        containerStyle={styles.statusCard}
        descriptionStyle={styles.statusText}
      />
    );
  }, [handleStartFreeWorkout, historyError, historyPeriodKey, historySearch, isLoadingHistory, t]);


  return (
    <>
      <FlatList
        data={workouts}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => {
          const interactionState = optimisticLikeState[item.id];

          return (
            <WorkoutFeedCard
              workout={item}
              variant="history"
              likeCount={interactionState?.likesCount ?? item.likes_count}
              commentsCount={commentCountByWorkoutId[item.id] ?? item.comments_count}
              hasLiked={interactionState?.hasLiked ?? item.has_liked}
              isLikePending={interactionState?.isPending ?? false}
              onToggleLike={() => void handleToggleLike(item)}
              onOpenComments={() => openCommentsModal(item)}
              canManage
              onEditWorkout={() => router.push(`/workout/edit/${item.id}` as any)}
              onCopyWorkout={() => {
                if (activeExercises.length > 0) {
                  showAlert(
                    showToast,
                    uiLanguage.startsWith('pt') ? 'Treino em progresso' : 'Workout in progress',
                    uiLanguage.startsWith('pt')
                      ? 'Termina ou cancela o treino atual antes de copiar outro.'
                      : 'Finish or cancel the current workout before copying another.',
                    'error'
                  );
                  return;
                }
                router.push(`/workout/active?copyFromWorkoutId=${item.id}` as any);
              }}
              onDeleteWorkout={() => void handleDeleteWorkout(item.id)}
            />
          );
        }}
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={headerComponent}
        ListEmptyComponent={emptyComponent}
        ListFooterComponent={
          isLoadingMore ? (
            <View style={styles.footerLoadingWrap}>
              <ActivityIndicator size="small" color={palette.accent} />
            </View>
          ) : undefined
        }
        onEndReachedThreshold={0.5}
        onEndReached={() => void onEndReached()}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={() => void onRefresh()} tintColor={palette.accent} />
        }
        showsVerticalScrollIndicator={false}
      />

      {trophySelection ? <TrophyRoom
        key={authUserId ?? 'guest'}
        records={allTimePrs}
        language={uiLanguage}
        initialSelectedId={trophySelection.exerciseId}
        onClose={() => setTrophySelection(null)}
      /> : null}

      <Modal
        visible={isWeightModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeWeightModal}
      >
        <View style={styles.quickLogBackdrop}>
          <Pressable 
            style={styles.quickLogDismissArea} 
            onPress={closeWeightModal} 
            accessibilityRole="button"
            accessibilityLabel={t('accessibility.closeModal', { defaultValue: 'Close modal' })}
          />

          <View style={styles.quickLogCard}>
            <Text style={styles.quickLogTitle}>{t('profile.logWeightTitle')}</Text>
            <Text style={styles.quickLogSubtitle}>{t('profile.logWeightSubtitle')}</Text>

            <TextInput
              accessibilityLabel={t('profile.logWeightTitle', { defaultValue: 'Log Weight' })}
              value={weightInput}
              onChangeText={(value) => setWeightInput(sanitizeDecimalText(value).slice(0, 8).replace('.', uiLanguage.startsWith('pt') ? ',' : '.'))}
              keyboardType="decimal-pad"
              placeholder={uiLanguage.startsWith('pt') ? '79,4' : '79.4'}
              placeholderTextColor={palette.textMuted}
              style={styles.quickLogInput}
              editable={!isSavingWeight}
              maxLength={8}
            />

            <View style={styles.quickLogActionsRow}>
              <TouchableOpacity
                style={styles.quickLogCancelButton}
                activeOpacity={ACTIVE_OPACITY}
                onPress={closeWeightModal}
                disabled={isSavingWeight}
                accessibilityRole="button"
                accessibilityLabel={t('profile.logWeightCancel')}
              >
                <Text style={styles.quickLogCancelText}>{t('profile.logWeightCancel')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.quickLogSaveButton, isSavingWeight && styles.quickLogSaveButtonDisabled]}
                activeOpacity={ACTIVE_OPACITY}
                onPress={() => void handleSaveWeight()}
                disabled={isSavingWeight}
                accessibilityRole="button"
                accessibilityLabel={t('profile.logWeightSave')}
              >
                {isSavingWeight ? (
                  <ActivityIndicator size="small" color={palette.textPrimary} />
                ) : (
                  <Text style={styles.quickLogSaveText}>{t('profile.logWeightSave')}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <FeedCommentsModal
        hasMore={hasMoreComments}
        isLoadingMore={isLoadingMoreComments}
        onLoadMore={loadMoreComments}
        visible={selectedWorkoutForComments !== null}
        workoutName={selectedWorkoutForComments?.name ?? t('profile.workoutFallback')}
        comments={selectedWorkoutComments}
        isLoading={isCommentsLoading}
        isSending={isSendingComment}
        errorMessage={commentsError}
        inputValue={commentInputValue}
        onChangeInput={setCommentInputValue}
        onClose={closeCommentsModal}
        onSend={() => void sendComment()}
        onRetry={retryComments}
      />
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: SCREEN_BG,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 32,
  },
  headerWrap: {
    marginBottom: 8,
  },
  errorCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 8,
  },
  errorTitle: {
    color: palette.error,
    fontSize: 15,
    fontWeight: '900',
    marginBottom: 4,
  },
  errorText: {
    color: palette.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  retryButton: {
    marginTop: 8,
    minHeight: 32,
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    color: palette.textPrimary,
    fontSize: 11,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  heroCard: {
    marginBottom: 16,
  },
  heroTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 12,
    marginBottom: 14,
  },
  identity: {
    flex: 1,
    minWidth: 0,
    rowGap: 2,
  },
  settingsButton: {
    width: 44,
    height: 44,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  streakHeroCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  streakKicker: {
    color: palette.accent,
    fontSize: 10,
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  streakHeadlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    marginBottom: 2,
  },
  streakHeadline: {
    color: palette.textPrimary,
    fontSize: 32,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.8,
  },
  streakSubtitle: {
    color: palette.textMuted,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
  },
  avatarFrame: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarFallbackText: {
    color: palette.accentLight,
    fontSize: 22,
    fontWeight: '700',
  },
  displayName: {
    color: palette.textPrimary,
    fontSize: 21,
    fontWeight: '700',
  },
  handle: {
    color: palette.textMuted,
    fontSize: 13,
  },
  quickActionsGrid: {
    flexDirection: 'row',
    columnGap: 6,
  },
  quickActionTile: {
    flex: 1,
    minHeight: 64,
    borderRadius: Radius.md,
    backgroundColor: palette.surface,
    alignItems: 'center',
    justifyContent: 'center',
    rowGap: 6,
    paddingHorizontal: 2,
    paddingVertical: 8,
  },
  quickActionTileText: {
    color: palette.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    letterSpacing: 0,
  },
  bodyProgressCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    paddingHorizontal: 14,
    paddingVertical: 14,
    marginBottom: 12,
  },
  bodyProgressHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    columnGap: 6,
  },
  bodyProgressTitle: {
    flex: 1,
    color: palette.textPrimary,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 1,
  },
  bodyProgressSubtitle: {
    color: palette.textMuted,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '500',
  },
  weightAddButton: {
    width: 44,
    height: 44,
    borderRadius: Radius.xs,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weightAction: {
    marginTop: 12,
    minHeight: 44,
    backgroundColor: palette.accentStrong,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weightActionText: {
    color: palette.textPrimary,
    fontWeight: '700',
    fontSize: 15,
  },
  bodyWeightPrimaryRow: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    columnGap: 10,
  },
  bodyWeightValue: {
    color: palette.textPrimary,
    fontSize: 42,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -1,
  },
  bodyWeightMeta: {
    color: palette.textMuted,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  bodyTrendText: {
    color: palette.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  statusCardCompact: {
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  skeletonCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    minHeight: 80,
    paddingHorizontal: 10,
    paddingVertical: 10,
    justifyContent: 'center',
    rowGap: 6,
  },
  skeletonCardCompact: {
    minHeight: 64,
  },
  skeletonLine: {
    height: 6,
    borderRadius: 2,
    backgroundColor: palette.border,
  },
  skeletonLineWide: {
    width: '88%',
    alignSelf: 'center',
  },
  skeletonLineNarrow: {
    width: '64%',
    alignSelf: 'center',
  },
  sectionTitleRow: {
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    color: palette.textPrimary,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  historyErrorCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  historyErrorTitle: {
    color: palette.error,
    fontSize: 15,
    fontWeight: '900',
    marginBottom: 3,
  },
  historyErrorText: {
    color: palette.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  statusCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    minHeight: 88,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  statusTitle: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 3,
    textAlign: 'center',
  },
  statusText: {
    marginTop: 4,
    color: palette.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 17,
  },
  footerLoadingWrap: {
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickLogBackdrop: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: palette.overlay,
    paddingHorizontal: 12,
  },
  quickLogDismissArea: {
    ...AbsoluteFill,
  },
  quickLogCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: CARD_BG,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  quickLogTitle: {
    color: palette.textPrimary,
    fontSize: 24,
    fontWeight: '900',
    marginBottom: 2,
    letterSpacing: -0.8,
  },
  quickLogSubtitle: {
    color: palette.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
  },
  quickLogInput: {
    minHeight: 40,
    borderRadius: Radius.xs,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.bgPrimary,
    color: palette.textPrimary,
    paddingHorizontal: 10,
    fontSize: 20,
    fontWeight: '900',
  },
  quickLogActionsRow: {
    marginTop: 8,
    flexDirection: 'row',
    columnGap: 6,
  },
  quickLogCancelButton: {
    flex: 1,
    minHeight: 34,
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickLogCancelText: {
    color: palette.textSecondary,
    fontSize: 12,
    fontWeight: '800',
  },
  quickLogSaveButton: {
    flex: 1,
    minHeight: 34,
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.accent,
    backgroundColor: palette.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickLogSaveButtonDisabled: {
    opacity: 0.75,
  },
  quickLogSaveText: {
    color: palette.textPrimary,
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
});
