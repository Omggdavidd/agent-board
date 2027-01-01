# Does a change in the instructions help?

What agents are told is code too, and most changes to it sound right. So try each one on old work before it ships:

1. Keep cases. A case is a check that really happened, and of which you know by now what the right answer was. Work that broke something without anyone noticing is the best kind. Keep as many good ones, or a version that sends everything back looks perfect.
2. Put the version before the change in a folder of its own: `git worktree add ../board-before main`
3. Let the same agents check the same work with both:

```bash
node evals/again.mjs cases.json --tool before=../board-before --tool after=. --app claude --app codex --times 3
```

It shows how many checks that will be, and starts nothing without `--yes`. Each check works on a copy, with a copy as its remote, so nothing reaches the real repository.

`cases.json` is a list:

```json
[
  {
    "name": "seven-bugs",
    "from": "../old-project.git",
    "board": "7049a56",
    "main": "e1b6a77^1",
    "task": "issue/1-2-3",
    "right": "reject",
    "because": ["two slashes", "trailing slash"]
  }
]
```

- `from` is a folder with the repository. `board` is the board's last commit before that check, and `main` is where the main branch was then.
- The copy has the board where `.agent-board/board.json` in that `main` says it is: on the `agent-board` branch, or hidden on `refs/agent-board/log`. To find its commits: `git log` with that name. A plain clone leaves a hidden one out, so make `from` with `git clone --mirror`, and not a shallow one: that is refused, as it lacks older work. When `main` has no such file, or one of the commits isn't there, nothing starts and it says which case that is.
- `because` is for work that should be sent back: one of these words has to be in the reason. An agent that sends it back for something else didn't see the fault.

Then decide:

- **Keep** a change that finds more bad work and still confirms the good.
- **Take out** a sentence when it's as good without it. Every line is read, and paid for, by every agent in every check.
- Three tries of each is little. Look at the reasons in `results.json` before you believe a small difference.
- When a "good" case is sent back, look whether the complaint is true. In our own test, two of them were.
