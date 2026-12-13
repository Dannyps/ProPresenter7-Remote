/** A tiny observable store. State is replaced immutably; subscribers see every change. */

export interface Store<S> {
  get(): S;
  set(patch: Partial<S> | ((state: S) => Partial<S>)): void;
  subscribe(listener: (state: S, previous: S) => void): () => void;
  /**
   * Run `listener` with the selected value now and whenever it changes
   * (compared with `equals`, reference equality by default).
   */
  select<T>(selector: (state: S) => T, listener: (value: T) => void, equals?: (a: T, b: T) => boolean): () => void;
}

export function createStore<S extends object>(initial: S): Store<S> {
  let state = initial;
  const listeners = new Set<(state: S, previous: S) => void>();

  return {
    get: () => state,
    set(patch) {
      const partial = typeof patch === "function" ? patch(state) : patch;
      const previous = state;
      state = { ...state, ...partial };
      for (const l of [...listeners]) l(state, previous);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    select(selector, listener, equals = Object.is) {
      let current = selector(state);
      listener(current);
      const l = (s: S) => {
        const next = selector(s);
        if (!equals(current, next)) {
          current = next;
          listener(next);
        }
      };
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

/** Shallow equality for arrays/tuples of selected values. */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((v, i) => Object.is(v, b[i]));
}
