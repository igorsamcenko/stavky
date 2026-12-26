// Крок сканера: додає в dashboard.json свіжі ціни The Odds API. Ключ бере лише зі змінної ODDS_API_KEY і ніде його не пише.
// Розрахунок і зіставлення команд той самий, що на сторінці: блок <odds> з web/index.html.
import {appendFileSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import vm from 'node:vm'

// 500 кредитів на місяць ділимо з телефоном: сканер бере до 9 на добу, тобто до 279 на місяць, і зупиняється, коли лишилося 50
export const PER_SCAN=3,KEEP=50
const HOUR=3600000,html=readFileSync(new URL('./web/index.html',import.meta.url),'utf8')
const local=(t,o)=>new Date(t).toLocaleString('sv-SE',{timeZone:'Europe/Kyiv',...o})

export async function update(board,previous,{key,spend=true,fetch=globalThis.fetch,now=Date.now(),log=()=>{}}){
if(!key)return log('Ключа ODDS_API_KEY немає, лишаються ціни Football-Data.'),false
const box={fetch,AbortSignal,HOUR,isNum:n=>typeof n==='number'&&isFinite(n),isTime:s=>typeof s==='string'&&!isNaN(Date.parse(s))}
vm.runInNewContext(html.match(/\/\/ <odds>[\s\S]*?\/\/ <\/odds>/)[0]+'\n;api={sports,goodLine,findEvent,quotes,pinnacle,price,ask,oddsPath,extraPath,kindOf,needsExtra,events}',box)
const {sports,goodLine,findEvent,quotes,pinnacle,price,ask,oddsPath,extraPath,kindOf,needsExtra,events}=box.api
const today=local(now,{dateStyle:'short'}),hour=Number(local(now,{hour:'2-digit'})),old=previous?.credits,spent=old?.day===today&&box.isNum(old.spent)?old.spent:0
// Невитрачене зранку переходить на день і вечір
const credits={day:today,spent,left:box.isNum(old?.left)&&old.day?.slice(0,7)===today.slice(0,7)?old.left:null},limit=PER_SCAN*(hour<12?1:hour<18?2:3)
// Публікація коду кредитів не витрачає, вони лишаються плановим запускам
const can=()=>spend&&credits.spent<limit&&(credits.left===null||credits.left>KEEP)
const pay=(r,full)=>{const cost=r.cost??(full?1:0);credits.spent+=cost;credits.left=r.rest??(credits.left===null?null:credits.left-cost)}
const lines=board.picks.filter(x=>Date.parse(x.start)>now).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)),groups=new Map(),wait=[]
const sameLine=x=>[x.div,x.date,x.home,x.away,x.key].join('|'),before=new Map((previous?.picks||[]).filter(x=>goodLine(x.live)&&now-x.live.at<24*HOUR).map(x=>[sameLine(x),x.live]))
for(const x of lines){
if(before.has(sameLine(x)))x.live=before.get(sameLine(x))
if(!sports[x.div]){x.live={why:'league',at:now};continue}
const g=sports[x.div]+'|'+kindOf(x);groups.set(g,[...(groups.get(g)||[]),x])}
// Порожня відповідь не стирає ціну, якій менше доби: разом із нею видно її час
const miss=(x,why)=>{const old=before.get(sameLine(x));if(!old||old.why)x.live={why,at:now}}
let fail=''
for(const [g,list] of groups){
if(fail||!can())break
const [sport,kind]=g.split('|'),r=await ask(oddsPath(sport,kind,list),key)
if(r.item)r.fail='service'
if(r.fail==='league'){for(const x of list)miss(x,'league');continue}
if(r.fail){fail=r.fail;break}
pay(r,r.list.length)
const found=events(r.list)
for(const x of list){const e=findEvent(x,found);wait.push({x,e,sport,kind,seen:e?quotes(e,x.key,now,kind):[]})}}
// Спершу головні ціни для всіх, далі окремі запити на лінію 2,5 від Pinnacle
for(const w of wait){
let asked=true
if(needsExtra(w.e,w.kind,w.seen)&&(fail||!can()))asked=false
else if(needsExtra(w.e,w.kind,w.seen)){
const r=await ask(extraPath(w.sport,w.e),key)
if(r.item){pay(r,r.item.bookmakers.length);w.seen.push(...quotes(r.item,w.x.key,now,'alternate_totals'))}
else{asked=false;if(r.fail==='quota'||r.fail==='key')fail=r.fail}}
// Pinnacle не спитали: її попередня ціна надійніша за середню інших контор
const kept=before.get(sameLine(w.x));if(!asked&&kept?.pin){log(`${w.x.home} - ${w.x.away}: лишилася попередня ціна Pinnacle ${kept.odds.toFixed(2)}`);continue}
const got=price(w.seen,now);if(got)w.x.live=got;else miss(w.x,w.e?'books':'match')
const pin=pinnacle(w.seen),l=got||{why:w.e?'books':'match'}
log(`${w.x.home} - ${w.x.away}: ${w.e?`у сервісі ${w.e.home_team} - ${w.e.away_team}, `:''}${l.why?{books:'немає Pinnacle і замало контор',match:'матчу немає'}[l.why]:`${pin?'Pinnacle':'середня'} ${l.odds.toFixed(2)}, контор ${l.n}, мінімум ${l.floor.toFixed(2)}`}${pin?.upd?`, вік ціни ${Math.round((now-Date.parse(pin.upd))/60000)} хв`:''}`)}
if(fail==='quota')credits.left=0
board.credits=credits
if(fail)log('Збій сервісу: '+{key:'ключ не прийнято',quota:'кредити закінчилися',rate:'забагато запитів',net:'немає зв’язку',service:'неочікувана відповідь'}[fail])
log(`Свіжі ціни: ${lines.filter(x=>x.live&&!x.live.why).length} з ${lines.length}. Кредитів за добу ${credits.spent} з ${limit}, лишилося ${credits.left??'невідомо'}.`)
return true}

// REPORT.md пише scan.py за цінами Football-Data, тут дописуємо свіжі
export function report(board){
const lines=board.picks.filter(x=>x.live&&!x.live.why)
if(!lines.length)return ''
return '\n## Свіжі ціни The Odds API\n\nМінімум і ймовірність на сайті рахуються від цих цін, а не від цін Football-Data вище.\n\n'+lines.map(({live:l,...x})=>`- ${x.home} - ${x.away} | ${x.key} | мін. ${l.floor.toFixed(2)} | ${l.pin?'Pinnacle':'середня інших контор'} ${l.odds.toFixed(2)} | імовірність ${(l.market*100).toFixed(1)}%${l.market<.5?' (нижче 50%)':''} | ${local(l.at,{dateStyle:'short',timeStyle:'short'})}`).join('\n\n')+'\n'}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
try{
const file='dashboard.json',board=JSON.parse(readFileSync(file,'utf8'))
let previous=null;try{previous=JSON.parse(execFileSync('git',['show','HEAD:'+file],{encoding:'utf8',maxBuffer:1e8,env:{PATH:process.env.PATH,HOME:process.env.HOME}}))}catch{}
if(await update(board,previous,{key:(process.env.ODDS_API_KEY||'').trim(),spend:process.env.RUN_EVENT!=='push',log:s=>console.log(s)})){writeFileSync(file+'.new',JSON.stringify(board)+'\n');renameSync(file+'.new',file);appendFileSync('REPORT.md',report(board))}
}catch(e){console.log('Свіжі ціни не додано: внутрішня помилка '+(e?.name||''));process.exitCode=1}}
