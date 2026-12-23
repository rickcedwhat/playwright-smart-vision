import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  existsSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stage, message } from './site.mjs';
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'psv-pages-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'site'),
    src = join(dir, 'build');
  mkdirSync(root);
  mkdirSync(src);
  const put = (file, text) => writeFileSync(join(src, file), text);
  put('index.html', '<script src="./demo.js"></script>');
  put('demo.js', 'one');
  put('guide.html', 'guide');
  stage(root, src, 'production');
  return { root, src, put };
}
test('update one preview, release production and clean up without losing another PR', (t) => {
  const { root, src, put } = fixture(t);
  put('demo.js', 'two');
  assert.deepEqual(
    stage(root, src, 'preview', '11').map((r) => r.file),
    ['index.html'],
  );
  put('guide.html', 'second');
  stage(root, src, 'preview', '12');
  rmSync(join(src, 'demo.js'));
  stage(root, src, 'preview', '11');
  assert(!existsSync(join(root, 'pr-preview/pr-11/demo.js')));
  put('guide.html', 'live');
  stage(root, src, 'production');
  stage(root, src, 'remove', '11');
  assert(!existsSync(join(root, 'pr-preview/pr-11')));
  assert.equal(readFileSync(join(root, 'pr-preview/pr-12/guide.html'), 'utf8'), 'second');
  assert.equal(readFileSync(join(root, 'guide.html'), 'utf8'), 'live');
});
test('only link to versions that exist', (t) => {
  const { root, src, put } = fixture(t);
  rmSync(join(src, 'guide.html'));
  put('new.html', 'new');
  put('index.html', 'changed');
  const rows = stage(root, src, 'preview', '8');
  const comment = message('https://example.org/project/', '8', '123456789', rows);
  assert.match(comment, /pr-8\/compare.html#index.html/);
  assert.match(comment, /pr-8\/new.html/);
  assert(!comment.includes('pr-8/guide.html'));
  assert(!comment.includes('project/new.html'));
  assert.match(comment, /1234567/);
});
test('reject unexpected artifact entries and invalid PR folders', (t) => {
  const { root, src } = fixture(t);
  assert.throws(() => stage(root, src, 'remove', '../'), /Invalid/);
  symlinkSync('index.html', join(src, 'link.html'));
  assert.throws(() => stage(root, src, 'preview', '9'), /Unexpected/);
});

test('production refreshes the shared pages of every retained preview', (t) => {
  const { root, src, put } = fixture(t);
  put('new.html', 'preview');
  const comparisons = ['7', '8'].map((pr) => {
    stage(root, src, 'preview', pr);
    return () => readFileSync(join(root, 'pr-preview', 'pr-' + pr, 'compare.html'), 'utf8');
  });
  for (const html of comparisons) {
    assert.match(html(), /"guide\.html"/);
    assert.doesNotMatch(html(), /"new\.html"/);
  }
  rmSync(join(src, 'guide.html'));
  put('new.html', 'production');
  stage(root, src, 'production');
  for (const html of comparisons) {
    assert.doesNotMatch(html(), /"guide\.html"/);
    assert.match(html(), /"new\.html"/);
  }
});
