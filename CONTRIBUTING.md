# Helping with agent-board

Thank you for looking. A clear bug report is as welcome as code.

## Something broken or unclear

[Open an issue](https://github.com/Omggdavidd/agent-board/issues/new/choose) with the command you ran and what it printed. `node .agent-board/board.mjs doctor` says what's set up and what isn't, so add that too. Take out keys, and anything private: issues are public.

## Changing something

```bash
git clone https://github.com/Omggdavidd/agent-board
cd agent-board
npm test
```

There is nothing to install. You need Node 22 or newer, and git. All of the tests take several minutes; one file is quick:

```bash
node --test test/rules.test.mjs
```

What we ask:

- **No packages.** The tool is plain Node, so that anyone can read all of it before they run it.
- **A test that fails without your change.** For a bug, that's the best part of a pull request.
- **Plain words.** What people and agents read should make sense the first time.
- **For something big, open an issue first,** so that you don't build what can't go in.

Did an agent write it? That's fine. Say so, and have someone else check it: a different agent, or you. That's the whole idea here.

## The rule that stays

Work counts when someone other than its author has checked it. Changes that let an agent approve its own work won't go in.
