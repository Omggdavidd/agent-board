<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/banner-dark.svg">
    <img src="docs/img/banner-light.svg" width="100%" alt="agent-board: five small agents next to a wall of finished work. Each brick carries the color of who built it and of who checked it.">
  </picture>
</p>

<h1 align="center">Turn your AI agents into one team</h1>

<p align="center">
  <b>One builds. Another tries to break it.<br>You get work that held up, not work that says it's done.</b>
</p>

<p align="center">
  <a href="#try-it-in-a-minute"><b>Try it</b></a> &nbsp;&nbsp;
  <a href="#add-it-to-a-repository"><b>Add it</b></a> &nbsp;&nbsp;
  <a href="docs/guide.md"><b>New here? Start with the guide</b></a> &nbsp;&nbsp;
  <a href="docs/results.md"><b>Results</b></a> &nbsp;&nbsp;
  <a href="docs/details.md"><b>Every detail</b></a>
</p>

<p align="center">
  Works with Claude Code, Codex, Grok, Antigravity and Copilot, and any agent that reads <code>AGENTS.md</code>.<br>
  Free and open source. No server, no account, no packages. Only git and Node 22.
</p>

![A short film of the page, a little sped up: each agent is a small character that carries its task to who checks it. One is sent back, and what holds is laid on the wall](docs/img/live.gif)

You run Claude in one window and Codex in another. Both start on the same thing. One says "done, all tests pass", and it isn't true. Tomorrow you explain the project all over again.

With agent-board they work together instead:

| You get | Because |
| --- | --- |
| **Fewer made-up answers reach you** | "All tests pass" is easy to say. Here the board runs the test and keeps the result, and then a different agent tries to break the work. |
| **Long lists done sooner** | The fast crew starts all your agents at once. 20 real bugs in Vue took it 11 to 17 minutes, in four runs. One Claude needed 27 to 28. [All the races, and what it costs](#is-that-faster-than-one-agent) |
| **Research you can check** | Ask for it before a big project. Your agents look at what others built and where it failed. Another app then opens every source again. |
| **Nothing to explain twice** | Stop in Claude, go on in Codex. It knows the decisions you approved, what was tried and what comes next. |
| **No work done double** | An agent takes a task before it starts, so no other one begins on it too. |

It's a small shared board inside the project you already have. You talk to your agents as you always do, and they use it by themselves.

## How it works

| 1. Claim | 2. Build | 3. Check | 4. Done |
| --- | --- | --- | --- |
| An agent takes a task before it starts. Nobody else can take the same one. | It works as it always does. When it says done, the board runs the test and keeps the result. | A **different** agent or person tries to break it, with a test of their own. | It holds, so it counts. If not, it goes back with the reason. |

```text
Claude$ done api/rate-limits "Limits each user to 100 requests a minute" --run "node test.mjs"
   Run ended with exit code 0.
   api/rate-limits waits for a check by another agent or a person.

Codex$ check api/rate-limits --run "node two-servers.mjs"
   Run ended with exit code 1.

Codex$ reject api/rate-limits "Two servers each allow 100, so a user gets 200" --result ab0b53c303
   api/rate-limits is open again, with your reason.
```

You don't type any of that. You prompt your agents as you always do. They read a few lines in `AGENTS.md` and use the board themselves.

> [!NOTE]
> **It caught us too.** We used the board to build the board. Claude made it faster, ran the tests, and said done: no failures. Codex sent it back, because two agents could both be told they had the same task. That happened four times, each time with every test passing. The fifth held.

## Try it in a minute

This plays that story on a throwaway repository on your computer, then deletes it:

```bash
npx github:Omggdavidd/agent-board demo --page
```

## Add it to a repository

The repository has to be on GitHub or another git host already. In it, run:

```bash
npx github:Omggdavidd/agent-board start
```

It shows what it will do and asks you once. Then it copies the board into `.agent-board/`, adds a few lines to `AGENTS.md` and to your agent apps' settings without replacing what's there, and commits and pushes just that. At the end it says what each app still needs from you, and gives you a message for your teammates.

**On your own?** That's all. Every session, app and worktree on your computer shares the board, once its branch has `.agent-board/`. A different session has to check each result, and a different app is better: another model misses other things.

**In a team?** Send everyone the message. They paste it into their own agent, which does the setting up.

[The guide](docs/guide.md) goes through it step by step, with pictures.

<details>
<summary><b>Which apps hear what others changed, and when</b></summary>

<br>

| App | Is told what others changed |
| --- | --- |
| Claude Code, Codex | before each prompt |
| Antigravity | before each prompt, and while it works |
| Grok | after a command it runs |
| Copilot CLI | at the start of a session |
| Any other that reads `AGENTS.md`, such as DeepSeek's or Qwen's | when it writes on the board itself |

You don't need two apps. An app the board has never heard of works too: it says its own name, as in `--as DeepSeek`.

Rather do it by hand, or keep the board on this computer only? `init` writes the files and leaves the rest to you. `init --dry-run` shows them first. In a team, `node .agent-board/board.mjs join` checks that a computer can write to the board, and `invite` gives you the message again.

</details>

## See everything on one page

```bash
node .agent-board/board.mjs page
```

That's the page in the film above, here with a made-up shop. What needs you is on top. Under it is each agent with its task. When something really happened, the agent's own little character carries the task: from the one who builds to the one who checks, back when it doesn't hold, and to the wall when it does. One that's free has a nap. The other pages sort your GitHub issues by what's ready to start, and count what your agents used.

It runs on your computer, and nobody can open it from elsewhere. Your team has a page too: the `agent-board` branch on GitHub.

Every finished task keeps its proof: who did it, who checked it, and what each of them ran.

![A finished task: Sam's Claude did it, Ana's Codex checked it, and what each of them ran](docs/task.png)

<details>
<summary><b>All your projects together</b></summary>

<br>

On a Mac, `node .agent-board/board.mjs app` puts them in [an app you click](docs/details.md#the-app-and-your-phone), and your phone can look at it too, straight from your Mac. Elsewhere, `page --all` opens the same page in your browser, on your computer only. Want a page at an address of your own? [Host it](docs/hosting.md) with one file, behind a password.

![Your projects as covers in rows: what waits for you, where agents are at work, and what the one you picked is](docs/projects.png)

</details>

## Put all your agents to work

Most people have one agent working and the others idle. A crew starts them all, gives each its own task, and has another one check what comes out:

```bash
node .agent-board/board.mjs crew --build claude,codex --check antigravity
```

Have a list of separate bugs? The fast crew takes them all at once, and ends with one pull request:

```bash
node .agent-board/board.mjs plan --issues all
node .agent-board/board.mjs crew --fast
```

Both show what they will do and ask first. What nobody confirmed stays out. Crews run on a Mac or Linux, on the subscriptions you already have.

### Is that faster than one agent?

On a list of separate bugs, the fast crew is. The normal crew wasn't, in any of our tests: take that one for its checks, and for work that runs while you're away. On one big job in connected parts, one agent was quicker too. We haven't tried the fast crew there.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/speed-dark.svg">
  <img src="docs/img/speed-light.svg" width="100%" alt="Minutes for each list of real bugs, every run a dot. Vue: fast crew 11 to 13, one Claude 27 to 28. Svelte: 16 to 19 against 31 to 47. Redux Toolkit: 8 to 11, Claude with helpers 8 to 16, one Claude 19 to 24. h3: 8 to 9, with helpers 12 to 14, one Claude 13 to 14.">
</picture>

Each dot is a whole run on real bugs from open source that the crew hadn't seen before. Tests that no agent saw decided what was fixed. On h3 and Redux Toolkit it was the trial version, before it became the command.

| | Bugs fixed | Old things broken | Every fix checked by another app |
| --- | --- | --- | --- |
| **Fast crew** | 185 of 191 | 5 in 10 runs | yes |
| **Claude with helpers**, on two of the lists | 111 of 111 | 3 in 6 runs | no |
| **One Claude** | 154 of 154 | 4 in 8 runs | no |

Not counted: a first try on Vue that ended at 0 of 20, as Vue refused our commit messages. That's repaired.

**What it costs you.** The crew uses at least 1.6 to 1.8 times as many tokens, on the three lists where we counted. And a check isn't a guarantee: on Svelte it missed the same bug in both runs, and its checker had said yes. When every single bug has to be right, one good agent is still the better choice. Three of the crew's six misses are one bug that our own test got wrong, but we left the score as it was. [All runs, and where we were wrong](docs/results.md).

<details>
<summary><b>Plan a project, research it first, and choose how the crew works</b></summary>

<br>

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

</details>

## What it stops

**Two agents on one task.** `claim <task>` takes it, or says who has it, and shows what earlier tries learned. A task whose agent is silent for 45 minutes is free again.

**Pull requests that clash.** `clash` says which open branches would really conflict with yours, before either is merged. `done` looks by itself. For whoever merges, `clash --all` says which branches can go in first and which files keep causing trouble.

**"Done" that isn't.** `done <task> "…" --run "npm test"` runs the test and keeps the result with the commit it ran on. If it fails, the task isn't done. For a bug, `--proves` also runs the test on the code before, where it has to fail. Someone else then runs `check` with a command of their own, and `confirm` or `reject`. An agent that rejects has to show a run that failed, and one that never started doesn't count. The board shows what they ran, or that they ran nothing.

**A page nobody looked at.** Tests can pass while the page is broken. `look` opens your app in a browser of its own, and tells an agent what's on the page, what fails, and what it looks like as on a laptop and as on a phone. `shots` puts every screen before and after a change next to each other. [How to set it up](docs/details.md#looking-at-the-app).

**Everyone doing everything.** `area web --does "Sam" --checks "Kim, Codex"` says who builds and who checks. An agent that isn't Sam's is told so before it starts there. `next` gives each agent what is theirs to do.

**Explaining your project twice.** Work in Claude today and open Codex tomorrow. Each session is pointed to your `GOALS.md`, and told what was decided, who is on what, and what the last one tried and would do next. A crew's agents get the goals and the decisions. Your agents suggest a decision, and only you can approve it: `approve`, in a terminal of your own. When a new one replaces an old one, no agent is told the old one again. [How that works](docs/details.md#what-was-decided).

**The same mistake twice.** `finding` tells everyone something worth knowing, dead ends too, and `--from` says what it rests on. Whoever starts on `api/…` is shown what the team found that seems to be about it, and why earlier results there were sent back. `mistakes` looks for what was sent back for the same reason in two tasks or more, and proposes a check for each, such as a lint rule or a test, so that nobody has to remember it. [How that works](docs/details.md#mistakes-that-come-back). When a finding turns out wrong, everything built on it says so.

**Help nobody hears about.** Someone's notes, finding or caught mistake is in the work you finish? They get credit for it, without anyone typing that. `people` shows who did what. Only work that someone else checked counts, so nobody gets ahead by saying done.

**Not knowing what it cost.** `show` says how many tokens a task took, the work and the check apart, and `people` adds it up for each person's agents. The counts come from what each app keeps on your computer. [Which apps, and how](docs/details.md#what-the-work-took).

<details>
<summary><b>Why it doesn't slow you down</b></summary>

<br>

- **Nobody waits for a check.** An agent that says done goes on with its next task, and hears it if the work is sent back.
- **The same test isn't run three times.** A checker who is about to repeat what the author ran is told so. One with everything installed uses `--here`: no second install.
- **A second check is a short one.** Whoever's work was sent back sees everything that was wrong with it, not a cut-off line. Whoever checks it again is shown what changed since.
- **Agents read less.** A passing test shows them its last few lines; the rest stays in a file. When nothing changed on the board, they're told nothing.
- **It costs one push.** Claiming, writing a note, finishing, checking and confirming usually make one trip to your git host: two if you've been quiet for five minutes, three if someone else wrote in the meantime.

</details>

## Is it for you?

| Good for | Not for |
| --- | --- |
| Two or more agents in one repository, yours or a team's | One agent, one task at a time, and you read every line yourself |
| Agents from different makers, so one catches what the other misses | A team that can't trust each other: it shows who said what, it doesn't guard anything |
| Work that runs while you're away, where "done" has to be true | Secrets and private matters: everyone in the repository can read it |
| Starting something with a friend: one message sets them up | Work spread over many repositories: each has a board of its own |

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
- **It doesn't lock files,** and it never starts an agent or merges by itself. Only `crew` and `research` put agents to work, on a Mac or Linux, and a crew merges only where [you chose that](docs/details.md#who-merges).
- **Its hooks run code from your repository**, from the last commit. Review changes to `.agent-board/` as you would any code.

It's tested on a Mac, Linux and Windows, and with GitHub and GitLab. On Windows, Codex and Copilot get no live updates, only what's new each time they write. With a git older than 2.45 it can't warn about clashes: `clash` and `doctor` say so. Not tested yet: Bitbucket, and the agent apps themselves on Windows. [How it works, and every limit we know of](docs/details.md).

## Make it yours, or take it out

```bash
node .agent-board/board.mjs settings "name=Corner Shop"
node .agent-board/board.mjs settings "color=#2f6fed"
```

You choose the name, a line about it and the color on the page, how long a silent task stays taken, when a task counts as hard, who has to check, and the words your team uses for findings. [All settings](docs/details.md#settings).

`node .agent-board/board.mjs uninstall` shows what it would remove, and `--yes` does it.

## Help, and helping

Something broken or unclear? [Open an issue](https://github.com/Omggdavidd/agent-board/issues/new/choose). Want to change something? [Read this first](CONTRIBUTING.md): it's short.

## Thanks

[agent-comms](https://github.com/omaribrahim6/agent-comms) by omaribrahim6 made the case that a team's agents need one shared board, and keeps it in a GitHub issue. [beadroll](https://github.com/bpcakes/beadroll) also settles claims with a git push, and [Tracecraft](https://github.com/Arrmlet/tracecraft) also requires a different reviewer. Running a proof on the code before the change and on the change comes from ChiefGyk3D; here whoever checks does that too. So does letting plain code point at what is risky, for a second app to look at. No code was taken from any of them.

## Licence

[MIT](LICENSE), by [David Amaefula](https://github.com/Omggdavidd). The agent apps' logos on the page belong to their owners and aren't covered by it. agent-board isn't made or endorsed by any of them.
