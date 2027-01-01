---
name: machine-sync
description: Bring this machine up to date - "sync all of the repositories", "sync all repos on my machine", "pull everything", "update my prompter", "update prompter to the latest version", "get me on the latest version", "my prompter is out of date". Fast-forward every git checkout on the machine and put the newest published release on the installed copy, on Linux and on macOS.
argument-hint: "[repositories, the installed app, or both]"
---

# machine-sync

Two jobs the owner asks for together: every git checkout on the machine level with its upstream, and the
installed Prompter on the newest published release. Nothing here builds or releases (that is the release skill).

## Where things live
- `scripts/use-build.js`: the installed copy on Linux only (`npm run use:status`, `npm run use:live -- --refresh`).
  On macOS it prints "handles the per-user Linux install only" and does nothing.
- `electron/updater/install.js`: what the app's own updater does per platform; `docs/UPDATES.md` describes it.
- macOS: the app is Prompter.app in the Applications folder; its data dir is "Prompter" under
  Application Support in the user's Library, with `updater/staging` and `updater/old` inside.

## Recipe
1. Find the checkouts: `find ~ -maxdepth 6 -name .git -not -path '*/node_modules/*' -not -path '*/Library/*'`.
   Nested checkouts inside another checkout are separate repositories: sync each.
2. In each: `git fetch --all --prune`, then read branch, upstream, `git rev-list --left-right --count HEAD...@{u}`
   and `git status --porcelain`.
3. Behind only, whatever the untracked files: `git merge --ff-only '@{u}'`. Ahead, diverged, or modified tracked
   files in the way: leave it and report it; never reset, stash-pop or push unasked.
4. Installed copy, first: the version installed (`mcp__prompter__app_state`, or the app's Info.plist), the newest
   release (`gh release list -L 3`), and other running turns
   (`ps -eo pid,etime,args | grep -E 'claude|codex|gemini|agent-turn'`; if others run, do not restart).
5. Linux: `npm run use:live -- --refresh`.
6. macOS, done by hand because the bundle has no Developer ID:
   1. `gh release download <tag> -p PrompterInstaller-arm64.dmg -p sha256sums.txt` into a temp folder (no `-arm64`
      on Intel); `shasum -a 256` must equal the line in `sha256sums.txt`.
   2. `hdiutil attach -nobrowse -readonly -noverify -mountpoint <dir> <dmg>`, `ditto` Prompter.app from it into
      `updater/staging/Prompter-manual-<version>.staged` in the data dir, detach, then
      `codesign --verify --deep --strict` on the copy.
   3. From a script started with `nohup ... &!` (it must outlive the app): quit the app
      (`osascript -e 'tell application id "com.roe69.prompter" to quit'`), wait for its pid to go, sleep 2, move
      the installed bundle to `updater/old/Prompter-<time>.old`, move the staged copy into its place (put the old
      one back if that fails), `lsregister -f` on the app, `open` it. Log every step to a file and read the log.
7. Verify: `mcp__prompter__app_state` (or the Info.plist) shows the new version and the app process is running.

## Traps
- A long-running app may hold an older staged update: it swaps that in as it quits. So swap only after the pid
  is gone, never while the app runs.
- The turn that runs the swap survives the restart (turns are detached) but its built-in Prompter tools are
  gone until the next turn: do everything that needs `mcp__prompter__*` first.
- Move the old bundle to `updater/old`, do not delete it: running turns' MCP bridges still run from it.
- A fetch that answers "Repository not found" means the remote was renamed, deleted or made private: report
  it, do not re-point the remote by guessing.
- A fast-forward may leave untracked folders that upstream deleted; they are the owner's to remove.
- Some repositories run their own post-merge hooks (memory installers and the like); their output is not an error.

## Keep this current
If you had to search for something this skill should have told you, or found a line here wrong, fix this file
before the turn ends. Keep it a playbook: paths, steps, traps. No history, and delete what a new line replaces.
