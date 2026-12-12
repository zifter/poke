"""The studio's "How Poke saw it" view (web/recog-debug.js) and the pipeline trace hooks it reads (detect.js, phash.js,
page-scan.js). Synthetic images only.

  python3 tools/test_recog_debug.py   (needs Node.js, Pillow and numpy — the script restarts itself in tools/.venv)

Checks: a trace never changes the answer (detector, matching, the whole page scan, the sideways pass); the detector trace has
the working copy, edges, lines and every ranked frame with a fate, the final frames are the kept ones; the empty-pocket check
and matching drops (an insert) are recorded; explainFrame recomputes the hashed window, the 256-bit hash, the offsets, the
candidates and the checks with the pipeline's own thresholds and gives a decision code for each kind of frame; rectify; the
sideways pass records the turn that makes the cards upright (skipped without the image cache, like test_binder_recog.py).
"""
from pathlib import Path
import json, os, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
sys.path.insert(0, str(ROOT / 'tools'))
try:
    import numpy as np
    from PIL import Image
except ImportError:
    venv = ROOT / 'tools/.venv/bin/python'
    if not venv.exists():
        print('SKIP: needs Pillow and numpy (tools/.venv)')
        sys.exit(0)
    os.execv(str(venv), [str(venv), *sys.argv])

from test_binder_recog import card_pattern, insert_page, place, raw, sideways_job  # noqa: E402

JS = r'''
import fs from 'node:fs';
import assert from 'node:assert/strict';
const [webU, jobF] = process.argv.slice(2);
const D = await import(webU + 'detect.js'), P = await import(webU + 'phash.js'), S = await import(webU + 'page-scan.js');
const X = await import(webU + 'recog-debug.js');
const job = JSON.parse(fs.readFileSync(jobF, 'utf8'));
const load = f => JSON.parse(fs.readFileSync(new URL(f, webU), 'utf8'));
const index = P.withEnergy(P.withBacks(P.withStrip(P.withEmbed(P.parseIndex(load('phash.json')), load('embed.json')), load('strip.json')),
  load('backs.json')), load('energy.json'));
const pixels = j => { const raw = fs.readFileSync(j.raw), img = { data: raw, width: j.w, height: j.h, channels: 3 };
  return { img, gray: D.grayOf(raw, j.w, j.h, 3), w: j.w, h: j.h }; };
// Functions (visual.dist) and Maps are not compared: the visible answer is.
const plain = found => JSON.parse(JSON.stringify(found.map(f => ({ ...f, visual: { top: f.visual.top, number: f.visual.number, energy: f.visual.energy } }))));

// ---- A trace never changes the answer ----
const px = pixels(job.page);
{
  const a = D.detectCards(px.img), trace = {}, b = D.detectCards(px.img, { trace });
  assert.deepEqual(b, a, 'the detector answer with a trace');
  assert.equal(trace.work.planes.length, 3); assert.equal(trace.work.planes[0].length, trace.work.w * trace.work.h);
  assert.ok(Math.max(trace.work.w, trace.work.h) === D.WORK && trace.work.k < 1);
  assert.equal(trace.orient.length, trace.work.w * trace.work.h);
  assert.ok(trace.orient.some(v => v >= 0), 'edges');
  assert.ok(trace.lines.length > 6 && trace.lines.every(l => l.t >= 0 && l.t < 180 && l.votes > 0), 'lines');
  assert.ok(trace.total >= trace.frames.length && trace.frames.length > 9, 'ranked frames: ' + trace.frames.length);
  const fates = new Set(trace.frames.map(f => f.fate));
  for (const f of fates) assert.ok(X.FATES.includes(f), 'a known fate: ' + f);
  assert.ok(fates.has('kept') && fates.has('overlap'), [...fates].join());
  // Every final detection is a kept (or grid, or second-pass) frame of the trace.
  const finals = trace.frames.filter(f => ['kept', 'grid', 'second'].includes(f.fate));
  assert.equal(finals.length, a.length, 'final frames: trace ' + finals.length + ', detector ' + a.length);
  for (const det of a) assert.ok(finals.some(f => D.iou(D.bbox(f.quad), D.bbox(det.quad)) > 0.8), 'a final frame in the trace');
  // The empty pocket: dropped by its texture, recorded with the reference median.
  assert.ok(trace.pocket && trace.pocket.med > 0, 'pocket check: ' + JSON.stringify(trace.pocket));
  const empty = trace.frames.filter(f => f.fate === 'empty');
  assert.ok(empty.some(f => D.iou(D.bbox(f.quad), D.bbox(job.page.empty)) > 0.5), 'the empty pocket is an empty fate');
  for (const f of empty) assert.ok(f.tex < (f.was === 'grid' ? trace.pocket.ratio : trace.pocket.strict) * trace.pocket.med, 'empty: ' + f.tex);
  console.log(`PASS: detector trace — same answer, working copy ${trace.work.w}×${trace.work.h}, ${trace.lines.length} lines, ${trace.frames.length} of ${trace.total} frames with fates (${[...fates].join(', ')})`);
}
{
  const src = () => ({ index, ...P.photoSource(px.gray, px.w, px.h, px.img) });
  const dets = D.detectCards(px.img);
  const a = P.matchDetections(index, src(), dets), trace = {}, b = P.matchDetections(index, src(), dets, { trace });
  assert.deepEqual(plain(b), plain(a), 'matching with a trace');
  assert.equal(trace.dets.length, dets.length);
  for (const t of trace.dets) assert.ok(t.frames.length >= 3 && t.frames.every(c => Number.isFinite(c.d)) && t.frames.some(c => c.main), 'ranked frames per detection');
  const p1 = S.scanPage(index, px), tr = {}, p2 = S.scanPage(index, px, { trace: tr });
  assert.deepEqual(plain(p2.found), plain(p1.found), 'the page scan with a trace');
  assert.ok(tr.detect.frames && tr.match.dets, 'scanPage fills detect and match');
  console.log('PASS: matching and the page scan — the same answer with a trace; every detection keeps its ranked frames');
}

// ---- Explaining frames ----
{
  // The upright pass alone: random synthetic artwork matches nothing well, so the full scan would also try the sideways pass.
  const trace = { detect: {}, match: {} }, src = { index, ...P.photoSource(px.gray, px.w, px.h, px.img) };
  const page = { src, found: P.matchDetections(index, src, D.detectCards(px.img, { trace: trace.detect }), { trace: trace.match }) };
  const frames = X.debugFrames(page, trace);
  assert.equal(frames.filter(f => f.kind === 'final').length, page.found.length);
  const ins = frames.find(f => f.kind === 'dropped' && f.why === 'insert');
  assert.ok(ins && D.iou(D.bbox(ins.quad), D.bbox(job.page.insert)) > 0.5, 'the insert was dropped by matching: ' + JSON.stringify(frames.map(f => [f.kind, f.why])));
  const codes = new Set();
  for (const fr of frames) {
    const x = X.explainFrame(index, page.src, px.img, fr.quad, { frame: fr, trace, show: 100 });
    assert.equal(x.window.gray.length, P.MID[0] * P.MID[1]);
    assert.equal(x.hash.length, 16); assert.ok(x.hash.every(r => r.length === 16 && r.every(b => b === 0 || b === 1)));
    // The hash grid is the hash of the shown window.
    const bits = X.hashBits(P.dhashGray(x.window.gray));
    assert.deepEqual(bits, x.hash);
    assert.equal(x.offsets.length, P.OFFSETS.length);
    assert.ok(x.offsets.every(o => o.best >= 0 && o.best <= 256 && (o.top === null || o.top >= o.best)));
    assert.ok(x.top.length === 5 && x.top.every(t => t.hash >= 0 && t.combined >= 0));
    assert.equal(x.top[0].d, x.d); assert.equal(x.margin, x.top[1].d - x.top[0].d);
    assert.ok(x.back && x.back.max === P.BACK.max && x.insert.white === P.INSERT.white && x.pocket.strict === D.POCKET.strict);
    if (fr.kind === 'final' && !fr.f.kind) assert.equal(x.top[0].id, fr.f.visual.top[0].id, 'the explanation recomputes the same top-1');
    codes.add(x.decision.code);
  }
  assert.ok(codes.has('insert') && (codes.has('far') || codes.has('unsure') || codes.has('card')), [...codes].join());
  const drawn = X.explainFrame(index, page.src, px.img, job.page.cards[0], { show: 100 });
  assert.equal(drawn.decision.code, 'missed', 'a frame the detector did not give');
  const byBox = X.frameForBox(frames, [job.page.insertBox[1], job.page.insertBox[0], job.page.insertBox[3], job.page.insertBox[2]].map((v, i) => i % 2 ? v / px.w * 1000 : v / px.h * 1000), px.w, px.h);
  assert.equal(byBox?.why, 'insert', 'a pocket box finds its frame');
  console.log('PASS: explainFrame — hashed window, 256-bit grid, offsets, candidates, checks and decisions: ' + [...codes].join(', '));
}
{
  // decide(): every reason code from fake inputs.
  const base = { d: 40, margin: 20, top: [{ id: 'a-1' }], back: { d: 50 }, insert: { whiteOf: 0.8, colorOf: 0.05 }, pocket: { tex: 2, inferredMin: 5, foundMin: 3 } };
  const opt = { show: 100, confirm: 90, margin: 12 }, f = (d, extra = {}) => ({ kind: 'final', f: { visual: { top: [{ id: 'a-1', d }] }, ...extra } });
  assert.equal(X.decide(base, f(40), opt).code, 'card');
  assert.equal(X.decide({ ...base, margin: 3 }, f(40), opt).code, 'unsure');
  assert.equal(X.decide(base, f(120), opt).code, 'far');
  assert.equal(X.decide(base, f(120, { kind: 'back' }), opt).code, 'back');
  assert.equal(X.decide(base, { kind: 'dropped', why: 'insert', d: 70 }, opt).code, 'insert');
  assert.equal(X.decide({ ...base, insert: { whiteOf: 0.2, colorOf: 0 } }, { kind: 'dropped', why: 'insert', d: 80 }, opt).code, 'bare');
  assert.equal(X.decide(base, { kind: 'dropped', why: 'secondWeak', d: 80 }, opt).params.max, P.SECOND_MAX);
  assert.equal(X.decide(base, { kind: 'dropped', why: 'overlap' }, opt).code, 'overlap');
  assert.deepEqual(X.decide(base, { kind: 'empty', tex: 2, inferred: true }, opt), { code: 'empty', params: { tex: '2.0', min: '5.0' } });
  assert.equal(X.decide(base, null, opt).code, 'missed');
  // rectify: the card pattern comes back from its quad.
  const card = job.page.cards[1], r = X.rectify(px.img, card, 63, 88);
  assert.equal(r.data.length, 63 * 88 * 4);
  const at = (x, y) => [...r.data.slice((y * 63 + x) * 4, (y * 63 + x) * 4 + 3)];
  assert.deepEqual(at(1, 1).map(v => Math.abs(v - [230, 200, 60][at(1, 1).indexOf(v)]) < 40), [true, true, true], 'the border color: ' + at(1, 1));
  console.log('PASS: decide() reason codes, rectify');
}

// ---- The sideways pass ----
if (job.sideways) {
  const side = pixels(job.sideways), { page, trace } = X.traceScan(index, side);
  assert.ok(trace.sideways && trace.sideways.used, 'the sideways pass is used');
  assert.equal(trace.sideways.turn, 90, 'the cards are upright after a 90° clockwise turn');
  assert.ok(page.found.filter(f => f.sideways).every(f => f.turn === 90));
  const P2 = X.passOf(trace, 'sideways');
  assert.ok(P2.turned && P2.detect.frames.length > 0);
  // Mapped back, the sideways pass's kept frames lie on the cards of the original photo.
  const kept = P2.detect.frames.filter(f => f.fate === 'kept').map(f => D.bbox(P2.mapQuad(f.quad)));
  assert.ok(job.sideways.boxes.filter(b => kept.some(k => D.iou(k, b) > 0.5)).length >= 4, 'kept frames on the cards');
  const plainScan = S.scanPage(index, side);
  assert.deepEqual(plain(page.found), plain(plainScan.found), 'the sideways answer with a trace');
  const up = X.traceScan(index, pixels(job.upright));
  assert.equal(up.trace.sideways, undefined, 'an upright page has no sideways trace');
  console.log('PASS: sideways pass — used, turn 90°, frames map back onto the cards, the same answer with a trace');
} else console.log('SKIP: sideways pass with catalog cards (no image cache)');
'''


def page_job(d, rng):
    """A dark 3×3 binder page: seven synthetic cards, a printed insert and an empty pocket."""
    canvas = Image.new('RGB', (1000, 1300), (32, 33, 36))
    cards, insert, empty = [], None, None
    for k in range(9):
        x, y = 50 + (k % 3) * 315, 60 + (k // 3) * 410
        q = [[x, y], [x + 280, y], [x + 280, y + 390], [x, y + 390]]
        if k == 4:
            place(canvas, insert_page(rng), q)
            insert = q
        elif k == 8:
            empty = q   # the bare sheet: no card in the pocket
        else:
            place(canvas, card_pattern(rng), q)
            cards.append(q)
    xs, ys = [p[0] for p in insert], [p[1] for p in insert]
    return {**raw(canvas, d, 'page'), 'cards': cards, 'insert': insert, 'empty': empty, 'insertBox': [min(xs), min(ys), max(xs), max(ys)]}


def main():
    rng = np.random.default_rng(11)
    with tempfile.TemporaryDirectory() as d:
        job = {'page': page_job(d, rng)}
        job.update(sideways_job(d) or {})
        (Path(d) / 'job.json').write_text(json.dumps(job))
        (Path(d) / 'run.mjs').write_text(JS)
        r = subprocess.run(['node', str(Path(d) / 'run.mjs'), WEB.as_uri() + '/', str(Path(d) / 'job.json')], capture_output=True, text=True)
        sys.stdout.write(r.stdout)
        if r.returncode:
            sys.stderr.write(r.stderr)
            raise SystemExit('FAIL')


if __name__ == '__main__':
    main()
