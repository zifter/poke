"""The user's Drive spreadsheet name (Node, offline).

New sheets are created as "Poke Collection". A sheet found by the appProperties marker that still has the old default name
is renamed once with a single Drive files.update; a sheet the user renamed by hand is left alone; a Drive error never fails
the call and is retried on a later sync only when it is transient. The lookup itself never depends on the name.
"""
import pathlib
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]

TEST = r'''
import assert from 'node:assert/strict';
const C = await import(process.argv[2]);
assert.equal(C.SHEET_NAME, 'Poke Collection');
assert.equal(C.OLD_SHEET_NAME, 'Pokémon Collection');

const storage = () => { const v = new Map(); return { values: v, get: k => v.get(k), put: (k, x) => v.set(k, x) }; };
let calls, reply;
globalThis.fetch = async (url, options = {}) => {
  calls.push({ url: String(url), method: options.method || 'GET', body: options.body && JSON.parse(options.body) });
  return reply(String(url), options.method || 'GET');
};
const run = async (name, { status = 200, patchStatus = 200, throws = false } = {}) => {
  calls = [];
  reply = (url, method) => {
    if (throws) throw TypeError('network');
    if (method === 'PATCH') return new Response('{}', { status: patchStatus });
    return status === 200 ? Response.json({ name }) : new Response('{}', { status });
  };
  const s = storage();
  await C.renameDefaultSheet(s, 'tok', 'file-1');
  return s;
};

// The old default name: one name read, one PATCH with the new name.
let s = await run('Pokémon Collection');
assert.equal(calls.length, 2);
assert.match(calls[0].url, /\/drive\/v3\/files\/file-1\?fields=name$/);
assert.equal(calls[1].method, 'PATCH');
assert.match(calls[1].url, /\/drive\/v3\/files\/file-1\?/);
assert.deepEqual(calls[1].body, { name: 'Poke Collection' });
assert.equal(s.values.get('named'), 'file-1');
// Done once: the next sync makes no Drive calls.
calls = [];
await C.renameDefaultSheet(s, 'tok', 'file-1');
assert.equal(calls.length, 0);

// A name the user chose (and near-misses of the default) is never touched.
for (const name of ['My cards', 'Pokemon Collection', 'Pokémon Collection (old)', 'Poke Collection']) {
  s = await run(name);
  assert.equal(calls.length, 1, name);
  assert.equal(s.values.get('named'), 'file-1');
}

// Best effort: errors never throw; transient ones retry later, permanent ones are not retried every sync.
s = await run('', { throws: true });
assert.equal(s.values.has('named'), false);
s = await run('', { status: 503 });
assert.equal(s.values.has('named'), false);
s = await run('Pokémon Collection', { patchStatus: 500 });
assert.equal(s.values.has('named'), false);
s = await run('', { status: 404 });
assert.equal(s.values.get('named'), 'file-1');
s = await run('Pokémon Collection', { patchStatus: 403 });
assert.equal(s.values.get('named'), 'file-1');
console.log('sheet name ok');
'''


def test_sheet_name():
    with tempfile.TemporaryDirectory() as tmp:
        probe = pathlib.Path(tmp) / 'probe.mjs'
        probe.write_text(TEST)
        subprocess.run(['node', str(probe), (ROOT / 'worker/google-collection.js').as_uri()], check=True)


if __name__ == '__main__':
    test_sheet_name()
