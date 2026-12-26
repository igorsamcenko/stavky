// Запускає скрипт сторінки в Node без браузера й сторонніх пакетів: node --test test_page.mjs
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'

const html=readFileSync(new URL('./web/index.html',import.meta.url),'utf8')
const script=html.match(/<script>([\s\S]*)<\/script>/)[1]
const NOW=Date.parse('2026-12-26T18:00:00+02:00')
const line={key:'>2.5',market:.532,policy:'market-v3',odds:1.75,best:1.8,floor:1.9,p:[.58,.6],id:'x',div:'B1',season:'2627',home:'Gent',away:'Antwerp',start:'2026-12-27T19:30:00+02:00',date:'2026-12-27',seen:'2026-12-26T17:21+02:00'}
const report=(o={})=>({schema:2,policy:'market-v3',updated:'2026-12-26T17:45+02:00',prices:'2026-12-26T12:00+02:00',source_ok:true,matches:25,leagues:['B1'],errors:[],picks:[line],history:[line],
days:{'2026-12-26':{matches:12,noprice:1,noline:11,limit:0},'2026-12-27':{matches:13,noprice:0,noline:12,limit:0}},...o})

async function page({server,saved,snapshot,tab,filter,odds,stored={},now=NOW}={}){
class Clock extends Date{constructor(...a){a.length?super(...a):super(now)}static now(){return now}}
const calls=[]
const el=()=>({textContent:'',innerHTML:'',className:'',value:'',hidden:false,disabled:false,setAttribute(){},replaceChildren(...o){this.value=o[0].v}})
const E={},tabs=[el(),el(),el()],store={...stored,...(saved===undefined?{}:{stavky2:saved})}
const answer=d=>d===undefined?{ok:false}:{ok:true,json:async()=>JSON.parse(typeof d==='string'?d:JSON.stringify(d))}
const context={document:{hidden:false,getElementById:s=>E[s]??=el(),querySelectorAll:()=>tabs,querySelector:()=>null,addEventListener(){}},
Option:function(t,v){this.v=v},localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v},removeItem:k=>{delete store[k]}},
AbortSignal,Date:Clock,setInterval(){},fetch:async(u,o)=>{if(!u.includes('the-odds-api'))return answer(u.startsWith('.')?snapshot:server);calls.push({u,o});return odds(u,o)}}
vm.runInNewContext(script,context)
await new Promise(r=>setTimeout(r,20))
if(tab)tabs[tab].onclick()
if(filter){E.filter.value=filter;E.filter.onchange()}
return {status:E.status.textContent,bad:E.status.className==='bad',list:E.list?.innerHTML??'',info:E.info?.textContent,prices:E.prices?.hidden?'':E.prices?.textContent,stats:E.stats?.innerHTML,title:E.title?.textContent,store,E,tabs,calls,wait:()=>new Promise(r=>setTimeout(r,20))}}

test('картка показує мінімум від ринку',async()=>{
const p=await page({server:report(),tab:1})
assert.match(p.list,/від 1,90/);assert.match(p.list,/Середня ціна 1,75/);assert.match(p.list,/−6,9%/);assert.match(p.list,/для довідки/)
assert.equal(p.bad,false);assert.equal(p.prices,'')})
test('без моделі картка працює',async()=>{
const p=await page({server:report({picks:[{...line,p:null}]}),tab:1})
assert.match(p.list,/Gent/);assert.doesNotMatch(p.list,/для довідки/)})
test('стару ціну видно',async()=>{
assert.match((await page({server:report({prices:'2026-12-24T16:44+02:00'})})).prices,/24\.12 о 16:44, це 2 дн\. тому/)
assert.match((await page({server:report({prices:null})})).prices,/невідомий/)})
test('порожній день має причину',async()=>{
const p=await page({server:report()})
assert.match(p.list,/матчів: 12/);assert.match(p.list,/11 без лінії/);assert.match(p.list,/1 без цін/)})
test('збій джерела не схожий на порожній день',async()=>{
const p=await page({server:report({source_ok:false,errors:['x']})})
assert.match(p.list,/Це збій/);assert.equal(p.bad,true)})
test('історія рахує прибуток, перенесене не враховує',async()=>{
const h=[{...line,id:'1',odds:1.8,score:'2:1',hit:true,close:1.75},{...line,id:'2',odds:1.9,score:'1:0',hit:false,close:1.9},{...line,id:'3',void:true}]
const p=await page({server:report({history:h}),tab:2})
assert.match(p.stats,/−0,20/);assert.match(p.stats,/1 з 2/);assert.match(p.info,/50,0%, для нуля потрібно 54,1%/);assert.match(p.info,/−10,0% зі ставки/);assert.match(p.info,/\+1,4%/);assert.match(p.list,/Перенесено/)})
test('старі правила в архіві',async()=>{
const old={...line,policy:undefined,market:undefined,home:'Hull'},v1={...line,policy:'probability-v1',home:'Genk'}
const s=report({history:[line,old,v1]})
assert.doesNotMatch((await page({server:s,tab:2})).list,/Hull|Genk/)
const a=(await page({server:s,tab:2,filter:'archive'})).list
assert.match(a,/Hull/);assert.match(a,/Genk/);assert.doesNotMatch(a,/Antwerp.*Gent</)})
test('пошкоджена збережена копія не блокує сторінку',async()=>{
for(const saved of ['{}','не json','null',JSON.stringify({...report(),errors:undefined}),JSON.stringify(report({picks:[{home:'A'}]}))]){
const p=await page({server:report(),saved,tab:1})
assert.match(p.list,/Gent/);assert.equal(p.bad,false)}})
test('пошкоджений звіт не зберігається',async()=>{
const p=await page({server:{...report(),errors:undefined},snapshot:report(),tab:1})
assert.match(p.list,/Gent/);assert.equal(p.bad,true);assert.match(p.status,/Збережена копія/);assert.ok(JSON.parse(p.store.stavky2).errors)})
test('без зв’язку показує збережене, без копії пише про збій',async()=>{
assert.match((await page({saved:JSON.stringify(report())})).status,/Збережена копія/)
const p=await page()
assert.match(p.status,/Не вдалося/);assert.equal(p.bad,true)})
test('чужа розмітка не виконується',async()=>{
const p=await page({server:report({picks:[{...line,home:'<img src=x onerror=alert(1)>',div:'"><b>'}]}),tab:1})
assert.doesNotMatch(p.list,/<img/);assert.doesNotMatch(p.list,/"><b>/)})
test('формат сторінки й сканера однаковий',()=>{
const scan=readFileSync(new URL('./scan.py',import.meta.url),'utf8')
for(const k of ['MIN_ODDS','MIN_MARKET'])assert.equal(Number(scan.match(new RegExp('^'+k+' = ([\\d.]+)','m'))[1]),Number(script.match(new RegExp(k+'=([\\d.]+)'))[1]))
assert.equal(scan.match(/^SCHEMA = (\d+)/m)[1],script.match(/SCHEMA=(\d+)/)[1])
const board=JSON.parse(readFileSync(new URL('./dashboard.json',import.meta.url),'utf8'))
if(board.schema)assert.equal(String(board.schema),scan.match(/^SCHEMA = (\d+)/m)[1])})

const early=html.match(/<script id="theme-start">([\s\S]*?)<\/script>/)[1]
function theme({saved,dark=false,blocked=false}={}){
const store=saved?{'stavky-theme':saved}:{},root={dataset:{}},meta={},button={setAttribute(k,v){this[k]=v}},on={},system={matches:dark,addEventListener:(_,f)=>{on.system=f}}
const guard=f=>(...a)=>{if(blocked)throw new Error('blocked');return f(...a)}
vm.runInNewContext(early,{matchMedia:()=>system,document:{documentElement:root,querySelector:()=>meta,getElementById:()=>on.ready?button:null,addEventListener:(_,f)=>{on.load=f}},localStorage:{getItem:guard(k=>store[k]??null),setItem:guard((k,v)=>{store[k]=v})}})
const first=root.dataset.theme
on.ready=true;on.load()
return {first,root,meta,button,store,system,on}}
test('тему застосовано до появи сторінки, вибір зберігається',()=>{
assert.ok(html.indexOf('theme-start')<html.indexOf('<style>'))
assert.equal(theme().first,'light');assert.equal(theme({dark:true}).first,'dark')
assert.equal(theme({saved:'light',dark:true}).first,'light');assert.equal(theme({saved:'сміття',dark:true}).first,'dark')
const t=theme()
t.button.onclick();assert.equal(t.root.dataset.theme,'dark');assert.equal(t.store['stavky-theme'],'dark');assert.match(t.button['aria-label'],/світлу/)
t.on.system();assert.equal(t.root.dataset.theme,'dark')
assert.equal(theme({saved:t.store['stavky-theme']}).first,'dark')
t.button.onclick();assert.equal(t.root.dataset.theme,'light')
const b=theme({blocked:true});b.button.onclick();assert.equal(b.root.dataset.theme,'dark')})
test('текст читається в обох темах',()=>{
const light=h=>{const c=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(x=>x<=.03928?x/12.92:((x+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]}
const ratio=(a,b)=>{const [x,y]=[light(a),light(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05)}
const palettes=[...html.matchAll(/:root(?:\[data-theme=dark\])?\{([^}]+)\}/g)].map(m=>Object.fromEntries([...m[1].matchAll(/--([\w-]+):(#\w{6})/g)].map(x=>[x[1],x[2]])))
assert.equal(palettes.length,2)
assert.deepEqual(Object.keys(palettes[0]),Object.keys(palettes[1]))
for(const p of palettes)for(const [a,b] of [['text','bg'],['text','surface'],['text','pick'],['text','nav'],['text','active'],['text','hover'],['muted','bg'],['muted','surface'],['strong','surface'],['badge-text','badge'],['warn-text','warn'],['link','bg'],['hit','surface'],['miss','surface']])assert.ok(ratio(p[a],p[b])>=4.5,a+' на '+b+' '+ratio(p[a],p[b]).toFixed(2))})

// The Odds API: відповіді у форматі з документації сервісу, справжніх запитів тут немає
const SECRET='0123456789abcdef0123456789abcdef',withKey={'stavky-odds-key':SECRET}
const reply=(body,{status=200,left='487',cost='1'}={})=>({ok:status<300,status,headers:{get:h=>({'x-requests-remaining':left,'x-requests-last':cost})[h]??null},json:async()=>JSON.parse(JSON.stringify(body))})
const book=(key,over,under,point=2.5)=>({key,title:key,last_update:'2026-12-26T15:59:00Z',markets:[{key:'totals',last_update:'2026-12-26T15:59:00Z',outcomes:[{name:'Over',price:over,point},{name:'Under',price:under,point}]}]})
const event=(o={})=>({id:'e1',sport_key:'soccer_belgium_first_div',sport_title:'Belgium',commence_time:'2026-12-27T17:30:00Z',home_team:'KAA Gent',away_team:'Royal Antwerp',bookmakers:[book('pinnacle',2,1.9),book('unibet_eu',1.95,1.87),book('betsson',1.98,1.85)],...o})
const old=report({prices:'2026-12-24T16:44+02:00'})
const live=(odds,o={})=>page({server:old,stored:withKey,tab:1,odds,...o}).then(async p=>{await p.wait();return {...p,list:p.E.list.innerHTML,prices:p.E.prices.hidden?'':p.E.prices.textContent,text:['live-title','live-text','live-status'].map(k=>p.E[k].textContent).join(' ')}})

test('без ключа сторінка працює як раніше й нікуди не звертається',async()=>{
const p=await live(()=>assert.fail('зайвий запит'),{stored:{}})
assert.match(p.list,/від 1,90/);assert.doesNotMatch(p.list,/Свіж/);assert.match(p.prices,/^Ціни зібрано 24\.12/);assert.match(p.text,/додай ключ/);assert.equal(p.calls.length,0)
assert.equal(p.E['live-form'].hidden,false);assert.equal(p.E['live-drop'].hidden,true)})
const many=[book('betclic',2,1.9),book('unibet_eu',1.95,1.87),book('betsson',1.98,1.85)],alt=r=>u=>u.includes('/events/')?r():reply([event({bookmakers:many})])
test('ціна Pinnacle перша',async()=>{
const p=await live(()=>reply([event()])),m=1/2/(1/2+1/1.9)
assert.match(p.list,new RegExp('від '+(Math.ceil(101/m)/100).toFixed(2).replace('.',',')));assert.match(p.list,/Ціна Pinnacle 2,00/);assert.match(p.list,/Свіжа ціна Pinnacle · 18:00/);assert.equal(p.calls.length,1)
assert.match((await live(()=>reply([event({bookmakers:[book('pinnacle',2,1.9)]})]))).list,/Свіжа ціна Pinnacle/)})
test('лінію 2,5 Pinnacle бере з додаткових тоталів',async()=>{
const extra=book('pinnacle',2.1,1.8);extra.markets[0].key='alternate_totals';extra.markets[0].outcomes.push({name:'Over',price:1.5,point:1.5},{name:'Under',price:2.6,point:1.5})
const p=await live(u=>u.includes('/events/')?reply({...event(),bookmakers:[extra]}):reply([event({bookmakers:[...many,book('pinnacle',2.4,1.6,2.75)]})]))
assert.match(p.calls[1].u,/soccer_belgium_first_div\/events\/e1\/odds\?bookmakers=pinnacle&markets=alternate_totals&/);assert.match(p.list,/Ціна Pinnacle 2,10/);assert.equal(p.calls.length,2)
for(const r of [()=>reply({error_code:'INVALID_MARKET'},{status:422}),()=>{throw new TypeError('x')},()=>reply({...event(),bookmakers:[]})])assert.match((await live(alt(r))).list,/середня інших контор \(3\)/)})
test('без Pinnacle мінімум рахує середня ціна інших контор',async()=>{
const p=await live(alt(()=>reply({...event(),bookmakers:[]},{cost:'0'})))
// середня частка «більше»: 1/2/(1/2+1/1.9), 1/1.95/(1/1.95+1/1.87), 1/1.98/(1/1.98+1/1.85)
const m=[[2,1.9],[1.95,1.87],[1.98,1.85]].reduce((s,[a,b])=>s+1/a/(1/a+1/b),0)/3,floor=Math.ceil(101/m)/100
assert.match(p.list,new RegExp('від '+floor.toFixed(2).replace('.',',')));assert.match(p.list,/Середня ціна 1,98/);assert.match(p.list,/середня інших контор \(3\) · 18:00/);assert.equal(p.prices,'');assert.match(p.text,/лишилося кредитів: 487/)
assert.match(p.calls[0].u,/soccer_belgium_first_div\/odds\/\?regions=eu&markets=totals&/)
assert.match(p.calls[0].u,/commenceTimeFrom=2026-12-27T05:30:00Z&commenceTimeTo=2026-12-28T05:30:00Z$/)
p.tabs[2].onclick();assert.match(p.E.list.innerHTML,/1,75/);assert.doesNotMatch(p.E.list.innerHTML,/Свіжа/);assert.equal(p.E.live.hidden,true)})
test('ключ іде лише в заголовку',async()=>{
for(const odds of [()=>reply([event()]),()=>reply({message:'bad '+SECRET,error_code:'INVALID_KEY'},{status:401}),()=>{throw new Error(SECRET)}]){
const p=await live(odds)
assert.equal(p.calls[0].o.headers['x-api-key'],SECRET);assert.ok(p.calls.every(c=>!c.u.includes(SECRET)))
for(const e of Object.values(p.E))assert.ok(![e.textContent,e.innerHTML,e.value].join().includes(SECRET))
assert.ok(Object.entries(p.store).every(([k,v])=>k==='stavky-odds-key'||!v.includes(SECRET)))}
assert.ok(!/console\./.test(script));assert.ok(!script.includes('apiKey'));assert.match(html,/connect-src 'self' https:\/\/raw\.githubusercontent\.com https:\/\/api\.github\.com https:\/\/api\.the-odds-api\.com;/)})
test('при збоях лишається ціна зі звіту й видно причину',async()=>{
for(const [odds,why] of [[()=>reply({error_code:'INVALID_KEY'},{status:401}),/не прийняв ключ/],[()=>reply({error_code:'DEACTIVATED_KEY'},{status:401}),/не прийняв ключ/],[()=>reply({error_code:'OUT_OF_USAGE_CREDITS'},{status:401,left:'0'}),/закінчилися/],[()=>reply({},{status:401,left:'0'}),/закінчилися/],[()=>reply({error_code:'EXCEEDED_FREQ_LIMIT'},{status:429}),/зачекати/],[()=>reply({},{status:500}),/не віддав/],[()=>reply({}),/не віддав/],[()=>{throw new TypeError('x')},/Не вдалося/]]){
const p=await live(odds)
assert.match(p.text,why);assert.match(p.list,/від 1,90/);assert.doesNotMatch(p.list,/Свіжа/);assert.match(p.prices,/24\.12/);assert.equal(p.store['stavky-odds-key'],SECRET);assert.equal(p.calls.length,1)
if(/ключ/.test(why.source))assert.equal(p.E['live-form'].hidden,false)}})
test('немає лінії 2,5, матчу або ліги: пояснення на картці',async()=>{
const far=[book('a',1.4,2.9,1.5),book('b',2.8,1.45,3.5),book('c',2,1.9)]
for(const [o,why] of [[event({bookmakers:far}),/середньої ціни замало/],[event({bookmakers:[]}),/середньої ціни замало/],[event({home_team:'Genk',away_team:'Westerlo',commence_time:'2026-12-27T15:00:00Z'}),/не має цього матчу/]]){
const p=await live(()=>reply([o]))
assert.match(p.list,why);assert.match(p.list,/Тут ціна Football-Data від 24\.12/);assert.match(p.list,/від 1,90/);assert.match(p.prices,/^Ціни зібрано 24\.12/)}
const two=await live(()=>reply([event()]),{server:{...old,picks:[line,{...line,id:'y',home:'Genk',away:'Westerlo'}]}});assert.match(two.prices,/Свіжої ціни немає для 1 з 2/)
assert.match((await live(()=>reply([]))).list,/не має цього матчу/)
assert.match((await live(()=>reply({error_code:'UNKNOWN_SPORT'},{status:404}))).list,/Цієї ліги зараз немає/)
const p=await live(()=>assert.fail('зайвий запит'),{server:report({picks:[{...line,div:'SC1'}]})})
assert.match(p.list,/Цієї ліги зараз немає/)})
test('негодящі ціни не входять у середнє',async()=>{
const p=await live(()=>reply([event({bookmakers:[...many,book('x',9,9),book('y',1.2,1.2),{key:'z',markets:[{key:'totals',last_update:'2026-12-25T10:00:00Z',outcomes:book('z',3,1.4).markets[0].outcomes}]},{key:'q'},null]})]))
assert.match(p.list,/контор \(3\)/)})
test('результат матчу бере сторону за назвою',async()=>{
const h2h=(k,h,d,a)=>({key:k,markets:[{key:'h2h',outcomes:[{name:'Manchester City',price:a},{name:'Newcastle United',price:h},{name:'Draw',price:d}]}]})
const p=await live(()=>reply([event({home_team:'Newcastle United',away_team:'Manchester City',bookmakers:[h2h('a',3.8,4,1.9),h2h('b',3.9,4,1.88),h2h('betfair_ex_eu',4,4.1,1.95)]})]),{server:report({picks:[{...line,key:'A',div:'E0',home:'Newcastle',away:'Man City'}]})})
assert.match(p.calls[0].u,/soccer_epl.*markets=h2h/);assert.match(p.list,/Середня ціна 1,91/);assert.match(p.list,/Найвища ціна серед контор<\/span><b>1,90/)})
test('кредити бережемо паузою і запасом',async()=>{
const p=await live(()=>reply([event()]))
p.tabs[1].onclick();await p.wait();p.E.refresh.onclick();await p.wait()
assert.equal(p.calls.length,1);assert.match(p.E['live-status'].textContent,/раз на 3 хвилини/)
const later=m=>live(()=>reply([event()]),{stored:p.store,now:NOW+m*60000})
assert.equal((await later(10)).calls.length,0)
const five=await later(5);five.E.refresh.onclick();await five.wait();assert.equal(five.calls.length,1)
assert.equal((await later(16)).calls.length,1)
const low={...withKey,'stavky-live':JSON.stringify({lines:{},at:{},month:'2026-12',used:480,left:20})}
const q=await live(()=>reply([event()],{left:'19'}),{stored:low});assert.equal(q.calls.length,0);assert.match(q.text,/лише кнопка/)
q.E.refresh.onclick();await q.wait();assert.equal(q.calls.length,1)
const next=await live(()=>reply([event()],{left:null}),{stored:{...low,'stavky-live':low['stavky-live'].replace('2026-12','2026-11')}});assert.equal(next.calls.length,1);assert.match(next.text,/витрачено кредитів: 1 з 500/)})
test('ключ перевіряємо безкоштовно, зберігаємо й прибираємо',async()=>{
let good=false
const p=await live(u=>good?u.endsWith('/sports/')?reply([{key:'soccer_epl'}],{cost:'0'}):reply([event()]):reply({error_code:'INVALID_KEY'},{status:401}),{stored:{}})
const save=async v=>{p.E['live-key'].value=v;p.E['live-save'].onclick();await p.wait()}
await save('щось не те');assert.equal(p.calls.length,0);assert.match(p.E['live-status'].textContent,/не схоже/)
await save(SECRET);assert.equal(p.store['stavky-odds-key'],undefined);assert.match(p.E['live-status'].textContent,/не прийняв/);assert.match(p.calls[0].u,/\/v4\/sports\/$/)
good=true;await save('  '+SECRET+'\n')
assert.equal(p.store['stavky-odds-key'],SECRET);assert.equal(p.E['live-key'].value,'');assert.equal(p.E['live-form'].hidden,true);assert.match(p.E.list.innerHTML,/Свіжа ціна/)
p.E['live-drop'].onclick()
assert.equal(p.store['stavky-odds-key'],undefined);assert.equal(p.store['stavky-live'],undefined);assert.doesNotMatch(p.E.list.innerHTML,/Свіжа/);assert.match(p.E.list.innerHTML,/від 1,90/);assert.match(p.E['live-text'].textContent,/Без ключа/)})
test('пошкоджена копія цін не заважає',async()=>{
for(const v of ['{','null','{"lines":{"x|>2.5":{"odds":"1"}},"at":{},"used":1,"month":"2026-12"}'])assert.match((await live(()=>reply([event()]),{stored:{...withKey,'stavky-live':v}})).list,/Свіжа ціна/)})
test('назви команд зіставляються без помилкових збігів',()=>{
const box={};vm.runInNewContext(script.match(/\/\/ Назви команд[\s\S]*?(?=function price)/)[0].replaceAll('const ','var ')+';out={alike,findEvent}',Object.assign(box,{HOUR:3600000,MINUTE:60000}))
const {alike,findEvent}=box.out
for(const [a,b] of [['Man City','Manchester City'],["Nott'm Forest",'Nottingham Forest'],['Wolves','Wolverhampton Wanderers'],['QPR','Queens Park Rangers'],['Milton Keynes Dons','MK Dons'],['Milan','AC Milan'],['Inter','Inter Milan'],['Ath Madrid','Atlético Madrid'],['Ath Bilbao','Athletic Bilbao'],['Sociedad','Real Sociedad'],["M'gladbach",'Borussia Monchengladbach'],['Ein Frankfurt','Eintracht Frankfurt'],['FC Koln','1. FC Köln'],['Greuther Furth','SpVgg Greuther Fürth'],['Sp Lisbon','Sporting CP'],['Sp Lisbon','Sporting Lisbon'],['Sp Braga','Braga'],['Guimaraes','Vitória SC'],['Paris SG','Paris Saint Germain'],['Paris FC','Paris FC'],['St Etienne','Saint-Étienne'],['For Sittard','Fortuna Sittard'],['Nijmegen','NEC Nijmegen'],['St. Gilloise','Union Saint-Gilloise'],['St Truiden','Sint Truiden'],['Waregem','SV Zulte-Waregem'],['Buyuksehyr','Istanbul Basaksehir FK'],['Besiktas','Beşiktaş JK'],['Olympiakos','Olympiacos'],['Dundee','Dundee FC'],['Dundee United','Dundee United'],['Oud-Heverlee Leuven','OH Leuven'],['La Coruna','Deportivo La Coruña'],['Celta B','Celta Fortuna']])assert.ok(alike(a,b),a+' / '+b)
for(const [a,b] of [['Dundee','Dundee United'],['Dundee United','Dundee'],['Milan','Inter Milan'],['Inter','AC Milan'],['Paris SG','Paris FC'],['Paris FC','Paris Saint Germain'],['Man City','Manchester United'],['Ath Madrid','Real Madrid'],['Sp Braga','Sporting CP'],['Sp Lisbon','Sporting Braga'],['Club Brugge','Cercle Brugge'],['Barnet','Barnsley'],['Bristol City','Bristol Rovers'],['Sheffield Weds','Sheffield United'],['Union Berlin','Hertha Berlin'],['Sociedad','Real Sociedad B']])assert.equal(alike(a,b),0,a+' / '+b)
const e=(h,a,t='2026-12-27T17:30:00Z')=>({home_team:h,away_team:a,commence_time:t}),x={home:'Gent',away:'Antwerp',start:'2026-12-27T19:30:00+02:00'}
assert.equal(findEvent(x,[e('KAA Gent','Щось інше')])?.home_team,'KAA Gent')
assert.equal(findEvent(x,[e('KAA Gent','Щось інше','2026-12-27T19:45:00Z')]),null)
assert.equal(findEvent(x,[e('Antwerp','Gent')]),null)
assert.equal(findEvent(x,[e('Gent','Antwerp'),e('Gent','Antwerp')]),null)
assert.equal(findEvent(x,[e('Gent','Antwerp','2027-01-20T17:30:00Z')]),null)})
test('ціну зі сканера видно без ключа',async()=>{
const l={at:NOW-20*60000,n:12,pin:true,odds:2.04,best:2.1,market:.5,floor:2.02},s=o=>({server:{...old,picks:[{...line,live:{...l,...o}}]},stored:{}}),none=()=>assert.fail('зайвий запит')
const p=await live(none,s({}))
assert.match(p.list,/від 2,02/);assert.match(p.list,/Свіжа ціна Pinnacle · 17:40/);assert.equal(p.prices,'');assert.match(p.text,/Ціни від 17:40 · для свіжіших додай ключ/)
assert.match((await live(none,s({at:NOW-9*3600000}))).list,/note old">Ціна Pinnacle · 09:00/)
assert.match((await live(none,s({at:NOW-60*3600000}))).list,/від 1,90/)
for(const bad of [{odds:'<b>'},{at:null}])assert.match((await live(none,s(bad))).list,/від 1,90/)
assert.match((await live(none,{server:{...old,picks:[{...line,live:{why:'match',at:NOW}}]},stored:{}})).list,/не має цього матчу/)
// Телефон із ключем: свіжу ціну сканера не перепитує, стару оновлює
assert.equal((await live(none,{...s({at:NOW-5*60000}),stored:withKey})).calls.length,0)
assert.match((await live(()=>reply([event()]),{...s({}),stored:withKey})).list,/Ціна Pinnacle 2,00/)})
test('імовірність нижче 50% за свіжою ціною позначено, лінія в кінці списку',async()=>{
const l=(market,floor,best=1.8)=>({at:NOW-60000,n:9,pin:true,odds:1.97,best,market,floor})
const picks=[{...line,id:'1',home:'Нижче',live:l(.494,2.05,2.06)},{...line,id:'2',home:'Звичайна',live:l(.52,1.95)},{...line,id:'3',home:'Платять',live:l(.51,1.99,2)}]
const p=await live(()=>assert.fail(),{server:{...old,picks},stored:{}})
assert.equal(p.list.split('нижче порогу 50%').length,2);assert.match(p.list,/Імовірність зараз 49,4%/)
const at=['Платять','Звичайна','Нижче'].map(s=>p.list.indexOf(s));assert.deepEqual(at,[...at].sort((a,b)=>a-b))})
test('порожня відповідь на телефоні не стирає недавню ціну',async()=>{
const first=await live(()=>reply([event()]))
const p=await live(()=>reply([]),{stored:first.store,now:NOW+20*60000})
assert.equal(p.calls.length,1);assert.match(p.list,/Свіжа ціна Pinnacle · 18:00/)
assert.match((await live(()=>reply([]),{stored:first.store,now:NOW+25*3600000})).list,/^(?!.*Свіжа)/)})
test('помилку формату ключа видно червоним, вона зникає',async()=>{
const p=await live(()=>assert.fail(),{stored:{}}),bad=()=>{p.E['live-key'].value='abc';p.E['live-save'].onclick()}
bad();assert.equal(p.E['live-status'].className,'bad')
p.E['live-key'].oninput();assert.equal(p.E['live-status'].textContent,'')
bad();p.tabs[0].onclick();assert.equal(p.E['live-status'].textContent,'')})
test('кожна ліга сканера має назву',()=>{
const codes=readFileSync(new URL('./scan.py',import.meta.url),'utf8').match(/^DIV = "([^"]+)"/m)[1].split(' '),names=script.match(/const leagues=\{(.*?)\}/)[1]
for(const c of codes)assert.match(names,new RegExp('(^|,)'+c+":'[^']+ · [^']+'"))})
test('азійська фора: назва, свіжа ціна потрібної лінії, повернення в історії',async()=>{
const ah={...line,key:'AHA',line:.75,p:null},sp=(key,h,a,point,kind='spreads')=>({key,markets:[{key:kind,last_update:'2026-12-26T15:59:00Z',outcomes:[{name:'KAA Gent',price:h,point:-point},{name:'Royal Antwerp',price:a,point}]}]})
const s={server:{...old,picks:[ah]}}
let p=await live(()=>reply([event({bookmakers:[sp('pinnacle',1.95,1.95,.75)]})]),s)
assert.match(p.list,/Фора 2 \(\+0,75\)/);assert.match(p.calls[0].u,/markets=spreads/);assert.match(p.list,/Ціна Pinnacle 1,95/);assert.match(p.list,/від 2,02/)
p=await live(u=>u.includes('/events/')?reply({...event(),bookmakers:[sp('pinnacle',2,1.9,.75,'alternate_spreads')]}):reply([event({bookmakers:[sp('pinnacle',1.7,2.2,.5)]})]),s)
assert.match(p.calls[1].u,/markets=alternate_spreads/);assert.match(p.list,/Ціна Pinnacle 1,90/)
const h=[{...ah,id:'1',odds:1.9,score:'1:0',hit:false,gain:-.5},{...ah,id:'2',odds:1.9,line:1,score:'1:0',hit:false,gain:0},{...ah,id:'3',odds:1.8,line:-1.5,score:'0:2',hit:true,gain:1}]
const q=await page({server:report({history:h}),tab:2})
assert.match(q.stats,/\+0,30/);assert.match(q.list,/Програш половини/);assert.match(q.list,/Повернення/);assert.match(q.list,/Фора 2 \(−1,5\)/)
assert.equal((await page({server:report({picks:[{...ah,line:undefined}]}),tab:1})).bad,true)})
