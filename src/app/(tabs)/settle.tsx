import { useRouter } from 'expo-router';
import React from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Screen } from '../../components/Screen';
import {
  Avatar,
  Body,
  Display,
  EmptyState,
  Eyebrow,
  GameDot,
  GhostButton,
  Money,
  Mono,
  PrimaryButton,
} from '../../components/primitives';
import { canAbandon, useAbandonRound } from '../../hooks/useAbandonRound';
import { RoundContext, money, signedMoney } from '../../domain/engine';
import {
  cardSummary,
  cardText,
  isSolo,
  toParSpoken,
  toParText,
  type CardSummary,
  type CardTotal,
} from '../../domain/solo';
import { useLargeText } from '../../hooks/useLargeText';
import { useStore } from '../../store/AppStore';
import { makeStyles, useTheme } from '../../theme/theme';
import { fonts, radius } from '../../theme/tokens';

export default function SettleScreen() {
  const styles = useStyles();
  const { colors, ink } = useTheme();
  const store = useStore();
  const router = useRouter();
  const largeText = useLargeText();
  const abandon = useAbandonRound();
  const { round, course, roundGroup: group, settlement } = store;

  if (!round || !course || !group || !settlement) {
    return (
      <Screen>
        <EmptyState
          title="Nothing to settle"
          body="Once a round is going, this is where the money lands."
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

  const ctx = new RoundContext(round, course, group.players);
  const youId = group.youId;
  const yourNet = youId ? settlement.net[youId] ?? 0 : 0;
  const headline = !youId
    ? `${settlement.transfers.length} hand-off${settlement.transfers.length === 1 ? '' : 's'}`
    : yourNet > 0
      ? `You’re up ${money(yourNet)}`
      : yourNet < 0
        ? `You’re down ${money(-yourNet)}`
        : 'You’re dead even';

  // A solo round has no money to settle: its card stands in (#349).
  const soloCard = isSolo(round) ? cardSummary(round, course, group.players) : null;

  const finish = () => {
    Alert.alert(
      'Post to the season ledger?',
      soloCard
        ?'This closes the round and adds it to the season ledger as a round played. You can reopen it from History.'
        : 'This closes the round and adds every net position to the season standings. You can reopen it from History.',
      [
        { text: 'Not yet', style: 'cancel' },
        {
          text: 'Post it',
          style: 'default',
          onPress: () => {
            store.completeRound(round.id);
            router.replace('/');
          },
        },
      ],
    );
  };

  if (soloCard) {
    return (
      <SoloSettle card={soloCard} onPost={finish} onAbandon={canAbandon(round) ? () => abandon(round) : null} />
    );
  }

  return (
    <Screen>
      <View>
        <Eyebrow>Settlement · thru {settlement.thru}</Eyebrow>
        <Display style={{ marginTop: 3 }}>{headline}</Display>
      </View>

      <View style={{ gap: 8 }}>
        <Eyebrow>Hand it over</Eyebrow>
        {settlement.transfers.length === 0 ? (
          <View style={styles.square}>
            <Body style={{ color: ink.soft, textAlign: 'center' }}>
              Dead even. Nobody owes anybody — yet.
            </Body>
          </View>
        ) : (
          settlement.transfers.map((transfer, i) => {
            const from = group.players.find((p) => p.id === transfer.from);
            const to = group.players.find((p) => p.id === transfer.to);
            if (!from || !to) return null;
            return (
              <View key={i} style={[styles.transfer, largeText ? styles.stackRow : null]}>
                <View style={styles.transferAvatars}>
                  <Avatar initials={from.initials} color={from.color} size={30} />
                  <Text style={{ fontSize: 13, color: ink.quiet }}>→</Text>
                  <Avatar initials={to.initials} color={to.color} size={30} />
                </View>
                <View style={[styles.transferCopy, largeText ? styles.transferCopyLarge : null]}>
                  {/* Full names, not first words: "Big Ray" truncates to "Big". */}
                  <Text
                    style={[styles.transferText, largeText ? styles.fullWidth : null]}
                    numberOfLines={largeText ? undefined : 1}
                  >
                    {from.name} pays {to.name}
                  </Text>
                  <Text style={styles.transferAmount}>{money(transfer.amount)}</Text>
                </View>
              </View>
            );
          })
        )}
      </View>

      <View style={{ gap: 10 }}>
        <Eyebrow>The math, line by line</Eyebrow>
        {settlement.games.length === 0 ? (
          <View style={styles.square}>
            <Body style={{ color: ink.soft, textAlign: 'center' }}>
              No games switched on. Nothing to add up.
            </Body>
          </View>
        ) : (
          settlement.games.map((game) => (
            <View key={game.key} style={styles.breakdown}>
              <View style={[styles.breakdownHeader, largeText ? styles.stackRow : null]}>
                <GameDot color={game.color} />
                <Text style={[styles.breakdownName, largeText ? styles.fullWidth : null]}>
                  {game.name} · {game.detail}
                </Text>
                <Mono size={11} style={{ color: ink.soft }}>
                  {money(round.games[game.key].stake)}
                </Mono>
              </View>
              {(game.lines.length
                ? game.lines
                : [{ text: 'Nothing banked yet.', amount: '—', tone: 'pending' as const }]
              ).map((line_, i) => (
                <View
                  key={i}
                  style={[styles.breakdownLine, largeText ? styles.stackRow : null]}
                >
                  <Text style={[styles.breakdownText, largeText ? styles.fullWidth : null]}>
                    {line_.text}
                  </Text>
                  <Text
                    style={[
                      styles.breakdownAmount,
                      line_.tone === 'won'
                        ? { color: colors.up, fontFamily: fonts.monoBold, fontSize: 12.5 }
                        : null,
                    ]}
                  >
                    {line_.amount}
                  </Text>
                </View>
              ))}
            </View>
          ))
        )}
      </View>

      <View style={{ gap: 8 }}>
        <Eyebrow>Net position</Eyebrow>
        {ctx.players.map((player) => {
          const net = settlement.net[player.id] ?? 0;
          const toPar = ctx.netToPar(player.id);
          return (
            <View key={player.id} style={[styles.netRow, largeText ? styles.stackRow : null]}>
              <View style={[styles.netIdentity, largeText ? styles.fullWidth : null]}>
                <Avatar initials={player.initials} color={player.color} size={30} />
                <Text style={styles.netName} numberOfLines={largeText ? undefined : 1}>
                  {player.name}
                </Text>
              </View>
              <View style={styles.netStats}>
                <Mono size={11} style={{ color: ink.quiet }}>
                  {toParText(toPar)}
                </Mono>
                <Money cents={net} label={signedMoney(net)} />
              </View>
            </View>
          );
        })}
      </View>

      <PrimaryButton label="Post to the season ledger" onPress={finish} />
      {canAbandon(round) ? <GhostButton label="Abandon round" onPress={() => abandon(round)} /> : null}
    </Screen>
  );
}

/** Settle for a solo round (#349): its card in place of the money, posted like any round. */
function SoloSettle({
  card,
  onPost,
  onAbandon,
}: {
  card: CardSummary;
  onPost: () => void;
  /** Null when the round can't be abandoned. */
  onAbandon: (() => void) | null;
}) {
  const styles = useStyles();
  const { ink } = useTheme();
  const largeText = useLargeText();
  const { total, front, back } = card;
  const rows: [string, CardTotal][] = back
    ? [
        ['Front nine', front],
        ['Back nine', back],
        ['Total', total],
      ]
    : [['Total', total]];
  return (
    <Screen>
      <View>
        <Eyebrow>Your card</Eyebrow>
        <Display style={{ marginTop: 3 }}>{total.played === 0 ? 'No scores yet' : cardText(total)}</Display>
        <Body style={{ color: ink.soft, marginTop: 6 }}>{`${total.played} of ${total.holes} holes`}</Body>
      </View>

      <View style={{ gap: 8 }}>
        {rows.map(([name, part]) => {
          const none = part.played === 0;
          return (
            <View
              key={name}
              accessible
              accessibilityLabel={`${name}: ${part.played} of ${part.holes} holes, ${none ? 'no scores' : `${toParSpoken(part.toPar)}, ${part.strokes} strokes`}`}
              style={[styles.netRow, largeText ? styles.stackRow : null]}
            >
              <View style={[styles.netIdentity, largeText ? styles.fullWidth : null]}>
                <Text style={styles.netName}>{name}</Text>
                <Mono size={11} style={{ color: ink.quiet }}>
                  {`${part.played} of ${part.holes}`}
                </Mono>
              </View>
              <View style={styles.netStats}>
                <Mono size={11} style={{ color: ink.quiet }}>
                  {none ? '–' : toParText(part.toPar)}
                </Mono>
                <Mono size={15} style={{ color: ink.full }}>
                  {none ? '–' : String(part.strokes)}
                </Mono>
              </View>
            </View>
          );
        })}
      </View>

      <PrimaryButton label="Post to the season ledger" onPress={onPost} />
      {onAbandon ? <GhostButton label="Abandon round" onPress={onAbandon} /> : null}
    </Screen>
  );
}

const useStyles = makeStyles(({ colors, ink, line, fill }) =>
  StyleSheet.create({
    stackRow: { flexDirection: 'column', alignItems: 'flex-start' },
    fullWidth: { flex: 0, width: '100%' },
    square: {
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: line.dashed,
      borderRadius: radius.panel,
      padding: 18,
    },
    transfer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: line.strong,
      borderRadius: radius.panel,
      padding: 14,
    },
    transferAvatars: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    transferCopy: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
    transferCopyLarge: { flex: 0, width: '100%', flexDirection: 'column', alignItems: 'flex-start' },
    transferText: { flex: 1, minWidth: 0, fontFamily: fonts.sans, fontSize: 13, color: ink.body },
    transferAmount: { fontFamily: fonts.monoBold, fontSize: 16, color: ink.full },
    breakdown: {
      backgroundColor: colors.cardDeep,
      borderWidth: 1,
      borderColor: line.card,
      borderRadius: radius.panel,
      overflow: 'hidden',
    },
    breakdownHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      paddingVertical: 12,
      paddingHorizontal: 14,
      backgroundColor: fill.wash,
    },
    breakdownName: { flex: 1, minWidth: 0, fontFamily: fonts.sansSemi, fontSize: 13.5, color: ink.full },
    breakdownLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderTopWidth: 1,
      borderTopColor: line.hair,
    },
    breakdownText: { flex: 1, minWidth: 0, fontFamily: fonts.sans, fontSize: 12.5, color: ink.body, lineHeight: 17 },
    breakdownAmount: { fontFamily: fonts.mono, fontSize: 12, color: ink.soft },
    netRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: line.soft,
    },
    netIdentity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11 },
    netStats: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    netName: { flex: 1, minWidth: 0, fontFamily: fonts.sans, fontSize: 13.5, color: ink.full },
  }),
);
