/**
 * Credential checks and error copy.
 *
 * Kept free of React and of Supabase so the rules can be tested directly. The
 * checks run before a request leaves the phone — not to replace the server's
 * validation, but so that a typo costs nothing on a tee box with one bar of
 * signal.
 */

/** Supabase's own floor is 6; 8 is the app's, and the server never sees less. */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * Deliberately loose. Anything stricter starts rejecting addresses that are
 * perfectly valid, and the server is the real authority.
 */
export function emailProblem(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Enter your email address.';
  if (/\s/.test(trimmed)) return 'An email address cannot contain spaces.';
  const at = trimmed.indexOf('@');
  if (at < 1 || at !== trimmed.lastIndexOf('@')) return 'That does not look like an email address.';
  const domain = trimmed.slice(at + 1);
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return 'That does not look like an email address.';
  }
  return null;
}

export function passwordProblem(password: string): string | null {
  if (!password) return 'Enter a password.';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

/** Normalised before it is sent, so casing never splits one person in two. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

const NO_SIGNAL = 'Could not reach the server. Check your signal and try again.';

/** A request that never reached the server, as the runtime words it. */
export function isNetworkFailure(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('network request failed') || lower.includes('failed to fetch') || lower.includes('fetch failed');
}

/**
 * How asking for a reset email went. `sent` covers an address with no account
 * too: the server answers both the same way, and so does Press. `held-back` is
 * the server declining to send just now, because it emailed the address seconds
 * ago or has hit its hourly limit.
 */
export type PasswordResetResult = 'sent' | 'held-back' | 'no-signal' | 'failed';

/**
 * What to show after asking for a reset email.
 *
 * `held-back` reads exactly like `sent`. The server only holds back an email to
 * an address that has an account, so saying anything different would tell
 * whoever is typing that it does.
 */
export function passwordResetMessage(result: PasswordResetResult): { notice?: string; error?: string } {
  switch (result) {
    case 'sent':
    case 'held-back':
      return {
        notice: "If there's an account for that address, we've emailed a link to it. The link works for an hour.",
      };
    case 'no-signal':
      return { error: NO_SIGNAL };
    case 'failed':
      return { error: 'The server could not send the email. Try again in a moment.' };
  }
}

/** How deleting an account can fail, as far as someone holding the phone cares. */
export type DeleteAccountFailure = 'wrong-password' | 'no-signal' | 'not-signed-in' | 'failed';

export function deleteAccountMessage(failure: DeleteAccountFailure): string {
  switch (failure) {
    case 'wrong-password':
      return 'That password is not right. Nothing has been deleted.';
    case 'no-signal':
      // Not "nothing has been deleted": the request may have arrived and only the reply been lost.
      return 'Deleting your account needs signal, and this phone could not reach the server. Nothing has changed on this phone. Try again when you have signal.';
    case 'not-signed-in':
      return 'The server could not confirm your sign-in. Nothing has been deleted. Sign out, sign back in and try again.';
    case 'failed':
      return 'The server could not finish deleting your account. Nothing has changed on this phone. Try again in a moment.';
  }
}

/**
 * Turns what the server says into something worth reading on a phone.
 *
 * Supabase's messages are written for developers. Anything not recognised is
 * passed through rather than swallowed — an unknown failure the user can quote
 * back is more useful than "Something went wrong".
 */
export function authErrorMessage(raw: string): string {
  const message = raw.trim();
  const lower = message.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return 'That email and password do not match an account.';
  }
  if (lower.includes('already registered') || lower.includes('already been registered')) {
    return 'There is already an account with that email. Sign in instead.';
  }
  if (lower.includes('email not confirmed')) {
    return 'That account still needs its email confirmed.';
  }
  if (lower.includes('signups not allowed') || lower.includes('signup is disabled')) {
    return 'This server is not accepting new accounts.';
  }
  if (lower.includes('password should be at least')) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  // The project's hourly cap on auth emails (#268), or the mail provider refusing
  // the send (#476). Either way the server queues nothing, and a sign-up keeps no
  // account, so say the email wasn't sent rather than that it will be.
  if (lower.includes('email rate limit exceeded') || lower.includes('over_email_send_rate_limit')) {
    return 'The server could not send the confirmation email: it has sent all it can this hour. Nothing has changed. Try again later.';
  }
  if (lower.includes('error sending confirmation email')) {
    return 'The server could not send the confirmation email. Nothing has changed. Try again later.';
  }
  if (lower.includes('for security purposes') || lower.includes('after 60 seconds')) {
    return 'Just a moment — another email was sent seconds ago.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  // Fetch failures surface as a TypeError from the runtime, not as anything
  // Supabase wrote, and they are by far the likeliest thing out on a course.
  if (isNetworkFailure(message)) return NO_SIGNAL;
  return message || 'Something went wrong. Try again.';
}
