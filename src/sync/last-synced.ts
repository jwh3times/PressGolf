/**
 * The last-synced record: what the account had when this phone last synced (#531, ADR 0002).
 *
 * It's saved with the phone's data, in the same blob, so a phone that starts up can tell
 * something it deleted from something it never had. It moves only once a sync has gone
 * through. One that's out of date is safe: it can bring something back, never delete what
 * the phone didn't have.
 */
import { fromRows, toRows, type CourseHoleNoteRow, type Documents, type Snapshot } from './rows';

export interface LastSynced {
  /** Whose it is. Another account signing in on this phone never uses it. */
  account: string;
  /** This account's own rows, whole. */
  has: Snapshot;
  /**
   * The phone's data was erased since. The running session still needs the record, to take
   * that data off the server, but it isn't saved: a phone erased and closed before it could
   * sync takes its account's season back, as one with nothing on it does.
   */
  erased?: true;
}

/** The record as it's saved: as documents, about a seventh the size of the rows. */
export interface StoredLastSynced {
  account: string;
  documents: Documents;
  /** Its hole notes on courses someone else added, which have no course of its own to sit on. */
  notes: CourseHoleNoteRow[];
}

// The store saves far more often than it syncs, and the record is as big as the season.
const stored = new WeakMap<Snapshot, StoredLastSynced>();

export function toStored(record: LastSynced | null): StoredLastSynced | null {
  if (!record || record.erased) return null;
  const ready = stored.get(record.has);
  if (ready?.account === record.account) return ready;
  const own = new Set(record.has.courses.map((course) => course.id));
  const made = {
    account: record.account,
    documents: fromRows(record.has),
    notes: record.has.course_hole_notes.filter((note) => !own.has(note.course_id)),
  };
  stored.set(record.has, made);
  return made;
}

export function fromStored(saved: StoredLastSynced | null | undefined): LastSynced | null {
  if (!saved) return null;
  const rows = toRows(saved.documents);
  return { account: saved.account, has: { ...rows, course_hole_notes: [...rows.course_hole_notes, ...saved.notes] } };
}
