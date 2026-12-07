import { useRouter } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '../../components/Screen';
import {
  Avatar,
  Body,
  Card,
  CHIP_ROW_GAP,
  Chip,
  Display,
  EmptyState,
  Eyebrow,
  GhostButton,
  Mono,
  PrimaryButton,
  Stepper,
  Switch,
} from '../../components/primitives';
import { asPlayed, currentVersion, roundVersion, toNewestVersion } from '../../domain/course-version';
import { maxExposure } from '../../domain/engine';
import { money, popsSpread } from '../../domain/engine/context';
import { FORMATS } from '../../domain/formats';
import { GAME_KEYS, type GameKey } from '../../domain/types';
import { useLargeText } from '../../hooks/useLargeText';
import { useStore } from '../../store/AppStore';
import { makeStyles, useTheme } from '../../theme/theme';
import { fonts, radius } from '../../theme/tokens';
import { MaxScorePicker } from '../../components/MaxScorePicker';
import { HandicapPicker } from '../../components/HandicapPicker';
import { describeWorking, teesChanged, workingsFor } from '../../domain/handicap';
import { isSolo } from '../../domain/solo';

export default function FormatScreen() {
  const styles = useStyles();
  const { colors, ink, line } = useTheme();
  const store = useStore();
  const router = useRouter();
  const largeText = useLargeText();
  const { round, course, roundGroup: group } = store;

  if (!round || !course || !group) {
    return (
      <Screen>
        <View style={{ gap: 6 }}>
          <Eyebrow>Before the first tee</Eyebrow>
          <Display>What are we playing?</Display>
        </View>
        <EmptyState
          title="No round to configure"
          body="Start a round and every format below becomes live."
          action={
            <PrimaryButton
              label="Start a round"
              onPress={() => router.push('/new-round')}
              style={{ alignSelf: 'stretch' }}
            />
          }
        />
      </Screen>
    );
  }

  const roster = group.players.filter((p) => round.playerIds.includes(p.id));
  // The tees as this round plays them (#377).
  const { tees } = asPlayed(course, round);
  const roundTee = tees.find((t) => t.id === round.teeId) ?? tees[0];
  // A round being played on an earlier version of its course, which its organiser can move on (#379).
  const playedOn = roundVersion(round, course);
  const newest = currentVersion(course);
  const move = toNewestVersion(store.rounds, round, course);
  const note = { color: ink.soft, lineHeight: 19 };
  const exposure = maxExposure(round, course, group.players);
  // An outing's low man is the lowest in the whole field, so the working looks across every group.
  const workings = workingsFor(round.outingId ? store.outingRounds : [round], course, group.players);
  const teeChanged = new Set(teesChanged(round, course));
  const anyIndex = roster.some((p) => p.handicapIndex != null);
  /** Stake steps scale with the bet so a $100 match isn't 100 taps from $1. */
  const step = (cents: number) => (cents >= 5000 ? 1000 : cents >= 2000 ? 500 : 100);
  // A solo round has no games, stakes, sides, presses or pops: only the tees and the course (#349).
  const solo = isSolo(round);

  return (
    <Screen>
      {solo ? (
        <View>
          <Eyebrow>Before the first tee</Eyebrow>
          <Display style={{ marginTop: 3 }}>A solo round</Display>
          <Body style={{ color: ink.soft, marginTop: 6, lineHeight: 19 }}>
            One player, so no games: the card keeps your score, stroke for stroke.
          </Body>
        </View>
      ) : (
        <View>
          <Eyebrow>Before the first tee</Eyebrow>
          <Display style={{ marginTop: 3 }}>What are we playing?</Display>
          <Body style={{ color: ink.soft, marginTop: 6, lineHeight: 19 }}>
            Stack as many as the group can stomach. Every game settles on its own line.
          </Body>
        </View>
      )}

      {round.entry === 'card' && !solo ? (
        <Card style={{ padding: 14, gap: 4 }}>
          <Eyebrow>Entering a finished card</Eyebrow>
          <Body style={{ color: ink.soft, lineHeight: 18 }}>
            Greenies, sandies, chip-ins and polies are tapped live on the course, so they are off
            for a card. Presses and Wolf partners go in on the Score tab, beside the card.
          </Body>
        </Card>
      ) : null}

      {move ? (
        <Card style={{ padding: 16, gap: 10 }}>
          <Eyebrow>Course version</Eyebrow>
          {store.organisesRound(round.id) ? (
            <>
              <Body style={note}>
                {`The course has changed since this round started: it’s on version ${newest}, and this round plays version ${playedOn}.`}
              </Body>
              {'rounds' in move ? (
                <>
                  <Body style={note}>
                    {round.outingId
                      ? 'Moving scores every group of the day from the course as it is now. Pops stay as they are until you recalculate them.'
                      : 'Moving scores the round from the course as it is now. Pops stay as they are until you recalculate them.'}
                  </Body>
                  <GhostButton label={`Move to version ${move.version}`} onPress={() => store.moveToNewestVersion(round.id)} />
                </>
              ) : (
                <Body style={note}>
                  {move.stuck === 'tee gone'
                    ? 'It can’t move: a tee the day is played from is no longer on the course.'
                    : `It can’t move: a group of the day was posted on version ${playedOn}, and the day’s pots read one card.`}
                </Body>
              )}
            </>
          ) : (
            <Body style={note}>
              {`This round plays version ${playedOn} of the course. The course is on version ${newest} now, and only the organiser can move the round to it.`}
            </Body>
          )}
        </Card>
      ) : null}

      {(solo ? [] : GAME_KEYS).map((key) => {
        const meta = FORMATS[key];
        const config = round.games[key];
        const on = config.on;
        return (
          <View
            key={key}
            style={[
              styles.formatCard,
              {
                backgroundColor: on ? colors.cardActive : colors.cardDeep,
                borderColor: on ? colors.accentSoft : line.card,
              },
            ]}
          >
            <View style={[styles.formatHeader, largeText ? styles.stackRow : null]}>
              <View style={[styles.flexCopy, largeText ? styles.fullWidth : null]}>
                <View style={styles.formatTitleRow}>
                  <Text style={styles.formatName}>{meta.name}</Text>
                  <View style={styles.tag}>
                    <Text style={styles.tagText}>{meta.tag}</Text>
                  </View>
                </View>
                <Text style={styles.blurb}>
                  {round.entry === 'card' && key === 'junk'
                      ? 'Pays birdies and eagles off the card. Greenies, sandies, chip-ins and polies are tapped live, so not here.'
                      : meta.blurb}
                </Text>
              </View>
              <Switch on={on} onToggle={() => store.toggleGame(key)} label={meta.name} />
            </View>

            {on ? (
              <View style={[styles.stakeRow, largeText ? styles.stackRow : null]}>
                <Text style={[styles.stakeLabel, largeText ? styles.fullWidth : null]}>
                  {meta.stakeLabel}
                </Text>
                <View>
                  <Stepper
                    value={money(config.stake)}
                    decrementLabel={`Decrease the ${meta.name} stake`}
                    incrementLabel={`Increase the ${meta.name} stake`}
                    onDecrement={() => store.setStake(key, Math.max(0, config.stake - step(config.stake)))}
                    onIncrement={() => store.setStake(key, config.stake + step(config.stake))}
                  />
                </View>
              </View>
            ) : null}

            {on && meta.requires ? (
              <FormatRequirement
                gameKey={key}
                requirement={meta.requires}
                onOpenSides={() => router.push('/sides')}
                onOpenScore={() => router.push('/score')}
              />
            ) : null}
          </View>
        );
      })}

      {course.tees.length > 1 ? (
        <Card style={{ padding: 16, gap: 12 }}>
          <Eyebrow>Tees</Eyebrow>
          <View style={styles.teeRow}>
            <Text style={styles.teeLabel}>Round</Text>
            {course.tees.map((tee) => (
              <Chip
                key={tee.id}
                label={tee.name}
                accessibilityLabel={`Round tee ${tee.name}`}
                active={roundTee.id === tee.id}
                color={colors.accent}
                onPress={() => store.setRoundTee(tee.id)}
              />
            ))}
          </View>
          {roster.map((player) => {
            const own = round.playerTees[player.id] ?? roundTee.id;
            return (
              <View key={player.id} style={styles.teeRow}>
                <Text style={styles.teeLabel} numberOfLines={1}>
                  {player.name}
                </Text>
                {course.tees.map((tee) => (
                  <Chip
                    key={tee.id}
                    label={tee.name}
                    accessibilityLabel={`${player.name} plays ${tee.name}`}
                    active={own === tee.id}
                    color={colors.accent}
                    onPress={() => store.setPlayerTee(player.id, tee.id)}
                  />
                ))}
              </View>
            );
          })}
        </Card>
      ) : null}

      {solo ? null : (
        <>
          <Card style={{ padding: 16, gap: 4 }}>
            <View style={[styles.popsHeader, largeText ? styles.stackRow : null]}>
              <Eyebrow>Pops</Eyebrow>
              <Text style={styles.popsMeta}>
                {round.options.strokes === 'full' ? 'full handicaps' : 'strokes off the low man'}
                {round.options.allowance === 100 ? '' : ` · ${round.options.allowance}%`}
              </Text>
            </View>
            {roster.map((player) => {
              const pops = round.pops[player.id] ?? 0;
              const hint = popsHint(pops, course.tees[0].holes.length);
              const working = workings[player.id];
              // What the handicaps give now, which an override or a later index or rule change can leave behind.
              const calculated = working && 'pops' in working ? working.pops : null;
              return (
                <View key={player.id} style={[styles.popsRow, largeText ? styles.stackRow : null]}>
                  <View style={[styles.popsIdentity, largeText ? styles.fullWidth : null]}>
                    <Avatar initials={player.initials} color={player.color} size={30} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.popsName}>{player.name}</Text>
                      <Text style={styles.popsHint}>{anyIndex && working ? describeWorking(working) : hint}</Text>
                      {anyIndex && working ? <Text style={styles.popsHint}>{hint}</Text> : null}
                      {teeChanged.has(player.id) ? (
                        <Text style={[styles.popsHint, { color: colors.accent }]}>tee changed · recalculate?</Text>
                      ) : calculated != null && calculated !== pops ? (
                        <Text style={[styles.popsHint, { color: colors.accent }]}>
                          {`handicaps give ${calculated} · recalculate?`}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <Stepper
                    size={30}
                    minWidth={26}
                    value={String(pops)}
                    decrementLabel={`Decrease pops for ${player.name}`}
                    incrementLabel={`Increase pops for ${player.name}`}
                    onDecrement={() => store.setPops(player.id, pops - 1)}
                    onIncrement={() => store.setPops(player.id, pops + 1)}
                  />
                </View>
              );
            })}
            {anyIndex ? (
              <GhostButton
                label="Recalculate from handicaps"
                onPress={() => store.recalculatePops()}
                style={{ marginTop: 10 }}
              />
            ) : null}
            <GhostButton
              dashed
              label="Edit the roster"
              onPress={() => router.push('/roster')}
              style={{ marginTop: 10 }}
            />
          </Card>

          <Card style={{ padding: 16 }}>
            <HandicapPicker
              strokes={round.options.strokes}
              allowance={round.options.allowance}
              onChange={(patch) => store.setOptions(patch)}
              lockedReason={
                round.outingId
                  ? 'Set for the whole outing, on the Field pots screen: pops come off the lowest in the whole field.'
                  : undefined
              }
            />
          </Card>
        </>
      )}

      <Card style={{ padding: 16 }}>
        <MaxScorePicker
          value={round.options.maxScore}
          onChange={(maxScore) => store.setOptions({ maxScore })}
          lockedReason={
            round.outingId ? 'Set for the whole outing, on the Field pots screen, so every group plays one rule.' : undefined
          }
        />
      </Card>

      {solo ? (
        <>
          {/* Its place in the hidden Pops card, for a round with games. */}
          <GhostButton dashed label="Edit the roster" onPress={() => router.push('/roster')} />
          <PrimaryButton label="Go to the card" onPress={() => router.push('/score')} />
        </>
      ) : (
        <>
          <PrimaryButton
            label={`Lock it in · ${money(exposure)} max exposure`}
            onPress={() => router.push('/score')}
          />
          <Text style={styles.exposureNote}>
            Worst case for one player if every remaining hole goes against them, Vegas quoted at ten
            points a hole.
          </Text>
        </>
      )}
    </Screen>
  );
}

/** Tells the group what a format still needs before it can pay out. */
function FormatRequirement({
  gameKey,
  requirement,
  onOpenSides,
  onOpenScore,
}: {
  gameKey: GameKey;
  requirement: 'teams' | 'pairings' | 'wolfPicks';
  onOpenSides: () => void;
  onOpenScore: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const store = useStore();
  const round = store.round!;
  const group = store.roundGroup!;
  const initials = (id: string) => group.players.find((p) => p.id === id)?.initials ?? '??';

  if (requirement === 'wolfPicks') {
    const made = round.wolfPicks.length;
    return (
      <Pressable accessibilityRole="button" onPress={onOpenScore} style={styles.requirement}>
        <Mono size={10} style={styles.requirementLabel}>
          PARTNERS
        </Mono>
        <Text style={styles.requirementText}>
          {made === 0
            ? 'Pick the Wolf’s partner on each hole, from the Score screen.'
            : `${made} hole${made === 1 ? '' : 's'} picked · tap to keep going`}
        </Text>
      </Pressable>
    );
  }

  if (requirement === 'pairings') {
    const chosen = round.options.matchPairings ?? [];
    return (
      <Pressable accessibilityRole="button" onPress={onOpenSides} style={styles.requirement}>
        <Mono size={10} style={styles.requirementLabel}>
          RIVALS
        </Mono>
        <Text style={styles.requirementText}>
          {chosen.length === 0
            ? 'Everyone against everyone. Tap to choose specific rivals.'
            : chosen.map(([a, b]) => `${initials(a)} v ${initials(b)}`).join(' · ')}
        </Text>
      </Pressable>
    );
  }

  const teams = round.options.teams ?? [];
  return (
    <Pressable accessibilityRole="button" onPress={onOpenSides} style={styles.requirement}>
      <Mono size={10} style={styles.requirementLabel}>
        SIDES
      </Mono>
      <Text
        style={[
          styles.requirementText,
          teams.length < 2 ? { color: colors.clay } : null,
        ]}
      >
        {teams.length < 2
          ? `${FORMATS[gameKey].name} can’t pay until the sides are set. Tap to set them.`
          : teams.map((t) => t.map(initials).join(' + ')).join('  v  ')}
      </Text>
    </Pressable>
  );
}

function popsHint(pops: number, holeCount: number): string {
  const spread = popsSpread(pops, holeCount);
  if (!spread) return 'scratch in this group';
  const { each, back } = spread;
  const [from, to] = spread.extraOn;
  const extra = to >= from;
  if (back) {
    if (each > 0) return 'gives a stroke back on every hole';
    return from === to ? `gives a stroke back on SI ${to}` : `gives strokes back on SI ${from}–${to}`;
  }
  if (each === 0) return `strokes on SI 1–${to}`;
  if (each === 1) return extra ? `a stroke everywhere, two on SI 1–${to}` : 'a stroke on every hole';
  return extra ? `${each} strokes everywhere, ${each + 1} on SI 1–${to}` : `${each} strokes on every hole`;
}

const useStyles = makeStyles(({ ink, line, fill }) =>
  StyleSheet.create({
    teeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 8, rowGap: CHIP_ROW_GAP },
    teeLabel: { fontFamily: fonts.sansSemi, fontSize: 13, color: ink.full, width: 88 },
    stackRow: { flexDirection: 'column', alignItems: 'flex-start' },
    flexCopy: { flex: 1, minWidth: 0 },
    fullWidth: { flex: 0, width: '100%' },
    formatCard: { borderWidth: 1, borderRadius: radius.format, padding: 15 },
    formatHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    formatTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    formatName: { fontFamily: fonts.sansBold, fontSize: 15.5, color: ink.full },
    tag: { backgroundColor: fill.control, borderRadius: radius.sm, paddingVertical: 3, paddingHorizontal: 6 },
    tagText: {
      fontFamily: fonts.mono,
      fontSize: 10,
      letterSpacing: 1,
      textTransform: 'uppercase',
      color: ink.muted,
    },
    blurb: { fontFamily: fonts.sans, fontSize: 12, color: ink.muted, marginTop: 5, lineHeight: 17 },
    stakeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      marginTop: 14,
      paddingTop: 13,
      borderTopWidth: 1,
      borderTopColor: line.bright,
    },
    stakeLabel: { flex: 1, minWidth: 0, fontFamily: fonts.sans, fontSize: 11.5, color: ink.muted },
    requirement: {
      marginTop: 12,
      paddingTop: 11,
      borderTopWidth: 1,
      borderTopColor: line.hair,
      gap: 4,
    },
    requirementLabel: { letterSpacing: 1.2, color: ink.soft },
    requirementText: { fontFamily: fonts.sans, fontSize: 12, color: ink.body, lineHeight: 17 },
    popsHeader: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      marginBottom: 6,
    },
    popsMeta: { fontFamily: fonts.sans, fontSize: 11, color: ink.quiet },
    popsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      paddingVertical: 9,
      borderTopWidth: 1,
      borderTopColor: line.hair,
    },
    popsIdentity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11 },
    popsName: { fontFamily: fonts.sans, fontSize: 14, color: ink.full },
    popsHint: { fontFamily: fonts.sans, fontSize: 11, color: ink.quiet, marginTop: 1 },
    exposureNote: {
      fontFamily: fonts.sans,
      fontSize: 11,
      color: ink.quiet,
      lineHeight: 16,
      textAlign: 'center',
      marginTop: -10,
    },
  }),
);
