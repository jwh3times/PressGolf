import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { CardGrid } from '../../components/CardGrid';
import { ScoreClubSuggestion } from '../../components/ClubSuggestion';
import { GreenYardage, type BallMarking } from '../../components/GreenYardage';
import { HoleMapPreview } from '../../components/HoleMapPreview';
import { HoleStrategyLine } from '../../components/HoleStrategy';
import { Screen } from '../../components/Screen';
import {
  Avatar,
  CHIP_ROW_GAP,
  Chip,
  Display,
  EmptyState,
  Eyebrow,
  GhostButton,
  Mono,
  PrimaryButton,
  StatusChip,
  StepperButton,
} from '../../components/primitives';
import { MANUAL_JUNK, RoundContext, matchStatus, money, wolfForHole, wolfPickForHole } from '../../domain/engine';
import { greenFor } from '../../domain/geo';
import { latestMark } from '../../domain/marks';
import { isSolo } from '../../domain/solo';
import type { JunkKind, LatLng, PlayerId } from '../../domain/types';
import {
  MAX_CONTROL_SCALE,
  useAccessibilityControlScale,
  useLargeText,
} from '../../hooks/useLargeText';
import { useStore } from '../../store/AppStore';
import { alpha } from '../../theme/color';
import { makeStyles, useTheme } from '../../theme/theme';
import type { Theme } from '../../theme/themes';
import { fonts, MIN_TAP_TARGET, radius } from '../../theme/tokens';

/** The drawn size of a player's − and + on the hole-by-hole view, before the control scale. */
const SCORE_STEPPER_SIZE = 34;

/** The tick every score entry gives: −, + and the tap for par. */
function selectionHaptic() {
  void Haptics.selectionAsync().catch(() => {});
}

export default function ScoreScreen() {
  const styles = useStyles();
  const theme = useTheme();
  const { colors, ink, line } = theme;
  const store = useStore();
  const router = useRouter();
  const largeText = useLargeText();
  const controlScale = useAccessibilityControlScale();
  // The tap for par reaches up and down as far as a stepper does, to the minimum tap height.
  const parSlop = Math.max(6, Math.ceil((MIN_TAP_TARGET - SCORE_STEPPER_SIZE * controlScale) / 2));
  const { round, course, roundGroup: group, settlement } = store;

  const ctx = useMemo(
    () => (round && course && group ? new RoundContext(round, course, group.players) : null),
    [round, course, group],
  );

  const [hole, setHole] = useState(0);
  // The last fix the yardage card took, and on which hole: how the hole plays follows it.
  const [position, setPosition] = useState<{ hole: number; at: LatLng } | null>(null);
  // Hole by hole on the course; the whole card for typing one in. A card round opens on the card.
  const [view, setView] = useState<'hole' | 'card' | null>(null);

  // Open on the hole the group is actually standing on, not hole 1. This cannot
  // be a lazy useState initialiser: on first render the store is still loading
  // from disk, so there is no round to read yet. Jump once per round instead,
  // and leave the hole alone after that so browsing back is not undone.
  const jumpedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!ctx || !round || jumpedFor.current === round.id) return;
    jumpedFor.current = round.id;
    setHole(firstUnplayedHole(ctx));
  }, [ctx, round]);

  if (!round || !course || !group || !ctx || !settlement) {
    return (
      <Screen>
        <EmptyState
          title="Nothing to score"
          body="Start a round first — then this is where the whole afternoon happens."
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

  const holeCount = ctx.holeCount;
  const current = Math.min(hole, holeCount - 1);
  // The round's tee: what the header shows. A player on another tee sees their own par on their row.
  const holeInfo = ctx.holes[current];
  // From the Score screen you are on the hole, so the map measures from you.
  const openHoleMap = () =>
    router.push({
      pathname: '/hole-map',
      params: { course: course.id, hole: String(holeInfo.number), live: '1', tee: playedTee.id, round: round.id },
    });
  const roster = ctx.players;
  const youId = group.youId;
  // A solo round has no games: no junk to tap and nothing for the hole to pay (#349).
  const solo = isSolo(round);
  // How the hole plays reads from your own tee, when you're on the card.
  const playedTee = youId && round.playerIds.includes(youId) ? ctx.teeFor(youId) : ctx.tee;
  const openGuide = () =>
    router.push({ pathname: '/course-guide', params: { course: course.id, tee: playedTee.id, round: round.id } });

  // The card reads only the hole's last mark, to confirm it: nothing here looks at tracked shots (#293).
  const lastMark = latestMark(store.marks, round.id, holeInfo.number);
  const ballMarking: BallMarking = {
    clubs: store.clubs,
    mark: lastMark,
    onMark: (fix, hit) => store.markBall(round.id, holeInfo.number, fix, hit),
    onChange: (hit) => lastMark && store.changeMark(lastMark.id, hit),
    onUndo: () => lastMark && store.undoMark(lastMark.id),
  };

  const skinsGame = settlement.games.find((g) => g.key === 'skins');
  const carry = skinsGame?.carry ?? 1;

  const mode = view ?? (round.entry === 'card' ? 'card' : 'hole');
  const modeBar = (
    <View style={{ gap: 10 }}>
      {round.entry === 'card' ? <CardActions /> : null}
      <View testID="score-view-switch" style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: CHIP_ROW_GAP }}>
        <Chip label="Hole by hole" active={mode === 'hole'} color={colors.accent} onPress={() => setView('hole')} />
        <Chip label="Whole card" active={mode === 'card'} color={colors.accent} onPress={() => setView('card')} />
      </View>
    </View>
  );

  if (mode === 'card') {
    return (
      <Screen contentStyle={{ gap: 14 }}>
        {modeBar}
        <CardGrid
          ctx={ctx}
          onScore={(playerId, h, value) => store.setScore(playerId, h, value)}
          onPickUp={(playerId, h) => store.setPickedUp(playerId, h, true)}
          renderBelow={(h) => (
            <>
              {round.games.wolf.on ? <WolfPicker hole={h} /> : null}
              {round.games.nassau.on ? <CardPresses hole={h} /> : null}
            </>
          )}
        />
      </Screen>
    );
  }

  return (
    <Screen contentStyle={{ gap: 14 }}>
      {modeBar}
      <View style={styles.holeNav}>
        <RoundButton label="‹" onPress={() => setHole(Math.max(0, current - 1))} />
        <View style={{ alignItems: 'center' }}>
          <Display size={27}>Hole {holeInfo.number}</Display>
          {!largeText ? (
            <Mono size={10.5} style={styles.holeMeta}>
              PAR {holeInfo.par}
              {holeInfo.yards ? ` · ${holeInfo.yards}Y` : ''} · SI {holeInfo.strokeIndex}
            </Mono>
          ) : null}
        </View>
        <RoundButton label="›" onPress={() => setHole(Math.min(holeCount - 1, current + 1))} />
      </View>
      {largeText ? (
        <Mono size={10.5} style={styles.holeMetaLarge}>
          PAR {holeInfo.par}
          {holeInfo.yards ? ` · ${holeInfo.yards}Y` : ''} · SI {holeInfo.strokeIndex}
        </Mono>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 3 }}>
        {Array.from({ length: holeCount }, (_, i) => (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={`Go to hole ${i + 1}`}
            onPress={() => setHole(i)}
            // Eighteen across can't be widened; Previous and Next do the same job.
            hitSlop={{ top: 22, bottom: 22 }}
            style={{
              flex: 1,
              height: 5,
              borderRadius: 999,
              backgroundColor:
                i === current ? colors.accent : ctx.played(i) ? alpha(colors.accent, 0.32) : line.control,
            }}
          />
        ))}
      </View>

      {/* Keyed by hole, so changing hole stops the GPS and clears the last reading. */}
      <GreenYardage
        key={holeInfo.number}
        holeNumber={holeInfo.number}
        green={greenFor(course.greens, holeInfo.number)}
        onMark={(green) => store.setGreen(course.id, green)}
        onPosition={(at) => setPosition({ hole: holeInfo.number, at })}
        // Only a ball being played can be marked: a card typed in afterwards has none (#295).
        ball={round.entry === 'live' ? ballMarking : undefined}
      />
      {/* A course with a map shows the hole; a hole with only a green can still be mapped. */}
      {course.features.length ? (
        <>
          <HoleMapPreview course={course} hole={holeInfo.number} onOpen={openHoleMap} />
          <View style={styles.strategy}>
            <View style={{ flex: 1, minWidth: 180 }}>
              <HoleStrategyLine
                key={holeInfo.number}
                course={course}
                hole={holeInfo.number}
                teeId={playedTee.id}
                position={position?.hole === holeInfo.number ? position.at : null}
              />
            </View>
            <Chip label="COURSE GUIDE ›" accessibilityLabel="Open the course guide" onPress={openGuide} />
          </View>
        </>
      ) : greenFor(course.greens, holeInfo.number) ? (
        <GhostButton label={`Map of hole ${holeInfo.number}`} onPress={openHoleMap} />
      ) : null}
      <ScoreClubSuggestion
        // Keyed by hole, as GreenYardage is, under a name of its own beside it.
        key={`suggestion-${holeInfo.number}`}
        course={course}
        hole={holeInfo.number}
        teeId={playedTee.id}
        roundId={round.id}
        from={position?.hole === holeInfo.number ? position.at : null}
        onOpen={openHoleMap}
      />

      {roster.map((player) => {
        const gross = ctx.gross(player.id, current);
        const net = ctx.net(player.id, current);
        const strokes = ctx.strokes(player.id, current);
        const par = ctx.par(current, player.id);
        const rel = gross == null ? null : gross - par;
        const underPar = rel == null || rel >= 0 ? null : rel <= -2 ? 'Eagle' : 'Birdie';
        const ownTee = ctx.teeFor(player.id);
        const ownHole = ownTee.holes[current];
        const teeDiffers =
          ownTee.id !== ctx.tee.id &&
          ownHole != null &&
          (ownHole.par !== holeInfo.par || ownHole.strokeIndex !== holeInfo.strokeIndex);
        const pickedUp = ctx.pickedUp(player.id, current);
        const max = ctx.maxScore(player.id, current);
        const atMax = gross != null && max != null && gross === max;
        // A blank score offers par as its own tap, so − and + can start off it. A pick-up keeps its dash.
        const offersPar = gross == null && !pickedUp;
        // − and + start off par whenever nothing is written, a pick-up included.
        const startsOffPar = ctx.round.scores[player.id]?.[current] == null;
        return (
          <View
            key={player.id}
            style={[styles.scoreRow, { borderColor: gross != null ? line.strong : line.hair }]}
          >
            <View style={[styles.scoreMain, largeText ? styles.stackRow : null]}>
              <View style={[styles.playerIdentity, largeText ? styles.fullWidth : null]}>
                <Avatar initials={player.initials} color={player.color} size={32} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.playerTitleRow}>
                    <Text style={styles.playerName} numberOfLines={largeText ? undefined : 1}>
                      {player.name}
                    </Text>
                    {strokes > 0 ? (
                      <View style={styles.pop}>
                        <Text style={styles.popText}>{strokes > 1 ? `POP ×${strokes}` : 'POP'}</Text>
                      </View>
                    ) : null}
                  </View>
                  {teeDiffers ? (
                    <Mono size={10} style={{ color: ink.soft, marginTop: 2 }}>
                      {`${ownTee.name.toUpperCase()} · PAR ${ownHole.par} · SI ${ownHole.strokeIndex}`}
                    </Mono>
                  ) : null}
                  <Text style={styles.playerSub}>
                    {pickedUp
                      ? gross == null
                        ? 'picked up · sits out'
                        : `picked up · counts ${gross}`
                      : gross == null
                        ? `tap ${par} for par`
                        : // A solo round is gross only: no net (#349).
                          `${solo ? '' : `net ${net} · `}${rel === 0 ? 'par' : rel! > 0 ? `+${rel}` : rel}${atMax ? ' · max' : ''}`}
                  </Text>
                </View>
              </View>
              <View style={styles.scoreControls}>
                <StepperButton
                  label={'−'}
                  accessibilityLabel={`Decrease score for ${player.name}`}
                  accessibilityHint={startsOffPar ? 'Starts at a birdie' : undefined}
                  size={SCORE_STEPPER_SIZE}
                  onPress={() => {
                    selectionHaptic();
                    store.bumpScore(player.id, current, -1);
                  }}
                />
                {offersPar ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Enter par, ${par}, for ${player.name}`}
                    // As tall as the steppers, with their slop up and down. Sideways it can only
                    // reach into what the steppers' slop leaves of the gap between them.
                    hitSlop={{ top: parSlop, bottom: parSlop, left: 2, right: 2 }}
                    style={({ pressed }) => [
                      { minHeight: SCORE_STEPPER_SIZE * controlScale, justifyContent: 'center' },
                      pressed ? { opacity: 0.6 } : null,
                    ]}
                    onPress={() => {
                      selectionHaptic();
                      store.setScore(player.id, current, par);
                    }}
                  >
                    <Text
                      maxFontSizeMultiplier={MAX_CONTROL_SCALE}
                      style={[styles.scoreValue, { color: ink.quiet }]}
                    >
                      {par}
                    </Text>
                  </Pressable>
                ) : (
                  <Text
                    maxFontSizeMultiplier={MAX_CONTROL_SCALE}
                    style={[
                      styles.scoreValue,
                      {
                        color:
                          gross == null
                            ? ink.quiet
                            : rel! < 0
                              ? colors.up
                              : rel! > 1
                                ? colors.clay
                                : ink.full,
                      },
                    ]}
                  >
                    {gross == null ? '–' : gross}
                  </Text>
                )}
                <StepperButton
                  label="+"
                  accessibilityLabel={`Increase score for ${player.name}`}
                  accessibilityHint={startsOffPar ? 'Starts at a bogey' : undefined}
                  size={SCORE_STEPPER_SIZE}
                  onPress={() => {
                    selectionHaptic();
                    store.bumpScore(player.id, current, 1);
                  }}
                />
              </View>
            </View>

            <View style={styles.chipRow}>
              {underPar ? (
                <StatusChip
                  label={underPar.toUpperCase()}
                  accessibilityLabel={`${underPar} for ${player.name}`}
                  color={colors.accent}
                />
              ) : null}
              {/* Junk is a game: a solo round has none. */}
              {solo
                ? null
                : MANUAL_JUNK.map(({ kind, label, name }) => (
                    <Chip
                      key={kind}
                      label={label}
                      accessibilityLabel={`${name} for ${player.name}`}
                      active={ctx.hasJunk(current, player.id, kind)}
                      onPress={() => store.toggleJunk(current, player.id, kind as JunkKind)}
                    />
                  ))}
              <Chip
                label="PICK UP"
                accessibilityLabel={`Pick up for ${player.name}`}
                active={pickedUp}
                onPress={() => store.setPickedUp(player.id, current, !pickedUp)}
              />
              {gross != null || pickedUp ? (
                <Chip
                  label="CLEAR"
                  accessibilityLabel={`Clear score for ${player.name}`}
                  onPress={() => store.setScore(player.id, current, null)}
                />
              ) : null}
            </View>
          </View>
        );
      })}

      {round.games.wolf.on ? (
        <WolfPicker hole={current} />
      ) : null}

      {/* What the hole did is money: a solo round has none. */}
      {solo ? null : (
        <LinearGradient
          colors={[colors.gradientFrom, colors.gradientTo]}
          start={{ x: 0.12, y: 0 }}
          end={{ x: 0.88, y: 1 }}
          style={styles.holeCard}
        >
          <View style={[styles.holeCardTop, largeText ? styles.stackRow : null]}>
            <Text style={styles.holeCardLabel}>What this hole did</Text>
            <Mono size={10.5} style={{ color: ink.soft }}>
              {carry > 1 ? `${carry - 1} skin${carry > 2 ? 's' : ''} riding` : 'skins clean'}
            </Mono>
          </View>
          {buildHoleEvents(theme, ctx, current).map((event, i) => (
            <View key={i} style={[styles.eventRow, largeText ? styles.stackRow : null]}>
              <View style={[styles.eventDot, { backgroundColor: theme.tint(event.color) }]} />
              <Text style={[styles.eventText, largeText ? styles.fullWidth : null]}>{event.text}</Text>
              <Text
                style={[
                  styles.eventAmount,
                  event.tone === 'won' ? { color: colors.up, fontFamily: fonts.monoBold } : null,
                ]}
              >
                {event.amount}
              </Text>
            </View>
          ))}
        </LinearGradient>
      )}

      {round.games.nassau.on && youId ? (
        <PressPanel youId={youId} hole={current} />
      ) : null}

      <GhostButton
        label={solo ? 'See the card so far →' : 'See the damage so far →'}
        onPress={() => router.push('/settle')}
      />
    </Screen>
  );
}

/** Per-hole partner selection — the flow Wolf needs and the prototype never had. */
function WolfPicker({ hole }: { hole: number }) {
  const styles = useStyles();
  const { colors, ink } = useTheme();
  const store = useStore();
  const largeText = useLargeText();
  const round = store.round!;
  const group = store.roundGroup!;
  const ctx = new RoundContext(round, store.course!, group.players);
  const wolfId = wolfForHole(ctx, hole);
  if (!wolfId) return null;
  const wolf = group.players.find((p) => p.id === wolfId);
  const pick = wolfPickForHole(ctx, hole);
  const field = ctx.ids.filter((id) => id !== wolfId);
  const multiplier = Math.max(1, round.options.wolfLoneMultiplier);

  return (
    <View style={styles.wolfCard}>
      <View style={[styles.wolfHeader, largeText ? styles.stackRow : null]}>
        <Eyebrow>Wolf · hole {hole + 1}</Eyebrow>
        {pick ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Reset the Wolf pick on hole ${hole + 1}`}
            onPress={() => store.clearWolfPick(hole)}
            hitSlop={8}
          >
            <Mono size={10} style={{ color: ink.soft }}>
              RESET
            </Mono>
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {wolf ? <Avatar initials={wolf.initials} color={wolf.color} size={30} /> : null}
        <Text style={styles.wolfName}>{wolf?.name ?? 'Wolf'} has the honour</Text>
      </View>
      <Text style={styles.wolfHint}>
        {pick == null
          ? 'Take a partner after the tee shots, or go alone for the multiple.'
          : pick.partner
            ? `Partnered with ${ctx.name(pick.partner)} — two against the rest.`
            : `Alone against the field at ${multiplier}× the stake.`}
      </Text>
      <View style={styles.chipRow}>
        {field.map((id) => {
          const p = group.players.find((x) => x.id === id);
          if (!p) return null;
          return (
            <Chip
              key={id}
              label={p.initials}
              color={p.color}
              active={pick?.partner === id}
              onPress={() => store.setWolfPick(hole, wolfId, id)}
            />
          );
        })}
        <Chip
          label={`LONE WOLF ${multiplier}×`}
          color={colors.gold}
          active={pick != null && pick.partner == null}
          onPress={() => store.setWolfPick(hole, wolfId, null)}
        />
      </View>
    </View>
  );
}

/**
 * Press rows.
 *
 * The prototype only let "you" press and read the current nine while the press
 * itself ran to 18. Here a press runs to the end of the nine it was fired on,
 * which is the bet people actually make, and the status shown is the same match
 * the press would attach to.
 */
function PressPanel({ youId, hole }: { youId: PlayerId; hole: number }) {
  const styles = useStyles();
  const { colors, ink } = useTheme();
  const store = useStore();
  const largeText = useLargeText();
  const round = store.round!;
  const group = store.roundGroup!;
  const ctx = new RoundContext(round, store.course!, group.players);
  const [from, to] = ctx.nineFor(hole);
  const stake = round.games.nassau.stake;
  const opponents = ctx.ids.filter((id) => id !== youId);

  return (
    <View style={{ gap: 8 }}>
      <Eyebrow>Your matches · press while you’re down</Eyebrow>
      {opponents.map((opponentId) => {
        const status = matchStatus(ctx, youId, opponentId, from, to);
        const opponent = group.players.find((p) => p.id === opponentId);
        if (!opponent) return null;
        const running = round.presses.filter(
          (p) =>
            (p.by === youId && p.against === opponentId) ||
            (p.by === opponentId && p.against === youId),
        );
        const down = status.up < 0;
        const exposure = stake + running.reduce((sum, p) => sum + p.stake, 0);

        return (
          <View key={opponentId} style={[styles.pressRow, largeText ? styles.stackRow : null]}>
            <Avatar initials={opponent.initials} color={opponent.color} size={30} />
            <View style={[styles.pressCopy, largeText ? styles.fullWidth : null]}>
              <Text style={styles.pressStatus}>
                {status.up === 0
                  ? `All square with ${opponent.name}`
                  : status.up > 0
                    ? `${status.up} up on ${opponent.name}`
                    : `${Math.abs(status.up)} down to ${opponent.name}`}
              </Text>
              <Text style={styles.pressDetail}>
                {running.length
                  ? `${running.length} press${running.length > 1 ? 'es' : ''} running · ${money(exposure)} exposure`
                  : `${ctx.backRange && from === ctx.backRange[0] ? 'Back' : 'Front'} nine · ${money(stake)}`}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              // The face is a dash when there is nothing to press, which is no name at all.
              accessibilityLabel={`Press ${opponent.name}`}
              disabled={!down}
              onPress={
                down
                  ? () => {
                      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(
                        () => {},
                      );
                      store.addPress(youId, opponentId, hole);
                    }
                  : undefined
              }
              style={[styles.pressButton, down ? styles.pressButtonLive : styles.pressButtonIdle]}
            >
              <Text
                style={[
                  styles.pressButtonText,
                  { color: down ? colors.screen : ink.quiet },
                ]}
              >
                {down ? 'Press' : '—'}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

/**
 * Presses written on a finished card ("Sam pressed Ben on 14"). The card is the
 * record, so any player can have pressed any other from any hole; the store runs
 * each one to the end of its nine at the Nassau stake, as a live press does.
 */
function CardPresses({ hole }: { hole: number }) {
  const styles = useStyles();
  const store = useStore();
  const largeText = useLargeText();
  const round = store.round!;
  const ctx = new RoundContext(round, store.course!, store.roundGroup!.players);
  const [by, setBy] = useState<PlayerId | null>(null);
  const [against, setAgainst] = useState<PlayerId | null>(null);

  const add = () => {
    store.addPress(by!, against!, hole);
    setBy(null);
    setAgainst(null);
  };

  return (
    <View style={{ gap: 10 }}>
      <Eyebrow>Presses</Eyebrow>
      {round.presses.map((press) => (
        <View key={press.id} style={[styles.cardPressRow, largeText ? styles.stackRow : null]}>
          <Text style={[styles.pressStatus, largeText ? styles.fullWidth : { flex: 1 }]}>
            {`${ctx.name(press.by)} pressed ${ctx.name(press.against)} · ${press.startHole + 1} to ${press.endHole + 1} · ${money(press.stake)}`}
          </Text>
          <Chip
            label="Remove"
            accessibilityLabel={`Remove press: ${ctx.name(press.by)} pressed ${ctx.name(press.against)} from ${press.startHole + 1}`}
            onPress={() => store.removePress(press.id)}
          />
        </View>
      ))}
      <Text style={styles.pressDetail}>Who pressed</Text>
      <View style={styles.chipRow}>
        {ctx.players.map((p) => (
          <Chip
            key={p.id}
            label={p.initials}
            accessibilityLabel={`Pressed by ${p.name}, ${p.initials}`}
            color={p.color}
            active={by === p.id}
            onPress={() => {
              setBy(p.id);
              if (against === p.id) setAgainst(null);
            }}
          />
        ))}
      </View>
      <Text style={styles.pressDetail}>Against</Text>
      <View style={styles.chipRow}>
        {ctx.players
          .filter((p) => p.id !== by)
          .map((p) => (
            <Chip
              key={p.id}
              label={p.initials}
              accessibilityLabel={`Against ${p.name}, ${p.initials}`}
              color={p.color}
              active={against === p.id}
              onPress={() => setAgainst(p.id)}
            />
          ))}
      </View>
      <PrimaryButton label={`Add a press from hole ${hole + 1}`} disabled={!by || !against} onPress={add} />
    </View>
  );
}

interface HoleEvent {
  text: string;
  amount: string;
  color: string;
  tone: 'won' | 'pending';
}

/** The live "what this hole did" strip. Reads the same numbers the settlement will. */
function buildHoleEvents({ colors, ink }: Theme, ctx: RoundContext, hole: number): HoleEvent[] {
  const round = ctx.round;
  if (!ctx.played(hole)) {
    return [
      {
        text: `Enter all ${ctx.ids.length} scores to settle this hole.`,
        amount: '',
        color: ink.quiet,
        tone: 'pending',
      },
    ];
  }

  const events: HoleEvent[] = [];
  const others = ctx.ids.length - 1;
  const nets = ctx.ids.map((id) => ({ id, net: ctx.net(id, hole)! }));
  const low = Math.min(...nets.map((n) => n.net));
  const winners = nets.filter((n) => n.net === low);

  if (round.games.skins.on) {
    events.push({
      text:
        winners.length === 1
          ? `${ctx.name(winners[0].id)} takes the skin with net ${low}`
          : `Skin halved — ${winners.length} at net ${low}, it rides`,
      amount: winners.length === 1 ? money(round.games.skins.stake * others) : 'carry',
      color: colors.gold,
      tone: winners.length === 1 ? 'won' : 'pending',
    });
  }

  if (round.games.junk.on) {
    for (const id of ctx.ids) {
      const gross = ctx.gross(id, hole)!;
      const diff = gross - ctx.par(hole);
      if (diff >= 0) continue;
      const label = diff <= -3 ? 'albatross' : diff === -2 ? 'eagle' : 'birdie';
      const multiplier = diff <= -3 ? 3 : diff === -2 ? 2 : 1;
      events.push({
        text: `${ctx.name(id)} ${label} — collects from the other ${others}`,
        amount: money(round.games.junk.stake * multiplier * others),
        color: colors.clay,
        tone: 'won',
      });
    }
  }

  if (round.games.nassau.on) {
    events.push({
      text:
        winners.length === 1
          ? `Nassau: ${ctx.initials(winners[0].id)} wins the hole in all ${others} of their matches`
          : 'Nassau: hole halved — no match moves',
      amount: 'live',
      color: colors.accent,
      tone: 'pending',
    });
  }

  if (round.games.wolf.on) {
    const pick = wolfPickForHole(ctx, hole);
    events.push({
      text: pick
        ? pick.partner
          ? `Wolf: ${ctx.initials(pick.wolf)} + ${ctx.initials(pick.partner)} against the rest`
          : `Wolf: ${ctx.initials(pick.wolf)} went alone`
        : 'Wolf: no pick recorded — this hole pays nothing',
      amount: pick ? money(round.games.wolf.stake) : '—',
      color: colors.pink,
      tone: pick ? 'won' : 'pending',
    });
  }

  return events;
}

/** The hole the group is on: first one missing a score, or the last if they're done. */
function firstUnplayedHole(ctx: RoundContext): number {
  for (let h = 0; h < ctx.holeCount; h++) if (!ctx.played(h)) return h;
  return Math.max(0, ctx.holeCount - 1);
}

function RoundButton({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  const { ink } = useTheme();
  const controlScale = useAccessibilityControlScale();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === '‹' ? 'Previous hole' : 'Next hole'}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [
        styles.roundButton,
        { width: 40 * controlScale, height: 40 * controlScale, opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <Text
        maxFontSizeMultiplier={MAX_CONTROL_SCALE}
        style={{ fontFamily: fonts.sans, fontSize: 17, color: ink.full, lineHeight: 20 }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Save or throw away the card being typed in. The live round is never touched either way. */
function CardActions() {
  const styles = useStyles();
  const store = useStore();
  const router = useRouter();
  const round = store.round!;

  let empty = 0;
  for (const id of round.playerIds) {
    (round.scores[id] ?? []).forEach((score, hole) => {
      if (score == null && !round.pickups[`${hole}:${id}`]) empty++;
    });
  }

  const finish = (markBlanksPickedUp: boolean) => {
    store.saveCard(markBlanksPickedUp);
    router.replace('/history');
  };

  const save = () => {
    if (empty === 0) {
      finish(false);
      return;
    }
    const undercount =
      round.options.maxScore === 'off'
        ? ' With no max score, a pick-up sits out the hole, so stroke play and Stableford will undercount.'
        : '';
    Alert.alert('Empty boxes', `Mark ${empty} empty boxes as picked up?${undercount}`, [
      { text: 'Go back', style: 'cancel' },
      { text: 'Mark and save', onPress: () => finish(true) },
    ]);
  };

  const discard = () =>
    Alert.alert('Discard this card?', 'Nothing typed in so far is kept.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          store.discardCard();
          router.replace('/');
        },
      },
    ]);

  return (
    <View style={styles.cardBanner}>
      <Eyebrow>Entering a finished card</Eyebrow>
      <Text style={styles.cardBannerText}>
        {empty === 0 ? 'Every box is filled.' : `${empty} empty ${empty === 1 ? 'box' : 'boxes'} left.`}
      </Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <PrimaryButton label="Save card" onPress={save} />
        <GhostButton label="Discard card" onPress={discard} />
      </View>
    </View>
  );
}

const useStyles = makeStyles(({ colors, ink, line, fill }) =>
  StyleSheet.create({
    strategy: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: CHIP_ROW_GAP },
    cardBanner: {
      gap: 8,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.accentSoft,
      borderRadius: radius.card,
      backgroundColor: colors.cardActive,
    },
    cardBannerText: { fontFamily: fonts.sans, fontSize: 13, color: ink.soft },
    stackRow: { flexDirection: 'column', alignItems: 'flex-start' },
    fullWidth: { flex: 0, width: '100%' },
    holeNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    holeMeta: { letterSpacing: 1.4, color: ink.soft, marginTop: 5 },
    holeMetaLarge: {
      letterSpacing: 1.4,
      color: ink.soft,
      marginTop: 5,
      textAlign: 'center',
      alignSelf: 'stretch',
    },
    roundButton: {
      width: 40,
      height: 40,
      borderRadius: 999,
      backgroundColor: fill.subtle,
      borderWidth: 1,
      borderColor: line.bright,
      alignItems: 'center',
      justifyContent: 'center',
    },
    scoreRow: {
      backgroundColor: colors.cardDeep,
      borderWidth: 1,
      borderRadius: radius.panel,
      paddingHorizontal: 13,
      paddingTop: 13,
      paddingBottom: 12,
    },
    scoreMain: { flexDirection: 'row', alignItems: 'center', gap: 11 },
    playerIdentity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11 },
    playerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    scoreControls: { flexDirection: 'row', alignItems: 'center', gap: 9 },
    playerName: { fontFamily: fonts.sansSemi, fontSize: 14.5, color: ink.full },
    playerSub: { fontFamily: fonts.sans, fontSize: 11, color: ink.soft, marginTop: 2 },
    pop: { backgroundColor: alpha(colors.gold, 0.15), borderRadius: 4, paddingVertical: 2, paddingHorizontal: 5 },
    popText: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 0.85, color: colors.gold },
    scoreValue: { fontFamily: fonts.monoBold, fontSize: 21, minWidth: 30, textAlign: 'center' },
    chipRow: {
      flexDirection: 'row',
      alignItems: 'center',
      columnGap: 6,
      rowGap: CHIP_ROW_GAP,
      marginTop: CHIP_ROW_GAP,
      flexWrap: 'wrap',
    },
    holeCard: {
      borderWidth: 1,
      borderColor: colors.accentLine,
      borderRadius: radius.format,
      padding: 15,
      gap: 11,
    },
    holeCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    holeCardLabel: {
      fontFamily: fonts.mono,
      fontSize: 10,
      letterSpacing: 1.8,
      textTransform: 'uppercase',
      color: colors.accent,
    },
    eventDot: { width: 7, height: 7, borderRadius: 999 },
    eventRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
    eventText: { flex: 1, minWidth: 0, fontFamily: fonts.sans, fontSize: 12.5, color: ink.strong },
    eventAmount: { fontFamily: fonts.mono, fontSize: 12, color: ink.soft },
    wolfCard: {
      backgroundColor: colors.cardDeep,
      borderWidth: 1,
      borderColor: alpha(colors.pink, 0.28),
      borderRadius: radius.format,
      padding: 15,
      gap: 9,
    },
    wolfHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    wolfName: { fontFamily: fonts.sansSemi, fontSize: 14, color: ink.full },
    wolfHint: { fontFamily: fonts.sans, fontSize: 11.5, color: ink.muted, lineHeight: 16 },
    cardPressRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    pressRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: line.card,
      borderRadius: 13,
      paddingVertical: 11,
      paddingHorizontal: 12,
    },
    pressCopy: { flex: 1, minWidth: 0 },
    pressStatus: { fontFamily: fonts.sans, fontSize: 13.5, color: ink.full },
    pressDetail: { fontFamily: fonts.sans, fontSize: 11, color: ink.soft, marginTop: 2 },
    pressButton: { borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
    pressButtonLive: { backgroundColor: colors.clay },
    pressButtonIdle: { borderWidth: 1, borderColor: line.bright },
    pressButtonText: { fontFamily: fonts.sansBold, fontSize: 12 },
  }),
);
