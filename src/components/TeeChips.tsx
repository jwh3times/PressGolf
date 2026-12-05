import React from 'react';
import { View } from 'react-native';
import type { Tee } from '../domain/types';
import { useTheme } from '../theme/theme';
import { CHIP_ROW_GAP, Chip } from './primitives';

/** A course's tees as chips, one chosen: each reads as "<name> tee". */
export function TeeChips({ tees, chosen, onChoose }: { tees: Tee[]; chosen: string; onChoose: (teeId: string) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: CHIP_ROW_GAP }}>
      {tees.map((t) => (
        <Chip
          key={t.id}
          label={t.name || 'Unnamed'}
          accessibilityLabel={`${t.name || 'Unnamed'} tee`}
          active={t.id === chosen}
          color={colors.accent}
          onPress={() => onChoose(t.id)}
        />
      ))}
    </View>
  );
}
