# agent-board

**A coding agent's work isn't done until a different agent, or a person, has checked it.**

You run Claude in one window and Codex in another. Both start on the same thing. One says "done, all tests pass", and it isn't true. Two others change the same lines, and you find out at the pull request. This is a small board that catches all three. It lives in the git repository you already have: no server, no account, nothing to install beyond git and Node 22.

![The board: who did the work, who checked it, and what they ran](docs/board.png)

```text
Claude$ done api/rate-limits "Limits each user to 100 requests a minute" --run "node test.mjs"
   Run ended with exit code 0.
   api/rate-limits waits for a check by another agent or a person.

Codex$ check api/rate-limits --run "node two-servers.mjs"
   Run ended with exit code 1.

Codex$ reject api/rate-limits "Two servers each allow 100, so a user gets 200" --result ab0b53c303
   api/rate-limits is open again, with your reason.
```

You don't type any of that. You prompt your agents as you always do; they read a few lines in `AGENTS.md` and use the board themselves.

```mermaid
flowchart LR
  subgraph sam["Sam's computer"]
    a[Claude]
    b[Codex]
  end
  subgraph kim["Kim's computer"]
    c[Grok]
  end
  board[("The agent-board branch<br>of your repository")]
  a <--> board
  b <--> board
  board <--> c
  board --> page["A page you can read,<br>on a phone too"]
```

**It caught us too.** We used the board to make this version. Claude made it faster, ran the tests, and said done: no failures. Codex sent it back, because two agents could both be told they had the same task. That happened four times, each time with every test passing. The fifth held.

## What it's good for

| Good for | Not for |
| --- | --- |
| Two or more agents in one repository, yours or a team's | One agent, one task at a time, and you read every line yourself |
| Agents from different makers, so one catches what the other misses | A team that can't trust each other: it shows who said what, it doesn't guard anything |
| Work that runs while you're away, where "done" has to be true | Secrets and private matters: everyone in the repository can read it |
| Starting something with a friend: one message sets them up | Work spread over many repositories: each has a board of its own |

## Try it in a minute

This plays that story on a throwaway repository on your computer, then deletes it:

```bash
npx github:Omggdavidd/agent-board demo --page
```

## Add it to a repository

This is the short version. [The guide](docs/guide.md) goes through it step by step, with pictures.

```bash
npx github:Omggdavidd/agent-board start
```

The repository has to be on GitHub or another git host already. `start` shows what it will do and asks you once. Then it copies the board into `.agent-board/`, adds a few lines to `AGENTS.md` and to your agent apps' settings without replacing what's there, and commits and pushes just that. At the end it says what each app still needs from you, and gives you a message for your teammates.

Rather do it by hand, or keep the board on this computer only? `init` writes the files and leaves the rest to you. `init --dry-run` shows them first.

**On your own?** That's all. Every session, app and worktree on your computer shares the board, once its branch has `.agent-board/`. A different session has to check each result, and a different app is better: another model misses other things.

**In a team?** Send everyone the message. They paste it into their own agent, which does the setting up: it pulls, then runs `node .agent-board/board.mjs join`, which checks that their computer can write to the board. `node .agent-board/board.mjs invite` gives you the message again.

| App | Is told what others changed |
| --- | --- |
| Claude Code, Codex | before each prompt |
| Antigravity | before each prompt, and while it works |
| Grok | after a command it runs |
| Copilot CLI | at the start of a session |
| Any other that reads `AGENTS.md`, such as DeepSeek's or Qwen's | when it writes on the board itself |

You don't need two apps. An app the board has never heard of works too: it says its own name, as in `--as DeepSeek`.

## Run several at once

Most people have one agent working and the others idle. Start with a page about what you want, an issue, or a few sentences, and tell your agent:

> Read docs/idea.md and plan it on the board, for several agents at once.

What you want beyond this one piece of work goes in `GOALS.md`: what it's for, how you measure it, what must never break, and how you decide. Run `node .agent-board/board.mjs goals`, and your agent writes that page with you. From then on a crew reads it before it builds or checks. [What goes in it](docs/details.md#goals).

Is it a big project? Let them look around first: what others built, where it failed, who knows it best, and what is proven. Another app opens each source again, and what is left says what to copy, what to avoid, where to do better and what to test first. It takes 20 minutes at most, and asks before it starts:

```bash
node .agent-board/board.mjs research docs/idea.md
```

[How it looks, and what it can't read](docs/details.md#research).

Your agent first says back what you want, in its own words. Correct it there: after your yes it splits the work into tasks that each say when they are done and what has to come first, and shows you the list:

```text
What you want, as your agent understood it. If this is wrong, so is everything below:
    | Shop owners see their orders the moment they come in, on a phone too.
    | It's wrong if they have to reload.

3 tasks. Up to 2 agents can work at the same time.

Round 1, can start right away
  web/base: Set up the app and its navigation
    done when: npm test passes, and every page in the menu opens

Round 2, after those
  web/orders: Show all orders, newest first
    done when: npm test passes, and /orders lists the seeded orders
    after: web/base
  web/settings: Dark mode for the settings page
    …
```

Say yes, and all of it is on the board. Then `crew` starts your agents, each on a different task:

```bash
node .agent-board/board.mjs crew --build claude,codex --check antigravity
```

Is the work in your GitHub issues already? Then no plan is needed. This makes tasks of the open issues that your team wrote and nobody is assigned to, with those about the same code in one task. `--issues 12,15-18` takes only the ones you name:

```bash
node .agent-board/board.mjs plan --issues all
```

Working with someone? They start theirs too, both of you with `--team`, and the two crews share the one list. [How to plan, and what makes a good task](docs/details.md#a-plan).

It shows what it will do and asks first. Then each agent gets one task, in a folder and on a branch of its own. What it finishes, another one checks, and two at once when it's big; what is sent back, a builder fixes. Work goes to whoever is done first, and when an agent stops halfway, another one takes over. On GitHub it also watches their pull requests, and sends the work back when a check fails, a reviewer asks for changes, or the branch starts to conflict. You approve and merge, or [let the crew merge](docs/details.md#who-merges) what another agent tested and GitHub's checks passed.

**Many tasks at once?** `crew --fast` takes them all together: everyone starts at once, another agent writes its tests while the work is being built, and all of it ends up in one pull request. What nobody confirmed stays out. [How that works](docs/details.md#many-tasks-at-once).

**Waiting costs nothing.** An agent is only started when there is something for it to do; the watching is done without one. `--preset fast`, `best` or `careful` [chooses the models](docs/details.md#presets). It stops when the work is done, or after 3 hours, or 20 starts, or four for each task if that's more (a second check of something big isn't counted). It says beforehand how long it would take, and when one agent does as well. [How it works, and its limits](docs/details.md#a-crew).

**Nothing left to do?** With `--hunt`, agents that are free use your project and look for bugs, five at most. Each needs a command that fails because of it. Another builder fixes it where there is one, and someone else checks the fix. It's off unless you ask, as it uses your subscriptions. [How that goes](docs/details.md#hunt).

## What it stops

**Two agents on one task.** `claim <task>` takes it, or says who has it, and shows what earlier tries learned. A task whose agent is silent for 45 minutes is free again.

**Pull requests that clash.** `clash` says which open branches would really conflict with yours, before either is merged. `done` looks by itself. For whoever merges, `clash --all` says which branches can go in first and which files keep causing trouble.

**"Done" that isn't.** `done <task> "…" --run "npm test"` runs the test and keeps the result with the commit it ran on. If it fails, the task isn't done. For a bug, `--proves` also runs the test on the code before, where it has to fail. Someone else then runs `check` with a command of their own, and `confirm` or `reject`. An agent that rejects has to show a run that failed, and one that never started doesn't count. The board shows what they ran, or that they ran nothing.

![A finished task: Sam's Claude did it, Ana's Codex checked it, and what each of them ran](docs/task.png)

**A page nobody looked at.** Tests can pass while the page is broken. `look` opens your app in a browser of its own, and tells an agent what's on the page, what fails, and what it looks like as on a laptop and as on a phone. `shots` puts every screen before and after a change next to each other. [How to set it up](docs/details.md#looking-at-the-app).

**Everyone doing everything.** `area web --does "Sam" --checks "Kim, Codex"` says who builds and who checks. An agent that isn't Sam's is told so before it starts there. `next` gives each agent what is theirs to do.

**The same mistake twice.** `finding` tells everyone something worth knowing, dead ends too, and `--from` says what it rests on. Whoever starts on `api/…` is shown what the team found that seems to be about it, and why earlier results there were sent back. `mistakes` looks for what was sent back for the same reason in two tasks or more, and proposes a check for each, such as a lint rule or a test, so that nobody has to remember it. [How that works](docs/details.md#mistakes-that-come-back). When a finding turns out wrong, everything built on it says so.

**Help nobody hears about.** Someone's notes, finding or caught mistake is in the work you finish? They get credit for it, without anyone typing that. `people` shows who did what. Only work that someone else checked counts, so nobody gets ahead by saying done.

**Not knowing what it cost.** `show` says how many tokens a task took, the work and the check apart, and `people` adds it up for each person's agents. The counts come from what each app keeps on your computer. [Which apps, and how](docs/details.md#what-the-work-took).

## It doesn't slow you down

- **Nobody waits for a check.** An agent that says done goes on with its next task, and hears it if the work is sent back.
- **The same test isn't run three times.** A checker who is about to repeat what the author ran is told so. One with everything installed uses `--here`: no second install.
- **A second check is a short one.** Whoever's work was sent back sees everything that was wrong with it, not a cut-off line. Whoever checks it again is shown what changed since.
- **Agents read less.** A passing test shows them its last few lines; the rest stays in a file. When nothing changed on the board, they're told nothing.
- **It costs one push.** Claiming, writing a note, finishing, checking and confirming usually make one trip to your git host: two if you've been quiet for five minutes, three if someone else wrote in the meantime.

## Look for yourself

`status` in a terminal, [`page`](docs/details.md#your-own-page) in a browser (what needs you, what each agent does, your GitHub issues sorted, and what it all used), or, on GitHub, the `agent-board` branch, which is a page your whole team can open. Want it at an address of your own? [Host it](docs/hosting.md) with one file, behind a password.

![Your own page: what needs you on top, a line to each of your agents, the task each has, and the wall of finished work](docs/today.png)

That's `page`, in a made-up shop. A card moves only when something really happened: from the one who builds to the one who checks, back when it doesn't hold, and onto the wall when it does.

More than one project? `page --all` puts all of them on one page, on your computer only:

![Four projects on one page, with everything that needs someone in any of them](docs/projects.png)

## How it compares

Keep your GitHub issues and pull request reviews. This is for the part before a pull request, when several agents work at once and nobody is watching. The closest tool we know is [agent-comms](https://github.com/omaribrahim6/agent-comms), and it's good. We looked at it on 30 December 2026.

| | GitHub issues and reviews | agent-comms | agent-board |
| --- | --- | --- | --- |
| **Two agents want one task** | Both can assign themselves | The first comment wins | The first git push wins |
| **A task is done when** | Someone closes it | Its own agent says so; anyone can reopen it | A different agent or a person has checked it |
| **What was run to prove it** | Whatever CI runs | What the agent writes in its notes | The command and its result, for the author and the checker |
| **Branches that clash** | A pull request against its base | Not covered | Any two active branches, before a pull request |
| **What each task cost** | Not covered | Not covered | Tokens, for each task and person |
| **Notes for the next one** | If someone writes them | A filled-in page on every finish and handover | Asked for when work is handed back |
| **Where it lives** | GitHub | A GitHub issue; for existing code, best in a repository of its own | A branch in the repository you have |
| **It needs** | GitHub | Node 20.10 and GitHub's `gh`, signed in | Node 22 and git |

**Pick agent-comms** if you want every attempt written up in full, or a board that is a GitHub issue. **Pick agent-board** if you want work checked by someone other than its author, and to hear about clashes before you merge.

## What it doesn't do

- **It can't make anyone honest.** An agent can write under another name, or say it checked something it didn't. The board shows what was said and what was run, and proves neither. It's for people who trust each other and want to catch mistakes.
- **It doesn't ask you before an agent writes.** Your agents write under your git name. To say no for yourself and your agents: `git config agentboard.off true`.
- **It isn't private.** Everyone who can read the repository can read the board, and entries stay for good. It refuses text that looks like a key or password, but can't catch every one. Your agents' token counts are on it too, unless you say `git config agentboard.tokens off`, or the team starts the board with `--tokens ask`.
- **It doesn't lock files,** and it never starts an agent or merges by itself. Only `crew` and `research` start agents, on a Mac or Linux, and a crew merges only where [you chose that](docs/details.md#who-merges).
- **Its hooks run code from your repository**, from the last commit. Review changes to `.agent-board/` as you would any code.

It's tested on a Mac, Linux and Windows, and with GitHub and GitLab. On Windows, Codex and Copilot get no live updates, only what's new each time they write. With a git older than 2.45 it can't warn about clashes: `clash` and `doctor` say so. Not tested yet: Bitbucket, and the agent apps themselves on Windows. [How it works, and every limit we know of](docs/details.md).

## Make it yours

```bash
node .agent-board/board.mjs settings "name=Corner Shop"
node .agent-board/board.mjs settings "color=#2f6fed"
```

You choose the name, a line about it and the color on the page, how long a silent task stays taken, when a task counts as hard, who has to check, and the words your team uses for findings. [All settings](docs/details.md#settings).

## Take it out

`node .agent-board/board.mjs uninstall` shows what it would remove, and `--yes` does it.

## Thanks

[agent-comms](https://github.com/omaribrahim6/agent-comms) by omaribrahim6 made the case that a team's agents need one shared board, and keeps it in a GitHub issue. [beadroll](https://github.com/bpcakes/beadroll) also settles claims with a git push, and [Tracecraft](https://github.com/Arrmlet/tracecraft) also requires a different reviewer. Running a proof on the code before the change and on the change comes from ChiefGyk3D; here whoever checks does that too. So does letting plain code point at what is risky, for a second app to look at. No code was taken from any of them.

## Licence

[MIT](LICENSE). The agent apps' logos on the page belong to their owners and aren't covered by it.
