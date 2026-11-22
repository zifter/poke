"""Изолированная проверка реального IndexedDB/синхронизации на Android.
Не обращается к Google; изменения существуют только в памяти тестового сервера.
python3 tools/serve_activity_test.py /path/to/pull.json --port 8767
Открыть /test.html; /result возвращает результат проверки браузера.
"""
import argparse,json,time,threading
from pathlib import Path
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
parser=argparse.ArgumentParser();parser.add_argument('pull');parser.add_argument('--port',type=int,default=8767);args=parser.parse_args()
raw=json.loads(Path(args.pull).read_text());fixture={k:raw[k] for k in ('catalog','catalogCols','sets','dex')}
root=Path(__file__).resolve().parents[1]/'web'
state={'cards':{},'events':{},'lose':True,'result':None};lock=threading.Lock()
page='''<!doctype html><meta name="viewport" content="width=device-width"><h1 id="result">Проверка журнала…</h1><a href="/">Открыть приложение</a><script type="module">
import {idb,setMeta,loadAll,S,addCards,removeOne,setBinder,commitRowsActivity} from './core.js';
import {sync} from './net.js';
const check=(v,m)=>{if(!v)throw Error(m)};
try {
 for(const store of ['cards','catalog','meta','activity'])await idb.clear(store);
 const d=await(await fetch('/fixture.json')).json();
 await idb.putMany('catalog',d.catalog.map(r=>({...Object.fromEntries(d.catalogCols.map((k,i)=>[k,r[i]])),id:r[0]})));
 await setMeta('sets',d.sets);await setMeta('dex',d.dex);await setMeta('syncUrl',location.origin+'/api');await setMeta('token','test-only');await loadAll();
 let failed=false;try{await commitRowsActivity([{uid:'rollback'}],[{id:'uncloneable',bad:()=>{}}]);}catch{failed=true}
 check(failed && !(await idb.get('cards','rollback')),'atomic rollback');
 const card=S.byId.get('pgo-17')||S.catalog.find(c=>c.dex && c.name==='Blastoise');check(card,'fixture card');
 await addCards([{card,qty:2,binder:true}]);const first=S.cards.find(c=>c.card_id===card.id);await removeOne(first.uid);
 await addCards([{card,variant:'holo',qty:1,binder:false}]);const holo=S.cards.find(c=>c.variant==='holo');await setBinder(holo.uid);
 check(S.activity.length===4,'four actions');const binder=S.activity.find(e=>e.action==='binder');check(binder.details.changes.length===2,'both binder rows');
 await addCards([{card,qty:1},{card,qty:1,variant:'reverse'}]);check(S.activity.some(e=>e.action==='batch'),'batch group');
 try{await sync();throw Error('expected lost reply')}catch(e){check(e.message!=='expected lost reply','lost reply simulated')}
 check((await idb.all('activity')).some(e=>e.dirty),'pending after lost reply');await sync();
 check((await idb.all('activity')).every(e=>!e.dirty),'acknowledged journal');
 let server=await(await fetch('/state')).json();check(new Set(server.ids).size===server.ids.length,'server dedup');check(server.ids.length===S.activity.length,'all history mirrored');
 await fetch('/remote',{method:'POST',body:JSON.stringify({uid:holo.uid})});await sync();
 check(S.cards.find(c=>c.uid===holo.uid).qty===8,'remote row applied');check(S.activity.some(e=>e.device_id==='other-device'),'remote event received');
 await addCards([{card,variant:'holo',qty:1}]);await fetch('/remote',{method:'POST',body:JSON.stringify({uid:holo.uid})});await sync();
 check(S.activity.some(e=>e.category==='sync'&&e.details.conflicts===1),'conflict recorded');
 check(S.activity.filter(e=>e.action==='error').every(e=>!JSON.stringify(e).includes('test-only')),'no token in errors');
 const count=S.activity.length;await loadAll();check(S.activity.length===count,'history persists across reload');
 document.querySelector('#result').textContent='PASS: атомарность, пачка, биндер, потеря ответа, повтор, другое устройство, конфликт, офлайн-копия';
 await fetch('/result',{method:'POST',body:JSON.stringify({ok:true,count})});
}catch(e){document.querySelector('#result').textContent='FAIL: '+e.message;await fetch('/result',{method:'POST',body:JSON.stringify({ok:false,error:e.stack})});}
</script>'''
class Handler(SimpleHTTPRequestHandler):
 def __init__(self,*a,**kw):super().__init__(*a,directory=str(root),**kw)
 def respond(self,value,mime='application/json',code=200):
  body=(value if isinstance(value,str) else json.dumps(value)).encode();self.send_response(code);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(body)
 def do_GET(self):
  if self.path=='/test.html':return self.respond(page,'text/html; charset=utf-8')
  if self.path=='/fixture.json':return self.respond(fixture)
  if self.path=='/state':return self.respond({'ids':list(state['events'])})
  if self.path=='/result':return self.respond(state['result'])
  return super().do_GET()
 def do_POST(self):
  req=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  with lock:
   now=int(time.time()*1000)
   if self.path=='/result':state['result']=req;print('BROWSER RESULT',req,flush=True);return self.respond({'ok':True})
   if self.path=='/remote':
    row=state['cards'][req['uid']];old=dict(row);row.update(qty=8,updated_at=max(now,int(row['updated_at'])+10000));eid='remote-'+str(row['updated_at'])
    state['events'][eid]={'id':eid,'group_id':eid,'occurred_at':now,'received_at':now,'device_id':'other-device','category':'collection','action':'edit','details':{'changes':[{'uid':row['uid'],'card_id':row['card_id'],'name':row['name'],'set_id':row['set_id'],'number':row['number'],'before':old,'after':row}]}}
    return self.respond({'ok':True})
   if self.path!='/api' or req.get('token')!='test-only':return self.respond({'ok':False},code=403)
   out={'ok':True,'serverTime':now};action=req['action']
   if action=='settings':out['settings']=None
   elif action=='push':
    out.update(accepted=0,conflicts=0)
    for row in req['rows']:
     old=state['cards'].get(row['uid'])
     if old and old['updated_at']>row['updated_at']:out['conflicts']+=1
     else:state['cards'][row['uid']]=row;out['accepted']+=1
   elif action=='pull':out.update(cards=list(state['cards'].values()),catalog=[],catalogCols=fixture['catalogCols'],sets=fixture['sets'],dex=fixture['dex'],jobs={})
   elif action=='activityPush':
    for event in req['events']:state['events'].setdefault(event['id'],{**event,'received_at':now,'dirty':0})
    if state['lose']:state['lose']=False;return self.respond({'ok':False},code=503)
    out['ids']=[e['id'] for e in req['events']]
   elif action=='activityPull':
    events=list(state['events'].values());cursor=req.get('cursor',0);part=events[cursor:cursor+200];out.update(events=part,cursor=cursor+len(part),more=cursor+len(part)<len(events))
   else:return self.respond({'ok':False,'error':'unsupported test action'})
   self.respond(out)
print(f'http://localhost:{args.port}/test.html',flush=True)
ThreadingHTTPServer(('127.0.0.1',args.port),Handler).serve_forever()
