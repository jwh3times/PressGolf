import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MAX_NOTE } from '../domain/course-map';
import { makeStyles } from '../theme/theme';
import { Field } from './Field';
import { Body, Card, Eyebrow, GhostButton, PrimaryButton } from './primitives';

/**
 * This golfer's note on a hole (#136), and where they write it, with the notes of
 * organisers whose outings on the course they're in (#380). Written before the
 * round, like a yardage book, so it shows in a counted one too. A note is its
 * author's: the guests of their days on the course read it, and only they change it.
 */
export function HoleNoteCard({
  hole,
  note,
  organiserNotes = [],
  onSave,
}: {
  hole: number;
  note: string | null;
  /** The organisers' notes on this hole, read only. */
  organiserNotes?: string[];
  onSave: (text: string) => void;
}) {
  return (
    <View style={{ gap: 12 }}>
      {organiserNotes.length ? <OrganiserNotes notes={organiserNotes} /> : null}
      <OwnNote hole={hole} note={note} onSave={onSave} />
    </View>
  );
}

function OrganiserNotes({ notes }: { notes: string[] }) {
  const styles = useStyles();
  return (
    <View style={{ gap: 8 }}>
      <Eyebrow>From the organiser</Eyebrow>
      <Card style={styles.card}>
        {notes.map((text, index) => (
          <Body key={index} style={styles.note}>
            {text}
          </Body>
        ))}
      </Card>
    </View>
  );
}

function OwnNote({ hole, note, onSave }: { hole: number; note: string | null; onSave: (text: string) => void }) {
  const styles = useStyles();
  const [draft, setDraft] = useState<string | null>(null);

  if (draft != null) {
    return (
      <View style={{ gap: 8 }}>
        <Eyebrow>Note on this hole</Eyebrow>
        <Card style={styles.card}>
          <Field
            label={`Note on hole ${hole}`}
            hint={`${draft.length} of ${MAX_NOTE} characters. Only you and the guests of days you organise here see it.`}
            placeholder="Blind tee shot, aim at the steeple."
            value={draft}
            maxLength={MAX_NOTE}
            multiline
            onChangeText={setDraft}
            style={{ minHeight: 88, textAlignVertical: 'top' }}
          />
          <PrimaryButton
            label={draft.trim() ? 'Save the note' : note ? 'Remove the note' : 'Save the note'}
            disabled={!draft.trim() && !note}
            onPress={() => {
              onSave(draft);
              setDraft(null);
            }}
          />
          <GhostButton label="Cancel" onPress={() => setDraft(null)} />
        </Card>
      </View>
    );
  }

  return note ? (
    <View style={{ gap: 8 }}>
      <Eyebrow>Note on this hole</Eyebrow>
      <Card style={styles.card}>
        <Body style={styles.note}>{note}</Body>
        <GhostButton label="Edit the note" onPress={() => setDraft(note)} />
      </Card>
    </View>
  ) : (
    <GhostButton dashed label="Add a note on this hole" onPress={() => setDraft('')} />
  );
}

const useStyles = makeStyles(({ ink }) =>
  StyleSheet.create({
    card: { padding: 14, gap: 12 },
    note: { color: ink.full, lineHeight: 21 },
  }),
);
