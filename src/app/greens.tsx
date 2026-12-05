import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Field } from '../components/Field';
import { ModalHeader, Screen } from '../components/Screen';
import { Body, Card, Eyebrow, GhostButton, Mono, PrimaryButton } from '../components/primitives';
import { TeeChips } from '../components/TeeChips';
import { courseChanges, describeChange, type CourseChange } from '../domain/course-changes';
import { draftWithTeeCard, withTeeCard, type CourseDraft } from '../domain/course-draft';
import { describeFeatures, withImportedFeatures } from '../domain/course-map';
import { withImported } from '../domain/geo';
import type { Course, CourseFeature } from '../domain/types';
import { fetchCourseFeatures, findCourses, type CourseMatch } from '../osm/client';
import { featuresFromOsm } from '../osm/features';
import { greensFromOsm, type ImportedGreens } from '../osm/greens';
import { teeCardFromOsm, type OsmTeeCard } from '../osm/tee-card';
import { useStore } from '../store/AppStore';
import { makeStyles, useTheme } from '../theme/theme';
import { fonts } from '../theme/tokens';

type Step =
  | { kind: 'search' }
  | { kind: 'busy'; doing: string }
  | { kind: 'results'; matches: CourseMatch[] }
  | { kind: 'preview'; match: CourseMatch; imported: ImportedGreens; features: CourseFeature[]; teeCard: OsmTeeCard };

const holes = (numbers: number[]) => `${numbers.length === 1 ? 'hole' : 'holes'} ${numbers.join(', ')}`;

/**
 * Importing a course from OpenStreetMap: its greens (#8), its map of hazards,
 * fairways and tees (#125), and its par and stroke index (#386). Search by name,
 * pick the course, see how much of it is mapped, then save. Greens marked on the
 * course and anything drawn in the app are kept; an earlier import is replaced.
 * A course being typed in takes only the par and stroke index, until it's saved.
 */
export default function GreensScreen() {
  const styles = useStyles();
  const { colors, ink } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useStore();
  const router = useRouter();
  // A course being typed in (#383) takes only par and stroke index: greens come once it's saved.
  const newCourse = store.newCourse?.course.id === id ? store.newCourse : null;
  const saved = store.courses.find((c) => c.id === id);
  const course = newCourse?.course ?? saved;
  const [name, setName] = useState(course?.name ?? '');
  const [step, setStep] = useState<Step>({ kind: 'search' });
  const [error, setError] = useState<string | null>(null);

  if (!course) {
    return (
      <Screen floatingTabBar={false}>
        <ModalHeader title="Course not found" onClose={() => router.back()} closeLabel="Back" />
      </Screen>
    );
  }
  const holeCount = course.tees[0].holes.length;

  const run = async (doing: string, work: () => Promise<Step>, fallback: Step) => {
    setError(null);
    setStep({ kind: 'busy', doing });
    try {
      setStep(await work());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      setStep(fallback);
    }
  };

  const search = () =>
    run('Searching OpenStreetMap…', async () => ({ kind: 'results', matches: await findCourses(name.trim()) }), {
      kind: 'search',
    });

  const choose = (match: CourseMatch, matches: CourseMatch[]) =>
    run(
      `Reading ${match.name}… This can take a minute.`,
      async () => {
        const onRetry = () => setStep({ kind: 'busy', doing: 'OpenStreetMap is slow right now. Still trying…' });
        const elements = await fetchCourseFeatures(match, { onRetry });
        return {
          kind: 'preview',
          match,
          imported: greensFromOsm(elements, holeCount),
          features: featuresFromOsm(elements, holeCount),
          teeCard: teeCardFromOsm(elements, holeCount),
        };
      },
      { kind: 'results', matches },
    );

  return (
    <Screen floatingTabBar={false}>
      <ModalHeader eyebrow={course.name} title="From OpenStreetMap" onClose={() => router.back()} closeLabel="Back" />

      <Body style={styles.copy}>
        Many courses are mapped on OpenStreetMap, hole by hole, with the outline of every green and the
        bunkers, water and fairways around it. Press reads the front, middle and back of each green, the
        hazards for the hole map, and each hole’s par and stroke index where they’re mapped. Greens you
        marked standing on them are kept.
      </Body>

      <Field
        label="Course name on OpenStreetMap"
        value={name}
        onChangeText={setName}
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={() => {
          if (name.trim()) void search();
        }}
      />
      <PrimaryButton label="Search" disabled={!name.trim() || step.kind === 'busy'} onPress={() => void search()} />

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {step.kind === 'busy' ? (
        <View style={styles.busy}>
          <ActivityIndicator color={colors.accent} />
          <Mono size={11} style={{ color: ink.soft }}>
            {step.doing}
          </Mono>
        </View>
      ) : null}

      {step.kind === 'results' ? (
        <View style={{ gap: 8 }}>
          <Eyebrow>{step.matches.length ? 'Which course?' : 'No golf course by that name'}</Eyebrow>
          {step.matches.length === 0 ? (
            <Body style={styles.copy}>
              Try the name as it would appear on a map, such as “Rancho Park Golf Course”. If the
              course isn’t mapped, its greens can be marked standing on them, from the Score screen.
            </Body>
          ) : null}
          {step.matches.map((match) => (
            <GhostButton
              key={`${match.osmType}/${match.osmId}`}
              label={match.place ? `${match.name} · ${match.place}` : match.name}
              onPress={() => void choose(match, step.matches)}
            />
          ))}
        </View>
      ) : null}

      {step.kind === 'preview' ? (
        <>
          <ParAndIndex
            // What the editor shows: a course being typed in, or one with the golfer's unsent changes (#381).
            shown={newCourse?.course ?? store.courseDraft(course.id) ?? course}
            newCourse={newCourse}
            teeCard={step.teeCard}
          />
          {newCourse ? (
            <Body style={styles.copy}>Greens and the course map come once the course is saved.</Body>
          ) : (
            <Preview
              holeCount={holeCount}
              imported={step.imported}
              features={step.features}
              kept={withImported(course.greens, step.imported.greens).kept}
              onSave={() => {
                store.setGreens(course.id, withImported(course.greens, step.imported.greens).greens);
                store.setFeatures(course.id, withImportedFeatures(course.features, step.features));
                router.back();
              }}
            />
          )}
        </>
      ) : null}

      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Map data © OpenStreetMap contributors, under the Open Database License"
        onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
        style={styles.credit}
      >
        <Mono size={10.5} style={{ color: ink.soft, lineHeight: 16 }}>
          MAP DATA © OPENSTREETMAP CONTRIBUTORS, UNDER THE OPEN DATABASE LICENSE
        </Mono>
      </Pressable>
    </Screen>
  );
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * The map's par and stroke index (#386), for the tee the golfer picks: OpenStreetMap has
 * one of each per hole, not per tee. Either way it lists what would change first. A
 * course being typed in takes them, marked as from OpenStreetMap until checked. An
 * existing course is never changed by the import: the golfer adds the differences to the
 * changes they send, or, on a course they added, uses them.
 */
function ParAndIndex({ shown, newCourse, teeCard }: { shown: Course; newCourse: CourseDraft | null; teeCard: OsmTeeCard }) {
  const styles = useStyles();
  const store = useStore();
  const router = useRouter();
  const [teeId, setTeeId] = useState<string | null>(null);
  const tee = shown.tees.find((t) => t.id === teeId) ?? shown.tees[0];

  if (teeCard.valuesFound === 0) {
    return (
      <Card style={styles.preview}>
        <Eyebrow>Par and stroke index</Eyebrow>
        <Body style={styles.copy}>OpenStreetMap has no par or stroke index for this course.</Body>
      </Card>
    );
  }

  const filled = newCourse ? draftWithTeeCard(newCourse, tee.id, teeCard.holes) : null;
  const after = filled?.course ?? withTeeCard(shown, tee.id, teeCard.holes);
  const changes = courseChanges(shown, after);
  const teeName = (id: string) => shown.tees.find((t) => t.id === id)?.name ?? id;
  // A draft's 0 is a blank (#383): an index the map gave another hole, left for the golfer.
  const described = (change: CourseChange) =>
    change.kind === 'hole' && change.to === 0 ? describeChange(change, teeName).replace(/→ 0$/, '→ blank') : describeChange(change, teeName);
  const pars = teeCard.holes.filter((h) => h.par !== null).length;
  const indexes = teeCard.holes.filter((h) => h.strokeIndex !== null).length;
  const owned = !newCourse && store.ownsCourse(shown.id);
  const these = changes.length === 1 ? 'this change' : `these ${changes.length} changes`;

  return (
    <Card style={styles.preview}>
      <Eyebrow>Par and stroke index</Eyebrow>
      <Body style={styles.copy}>{`OpenStreetMap has par for ${count(pars, 'hole')} and stroke index for ${indexes}.`}</Body>
      {shown.tees.length > 1 ? <TeeChips tees={shown.tees} chosen={tee.id} onChoose={setTeeId} /> : null}
      {changes.length === 0 ? (
        <Body style={styles.copy}>{`The ${tee.name || 'unnamed'} tee’s par and stroke index match OpenStreetMap.`}</Body>
      ) : (
        <>
          <Body style={styles.copy}>
            {newCourse
              ? 'Filling them in changes these, each marked as from OpenStreetMap for you to check:'
              : owned
                ? 'Where OpenStreetMap differs from the course. Nothing changes unless you use them.'
                : 'Where OpenStreetMap differs from the course. Suggesting them adds them to the changes you send from the course, as one suggestion.'}
          </Body>
          {changes.map((change, i) => (
            <Body key={i} style={{ lineHeight: 19 }}>
              {described(change)}
            </Body>
          ))}
          <PrimaryButton
            label={filled ? 'Fill them in' : `${owned ? 'Use' : 'Suggest'} ${these}`}
            onPress={() => {
              if (filled) store.startNewCourse(filled.course, filled.marks);
              else store.updateCourse(shown.id, { tees: after.tees });
              router.back();
            }}
          />
        </>
      )}
    </Card>
  );
}

function Preview({
  holeCount,
  imported,
  features,
  kept,
  onSave,
}: {
  holeCount: number;
  imported: ImportedGreens;
  features: CourseFeature[];
  kept: number[];
  onSave: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const found = imported.greens.length;
  const saving = found - kept.length;
  const what = [saving > 0 ? `${saving} ${saving === 1 ? 'green' : 'greens'}` : null, features.length ? 'the course map' : null]
    .filter(Boolean)
    .join(' and ');
  return (
    <Card style={styles.preview}>
      <Eyebrow>{`Greens for ${found} of ${holeCount} holes`}</Eyebrow>
      {imported.missing.length ? <Body style={styles.copy}>Not mapped: {holes(imported.missing)}.</Body> : null}
      {imported.ambiguous.length ? (
        <Body style={styles.copy}>Mapped more than once, so left out: {holes(imported.ambiguous)}.</Body>
      ) : null}
      {kept.length ? (
        <Body style={styles.copy}>
          {holes(kept).replace(/^h/, 'H')} {kept.length === 1 ? 'keeps' : 'keep'} the green you marked.
        </Body>
      ) : null}
      <Body style={styles.copy}>
        {features.length ? `Course map: ${describeFeatures(features)}.` : 'No hazards or fairways are mapped.'}
      </Body>
      {what ? (
        <PrimaryButton label={`Save ${what}`} onPress={onSave} />
      ) : (
        <Body style={[styles.copy, { color: colors.clay }]}>
          {found ? 'Nothing new to save.' : 'This course has no greens mapped yet.'}
        </Body>
      )}
    </Card>
  );
}

const useStyles = makeStyles(({ colors, ink }) =>
  StyleSheet.create({
    copy: { color: ink.soft, lineHeight: 19 },
    error: { fontFamily: fonts.sans, fontSize: 12.5, color: colors.clay, lineHeight: 17 },
    busy: { alignItems: 'center', gap: 8, paddingVertical: 12 },
    preview: { padding: 16, gap: 10 },
    credit: { minHeight: 48, justifyContent: 'center' },
  }),
);
