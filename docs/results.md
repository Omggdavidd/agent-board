# What we measured, and where we were wrong

Two questions: do several agents finish sooner than one, and is their work as good? This page has the good runs and the bad ones. Measured from 31 December 2026 to 1 January 2027, on one Mac with 10 cores, with normal subscriptions.

**In short**

- On a list of separate bugs, the fast crew was quicker than one Claude on all four projects, with every fix checked by another app.
- It isn't better. One Claude fixed every bug. The crew missed a few.
- It uses at least 1.6 to 1.8 times as many tokens, on the three projects where we counted.
- The normal crew, with a pull request for each task, was slower than one Claude in every test, on separate bugs and on projects in connected parts. We haven't tried the fast one on connected parts.

## How a run works

1. We took real bugs from open-source projects that their makers had already fixed. So there is a known right answer.
2. Each side got the old code and the bug reports, never the fixes.
3. The clock ran from the start until everything was on one branch.
4. Tests that no agent had seen decided two things: is each bug fixed, and did anything break that worked before?
5. We wrote down what would count as a pass before each test. By those marks the fast crew passed on speed in all four races. On being as good as one Claude it didn't pass in any.

**One Claude** is Claude Code alone. **Claude with helpers** is Claude Code told to start helpers of its own. **The fast crew** is `crew --fast`. In every run in this table it was Claude Code and Codex: up to 9 sessions that build and 10 or 11 that check.

## Separate bugs

| Project | Who | Minutes, each run | Fixed | Old things broken |
| --- | --- | --- | --- | --- |
| **Vue**, 20 bugs | Fast crew | 12:31, 10:42 | 20, 20 | 1, 0 |
| | One Claude | 27:41, 26:57 | 20, 20 | 0, 0 |
| **Svelte**, 20 hard bugs | Fast crew | 15:55, 18:38 | 19, 19 | 0, 0 |
| | One Claude | 47, 31 | 20, 20 | 0, 0 |
| **Redux Toolkit**, 20 bugs | Fast crew, trial version | 10.9, 8.2, 8.5 | 59 of 60 in all | 0 |
| | Claude with helpers | 8.2, 15.5, 11.5 | 60 of 60 in all | 0 |
| | One Claude | 24.4, 19.3 | 40 of 40 in all | 0 |
| **h3**, 17 bugs | Fast crew, trial version | 8.5, 9.0, 8.2 | 48 of 51 in all | 1, 2, 1 |
| | Claude with helpers | 12.3, 11.6, 14.2 | 51 of 51 in all | 1, 1, 1 |
| | One Claude | 14.3, 12.6 | 34 of 34 in all | 2, 2 |

What to know before you quote these:

- **Two or three runs each is little.** The same crew took 12 minutes and 17 minutes for the same Vue list, with the same options. Four Vue runs fixed all 20 bugs; the two that aren't in the table solved each bug twice, in 16:38 and 11:57, which didn't clearly help.
- **The three h3 misses are one bug, and our own test was wrong about it.** On Cloudflare's real engine, where that bug lives, the crew's fix worked every time. We left the score as it was, because the scoring was fixed before the race.
- **Both of one Claude's times on Svelte had other things running on the computer.** The 47 had it much worse, so compare with the 31.
- **The trial version became the command.** Afterwards the built-in `crew --fast` ran the same two lists again, so they weren't new to it: Redux Toolkit in 9:04, 10:06, 9:29, 6:33 and 8:25 with all 20 fixed each time, and h3 in 8:55, 10:00 and 11:09 with 17, 16 and 17 by the corrected test. Two of those Redux Toolkit runs and one of the h3 runs broke something old, and two of the h3 runs were slower than the mark we had set. Three more h3 runs in between don't count: one failed through a change of ours, in one Codex hit its weekly limit, and one without Codex was so slow that we stopped it at 4 of 17.
- **Without Codex the checks are weaker.** One h3 run with Copilot and Antigravity in its place confirmed 16 of 17 in 10:47. They sent nothing back at all, and one break got through.
- **We built and tuned it on another list,** 20 bugs in Hono. Those times don't count, so they aren't here.
- **The first try on Vue ended at 0 of 20.** Vue refuses commits whose message has another form, and the crew's had. Now it writes what a project asks for.

### The miss that worries us most

On Svelte, the crew missed the same bug in both runs. The fix handled what the report showed, and got a case next to it wrong. The checker had tried more than 20 cases each time, and not that one. It said yes, twice. In the first run that case had worked before, so it was also a break, one that our hidden tests didn't count. A second agent finds a lot. It isn't a guarantee.

### What it used

| | One Claude, tokens | Fast crew, tokens |
| --- | --- | --- |
| h3 | 15.1 and 9.8 million | 19.3, 23.7 and 22.8 million |
| Redux Toolkit | 11.0 and 13.2 million | 20.5, 18.8 and 19.8 million |
| Svelte | 24.3 and 23.0 million | 41.3 and 45.5 million |

For the crew these are the least it can have been: sessions that were stopped halfway don't report theirs. Most of it is text that was read again from a cache, which costs far less. Of what the AI writes itself, the dearest kind, the crew used 2.4 to 3.3 times as much. On Vue we didn't count.

## The normal crew

It makes a pull request for each task, and waits for GitHub and a check each time. It lost to one Claude everywhere we tried.

**On separate bugs:**

| Project | One Claude | Normal crew | Fixed by the crew |
| --- | --- | --- | --- |
| Hono, 20 bugs, one at a time | 16 and 14 min | 41 and 26.5 min | 20, 20, and something broken once |
| Hono again, bugs in groups | not run again | 19.5 and 17.5 min | 19, 19, and one thing broken each time |
| Svelte, 20 hard bugs | 47 and 31 min | 77 and 68 min | 19, 20, and something broken once |

One Claude fixed all 20 each time. On Hono, Claude with helpers was the quickest of all: 10.5 and 7.5 minutes. The crew's 41 minutes there include almost 8 in which the computer slept.

**On one project in connected parts,** one run each:

| Project | One Claude | Crew of four | Hidden tests passed |
| --- | --- | --- | --- |
| Tiny, 7 small parts | 7.5 min | 36 min | 13 of 13 against 12 of 13 |
| A toolkit, first run | 68 min | about 75 min | 12 of 12 against 11 of 12 |
| A help-desk app | 26.5 min | 53 min | 14 of 14 each |
| The toolkit again | 88.5 min | stopped unfinished at 92 min | 12 of 12 against 6 of 12 |

Not a clean test: on the first toolkit run both sides worked at the same time for 27 minutes. We stopped the crew's last run by hand, when nobody had anything left they could do. And three hidden tests of the help-desk app asked for things the brief didn't say, so we corrected them before the crew began.

The agents waited: for the plan, for each other's parts, and for checks. So for one connected piece of work, start with one agent, and let another one check it.

## What we learned on the way

- **The agents weren't slow. They were waiting.** One fix took under two minutes, and its pull request then stayed open for fifteen. The fast crew is mostly that waiting taken away.
- **"Is the bug fixed?" is the wrong question for a checker.** "What worked before, and doesn't now?" found breaks that the first question let through.
- **An agent may change the test instead of the code.** One rewrote two old tests to fit its fix, and its checker agreed. Now plain code points at every old test that was changed, and the checker has to look.
- **Two agents that agree can both be wrong.** Two apps from two companies once made the same slip on the same bug.
- **Shared lessons didn't make it quicker.** Six runs, three with a memory that all agents shared: no clear gain. So that isn't in here.

## What this doesn't show

One computer, few runs, lists of bugs, and the one who tested it also built it. The lists and logs aren't published yet. If you try it on your own list, [tell us how it went](https://github.com/Omggdavidd/agent-board/issues/new/choose), also when it went badly.
