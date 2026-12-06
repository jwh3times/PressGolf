import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { draftFromLookup } from '../domain/course-draft';
import { useStore } from '../store/AppStore';
import { fetchOnline, lookupIsOn, searchOnline, type LookupMatch } from '../sync/lookup';
import { useTheme } from '../theme/theme';
import { MatchRow } from './MatchRow';
import { Body, Chip, GhostButton, Mono } from './primitives';

/**
 * Whether to offer the online lookup: asked of the server once, as the search opens.
 * False until it answers, and when it can't be asked, so the golfer never meets a
 * lookup that's off.
 */
export function useLookupOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    lookupIsOn().then(
      (answer) => live && setOn(answer),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** What the lookup is waiting on: a search, or the course the golfer picked. */
type Busy = { kind: 'searching' } | { kind: 'opening'; id: string } | null;

/**
 * Looking the course up online (#387), for a course the library doesn't have: the
 * golfer asks, GolfCourseAPI.com's courses by that name are listed, and the one picked
 * opens as a new course in the editor, each value marked until the golfer checks it.
 * One search and one course per ask: it never looks things up on its own. A new name
 * starts it afresh: the search's card, and this with it, goes while the library looks.
 */
export function LookItUp({ name }: { name: string }) {
  const { ink } = useTheme();
  const store = useStore();
  const router = useRouter();
  const [busy, setBusy] = useState<Busy>(null);
  const [matches, setMatches] = useState<LookupMatch[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Shown, and said: iOS has no live regions, so VoiceOver hears it only this way.
  const say = (text: string) => {
    setMessage(text);
    AccessibilityInfo.announceForAccessibility(text);
  };

  const search = async () => {
    setMessage(null);
    setMatches(null);
    setBusy({ kind: 'searching' });
    try {
      const result = await searchOnline(name);
      if (result.outcome === 'failed') say(result.reason);
      else if (result.matches.length === 0) say(`The online lookup has no course called “${name}” either.`);
      else setMatches(result.matches);
    } finally {
      setBusy(null);
    }
  };

  const use = async (match: LookupMatch) => {
    setMessage(null);
    setBusy({ kind: 'opening', id: match.id });
    try {
      const result = await fetchOnline(match.id);
      if (result.outcome === 'failed') {
        say(result.reason);
        return;
      }
      const draft = draftFromLookup(result.course);
      store.startNewCourse(draft.course, draft.marks);
      router.push(`/course/${draft.course.id}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <GhostButton label={busy?.kind === 'searching' ? 'Looking it up…' : 'Look it up online'} disabled={busy !== null} onPress={() => void search()} />
      {message ? (
        <Body style={{ color: ink.soft, lineHeight: 19 }} accessibilityLiveRegion="polite">
          {message}
        </Body>
      ) : null}
      {matches ? (
        <>
          <Mono size={11} style={{ color: ink.quiet }}>
            From GolfCourseAPI.com
          </Mono>
          {matches.map((match) => {
            const opening = busy?.kind === 'opening' && busy.id === match.id;
            return (
              <MatchRow key={match.id} name={match.name} meta={match.place}>
                <Chip
                  label={opening ? 'Opening…' : 'Use'}
                  // Two courses can share a name: the town tells them apart.
                  accessibilityLabel={`${opening ? 'Opening' : 'Use'} ${[match.name, match.place].filter(Boolean).join(', ')}`}
                  disabled={busy !== null}
                  onPress={() => void use(match)}
                />
              </MatchRow>
            );
          })}
        </>
      ) : null}
    </View>
  );
}
