import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { clearDataset, datasetHoldsData } from '../store/persistence';
import { alpha } from '../theme/color';
import { makeStyles, useTheme } from '../theme/theme';
import { fonts, MIN_TAP_TARGET, radius } from '../theme/tokens';
import { Body, Eyebrow, GhostButton } from './primitives';

const ERASE_QUESTION = 'Erase this phone’s data?';
const ERASE_WARNING =
  'Every group, course and round on this phone goes, including rounds that never reached the server. This can’t be undone.';
const ERASED = 'This phone’s data is erased.';
const NOT_ERASED = 'Couldn’t erase this phone’s data. Try again.';

/**
 * Erasing this phone's data from the sign-in screen (#485).
 *
 * A phone signed out, whether by its own Sign out or because its account was
 * deleted on another phone, keeps the live dataset behind the sign-in screen,
 * where Settings' Erase my data can't be reached. This offers the same erase,
 * shown only while the live dataset holds something. The store doesn't exist
 * before sign-in, so this reads and clears storage through the persistence
 * functions the store uses. The demo dataset, the theme and the remembered
 * sign-in are left alone.
 *
 * It asks on the screen rather than in an Alert, which doesn't work on the web
 * build, and says each step out loud.
 */
export function EraseThisPhone() {
  const styles = useStyles();
  const { ink } = useTheme();
  const [holdsData, setHoldsData] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string; failed: boolean } | null>(null);

  useEffect(() => {
    let unmounted = false;
    void datasetHoldsData(false).then((holds) => {
      if (!unmounted) setHoldsData(holds);
    });
    return () => {
      unmounted = true;
    };
  }, []);

  const say = (text: string, failed = false) => {
    setOutcome({ text, failed });
    AccessibilityInfo.announceForAccessibility(text);
  };

  const ask = () => {
    setOutcome(null);
    setConfirming(true);
    AccessibilityInfo.announceForAccessibility(`${ERASE_QUESTION} ${ERASE_WARNING}`);
  };

  const erase = async () => {
    setBusy(true);
    try {
      await clearDataset(false);
      setHoldsData(false);
      setConfirming(false);
      say(ERASED);
    } catch {
      say(NOT_ERASED, true);
    } finally {
      setBusy(false);
    }
  };

  const message = outcome ? (
    <Text
      accessibilityRole={outcome.failed ? 'alert' : undefined}
      accessibilityLiveRegion={outcome.failed ? 'assertive' : 'polite'}
      style={[styles.outcome, outcome.failed ? styles.failed : null]}
    >
      {outcome.text}
    </Text>
  ) : null;

  if (!holdsData) return message;

  return (
    <View style={{ gap: 10 }}>
      <Eyebrow>This phone</Eyebrow>
      {confirming ? (
        <>
          <Body accessibilityRole="header" style={styles.question}>
            {ERASE_QUESTION}
          </Body>
          <Body style={{ color: ink.soft, lineHeight: 19 }}>{ERASE_WARNING}</Body>
          {message}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => {
              void erase();
            }}
            style={({ pressed }) => [styles.destroy, { opacity: pressed || busy ? 0.6 : 1 }]}
          >
            <Text style={styles.destroyText}>Erase</Text>
          </Pressable>
          <GhostButton label="Cancel" disabled={busy} onPress={() => setConfirming(false)} />
        </>
      ) : (
        <>
          <Body style={{ color: ink.soft, lineHeight: 19 }}>
            It still holds data from before it was signed out.
          </Body>
          {message}
          <Pressable
            accessibilityRole="button"
            onPress={ask}
            style={({ pressed }) => [styles.destroy, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={styles.destroyText}>Erase this phone’s data</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles(({ colors, ink }) =>
  StyleSheet.create({
    question: { fontFamily: fonts.sansSemi, color: ink.body, lineHeight: 19 },
    outcome: { fontFamily: fonts.sans, fontSize: 12.5, color: colors.accent, lineHeight: 17 },
    failed: { color: colors.clay },
    destroy: {
      borderWidth: 1,
      borderColor: alpha(colors.clay, 0.4),
      borderRadius: radius.card,
      minHeight: MIN_TAP_TARGET,
      paddingVertical: 13,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    destroyText: { fontFamily: fonts.sansSemi, fontSize: 13.5, color: colors.clay, textAlign: 'center' },
  }),
);
