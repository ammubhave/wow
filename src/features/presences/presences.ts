import {type PresenceStatus, statusKey} from "@/lib/presence-status";
import {createStore, useStore} from "@/lib/store";

type Presence = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  status?: PresenceStatus;
};

/** Who's where: each location (a puzzle id, or the workspace slug) and the people there. */
const presences = createStore<Record<string, Presence[]>>({});

/** Stable fallback so places with no one don't get a new array (and re-render) each time. */
const NO_PRESENCES: Presence[] = [];

const samePeople = (a: Presence[], b: Presence[]) =>
  a.length === b.length &&
  a.every(
    (u, i) =>
      u.id === b[i]!.id &&
      u.name === b[i]!.name &&
      u.email === b[i]!.email &&
      u.image === b[i]!.image &&
      statusKey(u.status) === statusKey(b[i]!.status)
  );

/**
 * A snapshot carries the full map; places whose people didn't change keep the same array, so
 * their rows don't re-render.
 */
export function setPresences(next: Record<string, Presence[]>) {
  presences.update(current => {
    let changed = Object.keys(current).length !== Object.keys(next).length;
    const result: Record<string, Presence[]> = {};
    for (const [location, people] of Object.entries(next)) {
      const previous = current[location];
      if (previous && samePeople(previous, people)) {
        result[location] = previous;
      } else {
        result[location] = people;
        changed = true;
      }
    }
    return changed ? result : current;
  });
}

/** Someone showed up somewhere (a puzzle, or the workspace itself). */
export function joinPresence({location, user}: {location: string; user: Presence}) {
  presences.update(current => {
    const people = current[location] ?? [];
    if (people.some(u => u.id === user.id)) return current;
    return {...current, [location]: [...people, user]};
  });
}

/** Someone left a place (their last tab there closed). */
export function leavePresence({location, userId}: {location: string; userId: string}) {
  presences.update(current => {
    const people = current[location];
    if (!people?.some(u => u.id === userId)) return current;
    const rest = people.filter(u => u.id !== userId);
    if (rest.length > 0) return {...current, [location]: rest};
    return Object.fromEntries(Object.entries(current).filter(([key]) => key !== location));
  });
}

/** Someone set their status: it changes wherever they are. */
export function setPresenceStatus({
  userId,
  status,
}: {
  userId: string;
  status: PresenceStatus | null;
}) {
  presences.update(current => {
    let changed = false;
    const next: Record<string, Presence[]> = {};
    for (const [location, people] of Object.entries(current)) {
      next[location] = people.some(
        u => u.id === userId && statusKey(u.status) !== statusKey(status)
      )
        ? people.map(u => {
            if (u.id !== userId) return u;
            changed = true;
            const {status: _old, ...rest} = u;
            return status ? {...rest, status} : rest;
          })
        : people;
    }
    return changed ? next : current;
  });
}

/** Someone's status, from wherever they're present (undefined if they're active or not here). */
export const useStatusOf = (userId: string | undefined) =>
  useStore(presences, state => {
    if (userId === undefined) return undefined;
    for (const people of Object.values(state)) {
      const person = people.find(u => u.id === userId);
      if (person) return person.status;
    }
    return undefined;
  });

/** The people at a location (a puzzle id, or the workspace slug). */
export const usePresences = (location: string) =>
  useStore(presences, state => state[location] ?? NO_PRESENCES);

/**
 * The places someone is at (puzzle ids and the workspace slug), as one string ("a b c", sorted) so
 * it stays the same value while they don't move.
 */
export const useWhereIs = (userId: string | undefined) =>
  useStore(presences, state =>
    userId === undefined
      ? ""
      : Object.keys(state)
          .filter(location => state[location]!.some(u => u.id === userId))
          .toSorted()
          .join(" ")
  );
