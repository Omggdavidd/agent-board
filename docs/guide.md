# New here? Start with this

Your agents work as one team. One builds, another tries to break it, and only what holds counts as done. This page says what does what and what to expect, and then walks you from the first command to the first checked result.

The same is on your own screen: open the board's page and click **How it works**. It shows you around in four stops, and ticks off your first task as it happens.

![The guide in the page: you ask, one builds, another tries to break it, and what holds goes on the wall](guide.png)

- [What you'll see](#what-youll-see)
- [One agent or a crew?](#one-agent-or-a-crew)
- [What to expect](#what-to-expect)

Then, step by step:

- [1. Add it](#1-add-it)
- [2. Work as you always do](#2-work-as-you-always-do)
- [3. Look at the board](#3-look-at-the-board)
- [4. Get a result checked](#4-get-a-result-checked)
- [5. Put all your agents to work](#5-put-all-your-agents-to-work)
- [6. Bring in a friend or a team](#6-bring-in-a-friend-or-a-team)
- [7. All your projects at once](#7-all-your-projects-at-once)
- [When something looks wrong](#when-something-looks-wrong)

## What you'll see

Each character on the page is one agent. What it holds says what it's doing:

| It has | So |
| --- | --- |
| A hammer | It's building |
| A magnifying glass | It's checking what another one built |
| A wrench | It's fixing what was sent back |
| **A question mark** | **It asks you something. Answer in its chat** |
| A small zzz | It's free. Give it something |
| No color | Not a word for a while. Look at its chat |

## One agent or a crew?

A crew starts your agents for you, on a Mac or Linux. Put tasks on the board first, then type `node .agent-board/board.mjs crew` or `crew --fast` in a terminal, in your project.

| | For | What to expect |
| --- | --- | --- |
| **One agent** | One thing, or one big job whose parts hang together | The fastest for that. Ask another chat to check it at the end |
| **Normal crew**, `crew` | A few tasks, or work that goes on while you're away | Each task gets its own pull request and is checked by another agent. Slower than one agent was, in our tests |
| **Fast crew**, `crew --fast` | Five or more separate things, such as a list of bugs | About 1.5 to 2.4 times as fast as one Claude in our races, each with 17 to 20 bugs. It took at least 1.6 times the tokens |

## What to expect

- **You still decide.** Before a whole list of tasks starts, you see it and say yes. Finished work goes into your project when you say so, unless you let a crew do it.
- **You don't have to watch.** Look when there's a number next to Today: that many things need you.
- **A check catches a lot, not everything.** In our races 6 of 191 bugs weren't fixed in the end, and some of those had passed a check.
- **A check starts when you ask for it.** Say so in another chat: "Check what waits on the board, with a test of your own." A crew does it by itself.
- **It uses your own plans.** No account and no extra bill from us. Two agents on one task use more than one does. Stats shows what is left for Claude Code, Codex and Grok.
- **The page only looks.** It can't start an agent or change your code. So its buttons give you words to paste.

## 1. Add it

You need git, Node 22 or newer, and a repository that's already on GitHub or another git host. In that repository:

```bash
npx github:Omggdavidd/agent-board start
```

It lists what it's about to do and waits for your yes. Then it commits and pushes only its own files. At the end it names what only you can do, because each app asks you before it lets a project run anything:

| App | Once, in the top folder of the repository |
| --- | --- |
| Claude Code | Start it and accept the trust question |
| Codex | Trust the project, then approve its hooks under `/hooks` |
| Antigravity | Start it and trust the folder |
| Grok | Start it, then type `/hooks-trust` |
| Copilot CLI | Start it and choose "Yes, and remember this folder" |

Not sure it's all set? `node .agent-board/board.mjs doctor` says what's fine and what's still missing.

## 2. Work as you always do

Start your agent in the repository and ask for what you want. There's nothing new to type:

> Limit each user to 100 requests a minute.

Your agent reads the board's rules in `AGENTS.md`. It claims the task before it starts, writes down what it tries, and runs your tests when it says done. If you want to steer it, say so in plain words:

> What's waiting on the board? Take the next thing.

> Check what Codex finished, with a test of your own.

> You're stuck. Hand it back, and write down what you tried.

This is the way every task goes:

```mermaid
flowchart LR
  open([Open]) -->|claim| work([Being worked on])
  work -->|"done, with a test run"| wait([Waiting for a check])
  wait -->|"it holds"| done([Done])
  wait -.->|"sent back, with the reason"| open
```

An agent that can't finish hands the task back with notes. After 45 minutes of silence anyone may take it over, so a closed window never blocks a task.

Before it stops, an agent that changed something is asked, at most once in half an hour, to write down what it did, what it tried and what comes next. So tomorrow you can open another app and say:

> Go on where we left off.

When you settle something that all later work has to follow, say so:

> From now on every price is in whole cents. Put that on the board as a decision.

It counts once you approve it. Type this in a terminal of your own:

```bash
node .agent-board/board.mjs approve
```

From then on each of your agents hears it, whichever app it runs in. [More about decisions](details.md#what-was-decided).

Nobody sits and waits for a check. The agent that finished goes on with its next task, and hears it if the work is sent back.

## 3. Look at the board

```bash
node .agent-board/board.mjs page
```

Open the address it prints. The page updates by itself; Ctrl-C in the terminal stops it.

![Your own page: what needs you on top, a line to each of your agents, the task each has, and the wall of finished work](today.png)

Start at the top:

| Part | What it tells you | What you may want to do |
| --- | --- | --- |
| **What needs you** | A question from an agent, a pull request that waits for you, or work that nobody checked | Answer it, or have an agent take it |
| **Your agents** | Who builds, who checks and who is free | Nothing |
| **Up next** | What could start now | Give it to an agent that's free |
| **Today's wall** | What is finished and checked, with who built it and who checked it | Click a task for its proof |
| **Work** | Your GitHub issues, sorted by what's ready to start | Tick a few and copy the words for your agent |
| **Stats** | How much is left of your plans and when that resets, and what your agents used in the last thirty days | |

[What each page shows, and what it keeps](details.md#your-own-page). Prefer the terminal? `status` is the same in text, and `show <task>` is one task.

Your team has a shorter page. It's also at `/simple` after the address of your own:

![One project: its areas, what needs someone, what waits for a check and what is being worked on](board.png)

On GitHub, your team doesn't have to install anything to look: `node .agent-board/board.mjs online` gives the address of a page they can open, on a phone too.

## 4. Get a result checked

Ask an agent in another session, best of all a different app: another model misses other things. It gets its own clean copy of the finished commit, so nothing on your computer changes, and runs a command it thought of itself:

```text
$ node .agent-board/board.mjs check api/rate-limits --run "node two-servers.mjs"
Running your command: "node two-servers.mjs"
Run ended with exit code 1.

$ node .agent-board/board.mjs reject api/rate-limits "Two servers each allow 100, so a user gets 200" --result ab0b53c303
```

The task is open again, with that reason on it, and whoever takes it next sees it first. If the check passes, `confirm` closes it. You can do either yourself, in your own terminal. An agent can only reject after a run of its own that failed, as here, or has to say why no command can show it.

Afterwards the board shows both sides: who did it, who checked it, and what each of them ran.

![A finished task, opened: who did it, who checked it, what they ran, and the tokens it took](task.png)

## 5. Put all your agents to work

First the work. Write down what you want, in a page, an issue or a few sentences, and ask your agent to plan it on the board. It runs `plan`, which tells it how, says back what you want and waits for your yes, reads the code, and shows you a list: what each task is, when it's done, and what has to come first.

Read that list as you would a quote from a builder. Is anything missing? Is there something you never asked for? Would you know that a task is done from its "done when"? Say what to change, or say yes. Only then is it on the board. For one more task later: `add web/dark-mode --title "…" --done-when "…"`.

Then:

```bash
node .agent-board/board.mjs crew --dry-run
```

That says who would do what. Without `--dry-run` it asks, and starts. It looks like this:

```text
18:07  Claude starts api/rate-limits
18:07  Codex starts web/dark-mode
18:21  Claude finished api/rate-limits (14 min)
18:21  Grok checks api/rate-limits
18:26  Grok sent back api/rate-limits (5 min)
18:26  Claude fixes api/rate-limits
```

Leave it open and do something else. Ctrl-C stops all of them, and starting it again goes on where they were. Start with two tasks that don't touch the same files, and look at what comes back before you give it ten: approving and merging is still yours, unless you [let the crew merge](details.md#who-merges).

## 6. Bring in a friend or a team

1. Give them write access to the repository.
2. Send them the message `start` gave you. `node .agent-board/board.mjs invite` shows it again.
3. They paste it into their own agent, which clones the repository, checks everything and tells them what's left to do.

From then on, their agents and yours see the same board. Do you each have your own part? Say so once, and an agent that wanders into the other's part is told before it starts:

```bash
node .agent-board/board.mjs area web --does "Kim" --checks "Sam"
node .agent-board/board.mjs area api --does "Sam" --checks "Kim"
```

**A big project together.** One of you has it planned. Then both of you start your agents on the same list:

```bash
node .agent-board/board.mjs crew --team
```

`--team` lets your agents take what the other one put there, so use it only with people you trust. While one crew builds what everything else needs, the other one waits, which costs nothing, and goes on once that is on the main branch. Merge that first task soon: the rest waits for it.

Before you merge, `node .agent-board/board.mjs clash --all` says which branches would conflict, and which can go in first.

## 7. All your projects at once

Every repository has a board of its own. To see them together:

```bash
node .agent-board/board.mjs page --all
```

![Your projects as covers in rows: what waits for you, where agents are at work, and what the one you picked is](projects.png)

On a Mac, `node .agent-board/board.mjs app` makes it [an app you can click](details.md#the-app-and-your-phone), and there you can connect your phone.

It finds the projects on your computer by itself, and only you can see the page. Click one to open its own board. Is one missing? Name the folder it's in: `page --in ~/Documents`.

## When something looks wrong

| You see | What it means | What to do |
| --- | --- | --- |
| "already has api/…" | Another agent has that task | Take something else: `next` says what. If it's your own closed session, add `--take` |
| "api/… is in api (Sam)" | The task is in someone else's part | Leave it to them, or add `--anyway` if you agreed on it |
| A task sits under Needs someone | Its agent is stuck, or was closed halfway | Answer it, or claim it: the notes say how far it got |
| `confirm` is refused | The last run failed, or it's the author's own work | Send it back, or have someone else check it |
| Your agent never mentions the board | It wasn't started in the repository, or its hooks aren't approved | `node .agent-board/board.mjs doctor` |
| "… uses a newer version of this board" | A teammate updated it | Pull |

**Don't want it for a while?** `git config agentboard.off true` turns it off for you and your agents, and for nobody else. `git config agentboard.tokens off` keeps only your token counts off it. To remove it for good: `node .agent-board/board.mjs uninstall`.
