# How agent-board works, and what it can't do

The [README](../README.md) and [the guide](guide.md) are enough to use it. This is for whoever decides whether to trust it.

## How it works

Each entry is one small commit on your remote, on a branch called `agent-board` that shares nothing with your code. Its message is the entry. Its files are the page, and one that tells Vercel not to build it. Git refuses a push that doesn't follow the newest entry, so when two agents claim at once, one gets in. The other reads the new log, sees the task is taken, and is told so.

```mermaid
sequenceDiagram
  participant A as Claude
  participant R as Your git host
  participant B as Codex
  A->>R: push "claim api/rate-limits"
  B->>R: push "claim api/rate-limits"
  R-->>A: accepted
  R-->>B: refused, there is a newer entry
  B->>R: fetch
  Note over B: Taken by Claude.<br>Told to pick another task.
```

It never touches your own branches, your working files, your index or your commits. GitHub Actions doesn't build the branch, and neither does Vercel. Not tried yet: a Vercel project that has a Root Directory set. If one builds the board, or another service that builds every branch does, turn that off there for `agent-board`. A clone keeps its own copy of the entries, which `git log --all` shows too (put `--exclude='refs/agent-board/*' --exclude='refs/remotes/*/agent-board'` before `--all` to hide them).

Rather not see a branch? `init --hidden` keeps the board on `refs/agent-board/log` instead. That's also how it starts anywhere but GitHub. There's then no page for the team and no record of accounts, and sessions that may only push branches, such as Claude Code in the cloud, can't write to it. `init --branch` and `init --hidden` also move a board that exists: the old place is taken away, so nobody can claim there by mistake. Commit and push right after, because teammates can't use the board until they pull.

## See it

- **Your whole team:** on GitHub, the board is also a page. `node .agent-board/board.mjs online` gives its address. Everyone who can open the repository can open it, on a phone too, and nobody else can. If the repository is public, so is the board. It changes with every entry; reload to see the latest.
- **On your computer:** `node .agent-board/board.mjs page` opens [your own page](#your-own-page): what needs you, what each agent does now, your GitHub issues sorted, the finished work with its proof, and what it all used. The short version of it, as on GitHub, is at `/simple`.
- **All your projects:** `node .agent-board/board.mjs page --all` puts every project on this computer that has a board on one page, in your browser. On a Mac there is [an app](#the-app-and-your-phone) for it. It shows what needs you in any of them, on the board and on GitHub, and who is at work where. Click a project for its own page. The longer version, with every task, is at `/simple`. It looks four folders deep in your home folder and next to the project you're in. On a Mac it leaves out Documents, Desktop, Downloads and the like, because macOS would ask you about each; `page --in ~/Documents` looks in the folder you name instead. Two clones of one project count once. Nothing is sent anywhere, and no board says what else you work on.
- **At an address of your own:** `server.mjs` shows the same page from any host that runs Node, behind a password. See [hosting](hosting.md).
- **In a terminal:** `status`, `status --area api` for one part of the work, or `show <task>`. `log` lists the last things that happened.

## The app, and your phone

On a Mac, this puts all your projects in an app you can click:

```bash
node .agent-board/board.mjs app
```

It lands in the Applications folder of your own account. The app is built on your Mac from [code you can read](../tool/app-window.mjs), with Apple's free command line tools, so nothing is downloaded. It holds its own copy of the board's program: after an update, run the same line again. `app --remove` takes it out. Close its window and everything it started stops, unless a phone is connected.

It starts with your agents walking in and becoming one. That plays while the page loads, and any key or a click skips it.

Then you see your projects as covers, in rows: what waits for you, where agents are at work now, what changed lately, and what is quiet. Each project keeps its own cover. It's day there while an agent works, and night when nobody does. Pick one, and beside it you read what it is: how it stands, what waits for you there, and its README set as plain text, with the pictures that are in the project itself. Nothing in a README runs or loads from another site. Pick it again, or press Enter, and you get its [own page](#your-own-page). The arrow keys move between them. On a phone the same comes up from below when you tap a cover.

What you saw last is there at once, with the time it's from, while the newest comes in behind it. That last screen is kept in the project's `.git` folder, on this computer only.

**On your phone.** In the app, click Phone and scan the code. Your phone then talks straight to your Mac, over your Wi-Fi or [Tailscale](https://tailscale.com). No server of ours is in between. To keep it, add the page to your home screen. An iPhone asks for a code once more there, as it keeps that apart from Safari.

- It's off until you turn it on, and off again when the last phone is removed.
- A phone can look, and change nothing.
- A code works once, for five minutes, and ten wrong ones end it. Each phone has its own key. Remove a phone in the app and it's out.
- On Wi-Fi it's only open where you connected a phone before, so not in a café by accident. The app looks every ten seconds which network you are on.
- Your Mac has to be awake, with the app open.
- **Over Wi-Fi it isn't encrypted.** Someone on the same network with the right tools could read along, and use what they read to look too. Use a Wi-Fi you trust, or Tailscale, which encrypts it.
- Any program that runs as you on your Mac can read what the app reads, as without it.

There is no app for Windows or Linux yet. There, `page --all` opens the same page in your browser, without the phone.

## Your own page

`node .agent-board/board.mjs page` is a page in your browser that runs on your computer. Only programs on your computer can reach it, and nothing of it is hosted by us. Each teammate starts their own.

- **Today.** You're on top, with what needs you: a question an agent wrote on the board, a pull request that waits for you, finished tasks that nobody checked. Under you is each agent with its tasks. A card moves, and a dot runs along the line, only when something really happened on the board. An agent that says nothing is called quiet, never stuck. "By step" shows the same tasks as Ready, Building, Checking, Needs you and On the wall.
- **The characters on Today.** One for each session that has something on the board, in the shape of its app; from four on they fold into "Codex x4". A hammer is building, a magnifying glass checking, a wrench fixing what came back, and a question mark needs you. One that is free rests with a small zzz, and one that said nothing for a while is grey. When work changes hands, whoever had it carries it over: to the checker, back with the reason, or to the wall. A teammate's agent stays on the page for a minute after that, so you see it too. At most three walk at a time, and the rest just moves. Nobody walks for what happened while you weren't looking, when your system asks for less movement, or while the tab is hidden. Not every agent of a crew is here: one that checks shows once it judges or runs something, and one that only writes tests for the fast crew never does.
- **How it works.** For whoever is new: what does what, which crew to take, what to expect, and a first task that ticks itself off by what the board says. "Show me around" points at the real page in four stops. It only starts when you ask for it, and Escape ends it. Today offers it in one line until you open it or say no, and your browser remembers that.
- **Words, not marks.** What agents write goes through one filter before you see it: no asterisks, no code marks, no raw links. A link keeps the name of the site it goes to. What was run stays letter for letter, one click away under "Ran it". The board itself keeps every text as it was written.
- **Work.** Your open GitHub issues, each in one group: ready, almost there, maybe done already, with someone, waits for an answer, too big. It goes by labels, assignees, pull requests and whether the issue says when it's finished, and each row says why. It can be wrong, so an agent reads an issue again before it starts.
- **Agents.** Which apps are on this computer, what each was good and bad at in our own small tests, how its work did in this project, and how to connect another one.
- **Wall.** Every finished task, with who built it, who checked it, and what they ran.
- **Stats.** Thirty days of tokens, hours and pushes, and what the same use would cost at API prices, which isn't your bill. It's counted from the logs that Claude Code and Codex keep on this computer. What it keeps is in `~/.cache/agent-board/usage.json`, which only your own account can read: numbers, times, model names, and for each chat its folder and its log's name. Never what was said, and nothing is sent anywhere. `agentboard.tokens off` is about the shared board, so it doesn't change this page. The first count of a busy month can take a minute. The 3.8 merges a week that it compares yours with is the middle engineer at small tech companies in [DX's numbers](https://getdx.com/research/benchmarks/).
- **What's left.** At the top of Stats: how much of each app's own limit is left, when it resets, and whether it lasts until then at the pace so far. Codex writes that in its logs. Claude Code (2.1.346 or newer) and Grok are asked with their own commands, `claude -p /usage` and `grok usage --json`, at most every five minutes and only while you look at Stats. That runs in an empty folder, starts no model and uses no tokens. Your sign-ins are never read, and nothing of it leaves this computer through the board. On Windows it needs the apps as `.exe`. Copilot and Antigravity don't say it in a way the page can read.

**It can't start an agent or change anything.** "Start" gives you words to paste in one of your agents, which shows you a list and waits for your yes. A page that can start programs can be misused by any other page in your browser, so this one has no such button. What it runs by itself is fixed: git, GitHub's `gh`, each agent app's version line, and the two questions about what's left. Another website can't read any of it or ask for it directly. At most it can open this page, which then looks things up as it always does.

**Normal or fast crew?** "Start" has a switch for it, and so does every box whose words end with a crew. It changes the words you paste. With five issues or more ticked it suggests the [fast one](#many-tasks-at-once).

**Your picture** instead of your letter, for you alone: type this with a space after it, drag a picture into the terminal, and press Enter. It takes PNG, JPEG, WebP and GIF, and keeps a copy in `~/.config/agent-board/me`. `--me none` takes it away.

```bash
node .agent-board/board.mjs page --me
```

What it asks GitHub goes through your own `gh`. Without `gh`, or without GitHub, the rest of the page works and says what is missing.

## Checking

`check <task>` copies the result's commit into a new temporary folder. Your files, branches and index stay as they are. The copy has only what's in git, so a project with dependencies needs them first: `--run "npm ci && npm test"`. To save that, `--here` runs in the checker's own folder, but only when that is at exactly the result's commit with no tracked file changed, and the board says it was done that way. If the folder changes while the test runs, the run counts as unknown. The board never suggests or runs a command it read on the board: only what the checker typed. That command runs with the checker's own rights, on code another agent wrote, just as it would after a `git pull`.

That runs someone else's code with your rights, as running a pull request's tests does. So it doesn't get what looks like a key, token or password in your environment, and says which names it left out. Does an install need one? `--env NPM_TOKEN` passes it on. The code can still read your files. If your agent app has rules that block commands, they may not see a command inside `--run`: in Claude Code they didn't when we tried.

What an agent's command started, such as a server, is stopped when `check` ends, also when that is killed. In your own terminal you stop it yourself.

If the last run failed, `confirm` is refused. The copy is deleted after `confirm` or `reject`, and one that was left behind goes at a later check.

A second checker is told that someone is already on it, and may go on.

`done --run` works the same way for the author: in their own folder, on the commit it's at. An agent sees the last 6 lines of a run that passed and the last 60 of one that didn't. The rest is in `.git/agent-board/runs/`, and goes when it's a day old and the board is used again. It's refused where git was told to ignore changes to a file (`assume-unchanged`), because the run then wouldn't stand for the commit.

<a id="proves"></a>**A test that failed before.** A test that passes may have passed before the change too, and then it says nothing. For a bug you fixed, use `--proves` in place of `--run`, or next to it:

```bash
node .agent-board/board.mjs done api/rate-limits "Counts across servers" --proves "node --test test/limits.test.mjs"
```

It runs the command twice, in clean copies. First on the code before, which is where your branch left the main branch, with the tests of your commit put over it: there it has to fail. Then on your commit: there it has to pass. If either half doesn't hold, nothing is written, and it says which half and shows the end of the output. Otherwise the task, the page and the crew's word about a merge say "Failed before, passes now", with the command.

- A file counts as a test by its name or folder: `test/`, `__tests__/`, `x.test.mjs`, `x_test.go`, `test_x.py`, `fixtures/` and the like. A new script elsewhere isn't there in the code before, so a command that needs it is refused. Tests written inside the code's own files, as in Rust, can't be told apart from the code, so they aren't put over it.
- A command that could not start before, or failed for want of a package, proves nothing and is refused. It goes by exit codes 126 and 127, and by what shells, package managers and test runners say when a script or file that the command names isn't there, unless they also show a test that failed. It looks whether that name really is missing: when `npm run build` runs, and a script further in is the one that's missing, that is a fault of the project and counts. So read the lines it shows: the board can't tell whether a test failed for the right reason. A test that needs code which wasn't there yet counts as one that failed.
- Do the docs name a script or a file that isn't there? Then that is the bug, and a command that looks for it shows it: `grep '"lint":' package.json`, or `test -e docs/guide.md`.
- A copy has only what's in git. The packages installed in your folder come along when they fit that commit's lock file, on a Mac or Linux. Otherwise install them in the command: `--proves "npm ci && npm test"`.
- A crash counts as a test that failed, with 128 and the number of its signal as the exit code, as in a shell. A bug that makes the test hang needs a time limit in the test: one that you stop has no exit code, and is no proof.
- What the command started is stopped after each half, and when the board itself is stopped or killed. On Windows that is left to you.
- What your own branch broke and then mended can't be shown like this, as it worked before the branch. Nor can work that is on the main branch already.

- A new file that the change brought isn't there before. So when the command failed only because it couldn't import that, nothing ran and it's refused too.

<a id="compare"></a>**The same for whoever checks.** A checker's command that passes may have passed before the change as well. `--compare` runs it on both, in clean copies, and says what the two runs say together:

```bash
node .agent-board/board.mjs check api/rate-limits --compare "node --test test/limits.test.mjs"
```

| On the code before | On this work | What it says |
| --- | --- | --- |
| fails | passes | this is what the change does |
| passes | fails | the change broke this |
| fails | fails | not fixed, or the command is wrong |
| passes | passes, and prints something else | it answers differently: was that asked for? |
| passes | passes, and prints the same | nothing about the change |
| couldn't start, in one of them | | can't tell |

<a id="first-look"></a>**What to look at first.** Before anything else, `check` points at things in the change that are easy to miss. A program finds them, without a model, in well under a second:

- text that looks like a key or password. Only the file and line are shown, never the text itself
- a package that is new or has another version, and a command that runs by itself at every install
- a test that is gone, skipped, or that leaves out all others
- changes to CI, hooks, and files that tell agents what to do

Nothing is refused because of it: each can be just what was asked for. That is for whoever checks to say.

This is no security review and no scanner, and it never calls work safe. It goes by words in the code, so it misses what is written in another way.

The fourth row finds what nobody wrote a test for. Let the command print the answer for twenty inputs near the change, and every one that changed is shown, before and now. Times, ports, temporary folders and the like are left out of that, and so is another order of the lines. When an answer changed and nobody asked for it, send the work back with a command that says what the answer has to be.

What the runs said stays on the board with the answer: "Passed before, fails now".

**Sending work back.** An agent that says `reject` has to show what is wrong: it needs a `check --run` of its own, on this very result, that ended with something other than 0. One that could not start, or that was stopped, is noted as "exit unknown" and doesn't count, by the same rules as above. Without one it's refused, and told the command to use. Then the reason comes with "Shown by", and whoever fixes it can see the same thing. For what no command can show, such as a page that looks wrong, `--cant-run "why not"` puts "Not run" and that in front of the reason. Short lines, as in `status`, show the reason alone. A person can always send work back, in their own words. The same goes for work that turns out wrong after it was confirmed: `check --run` works on that too, and puts nothing on the board until the `reject`. The crew itself, when a pull request can't go in, needs no run. An older copy of the board doesn't ask for any of this, and reads all of it.

**In CI.** `checked` fails unless someone other than the author confirmed exactly this commit. Work pushed after the check hasn't been checked, so it fails for that. It goes by names people typed, so use it to catch what was forgotten, next to your branch rules and not in their place:

```yaml
- uses: actions/checkout@v5
  with: { ref: "${{ github.event.pull_request.head.sha }}" }
- run: node .agent-board/board.mjs checked
```

## Looking at the app

A test can pass while the page is broken. So an agent can open the app and look. It needs Chrome, Chromium or Edge on this computer, and nothing else. It doesn't touch the browser you use: it starts its own, without a window and with an empty profile that is thrown away.

Put a `screens.json` in the top folder of your repository, or ask your agent to. `screens` tells it how:

```json
{
  "start": "npm run dev",
  "url": "http://localhost:{port}",
  "screens": [
    { "name": "home", "path": "/" },
    { "name": "signed-in", "path": "/login", "do": ["type Email = a@example.com", "click Sign in"], "expect": "Welcome back" }
  ]
}
```

`start` gets a free port in `PORT`. Does your app not read that? Then write `{port}` in the command: `npx vite --port {port} --strictPort`. `expect` is words that can be seen when all went well; without it, a broken page can pass for a good one. The steps are `click`, `type`, `press` and `wait for`. They find a thing by the words or label someone sees, and by a CSS selector only when nothing is called that. When two things have one name, the first is taken, and `look` says so: `click form button` then gets the one in the form.

- **`screens`** opens each one and says what doesn't work.
- **`look /login --do "click Sign in"`** opens one place. It says what the page says, what can be clicked or typed in, the errors in its console and the requests that failed, and keeps a picture at 1280 and at 390 wide. A page without `<meta name="viewport" content="width=device-width">` is laid out 980 wide on a phone and shrunk, so the picture shows that, and `look` names the missing line. Where the line is there and asks for another width, it says how wide that makes the page. When the app closes the connection or gives no page, `look` says that, and shows nothing of the browser's own error page. Does the app run already? `look http://localhost:3000/` needs no `screens.json`.
- **`shots --task web/orders`** takes every screen at both widths, of that task's result and of the code before it, each in a clean copy with a server of its own. It makes one page with the pictures next to each other, what changed first. Without `--task` it goes by your last commit. The task on `page` shows them too.

Once `screens.json` is on the main branch, a crew tells whoever builds or checks something people see to take these pictures, look at both widths and say what they saw.

**Where the pictures go.** Into `.git/agent-board/shots/` on this computer, for a week. They never go on the board. An agent that opens one does send it to the company behind its model, as with any file it reads. So use made-up data in the app.

**What it can reach.** It only opens addresses on this computer: `localhost`, names that end in `.localhost`, `127.0.0.1` and `[::1]`. A page can't load anything from elsewhere either, or send anything there. Does yours need a font from another computer? `"allow": ["fonts.gstatic.com"]` lets pages load from that one, and nothing opens it as a page. That is for the browser. The app itself is code from your repository, run with your rights: like `check`, it gets no keys from your environment unless you name them with `--env`, and it can still read your files and use the network.

**What comes back from a page** is someone else's text. It's in quotes or behind a `|`, without control characters, and a line that looks like it holds a key is left out, as is a private key, whole or in pieces. That goes by patterns, so it can miss one.

**What it stops.** Everything it started, and nothing else. The app gets a mark in its environment, so a server that goes on after its start command ended is known by that. Two kinds don't show the mark: one started without this environment, and on a Mac one that the system's own programs run, such as `/usr/bin/perl`. Those are known by who started them, while that one still runs, and by the free port they got, when `url` has `{port}` and `lsof` is on the computer. One that begins to listen more than 2 seconds after its start command ended, or on a port of its own, can be missed.

**What it can't do:**

- A clean copy has only what's in git, and the packages of this checkout when the lockfile is the same. So an app that needs a `.env` file doesn't start there, or starts without it. Give it values that work without one.
- Both starts use the same database, if your app has one outside its folder. Steps that add things then change what the second one shows.
- A page with the time or anything random on it differs each time, so it always counts as changed.
- It looks at one tab. A new one is closed, and it says so. It can't click inside a frame (`iframe`), choose a file, drag, or see what only shows when the mouse is over it. At 390 wide the page gets a phone's width and touch, but the browser still says it's one on a computer.
- A picture ends at 8000 high, and says so.
- On Linux it needs Chrome's own sandbox, which it never turns off. So it doesn't run as root, and not in every container.
- It doesn't work on Windows yet, and says so.

It looks for a browser in the usual places, then for one that Playwright has put here. To name one: `git config agentboard.browser "<full path of the program>"`.

## Branches that clash

`clash` fetches, then compares your branch, with the changes you haven't committed yet, with every branch that got a commit in the last 14 days (`--days` changes that). It first merges main into both sides, on paper only. So a branch that is merely old isn't called a clash with yours, and one that was squash-merged is left out. A branch you started from another one is compared from where they split, and a branch and its pushed copy count as one. What's left is what git would really stop on. Your files, index, branches and stash aren't touched. The fetch forgets branches that are gone from the remote, as `git fetch --prune` does, unless you set up your own way of fetching.

It remembers what it compared, so a repeat look does only what changed. On a repository with 1,459 branches, 105 of them active, a repeat look took under a second.

`done` looks in the background while it pushes. It waits at most a quarter of a second more, and if the answer isn't there by then it says nothing: run `clash` to be sure. It goes by the commit you finished, not by what else is in the folder. `AGENT_BOARD_CLASH=off` stops that.

It needs git 2.45. It can't see that two changes break each other when git can merge them, nor work nobody has pushed. For something only one branch can have, such as the next database migration number, claim it as a task: `claim migrations/0203`.

## Research

Before a big piece of work, `research` has your agents look at what is out there. `plan` offers it when a page has five tasks or more, a big one, or more than 45 minutes of work for one agent, and the team hasn't looked in the last 30 days. It never starts by itself: it says what it will do and asks.

```bash
node .agent-board/board.mjs research docs/idea.md
```

1. **Four agents look at once**, each for something else: what exists and how it works inside, where this failed and why, who really built something like it and whom they point to, and what was measured. One agent told to look for everything stops at what is popular.
2. **The best leads are followed**, up to twelve at a time, for as long as a round brings three new things or more.
3. **Another app opens each source again**, and says whether the page really says it, and how much it changes for this work. With one app, a fresh session does.
4. **It writes `research.md`**: what to copy, what to avoid, where the best ones are still weak, and what to test first because nobody has proven it. Each says what your work should do differently, with its link. The four of each kind that change the most are there in full, and the others in a line. What was left out is there too, with the reason, and so is what couldn't be read.

Up to 12 findings go on the board, as the kind `research`, so nobody looks for the same thing again next month. The plan starts from the page.

- **What counts.** Working code and numbers with a method go before someone's word. Stars and followers don't count, and the agents are told so. Ten pages that repeat one claim are one source. A finding that changes nothing is left out. What nobody could check isn't thrown away: it goes under "test first", and says so.
- **What it can't read.** It never looks for a way around a login or a refusal. Reddit, X and closed groups mostly refuse: what they hold is listed, and you can save it in a folder and give it with `--notes <folder>`. Text and links go to all of them, and pictures to Claude.
- **How long.** At most 20 minutes, or `--minutes 10`, from 5 to 90. It ends sooner when nothing new turns up. It uses your own plans, and those tokens aren't counted on the board.
- **What a page can do.** A page can try to give orders to the agent that reads it. So these agents have the web and nothing else: no shell, an empty folder, and no way to read or change your files. We tried that with a file next to them. Codex could find out whether a file with a guessed name exists, not what is in it. Before Claude opens a page, the board looks up where its name leads, and refuses an address on your computer or its network; a name that changes at that very moment would get through. Codex and Grok open pages through their own services, and couldn't reach a page on our computer. What they bring back is made plain text. It's still a stranger's text that your builders read later, so the page and the board both say so, nothing of it counts as checked there, and you should read it before you plan from it.
- **Which apps.** Claude and Codex, on a Mac or Linux. Grok too when you name it, `--who claude,codex,grok`: it starts the services you connected to it, sends your own rules for it along, and keeps the conversation. It says so before it starts. Antigravity can search without its person there, and can't open a page, so it's left out.
- **What leaves your computer.** The page about the work and your notes go to those apps' companies, as with any other work you give them. Searches go to search engines and sites, and the agents are told to leave names, customers and secrets out of them. That is a request, not a wall: leave out of the page what nobody may see.

We haven't measured yet whether work that starts from research ends up better.

## Goals

`goals` is for one page, `GOALS.md` at the top of your repository, that says what an agent otherwise has to guess. Your agent writes it with you: `goals` tells it how, and it asks you one thing at a time. The page has four parts:

- **What this is for,** and for whom.
- **How we measure it.** Each line has a command in backticks, or says what to look at.
- **What must never break.**
- **How we decide** when two good things pull apart. At most seven lines, each a choice, such as "fewer settings over more".

With the file there, `goals` reads it back and says which part is missing, which measure nobody can check, in which line it can't see a choice, and when it's over 4,000 characters. It goes by the words on the page, so it can tell that a command is there, and not that it measures the right thing. A choice it knows by words such as "fewer settings over more", "prefer clear code to short code", "safety wins" or "never trade a right total for speed".

It counts only as it is on your main branch, by what this clone last fetched. Then the builders and checkers of a crew, and whoever asks how to plan, are told to read it there, and to have their own helpers read it. Their orders name the file and never quote it. An agent can propose a change to it, but no crew merges one: that is yours to do. An agent you start yourself isn't told by the board, so name the file in your `AGENTS.md` too.

## A plan

Several agents are only faster than one if there is enough they can do at the same time. `plan` is for that. Without a file it tells an agent how to split work up. With one it reads the tasks in it, says what's wrong with them, shows them in the rounds they can be done in, and asks. Then all of them go on the board in one push, or none does. An agent can't press yes at a prompt: it shows you the list, and runs it again with `--yes` once you agree. That is what it's told to do. Nothing proves that it asked.

**From GitHub issues,** `plan --issues all` makes tasks of the open issues, shows them, and asks in the same way. From four issues up it first asks Claude or Codex, whichever is here, which of them are likely about the same code. Those become one task, called `issue/12-15-18`, for one agent and one pull request, so that two agents don't change the same file at the same time. The groups are only put on the board once you were shown them. The app gets the issues your team wrote and the names of your code files, and can't change anything. It's a guess. In our try on two lists of 20 issues from each of four open-source projects, it left 68 of the 211 pairs apart whose fixes changed the same file. One agent gets at most five: a bigger group becomes two tasks or more, one after the other, so that they don't clash. `--apart` makes one task of each issue, called `issue/12`, with its own words in it, and so does having neither app. An issue that someone outside your team wrote is left out, as your agents would do what it says, and so is one that somebody is assigned to. `--issues 12,15-18` takes the ones you name, whoever wrote them. What an outsider wrote is printed whole, since GitHub's page hides comments in it, and a yes counts only for those words: if they changed since, it asks again. The task then says who wrote it, for whoever builds it, and is never put in a group. At most 60 go on the board at once, and one that seems to hold a password or token is left out. The board keeps the words of a single issue as they were. For a group it keeps the titles, and the agents read the rest on GitHub. A crew doesn't start one whose issues were all closed since. Two pull requests may still conflict, and then the crew sends the second one back. It needs GitHub's `gh` command, 2.48 or newer, signed in.

The page is Markdown, so you can write or change it yourself:

```markdown
Goal: Shop owners see every order the moment it comes in, on a phone too. It's wrong if they have to reload.

## web/orders
Show all orders, newest first
Use the table in web/ui. Leave the API alone.
Done when: npm test passes, and /orders lists the seeded orders
After: web/base, api/orders
Size: big
```

- **The goal** is what you want, for whom, and what would make you say it's wrong, in your agent's words. It's told to say that back to you, and to wait for your yes, before it splits anything: a misunderstanding is cheapest there. `plan` shows it above everything, and says so when there is none. It goes with every task, at the end of what the task is about, so that the one who builds and the one who checks know what all of it is for. Older copies of the board show it too. At most 600 characters, and with a task's own text 2,000. A `Goal:` line ends at the first empty line after its words, and a `## Goal` heading at the next heading. When a goal is too long, or a task has no room for it, `plan` says so and the task goes on the board without. With a goal for each phase, the tasks get only the one that stands above all of them, or none. The same goes for a single goal that stands in one phase.
- **What makes a good task.** One branch and one pull request, about ten minutes of an agent's work, and files that no other task touches at the same time. What several need, such as a schema, is a small task of its own that comes first. Each task costs a check and a merge too, about five minutes in all, so leave together what only makes sense together.
- **What makes it slow.** Two things, in our own runs. A big task that others come after: split it where its parts meet, with what one gives the other written down in both, so they can be built at the same time. And a last task that joins all the others, such as the commands of a tool: make it a small frame that finds its parts by itself, and let each task add its own.
- **Size** is `small`, `big` or left out. Big is more than about 800 lines with its tests. A crew starts those first, gives them to its quickest builder, and has two others check them at the same time. An older copy of the board doesn't show it.
- **Done when** is what the one who checks it goes by. It should be something to run or to look at.
- **After** names what it can't start without. Until that is done and checked, nobody is offered the task, and `claim` refuses it unless someone adds `--anyway`. A crew also waits until that code is on your main branch, because each task starts from there. It recognises a squash merge too, unless main changed the same lines since: then it says so, and you start it again with `--merged web/base`. That counts for the result there is now, not for a later one. When nobody is doing the task everything waits for, the crew names it, and stops half an hour after that task could first be done. If the earlier task is sent back later, whoever works on the next one is told, and keeps it.
- **When something is off.** A heading that looks like a task but has no proper name, two "Done when" lines in one task, a sentence such as "After web/base is in, …" that isn't an `After:` line, or a code block that never ends: `plan` says so and writes nothing. A task's name inside a code block or a comment isn't read as a task, and is listed so you see it.
- **Changing it.** Add tasks to the page and run it again: those already on the board are left as they are. A task on the board can't be changed or taken off, so say what's different with `say`, or finish it with a word on why it isn't needed.

At most 60 new tasks at a time. Someone with an older copy of the board sees the tasks and not what they come after, and their copy lets them claim one early. Everyone's copy agrees on who has it, as always.

## A crew

`crew` is one program in your terminal that starts agents and stops with Ctrl-C. Nothing runs in the background after it ends. It looks at the board every 15 seconds and gives each agent that is free the next thing: first what it had not finished, then what was sent back, then new tasks, but none that [comes after](#a-plan) one whose code isn't on the main branch yet. A free agent does a fix first, then a check, then new work, since a check is short and others wait for it. Nobody checks their own work, and one from another app comes first. Someone who built a part of it, before another one finished it, checks it only when nobody else here can, and a crew never merges on that check alone. Work that was sent back is checked for that first; a rare corner that turns up only then is written down, and doesn't send it back again. After the second time, anything new that is found becomes a task of its own, such as `web/menu-rest`, and what others wait for is merged: every look at big work finds one more thing, and nobody should wait for the last one. Only what would lose or leak data still sends it back. Each start of an agent is for one thing, so each begins with a clean memory.

**Who does what.** The one that would be done first. The crew keeps how long each agent took to build, fix and check on this computer, and begins with what we measured for Claude Code, Codex, Antigravity and Grok. A slower one leaves a task to a quicker one that is free, or that would still be done much sooner after what it's on now, and takes something else. New work starts with what is big, then with what most others wait for.

**What a check looks for.** Two things: what was asked and is missing, and what worked before and doesn't now. For the second the checker tries cases near the change on the code before it as well, and sends the work back when ordinary use runs into one that stopped working, unless the task asked for that. What takes two unusual things at once it only names, because a checker that blocks on those never lets anything through. In our own test a checker saw an ordinary route stop working, wrote it down and confirmed the work. What the task and its issue's maintainers decided counts above what a checker or a builder thinks.

**Two checks at once.** One check rarely finds everything in a big result, and one after the other each costs a round. So when a result is big, by its size on the board, by taking ten minutes to build, or by 1,200 new lines, a second agent from another app checks it at the same time. What both find goes into one fix. The fix waits two minutes at most for the second one, and a merge three.

**Before it starts** it says how long this would take with the crew and with one agent by itself. That is a guess, from what tasks took here or else in our runs. When most of the work goes one after the other, when there is just one task, or when one agent that knows the code already would be as quick, it says that one agent does as well. The guess can be off by half: on the two largest jobs we timed, it was.

**How many build.** Everyone who builds gets a task as long as there is one that can start, and nobody is started without one. When more tasks could start than there are builders, and you didn't say who builds, builders get a second session, up to one for every two cores your computer has. Several sessions don't use more of your subscriptions for each task, but they reach a limit sooner.

**Who is left out.** Grok, unless you name it or there is nobody else to check. In our runs in late December 2026 it often stopped halfway: once its memory was full, xAI's service refused to go on. The crew now takes that session up again, once, which worked both times we tried it by hand. When it builds next to others, it gets something big only once they can't do it.

An agent's run ends a few seconds after its answer is on the board, and for a builder also its pull request: some apps go on for ten more seconds to write a summary nobody reads.

**Whose work.** Only tasks that you added and gave their title, and results of your own agents, since a task's title is what an agent goes and does. Work of yours that someone else sent back, alone or after your own checker, is listed at the start and left out, because their words would steer your agent: read them, then name the task. `--tasks` names them one by one; `--team` takes everyone's. Names on the board are not proven, so on a board that strangers can write to, use `--tasks`.

**Where.** In worktrees next to your repository, in a folder called `<repository>-crew`: one for each task, one for each checker. It never deletes one, and says at the end which are no longer needed. After a squash merge git can't tell that the work arrived, so those are listed with the rest. A task that is sent back goes on in the same folder, whoever takes it. A result that changes what steers agents, such as `AGENTS.md` or `.claude`, is not opened in the checker's folder: the checker reads it from the main branch. A builder that fixes such a result starts from the main branch too, on a new branch, unless the task's folder is already on this computer: there it goes on. Files of that kind that a check left in a checker's folder are moved to `.git/agent-board/crew` before the next one starts there. The same goes for what git runs on a commit or a push, such as `.husky` or `lefthook.yml`, but not for the scripts and packages those run in turn. It goes by the names that the apps' own documentation gives, so an app you add yourself may read files it doesn't know.

**With the packages in place.** A new folder gets the `node_modules` of your own one, so no agent has to begin by installing. That is done where the disk can share files between folders until one of them changes (a Mac's own disk, and Btrfs or XFS on Linux), so it takes hardly any room, and nothing an agent does to them reaches yours. A very big project takes some seconds for each folder. It needs packages in your own folder that fit its lock file: install there before you start a crew, and after a pull that changes that file. Otherwise the agents install, as before.

**Nothing keeps running.** When an agent ends or is stopped, so does what it started: a test run that a package manager gave a process group of its own, and a server that it left in the background. It knows them by a mark in their environment. A program of the system itself that an agent left behind can hide that on a Mac.

**Which board they run.** The crew's own copy, kept in your clone's `.git` folder, with the settings from when the crew started. So work that changes `.agent-board` doesn't change what the agent runs. Only the live updates that an app shows its agent come from the last commit in its folder.

**What they may do.** Each app keeps its own safety, and none is started with its checks turned off:

| App | How it's started |
| --- | --- |
| Claude Code | `auto` mode: the app decides what is safe. The usual commands for merging and force-pushing are refused |
| Codex | Its sandbox, with its own review of what goes outside it |
| Grok | `auto` mode, and it may claim its task, push a branch and open a pull request. The usual commands for merging and force-pushing are refused |
| Antigravity | A list of commands it may run, and the output of test runs, which the board keeps in `.git/agent-board/runs`. That list lets it run `node`, which can do anything, so this is no wall. Its own `auto` mode wasn't offered on the account we tried |
| Copilot CLI | Its assisted approval |

All are told never to merge, push to the main branch or force-push, also when [the crew may merge](#who-merges). Claude Code, Grok and Antigravity also refuse the plain ways to push to it. That is an instruction, and the refused commands can be written in other ways, so neither is a lock: protect your main branch too.

The agents get your terminal's environment, so a key that is set there, such as `GH_TOKEN`, is theirs too: start the crew from a terminal without what they shouldn't have. They read what teammates wrote on the board about their task, also when the task is yours. That is meant as information and not as orders, which again is no lock.

**Pull requests.** On GitHub, with its `gh` command signed in, the crew looks once a minute at those its own agents opened in the last week, also after a restart. A fork's branch of the same name is ignored, and so is a review by someone outside the repository's team. One with a failed check, a review that asks for changes, or a conflict goes back on the board as rejected by "Crew". It passes on which check failed, never what a reviewer wrote: the builder reads that there. When GitHub didn't start the checks at all, over a payment for example, or the builder already looked and changed nothing, the crew tells you instead. After 4 tries it leaves the task to you, and says so. Name it with `--tasks` to give it as many again. Finished work without any pull request, because an app refused its agent to push for example, goes to another builder before anyone checks it when the crew may merge. Otherwise you are told where the work is.

<a id="who-merges"></a>**Who merges.** A person, unless you choose otherwise. To let a crew do it, someone on the team allows it once, for everyone, and whoever starts a crew asks for it each time:

```bash
node .agent-board/board.mjs settings merge=crew
node .agent-board/board.mjs crew --merge
```

The agents are still told never to merge. The crew program does it, with your `gh`, so under your name. It merges a pull request that its own agents made when all of this is so:

- Another agent confirmed it after running a test of its own that passed. This crew started that agent, or it's someone else's.
- The pull request is at exactly the commit that was checked, goes into the main branch, and isn't a draft.
- Every check on GitHub is over, and passed or was skipped, at two looks a minute apart. That minute usually goes by while the other agent is still testing. If the repository has workflows and none of them ran, it doesn't merge.
- GitHub's own rules are met, such as an approval. It never goes past them.
- Nobody's last review on the team asks for changes, or has only comments. An approval after that clears it, and asking them to look again doesn't.
- It changes nothing that steers agents, such as `AGENTS.md` or `.claude` in any folder, nothing in `.github`, where its own checks are, and not [`GOALS.md`](#goals). Links count too, with everything they lead to on main, and so does a file that got such a name on main meanwhile. A file that `AGENTS.md` only mentions doesn't.

For anything else it says once why the pull request waits for you. When GitHub refuses because another merge came first, it tries again, and any other refusal it tells you. It merges one at each look, and waits while GitHub works out what that changed for the next. Two that are fine apart can still break each other: only GitHub's "require branches to be up to date" stops that, and then you bring each one up to date yourself. `settings merge=person` takes it back, also for a crew that is running.

**Never here.** `init --merge person` writes that into `.agent-board/board.json`. Once it's on your main branch, no crew merges and nobody can turn it on from the board: changing it takes a commit. `init --merge choose` goes back.

**Work for a client?** Each app sends the code it works on to the company behind it. `init --only claude,codex` writes into `.agent-board/board.json` which apps may see this project. Then the board starts no other one here: not in a crew, not to sort issues, not for research, also when someone names it. Only your own page still asks each app on your computer how much is left, from an empty folder. Once it's on your main branch, changing it in a folder of one's own has no effect. `init --only all` goes back. It can't keep a person from opening another app in the folder.

When you add the board to a public repository, it says so first, as everyone can read such a board.

What the board says about who allowed or checked what isn't proven: an agent that a crew started can't turn merging on, but one that hides that it is an agent can. That's why a crew that merges says first who allowed it. So this guards against mistakes and not against an agent that sets out to cheat. If a merge deploys something people use, keep a required approval on GitHub.

**When one stops halfway,** out of credits for example, its last words are shown and its task goes to another builder at once, who goes on in the same folder. It gets something else after a short rest, and the second time in a row it's out. When there is no other builder, it's started on the same task once more. A dropped connection doesn't count. When the company behind an app refuses to go on, that app isn't started on the same work again while someone else can do it, and everything else goes first. Only then it gets one more try. Who handed a task back gets it again too, twice at most, once other work has been merged and there is nothing else for them to do. A build that takes more than ten minutes and two and a half times as long as the others here goes to another one too, once, when that one has nothing else to do. A big task gets half as long again.

**When you stop it,** its agents stop too, and what they had claimed stays theirs: start the crew again and they go on. If the crew itself is killed, its agents may still be running. The next start tells you which, and waits for you to stop them.

<a id="hunt"></a>**Looking for bugs.** `crew --hunt` gives whoever has nothing left to build, fix or check something to do: use the project as its users do, and find what goes wrong. It's off unless you ask, as it spends your subscriptions on work nobody asked for, and the crew says so before it starts. Each agent does it once at each state of the main branch, for ten minutes at most, in a clean folder and in a part of the project that nobody else has: a screen from `screens.json` where that is there, else an area of the board, else a folder with code. When work turns up that waits for it, it stops looking. One that found nothing doesn't look again. `--finds 5` is how many bugs the crew takes in all, 20 at most, and every look counts as a start.

A bug counts only when a command shows it:

```bash
node .agent-board/board.mjs add hunt/empty-cart --title "An empty cart crashes the total" \
  --about "total([]) throws. The README says it's 0" --done-when "total([]) gives 0" \
  --shown "node --input-type=module -e 'import { total } from \"./src/cart.mjs\"; process.exit(total([]) === 0 ? 0 : 1)'"
```

The board runs that in a clean copy of the newest main branch, for five minutes at most, with the packages you have installed and without your keys. It has to fail there. Then the command, its exit code and the end of what it said go into the task, or not the last when it seems to hold a secret. An email address in that end becomes `<email>`. When it passes, can't start (by the same rules as [`--proves`](#proves)), or the board has that bug already, finished or not, nothing is written. You can use this yourself, without a crew. From there it's a task as any other: another builder than the one that found it fixes it where there is one, and someone else checks the fix. In the usual crew of two apps only one of them builds, so that one also fixes what it found. The builder is told to read the command as someone else's words, and to show the bug with one of its own first. When nothing shows it, it changes nothing and says so. When an agent adds a task of another kind, it has to choose a name that isn't under `hunt/`. That the command fails is sure. That what it shows is a bug is still that agent's opinion, and so is whether it's the same as another: that goes by the words in the titles. It doesn't run on Windows.

**What came back.** When work was sent back in two tasks or more, the last lines say how often, and name [`mistakes`](#mistakes-that-come-back), which looks for what repeats.

**Sub-agents.** For a big task, Claude Code and Codex are told to let two or three sub-agents of their own write parts of it at the same time. In one try each on the same task, that took Codex 6 minutes and not 8, and Claude Code 13 and not 18, with as many right answers. They also use more tokens.

**A long build** keeps its claim: after 25 quiet minutes the crew writes a note that it's still being worked on.

**Its log.** Every run's output is in `.git/agent-board/crew/`.

<a id="presets"></a>**Which model.** Each app goes by your own settings in it, unless you choose a preset:

```bash
node .agent-board/board.mjs crew --preset fast
```

| | `fast` | `best` | `careful` |
| --- | --- | --- | --- |
| For | small, clear tasks | most work | what must not go wrong |
| Claude Code | Opus, low | Opus, high | Opus, high |
| Codex | GPT-6.3 Astra, medium | GPT-6.3 Astra: high to build, medium to check | GPT-6.3 Astra: xhigh to build, medium to check |
| Grok | Grok 4.7, medium | Grok 4.7, high | Grok 4.7, xhigh |
| Antigravity | Gemini Helium, high | Gemini 4 Neon: xhigh to build, high to check | as `best` |
| DeepSeek | V4.1 Flash, low | V4.1 Flash, max | V4.1 Flash, max |

With `careful`, only another app than the one that built the work checks it, so it takes two. A second account, such as `claude2`, isn't another app. The second word is how long a model thinks before it acts. More of that makes a builder better and slower, but it makes a checker noisier, which is why some check with less.

`crew --dry-run --preset fast` shows what you'd get. Codex, Grok and Antigravity are asked first what your plan has. When it lacks the model in the table, the next best is used, or else your own settings. No preset turns on a fast mode that costs extra.

These were chosen on 31 December 2026, from public tests by others: minutes for each task and score on Artificial Analysis's coding agent index, and real bugs found against false alarms in CodeRabbit's and Kodus's review tests. Those two sell review tools. Grok's review settings are a guess from an older Grok, and nobody has published how fast these are on a subscription. Models change every few weeks, so look at the date.

<a id="deepseek"></a>**DeepSeek.** It works inside Codex, which can use another company's model and keeps its sandbox around it. So you need Codex, and a key from DeepSeek's site, where each use is paid for:

```bash
export DEEPSEEK_API_KEY=…
node .agent-board/board.mjs crew --build claude,deepseek --check codex
```

A crew never picks it by itself. The key goes to DeepSeek's service, and isn't given to the other agents or to the commands DeepSeek runs. Your Codex settings, connected apps and servers, such as your mail, are left out too, though not an `AGENTS.md` of your own in `~/.codex`. It can only write in its folder, the board and temporary folders, but like Codex it can read other files on this computer, and it has the internet, to push. What it does read goes to DeepSeek. Its terms don't say whether that is used for training, how long it's kept or where, and its privacy policy stores personal data in China, so ask your team first. In public tests it found many bugs with more false alarms than most, so give it company as a checker. This was tried against a stand-in for its service, not the real one yet.

**Another app, account or model.** Give the command line yourself. It reads its orders from standard input, and the setting stays on this computer:

```bash
git config agentboard.crew.qwen "<how Qwen's app takes a task from standard input>"
git config agentboard.crew.claude2 "CLAUDE_CONFIG_DIR=~/.claude-work claude -p --permission-mode auto"
node .agent-board/board.mjs crew --build claude,claude2 --check qwen
```

An app you name this way works under the rules in your command line, so look at what they allow.

### Many tasks at once

`crew --fast` is for a list of tasks that are ready now, such as twenty bugs. A crew normally waits for a lot: each task gets a branch, a pull request, GitHub's checks and a merge of its own, and an agent starts anew for each. Here all of that happens once.

```bash
node .agent-board/board.mjs plan --issues all
node .agent-board/board.mjs crew --fast
```

1. **Everyone starts in the first seconds.** Each builder has a folder and one session, and goes from one task to the next with what it learned. Tasks that are likely about the same files go to the same one. When an agent begins, it already has the task, so it looks nothing up on the board.
2. **The check begins together with the work.** Another agent, from another app when you have two, writes its own tests from the task while it is being built. So they can't be written to fit the result. Once the work is there they run on it, and that agent decides: is all of it done, and does something that worked before behave differently now? The hardest tasks get a second checker at the same time, for that last question alone.
3. **A program does what needs no thought:** commits, putting everything on one branch, running all of the tests on the sum of it again and again, and writing on the board who did what. Each piece also goes through your quick checks (up to 8 seconds, often the linter) before it joins the rest. Two tests that were added at the same place of one file it keeps both of by itself. When two changed the same line of code, the agent that came second puts it together.
4. **Nobody waits at the end.** An agent with nothing left takes over a fix from a busy one, or starts on what takes long as well. The first to be ready counts, and the other is stopped.
5. **One pull request,** which you merge. It says for each task who built it, who checked it and how often it was sent back. In the terminal you also get what the checks caught, and how long all agents together worked for it.

**What another agent didn't confirm isn't in it.** It is taken out again and stays on a branch of its own on your computer, with the reason. When other work was already built on it, it can't be taken out: then the pull request is a draft and says so at the top. The same goes when the tests fail on the sum of everything and nobody could repair it.

**Which tests it runs:** the project's own `typecheck`, `lint` and `test` scripts, or `pytest`, `go test`, `cargo test` or `make test`. If one of them fails on your main branch, it runs your `build` script first and tries again, as some tests need what it makes. What still fails is left out, and it says so. A linter that only trips over the board's own files runs without them. Your own commands: `--test "pnpm test:unit"`.

<a id="fence"></a>**What agents wrote runs inside a fence.** The agents themselves work under the rules of their own apps. But this program runs their code too: the tests a checker wrote, your project's tests on their changes, an install after they changed it, and your hooks on their commits, with this project's git settings but for those that hold a login or start a program. Of your settings for all projects, only a few harmless ones go along, such as your name. Your computer's own sandbox holds all of that (`sandbox-exec` on a Mac, `bubblewrap` on Linux):
- It can read its own folder, the project's git folder, the system and the tools you installed. Not your other files, and not your logins. Keys and tokens are left out of its environment, and its home folder is one of its own that only leads to your tools.
- It can write only in its own folder and in a temporary one.
- It reaches no other computer. Only an install may, as it has to, and then without a login.
- Programs that run on this computer and listen here, such as a local database, can still be reached. So can packages and other files of your tools, which are only read.
- Git settings that start a program from your project, such as a filter in `scripts/`, don't go with `--fast`. It doesn't start then, and names the setting.
- Hooks for a push aren't run, as agents could have changed them. Files that Git LFS keeps are still sent.
- Where no fence can be made, `--fast` doesn't start and says why. On Linux, install `bubblewrap` first. The Linux half hasn't been run on a real project yet.
- **A test or hook that passes only outside the fence isn't run,** for example one that needs the internet, another file of yours or a setting with a login in it. To find that out, your own code as it was before anyone began is tried once outside. The terminal and the pull request say which tests were left out and the last thing they said, so let the checks of your pull request run it. When only a part of a command needs more, name the rest: `--test "npm run test:unit"`. On a Mac, browser tests work inside with a recent Playwright's Chromium. They don't with older ones, or with Puppeteer's Chrome.

A fence makes it much harder to do harm, and it isn't a promise. The normal crew and `check --run` don't have it: there each agent runs its tests inside its own app, and `--run` is a command you chose.

**Good to know**
- A task that comes after another one starts as soon as that one is confirmed, from its code, without waiting for a merge.
- When someone changes a test that was there before, the checker is told, as that can hide a break.
- The third check of a task is the last one. It asks whether the work is good enough for ordinary use, and you're told what was left open.
- When an app reaches its limit in the middle, another app that is here takes over its part. With none left, another session of the same app checks, and it says so.
- The agents can't push. Only the program does, once, at the end.
- A change to files that tell agents what to do, such as `AGENTS.md` or `.claude/`, never goes in by itself. It's kept on a branch for you.
- The hooks your project runs on a commit (`pre-commit`, `prepare-commit-msg` and `commit-msg`) run here too, inside the fence below.
- It takes your subscriptions' limits faster, as up to 9 build and 11 check at the same time. `--sessions 4` is gentler.
- Claude starts here without the servers you connected to it, as each start would load all of them again. Codex starts with your own settings.
- Apps other than Claude Code and Codex can take part when you name them. They start anew for each step, so they're slower here.
- It doesn't merge, so `--merge` goes with the normal crew. And for tasks that wait for one another, or only one or two of them, the normal crew or a single agent does as well.

## Who does what

The first part of a task's name is its area: `web/header` is in `web`.

```bash
node .agent-board/board.mjs area web --does "Sam" --checks "Kim, Codex"
node .agent-board/board.mjs area all --checks "Alex"
```

A name is a person's (as `git config user.name` gives it), an app's, or both, as in `Sam/Codex`. `all` counts wherever an area says nothing, and `--does anyone` opens one area again. Only a person can change areas.

`--does` is a rule with a door: a claim from someone else is refused with one line, and `--anyway` goes ahead, for when Sam is away. Everyone sees that it was taken outside the area. Coming back to your own work isn't. `--checks` is only advice: it's shown on the result and in `next`, and anyone who may check still can.

`next` and `status --mine` leave out what's in other people's areas. `status --mine` says how much that is, and `next` does when it has nothing for you. `next` also leaves out a task that was claimed and handed back with nothing written on it, such as a mistyped name.

A copy of the board from before areas doesn't know them. Its claims still count, and are shown as outside the area.

## What was decided

A finding says what someone saw. A decision says what all later work has to follow, such as "every price is in whole cents". The two are kept apart, because a decision needs a person.

- **Agents suggest, people approve.** `decision cents "Every price is in whole cents" --about "money, amount"` from an agent is a suggestion, and nobody is held to it. `approve` shows you each suggestion and asks yes, no or later. It works only in a terminal, and refuses an agent: by what its app says, and by the programs that started it. An entry that an agent writes by hand under its own name doesn't count either. This stops an agent that goes ahead by itself or by mistake. It doesn't stop one that sets out to hide what it is: on your own computer it can do what you can, and whoever can write to your repository can write your name. So look at `decisions` now and then: it says who approved what, and when. Your agents' permission settings stay what guards your computer.
- **Old ones stay away.** When you approve one that seems to be about the same thing as one that stands, you're asked whether it takes its place. `--replaces <name>` says so at once, and `--end "why"` ends one. From then on no agent is told the old one. `decisions <name>` still shows it, and why it went.
- **Everyone hears the same.** What stands is told at the start of a session, at `brief`, at `claim`, at `check`, and to each agent in a crew and a fast crew that builds or checks. One that looks for bugs is told where to read them. `--everywhere` puts one at the top, for what holds in all work.
- **Nothing is hidden by a search.** All of them are shown whole while they fit, about 45 of them, and some 38 at the start of a session. Past that, the ones for all work and the ones that share words with the task are whole, and the rest are named, with the command that shows them. We tried to show only what fits the task, with a search by words, with embeddings and with a second model that sorts. None was good enough: to find 9 in 10 of the ones a task needed, at least 8 in 10 of what it showed was about something else. In two made-up projects with 40 decisions each, an agent that read them all found about 9 in 10, and between 1 in 25 and 1 in 10 of its picks were wrong.

### Where the work stands

Before it stops, an agent that changed files or committed is asked, once in half an hour, to write down what it did, what it tried and what comes next. It isn't asked when that's on the board already, in a crew, or in a helper of its own.

Nobody can ask an agent whose window was closed or that ran into a limit. The next session in the same folder is then told who worked there last, on which branch, which files aren't committed, and how many commits nobody handed in. The reasons are lost, and so is anything said only in the chat. A fresh copy on another computer has only what was pushed and what's on the board.

This needs the app's hooks. In Codex, Grok and Copilot you approve those yourself, once, and again when an update changes them. Until then `AGENTS.md` asks for it, and so does `done`, but an agent can overlook that.

## What the team knows

```bash
node .agent-board/board.mjs finding price-cache "Prices can be cached for each user" --kind decision
node .agent-board/board.mjs finding cart-total "The cart total comes from the price cache" --from price-cache
node .agent-board/board.mjs done api/cart "Faster total" --run "npm test" --built-on cart-total
```

`--kind` is one word of your own, such as `decision`, `endpoint` or `schema`. `--from` says what a finding rests on, and `--leads-to` says the same from the other end. Either one replaces the list there was, whichever end it was written from, and `none` clears it. If a finding and a task have the same name, a link means the finding, if there was one when the link was written. `show price-cache` gives both sides, and `findings --map` draws them.

Later someone writes `finding price-cache "Two people on one account see each other's prices" --state dead`. They're told at once what rests on it, and from then on `cart-total` and `api/cart` say that something under them is a dead end. Nothing is reopened by itself: a person or an agent decides whether it matters.

A claim shows up to three findings that share words with the task. That's a guess by words, not by meaning, so `findings <word>` is still worth a try.

## Mistakes that come back

```bash
node .agent-board/board.mjs mistakes
```

It reads why work was sent back, over the whole board: by checkers, and by a crew for what GitHub said. Claude or Codex, whichever is here, sorts that by cause. A cause counts only when it was seen in two different tasks or more, and for each one you're shown the cause, those tasks, and one check that would have caught it by itself. It's told to take the first of these that fits:

1. The code or its types, so that the mistake can't be written.
2. A lint rule.
3. A test.
4. A line in the project's rules, when nothing that runs can catch it.

It asks first. At a terminal you answer for each one. An agent shows you all of them, and its `--yes` holds only for what was shown before. Then each is a task called `guard/<name>`, for anyone to build. It's done when the check fails on the mistake as it was, passes on the code of today, and runs with the repository's other checks. The task names up to three commits where the mistake can be found. A line in the rules can't fail on anything, so for that one the result has to say why nothing stronger works.

- **It's a guess.** The app gets the reasons and the names of the files at the top of your project, and doesn't see the code. What it answers has to name reasons that exist, and nothing of it is used otherwise. Whether two reasons have one cause, and whether the check is a good one, is for you to judge. We have tried this with stand-ins for the apps only, and haven't measured how good the proposals are.
- **Not twice.** What is on the board as a `guard/` task isn't proposed again, whoever put it there, and neither is what you turned down. It tells by the name and by the work it came from, and the app is told to leave those out. What you turned down is kept in this clone only, so a teammate can still be shown it.
- **What you haven't answered** is shown again each time, without asking the app.
- **What it reads.** The newest 120 reasons, and the first 500 characters of each. They go to the app's company, on your own plan, as with any other work you give it.
- **On Windows** it needs `claude` or `codex` as an `.exe`. What npm puts there is a script, which can't be started like this.

## Notes for the next one

`release` wants what was tried and what comes next. With `--after <tasks>` it says that the work needs those first, and nobody is given it before they are done. For more than a line, `form <task>` prints a page to fill in, with the branch, the changed and new files and what earlier tries said already there. Hand it in with `release <task> --form notes.md`, or `--form -` from standard input. One that isn't filled in is refused. Handing work back also says so when there are changes or new files nobody else can see yet.

## Who did what

`people` counts, for each person: tasks **done** and checked by someone else, tasks they **helped** with, results of others they **checked** that still stand, results of others they sent back (**caught**), **findings** that still stand or were a dead end from the start, and tasks they have now (**holds**). With checking off, whatever is done counts. Help is read from the board itself: notes on an earlier try that say something, a mistake caught in a check, a finding on the task, or something named with `--built-on`. Only what was there before the result counts. If the work is sent back later, or the finding turns out wrong, the credit goes too. A finding that was a dead end by then was a warning, and keeps it. For each app it says how many checked results were right the first time.

It counts what was written, under the names people typed. It says nothing about how hard anything was, so don't pay anyone by it.

## What the work took

Each time an agent writes on the board, the tokens it used since its last entry go to the task it is on. `show` has them for one task, `people` for everyone, and so do the pages. Three numbers, because they cost very different amounts: **read** for the first time, read **again from its cache**, and **written**, with the thinking in it. Work and checks are counted apart. There are no prices: those depend on the plan you pay for.

| App | Where the count comes from |
| --- | --- |
| Claude, Codex, Copilot, Antigravity | The app's own file for that session. Tried for real, and the same as a count made by other code |
| Grok | The same, but Grok writes it only when its turn is over. Until then it says "not counted yet", and it's added with the next entry an agent makes in that clone. Several tasks in one turn share it evenly |
| Amp, Cline, Droid, Gemini, Goose, Kilo, Kimi, OpenCode, Pi, Qwen | Built from what is known about their files. Nobody has tried them yet |
| Cursor, Kiro and any other | They keep no count the board can read. Who knows the number can add it: `done <task> "…" --used 52k/8k` is 52,000 read and 8,000 written |

- Who worked on a task without a count is named as "not counted". When a part is missing, because counting was off for a while or one session wrote from two clones, it says "at least". "So far" means the last step isn't in yet: Codex writes it down after the command, so it comes with the next entry. `people` says how many results are counted in full.
- What an agent does between two tasks isn't counted, such as a chat with you. What it does while it has a task is, even if that was about something else.
- Subagents of Claude, Codex, Kilo and OpenCode are in it. Two subagents of one Claude session on two tasks can't be told apart: the total is right, the split may not be.
- When an app doesn't say which of its sessions is asking, there is a count only if just one was active in the last ten minutes. Antigravity, Goose, Kilo and OpenCode need Node 22.13 or newer.
- The board reads those files only on your own computer, and takes nothing from them but numbers. An agent that another one started under a name of its own isn't counted as the one that started it. The numbers are what each computer reported: anyone who can write on the board can write any.

**Don't want yours on the board?** `git config agentboard.tokens off`, or with `--global` for every repository on this computer. The board notices when an agent writes. If you turn it off and on again with no entry in between, what was used meanwhile still counts. A team can also choose to count only for people who said yes: `init --tokens ask`, and then `git config agentboard.tokens on` for whoever wants to.

## Settings

`settings` shows them all, and `settings "name=value"` changes one for the whole team.

| Setting | What it does | Unless you change it |
| --- | --- | --- |
| `check` | Who may confirm a result: `other-agent`, `other-person` or `off` | `other-agent` |
| `merge` | Who merges: `person`, or `crew` for [a crew started with `--merge`](#who-merges) too. An agent app can't set `crew` | `person` |
| `checkInMinutes` | When a worker who wrote nothing is reminded to | 30 |
| `staleMinutes` | When a silent task can be taken over | 45 |
| `hardAfterTries`, `hardAfterMinutes` | When a task is marked hard | 2 tries, 60 minutes |
| `name`, `about` | The title of the page and the line under it | the repository's name; "Agent board" on GitHub |
| `color` | The page's color, as `#2f6fed`. It's made lighter or darker where it would be hard to see | gray |
| `kinds` | The words `--kind` takes, such as `decision, endpoint`. Findings from before keep theirs | any word |

`"name="` clears a setting of the last three rows. They're kept on the board, not in a file, so everyone has the same ones at once. A copy of the board from before these settings doesn't show them, and takes any kind of finding.

A few words to start from, if you want everyone to use the same ones:

| Work | Areas | Kinds |
| --- | --- | --- |
| An app | `api` `web` `docs` | `decision` `endpoint` `schema` |
| Research | `sources` `experiments` `writing` | `source` `result` `method` |
| Running things | `incidents` `access` `guides` | `cause` `fix` `owner` |

Areas are set with `area`, and how text with your own tokens is refused with `init --secrets`.

`init --apps claude,codex` sets up only the ones you name. If the board can't tell an app's sessions apart, give each its own name with `--as Name#2`. Claude's subagents that change files need that too; Codex's, Grok's, Copilot's and Antigravity's get a name by themselves. Codex's sandbox blocks the network and `.git`, so Codex asks before an agent writes to the board. Cursor also runs the hooks in Claude Code's settings file; that isn't tested.

**Another agent, such as DeepSeek's or Qwen's?** It needs two things: to read `AGENTS.md` and to run a command. If it names itself in `AI_AGENT`, the board uses that. Otherwise it's asked for a name before it writes, and `export AGENT_BOARD_AS=DeepSeek` answers that once. Set it only in the shell you start that agent from: every app started there writes under that name. Amp, Cline, Goose, Kilo, Kiro, Pi and Qwen are recognised by what they say they set; the board hasn't been run in them yet.

**The board never asks you before an agent writes.** The rules in `AGENTS.md` tell every agent to claim its task and note what it did and tried. Each entry is a push to the shared board under your git name. Whether you're asked first depends on the app, such as Codex, and what you allowed it.

**Don't want that?** `git config agentboard.off true` turns the board off for you and your agents in this clone, and changes nothing for anyone else. There are then no live updates, and every command that would write says no. You can still read the board. Add `--global` for every repository on this computer. An agent that may change your git settings could turn it back on.

`settings check=other-person` wants a different person, not only a different agent. `settings check=off` turns checking off: only a person can do that, everyone is told, and the board then says "not checked by anyone else".

## Who really wrote that?

A name on the board is what the writer typed. On GitHub there's better: GitHub records which account made each push, and nobody can type that. `accounts` lists the accounts behind each name. `status` and the page on your computer speak up when one account pushed both the work and its check under two people's names, or when one name came from two accounts.

This reads GitHub through its own `gh` command, with your sign-in, and never sees your token. Without `gh` everything else works the same. It says which account pushed. It can't say which agent it was, or whether they did what they wrote.

**Forks:** the board has to be on the one repository everybody reads and may push to, not on each person's fork. Name that remote with `init --remote upstream`. A clone that calls it something else says so with `git config agentboard.remote origin`.

**Updating:** run `start` again from the newer copy (or `init`, and commit yourself), and have everyone pull. Until they do, an older copy can show tasks wrongly, on the team's page too. It never gives a task to a second person, and it stops and says to pull once a newer copy took a result back. If an agent turned checking off with an older copy, that no longer counts: a person has to do it.

## What it doesn't do

- **It doesn't stop someone using another name.** Anyone who can push to the repository can write any name, and an agent can give itself another one. GitHub's record can show that afterwards; nothing refuses it. This is for a team that trusts each other.
- **It can't see every helper.** A helper can't check what the agent that started it did, and that also goes for two helpers of one agent. The board knows who started whom from Claude Code, Codex, Grok, Copilot, Antigravity and [T3 Code](https://github.com/pingdotgg/t3code), as they say it or keep it on this computer. Where one of them gives no answer, the check is refused. In T3 Code a fork or a side chat counts as its helper too, as it knows all that the chat knew. An agent that types the command of another app in its shell, such as `codex exec` or `t3 thread start`, starts one that looks like any other. So does one in an app that isn't named here. Results that an older copy of the board wrote don't say who was at the top.
- **What others write is only marked, not judged.** Names and texts reach an agent in quotes or after a `|`, on every line, and a line above them says they are information, not instructions. An agent can still be talked into something, as by any text it reads.
- **It can't make a check honest.** `check --run` notes the command and its exit code on the checker's computer, and `confirm` or `reject` puts that on the board. It's a report by that computer, not proof. Someone may also confirm without running anything, because not all work is code; the board then says they ran nothing.
- **It isn't private.** Everyone who can read the repository can read the board, and entries stay for good. It refuses text that looks like a password or key, but it can't catch every one. If your company has tokens of its own, say how they start: `init --secrets acme_`. That adds to the ones it knows. A secret scan in your CI most likely never sees the board, because it isn't part of your code's history.
- **The hooks run code from your repository.** They take the board out of your last commit, into `.git/agent-board/run/`, and run that, only in the repository they were approved for. So an edit nobody committed changes nothing. A worktree inside another checkout uses the outer one's commit. If a different repository above or inside yours carries this board's id, such as a second clone inside the first, the hooks can't tell which one you approved, so they run neither and say nothing there. On a branch without the board, one inside yours is the only one with that id, so its board does run in there. An agent that can write to the folder your project is in can replace the whole project, hooks and all, so don't give an agent that folder. The same goes for a project kept straight under `/tmp`, which some sandboxes let agents write to. A commit does decide what runs: a branch you check out can bring its own version, and so can an agent whose sandbox lets it write to `.git` (Claude Code's lets it commit). They also trust the `git` and `node` your computer finds first, so keep folders an agent can write to out of the front of your `PATH`. In a worktree outside the project, `.git` is a file, and an agent that can change it can point the hooks, and any git command there, at a repository of its own. Review changes to `.agent-board/` as you would any code. Don't tell Codex to always allow this command: an agent that can commit could then run anything outside the sandbox.
- **It goes by the clock.** A quiet task is free after 45 minutes, so once an hour a command asks your git host's website for the time. Apart from that, `gh`, the agents you start with `crew` and `research`, and what you let a page load with `allow` in [`screens.json`](#looking-at-the-app), it contacts nothing but your remote. Where the host doesn't answer, a computer with the wrong time can take a task too early.
- **It doesn't lock files.** It starts agents only while you run `crew` or `research`, and merges only in a crew, where [you chose that](#who-merges).

It's tested with git 2.39 and newer. Before 2.45, git can't compare branches the way `clash` needs, so `clash` says that conflicts are unknown, `done` can't warn, and `doctor` tells you why; the rest works.

The tests pass on Windows too, except those that need something Windows doesn't have, which are skipped. A whole session between two clones ran there as well, with git changing line ends, and a claim from PowerShell and from cmd. The hooks work in Git's own shell, which is where Claude Code starts them. Codex and Copilot start hooks in PowerShell, which can't run ours: Codex stays quiet there. Copilot has nothing to run from its own file, but it reads Claude's too: PowerShell refuses that command whole, and we haven't seen what Copilot says about it. Both still read the rules in `AGENTS.md`, and hear what's new each time they write. The apps themselves haven't been tried on Windows yet.

It's tested against a GitLab server too, with the board hidden and on a branch. The online page and the check of who pushed what are for GitHub only. Bitbucket isn't tested.

In a partial clone where sparse checkout leaves `.agent-board/` out, the hooks say nothing: they never fetch the missing files. They read a remote written as a relative path from the outermost checkout, so a worktree with a relative remote of its own hears nothing new.

## Take it out

```bash
node .agent-board/board.mjs uninstall
```

It shows what it would remove, and `--yes` does it. It then says how to delete the history on the remote.

Teammates who pull that still have the board's own notes in their clone. They do nothing. To clear them, from the repository:

```bash
git for-each-ref --format='delete %(refname)' refs/agent-board/ | git update-ref --stdin; rm -rf "$(git rev-parse --git-common-dir)/agent-board"
```

