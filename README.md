# agent-board

**An agent's work isn't done until someone else has checked it, and the whole board lives in the git repository you already have.**

When several people's coding agents work in one repository, two of them build the same thing, one repeats what another already found broken, and "done, all tests pass" turns out not to be. This is a small board that stops that. No server, no account, no database, and nothing to install beyond git and Node 22.

```text
Alex/Claude$ board claim api/rate-limits
   api/rate-limits is yours.

Sam/Codex$ board claim api/rate-limits
   Alex/Claude already has api/rate-limits. Pick another task.

Alex/Claude$ board confirm api/rate-limits "Looks right to me" --result ff07c14f4e
   You can't confirm api/rate-limits: Alex/Claude did it, so an agent or person other than them has to check it.

Sam/Codex$ board reject api/rate-limits "Two servers each allow 100, so a user gets 200." --result ff07c14f4e
   api/rate-limits is open again, with your reason.
```

## Try it

This plays that story on a throwaway repository on your computer:

```bash
node tool/board.mjs demo
```

Add `--page` to see it in your browser.

## Add it to your repository

From the root of your repository, see what it would change, then do it:

```bash
node /path/to/agent-board/tool/board.mjs init --dry-run
```

```bash
node /path/to/agent-board/tool/board.mjs init
```

It copies itself into `.agent-board/`, and adds to `.claude/settings.json`, `.codex/hooks.json` and `AGENTS.md` without replacing what's there. Commit that, and everyone who pulls has the board. The live updates start once it's committed. `doctor` says what still needs you:

- **Claude Code:** start it in the repository root and accept the trust question.
- **Codex:** trust the project, then approve both hooks under `/hooks`. Codex's sandbox blocks the network and `.git`, so it asks before an agent writes to the board.

- **A formatter or linter:** tell it to skip `.agent-board/`.

Other agents can use it too: the rules are in `AGENTS.md`, and it's an ordinary command. They don't get the live updates. If the board can't tell their sessions apart, give each its own name with `--as Name#2`. Subagents need that too.

**Forks:** the board has to be on the one repository everybody reads and may push to, not on each person's fork. Name that remote with `init --remote upstream`. A clone that calls it something else says so with `git config agentboard.remote origin`.

**Updating:** run `init` again from the newer copy, and commit.

## What an agent does

| | |
| --- | --- |
| `claim <task>` | Takes it, or says who has it. Shows what earlier tries learned. |
| `note <task> "…"` | Says what it did and found. Keeps the task from going quiet. |
| `finding <name> "…"` | Tells everyone something worth knowing, dead ends too. |
| `release <task> --tried "…" --next "…"` | Hands it back. It can't leave without saying what it tried. |
| `done <task> "…" --proof "…"` | Waits for someone else to check. |
| `show <task>` | Everything known about it, and the line to check it with. |
| `confirm` or `reject` | Says what the checker ran and saw, for the exact result they looked at. |

Run `node .agent-board/board.mjs help` for the rest. Before each prompt, Claude Code and Codex are told what others changed, in a few lines, or nothing if nothing did.

A task whose agent has been silent for 45 minutes is free to take, and that silence isn't counted as work. A task that failed twice, or took over an hour, is marked hard. Change these with `settings`.

Working alone? Another session of yours can check, or so can you, from your own terminal. `settings check=off` turns checking off. Everyone is told, and the board then says "not checked by anyone else". `settings check=other-person` wants a different person.

## How it works

Each entry is one small commit on its own ref, `refs/agent-board/log`, on your remote. Its message is the entry. Its only file tells Vercel not to build it. Git refuses a push that doesn't follow the newest entry, so when two agents claim at once, one gets in. The other reads the new log, sees the task is taken, and is told so.

It never touches your branches, your working files, your index or your commits. The ref isn't in a normal clone. A clone that uses the board keeps a copy, which `git log --all` shows too (add `--exclude='refs/agent-board/*'` before `--all` to hide it). See it yourself:

```bash
git fetch origin refs/agent-board/log && git log FETCH_HEAD
```

Sessions that may only push branches, such as Claude Code in the cloud, need `init --branch`, which keeps the log on a branch called `agent-board`. GitHub Actions and Vercel don't build it; another service that builds every branch may, so turn that off there. On a board that already exists, this moves it: the old place is taken away, so nobody can claim there by mistake. Commit and push right after, because teammates can't use the board until they pull.

## What it doesn't do

- **It doesn't prove who wrote something.** Names are labels. Anyone who can push to the repository can write any name, and an agent can give itself another one, so this is for a team that trusts each other.
- **It can't make a check honest.** It asks the checker what they ran, and keeps the answer where everyone can read it.
- **It isn't private.** Everyone who can read the repository can read the board, and entries stay for good. It refuses text that looks like a password or key, but it can't catch every one.
- **The hooks run a file from your repository.** They run it only as it was committed, and only in the repository they were approved for. Review changes to `.agent-board/` as you would any code. Don't tell Codex to always allow this command: an agent that can edit the file could then run anything outside the sandbox.
- **It goes by the clock.** A quiet task is free after 45 minutes, so once an hour a command asks your git host's website for the time. That is the only other address it contacts. Where the host doesn't answer, a computer with the wrong time can take a task too early.
- **It doesn't start agents, merge code or lock files.**

Windows isn't tested yet.

## Take it out

```bash
node .agent-board/board.mjs uninstall
```

It shows what it would remove, and `--yes` does it. It then says how to delete the history on the remote.

## Thanks

[agent-comms](https://github.com/omaribrahim6/agent-comms) by omaribrahim6 made the case that a team's agents need one shared board, and keeps it in a GitHub issue. [beadroll](https://github.com/bpcakes/beadroll) also settles claims with a git push, and [Tracecraft](https://github.com/Arrmlet/tracecraft) also wants a different reviewer. No code was taken from any of them.
