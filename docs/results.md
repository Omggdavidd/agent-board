# What we measured, and where we were wrong

Two questions: do several agents finish sooner than one, and is their work as good? This page has every run that counted, the good ones and the bad ones. Measured from 31 December 2026 to 1 January 2027, on one Mac with 10 cores, with normal subscriptions.

**In short**

- On a list of separate bugs, the fast crew was quicker than one Claude on all four projects, with every fix checked by another app.
- It isn't better. One Claude fixed every bug. The crew missed a few.
- It uses 1.6 to 1.8 times as many tokens.
- On one project split into parts that need each other, one agent won. That was the older, normal crew. We haven't tried the fast one there.

## How a run works

1. We took real bugs from open-source projects that their makers had already fixed. So there is a known right answer.
2. Each side got the old code and the bug reports, never the fixes.
3. The clock ran from the start until everything was on one branch.
4. Tests that no agent had seen decided two things: is each bug fixed, and did anything break that worked before?
5. We wrote down what would count as a pass before each test.

**One Claude** is Claude Code alone. **Claude with helpers** is Claude Code told to start helpers of its own. **The fast crew** is `crew --fast` with Claude Code, Codex, Antigravity and Copilot, or some of them.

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
- **One Claude's 47 minutes on Svelte was on a busy computer.** Compare with its 31.
- **The trial version became the command.** Afterwards the built-in `crew --fast` ran the same two lists again, so they weren't new to it: Redux Toolkit in 9:04, 10:06, 9:29, 6:33 and 8:25 with all 20 fixed each time, and h3 in 8:55, 10:00 and 11:09 with 17, 16 and 17 by the corrected test. Two of those Redux Toolkit runs and one of the h3 runs broke something old.
- **We built and tuned it on another list,** 20 bugs in Hono. Those times don't count, so they aren't here.
- **The first try on Vue ended at 0 of 20.** Vue refuses commits whose message has another form, and the crew's had. Now it writes what a project asks for.

### The miss that worries us most

On Svelte, the crew missed the same bug in both runs. The fix handled what the report showed, and got a case next to it wrong. The checker had tried more than 20 cases each time, and not that one. It said yes, twice. A second agent finds a lot. It isn't a guarantee.

### What it used

| | One Claude, tokens | Fast crew, tokens |
| --- | --- | --- |
| h3 | 15.1 and 9.8 million | 19.3, 23.7 and 22.8 million |
| Redux Toolkit | 11.0 and 13.2 million | 20.5, 18.8 and 19.8 million |
| Svelte | 24.3 and 23.0 million | 41.3 and 45.5 million |

For the crew these are the least it can have been: sessions that were stopped halfway don't report theirs. Most of it is text that was read again from a cache, which costs far less.

## One project in connected parts

Here the normal crew, one pull request for each task, raced one Claude. One run each.

| Project | One Claude | Crew of four | Hidden tests passed |
| --- | --- | --- | --- |
| Tiny, 7 small parts | 7.5 min | 36 min | 13 of 13 against 12 of 13 |
| A toolkit, first run | 68 min | about 75 min | 12 of 12 against 11 of 12 |
| A help-desk app | 26.5 min | 53 min | 14 of 14 each |
| The toolkit again | 88.5 min | stopped unfinished at 92 min | 12 of 12 against 6 of 12 |

The agents waited: for the plan, for each other's parts, and for checks. So for one connected piece of work, start with one agent, and let another one check it.

## What we learned on the way

- **The agents weren't slow. They were waiting.** One fix took under two minutes, and its pull request then stayed open for fifteen. The fast crew is mostly that waiting taken away.
- **"Is the bug fixed?" is the wrong question for a checker.** "What worked before, and doesn't now?" found breaks that the first question let through.
- **An agent may change the test instead of the code.** One rewrote two old tests to fit its fix, and its checker agreed. Now plain code points at every old test that was changed, and the checker has to look.
- **Two agents that agree can both be wrong.** Two apps from two companies once made the same slip on the same bug.
- **Shared lessons didn't make it quicker.** Six runs, three with a memory that all agents shared: no clear gain. So that isn't in here.

## What this doesn't show

One computer, few runs, lists of bugs, and the one who tested it also built it. The lists and logs aren't published yet. If you try it on your own list, [tell us how it went](https://github.com/Omggdavidd/agent-board/issues/new/choose), also when it went badly.
