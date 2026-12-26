// Запускає скрипт сторінки в Node без браузера й сторонніх пакетів: node --test test_page.mjs
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'

const html=readFileSync(new URL('./web/index.html',import.meta.url),'utf8')
const script=html.match(/<script>([\s\S]*)<\/script>/)[1]
const NOW=Date.parse('2026-12-26T18:00:00+02:00')
class Clock extends Date{constructor(...a){a.length?super(...a):super(NOW)}static now(){return NOW}}
const line={key:'>2.5',market:.532,policy:'market-v2',odds:1.75,best:1.8,floor:1.9,p:[.58,.6],id:'x',div:'B1',season:'2627',home:'Gent',away:'Antwerp',start:'2026-12-27T19:30:00+02:00',date:'2026-12-27',seen:'2026-12-26T17:21+02:00'}
const report=(o={})=>({schema:2,policy:'market-v2',updated:'2026-12-26T17:45+02:00',prices:'2026-12-26T12:00+02:00',source_ok:true,matches:25,leagues:['B1'],errors:[],picks:[line],history:[line],
days:{'2026-12-26':{matches:12,noprice:1,noline:11,limit:0},'2026-12-27':{matches:13,noprice:0,noline:12,limit:0}},...o})

async function page({server,saved,snapshot,tab,filter}={}){
const el=()=>({textContent:'',innerHTML:'',className:'',value:'',hidden:false,disabled:false,setAttribute(){},replaceChildren(...o){this.value=o[0].v}})
const E={},tabs=[el(),el(),el()],store=saved===undefined?{}:{stavky2:saved}
const answer=d=>d===undefined?{ok:false}:{ok:true,json:async()=>JSON.parse(typeof d==='string'?d:JSON.stringify(d))}
const context={document:{hidden:false,getElementById:s=>E[s]??=el(),querySelectorAll:()=>tabs,querySelector:()=>null,addEventListener(){}},
Option:function(t,v){this.v=v},localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v},removeItem:k=>{delete store[k]}},
AbortSignal,Date:Clock,setInterval(){},fetch:async u=>answer(u.startsWith('.')?snapshot:server)}
vm.runInNewContext(script,context)
await new Promise(r=>setTimeout(r,20))
if(tab)tabs[tab].onclick()
if(filter){E.filter.value=filter;E.filter.onchange()}
return {status:E.status.textContent,bad:E.status.className==='bad',list:E.list?.innerHTML??'',info:E.info?.textContent,prices:E.prices?.hidden?'':E.prices?.textContent,stats:E.stats?.innerHTML,title:E.title?.textContent,store}}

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
