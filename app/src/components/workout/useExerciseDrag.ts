import { useEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import type { LayoutChangeEvent, LayoutRectangle, NativeScrollEvent, NativeSyntheticEvent, ScrollView, ViewStyle } from 'react-native';

type Position = { from: number; to: number; offset: number; gap: number };
type Session = { from: number; start: number; dy: number; finger: number; to: number };

export function useExerciseDrag(blocks: { id: string }[], move: (from: number, to: number) => void) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const frames = useRef(new Map<string, LayoutRectangle>());
  const viewport = useRef({ offset: 0, height: 0, content: 0 });
  const session = useRef<Session | null>(null);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const [position, setPosition] = useState<Position | null>(null);

  function stop() {
    if (ticker.current !== null) {
      clearInterval(ticker.current);
      ticker.current = null;
    }
  }

  useEffect(() => stop, []);

  function update() {
    const current = session.current;
    if (!current) {
      return;
    }
    const { from, dy, start } = current;
    const frame = frames.current.get(blocks[from].id);
    if (!frame) {
      return;
    }
    const offset = dy + viewport.current.offset - start;
    const neighbor = frames.current.get(blocks[from + 1]?.id ?? blocks[from - 1]?.id);
    const gap = neighbor ? Math.abs(neighbor.y - frame.y) - (neighbor.y > frame.y ? frame.height : neighbor.height) : 0;
    const direction = offset > 0 ? 1 : -1;
    let to = from;
    for (let i = from + direction; i >= 0 && i < blocks.length; i += direction) {
      const row = frames.current.get(blocks[i].id);
      if (!row) {
        break;
      }
      const edge = frame.y + offset + (direction > 0 ? frame.height : 0);
      if (direction * (edge - row.y - row.height / 2) < 0) {
        break;
      }
      to = i;
    }
    current.to = to;
    setPosition({ from, to, offset, gap: frame.height + gap });
  }

  function begin(from: number, localY: number) {
    const frame = frames.current.get(blocks[from].id);
    if (!frame) {
      return;
    }
    stop();
    const start = viewport.current.offset;
    session.current = { from, to: from, start, dy: 0, finger: frame.y - start + localY };
    update();
    ticker.current = setInterval(() => {
      const current = session.current;
      if (!current || Math.abs(current.dy) < 5) {
        return;
      }
      const { offset, height, content } = viewport.current;
      const y = current.finger + current.dy;
      const step = y < 52 ? -10 : y > height - 52 ? 10 : 0;
      const next = Math.max(0, Math.min(content - height, offset + step));
      if (step && next !== offset) {
        scroll.current?.scrollTo({ y: next, animated: false });
      }
    }, 16);
  }

  function drag(dy: number) {
    if (session.current) {
      session.current.dy = dy;
      update();
    }
  }

  function end(commit: boolean) {
    stop();
    const current = session.current;
    session.current = null;
    setPosition(null);
    if (commit && current && current.from !== current.to) {
      move(current.from, current.to);
    }
  }

  function cardStyle(index: number): ViewStyle | undefined {
    if (!position) {
      return;
    }
    const { from, to, offset, gap } = position;
    if (index === from) {
      return { zIndex: 2, elevation: 8, opacity: 0.94, transform: [{ translateY: offset }] };
    }
    if (index >= Math.min(from, to) && index <= Math.max(from, to)) {
      return { transform: [{ translateY: from < to ? -gap : gap }] };
    }
  }

  return {
    begin, drag, end, cardStyle,
    measure: (id: string, event: LayoutChangeEvent) => frames.current.set(id, event.nativeEvent.layout),
    scrollProps: {
      ref: scroll,
      scrollEnabled: !position,
      scrollEventThrottle: 16,
      onLayout: (event: LayoutChangeEvent) => { viewport.current.height = event.nativeEvent.layout.height; },
      onContentSizeChange: (_width: number, height: number) => { viewport.current.content = height; },
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        viewport.current.offset = event.nativeEvent.contentOffset.y;
        if (session.current) {
          update();
        }
      },
    },
  };
}
