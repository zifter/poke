"""An isolated Android setup: the public catalog, an empty collection, a delayed pull.
python3 tools/serve_lookup_test.py /path/to/pull.json --port 8766
Open /setup.html on a separate test origin. Does not connect the real spreadsheet.
"""
import argparse
import json
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

args = argparse.ArgumentParser()
args.add_argument('pull')
args.add_argument('--port', type=int, default=8766)
args.add_argument('--delay', type=float, default=15)
opts = args.parse_args()
raw = json.loads(Path(opts.pull).read_text())
# Deliberately do not return the collection or any user settings from pull.
data = {k: raw[k] for k in ('catalog', 'catalogCols', 'sets', 'dex')}
root = Path(__file__).resolve().parents[1] / 'web'
setup = '''<!doctype html><meta name="viewport" content="width=device-width"><p id="status">Preparing test catalog…</p>
<script type="module">
import {idb,setMeta} from './core.js';
const d=await (await fetch('/fixture.json')).json();
for(const store of ['catalog','cards','meta'])await idb.clear(store);
await idb.putMany('catalog',d.catalog.map(r=>({...Object.fromEntries(d.catalogCols.map((c,i)=>[c,r[i]])),id:r[0]})));
await setMeta('sets',d.sets);await setMeta('dex',d.dex);
await setMeta('syncUrl',location.origin+'/api');await setMeta('token','emulator-test');
location.replace('/');
</script>'''
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(root), **kw)
    def respond(self, payload, mime='application/json'):
        body=payload.encode() if isinstance(payload,str) else json.dumps(payload).encode()
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def do_GET(self):
        if self.path=='/setup.html':return self.respond(setup,'text/html; charset=utf-8')
        if self.path=='/fixture.json':return self.respond(data)
        return super().do_GET()
    def do_POST(self):
        if self.path!='/api':return self.send_error(404)
        req=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if req.get('token')!='emulator-test':return self.respond({'ok':False,'error':'bad token'})
        if req['action']=='settings':return self.respond({'ok':True,'settings':None})
        if req['action']=='pull':
            time.sleep(opts.delay)
            return self.respond({'ok':True,'serverTime':int(time.time()*1000),'catalog':[], 'catalogCols':data['catalogCols'],'cards':[],'sets':data['sets'],'dex':data['dex'],'jobs':{}})
        if req['action']=='history':return self.respond({'ok':True,'history':[]})
        return self.respond({'ok':False,'error':'test server is read-only'})
print(f'Test catalog at http://localhost:{opts.port}/setup.html', flush=True)
ThreadingHTTPServer(('127.0.0.1',opts.port),Handler).serve_forever()
