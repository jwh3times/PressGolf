/**
 * The admin keeps the course library clean (#382).
 *
 * Find a course by name, then take it out of the library or merge it into another
 * entry for the same real course. Deleting is refused while a round or outing is on
 * the course, and the server says so. Merging moves every round, outing and hole note
 * on it to the course kept, which golfers holding the removed one get at their next
 * sync. Each asks first, naming the courses. Only the admin reaches it: the link is
 * theirs alone, and the server refuses anyone else.
 */
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Field } from '../components/Field';
import { ModalHeader, Screen } from '../components/Screen';
import { Body, Card, Chip, Eyebrow, GhostButton, PrimaryButton } from '../components/primitives';
import { useStore } from '../store/AppStore';
import { deleteLibraryCourse, mergeLibraryCourses, searchLibrary, SEARCH_DELAY_MS, SEARCH_MIN, type LibraryMatch } from '../sync/library';
import { useTheme } from '../theme/theme';

type Pending = { kind: 'delete'; course: LibraryMatch } | { kind: 'merge'; course: LibraryMatch; into: LibraryMatch | null };

const failure = (e: unknown) => (e instanceof Error ? e.message : 'Could not reach the server.');

/** Its tees, which tell two courses with one name apart. */
const teeNames = (match: LibraryMatch) => (match.tees.length ? match.tees.join(', ') : 'No tees yet');

/** Library courses matching `term`, by name. Null while it looks. */
function useSearch(term: string): { matches: LibraryMatch[] | null; problem: string | null } {
  const [found, setFound] = useState<{ term: string; matches: LibraryMatch[] } | null>(null);
  const [failed, setFailed] = useState<{ term: string; message: string } | null>(null);
  useEffect(() => {
    if (term.length < SEARCH_MIN) return;
    let live = true;
    const timer = setTimeout(() => {
      searchLibrary(term, null)
        .then((matches) => live && setFound({ term, matches }))
        .catch((e) => live && setFailed({ term, message: failure(e) }));
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term]);
  return { matches: found?.term === term ? found.matches : null, problem: failed?.term === term ? failed.message : null };
}

export default function CourseLibraryScreen() {
  const store = useStore();
  const router = useRouter();
  const [name, setName] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!store.isAdmin) {
    return (
      <Screen floatingTabBar={false}>
        <ModalHeader title="Course library" onClose={() => router.back()} closeLabel="Back" />
        <Body>Only the admin deletes and merges library courses.</Body>
      </Screen>
    );
  }

  const finished = (message: string) => {
    setPending(null);
    setName('');
    setDone(message);
  };

  return (
    <Screen floatingTabBar={false}>
      <ModalHeader title="Course library" onClose={() => router.back()} closeLabel="Back" />
      {done ? <Body accessibilityLiveRegion="polite">{done}</Body> : null}
      {pending?.kind === 'delete' ? (
        <ConfirmDelete course={pending.course} onCancel={() => setPending(null)} onDone={finished} />
      ) : pending?.kind === 'merge' ? (
        <Merge
          course={pending.course}
          into={pending.into}
          onPick={(into) => setPending({ ...pending, into })}
          onCancel={() => setPending(null)}
          onDone={finished}
        />
      ) : (
        <>
          <Field
            label="Course name"
            placeholder="Pine Hollow"
            value={name}
            onChangeText={(text) => {
              setName(text);
              setDone(null);
            }}
            hint="Find a course to delete, or to merge into another entry for the same course."
          />
          <Results
            term={name.trim()}
            actions={(match) => [
              { label: 'Delete', run: () => setPending({ kind: 'delete', course: match }) },
              { label: 'Merge', run: () => setPending({ kind: 'merge', course: match, into: null }) },
            ]}
          />
        </>
      )}
    </Screen>
  );
}

function Results({ term, actions, leaveOut }: { term: string; actions: (match: LibraryMatch) => { label: string; run: () => void }[]; leaveOut?: string }) {
  const { ink } = useTheme();
  const { matches, problem } = useSearch(term);
  if (term.length < SEARCH_MIN) return null;
  if (problem) return <Body accessibilityLiveRegion="polite">{problem}</Body>;
  if (!matches) return <Body style={{ color: ink.quiet }}>Looking…</Body>;
  const shown = matches.filter((m) => m.id !== leaveOut);
  if (shown.length === 0) return <Body style={{ color: ink.soft }}>No course in the library has that name.</Body>;
  return (
    <>
      {shown.map((match) => (
        <Card key={match.id}>
          <Eyebrow>{match.name}</Eyebrow>
          <Body style={{ color: ink.soft }}>{teeNames(match)}</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
            {actions(match).map((action) => (
              <Chip key={action.label} label={action.label} accessibilityLabel={`${action.label} ${match.name}, ${teeNames(match)}`} onPress={action.run} />
            ))}
          </View>
        </Card>
      ))}
    </>
  );
}

/** Runs `work`, then `onDone(message)`; a refusal stays on the card. */
function useAct(onDone: (message: string) => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (work: () => Promise<void>, message: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      onDone(message);
    } catch (e) {
      setProblem(failure(e));
      setBusy(false);
    }
  };
  return { busy, problem, act };
}

function ConfirmDelete({ course, onCancel, onDone }: { course: LibraryMatch; onCancel: () => void; onDone: (message: string) => void }) {
  const { busy, problem, act } = useAct(onDone);
  return (
    <Card>
      <Eyebrow>Delete a course</Eyebrow>
      <Body style={{ lineHeight: 19 }}>
        {`Delete ${course.name} (${teeNames(course)}) from the library? Golfers who hold it lose it, with its hole notes. A course with rounds on it can’t be deleted: merge it instead.`}
      </Body>
      {problem ? <Body accessibilityLiveRegion="polite">{problem}</Body> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <PrimaryButton
          label={`Delete ${course.name}`}
          disabled={busy}
          onPress={() => void act(() => deleteLibraryCourse(course.id), `Deleted ${course.name}.`)}
        />
        <GhostButton label="Cancel" disabled={busy} onPress={onCancel} />
      </View>
    </Card>
  );
}

function Merge({
  course,
  into,
  onPick,
  onCancel,
  onDone,
}: {
  course: LibraryMatch;
  into: LibraryMatch | null;
  onPick: (into: LibraryMatch) => void;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const { busy, problem, act } = useAct(onDone);
  if (!into) {
    return (
      <>
        <Card>
          <Eyebrow>Merge a course</Eyebrow>
          <Body style={{ lineHeight: 19 }}>{`${course.name} (${teeNames(course)}) goes. Find the entry to keep.`}</Body>
          <GhostButton label="Cancel" onPress={onCancel} />
        </Card>
        <Field label="Course to keep" placeholder={course.name} value={name} onChangeText={setName} />
        <Results term={name.trim()} leaveOut={course.id} actions={(match) => [{ label: 'Keep', run: () => onPick(match) }]} />
      </>
    );
  }
  return (
    <Card>
      <Eyebrow>Merge a course</Eyebrow>
      <Body style={{ lineHeight: 19 }}>
        {`Merge ${course.name} (${teeNames(course)}) into ${into.name} (${teeNames(into)})? Every round, outing and hole note on ${course.name} moves to ${into.name}, each round on the course version it was played on, and ${course.name} leaves the library.`}
      </Body>
      {problem ? <Body accessibilityLiveRegion="polite">{problem}</Body> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <PrimaryButton
          label={`Merge into ${into.name}`}
          disabled={busy}
          onPress={() => void act(() => mergeLibraryCourses(course.id, into.id), `Merged ${course.name} into ${into.name}.`)}
        />
        <GhostButton label="Cancel" disabled={busy} onPress={onCancel} />
      </View>
    </Card>
  );
}
