# Account deletion on real phones

Use this walkthrough for [#215](https://github.com/jwh3times/PressGolf/issues/215).
Copy the [results sheet](#results-sheet) before starting. Run the whole sequence twice,
exchanging phones after cleanup. Allow up to an hour **per run** just for automatic sign-out.

| Run | Phone 1 deletes the account and later organises the outing | Phone 2 keeps a local copy and later joins as a guest |
| --- | --- | --- |
| 1 | iPhone with VoiceOver | Android with TalkBack |
| 2 | Android with TalkBack | iPhone with VoiceOver |

## Before you start

**This uses production. Deletion is permanent.** Use two clean installations of the latest
released build and three disposable email addresses you control. Stop if either phone has a
real account, unrecognised data or anything anyone wants to keep. Never use a tester's account.

- Record each phone's OS and Press version. Turn on its screen reader and largest text size.
  Keep them on through the checks. Listen for the name and role of each control, move
  focus both ways and check that you can scroll to every action, including with the keyboard up.
  Check that warnings, links and button labels wrap without clipping or trapping focus.
- Use **A** for the organiser, **B** for the guest with a separate round and **C** for the
  guest with an outing. Reuse their email addresses after deletion. Keep passwords, emails,
  confirmation links and outing codes private.
- For each signup, tap **No account yet? Create one**, enter the disposable credentials and
  tap **Create account**. Follow the link in the newest email, then tap **Confirm my email**
  on the page it opens. Wait for **Your email is confirmed**, return to Press and **Sign in**.
  Confirm each new registration, even for a reused address.
- Choose one existing course. In **Settings → Courses**, search by **Course name** and tap
  **Add** on the matching library result whenever that phone needs it. Leave the course
  unchanged. The [course library](../CONTEXT.md) is shared and survives deletion.

### Three actions used throughout

- **Wait for backup.** After an edit, open **Settings → Account**. Allow several seconds
  for backup to start. Look for **Backing up…** followed by **Backed up**. The old
  **Backed up** can linger briefly. If you missed the change, verify the edit on the
  other phone where possible. Never delete or clear the only copy of an unverified edit.
- **Clear a phone between accounts.** Once its evidence is recorded and the data you
  still need is backed up, use **Settings → Sign out** and confirm. On the sign-in screen
  tap **Erase this phone’s data → Erase** if offered. Reopen Press and check the button
  is gone before signing in again. Signing out alone leaves live data that could transfer
  to the next account. Avoid **Erase my data** in Settings because it can delete server data.
- **Delete an account.** Check the disposable address under **Settings → Account** and
  again on **Delete account**. With signal, enter that account's password and tap
  **Delete my account**. Expect the sign-in screen. Before reusing this phone, relaunch
  Press and check **Erase this phone’s data** is absent. If deletion or local erasure
  is in doubt, stop there and record what happened.

## 1. Prepare both phones and test cancellation

1. While signed out on each phone, open **Privacy policy** and **Support**. Check that
   they open the [privacy page](https://pressgolf.cc/privacy/) and
   [support page](https://pressgolf.cc/) respectively. Repeat from Settings after signing in.
2. Register A on phone 1. In Settings choose a distinctive theme. Turn **Demo data** on,
   change **Roster and group → Subtitle** to `Demo 1`, then turn **Demo data** off
   and confirm **Switch**. Check Settings shows the live dataset.
3. On phone 1, use **Home → Create a group**. Name it `Before deletion` and tap
   **Create group**. Add two fictional players with **Add a player → Add**.
   In **Settings → My bag → Add a club**, use **Another club → Add** to add `Test club`.
   Add the existing course. From Home tap **Start a round**, leave both players selected
   and tap **Start**. Open **Score → Whole card**, tap the first player's hole 1 box and
   enter **4**. Wait for backup.
4. Sign in as A on phone 2. Check the group, club and round arrive. Use **Settings →
   Round history**, tap the round and choose **Resume** to check the score. Repeat
   step 2's theme and demo changes here using `Demo 2`. Switch back to live.
5. On phone 1, open **Delete account**. Read the address, what goes, what stays,
   the effect on both phones and the warning that deletion cannot be undone. Tap
   **Keep my account**. Check the group and club are still there.
6. Reopen the screen. Submit a deliberately wrong password. Expect the spoken error
   **That password is not right. Nothing has been deleted.** Check A is still signed in
   with its data.
7. Put phone 1 in airplane mode and turn Wi-Fi off **before** submitting the correct
   password. Expect a spoken message that deletion needs signal. Check the data remains.
   Back out, reconnect, change the group's subtitle and wait for backup. Relaunch Press
   on phone 2 and check the change arrived. If the connection dropped during a request,
   verify the account state before retrying.

## 2. Delete A with both phones signed in

1. Keep phone 2 online and awake with Press open. Delete A on phone 1. Note the time.
2. Immediately on phone 2, change **Settings → Roster and group → Group name** to
   `After deletion` to trigger a backup. In Settings, navigate to **Account deleted**.
   Listen for the explanation that data stays here, nothing will be backed up and you
   can sign out. Check the group and club remain. A promise to upload later or a raw
   server error is a failure. On phone 1 check that the old credentials fail and that
   **Erase this phone’s data** is absent after relaunch.
3. **Do not tap Sign out.** Keep phone 2 online in the foreground. Record when it
   automatically returns to sign-in. Allow up to an hour for the session to expire.
   If sign-out happens before you see the warning, record the warning as **Not verified**
   and repeat with a fresh session. If it stays signed in past the hour, record elapsed
   time and connectivity. A manual sign-out cannot pass this check.
4. On phone 2, tap **Erase this phone’s data**. Listen for the question and warning.
   **Cancel** must leave the control available. Open it again and confirm **Erase**.
   Listen for **This phone’s data is erased.** Check the control disappears and stays
   gone after relaunch. Check the theme and use **Try the demo** to find `Demo 2`.
   Return via **Settings → Sign in**.
5. On phone 1, register A again with the same email. Expect **Home → No group yet**,
   the chosen theme, live mode and no old group, round or club. Neither phone's edit
   should return. Turn **Demo data** on and check `Demo 1`, then switch back to live.

## 3. Delete guests and keep their scores

On phone 1, as the new A, create group `Test group` with two players, `Red` and `Blue`.
Add the existing course. Choose **Settings → Set up an outing**, name it `A day`, choose
the course and leave both players selected. Tap **Start · 2 out in 1 group**. Wait for backup.
Open **Home → Outing on → Share this outing** and keep the code private.

For each guest on phone 2, register the account, then use **Settings → Join an outing by
code → Join** with A's code. Relaunch Press to pull the shared outing. Choose `Test group`
under **Settings → Group** if several groups appear. To score, open **Home → Outing on
→ Group 1**, select **Whole card** on Score, tap the player's box for the hole, then
tap the number. Wait for backup after every edit.

| Order | Phone 2 | Phone 1 |
| --- | --- | --- |
| 1 | Join as B. Enter Red **4** on hole 1. | Keep Press open. Enter Blue **5** on hole 1 to sync. Check both scores and **Settle → thru 1**. |
| 2 | Delete B once phone 1 sees both scores. | Stay open. Enter Blue **4** on hole 2. Check backup succeeds and hole 1 still reads **4, 5**. |
| 3 | Join as C. Wait for phone 1 to quit Press. | Check Red's hole 2 is blank, then fully close Press. |
| 4 | Enter Red **3** on hole 2. Wait for backup, then delete C. | Only now reopen and sync. Check hole 2 reads **3, 4**, hole 1 is unchanged and Settle shows **thru 2**. |

Red and Blue are players. Their names should stay. Check guest **account membership**
separately using the [deletion integration test](../src/sync/__tests__/delete-account.integration.test.ts)
called “leaves what they typed on the organiser's card, hers now, and nothing else of theirs”.
It checks that only the organiser remains in `outing_members`. Record a passing integration
run for the tested revision separately from the device results. For v1.7.0
(`cf80bd2`), the [27 December 2026 integration job](https://github.com/jwh3times/PressGolf/actions/runs/52074807847/job/161019174218)
passed this suite against a local Supabase stack.

## 4. Delete the organiser and recover both guests' work

Keep A on phone 1. Use **the same group and course** for both guests' new work.
The group is what moves when A goes. A new group on the same course would miss this check.

1. **Phone 2, C first.** Register C again and rejoin `A day`. Add the existing course
   to this phone's list if needed. With `Test group` selected, use **Settings → Set up
   an outing** to start `C day` with Red and Blue. Stay on the new outing screen
   while it backs up. Tap **Share this outing** and wait for a code. If it hasn't
   reached the server yet, wait and try again. Nobody needs to join it. Open **Group 1**
   directly from `C day` because Home may open `A day`. Enter Red **5** on hole 1.
   Wait for backup, record the name and score, then clear phone 2 between accounts.
2. **Phone 2, B last.** Register B again and rejoin `A day`. Before opening its card,
   choose **Home → Start a round** with `Test group`, the same course and both players.
   Tap **Start**, then open **Score → Whole card**. Enter Red **3** on hole 1 of this
   separate round. Wait for backup. Keep B signed in so the shared day stays on this phone.
3. **Phone 1.** Delete A. **Phone 2.** Relaunch Press and let B sync. Open **Home →
   Outing on**. Check `A day` says **The organiser deleted this outing** and offers no
   sharing. Read the notice with the screen reader at maximum text size. Open **Group 1
   → Whole card** and verify the original scores on both holes. Settings should still
   show **Backed up** for B's own data. Record this now. The detached outing lives only
   on this phone.
4. **Verify B.** On phone 2 open **Settings → Round history**, tap the newer round and
   choose **Resume**. Check Red **3**, add Blue **4** on hole 1 and wait for backup. Sign in
   as B on cleared phone 1. Resume the round there and verify **3, 4**. The detached
   `A day` should be absent. Record both results, clear phone 1 between accounts, then
   delete B on phone 2.
5. **Verify C.** Sign in as C on cleared phone 1. Open **Home → Outing on**, check the
   outing is `C day`, then open **Group 1 → Whole card**. Check Red **5** on hole 1.
   Add Blue **3** on that hole and wait for backup. Sign in as C on cleared phone 2.
   Open the same card and check `C day` and **5, 3** arrived there.

## 5. Clean up and swap phones

After recording the evidence, clear phone 2 between accounts and delete C on phone 1.
Check both phones reopen signed out with no live data to erase. Account deletion leaves
demo changes and appearance settings in place. Use new demo markers for the second run.
Swap phone 1 and phone 2 and repeat from section 1. Afterwards restore the original
accessibility and appearance settings. If a run stopped early, account for each
disposable account before cleanup and preserve any evidence needed to reproduce a failure.

## Results sheet

| Run | Date | iPhone model, iOS, build, VoiceOver | Android model, OS, build, TalkBack |
| --- | --- | --- | --- |
| 1 | | | |
| 2 | | | |

Use **P** for Pass, **F** for Fail and **NV** for Not verified. Enter results under the platform
that displayed the behaviour. Record the run number and the receiving phone for cross-phone
checks. Use the notes column for timings, actual results and defect links.

| #215 step and observation | iPhone | Android | Notes |
| --- | --- | --- | --- |
| 1 · Both links on sign-in and in Settings | NV | NV | |
| 2 · Deletion terms clear and backing out harmless | NV | NV | |
| 3 · Wrong password rejected with data intact | NV | NV | |
| 4 · Offline error, data intact and sync resumes | NV | NV | |
| 5 · Deleting phone cleared, signed out, old login rejected | NV | NV | |
| 6 · Same email, empty Home, live mode, demo and theme retained | NV | NV | |
| 7 · Other phone keeps data, explains deletion and stops backing up | NV | NV | |
| 7 · Automatic sign-out with live data still present | NV | NV | |
| 7 · Cancel, erase, reopen, demo and theme retained | NV | NV | |
| 8 · Detached day readable, notice present, sharing gone, B backed up | NV | NV | |
| 9 · B's separate round restored with new score | NV | NV | |
| 9 · C's own outing restored with new score | NV | NV | |
| 10 · Open organiser keeps scores and can sync | NV | NV | |
| 10 · Closed organiser receives unseen score and correct hole count | NV | NV | |
| 11 · Links, deletion, errors and focus order with VoiceOver or TalkBack | NV | NV | |
| 11 · Deletion status readable, erase warning and result announced | NV | NV | |
| 12 · Largest text fits and scrolls on Settings, sign-in, erase and confirmation | NV | NV | |
| 12 · Largest text fits on Delete account and the detached outing notice | NV | NV | |

**Step 10 membership evidence** — NV. Add the integration run link and commit when verified.

Post sanitised results to [#215](https://github.com/jwh3times/PressGolf/issues/215).
File reproducible defects separately. Follow [the security policy](../SECURITY.md) for
sensitive findings. Keep #215 open until every required check passes or has explicitly
accepted alternative evidence. Record completed accessibility checks in
[Accessibility](accessibility.md).
