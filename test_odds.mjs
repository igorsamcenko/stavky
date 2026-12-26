// Крок зі свіжими цінами без справжніх запитів: node --test test_odds.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {update,report} from './odds.mjs'

const KEY='0123456789abcdef0123456789abcdef',NOW=Date.parse('2026-12-26T20:45:00+02:00'),HOUR=3600000
const pick=(o={})=>({id:'a',key:'>2.5',div:'B1',home:'Gent',away:'Antwerp',start:'2026-12-27T19:30:00+02:00',odds:1.75,best:1.8,market:.532,floor:1.9,...o})
const book=(key,over,under,point=2.5,kind='totals')=>({key,markets:[{key:kind,last_update:'2026-12-26T18:43:00Z',outcomes:[{name:'Over',price:over,point},{name:'Under',price:under,point}]}]})
const event=(o={})=>({id:'e1',commence_time:'2026-12-27T17:30:00Z',home_team:'KAA Gent',away_team:'Royal Antwerp',bookmakers:[book('pinnacle',2,1.9)],...o})
const reply=(body,{status=200,left='480',cost='1'}={})=>({ok:status<300,status,headers:{get:h=>({'x-requests-remaining':left,'x-requests-last':cost})[h]??null},json:async()=>body})
async function run(picks,server,{previous,now=NOW,key=KEY,spend}={}){
const board={picks:structuredClone(picks),history:[{id:'a',odds:1.75}]},calls=[],out=[]
const changed=await update(board,previous,{key,now,spend,log:s=>out.push(s),fetch:async(u,o)=>{calls.push({u,o});return server(u)}})
assert.ok(!JSON.stringify(board).includes(KEY)&&!out.join().includes(KEY)&&calls.every(c=>!c.u.includes(KEY)))
return {board,calls,out:out.join('\n'),changed,live:board.picks.map(x=>x.live)}}

test('без ключа нічого не змінює',async()=>{
const r=await run([pick()],()=>assert.fail(),{key:''})
assert.equal(r.changed,false);assert.equal(r.calls.length,0);assert.deepEqual(r.board.picks,[pick()]);assert.equal(r.board.credits,undefined)})
test('ціна Pinnacle з часом і джерелом, журнал не змінено',async()=>{
const r=await run([pick()],()=>reply([event()]))
assert.equal(r.calls[0].o.headers['x-api-key'],KEY)
const l=r.live[0];assert.equal(l.pin,true);assert.equal(l.at,NOW);assert.equal(l.odds,2);assert.equal(l.floor,Math.ceil(101/(1/2/(1/2+1/1.9)))/100)
assert.equal(r.board.picks[0].odds,1.75);assert.deepEqual(r.board.history,[{id:'a',odds:1.75}])
assert.deepEqual({...r.board.credits},{day:'2026-12-26',spent:1,left:480});assert.match(r.out,/KAA Gent - Royal Antwerp, Pinnacle 2\.00/);assert.match(r.out,/вік ціни 2 хв/)})
test('лінія 2,5 окремим запитом, інакше середня',async()=>{
const many=[book('a',2,1.9),book('b',2,1.9),book('c',2,1.9),book('pinnacle',2.3,1.65,2.75)]
const ok=await run([pick()],u=>u.includes('/events/')?reply({...event(),bookmakers:[book('pinnacle',2.1,1.8,2.5,'alternate_totals')]}):reply([event({bookmakers:many})]))
assert.equal(ok.live[0].odds,2.1);assert.equal(ok.live[0].pin,true);assert.equal(ok.board.credits.spent,2)
const no=await run([pick()],u=>u.includes('/events/')?reply({},{status:422}):reply([event({bookmakers:many})]))
assert.equal(no.live[0].pin,false);assert.equal(no.live[0].n,3)})
test('видатки обмежено на добу, запас лишається телефону',async()=>{
const lines=['E0','E1','D1','I1','SP1','F1','N1','P1','T1','G1'].map((div,i)=>pick({div,id:'x'+i})),server=()=>reply([event({bookmakers:[]})])
const at=h=>Date.parse('2026-12-26T'+h+':45:00+02:00')
assert.equal((await run(lines,server,{now:at('08')})).calls.length,3)
assert.equal((await run(lines,server,{now:at('15')})).calls.length,6)
assert.equal((await run(lines,server)).calls.length,9)
assert.equal((await run(lines,server,{previous:{credits:{day:'2026-12-26',spent:7,left:400}}})).calls.length,2)
assert.equal((await run(lines,server,{previous:{credits:{day:'2026-12-25',spent:9,left:400}}})).calls.length,9)
assert.equal((await run(lines,server,{previous:{credits:{day:'2026-12-20',spent:1,left:50}}})).calls.length,0)
assert.ok((await run(lines,server,{previous:{credits:{day:'2026-11-30',spent:9,left:0}}})).calls.length>0)})
test('збій сервісу лишає попередню ціну з її часом',async()=>{
const live={at:NOW-5*HOUR,n:9,pin:true,odds:2,best:2,market:.5,floor:2.02},previous={picks:[pick({live})]}
for(const server of [()=>reply({error_code:'INVALID_KEY',message:KEY},{status:401}),()=>reply({error_code:'OUT_OF_USAGE_CREDITS'},{status:401}),()=>reply({},{status:500}),()=>{throw new Error(KEY)}]){
const r=await run([pick()],server,{previous});assert.deepEqual({...r.live[0]},live);assert.match(r.out,/Збій сервісу/)}
assert.equal((await run([pick()],()=>reply({},{status:500}),{previous:{picks:[pick({live:{...live,at:NOW-30*HOUR}})]}})).live[0],undefined)})
test('ліги чи матчу немає: записано причину',async()=>{
const r=await run([pick({div:'SC1'}),pick({id:'b'})],()=>reply([]))
assert.deepEqual(r.live.map(l=>l.why),['league','match'])})
test('ключ доступний одному кроку й не запускається для чужих змін',()=>{
const y=readFileSync(new URL('./.github/workflows/scan.yml',import.meta.url),'utf8')
assert.equal(y.split('\n').filter(l=>l.includes('secrets.')).length,1);assert.ok(!/pull_request/.test(y))
assert.match(y,/ODDS_API_KEY: \$\{\{ secrets\.STAVKY \|\| secrets\.ODDS_API_KEY \}\}\n\s+RUN_EVENT: .*\n\s+run: node odds\.mjs/)})
test('порожня відповідь не стирає ціну, якій менше доби',async()=>{
const live={at:NOW-5*HOUR,n:9,pin:true,odds:2,best:2,market:.5,floor:2.02}
for(const server of [()=>reply([]),()=>reply([event({bookmakers:[]})]),()=>reply({error_code:'UNKNOWN_SPORT'},{status:404})]){
assert.deepEqual({...(await run([pick()],server,{previous:{picks:[pick({live})]}})).live[0]},live)
assert.ok((await run([pick()],server,{previous:{picks:[pick({live:{...live,at:NOW-25*HOUR}})]}})).live[0].why)}})
test('звіт дописує свіжі ціни й позначає ймовірність нижче 50%',async()=>{
const r=await run([pick(),pick({id:'b',home:'Genk',away:'Westerlo'})],()=>reply([event({bookmakers:[book('pinnacle',2.1,1.8)]})]))
const text=report(r.board);assert.match(text,/Gent - Antwerp \| >2\.5 \| мін\. 2\.19 \| Pinnacle 2\.10 \| імовірність 46\.2% \(нижче 50%\) \| 2026-12-26 20:45/);assert.doesNotMatch(text,/Genk/)
assert.equal(report({picks:[pick()]}),'')})
test('без кредиту на окремий запит лишається попередня ціна Pinnacle, публікація коду нічого не витрачає',async()=>{
const live={at:NOW-HOUR,n:13,pin:true,odds:1.76,best:1.8,market:.549,floor:1.85},avg={...live,pin:false},many=[book('a',2,1.9),book('b',2,1.9),book('c',2,1.9)],server=()=>reply([event({bookmakers:many})])
const prev=l=>({picks:[pick({live:l})],credits:{day:'2026-12-26',spent:8,left:400}})
const r=await run([pick()],server,{previous:prev(live)});assert.equal(r.calls.length,1);assert.deepEqual({...r.live[0]},live)
assert.equal((await run([pick()],server,{previous:prev(avg)})).live[0].at,NOW)
const push=await run([pick()],()=>assert.fail(),{previous:{...prev(live),credits:{day:'2026-12-26',spent:0,left:400}},spend:false})
assert.equal(push.calls.length,0);assert.deepEqual({...push.live[0]},live);assert.equal(push.board.credits.spent,0)})
test('нова назва правила не губить збережену ціну',async()=>{
const live={at:NOW-HOUR,n:13,pin:true,odds:1.76,best:1.8,market:.549,floor:1.85}
const r=await run([pick({id:'market-v3|x'})],()=>assert.fail(),{previous:{picks:[pick({id:'market-v2|x',live})]},spend:false})
assert.deepEqual({...r.live[0]},live)})
