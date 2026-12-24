import type { WorkoutFeedItem } from '@/services/workoutCardReadModel';
import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Colors } from '@/constants/Colors';
import { ACTIVE_OPACITY, Radius } from '@/constants/Styles';
import { PrBadge } from '@/components/common/PrBadge';
import { WorkoutSessionPreview } from '@/components/history/WorkoutSessionPreview';
import { DismissibleBottomSheet } from '@/components/common/DismissibleBottomSheet';
import { ShareWorkoutSheet } from '@/components/workout/ShareWorkoutSheet';
import { WorkoutActionsMenu, type WorkoutMenuAction } from '@/components/workout/WorkoutActionsMenu';
import { usePreferences } from '@/context/PreferencesContext';
import { useAppToast } from '@/context/ToastContext';
import { useWorkoutShare } from '@/hooks/useWorkoutShare';
import { formatRelativeTime } from '@/utils/dateUtils';
import { getLocalizedExerciseName } from '@/utils/exerciseLocalization';

const palette = Colors.dark;
const CARD_BG = palette.surface;
const EXERCISE_PREVIEW_LIMIT = 3;

type WorkoutFeedCardProps = {
  workout: WorkoutFeedItem;
  variant?: 'feed' | 'history';
  likeCount?: number;
  commentsCount?: number;
  hasLiked?: boolean;
  isLikePending?: boolean;
  onToggleLike?: () => void;
  onOpenComments?: () => void;
  onCopyWorkout?: () => void;
  onEditWorkout?: () => void;
  /** Screens that can refresh their list after a delete pass this in. */
  onDeleteWorkout?: () => void;
  /** Whether the viewer owns this workout, which decides the menu contents. */
  canManage?: boolean;
  disableInteractions?: boolean;
};

function formatDuration(startIso: string, endIso: string | null): string {
  if (!endIso) {
    return '--';
  }

  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  const totalMinutes = Math.max(0, Math.round((endMs - startMs) / 60000));

  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return `${hours}h ${minutes}m`;
}

function profileDisplayName(workout: WorkoutFeedItem, fallbackLabel: string): string {
  const fullName = workout.profile?.full_name?.trim();
  const username = workout.profile?.username?.trim();

  return fullName || username || fallbackLabel;
}

function initialsFromName(value: string): string {
  return value
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

export function WorkoutFeedCard({
  workout,
  variant = 'feed',
  likeCount,
  commentsCount,
  hasLiked,
  isLikePending,
  onToggleLike,
  onOpenComments,
  onCopyWorkout,
  onEditWorkout,
  onDeleteWorkout,
  canManage = false,
  disableInteractions = false,
}: WorkoutFeedCardProps) {
  const [sheetMode, setSheetMode] = useState<'closed' | 'menu' | 'share'>('closed');
  const share = useWorkoutShare();
  const { showToast } = useAppToast();
  const { t } = useTranslation();
  const { language, countWorkingSetsOnly } = usePreferences();
  const displayName = profileDisplayName(workout, t('publicProfile.athleteFallback'));
  const localizedExerciseNames = workout.exerciseNames.map((exercise) =>
    getLocalizedExerciseName(exercise, language),
  );

  // A card is a summary, not a table of contents: a long session should not
  // push the like and comment buttons off the bottom of the screen.
  const previewExerciseNames = localizedExerciseNames.slice(0, EXERCISE_PREVIEW_LIMIT);
  const hiddenExerciseCount = localizedExerciseNames.length - previewExerciseNames.length;

  const resolvedLikeCount = likeCount ?? workout.likes_count;
  const unknownCount = variant === 'feed' && workout.commentsCountUnknown && commentsCount === undefined;
  const resolvedCommentsCount = commentsCount ?? workout.comments_count;
  const preview = commentsCount === undefined || commentsCount === workout.comments_count
    ? workout.latest_comment
    : null;
  const resolvedHasLiked = hasLiked ?? workout.has_liked;
  const resolvedIsLikePending = isLikePending ?? false;
  const interactionsDisabled = disableInteractions || !onToggleLike;

  function closeSheet() {
    setSheetMode('closed');
    share.resetShare();
  }

  function handleMenuSelect(action: WorkoutMenuAction) {
    if (action === 'edit') {
      closeSheet();
      onEditWorkout?.();
      return;
    }

    if (action === 'copy') {
      closeSheet();
      onCopyWorkout?.();
      return;
    }

    if (action === 'delete') {
      onDeleteWorkout?.();
      return;
    }

    share.prepareShare({
      workoutId: workout.id,
      ownerId: workout.user_id ?? null,
      title: workout.name,
      summary: t('feed.shareSummary', {
        sets: countWorkingSetsOnly ? workout.workingSets : workout.totalSets,
        exercises: localizedExerciseNames.length,
      }),
    });
    setSheetMode('share');
  }

  function openWorkoutDetails() {
    router.push(`/workout/${workout.id}` as any);
  }

  return (
    <View style={styles.card}>
      <TouchableOpacity
        style={styles.mainTouchArea}
        activeOpacity={ACTIVE_OPACITY}
        onPress={openWorkoutDetails}
        accessibilityRole="button"
        accessibilityLabel={
          variant === 'history'
            ? t('historyJump.openWorkout', { name: workout.name })
            : t('feed.openWorkout', { defaultValue: 'Open workout' })
        }
      >
        {variant === 'history' ? (
          <WorkoutSessionPreview workout={workout} />
        ) : (
          <>
            <View style={styles.cardHeader}>
              <View style={styles.authorWrap}>
                {workout.profile?.avatar_url ? (
                  <Image source={{ uri: workout.profile.avatar_url }} style={styles.avatar} />
                ) : (
                  <View style={styles.avatarFallback}>
                    <Text style={styles.avatarFallbackText}>{initialsFromName(displayName)}</Text>
                  </View>
                )}

                <View style={styles.authorTextWrap}>
                  <Text style={styles.authorName}>{displayName}</Text>
                  <Text style={styles.authorMeta}>{formatRelativeTime(workout.start_time, t, language)}</Text>
                </View>
              </View>

              <View style={styles.headerChips}>
                <PrBadge count={workout.prCount} />

                <View style={styles.durationChip}>
                  <Ionicons name="time-outline" size={13} color={palette.accent} />
                  <Text style={styles.durationText}>
                    {formatDuration(workout.start_time, workout.end_time)}
                  </Text>
                </View>
              </View>
            </View>

            <Text style={styles.workoutName}>{workout.name}</Text>
            {workout.notes ? (
              <Text style={styles.workoutNotes} numberOfLines={2}>
                {workout.notes}
              </Text>
            ) : null}

            <View style={styles.metricsRow}>
              <View style={styles.metricBlock}>
                <Text style={styles.metricValue}>
                  {countWorkingSetsOnly ? workout.workingSets : workout.totalSets}
                </Text>
                <Text style={styles.metricLabel}>{t('feed.metrics.sets')}</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricBlock}>
                <Text style={styles.metricValue}>{localizedExerciseNames.length}</Text>
                <Text style={styles.metricLabel}>{t('feed.metrics.exercises')}</Text>
              </View>
            </View>

            {localizedExerciseNames.length > 0 ? (
              <View style={styles.exercisePreviewWrap}>
                {previewExerciseNames.map((name, index) => (
                  <View key={`${name}-${index}`} style={styles.exercisePreviewRow}>
                    <View style={styles.exerciseBullet} />
                    <Text style={styles.exercisePreviewText} numberOfLines={1}>
                      {name}
                    </Text>
                  </View>
                ))}

                {/* Text rather than its own TouchableOpacity: the whole card is
                already the button that opens the workout, and nesting one
                pressable in another renders a <button> inside a <button> on
                web, which is invalid and warns about hydration. */}
                {hiddenExerciseCount > 0 ? (
                  <View style={styles.showMoreRow}>
                    <Text style={styles.showMoreText}>
                      {t('feed.showMoreExercises', { count: hiddenExerciseCount })}
                    </Text>
                    <Ionicons name="chevron-forward" size={13} color={palette.accent} />
                  </View>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </TouchableOpacity>

      <DismissibleBottomSheet visible={sheetMode !== 'closed'} onClose={closeSheet}>
        {sheetMode === 'share' ? (
          <ShareWorkoutSheet
            input={share.shareInput}
            ownerVisibility={share.ownerVisibility}
            notice={share.notice}
            onCancel={closeSheet}
            onChoose={(choice) => {
              void share.chooseShare(choice).then((result) => {
                if (result.status === 'copied') {
                  closeSheet();
                  // After the sheet exit so our toast is not under the modal /
                  // racing a browser clipboard banner.
                  setTimeout(() => {
                    showToast({ message: result.message, tone: 'info' });
                  }, 220);
                }
              });
            }}
          />
        ) : (
          <WorkoutActionsMenu
            canManage={canManage}
            canDelete={Boolean(onDeleteWorkout)}
            onSelect={handleMenuSelect}
            onCancel={closeSheet}
          />
        )}
      </DismissibleBottomSheet>

      <View style={styles.interactionRow}>
        <TouchableOpacity
          style={[styles.interactionButton, resolvedHasLiked && styles.likeButtonActive]}
          activeOpacity={ACTIVE_OPACITY}
          onPress={onToggleLike}
          disabled={interactionsDisabled || resolvedIsLikePending}
          accessibilityRole="button"
          accessibilityLabel={
            resolvedHasLiked
              ? t('feed.unlikeWorkout', { defaultValue: 'Unlike workout' })
              : t('feed.likeWorkout', { defaultValue: 'Like workout' })
          }
        >
          {resolvedIsLikePending ? (
            <ActivityIndicator size="small" color={resolvedHasLiked ? palette.accent : palette.textMuted} />
          ) : (
            <Ionicons
              name={resolvedHasLiked ? 'heart' : 'heart-outline'}
              size={17}
              color={resolvedHasLiked ? palette.accent : palette.textMuted}
            />
          )}
          <Text style={[styles.interactionText, resolvedHasLiked && styles.likeTextActive]}>
            {resolvedLikeCount}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.interactionButtonStatic}
          activeOpacity={ACTIVE_OPACITY}
          onPress={onOpenComments}
          disabled={!onOpenComments}
          accessibilityRole="button"
          accessibilityLabel={t('feed.openComments', { defaultValue: 'Open comments' })}
        >
          <Ionicons name="chatbubble-outline" size={17} color={palette.textMuted} />
          <Text style={styles.interactionText}>{unknownCount ? null : resolvedCommentsCount}</Text>
        </TouchableOpacity>

        {/* One menu instead of a lone copy icon: it also gives someone else's
            workout a share action without offering edit or copy. */}
        <TouchableOpacity
          style={styles.interactionButtonStatic}
          activeOpacity={ACTIVE_OPACITY}
          onPress={() => setSheetMode('menu')}
          accessibilityRole="button"
          accessibilityLabel={t('feed.workoutActions', { defaultValue: 'Workout actions' })}
        >
          <Ionicons name="ellipsis-horizontal" size={17} color={palette.textMuted} />
        </TouchableOpacity>
      </View>

      {variant === 'feed' && onOpenComments && (unknownCount || resolvedCommentsCount > 0) ? (
        <TouchableOpacity
          style={styles.latestCommentWrap}
          activeOpacity={ACTIVE_OPACITY}
          onPress={onOpenComments}
          accessibilityRole="button"
          accessibilityLabel={t('feed.openComments', { defaultValue: 'Open comments' })}
        >
          {preview && (
            <Text style={styles.latestCommentAuthor} numberOfLines={1}>{preview.author}</Text>
          )}
          <Text style={styles.latestCommentContent} numberOfLines={1}>
            {preview?.content ?? t('feed.openComments')}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: CARD_BG,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: palette.border,
    paddingHorizontal: 16,
    paddingVertical: 16,
    marginBottom: 14,
  },
  mainTouchArea: {
    borderRadius: 0,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  authorWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: 8,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    marginRight: 10,
  },
  avatarFallback: {
    width: 40,
    height: 40,
    borderRadius: 20,
    marginRight: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.bgPrimary,
    borderWidth: 1,
    borderColor: palette.border,
  },
  avatarFallbackText: {
    color: palette.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  authorTextWrap: {
    flex: 1,
  },
  authorName: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 0,
  },
  authorMeta: {
    color: palette.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  headerChips: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
  },
  durationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 3,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.bgPrimary,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  durationText: {
    color: palette.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  workoutName: {
    color: palette.textPrimary,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 10,
  },
  workoutNotes: {
    color: palette.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    backgroundColor: palette.bgAlt,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 8,
  },
  metricBlock: {
    flex: 1,
    alignItems: 'center',
  },
  metricValue: {
    color: palette.textPrimary,
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginBottom: 3,
  },
  metricLabel: {
    color: palette.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  metricDivider: {
    width: 1,
    height: 30,
    backgroundColor: palette.border,
    marginHorizontal: 4,
  },
  exerciseGroupsWrap: {
    rowGap: 4,
  },
  exerciseGroupCard: {
    borderRadius: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  exerciseGroupName: {
    color: palette.textPrimary,
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 2,
  },
  setHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
    minHeight: 24,
  },
  setHeaderText: {
    color: palette.textSecondary,
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.2,
  },
  setColumnNumber: {
    width: 44,
    textAlign: 'center',
  },
  setColumnWeight: {
    width: 72,
    textAlign: 'center',
  },
  setColumnReps: {
    width: 72,
    textAlign: 'center',
  },
  setColumnRir: {
    width: 52,
    textAlign: 'center',
  },
  setRow: {
    minHeight: 26,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
    paddingVertical: 0,
  },
  setCellNumber: {
    color: palette.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  setCellWeight: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  setCellReps: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  setCellRir: {
    color: palette.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  noSetsWrap: {
    borderRadius: 0,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.bgPrimary,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  noSetsText: {
    color: palette.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
  },
  interactionRow: {
    marginTop: 14,
    borderTopWidth: 1,
    borderTopColor: palette.border,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
  },
  interactionButton: {
    minHeight: 48,
    minWidth: 48,
    borderRadius: Radius.button,
    backgroundColor: palette.surfaceAlt,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 4,
  },
  interactionButtonStatic: {
    minHeight: 48,
    minWidth: 48,
    borderRadius: Radius.button,
    backgroundColor: palette.surfaceAlt,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 4,
  },
  likeButtonActive: {
    borderColor: palette.accent,
    backgroundColor: palette.accentSoft,
  },
  interactionText: {
    color: palette.textMuted,
    fontSize: 13,
    fontWeight: '700',
  },
  likeTextActive: {
    color: palette.accent,
  },
  exercisePreviewWrap: {
    marginTop: 8,
    paddingHorizontal: 4,
    rowGap: 4,
  },
  exercisePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
  },
  exerciseBullet: {
    width: 3,
    height: 3,
    borderRadius: 999,
    backgroundColor: palette.textMuted,
    flexShrink: 0,
  },
  exercisePreviewText: {
    flex: 1,
    color: palette.textSecondary,
    fontSize: 14,
    lineHeight: 22,
  },
  showMoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 2,
    marginTop: 2,
    alignSelf: 'flex-start',
  },
  showMoreText: {
    color: palette.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  latestCommentWrap: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: palette.border,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
  },
  latestCommentAuthor: {
    maxWidth: '45%',
    color: palette.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  latestCommentContent: {
    color: palette.textSecondary,
    fontSize: 12,
    flex: 1,
  },
});
