import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { makeStyles } from '../theme/theme';
import { fonts, radius } from '../theme/tokens';

/**
 * One course a search found, in the library (#383) or online (#387): its name, a line
 * that tells it from another of the same name, and what can be done with it.
 */
export function MatchRow({ name, meta, children }: { name: string; meta: string; children: React.ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.name}>{name}</Text>
        {meta ? <Text style={styles.meta}>{meta}</Text> : null}
      </View>
      {children}
    </View>
  );
}

const useStyles = makeStyles(({ colors, ink, line }) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: line.card,
      borderRadius: radius.card,
      paddingVertical: 12,
      paddingHorizontal: 15,
    },
    name: { fontFamily: fonts.sansSemi, fontSize: 14.5, color: ink.full },
    meta: { fontFamily: fonts.sans, fontSize: 11.5, color: ink.soft, marginTop: 2 },
  }),
);
