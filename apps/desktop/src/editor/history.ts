export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  maxDepth: number;
}

export function createHistory<T>(initial: T, maxDepth = 80): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxDepth,
  };
}

export function commitHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  if (Object.is(state.present, next)) return state;
  const past = [...state.past, state.present];
  if (past.length > state.maxDepth) {
    past.splice(0, past.length - state.maxDepth);
  }
  return {
    past,
    present: next,
    future: [],
    maxDepth: state.maxDepth,
  };
}

/**
 * Replace present snapshot without pushing an undo step (useful during continuous drag).
 */
export function replacePresentHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  return {
    ...state,
    present: next,
  };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1]!;
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    maxDepth: state.maxDepth,
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0]!;
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
    maxDepth: state.maxDepth,
  };
}

export function canUndo<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedo<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0;
}
