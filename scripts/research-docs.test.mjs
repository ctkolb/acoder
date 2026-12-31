// The public boundary of the research records (v0.4.6, D-120): the files under docs/research/ and the decisions entries from D-120 on
// hold no amount of money but the approved ceiling, and that one only where it is stated as the ceiling or as the start rule's bound; no home, mailbox or cells path, no session or thread id and no tag of a replay cell.
// The patterns see the usual written forms only. A figure written without a currency is not seen: the review checks the figure list.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeTemp, removeTree, withCleanup } from './test-helpers/test-temp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RESEARCH = 'docs/research';
const DECISIONS = 'docs/decisions.md';
const PROTOCOL = 'docs/research/v0.4.6/protocol-71.md';
const FIRST_SCANNED_DECISION = 120;
const CEILING_USD = 120;

const NUMBER = String.raw`(?:\d(?:[\d,]*\d)?(?:\.\d+)?|\.\d+)[kKmM]?`;
const SIGN = String.raw`US\$|[$€£¥]`;
const CODE = String.raw`USD|EUR|GBP|CHF`;
const WORD = String.raw`US dollars?|dollars?|euros?|cents?`;
const AMOUNTS = [
  new RegExp(String.raw`(?<currency>${SIGN}|\b(?:${CODE})\b)\s*(?<value>${NUMBER})`, 'g'),
  new RegExp(String.raw`(?<![\d.,])(?<value>${NUMBER})[ \t-]*(?<currency>(?:${CODE}|${WORD})\b)`, 'gi'),
];
const IN_USD = /^(?:US\$|\$|USD|US dollars?|dollars?)$/i;
// The text before the ceiling on its line: "(The) ceiling is", "Budget ceiling:", or one of the two bounds of the start rule.
// The same figure anywhere else is another field, a session cap or a planned amount, and private.
const CEILING_STATED = /(?:(?:^[- ]*|[.;:*] +)(?:the |budget )?ceiling(?: is|:)|(?:\+ the grading caps not yet used|\bspend \+ its cap) <=) *$/i;
const OTHER_KINDS = [
  ['home-path', /\/(?:Users|home)\/[^\s/`'"|)]+|(?<![\w~])~\/|\$\{?HOME\b|[A-Za-z]:\\Users\\/g],
  ['mailbox-path', /agent-mailbox|acoder-v\d+-cells|\barchive\/acoder-v/g],
  ['session-id', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:sess|session|thread|msg|req|resp|toolu)_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{8,}|\brollout-\d{4}-\d{2}-\d{2}T/gi],
  ['replay-tag', /\bacoder-X\d+-/g],
];

function findings(text) {
  const found = [];
  for (const pattern of AMOUNTS) {
    for (const match of text.matchAll(pattern)) {
      const { currency, value } = match.groups;
      const before = text.slice(text.lastIndexOf('\n', match.index) + 1, match.index);
      const ceiling = IN_USD.test(currency) && /^[\d.]+$/.test(value) && Number(value) === CEILING_USD && CEILING_STATED.test(before);
      if (!ceiling) found.push({ kind: 'amount', match: match[0] });
    }
  }
  for (const [kind, pattern] of OTHER_KINDS) for (const match of text.matchAll(pattern)) found.push({ kind, match: match[0] });
  return found;
}

// Every file under docs/research/, its name included, and the decisions file from the first entry of D-120 or later to its end.
function publicTexts(root) {
  const texts = [];
  const research = path.join(root, RESEARCH);
  if (fs.existsSync(research)) {
    for (const entry of fs.readdirSync(research, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const file = path.join(entry.parentPath, entry.name);
      const name = path.relative(root, file).split(path.sep).join('/');
      assert.ok(entry.isFile(), `${name} is a plain file`);
      texts.push({ name, text: `${name}\n${fs.readFileSync(file, 'utf8')}` });
    }
  }
  const decisions = fs.readFileSync(path.join(root, DECISIONS), 'utf8');
  const first = [...decisions.matchAll(/^## D-(\d+)\b/gm)].find(match => Number(match[1]) >= FIRST_SCANNED_DECISION);
  if (first !== undefined) texts.push({ name: DECISIONS, text: decisions.slice(first.index) });
  return texts;
}

const scan = root => publicTexts(root).flatMap(({ name, text }) => findings(text).map(finding => ({ file: name, ...finding })));

// The synthetic leaks are put together here, so that this file itself holds no amount, path or id as written text.
const UUID = ['0f3a9c1d', '7b2e', '4c58', '9a0f', '1234567890ab'].join('-');
const LEAKS = [
  ['amount', `It costs ${'$'}7 each.`],
  ['amount', `The sum is ${['77', 'USD'].join(' ')}.`],
  ['home-path', ['', 'Users', 'someone', 'Local'].join('/')],
  ['home-path', ['~', '.codex'].join('/')],
  ['mailbox-path', ['agent', 'mailbox'].join('-')],
  ['mailbox-path', ['acoder', 'v000', 'cells'].join('-')],
  ['session-id', `Session ${UUID} ended.`],
  ['session-id', ['thread', 'a1b2c3d4e5f6'].join('_')],
  ['replay-tag', ['acoder', 'X07', 'R', 'CODE', 'r412'].join('-')],
];

test('I-9: the scan reads a leak of each kind in docs/research/ and in a decisions entry from D-120 on, and nowhere else', async () => {
  const root = makeTemp('research-docs-');
  await withCleanup(() => {
    const write = (file, text) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    const all = LEAKS.map(([, leak]) => leak).join('\n');
    const older = `# Decisions\n\n## D-119 (2026-12-29): older\n\n${all}\n\n`;
    write(DECISIONS, older);
    write('docs/notes.md', all);
    write(`${RESEARCH}/v0.0.0/clean.md`, `The ceiling is ${CEILING_USD} USD.\n`);
    assert.deepEqual(scan(root), [], 'an older entry and a file outside docs/research/ are not scanned');
    for (const [kind, leak] of LEAKS) {
      write(`${RESEARCH}/v0.0.0/deep/leak.txt`, `${leak}\n`);
      write(DECISIONS, older);
      assert.deepEqual(scan(root).map(found => [found.file, found.kind]), [[`${RESEARCH}/v0.0.0/deep/leak.txt`, kind]], `under docs/research/: ${kind}`);
      fs.rmSync(path.join(root, `${RESEARCH}/v0.0.0/deep/leak.txt`));
      for (const heading of ['## D-120 (2026-12-29): first', '## D-121 (2026-12-30): later\n\ntext\n\n## A heading inside it']) {
        write(DECISIONS, `${older}${heading}\n\n${leak}\n`);
        assert.deepEqual(scan(root).map(found => [found.file, found.kind]), [[DECISIONS, kind]], `${heading}: ${kind}`);
      }
    }
    write(DECISIONS, older);
    write(`${RESEARCH}/${LEAKS.at(-1)[1]}.md`, 'clean text\n');
    assert.deepEqual(scan(root).map(found => found.kind), ['replay-tag'], 'a file name is scanned');
  }, [() => removeTree(root)]);
  assert.equal(fs.existsSync(root), false, 'the fixture folder is gone');
});

test('I-9: the ceiling is the one amount that passes', () => {
  const d = '$';
  const passes = ['120 USD', '120.00 USD', 'USD 120', `${d}120`, `US${d} 120.00`, '120 dollars'].map(amount => `The ceiling is ${amount}.`);
  // The other forms in which the public records state it.
  passes.push(
    '- Budget ceiling: 120 USD list-price equivalent.',
    '**Budget:** the ceiling is 120 USD; planned amount: private.',
    'Budget. The ceiling is 120 USD list-price equivalent.',
    'spend so far + its cap + the grading caps not yet used <= 120 USD.',
    'A grading session starts only when spend + its cap <= 120 USD.',
  );
  for (const text of passes) assert.deepEqual(findings(text), [], text);
  const refused = [`${d}119`, `${d}120.50`, `${d}120k`, `${d}1,200`, '120,000 USD', '1200 USD', '13 USD', 'USD 77', '77-dollar', '7 cents', '€120', '120 EUR', '£7', `US${d}9.00`].map(amount => `The ceiling is ${amount}.`);
  refused.push(`The ceiling is 120 USD and an example costs ${['7', 'USD'].join(' ')}.`);
  for (const text of refused) assert.deepEqual(findings(text).map(found => found.kind), ['amount'], text);
});

test('I-9: a fraction without a leading digit is an amount', () => {
  const d = '$';
  for (const text of [`A synthetic cost is ${d}.83.`, `A synthetic cost is ${['.83', 'USD'].join(' ')}.`, `A synthetic cost is ${['USD', '.83'].join(' ')}.`]) {
    assert.deepEqual(findings(text).map(found => found.kind), ['amount'], text);
  }
});

test('I-9: another money field equal to the ceiling is an amount', () => {
  for (const text of [
    '120 USD',
    'The ceiling is 120 USD; the synthetic session cap is 120 USD.',
    'The session cap ceiling is 120 USD.',
    '- Planned amount: 120 USD.',
    'Each session cap <= 120 USD.',
  ]) {
    assert.deepEqual(findings(text).map(found => found.kind), ['amount'], text);
  }
});

test('I-9: counts, commit ids, hashes, placeholders and model names are no leak', () => {
  const text = [
    '36 sessions, 36 arm cells, 4 Sol and 2 Opus; over 272,000 tokens; at most 1 MiB; codex-cli 0.179.0; GPT-6.2 Sol',
    '62c629d93ea239d25737d61a3d8d2132f09733bd 193a1525d192ea1e0b3b7ae4f7ce9d39a3e04fa0d5a40122b7d89d8cb25828fc',
    '`acoder-X<nn>-R-CODE-r<nnn>` `<cell>/orchestrator/tickets.json` `checkpoint-<tag>.json` session_id thread id $TMPDIR `$` docs/research/v0.4.6/',
  ].join('\n');
  assert.deepEqual(findings(text), []);
});

const read = file => (fs.existsSync(path.join(ROOT, file)) ? fs.readFileSync(path.join(ROOT, file), 'utf8') : '');

test('I-9: the research records and the decisions entries from D-120 on hold nothing private', () => {
  const names = publicTexts(ROOT).map(entry => entry.name);
  assert.ok(names.includes(PROTOCOL), `the scan reads ${PROTOCOL}`);
  assert.ok(names.includes(DECISIONS), 'the scan reads the decisions entries from D-120 on');
  assert.deepEqual(scan(ROOT), []);
});

test('D-120 names the protocol by the sha256 of its bytes, states the ceiling and keeps the planned amount private', () => {
  const entry = /^## D-120 \([0-9-]+\):[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m.exec(read(DECISIONS))?.[0] ?? '';
  assert.notEqual(entry, '', 'D-120 is there');
  const bytes = read(PROTOCOL);
  assert.notEqual(bytes, '', `${PROTOCOL} is there`);
  const sha = createHash('sha256').update(bytes).digest('hex');
  assert.ok(entry.includes(PROTOCOL), 'D-120 names the file');
  assert.ok(entry.includes(`sha256 \`${sha}\``), `D-120 names the sha256 ${sha}`);
  assert.ok(entry.includes(`${CEILING_USD} USD`), 'D-120 states the ceiling');
  assert.ok(entry.includes('planned amount: private'), 'D-120 keeps the planned amount private');
});
