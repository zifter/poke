"""The recognition benchmark: binder page metrics, labeling real pages (binders.json), a draft from R2 labels.
No Node or images — only the computation on fake run results."""
from pathlib import Path
import json, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import recog_bench as rb  # noqa: E402


def card(cid, ok=True, found=True):
    if not found:
        return {'id': cid, 'iou': 0}
    return {'id': cid, 'iou': 0.9, 'd': 30, 'second': 80, 'better': 0 if ok else 1,
            'top': [[cid, 30], ['x-1', 80]] if ok else [['x-1', 20], [cid, 30]]}


def page_metrics():
    pages = [
        ({'type': 'binder'}, {'file': 'a', 'tDetect': 100, 'tMatch': 200, 'dets': 9, 'shown': 9,
                               'fp': [{'inferred': True, 'id': 'y-1', 'd': 70}],
                               'cards': [card('s-1'), card('s-2'), card('s-3', ok=False), card('s-4', found=False)]}),
        ({'type': 'binder'}, {'file': 'b', 'tDetect': 50, 'tMatch': 50, 'dets': 2, 'shown': 2, 'fp': [],
                               'cards': [card('s-5'), card('s-6')]}),
    ]
    m = rb.page_metrics(pages)
    assert m['pages'] == 2 and m['cards'] == 6, m
    assert abs(m['recall'] - 5 / 6) < 1e-9 and abs(m['correct'] - 4 / 6) < 1e-9, m
    assert m['false_pos'] == 1 and m['fp_inferred'] == 1 and m['fp_per_page'] == 0.5, m
    assert abs(m['precision'] - 4 / 11) < 1e-9 and m['perfect_pages'] == 0.5, m
    assert m['page_ms_median'] == 300 and m['page_ms_p90'] == 300, m
    # The summary: pages separately; binder-real does not count as synthetic.
    samples = [{'type': 'binder', 'file': 'a'}, {'type': 'binder-real', 'file': 'b'}]
    s = rb.summarize(samples, [pages[0][1], pages[1][1]])
    assert set(s['pages']) == {'binder', 'binder-real'}, s['pages']
    assert s['all_synthetic']['cards'] == 4 and s['by_type']['binder-real']['cards'] == 2, s['all_synthetic']
    txt = '\n'.join(rb.page_report(s['pages'], {'binder': {**m, 'recall': 0.5, 'false_pos': 3}}))
    assert 'binder-real' in txt and '75.0+25.0' in txt and '1-2' in txt, txt
    print('PASS: binder pages: found, correct, false positives (empty pockets), precision of what is shown, time; the difference from the baseline')


def labels():
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        rb.BENCH, rb.BINDER_DIR, rb.PHOTOS = tmp / 'bench', tmp / 'binders', tmp / 'photos'
        rb.BENCH.mkdir()
        rb.BINDER_DIR.mkdir()
        (rb.BINDER_DIR / 'p1.jpg').write_bytes(b'x')
        (rb.BENCH / 'binders.json').write_text(json.dumps({'samples': [
            {'file': 'p1.jpg', 'cards': [{'id': 'a-1', 'box': [0, 0, 300, 300]}]},
            {'file': 'p2.jpg', 'cards': [], 'check': True},
            {'file': 'gone.jpg', 'cards': []}]}))
        got = rb.binder_samples()
        assert [(g['file'], g['type']) for g in got] == [('p1.jpg', 'binder-real')], got
        # "Add" labels from R2 with 4+ cards → a page; "Wrong card" is not taken; a single photo is not.
        d = rb.PHOTOS / 'photos/cards/2026/12/09'
        d.mkdir(parents=True)
        items = [{'card_id': f'sv1-{i}', 'box': [0, i, 100, i + 50], 'checked': True, 'wrong': False} for i in range(5)]
        items.append({'card_id': 'sv1-99', 'box': [1, 1, 2, 2], 'checked': False, 'wrong': True})
        (d / 'page.json').write_text(json.dumps({'kind': 'cards', 'outcome': 'added', 'items': items}))
        (d / 'one.json').write_text(json.dumps({'kind': 'cards', 'outcome': 'added', 'items': items[:1]}))
        (rb.BINDER_DIR / 'p1.jpg').unlink()  # no new photos — Node does not start
        rb.draft_binders(None)
        lab = json.loads((rb.BENCH / 'binders.json').read_text())
        new = [s for s in lab['samples'] if s.get('key')]
        assert len(new) == 1 and new[0]['key'] == 'cards/2026/12/09/page.jpg' and not new[0]['check'], new
        assert [c['id'] for c in new[0]['cards']] == [f'sv1-{i}' for i in range(5)], new[0]
        rb.draft_binders(None)  # a repeat run does not duplicate
        assert len([s for s in json.loads((rb.BENCH / 'binders.json').read_text())['samples'] if s.get('key')]) == 1
    print('PASS: binders.json: drafts (check) and missing photos are skipped; pages from R2 labels without duplicates')


if __name__ == '__main__':
    page_metrics()
    labels()
