import { type ComponentRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { LineChart } from '@/components/common/WorkoutCharts';
import {
  ActivityIndicator,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Colors } from '@/constants/theme';
import { ACTIVE_OPACITY, Radius } from '@/constants/Styles';
import { getExerciseMuscleTranslationKey, getEquipmentTranslationKey } from '@/constants/exerciseCatalog';
import { BackButton } from '@/components/common/BackButton';
import { usePreferences } from '@/context/PreferencesContext';
import { useWorkoutContext } from '@/context/WorkoutContext';
import type { Tables } from '@/types/database';
import { getSessionUserOrThrow } from '@/services/authUserService';
import { getExercisesByIds } from '@/services/exerciseCatalogService';
import { useExerciseDetailsData } from '@/hooks/useExerciseDetailsData';
import {
  formatExerciseAxisDate,
  formatExerciseHistoryDate,
  type ExerciseProgressPoint,
  type ProgressMetric,
} from '@/services/statsService';
import { estimateOneRepMax } from '@/utils/estimateOneRepMax';
import { getLocalizedExerciseMuscle, getLocalizedExerciseName } from '@/utils/exerciseLocalization';
import { getExerciseImageUrl } from '@/utils/exerciseImage';
import { usableScreenWidth } from '@/utils/screenWidth';
import {
  isChartAtNewestEnd,
  resolveChartScrollMax,
  resolveInitialPointerIndex,
  resolveDragScrollX,
} from '@/utils/chartViewport';
import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';

const palette = Colors.dark;

const Y_AXIS_LABEL_WIDTH = 52;
const CHART_EDGE_SPACING = 20;
/** Keep points tappable; if they cannot fit, the chart scrolls instead of clipping. */
const MIN_POINT_SPACING = 48;
const CHART_PAGE_RATIO = 0.75;
/** Same pace as a deliberate click while holding Anteriores / Recentes. */
const CHART_HOLD_INTERVAL_MS = 380;

type ChartRange = '3m' | '1y' | 'all';
type ChartMetric = Extract<ProgressMetric, 'weight' | 'e1rm'>;

// The pointer origin adds initialSpacing twice; keep the dot aligned with its point.
const POINTER_X_CORRECTION = -CHART_EDGE_SPACING;
/** Must match `styles.activeDataPoint` — gifted-charts centres custom points with dataPointWidth/Height (default 4). */
const ACTIVE_POINT_SIZE = 12;

/** Must match `styles.chartWrap` — the plot gets what is left after it. */
const CHART_WRAP_PADDING = 8;
/** Must match `styles.content` and `styles.card`, which sit between screen and chart. */
const SCREEN_PADDING = 18;
const CARD_PADDING = 12;
const CHART_HORIZONTAL_INSETS = (SCREEN_PADDING + CARD_PADDING + CHART_WRAP_PADDING) * 2;
/** Starting point for the axis step; the count grows from here to leave headroom. */
const CHART_SECTIONS = 4;
/** More lines than this and the axis turns into noise. */
const MAX_CHART_SECTIONS = 6;

/**
 * Rounds a step up to something a person reads without thinking: 1, 2, 2.5 or 5
 * times a power of ten. Dividing the raw spread by the number of sections gives
 * axis labels like 24, 62, 101 — correct, and useless at a glance.
 */
function niceAxisStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) {
    return 1;
  }

  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;

  for (const candidate of [1, 2, 2.5, 5]) {
    if (normalized <= candidate) {
      return candidate * magnitude;
    }
  }

  return 10 * magnitude;
}

/** At most ~one date label every ~80px so PT dates stay readable while scrolling. */
function shouldLabelPoint(
  index: number,
  total: number,
  pointSpacing: number,
  options?: { hideFirst?: boolean }
): boolean {
  if (total <= 1) {
    return true;
  }

  // First label often clips under the Y-axis when the chart is paged.
  if (options?.hideFirst && index === 0) {
    return false;
  }

  if (index === total - 1) {
    return true;
  }

  if (index === 0) {
    return true;
  }

  const minLabelGapPx = 80;
  const step = Math.max(1, Math.ceil(minLabelGapPx / Math.max(1, pointSpacing)));
  return index % step === 0;
}

type ChartScrollAnchor =
  | { kind: 'end' }
  | { kind: 'start' }
  | { kind: 'date'; date: string };

function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Null means no cut-off: every session the exercise has. */
function rangeStartDate(range: ChartRange): string | null {
  if (range === 'all') {
    return null;
  }

  const date = new Date();
  if (range === '3m') {
    date.setMonth(date.getMonth() - 3);
  } else {
    date.setFullYear(date.getFullYear() - 1);
  }
  return localDateKey(date);
}

function nextChartScrollX(
  current: number,
  max: number,
  plotWidth: number,
  direction: -1 | 1
): number {
  const page = Math.max(120, plotWidth * CHART_PAGE_RATIO);
  return Math.min(max, Math.max(0, current + direction * page));
}

if (typeof __DEV__ !== 'undefined' && __DEV__) {
  console.assert(nextChartScrollX(900, 900, 300, -1) === 675, 'older chart page');
  console.assert(nextChartScrollX(0, 900, 300, -1) === 0, 'chart start clamp');
  console.assert(nextChartScrollX(800, 900, 300, 1) === 900, 'chart end clamp');
}

function formatProgressDateLabel(dateIso: string, language: string): string {
  return formatExerciseAxisDate(dateIso, language);
}

function buildActiveProgressPoint(
  activeExercise: ActiveExercise | undefined,
  metric: ChartMetric,
  language: string
): ExerciseProgressPoint | null {
  if (!activeExercise) {
    return null;
  }

  const completedSets = activeExercise.sets.filter(
    (setItem) =>
      setItem.completed &&
      setItem.set_type !== 'warmup' &&
      (setItem.weight ?? 0) > 0 &&
      (metric === 'weight' || (setItem.reps ?? 0) > 0)
  );

  if (completedSets.length === 0) {
    return null;
  }

  let maxWeight = 0;
  let maxWeightReps = 0;
  let estimated1RMMax = 0;
  let volumeTotal = 0;
  let repsTotal = 0;

  for (const setItem of completedSets) {
    const weight = setItem.weight ?? 0;
    const reps = setItem.reps ?? 0;
    volumeTotal += weight * reps;
    repsTotal += reps;
    estimated1RMMax = Math.max(estimated1RMMax, estimateOneRepMax(weight, reps, setItem.rir));

    if (weight > maxWeight || (weight === maxWeight && reps > maxWeightReps)) {
      maxWeight = weight;
      maxWeightReps = reps;
    }
  }

  const date = localDateKey();
  const estimated = Number(estimated1RMMax.toFixed(1));
  const heaviest = Number(maxWeight.toFixed(1));

  return {
    date,
    label: formatProgressDateLabel(date, language),
    value: metric === 'e1rm' ? estimated : heaviest,
    volumeTotal: Math.round(volumeTotal),
    repsTotal: Math.round(repsTotal),
    durationMinutes: 0,
    estimated1RMMax: estimated,
    maxWeight: heaviest,
    maxWeightReps: Math.round(maxWeightReps),
    isActive: true,
  };
}

const SCREEN_BG = palette.bgPrimary;
const CARD_BG = palette.cardBg;
const CHART_NEON = '#3B82F6';

function formatNumericValue(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (safe >= 1000) return safe.toLocaleString();
  return Number.isInteger(safe) ? `${safe}` : safe.toFixed(1);
}

function formatCompactNumber(value: number | string): string {
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9+-.]/g, ''));
  const safe = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  if (safe >= 100) return `${Math.round(safe)}`;
  return Number.isInteger(safe) ? `${safe}` : safe.toFixed(1);
}

export default function ExerciseDetailScreen() {
  const { t } = useTranslation();
  const { language } = usePreferences();
  const { width: windowWidth } = useWindowDimensions();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const { activeExercises, hasActiveWorkout } = useWorkoutContext();

  const metricFilters = useMemo(
    () =>
      [
        { key: 'weight' as const, label: t('exercise.detail.metricHeaviest') },
        { key: 'e1rm' as const, label: t('exercise.detail.metricE1rm') },
      ] as const,
    [t]
  );

  const rangeFilters = useMemo(
    () =>
      [
        { key: '3m' as const, label: t('exercise.detail.range3m') },
        { key: '1y' as const, label: t('exercise.detail.range1y') },
        { key: 'all' as const, label: t('exercise.detail.rangeAll') },
      ] as const,
    [t]
  );

  const exerciseId = useMemo(() => {
    const raw = params.id;
    if (!raw) return null;
    return (Array.isArray(raw) ? raw[0] : raw)?.trim() || null;
  }, [params.id]);

  const [exercise, setExercise] = useState<Tables<'exercises'> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailsAccess, setDetailsAccess] = useState<'pending' | 'open' | 'custom'>('pending');

  const [metric, setMetric] = useState<ChartMetric>('weight');
  const [range, setRange] = useState<ChartRange>('3m');
  const { progress, records, history, isLoadingStats, isLoadingMoreHistory, hasMoreHistory, statsError, reloadStats, loadMoreHistory } = useExerciseDetailsData(detailsAccess === 'open' ? exerciseId : null);
  const [chartScrollPosition, setChartScrollPosition] = useState({ x: 0, max: 0 });
  const [chartDragging, setChartDragging] = useState(false);
  const [selectedChartDate, setSelectedChartDate] = useState<string | null>(null);
  /** First open pins to newest; filter changes keep how far back you had scrolled. */
  const [pinChartToEnd, setPinChartToEnd] = useState(true);

  const chartScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const chartPressStartXRef = useRef<number | null>(null);
  const lastScrollXRef = useRef(0);
  const chartScrollMaxRef = useRef(0);
  const chartHoldIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chartDragRef = useRef<{ startX: number; startScrollX: number } | null>(null);
  const pendingAnchorRef = useRef<ChartScrollAnchor | null>(null);
  const chartProgressRef = useRef<ExerciseProgressPoint[]>([]);
  const lineSpacingRef = useRef(MIN_POINT_SPACING);
  const needsHorizontalScrollRef = useRef(false);

  // What is left for the chart after the screen's own padding. It used to be
  // measured against the window, which on a desktop browser is the whole page
  // while the app draws inside a phone-sized frame — so the chart was built
  // ~60px wider than the card and the newest point was drawn past its edge,
  // present but never visible.
  const chartWidth = useMemo(
    () => Math.min(Math.max(200, usableScreenWidth(windowWidth) - CHART_HORIZONTAL_INSETS), 360),
    [windowWidth]
  );

  // What gifted-charts calls `width` is the plot only — the y-axis labels are
  // drawn outside it and added on top, and the spacing at each end on top of
  // that. Counting only one end is what still let the last point sit past the
  // right edge once the width itself was right.
  const plotWidth = useMemo(
    () => Math.max(160, chartWidth - Y_AXIS_LABEL_WIDTH - CHART_EDGE_SPACING * 2),
    [chartWidth]
  );

  const activeProgressPoint = useMemo(() => {
    if (!exerciseId || !hasActiveWorkout) {
      return null;
    }

    const activeExercise = activeExercises.find((item) => item.exercise.id === exerciseId);
    return buildActiveProgressPoint(activeExercise, metric, language);
  }, [activeExercises, exerciseId, hasActiveWorkout, language, metric]);

  const chartProgress = useMemo(() => {
    const since = rangeStartDate(range);
    const inRange = (since ? progress.filter((point) => point.date >= since) : progress)
      .map((point) => ({
        ...point,
        value: metric === 'e1rm' ? point.estimated1RMMax : point.maxWeight,
      }));

    const finished = activeProgressPoint
      ? inRange.filter((point) => point.date !== activeProgressPoint.date)
      : inRange;

    return activeProgressPoint ? [...finished, activeProgressPoint] : finished;
  }, [activeProgressPoint, metric, progress, range]);

  const selectedChartPoint = chartProgress.find((point) => point.date === selectedChartDate) ?? chartProgress[chartProgress.length - 1];

  // Reserves the axis gutter and both end margins before dividing, otherwise
  // the final point is drawn half outside the plot.
  //
  // Floor at MIN_POINT_SPACING so a long history never compresses into a smear
  // that clips the newest sessions — the chart grows and scrolls instead.
  const lineSpacing = useMemo(() => {
    if (chartProgress.length <= 1) {
      return MIN_POINT_SPACING;
    }

    const usable = plotWidth - CHART_EDGE_SPACING * 2;
    const fitted = Math.floor(usable / (chartProgress.length - 1));
    return Math.max(MIN_POINT_SPACING, fitted);
  }, [plotWidth, chartProgress.length]);

  const chartContentWidth = useMemo(() => {
    if (chartProgress.length <= 1) {
      return plotWidth;
    }

    return CHART_EDGE_SPACING * 2 + lineSpacing * (chartProgress.length - 1);
  }, [chartProgress.length, lineSpacing, plotWidth]);

  const needsHorizontalScroll = chartContentWidth > plotWidth + 1;
  const computedScrollMax = useMemo(
    () => resolveChartScrollMax(chartContentWidth, plotWidth),
    [chartContentWidth, plotWidth]
  );
  const atNewestEnd = isChartAtNewestEnd(chartScrollPosition.x, chartScrollPosition.max);

  useLayoutEffect(() => {
    chartProgressRef.current = chartProgress;
    lineSpacingRef.current = lineSpacing;
    needsHorizontalScrollRef.current = needsHorizontalScroll;
  }, [chartProgress, lineSpacing, needsHorizontalScroll]);

  // Fitted charts do not fire onScroll — clear stale x/max so a range change cannot drift left.
  useEffect(() => {
    if (needsHorizontalScroll) {
      return;
    }

    lastScrollXRef.current = 0;
    chartScrollMaxRef.current = 0;
    setChartScrollPosition({ x: 0, max: 0 });
  }, [needsHorizontalScroll, chartProgress.length]);

  useEffect(() => {
    chartScrollMaxRef.current = computedScrollMax;
    setChartScrollPosition((current) =>
      current.max === computedScrollMax ? current : { ...current, max: computedScrollMax }
    );
  }, [computedScrollMax]);

  const handleChartScroll = useCallback((event: {
    nativeEvent: {
      contentOffset: { x: number };
    };
  }) => {
    const x = Math.max(0, event.nativeEvent.contentOffset.x);
    lastScrollXRef.current = x;
    chartScrollMaxRef.current = computedScrollMax;
    setChartScrollPosition({ x, max: computedScrollMax });
  }, [computedScrollMax]);

  const moveChart = useCallback(
    (direction: -1 | 1) => {
      const viewport = chartScrollRef.current;
      if (!viewport) return;

      const next = nextChartScrollX(
        lastScrollXRef.current,
        chartScrollMaxRef.current,
        plotWidth,
        direction
      );

      lastScrollXRef.current = next;
      viewport.scrollTo({ x: next, animated: true });
      setChartScrollPosition((current) => ({ ...current, x: next, max: chartScrollMaxRef.current }));
    },
    [plotWidth]
  );

  const stopChartHold = useCallback(() => {
    if (chartHoldIntervalRef.current) {
      clearInterval(chartHoldIntervalRef.current);
      chartHoldIntervalRef.current = null;
    }
  }, []);

  const startChartHold = useCallback(
    (direction: -1 | 1) => {
      stopChartHold();
      if (!chartScrollRef.current) return;
      chartPressStartXRef.current = lastScrollXRef.current;

      const step = () => {
        const x = lastScrollXRef.current;
        const max = chartScrollMaxRef.current;
        if (direction < 0 && x <= 1) {
          stopChartHold();
          return;
        }
        if (direction > 0 && x >= max - 1) {
          stopChartHold();
          return;
        }
        moveChart(direction);
      };

      step();
      chartHoldIntervalRef.current = setInterval(step, CHART_HOLD_INTERVAL_MS);
    },
    [moveChart, stopChartHold]
  );

  useEffect(() => () => stopChartHold(), [stopChartHold]);

  const handleChartMouseDown = useCallback((event: { button?: number; clientX?: number; nativeEvent?: { button?: number; clientX?: number } }) => {
    if (Platform.OS !== 'web') {
      return;
    }

    const button = event.button ?? event.nativeEvent?.button ?? 0;
    if (button !== 0 || !needsHorizontalScrollRef.current || !chartScrollRef.current) {
      return;
    }

    const clientX = event.clientX ?? event.nativeEvent?.clientX ?? 0;
    chartDragRef.current = { startX: clientX, startScrollX: lastScrollXRef.current };
    setChartDragging(true);
  }, []);

  useEffect(() => {
    if (!chartDragging || Platform.OS !== 'web') {
      return;
    }

    const onMove = (event: MouseEvent) => {
      const drag = chartDragRef.current;
      const viewport = chartScrollRef.current;
      if (!drag || !viewport) {
        return;
      }

      event.preventDefault();
      const next = resolveDragScrollX(
        drag.startScrollX,
        drag.startX,
        event.clientX,
        chartScrollMaxRef.current
      );
      lastScrollXRef.current = next;
      viewport.scrollTo({ x: next, animated: false });
      setChartScrollPosition({ x: next, max: chartScrollMaxRef.current });
    };

    const onUp = () => {
      chartDragRef.current = null;
      setChartDragging(false);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [chartDragging]);

  const rememberChartScrollAnchor = useCallback(() => {
    const max = chartScrollMaxRef.current;
    const x = lastScrollXRef.current;
    const points = chartProgressRef.current;
    const spacing = lineSpacingRef.current;

    // No overflow (or already on Recentes): stay pinned to the newest end.
    if (!chartScrollRef.current || !needsHorizontalScrollRef.current || max <= 1 || x >= max - 2) {
      pendingAnchorRef.current = { kind: 'end' };
      setPinChartToEnd(true);
      return;
    }

    if (x <= 2) {
      pendingAnchorRef.current = { kind: 'start' };
      setPinChartToEnd(false);
      return;
    }

    const leftIndex = Math.min(
      points.length - 1,
      Math.max(0, Math.round(x / Math.max(1, spacing)))
    );
    const date = points[leftIndex]?.date;
    pendingAnchorRef.current = date ? { kind: 'date', date } : { kind: 'end' };
    setPinChartToEnd(!date);
  }, []);

  const selectMetric = useCallback((next: ChartMetric) => {
    if (next === metric) return;
    setMetric(next);
  }, [metric]);

  const selectRange = useCallback(
    (next: ChartRange) => {
      if (next === range) return;
      rememberChartScrollAnchor();
      setRange(next);
    },
    [range, rememberChartScrollAnchor]
  );

  const loadExercise = useCallback(async () => {
    if (!exerciseId) {
      setError(t('exercise.detail.notFound'));
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    setDetailsAccess('pending');

    try {
      const results = await getExercisesByIds([exerciseId]);
      const found = results.find((e) => e.id === exerciseId) ?? null;

      if (!found) {
        setError(t('exercise.detail.notFound'));
        setExercise(null);
        return;
      }

      const user = await getSessionUserOrThrow();
      setExercise(found);
      setDetailsAccess(found.is_custom && found.created_by !== user.id ? 'custom' : 'open');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'));
    } finally {
      setIsLoading(false);
    }
  }, [exerciseId, t]);

  useEffect(() => { void loadExercise(); }, [loadExercise]);

  const imageUrl = useMemo(() => {
    if (!exercise) return null;
    return getExerciseImageUrl(exercise);
  }, [exercise]);

  const exerciseName = exercise ? getLocalizedExerciseName(exercise, language) : '';

  const muscleLabel = useMemo(() => {
    if (!exercise) return '';
    const key = getExerciseMuscleTranslationKey({
      muscleGroup: exercise.muscle_group,
      muscleEn: exercise.muscle_en,
      musclePt: exercise.muscle_pt,
      name: exercise.name,
      nameEn: exercise.name_en,
      namePt: exercise.name_pt,
    });
    return key ? t(key) : getLocalizedExerciseMuscle(exercise, language) ?? '';
  }, [exercise, language, t]);

  const equipmentLabel = useMemo(() => {
    if (!exercise?.equipment) return '';
    const key = getEquipmentTranslationKey(exercise.equipment);
    return key ? t(key) : exercise.equipment;
  }, [exercise, t]);

  const lineData = useMemo(() => {
    let lastFinishedIndex = -1;
    for (let i = chartProgress.length - 1; i >= 0; i -= 1) {
      if (!chartProgress[i]?.isActive) {
        lastFinishedIndex = i;
        break;
      }
    }

    return chartProgress.map((point, index) => {
      const isLatestFinished = !point.isActive && index === lastFinishedIndex;
      const isActive = Boolean(point.isActive);

      return {
        value: Math.max(0, point.value),
        // Only some labels are drawn: one per session turns into a smear of
        // overlapping dates as soon as there is any history.
        label: shouldLabelPoint(index, chartProgress.length, lineSpacing, {
          hideFirst: needsHorizontalScroll,
        })
          ? point.label
          : '',
        // The session you just did is the one you are looking for.
        dataPointColor: isActive ? 'transparent' : isLatestFinished ? palette.textPrimary : CHART_NEON,
        dataPointRadius: isActive || isLatestFinished ? 6 : 4,
        ...(isActive
          ? {
              // Library anchors customDataPoint at getX/getY minus half of these.
              // Defaults are 4×4; our hollow ring is 12×12, so without this the
              // ring sat a few pixels down-right of the line tip (review note).
              dataPointWidth: ACTIVE_POINT_SIZE,
              dataPointHeight: ACTIVE_POINT_SIZE,
              customDataPoint: () => <View style={styles.activeDataPoint} />,
            }
          : null),
        point,
      };
    });
  }, [chartProgress, lineSpacing, needsHorizontalScroll]);

  // Restore viewport after a range change using an explicit anchor (end/start/date).
  useEffect(() => {
    const anchor = pendingAnchorRef.current;
    if (!anchor) {
      return;
    }

    pendingAnchorRef.current = null;

    const max = resolveChartScrollMax(chartContentWidth, plotWidth);
    let x = max;

    if (anchor.kind === 'start') {
      x = 0;
    } else if (anchor.kind === 'date') {
      const index = chartProgress.findIndex((point) => point.date === anchor.date);
      if (index >= 0) {
        x = Math.min(max, Math.max(0, index * lineSpacing));
      }
    }

    setPinChartToEnd(anchor.kind === 'end');

    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      chartScrollRef.current?.scrollTo({ x, animated: false });
      lastScrollXRef.current = x;
      chartScrollMaxRef.current = max;
      setChartScrollPosition({ x, max });
    };

    const frame = requestAnimationFrame(apply);
    const timeout = setTimeout(apply, 50);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
    };
  }, [chartContentWidth, plotWidth, chartProgress, lineSpacing, range]);

  const initialPointerIndex = useMemo(() => {
    const focusedDate = selectedChartDate;
    if (focusedDate) {
      const focusedIndex = chartProgress.findIndex((point) => point.date === focusedDate);
      if (focusedIndex >= 0) {
        return focusedIndex;
      }
    }

    return resolveInitialPointerIndex(chartProgress);
  }, [chartProgress, selectedChartDate]);

  // Scaled to the data, not to zero. A progression chart anchored at zero turns
  // 100 kg to 110 kg into a step you cannot see; the interesting range is
  // between the values.
  const chartRange = useMemo(() => {
    const values = lineData.map((item) => item.value).filter((value) => Number.isFinite(value));

    if (values.length === 0) {
      return { min: 0, max: CHART_SECTIONS, sections: CHART_SECTIONS };
    }

    const highest = Math.max(...values);
    const lowest = Math.min(...values);
    const spread = highest - lowest;
    const padding = spread === 0 ? Math.max(1, highest * 0.1) : spread * 0.15;

    // Snap the bottom to a multiple of the step so every label lands on a round
    // number, then count whole steps up until the top clears the highest point.
    // The count has to be free to grow: fixing it at four put the top of the
    // axis exactly on the best set, which drew it on the ceiling with its
    // marker cut off by the edge.
    const step = niceAxisStep((spread + padding * 2) / CHART_SECTIONS);
    const min = Math.max(0, Math.floor((lowest - padding) / step) * step);

    let sections = Math.ceil((highest + padding - min) / step);
    sections = Math.min(MAX_CHART_SECTIONS, Math.max(2, sections));

    if (min + step * sections <= highest) {
      sections += 1;
    }

    return { min, max: min + step * sections, sections };
  }, [lineData]);

  if (isLoading) {
    return (
      <SafeAreaView style={styles.screen} edges={['top']}>
        <StatusBar style="light" />
        <View style={styles.centered}>
          <ActivityIndicator size="small" color={palette.accent} />
          <Text style={styles.loadingText}>{t('exercise.detail.loading')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (detailsAccess === 'custom' && exercise) {
    return (
      <SafeAreaView style={styles.screen} edges={['top']}>
        <StatusBar style="light" />
        <View style={styles.headerRow}>
          <BackButton fallback="/(tabs)/exercises" />
        </View>
        <View style={styles.centered}>
          {imageUrl ? (
            <Image source={{ uri: imageUrl }} style={styles.customNoticeImage} />
          ) : null}
          <Text style={styles.customNoticeTitle}>{exerciseName}</Text>
          <Text style={styles.customNoticeBody}>
            {t('workoutDetails.customExerciseBody', { name: exerciseName })}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !exercise) {
    return (
      <SafeAreaView style={styles.screen} edges={['top']}>
        <StatusBar style="light" />
        <View style={styles.headerRow}>
          <BackButton fallback="/(tabs)/exercises" />
        </View>
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error ?? t('exercise.detail.notFound')}</Text>
          <TouchableOpacity style={styles.retryButton} activeOpacity={ACTIVE_OPACITY} onPress={() => void loadExercise()}>
            <Text style={styles.retryButtonText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <BackButton fallback="/(tabs)/exercises" />
        </View>

        {imageUrl ? (
          <View style={styles.imageContainer}>
            <Image source={{ uri: imageUrl }} style={styles.exerciseImage} resizeMode="cover" />
          </View>
        ) : (
          <View style={styles.imagePlaceholder}>
            <Ionicons name="barbell-outline" size={48} color={palette.inputStroke} />
          </View>
        )}

        <Text style={styles.title}>{exerciseName}</Text>
        <View style={styles.badgeRow}>
          {muscleLabel ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{muscleLabel}</Text>
            </View>
          ) : null}
          {equipmentLabel ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{equipmentLabel}</Text>
            </View>
          ) : null}
        </View>

        {/* Progression chart */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('exercise.detail.progressTitle')}</Text>
          <Text style={styles.cardSubtitle}>{t(`exercise.detail.progressSubtitle_${metric}`)}</Text>

          <View style={styles.metricToggleRow}>
            {metricFilters.map((opt) => {
              const isActive = metric === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.metricToggle, isActive && styles.metricToggleActive]}
                  activeOpacity={ACTIVE_OPACITY}
                  onPress={() => selectMetric(opt.key)}
                >
                  <Text style={[styles.metricToggleText, isActive && styles.metricToggleTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.metricToggleRow}>
            {rangeFilters.map((opt) => {
              const isActive = range === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.metricToggle, isActive && styles.metricToggleActive]}
                  activeOpacity={ACTIVE_OPACITY}
                  onPress={() => selectRange(opt.key)}
                >
                  <Text style={[styles.metricToggleText, isActive && styles.metricToggleTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {isLoadingStats ? (
            <View style={styles.chartStatusWrap}>
              <ActivityIndicator size="small" color={CHART_NEON} />
            </View>
          ) : lineData.length === 0 ? (
            <View style={styles.chartStatusWrap}>
              <Text style={styles.placeholderText}>{t('exercise.detail.noProgress')}</Text>
            </View>
          ) : (
            <View
              style={[
                styles.chartWrap,
                Platform.OS === 'web' && needsHorizontalScroll
                  ? chartDragging
                    ? styles.chartWrapDragging
                    : styles.chartWrapDraggable
                  : null,
              ]}
              {...(Platform.OS === 'web' ? { onMouseDown: handleChartMouseDown } : null)}
            >
              {selectedChartPoint ? (
                <View style={styles.pointerCard}>
                  <Text style={styles.pointerDate}>{formatExerciseHistoryDate(selectedChartPoint.date, language)}</Text>
                  {selectedChartPoint.isActive ? <Text style={styles.pointerMeta}>{t('exercise.detail.pointerInProgress')}</Text> : null}
                  <Text style={styles.pointerValue}>{`${formatNumericValue(selectedChartPoint.maxWeight)} kg x ${selectedChartPoint.maxWeightReps}`}</Text>
                  {metric === 'e1rm' ? <Text style={styles.pointerMeta}>{t('exercise.detail.pointerE1rm', { value: formatNumericValue(selectedChartPoint.estimated1RMMax) })}</Text> : null}
                </View>
              ) : null}
              {needsHorizontalScroll ? (
                <View style={styles.chartNavigation}>
                  <TouchableOpacity
                    style={[
                      styles.chartNavigationButton,
                      chartScrollPosition.x <= 1 && styles.chartNavigationButtonDisabled,
                    ]}
                    activeOpacity={ACTIVE_OPACITY}
                    disabled={chartScrollPosition.x <= 1}
                    onPressIn={() => startChartHold(-1)}
                    onPress={() => {
                      if (chartPressStartXRef.current === null || lastScrollXRef.current === chartPressStartXRef.current) moveChart(-1);
                      chartPressStartXRef.current = null;
                    }}
                    onPressOut={stopChartHold}
                    accessibilityRole="button"
                    accessibilityLabel={t('exercise.detail.chartOlder')}
                  >
                    <Ionicons name="chevron-back" size={16} color={palette.textPrimary} />
                    <Text style={styles.chartNavigationText}>{t('exercise.detail.chartOlder')}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.chartNavigationButton,
                      atNewestEnd && styles.chartNavigationButtonDisabled,
                    ]}
                    activeOpacity={ACTIVE_OPACITY}
                    disabled={atNewestEnd}
                    onPressIn={() => startChartHold(1)}
                    onPress={() => {
                      if (chartPressStartXRef.current === null || lastScrollXRef.current === chartPressStartXRef.current) moveChart(1);
                      chartPressStartXRef.current = null;
                    }}
                    onPressOut={stopChartHold}
                    accessibilityRole="button"
                    accessibilityLabel={t('exercise.detail.chartNewer')}
                  >
                    <Text style={styles.chartNavigationText}>{t('exercise.detail.chartNewer')}</Text>
                    <Ionicons name="chevron-forward" size={16} color={palette.textPrimary} />
                  </TouchableOpacity>
                </View>
              ) : null}
              <LineChart
                key={`${exerciseId}-${needsHorizontalScroll ? 'paged' : 'fit'}`}
                data={lineData}
                width={plotWidth}
                height={220}
                initialSpacing={CHART_EDGE_SPACING}
                endSpacing={CHART_EDGE_SPACING}
                spacing={lineSpacing}
                curved
                thickness={2.5}
                color={CHART_NEON}
                hideDataPoints={false}
                dataPointsColor={CHART_NEON}
                yAxisOffset={chartRange.min}
                maxValue={chartRange.max - chartRange.min}
                noOfSections={chartRange.sections}
                yAxisColor={palette.borderStrong}
                xAxisColor={palette.borderStrong}
                yAxisLabelWidth={Y_AXIS_LABEL_WIDTH}
                yAxisTextStyle={styles.axisText}
                xAxisLabelTextStyle={styles.xAxisLabelText}
                rulesColor={palette.inputFill}
                formatYLabel={(label) => `${formatCompactNumber(label)} kg`}
                // Keep mounted across metric/range toggles — animation remounts feel like a refresh.
                isAnimated={false}
                scrollRef={chartScrollRef}
                disableScroll
                scrollToEnd={needsHorizontalScroll && pinChartToEnd}
                scrollAnimation={false}
                showScrollIndicator={false}
                onScroll={handleChartScroll}
                // The chart owns horizontal drag only for point inspection.
                // Paging history is kept on explicit buttons above, so it never
                // steals the page's vertical scroll gesture.
                getPointerProps={({ pointerIndex }: { pointerIndex: number }) => {
                  const point = lineData[pointerIndex]?.point;
                  if (point) {
                    setSelectedChartDate(point.date);
                  }
                }}
                pointerConfig={{
                  showPointerStrip: false,
                  pointerColor: palette.textPrimary,
                  radius: 5,
                  activatePointersOnLongPress: false,
                  activatePointersInstantlyOnTouch: true,
                  persistPointer: true,
                  resetPointerOnDataChange: true,
                  initialPointerIndex,
                  pointerComponent: () => <View style={styles.pointerDot} />,
                }}
              />
            </View>
          )}
        </View>

        {/* Personal Records */}
        {records ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('exercise.detail.prsTitle')}</Text>
            <View style={styles.prGrid}>
              <View style={styles.prCard}>
                <Text style={styles.prLabel}>{t('exercise.detail.heaviestSet')}</Text>
                <Text style={styles.prValue}>{`${formatNumericValue(records.heaviestWeight)} kg`}</Text>
              </View>
              <View style={styles.prCard}>
                <Text style={styles.prLabel}>{t('exercise.detail.best1rm')}</Text>
                <Text style={styles.prValue}>{`${formatNumericValue(records.bestEstimated1RM)} kg`}</Text>
              </View>
              <View style={styles.prCard}>
                <Text style={styles.prLabel}>{t('exercise.detail.bestDayVolume')}</Text>
                <Text style={styles.prValue}>{`${formatNumericValue(records.bestDayVolume)} kg`}</Text>
              </View>
              <View style={styles.prCard}>
                <Text style={styles.prLabel}>{t('exercise.detail.totalSets')}</Text>
                <Text style={styles.prValue}>{records.completedSetCount}</Text>
              </View>
            </View>
          </View>
        ) : isLoadingStats ? (
          <View style={styles.card} accessibilityLabel={t('common.loading')}>
            <Text style={styles.cardTitle}>{t('exercise.detail.prsTitle')}</Text>
            <View style={styles.prGrid}>
              {[0, 1, 2, 3].map((index) => (
                <View key={index} style={styles.prCard}>
                  <View style={[styles.skeletonLine, styles.skeletonLineShort]} />
                  <View style={[styles.skeletonLine, styles.skeletonLineValue]} />
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Workout History */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('exercise.detail.historyTitle')}</Text>
          {statsError ? (
            <View>
              <Text style={styles.placeholderText}>{statsError}</Text>
              <TouchableOpacity onPress={() => void reloadStats()} accessibilityRole="button">
                <Text style={styles.cardTitle}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {history.length === 0 && isLoadingStats ? (
            <View accessibilityLabel={t('common.loading')}>
              {[0, 1, 2].map((index) => (
                <View key={index} style={styles.historyCard}>
                  <View style={[styles.skeletonLine, styles.skeletonLineTitle]} />
                  <View style={[styles.skeletonLine, styles.skeletonLineShort]} />
                </View>
              ))}
            </View>
          ) : history.length === 0 ? (
            <Text style={styles.placeholderText}>{t('exercise.detail.noHistory')}</Text>
          ) : (
            history.map((entry) => (
              <TouchableOpacity
                key={entry.workoutId}
                style={styles.historyCard}
                activeOpacity={ACTIVE_OPACITY}
                onPress={() => router.push(`/workout/${entry.workoutId}` as any)}
              >
                <View style={styles.historyHeaderRow}>
                  <View style={styles.historyTextWrap}>
                    <Text style={styles.historyName}>{entry.workoutName}</Text>
                    <Text style={styles.historyMeta}>
                      {formatExerciseHistoryDate(entry.date, language)}{' \u2022 '}
                      {t('exercise.detail.workingSets', { count: entry.workingSetCount })}
                    </Text>
                  </View>
                  {entry.bestSet ? (
                    <Text style={styles.historyBest}>
                      {t('exercise.detail.bestSet', {
                        weight: formatNumericValue(entry.bestSet.weight),
                        reps: entry.bestSet.reps,
                      })}
                    </Text>
                  ) : null}
                  <Ionicons name="chevron-forward" size={16} color="#475569" />
                </View>

                {entry.sets.length > 0 ? (
                  <View style={styles.historySetsWrap}>
                    {entry.sets.map((setItem, setIndex) => (
                      <View key={`${entry.workoutId}-${setItem.setNumber ?? setIndex}`} style={styles.historySetRow}>
                        <Text style={styles.historySetNumber}>{setItem.setNumber ?? setIndex + 1}</Text>

                        {setItem.setType === 'warmup' ? (
                          <View style={styles.historySetTypeChip}>
                            <Text style={styles.historySetTypeChipText}>{t('workoutDetails.setTypeWarmup')}</Text>
                          </View>
                        ) : null}

                        <Text style={styles.historySetLoad}>
                          {`${formatNumericValue(setItem.weight)} kg \u00d7 ${setItem.reps}`}
                        </Text>

                        <Text style={styles.historySetRir}>
                          {`${t('workoutDetails.tableRir')} ${
                            setItem.setType === 'warmup' || setItem.rir === null
                              ? '\u2014'
                              : formatNumericValue(setItem.rir)
                          }`}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </TouchableOpacity>
            ))
          )}
          {hasMoreHistory ? (
            <TouchableOpacity onPress={() => void loadMoreHistory()} disabled={isLoadingMoreHistory} accessibilityRole="button">
              {isLoadingMoreHistory ? <ActivityIndicator color={palette.accent} /> : <Text style={styles.cardTitle}>{t('publicProfile.loadMore')}</Text>}
            </TouchableOpacity>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: SCREEN_BG,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 34,
    rowGap: 12,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  imageContainer: {
    borderRadius: Radius.card,
    overflow: 'hidden',
    backgroundColor: CARD_BG,
    marginBottom: 4,
  },
  exerciseImage: {
    width: '100%',
    height: 200,
  },
  imagePlaceholder: {
    height: 140,
    borderRadius: Radius.card,
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: palette.inputFill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    color: palette.textPrimary,
    fontSize: 26,
    fontWeight: '900',
  },
  badgeRow: {
    flexDirection: 'row',
    columnGap: 8,
    marginBottom: 4,
  },
  badge: {
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: palette.inputStroke,
    backgroundColor: palette.surfaceAlt,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badgeText: {
    color: palette.labelMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    backgroundColor: CARD_BG,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  cardTitle: {
    color: palette.textPrimary,
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 4,
  },
  cardSubtitle: {
    color: palette.labelMuted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
  },
  metricToggleRow: {
    flexDirection: 'row',
    columnGap: 8,
    marginBottom: 10,
  },
  metricToggle: {
    flex: 1,
    minHeight: 34,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.inputStroke,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricToggleActive: {
    borderColor: CHART_NEON,
    backgroundColor: palette.chipFillSelected,
  },
  metricToggleText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
  },
  metricToggleTextActive: {
    color: '#E5EDFF',
  },
  chartStatusWrap: {
    minHeight: 160,
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.inputFill,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  chartWrap: {
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.inputFill,
    backgroundColor: palette.surfaceAlt,
    minHeight: 300,
    paddingTop: 12,
    paddingBottom: 28,
    paddingHorizontal: CHART_WRAP_PADDING,
    // Was 'visible', which let the plot spill past the card edge.
    overflow: 'hidden',
  },
  chartWrapDraggable: {
    cursor: 'pointer' as const,
  },
  chartWrapDragging: {
    cursor: 'pointer' as const,
  },
  chartNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 6,
    marginBottom: 8,
  },
  chartNavigationButton: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 2,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.inputStroke,
    backgroundColor: palette.surface,
    paddingHorizontal: 7,
  },
  chartNavigationButtonDisabled: {
    opacity: 0.35,
  },
  chartNavigationText: {
    color: palette.textPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  pointerCard: {
    marginBottom: 8,
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    backgroundColor: palette.surface,
    paddingHorizontal: 10,
    paddingVertical: 8,
    rowGap: 2,
  },
  pointerDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: palette.textPrimary,
    transform: [{ translateX: POINTER_X_CORRECTION }],
  },
  activeDataPoint: {
    width: ACTIVE_POINT_SIZE,
    height: ACTIVE_POINT_SIZE,
    borderRadius: ACTIVE_POINT_SIZE / 2,
    borderWidth: 2,
    borderColor: palette.textPrimary,
    backgroundColor: 'transparent',
    borderStyle: 'dashed',
  },
  pointerDate: {
    color: palette.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  pointerValue: {
    color: palette.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  pointerMeta: {
    color: palette.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  axisText: {
    color: '#C5D0DE',
    fontSize: 11,
    fontWeight: '600',
  },
  xAxisLabelText: {
    color: '#C5D0DE',
    fontSize: 9,
    fontWeight: '600',
    width: 64,
    textAlign: 'center',
  },
  placeholderText: {
    color: palette.labelMuted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    paddingVertical: 16,
  },
  prGrid: {
    rowGap: 8,
  },
  prCard: {
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.inputFill,
    backgroundColor: palette.surfaceAlt,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  prLabel: {
    color: palette.labelMuted,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
    textTransform: 'uppercase',
    letterSpacing: 0.35,
  },
  prValue: {
    color: palette.textPrimary,
    fontSize: 19,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  historyCard: {
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.inputFill,
    backgroundColor: palette.surfaceAlt,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 6,
  },
  historyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  historyTextWrap: {
    flex: 1,
    paddingRight: 8,
  },
  historySetsWrap: {
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: palette.inputFill,
    paddingTop: 6,
    rowGap: 2,
  },
  historySetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
    minHeight: 22,
  },
  historySetNumber: {
    width: 18,
    color: '#8FA2BA',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  historySetTypeChip: {
    borderRadius: Radius.button,
    borderWidth: 1,
    borderColor: palette.inputFill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  historySetTypeChipText: {
    color: '#8FA2BA',
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  historySetLoad: {
    flex: 1,
    color: palette.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  historySetRir: {
    color: '#8FA2BA',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  historyName: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  historyMeta: {
    color: '#8FA2BA',
    fontSize: 12,
    fontWeight: '500',
  },
  historyBest: {
    color: '#60A5FA',
    fontSize: 12,
    fontWeight: '700',
    marginRight: 8,
    fontVariant: ['tabular-nums'],
  },
  skeletonLine: {
    height: 12,
    borderRadius: 6,
    backgroundColor: palette.inputFill,
  },
  skeletonLineTitle: {
    width: '55%',
    marginBottom: 8,
  },
  skeletonLineShort: {
    width: '35%',
  },
  skeletonLineValue: {
    width: '45%',
    height: 18,
    marginTop: 8,
  },
  loadingText: {
    color: palette.labelMuted,
    fontSize: 14,
    marginTop: 10,
  },
  customNoticeImage: {
    width: 96,
    height: 96,
    borderRadius: Radius.card,
    marginBottom: 16,
    backgroundColor: CARD_BG,
  },
  customNoticeTitle: {
    color: palette.textPrimary,
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  customNoticeBody: {
    color: palette.labelMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  errorText: {
    color: '#F87171',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 12,
  },
  retryButton: {
    backgroundColor: palette.accent,
    borderRadius: Radius.button,
    minHeight: 38,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
});
