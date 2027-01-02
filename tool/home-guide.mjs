// For whoever opens the page for the first time: what does what, what to do first, and what to expect of it. The first
// steps tick themselves off, by what is really on the board. Nobody is made to read any of it, and the short tour only
// starts when someone asks for it: people leave long ones, and do no better after them.

const WORDS = {
  first: 'Look for one small thing that is worth fixing in this project. Tell me what it is, and wait for my yes. Then put it on the board, do it, and hand it in with a test.',
  check: 'What waits for a check on the board? Check it with a test of your own.',
};
const CHECKS = 'A new chat will do. Another app is better, as it misses other things.';

/** How far someone is, by what the board says: each step is true once it really happened here. */
export function stepsOf(all, agents, person) {
  const own = (who) => !!who && (!person || who.person.toLowerCase() === person.toLowerCase());
  const tasks = all.filter((t) => own(t.by ?? t.who)); // a teammate's first task isn't yours
  const here = (Array.isArray(agents) ? agents : []).filter((one) => one.state === 'here').map((one) => one.app);
  const built = tasks.some((t) => t.by);
  return [
    { done: here.length > 0 || tasks.some((t) => t.who || t.by), title: 'Have an agent here', say: here.length ? `Found on this computer: ${here.join(', ')}. The first time, open one in this project and accept what it asks.` : tasks.some((t) => t.who || t.by) ? 'One has worked here already.' : !Array.isArray(agents) ? 'Looking which ones are on this computer…' : 'Claude Code, Codex, Grok, Antigravity or Copilot. One is enough to begin.' },
    { done: built || tasks.some((t) => t.who), title: 'Ask it for something small', say: 'Paste this in your agent, in this project. Its little character shows up on Today once it has taken the task.', words: WORDS.first },
    { done: built, title: 'Let it finish', say: 'You can close this page or do something else. It hands the task in by itself, with a test.' },
    { done: tasks.some((t) => t.is === 'done' && t.checker), title: 'Have another one check it', say: CHECKS, words: WORDS.check },
  ];
}

const STORY = [
  ['You', 'You ask', 'In your own words, in the agent you already use. Nothing new to learn.'],
  ['Claude', 'One builds', 'It takes the task, so no other agent starts on it too. When it says done, its test is kept.', 'build'],
  ['Codex', 'Another tries to break it', 'With a test of its own. If it breaks, the task goes back with the reason.', 'check'],
  ['Wall', 'What holds goes on the wall', 'With who built it, who checked it and what they ran. Click it to see all that.'],
];
const SIGNS = [
  ['build', 'Hammer', 'It’s building.'],
  ['check', 'Magnifying glass', 'It’s checking what another one built.'],
  ['fix', 'Wrench', 'It’s fixing what was sent back.'],
  ['ask', 'Question mark', 'It asks you something. Answer in its chat.'],
  ['free', 'Asleep', 'It’s free. Give it something.'],
  ['quiet', 'Grey', 'Not a word for a while. Look at its chat.'],
];
const WHICH = [
  ['One agent', 'One thing, or one big job whose parts hang together.', 'The fastest for that. Ask another chat to check it at the end.', 'Just ask it'],
  ['Normal crew', 'A few tasks, or work that goes on while you’re away.', 'Each task comes in by itself, checked by another agent. Slower than one agent was, in our tests.', 'node .agent-board/board.mjs crew'],
  ['Fast crew', 'Five or more separate things, such as a list of bugs.', 'About 1.5 to 2.4 times as fast as one Claude in our races, each with 17 to 20 bugs. It took at least 1.6 times the tokens.', 'node .agent-board/board.mjs crew --fast'],
];
const EXPECT = [
  ['You still decide.', 'Before a whole list of tasks starts, you see it and say yes. Finished work goes into your project when you say so, unless you let a crew do it.'],
  ['You don’t have to watch.', 'Look when there’s a number next to Today: that many things need you.'],
  ['A check catches a lot, not everything.', 'In our races 6 of 191 bugs weren’t fixed in the end, and some of those had passed a check.'],
  ['A check starts when you ask for it.', 'Say so in another chat, as in step 4. A crew does it by itself.'],
  ['It uses your own plans.', 'No account and no extra bill from us. Two agents on one task use more than one does. Stats shows what is left for Claude Code, Codex and Grok.'],
  ['This page only looks.', 'It can’t start an agent or change your code. So its buttons give you words to paste.'],
];
const PLACES = [
  ['today', 'Today', 'Who does what right now, and what needs you.'],
  ['work', 'Work', 'Your GitHub issues, sorted by what’s ready to start.'],
  ['agents', 'Agents', 'Which ones you have, and what each is good at.'],
  ['wall', 'Wall', 'Everything that’s finished and checked.'],
  ['stats', 'Stats', 'What is left of your plans, and what your agents used.'],
];

/** Where the tour stops: four, as most people leave a longer one. */
const STOPS = [
  ['.youc', 'This is you', 'A question from an agent or work that waits for you shows up here. Does it say nothing needs you? Then you can leave them to it.'],
  ['.branches', 'These are your agents', 'Each has its task under it. What it holds says what it’s doing: a hammer builds, a magnifying glass checks. Later, click one to see more.'],
  ['.wallc', 'This is what’s finished', 'A task only gets here after another agent, or a person, has checked it. Later, click one for its proof.'],
  ['.start', 'And this is where you begin', 'Say what you want, and it gives you the words to paste in your agent.'],
];

export function guide({ el, icon, mini, copy, go, tour, tasks, agents, person }) {
  const steps = stepsOf(tasks, agents, person);
  const now = steps.findIndex((one) => !one.done);
  const face = (who, mood) => (who === 'You' ? el('span.av', {}, 'You') : who === 'Wall' ? el('span.twob', {}, el('i'), el('i')) : mini(who, mood, 46, who));
  const box = (title, about, ...parts) => el('section.sec', {}, el('h2', {}, title), about ? el('p.mute', {}, about) : null, parts);
  return [el('header', {}, el('h1', {}, 'How it works'), el('p.sub', {}, 'Your agents work as one team. One builds, another tries to break it, and only what holds counts as done.'), el('div.acts.gap.show', {}, el('button.btn.main', { type: 'button', on: tour }, 'Show me around'), el('span.mute', {}, 'Four stops, half a minute'))),
    el('ol.story', {}, STORY.map(([who, title, text, mood]) => el('li', {}, el('div.face', { 'aria-hidden': 'true' }, face(who, mood)), el('b', {}, title), el('span', {}, text)))),
    now < 0 ? box('Your first task', 'Done: it was built, checked, and it held.', el('button.btn.fit', { type: 'button', on: () => go('wall') }, 'See it on the wall')) : box('Your first task', `${steps.filter((one) => one.done).length} of ${steps.length} done. This ticks itself off as it happens.`, el('ol.first', {}, steps.map((one, i) => el(`li${one.done ? '.done' : i === now ? '.now' : ''}`, { 'aria-current': i === now && 'step' }, el('i', { 'aria-hidden': 'true' }, one.done ? '✓' : i + 1), el('div', {}, el('b', {}, one.title, el('span.hid', {}, one.done ? ', done' : '')), one.done && one.words ? null : el('p', {}, one.say), !one.done && one.words && i === now ? [el('pre.words', { tabindex: 0 }, one.words), copy(one.words)] : null))))),
    box('What they hold', 'Each character is one agent. What it holds says what it’s doing.', el('ul.signs', {}, SIGNS.map(([mood, name, text]) => el('li', {}, mini('Claude', mood, 40, mood), el('div', {}, el('b', {}, name), el('span', {}, text)))))),
    box('One agent or a crew?', 'A crew starts your agents for you, on a Mac or Linux. Put tasks on the board first, then type its line in a terminal, in this project.', el('div.which', {}, WHICH.map(([name, when, expect, how]) => el('div', {}, el('h3', {}, name), el('p', {}, when), el('p.mute', {}, expect), el('code', {}, how.split(' --').flatMap((one, i) => (i ? [' ', el('span', {}, `--${one}`)] : [one]))))))),
    box('What to expect', null, el('ul.expect', {}, EXPECT.map(([bold, text]) => el('li', {}, el('b', {}, bold), ' ', text)))),
    box('What’s on each page', null, el('ul.places', {}, PLACES.map(([key, name, text]) => el('li', {}, el('button', { type: 'button', on: () => go(key) }, icon(key), el('b', {}, name), el('span', {}, text)))))),
    el('p.mute', {}, 'More, step by step: ', el('a.roomy', { href: 'https://github.com/Omggdavidd/agent-board/blob/main/docs/guide.md', target: '_blank', rel: 'noreferrer' }, 'the guide on GitHub'), '.')];
}

/** Shows the real page, one part at a time. It goes along when the page is drawn again, and Escape ends it. */
export function around({ el, over }) {
  const thin = innerWidth <= 760;
  const stops = STOPS.map(([at, ...rest]) => [thin && at === '.branches' ? '.branch .agentc' : at, ...rest]).filter(([at]) => [...document.querySelectorAll(at)].some((one) => one.offsetParent));
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  let n = 0;
  const behind = [...document.querySelectorAll('#app, #tabs')];
  const ring = el('div.ring', { 'aria-hidden': 'true' });
  const title = el('b', { id: 'tourt' });
  const text = el('p', { id: 'tourp' });
  const many = el('span.mute', {});
  const back = el('button.btn', { type: 'button', on: () => show(n - 1) }, 'Back');
  const next = el('button.btn.main', { type: 'button', on: () => (n === stops.length - 1 ? end() : show(n + 1)) });
  const note = el('div.note', { role: 'dialog', 'aria-labelledby': 'tourt', 'aria-describedby': 'tourp' }, el('div', { 'aria-live': 'polite' }, title, text), el('div.acts', {}, next, back, el('button.link', { type: 'button', on: () => end() }, 'Stop'), many));
  const target = () => [...document.querySelectorAll(stops[n][0])].find((one) => one.offsetParent);
  const place = () => {
    const at = target();
    if (!at) return end();
    const box = at.getBoundingClientRect();
    for (const [side, px] of Object.entries({ left: box.left - 8, top: box.top - 8, width: box.width + 16, height: box.height + 16 })) ring.style[side] = `${px}px`;
    note.classList.toggle('high', box.top + box.height / 2 > innerHeight / 2 && box.top > note.offsetHeight + 40);
  };
  const show = (to) => {
    n = to;
    title.textContent = stops[n][1];
    text.textContent = stops[n][2];
    many.textContent = `${n + 1} of ${stops.length}`;
    next.textContent = n === stops.length - 1 ? 'Done' : 'Next';
    back.hidden = n === 0;
    const at = target()?.getBoundingClientRect();
    if (at) scrollBy({ top: thin || at.height > innerHeight - 260 ? at.top - 20 : at.top + at.height / 2 - innerHeight / 2, behavior: calm ? 'auto' : 'smooth' });
    place();
    next.focus({ preventScroll: true });
  };
  const keys = (event) => { if (event.key === 'Escape') end(); };
  const timer = setInterval(place, 400); // the page under it changes while someone reads
  const end = () => {
    if (!note.isConnected) return;
    clearInterval(timer);
    removeEventListener('scroll', place);
    removeEventListener('resize', place);
    removeEventListener('keydown', keys);
    for (const one of behind) one.inert = false;
    ring.remove();
    note.remove();
    over?.();
  };
  if (!stops.length) { clearInterval(timer); over?.(); return null; }
  for (const one of behind) one.inert = true; // nothing behind it can be clicked or reached by accident
  document.body.append(ring, note);
  addEventListener('scroll', place, { passive: true });
  addEventListener('resize', place);
  addEventListener('keydown', keys);
  show(0);
  return end;
}

export const GUIDE_CSS = `.hid{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.story{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:30px}.story li{display:grid;gap:5px;align-content:start;position:relative}.story .face{height:52px;display:flex;align-items:center;margin-bottom:8px}.story b{font-size:16px;font-weight:620;text-wrap:balance}.story span:not([class]){color:var(--mute);font-size:14px}.story .av{width:42px;height:42px;border-radius:50%;background:var(--ink);color:#151412;display:grid;place-items:center;font-weight:700;font-size:13px}.story li:not(:last-child):after{content:"";position:absolute;top:26px;left:84px;right:-14px;height:1.5px;background:var(--line)}
.twob{display:flex;gap:5px}.twob i{width:32px;height:20px;border-radius:4px;background:#1c2b23;border:1.5px solid var(--ok)}
.first{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:0;max-width:720px}.first li{display:grid;grid-template-columns:28px minmax(0,1fr);gap:14px;padding:14px 0;border-top:1px solid var(--line);color:var(--mute)}.first li>i{width:26px;height:26px;border-radius:50%;border:1.5px solid #5b544b;display:grid;place-items:center;font:600 13px/1 system-ui}.first b{font-weight:600}.first p{margin:2px 0 0;font-size:14px}.first .done>i{background:var(--ok);border-color:var(--ok);color:#151412}.first .now{color:var(--ink)}.first .now>i{border-color:var(--ink)}.first .now p{color:var(--mute)}.first .words{margin:12px 0}
.signs{list-style:none;margin:8px 0 0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px 28px}.signs li{display:grid;grid-template-columns:64px minmax(0,1fr);align-items:center;gap:12px}.signs b{display:block;font-weight:600}.signs span:not([class]){color:var(--mute);font-size:14px}
.which{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-top:6px}.which>div{border:1px solid var(--line);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:8px}.which h3{margin:0;font-size:16px;font-weight:620;color:var(--ink)}.which p{margin:0;font-size:14px}.show{align-items:center}.which code span{white-space:nowrap}.which code{margin-top:auto;padding-top:6px;font:12.5px/1.5 ui-monospace,Menlo,monospace;color:var(--mute);overflow-wrap:anywhere}
.expect{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:12px;max-width:72ch;color:var(--mute)}.expect b{color:var(--ink);font-weight:600}
.places{list-style:none;margin:6px 0 0;padding:0;max-width:720px}.places button{display:grid;grid-template-columns:22px 74px minmax(0,1fr);gap:12px;align-items:center;width:100%;min-height:46px;padding:8px 0;text-align:left;border-top:1px solid var(--line)}.places b{font-weight:600}.places span{color:var(--mute);font-size:14px}@media(hover:hover){.places button:hover b{text-decoration:underline;text-underline-offset:3px}}
.new{display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap;border:1px solid var(--line);border-radius:12px;padding:8px 8px 8px 16px}.new span{flex:1 1 240px}.help{color:var(--mute);min-height:40px;padding:0 10px;text-align:left;text-decoration:underline;text-underline-offset:3px;text-decoration-color:#6b655d}.topbar .help{margin-left:auto;padding:0 6px}
.words{font-family:inherit;font-size:15px}.words .cmd{color:#958d82;font:12.5px/1.5 ui-monospace,Menlo,monospace}.ran{margin-top:6px;font-size:14px}.ran summary{cursor:pointer;color:var(--mute);width:fit-content;min-height:28px}.proof p{white-space:pre-line}.small{font-size:13px}
.ring{position:fixed;border-radius:20px;box-shadow:0 0 0 200vmax #000000a8;outline:2px solid var(--ink);z-index:30;pointer-events:none;transition:left 260ms var(--out),top 260ms var(--out),width 260ms var(--out),height 260ms var(--out)}
.note{position:fixed;z-index:31;left:50%;bottom:28px;transform:translateX(-50%);width:min(440px,calc(100vw - 32px));background:#2b2721;border:1px solid #5d5035;border-radius:16px;padding:18px 20px;display:grid;gap:8px;box-shadow:0 18px 50px #0009}.note.high{bottom:auto;top:24px}.note b{font-size:17px;font-weight:620}.note p{margin:0;color:#cfc8bd}.note .acts{align-items:center;margin-top:6px}.note .acts .mute{margin-left:auto;font-size:13px}
@media(max-width:1080px){.story{grid-template-columns:repeat(2,minmax(0,1fr))}.story li:after{display:none}.which{grid-template-columns:1fr}.signs{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){.story{grid-template-columns:1fr;gap:20px}.story li{grid-template-columns:64px minmax(0,1fr);column-gap:12px}.story .face{grid-row:1/3;height:auto;align-items:start;margin:0}.story span:not([class]){grid-column:2}.signs{grid-template-columns:1fr;gap:16px}.note{bottom:calc(84px + env(safe-area-inset-bottom))}.note.high{top:16px}}
@media(prefers-reduced-motion:reduce){.ring{transition:none}}`;
