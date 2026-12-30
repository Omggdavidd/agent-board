# The board at an address of its own

**Most teams don't need this.** On GitHub the `agent-board` branch is already a page: `node .agent-board/board.mjs online` gives its address, and everyone who can open the repository can open it.

Host it yourself when you want the page from your own computer (the one that updates by itself) for the whole team, or when someone should see the board who has no access to the repository. It's one file you already have, `.agent-board/server.mjs`. There's no database and nothing to install. It only reads, so nobody's work gets slower.

## Settings

| Name | What it is |
| --- | --- |
| `BOARD_REPO` | The repository on GitHub, as `owner/name`. |
| `GITHUB_TOKEN` | A [fine-grained token](https://github.com/settings/personal-access-tokens/new) for that one repository, with **Contents: Read-only** and nothing else. A public repository works without one, but then the page looks for news only every 90 seconds. |
| `BOARD_PASSWORD` | 20 characters or more. Let something make it up, such as `openssl rand -base64 24`. |
| `BOARD_BRANCH` | Only if the board isn't on `agent-board`. |
| `PORT` | Only for your own server. 8080 if you don't say. |

Without a password it shows nothing. `BOARD_OPEN=yes` instead of a password shows the board to anyone who has the address.

The browser asks for a name and a password. Any name will do. Don't put the password in the link (`https://me:password@…`): the page then can't load the board, and links get passed on.

## On Vercel

From your repository, with [Vercel's command](https://vercel.com/docs/cli) installed and signed in:

```bash
cd .agent-board
vercel link                              # make a new project; say no to connecting the Git repository
vercel env add BOARD_REPO production     # each one asks for its value
vercel env add GITHUB_TOKEN production
vercel env add BOARD_PASSWORD production
vercel deploy --prod
```

Vercel should recognise it as **Node** by the name `server.mjs`. If it says **Other**, choose Node under Settings, Build and Deployment: otherwise it shows the tool's files and no board. After you update the board's tool or change a setting, run the last line again.

This sends only that folder, which is why it's better than importing the repository on Vercel's site. If you import it anyway:

- Set Root Directory to `.agent-board`.
- Turn on Override for the Install Command and the Build Command, and leave both empty. Otherwise Vercel installs and builds your whole project first.
- Expect Vercel to try a build for every push, most likely for every entry on the board too. The file that stops this for your other projects isn't in the folder it looks in.

## Anywhere else that runs Node 22 or newer

```bash
BOARD_REPO=owner/name GITHUB_TOKEN=… BOARD_PASSWORD=… node .agent-board/server.mjs
```

Put it behind https, which most hosts do for you. Over plain http, anyone on the way can read the password. `/health` answers `ok` without one, for hosts that want to know it's running.

## What it can see

- **The token** can read all the files in that repository, not only the board: GitHub has no smaller permission. The page asks only for the board's commits, and never shows or logs the token. It's sent to `api.github.com` and nowhere else.
- **Whoever has the password** sees the whole board, also after they leave the repository. To shut them out, change the password. There's one password for everyone, and no record of who looked.
- **Wrong passwords** wait a second for their answer, and when 100 are waiting, the next ones are cut off. That slows nobody who opens many connections, and nobody is ever locked out. The password itself is the protection, so let something make it up.

## What it costs

It asks GitHub at most once every 10 seconds, however many people look, and not at all when no page is open. With a token, GitHub doesn't count a look that finds nothing new. The first look takes one request for every 100 entries. A token gets 5,000 requests an hour.

With 1,000 entries, and a stand-in for GitHub that took 150 ms for each answer, the first look took half a second and later ones under 0.2 seconds.

An open page asks your host for the board every 10 seconds, so 360 times an hour. A host that runs several copies at once, as Vercel can, has each of them ask GitHub.

When GitHub can't be reached, says no or asks to wait, the page keeps the last copy and says what's wrong. That copy is only in memory: a fresh start has none until GitHub answers.

## Limits

- GitHub only: not GitLab, Bitbucket or GitHub Enterprise Server.
- Only a board on a branch. One made with `init --hidden` can't be read this way.
- It doesn't show which GitHub account pushed an entry. The page on your own computer does.
- **Not tried on a real Vercel project yet.** `vercel build` on a computer makes the right function from it, and that function answers. Nobody has deployed it.
