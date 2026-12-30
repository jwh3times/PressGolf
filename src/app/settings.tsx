import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import React from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../auth/AuthProvider';
import { ModalHeader, Screen } from '../components/Screen';
import { SiteLinks } from '../components/SiteLinks';
import { Body, Card, ChevronRow, Eyebrow, Mono, Switch } from '../components/primitives';
import { useStore } from '../store/AppStore';
import type { SyncState } from '../sync/sync-outcome';
import { alpha } from '../theme/color';
import { makeStyles, useTheme, useThemeSetting } from '../theme/theme';
import { THEME_ACCENTS, THEME_BASES } from '../theme/themes';
import { fonts, MIN_TAP_TARGET, radius } from '../theme/tokens';

const SYNC_LABEL: Record<SyncState['status'], string> = {
  off: 'Not backing up',
  syncing: 'Backing up\u2026',
  synced: 'Backed up',
  pending: 'Changes not sent yet',
  error: 'Could not back up',
  'account-deleted': 'Account deleted',
};

/** What the sync card says under its label. */
function syncNote(sync: SyncState, demoMode: boolean): string {
  if (sync.status === 'account-deleted') {
    // The phone's token still works for up to an hour, so it's still signed in (#486).
    return 'This account was deleted on another phone. Nothing on this phone will be backed up, and what\u2019s here stays on this phone. Sign out below, and the sign-in screen can then erase it.';
  }
  if (sync.status === 'error') {
    return `${sync.message ?? 'Could not reach the server.'} Your rounds are safe on this phone and will go up when it can.`;
  }
  return demoMode
    ? 'Demo data is never sent anywhere. Switch to your own data to back it up.'
    : 'Scores save on this phone first. The server is a copy, so nothing waits on signal.';
}

export default function SettingsScreen() {
  const styles = useStyles();
  const { colors, ink, tint } = useTheme();
  const appearance = useThemeSetting();
  const store = useStore();
  const router = useRouter();
  const auth = useAuth();

  const confirmSignOut = () =>
    Alert.alert(
      'Sign out?',
      'Your rounds stay on this phone. You will need your password to sign back in, and signing in again needs signal.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void auth.signOut() },
      ],
    );

  const toggleDemo = () => {
    const goingLive = store.demoMode;
    // Trying the demo there's no own data to switch to: the store sends the
    // person to sign in instead, so there's nothing to confirm (#275).
    if (!goingLive || auth.status === 'demo') {
      store.setDemoMode(!goingLive);
      return;
    }
    Alert.alert(
      'Switch to your own data?',
      'Demo data stays where it is — it is stored separately and comes back whenever you switch demo mode on again. Your real groups and rounds are untouched by it.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Switch', onPress: () => store.setDemoMode(false) },
      ],
    );
  };

  return (
    <Screen floatingTabBar={false}>
      <ModalHeader eyebrow="Press" title="Settings" onClose={() => router.back()} />

      <View style={{ gap: 10 }}>
        <Eyebrow>Data</Eyebrow>
        <Card style={styles.row}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name}>Demo data</Text>
            <Text style={styles.hint}>
              {store.demoMode
                ? 'Showing the Saturday Dogs at Pine Hollow — a live round and a season behind it.'
                : 'Showing your own groups and rounds. Nothing is made up.'}
            </Text>
          </View>
          <Switch on={store.demoMode} onToggle={toggleDemo} label="Demo data" />
        </Card>

        {store.demoMode ? (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              Alert.alert('Reset demo data?', 'Puts the example group back the way it started.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Reset', onPress: () => store.resetDemoData() },
              ])
            }
            style={styles.action}
          >
            <Text style={styles.actionText}>Reset demo data</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              Alert.alert(
                'Erase everything?',
                store.libraryOpen
                  ? 'Deletes every group and round you have entered. Courses you added come off your list and stay in Press for everyone. This cannot be undone.'
                  : 'Deletes every group, course and round you have entered. This cannot be undone.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Erase', style: 'destructive', onPress: () => store.eraseLiveData() },
                ],
              )
            }
            style={[styles.action, { borderColor: alpha(colors.clay, 0.4) }]}
          >
            <Text style={[styles.actionText, { color: colors.clay }]}>Erase my data</Text>
          </Pressable>
        )}
      </View>

      <View style={{ gap: 10 }}>
        <Eyebrow>Appearance</Eyebrow>
        <View accessibilityRole="radiogroup" accessibilityLabel="Theme" style={{ gap: 10 }}>
          {THEME_BASES.map((base) => {
            const on = base.id === appearance.choice.base;
            return (
              <Pressable
                key={base.id}
                accessibilityRole="radio"
                aria-checked={on}
                accessibilityLabel={`${base.label} theme`}
                onPress={() => appearance.setBase(base.id)}
                style={[styles.groupRow, on ? styles.groupRowOn : null]}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.name}>{base.label}</Text>
                  <Text style={styles.hint}>{base.hint}</Text>
                </View>
                <View style={[styles.check, on ? styles.checkOn : null]}>
                  {on ? <Text style={styles.checkMark}>✓</Text> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
        <Card style={styles.accents}>
          <Text style={styles.name}>Accent</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Accent" style={styles.swatches}>
            {THEME_ACCENTS.map((accent) => {
              const on = accent.id === appearance.choice.accent;
              const color = tint(accent.color);
              return (
                <Pressable
                  key={accent.id}
                  accessibilityRole="radio"
                  aria-checked={on}
                  accessibilityLabel={`${accent.label} accent`}
                  onPress={() => appearance.setAccent(accent.id)}
                  style={styles.swatch}
                >
                  <View style={[styles.swatchRing, on ? { borderColor: color } : null]}>
                    <View style={[styles.swatchDot, { backgroundColor: color }]} />
                  </View>
                  <Text style={[styles.swatchLabel, on ? { color: ink.full } : null]}>{accent.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.hint}>Money won stays green and money lost stays clay, whichever you pick.</Text>
        </Card>
      </View>

      {/* With more than one group on the phone there has to be a way to move
          between them — a society Saturday and a regular fourball are different
          rosters, different ledgers and different days. */}
      {store.groups.length > 1 ? (
        <View style={{ gap: 10 }}>
          <Eyebrow>Group</Eyebrow>
          {store.groups.map((g) => {
            const on = g.id === store.group?.id;
            const liveOuting = store.outings.find(
              (o) => o.groupId === g.id && o.status === 'active',
            );
            return (
              <Pressable
                key={g.id}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${g.name}, ${g.players.length} player${g.players.length === 1 ? '' : 's'}${liveOuting ? `, ${liveOuting.name} on now` : ''}`}
                onPress={() => store.setActiveGroup(g.id)}
                style={[styles.groupRow, on ? styles.groupRowOn : null]}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  {/* Trailing space: kept apart from the line below in the page's text, as in the name. */}
                  <Text style={styles.name}>{`${g.name} `}</Text>
                  <Text style={styles.hint}>
                    {g.players.length} player{g.players.length === 1 ? '' : 's'}
                    {liveOuting ? ` · ${liveOuting.name} on now` : ''}
                  </Text>
                </View>
                <View style={[styles.check, on ? styles.checkOn : null]}>
                  {on ? <Text style={styles.checkMark}>✓</Text> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        <Eyebrow>Manage</Eyebrow>
        {[
          { label: 'Roster and group', href: '/roster' as const },
          { label: 'Courses', href: '/courses' as const },
          { label: 'My bag', href: '/bag' as const },
          { label: 'Sides and rivals', href: '/sides' as const },
          { label: 'Round history', href: '/history' as const },
          { label: 'Set up an outing', href: '/new-outing' as const },
          { label: 'Join an outing by code', href: '/join' as const },
          // The admin's alone (#381, #382).
          ...(store.isAdmin
            ? [
                { label: 'Course suggestions', href: '/suggestions' as const },
                { label: 'Course library', href: '/course-library' as const },
              ]
            : []),
        ].map((item) => (
          <ChevronRow
            key={item.href}
            label={item.label}
            onPress={() =>
              // Joining needs an account; trying the demo has none (#275).
              auth.status === 'demo' && item.href === '/join'
                ? auth.stopDemo('join')
                : router.push(item.href)
            }
          />
        ))}
      </View>

      {auth.status === 'demo' ? (
        <View style={{ gap: 10 }}>
          <Eyebrow>Account</Eyebrow>
          <Card style={{ padding: 16, gap: 8 }}>
            <Text style={styles.name}>Trying the demo</Text>
            <Mono size={10.5} style={{ color: ink.quiet, lineHeight: 16 }}>
              The demo is on this phone only, and nothing is backed up. Sign in or create an account
              to keep your own season.
            </Mono>
          </Card>
          <Pressable
            accessibilityRole="button"
            onPress={() => auth.stopDemo()}
            style={[styles.action, { borderColor: alpha(colors.accent, 0.4) }]}
          >
            <Text style={[styles.actionText, { color: colors.accent }]}>Sign in</Text>
          </Pressable>
        </View>
      ) : null}

      {auth.status === 'signed-in' ? (
        <View style={{ gap: 10 }}>
          <Eyebrow>Account</Eyebrow>
          <Card style={{ padding: 16, gap: 8 }}>
            <Text style={styles.name}>{auth.email ?? 'Signed in'}</Text>
            <Mono size={10.5} style={{ color: ink.quiet, lineHeight: 16 }}>
              {auth.unverified
                ? 'Signed in on this phone. Not re-checked with the server yet — that happens the next time you have signal.'
                : 'Edits you make in a shared outing are attributed to this account.'}
            </Mono>
          </Card>
          <Card style={{ padding: 16, gap: 8 }}>
            <Text style={styles.name}>{SYNC_LABEL[store.sync.status]}</Text>
            <Mono size={10.5} style={{ color: ink.quiet, lineHeight: 16 }}>
              {syncNote(store.sync, store.demoMode)}
            </Mono>
          </Card>

          <Pressable
            accessibilityRole="button"
            onPress={confirmSignOut}
            style={[styles.action, { borderColor: alpha(colors.clay, 0.4) }]}
          >
            <Text style={[styles.actionText, { color: colors.clay }]}>Sign out</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/delete-account')}
            style={[styles.action, { borderColor: alpha(colors.clay, 0.4) }]}
          >
            <Text style={[styles.actionText, { color: colors.clay }]}>Delete account</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        <Eyebrow>About</Eyebrow>
        <Card style={{ padding: 16, gap: 8 }}>
          <Body style={{ color: ink.soft, lineHeight: 19 }}>
            Press settles nine formats off one card: Nassau with presses, skins with carryovers,
            junk, Stableford, four-ball, Wolf, Vegas, match play and stroke play. Everything is
            computed in whole cents and netted down to the fewest hand-offs.
          </Body>
          <Mono size={10.5} style={{ color: ink.quiet }}>
            v{Constants.expoConfig?.version ?? '1.0.0'} · {store.demoMode ? 'demo' : 'live'} dataset
          </Mono>
        </Card>
        <SiteLinks />
      </View>
    </Screen>
  );
}

const useStyles = makeStyles(({ colors, ink, line }) =>
  StyleSheet.create({
    row: { padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
    name: { fontFamily: fonts.sansSemi, fontSize: 14, color: ink.full },
    hint: { fontFamily: fonts.sans, fontSize: 11.5, color: ink.muted, marginTop: 3, lineHeight: 16 },
    action: {
      borderWidth: 1,
      borderColor: line.button,
      borderRadius: radius.card,
      paddingVertical: 13,
      alignItems: 'center',
    },
    actionText: { fontFamily: fonts.sansSemi, fontSize: 13.5, color: ink.body },
    groupRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      backgroundColor: colors.cardDeep,
      borderWidth: 1,
      borderColor: line.card,
      borderRadius: radius.card,
      paddingVertical: 13,
      paddingHorizontal: 14,
    },
    groupRowOn: { borderColor: colors.accentSoft, backgroundColor: colors.cardActive },
    check: {
      width: 22,
      height: 22,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: line.control,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
    accents: { padding: 14, gap: 10 },
    swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    swatch: { minWidth: 64, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center', gap: 5 },
    swatchRing: {
      width: 30,
      height: 30,
      borderRadius: 999,
      borderWidth: 2,
      borderColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },
    swatchDot: { width: 20, height: 20, borderRadius: 999 },
    swatchLabel: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 0.85, color: ink.soft },
    checkMark: { fontSize: 12, color: colors.screen, fontFamily: fonts.sansBold },
  }),
);
