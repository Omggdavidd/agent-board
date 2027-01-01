// What a change holds that whoever checks it should look at first. Plain code finds it, without a model, so it costs nothing
// and says the same each time. Nothing is refused because of it: a new package or a test that went can be just what was
// asked for. Letting plain code point and a second app look is ChiefGyk3D's idea. This is no security review and no scanner.
import { STEERS } from './crew.mjs';
import { CODE, isAside, TESTS } from './group.mjs';
import { clean } from './rules.mjs';
import { findSecret } from './secrets.mjs';

const MOST = 6; // of one kind. More than that and nobody reads any of them
const BIG = 64 << 20;

/** The files of a diff: [{ file, was, gone, isNew, added: [[line, text]], taken: [[line, text]] }]. */
export function filesOf(diff) {
  const files = [];
  let one = null;
  let [old, now] = [0, 0];
  let left = [0, 0]; // lines of this part still to come, so that a line of code that looks like a header isn't taken for one
  for (const line of diff.split('\n')) {
    if (left[0] > 0 && line.startsWith('-')) { one.taken.push([old, line.slice(1)]); old += 1; left[0] -= 1; continue; }
    if (left[1] > 0 && line.startsWith('+')) { one.added.push([now, line.slice(1)]); now += 1; left[1] -= 1; continue; }
    if (left[0] > 0 && left[1] > 0 && (line.startsWith(' ') || line === '')) { old += 1; now += 1; left[0] -= 1; left[1] -= 1; continue; } // what stayed, in a diff with some of it
    const start = /^diff --git (?:"?a\/.*?"? )"?b\/(.*?)"?$/.exec(line);
    if (start) { files.push(one = { file: named(start[1]), was: null, gone: false, isNew: false, added: [], taken: [] }); continue; }
    if (!one) continue;
    const part = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (part) { [old, now] = [Number(part[1]), Number(part[3])]; left = [Number(part[2] ?? 1), Number(part[4] ?? 1)]; } else if (line.startsWith('deleted file')) one.gone = true;
    else if (line.startsWith('new file')) one.isNew = true;
    else if (line.startsWith('rename from ')) one.was = named(line.slice(12));
    else if (line.startsWith('+++ b/')) one.file = named(line.slice(6).replace(/\t$/, ''));
  }
  return files;
}
const named = (file) => file.replace(/^"|"$/g, '');

const PACKAGES = /^\s*"([^"]+)"\s*:\s*"([^"]*)"\s*,?\s*$/;
const ATINSTALL = /^(?:pre|post)?install$|^prepare$|^(?:pre|post)prepare$/;
const LISTS = /(?:^|\/)(?:requirements[\w.-]*\.(?:txt|in)|Pipfile|pyproject\.toml|Cargo\.toml|go\.mod|Gemfile|composer\.json|[\w.-]+\.csproj|build\.gradle(?:\.kts)?|pom\.xml|pubspec\.yaml|mix\.exs|deno\.jsonc?)$/;
const LOCKS = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum|Gemfile\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|composer\.lock)$/;
const SETTINGS = /(?:^|\/)(?:\.github\/(?:workflows|actions)\/|\.circleci\/|\.gitlab-ci\.ya?ml$|azure-pipelines\.ya?ml$|Jenkinsfile$|\.npmrc$|\.yarnrc(?:\.yml)?$|\.githooks\/|\.git-hooks\/|\.gitattributes$|CODEOWNERS$)/;
const SKIPS = /\b(?:describe|it|test|suite|context|bench)(?:\.\w+)*\.(?:skip|only|todo|fixme)\b|\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|@(?:pytest\.mark\.(?:skip|xfail)|unittest\.skip|Disabled|Ignore)\b|\bpytest\.skip\(|\bt\.Skip(?:f|Now)?\(|#\[ignore\b|^\s*(?:describe|it|test|suite)\b.*\bskip:\s*(?:true|['"`])/;
const TEST = /^\s*(?:(?:it|test|specify)(?:\.\w+(?:\([^)]*\))?)*\s*\(|(?:async\s+)?def\s+test_\w*|func\s+Test\w+\(|#\[(?:tokio::)?test\]|@Test\b|(?:it|test|specify)\s+['"])/;

/** What a test is called, without what is around it. One whose name is on the next line has none here, and isn't counted. */
const titleOf = (text) => /(['"`])(.+?)\1/.exec(text)?.[2] ?? /(?:def|func|fn)\s+(\w+)/.exec(text)?.[1] ?? null;
const testsIn = (lines) => lines.filter(([, text]) => TEST.test(text)).map(([, text]) => titleOf(text)).filter(Boolean);

/** The dependencies of each package.json, as { name: version }, and what it runs at install. Null when it can't be read. */
function manifest(text) {
  try {
    const all = JSON.parse(text);
    const packages = {};
    for (const kind of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) Object.assign(packages, all[kind]);
    return { packages, runs: Object.fromEntries(Object.entries(all.scripts ?? {}).filter(([name]) => ATINSTALL.test(name))) };
  } catch { return null; }
}

/**
 * What to look at, [{ kind, file, line, words }]. `read(file)` and `readOld(file)` give a file after and before, or null.
 * Nothing in `words` comes from a line that looks like a key.
 */
export function flagsIn(files, { read = () => null, readOld = () => null, own = [] } = {}) {
  const flags = [];
  // A test that only moved, to another place or file, is no test less.
  const [came, went] = ['added', 'taken'].map((side) => new Set(files.filter(({ file }) => TESTS.test(file)).flatMap((one) => testsIn(one[side]))));
  const without = (lines, those) => testsIn(lines).filter((title) => !those.has(title)).length;
  const add = (kind, file, line, words) => flags.push({ kind, file: clean(file, 200), line, words });
  for (const { file, was, gone, isNew, added, taken } of files) {
    // A lock file is full of what looks like a key and is a sum.
    if (!LOCKS.test(file)) {
      const old = new Set(taken.map(([, text]) => text.trim()));
      for (const [line, text] of added) {
        if (old.has(text.trim())) continue; // only moved
        const what = findSecret(text.slice(0, 5000), own);
        if (what) add('key', file, line, `looks like ${what}${TESTS.test(file) ? ', in a test' : ''}`);
      }
    }
    if (/(?:^|\/)package\.json$/.test(file) && !gone) {
      const now = manifest(read(file));
      const before = isNew ? { packages: {}, runs: {} } : manifest(readOld(was ?? file)) ?? { packages: {}, runs: {} };
      const lineOf = (name) => added.find(([, text]) => PACKAGES.exec(text)?.[1] === name)?.[0] ?? null;
      for (const [name, version] of Object.entries(now?.packages ?? {})) {
        if (before.packages[name] === version || String(version).startsWith('workspace:')) continue;
        add('package', file, lineOf(name), name in before.packages ? `${clean(name, 80)} goes from ${clean(String(before.packages[name]), 40)} to ${clean(String(version), 80)}` : `${clean(name, 80)} ${clean(String(version), 80)} is new`);
      }
      for (const [name, command] of Object.entries(now?.runs ?? {})) if (before.runs[name] !== command) add('install', file, lineOf(name), `"${name}" runs by itself on every install${findSecret(command, own) ? '' : `: ${clean(command, 120)}`}`);
    } else if (LISTS.test(file) && !gone) {
      const fresh = added.filter(([, text]) => /\w/.test(text) && !/^\s*(?:#|\/\/|;|<!--|\[|version\b|name\b|description\b)/.test(text) && !taken.some(([, one]) => one.trim() === text.trim()));
      if (fresh.length) add('package', file, fresh[0][0], `${fresh.length === 1 ? 'a line' : `${fresh.length} lines`} of what it installs changed`);
    }
    if (TESTS.test(file) && CODE.test(file)) {
      if (gone) { const many = without(taken, came); if (many || !taken.some(([, text]) => TEST.test(text))) add('test', file, null, `deleted${many ? `, with ${many} test${many === 1 ? '' : 's'} that ${many === 1 ? 'is' : 'are'} nowhere else now` : ''}`); } else {
        const fewer = without(taken, came) - without(added, went);
        if (fewer > 0) add('test', file, null, `has ${fewer} test${fewer === 1 ? '' : 's'} fewer`);
        const before = taken.filter(([, text]) => SKIPS.test(text)).length;
        const skips = added.filter(([, text]) => SKIPS.test(text));
        for (const [line, text] of skips.slice(before)) add('test', file, line, /\.only\b|\bf(?:it|describe)\b/.test(text) ? 'runs only this one, and leaves out all others' : 'is skipped');
      }
    }
    if (STEERS.test(file.toLowerCase()) || STEERS.test(file)) add('steers', file, null, `${gone ? 'was deleted. It tells' : isNew ? 'is new. It tells' : 'changed. It tells'} agents what to do, or runs by itself`);
    else if (SETTINGS.test(file)) add('steers', file, null, `${gone ? 'was deleted' : isNew ? 'is new' : 'changed'}: it decides what runs on a server, or at an install or commit`);
  }
  // A lock file that changes by itself can bring in another package than the list names.
  const lists = files.some(({ file }) => /(?:^|\/)package\.json$/.test(file) || LISTS.test(file) || /(?:^|\/)pnpm-workspace\.yaml$/.test(file));
  for (const { file } of files) if (LOCKS.test(file) && !lists) add('package', file, null, 'changed, and no list of packages did');
  return flags;
}

const KINDS = {
  key: 'Looks like a key or password. Is it real? Then it has to go, and be replaced where it came from',
  install: 'Runs by itself when someone installs this',
  package: 'Brings in other people\'s code. Was it asked for, and is it the one that was meant?',
  test: 'Tests that no longer run. Was that asked for?',
  steers: 'Changes what runs or tells agents what to do. Was that asked for?',
};
/** The flags in words, a few of each kind; '' without any. */
export function told(flags) {
  const parts = Object.entries(KINDS).flatMap(([kind, words]) => {
    const those = flags.filter((one) => one.kind === kind);
    if (!those.length) return [];
    return [`- ${words}:`, ...those.slice(0, MOST).map(({ file, line, words: what }) => `  ${JSON.stringify(line ? `${file}:${line}` : file)} ${what}`), ...(those.length > MOST ? [`  and ${those.length - MOST} more`] : [])];
  });
  return parts.length ? `Look at this first. A program found it in the changes, and it can be just what was asked for:\n${parts.join('\n')}` : '';
}

/** What security is about here, by what the code that changed says: [its name, where, what to ask]. */
const AREAS = [
  ['logins', /\b(?:log[_-]?in|log[_-]?out|sign[_-]?(?:in|up|out)|session|cookie|password|passwd|oauth|oidc|saml|jwt|csrf|authenticat\w*|credential\w*|bcrypt|argon2|scrypt)\b|(?:auth|login|session|cookie|password)[A-Z]\w*\(|\b(?:set|get)(?:Session|Cookie)\b/i, 'can someone get in, or stay in, who shouldn\'t?'],
  ['permissions', /\b(?:permission\w*|authoriz\w*|authoris\w*|is[_-]?admin|role[s]?|owner[_-]?id|can[A-Z]\w+\(|access[_-]?control|acl|rbac|forbidden|policy|policies|grant\w*|tenant\w*|row level security)\b|\b40[13]\b/i, 'can someone see or change what belongs to another?'],
  ['payments', /\b(?:stripe|paypal|payment\w*|checkout|invoice\w*|refund\w*|subscription\w*|price[_-]?id|amount(?:_cents|Cents)?|currency|billing|charge[sd]?)\b/i, 'can someone pay less, pay twice, or get it without paying?'],
  ['what users type', /\b(?:innerHTML|outerHTML|dangerouslySetInnerHTML|insertAdjacentHTML|document\.write|v-html|req(?:uest)?\.(?:body|query|params|headers)|c\.req\.|formData|searchParams|eval\(|new Function\(|JSON\.parse|sql`|raw\(|\.query\(|execute\(|deseriali[sz]e|yaml\.load|pickle)\b|innerHTML|@html|\beval\(|\.query\(|new Function\(/i, 'what happens with text that was made to do harm, such as script or SQL in it?'],
  ['file paths', /\b(?:readFile\w*|writeFile\w*|createReadStream|createWriteStream|sendFile|unlink\w*|rmSync|rmdir\w*|rm\(|mkdir\w*|rename(?:Sync)?\(|copyFile\w*|path\.(?:join|resolve)|os\.path|shutil|open\(|upload\w*|extract(?:all)?\(|symlink\w*)/i, 'can a name with ".." or a link lead out of the folder?'],
  ['shell commands', /\b(?:child_process|exec(?:File|Sync|FileSync)?\(|spawn(?:Sync)?\(|execa|shell:\s*true|subprocess|os\.system|popen|Runtime\.getRuntime|proc_open|system\()/i, 'can text from outside become part of a command?'],
  ['secrets', /\b(?:secret\w*|api[_-]?key\w*|access[_-]?key\w*|private[_-]?key\w*|token\w*|encrypt\w*|decrypt\w*|createHmac|createCipher\w*|process\.env|os\.environ|getenv)\b/i, 'can it end up in a log, an answer, a page or the repository?'],
  ['the network', /\b(?:fetch\(|axios|https?\.(?:get|request|createServer)|XMLHttpRequest|WebSocket|cors|Access-Control-\w+|webhook\w*|redirect\w*|createServer|listen\(|urllib|requests\.(?:get|post)|rejectUnauthorized|http\.Client)/i, 'can someone make it call an address of their choice, or call it themselves?'],
];
const WORDS = /^\s*(?:\/\/|\/?\*|#(?!\[|include)|<!--|--\s)/; // a remark is no code
/** The areas that the code of this change touches, so not its tests and documents: [[name, question]]. */
export function touches(files) {
  const lines = files.filter(({ file }) => CODE.test(file) && !isAside(file)).flatMap(({ added, taken }) => [...added, ...taken]).map(([, text]) => text.slice(0, 2000)).filter((text) => !WORDS.test(text) && !/^\s*(?:import\b.*\bfrom\b|export \* from)/.test(text));
  const text = lines.join('\n');
  return AREAS.filter(([, form]) => form.test(text)).map(([name, , question]) => [name, question]);
}
/** The question for whoever checks, or '' when nothing of that is touched. */
export function asked(areas) {
  if (!areas.length) return '';
  return `This touches ${areas.map(([name]) => name).join(', ')}. So ask one thing more: ${areas.slice(0, 3).map(([, question]) => question).join(' ')} Try it with one input that someone would send to do harm. A real way in is a reason to send it back, with that input. Somewhere in what you write, have one line: "Security: looked at …; not looked at …". Don't call it secure or safe.`;
}

/** Everything above for the changes between two commits. */
export function look(log, base, commit, { own = [] } = {}) {
  if (!base) return { flags: [], areas: [], failed: true };
  const { ok, out } = log.git(['-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--find-renames', '--no-relative', base, commit, '--'], { allow: true, maxBuffer: BIG });
  if (!ok) return { flags: [], areas: [], failed: true };
  const files = filesOf(out);
  const at = (one) => (file) => { const got = log.git(['cat-file', 'blob', `${one}:${file}`], { allow: true }); return got.ok ? got.out : null; };
  return { flags: flagsIn(files, { read: at(commit), readOld: at(base), own }), areas: touches(files) };
}
