import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  authErrorMessage,
  deleteAccountMessage,
  isNetworkFailure,
  normaliseEmail,
  type DeleteAccountFailure,
  type PasswordResetResult,
} from '../auth/validate';
import type { Mutation, RemoteChanges, SyncTransport } from './types';

/**
 * Supabase wiring.
 *
 * Absent configuration the app is simply local-only — there is no degraded
 * mode to explain, the multiplayer screens just say it is not set up. That
 * matters because a single-phone round is still the common case.
 */
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export function isSupabaseConfigured(): boolean {
  return SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0;
}

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        storage: AsyncStorage,
        // A phone in a cart should stay signed in across app restarts, and
        // there is no browser to parse a redirect URL from.
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

/**
 * Who this phone is signed in as, or null.
 *
 * Reads the session Supabase has already persisted to AsyncStorage rather than
 * asking the server, so it answers on the back nine with no signal. An access
 * token that has expired still identifies whose phone this is, which is all
 * the local half of the app needs.
 */
export async function currentUserId(): Promise<string | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

/**
 * Whether the auth server says the signed-in account no longer exists, as after
 * it was deleted on another phone (#486). That phone's access token still works
 * for up to an hour, so its writes are refused rather than its sign-in.
 *
 * True only on the auth server's own answer for a missing user. No signal, a
 * server that's down, nobody signed in, or any other answer is false: the caller
 * then treats the failure as it treats any other.
 */
export async function accountGone(): Promise<boolean> {
  const supabase = getSupabase();
  if (!supabase) return false;
  try {
    const { error } = await supabase.auth.getUser();
    return error?.code === 'user_not_found';
  } catch {
    return false;
  }
}

/** The id a server write is attributed to. Refuses rather than guessing. */
export async function requireUserId(): Promise<string> {
  const id = await currentUserId();
  if (!id) throw new Error('Sign in to share an outing.');
  return id;
}

export interface SignUpResult {
  /** True when the project still wants the address confirmed by email. */
  needsConfirmation: boolean;
}

/**
 * Neither this, the resend nor the reset passes a redirect URL. The email
 * templates link to the confirmation and reset pages on the site, which work on
 * whichever device the email is opened; a press:// link often can't even be
 * tapped in a mail app. See supabase/templates/.
 */
export async function signUpWithPassword(email: string, password: string): Promise<SignUpResult> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const { data, error } = await supabase.auth.signUp({
    email: normaliseEmail(email),
    password,
  });
  if (error) throw new Error(authErrorMessage(error.message));
  // With confirmation off a session comes back straight away; with it on there
  // is no session until the link in the email is followed.
  return { needsConfirmation: data.session == null };
}

/**
 * Sends the confirmation email again.
 *
 * For an account whose email went astray or whose link expired. A sign-up whose
 * email the server couldn't send keeps no account (#476), so that case is
 * retried by creating the account again, not here.
 */
export async function resendConfirmation(email: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: normaliseEmail(email),
  });
  if (error) throw new Error(authErrorMessage(error.message));
}

/**
 * Asks the server to email a password-reset link.
 *
 * The server answers an address with no account exactly as it answers one with
 * an account, and this keeps it that way: nothing here can tell the two apart.
 * The link goes to the reset page on the site, not back into the app.
 */
export async function requestPasswordReset(email: string): Promise<PasswordResetResult> {
  const supabase = getSupabase();
  if (!supabase) return 'failed';
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(normaliseEmail(email));
    if (!error) return 'sent';
    return passwordResetFailure(error);
  } catch (e) {
    return passwordResetFailure(e as { message?: string });
  }
}

/**
 * The per-address wait and the project's hourly cap both mean an email was held
 * back, and both happen only for an address with an account. Anything else
 * rate-limited is just a failure: it is no evidence about the address.
 */
function passwordResetFailure(error: { name?: string; message?: string; code?: string }): PasswordResetResult {
  const message = error.message ?? '';
  const lower = message.toLowerCase();
  if (error.code === 'user_not_found') return 'sent';
  if (lower.includes('for security purposes') || lower.includes('email rate limit')) return 'held-back';
  if (error.name === 'AuthRetryableFetchError' || isNetworkFailure(message)) return 'no-signal';
  return 'failed';
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const { error } = await supabase.auth.signInWithPassword({
    email: normaliseEmail(email),
    password,
  });
  if (error) throw new Error(authErrorMessage(error.message));
}

export async function signOut(): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  // `local` clears this device without needing the network to agree, which
  // matters because signing out should never hang on a dead connection.
  await supabase.auth.signOut({ scope: 'local' });
}

/**
 * What the delete-account function's answer means for the person holding the
 * phone. A request that never got there is a network error with no response; a
 * response that isn't one of the function's outcomes is the server failing.
 */
async function deleteAccountFailure(error: { name?: string; context?: unknown }): Promise<DeleteAccountFailure> {
  if (error.name === 'FunctionsFetchError') return 'no-signal';
  const known: DeleteAccountFailure[] = ['wrong-password', 'not-signed-in'];
  try {
    const { outcome } = (await (error.context as Response).json()) as { outcome?: DeleteAccountFailure };
    return outcome && known.includes(outcome) ? outcome : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * Deletes the signed-in account and everything it owns from the server. Throws a
 * message worth showing, and leaves the account in place, unless it worked.
 *
 * The function reads the account from this client's token and checks the password
 * itself; signing out and erasing the phone are the store's to do afterwards.
 */
export async function deleteAccount(password: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const { error } = await supabase.functions.invoke('delete-account', { body: { password } });
  if (error) throw new Error(deleteAccountMessage(await deleteAccountFailure(error)));
}

/** Unambiguous alphabet: no O/0, no I/1. People read these out loud. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeJoinCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return code;
}

export interface HostedOuting {
  outingId: string;
  joinCode: string;
}

/**
 * Publishes an outing so other phones can join it.
 *
 * The outing row itself is already on the server — the ordinary data sync put
 * it there. Publishing is only two things: giving it a code, and joining it
 * yourself. That second part is not a formality. Every guest's scores are
 * owned by the guest, and the organiser reads them through the same
 * membership check everybody else does, so an organiser who never joined her
 * own outing would be the one person unable to see it.
 */
export async function hostOuting(outingId: string): Promise<HostedOuting> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const userId = await requireUserId();

  const { data: existing, error: readError } = await supabase
    .from('outings')
    .select('join_code')
    .eq('id', outingId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!existing) {
    throw new Error('This outing has not reached the server yet. Try again in a moment.');
  }
  // Already shared: hand back the code it already has rather than minting a
  // second one and stranding whoever wrote the first one down.
  const joinCode = existing.join_code ?? makeJoinCode();

  if (!existing.join_code) {
    const { error } = await supabase
      .from('outings')
      .update({ join_code: joinCode })
      .eq('id', outingId);
    if (error) throw new Error(error.message);
  }

  const { error: memberError } = await supabase
    .from('outing_members')
    .upsert({ outing_id: outingId, user_id: userId, role: 'organiser' }, { onConflict: 'outing_id,user_id' });
  if (memberError) throw new Error(memberError.message);

  return { outingId, joinCode };
}

/** Joins an outing by code. Returns the id; the day itself is pulled after. */
export async function joinOuting(
  code: string,
  asPlayer: string | null,
  displayName: string | null,
): Promise<{ outingId: string }> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  await requireUserId();

  const { data: outingId, error } = await supabase.rpc('join_outing', {
    code: code.trim().toUpperCase(),
    as_player: asPlayer,
    display: displayName,
  });
  if (error) throw new Error(error.message);
  if (!outingId) throw new Error('No outing with that code.');
  return { outingId: outingId as string };
}

interface MutationRow {
  seq: number;
  id: string;
  outing_id: string;
  round_id: string | null;
  kind: string;
  key: string;
  value: unknown;
  at: number;
  device_id: string;
  author_id: string | null;
}

function toMutation(row: MutationRow): Mutation {
  return {
    id: row.id,
    kind: row.kind as Mutation['kind'],
    roundId: row.round_id,
    outingId: row.outing_id,
    key: row.key,
    value: row.value,
    at: Number(row.at),
    deviceId: row.device_id,
    authorId: row.author_id,
  };
}

/** The real wire. Same interface the fake transport implements for tests. */
export class SupabaseTransport implements SyncTransport {
  readonly name = 'supabase';

  async push(outingId: string, mutations: Mutation[]): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) throw new Error('offline');
    const rows = mutations.map((m) => ({
      id: m.id,
      outing_id: outingId,
      round_id: m.roundId,
      kind: m.kind,
      key: m.key,
      value: m.value,
      at: m.at,
      device_id: m.deviceId,
      author_id: m.authorId,
    }));
    // A retry after a timeout the server actually handled must not duplicate
    // the edit, so a clash on (outing_id, id) is a success, not a failure.
    const { error } = await supabase
      .from('mutations')
      .upsert(rows, { onConflict: 'outing_id,id', ignoreDuplicates: true });
    if (error) throw error;
  }

  async pull(outingId: string, cursor: string | null): Promise<RemoteChanges> {
    const supabase = getSupabase();
    if (!supabase) throw new Error('offline');
    const { data, error } = await supabase
      .from('mutations')
      .select('seq, id, outing_id, round_id, kind, key, value, at, device_id, author_id')
      .eq('outing_id', outingId)
      .gt('seq', cursor ? Number(cursor) : 0)
      .order('seq', { ascending: true })
      .limit(1000);
    if (error) throw error;

    const rows = (data ?? []) as MutationRow[];
    return {
      mutations: rows.map(toMutation),
      // Hold the old cursor when nothing came back, so an empty pull does not
      // rewind us to the start of the log.
      cursor: rows.length ? String(rows[rows.length - 1].seq) : cursor,
    };
  }

  subscribe(outingId: string, onChange: (changes: RemoteChanges) => void): () => void {
    const supabase = getSupabase();
    if (!supabase) return () => {};
    const channel = supabase
      .channel(`outing:${outingId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'mutations', filter: `outing_id=eq.${outingId}` },
        (message) => {
          const row = message.new as MutationRow;
          onChange({ mutations: [toMutation(row)], cursor: String(row.seq) });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }
}
