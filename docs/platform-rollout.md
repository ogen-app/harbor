# Rolling out a platform by group

A platform's **Availability** in Harbor decides which workspaces can see and use
it while it's enabled. **Every workspace** sends an empty allowlist; **Only these
groups** limits it to the workspaces in the picked tenant groups. Tiers don't
apply. Posts already scheduled keep publishing if a workspace loses access.

The steps below are for Telegram. Any new platform rolls out the same way.

1. In **Tiers & groups**, create the group **Internal** and add the internal
   workspaces to it.
2. In **Platforms → Telegram**, on the Identity tab:
   - under Availability, choose **Only these groups** and pick **Internal**;
   - under Capabilities, check that Connect method is **Telegram bot**, Post
     analytics is **off** and Edit after publishing is **on**;
   - turn **Enabled** on and save.
3. For the beta, add the beta group to the list. Internal stays on it.
4. For general availability, switch to **Every workspace** and save. Harbor asks
   for confirmation before it opens the platform to everyone.

## What to expect

- The Platforms table shows who can use each enabled platform in the
  Availability column: "All workspaces", the group's name, or "2 groups" with
  the names on hover. A disabled platform shows "—".
- Chips after the name flag capabilities that differ from the usual: "No stats",
  "Live edit" and "Bot connect".
- If a group in the list is deleted in Tiers & groups, the drawer shows it as
  "Deleted group" and won't save until it's removed.
- If the tenant-admin service is down, the drawer can't load groups. It shows
  the stored allowlist read-only and leaves it unchanged on save; the rest of
  the form still saves.
