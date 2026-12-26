"""Pre-match research only. No bookmaker account or payment interface."""
import csv, io, json, math, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from urllib.request import urlopen
from zoneinfo import ZoneInfo

KYIV = ZoneInfo("Europe/Kyiv")
UK = ZoneInfo("Europe/London")
BASE = "https://www.football-data.co.uk/"
FIX = BASE + "fixtures.csv"
DIV = "E0 E1 E2 E3 EC SC0 SC1 SC2 SC3 D1 D2 I1 I2 SP1 SP2 F1 F2 N1 P1 B1 T1 G1".split()
MARKETS = dict(zip(["H","D","A",">2.5","<2.5"], ["П1","Х","П2","ТБ 2,5","ТМ 2,5"]))


def fetch(url):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=15) as f:
                data = f.read(5000000)
            try:
                raw = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                raw = data.decode("cp1252")
            rows = csv.DictReader(io.StringIO(raw))
            required = {"Date","HomeTeam","AwayTeam","Div"}
            required |= {"Time","AvgH"} if url == FIX else {"FTHG","FTAG"}
            if not required.issubset(rows.fieldnames or []):
                raise ValueError("CSV schema")
            return [r for r in rows if r["Div"]]
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def day(s):
    return datetime.strptime(s, "%d/%m/%Y" if len(s.split("/")[-1])==4 else "%d/%m/%y").date()


def kickoff(r):
    t = datetime.strptime(r["Time"], "%H:%M").time()
    return datetime.combine(day(r["Date"]), t, UK).astimezone(KYIV)


def season(date):
    y = date.year - (date.month < 7)
    return f"{y%100:02}{(y+1)%100:02}"


def outcomes(h,a):
    return (h>a,h==a,h<a,h+a>2,h+a<3)


def probabilities(x,y):
    def poisson(rate):
        return [math.exp(-rate)*rate**i/math.factorial(i) for i in range(24)]
    p = [0.0]*5
    for i,u in enumerate(poisson(x)):
        for j,v in enumerate(poisson(y)):
            for k,hit in enumerate(outcomes(i,j)):
                p[k] += u*v*hit
    return p


POLICY = "probability-v1"


def market_probability(row, key):
    group = ("H", "D", "A") if key in ("H", "D", "A") else (">2.5", "<2.5")
    try:
        prices = {side: float(row["Avg"+side]) for side in group}
    except (KeyError, TypeError, ValueError):
        return None
    if not all(1 < price < 1000 for price in prices.values()):
        return None
    return (1/prices[key])/sum(1/price for price in prices.values())


def eligible(ps, market):
    return (market is not None and market >= .50 and min(ps) >= .55
            and max(abs(p-market) for p in ps) <= .10 + 1e-12)


def evaluate(r, games):
    home = [g[3:] for g in games if g[1]==r["HomeTeam"]]
    away = [g[3:] for g in games if g[2]==r["AwayTeam"]]
    if min(len(home),len(away)) < 6 or len(games)<50:
        return []
    means = [sum(g[i+3] for g in games)/len(games) for i in range(2)]
    models = []
    for prior in (5,15):
        rates = []
        for i,m in enumerate(means):
            def rate(sample):
                return (sum(s[i] for s in sample)+prior*m)/(len(sample)+prior)
            rates.append(rate(home)*rate(away)/max(m,0.1))
        models.append(probabilities(*rates))
    lines = []
    for k,key in enumerate(MARKETS):
        try:
            odds = float(r.get("Avg"+key) or 0)
        except ValueError:
            continue
        if not 1.75 <= odds < 100:
            continue
        ps = [p[k] for p in models]
        market = market_probability(r, key)
        if not eligible(ps, market):
            continue
        low,high = min(ps)*odds-1,max(ps)*odds-1
        if low>1e-12:
            lines.append(dict(key=key, market=market, policy=POLICY, odds=odds, p=ps, low=low, spread=high-low,
                              risk=1-ps[0], floor=max(175,math.floor(100/min(ps)+1e-10)+1)/100))
    return sorted(lines,key=rank)


def rank(x):
    return (-x["low"],x["spread"],x["risk"],x.get("id",""),x["key"])


def scan(now, journal, load=fetch, dashboard=None):
    errors, pending, history, picks = [], {}, {}, []
    stamp = now.isoformat(timespec="minutes")
    def read(url):
        try:
            return load(url)
        except (OSError,ValueError,csv.Error):
            errors.append(url)
            return []
    fixtures = read(FIX)
    if not fixtures and FIX not in errors:
        errors.append("Порожній календар")
    for r in fixtures:
        div = r["Div"]
        if div not in DIV:
            continue
        try:
            start = kickoff(r)
        except (ValueError,TypeError):
            errors.append(f"{div} - невідомий час")
            continue
        if now < start and start.date() <= now.date()+timedelta(days=1):
            pending[(div,start,r["HomeTeam"],r["AwayTeam"])] = r
    needed = {(d,season(t.date())) for d,t,h,a in pending}
    for x in journal.values():
        if "score" not in x:
            needed.add((x["div"],x["season"]))
    with ThreadPoolExecutor(max_workers=3) as pool:
        sources = {(d,s):pool.submit(read, BASE+f"mmz4281/{s}/{d}.csv") for d,s in needed}
    for d,s in sorted(needed):
        games = []
        for r in sources[d,s].result():
            if r["Div"]!=d or not r["FTHG"] or not r["FTAG"]:
                continue
            try:
                games.append((day(r["Date"]),r["HomeTeam"],r["AwayTeam"],int(r["FTHG"]),int(r["FTAG"])))
            except (ValueError,TypeError):
                errors.append(f"{d} - помилка результату")
        history[d,s] = games
    for x in journal.values():
        if "score" in x or datetime.fromisoformat(x["start"]) >= now:
            continue
        for dt,h,a,i,j in history[x["div"],x["season"]]:
            if (dt.isoformat(),h,a)==(x["date"],x["home"],x["away"]):
                hit = outcomes(i,j)[list(MARKETS).index(x["key"])]
                x.update(score=f"{i}:{j}",hit=hit,checked=stamp)
                break
    for (d,t,h,a),r in pending.items():
        s = season(t.date())
        games = [g for g in history[d,s] if g[0]<now.astimezone(UK).date()]
        lines = evaluate(r,games)
        if lines:
            picks.append(dict(**lines[0],id=f"{d}|{s}|{h}|{a}|{POLICY}|{lines[0]['key']}",div=d,season=s,home=h,away=a,
                              start=t.isoformat(),date=day(r["Date"]).isoformat(),seen=stamp))
    report = ["# СТАВКИ | Спостереження",stamp,
              f"Матчів у вікні - {len(pending)}. Ліги - {', '.join(sorted(set(k[0] for k in pending))) or 'немає'}.",
              "[Football-Data](https://www.football-data.co.uk/matches.php) - середні ціни. Час котирування, VBET і склади не перевірено. Рекомендацій немає."]
    report.append("Фільтр спостережень - обидві оцінки від 55%, ринок без маржі від 50%, розбіжність до 10 в.п.")
    selected = []
    for offset in (0,1):
        date = now.date()+timedelta(days=offset)
        group = sorted([x for x in picks if datetime.fromisoformat(x["start"]).date()==date],key=rank)[:3]
        report.append(f"## {date}")
        if not group:
            report.append("Немає кандидатів за доступними даними.")
        for x in group:
            selected.append(x)
            journal.setdefault(x["id"],x)
            report.append(f"- {x['start'][11:16]} {x['div']} {x['home']} - {x['away']} | {MARKETS[x['key']]} {x['odds']:.2f} | мін. {x['floor']:.2f} | ринок {x['market']:.1%} | модель {min(x['p']):.1%} - {max(x['p']):.1%} | EV {x['low']:.1%} ... {x['low']+x['spread']:.1%}")
    active = [x for x in journal.values() if x.get("policy")==POLICY]
    done = [x for x in active if "score" in x]
    report.append(f"Новий фільтр - {len(active)}. Закрито - {len(done)}, влучань - {sum(x['hit'] for x in done)}.")
    if errors:
        report.append("**Неповні дані** - "+", ".join(sorted(set(errors))))
    if dashboard is not None:
        dashboard.update(policy=POLICY, updated=stamp, matches=len(pending), leagues=sorted({k[0] for k in pending}),
                         picks=selected, history=list(journal.values()), errors=sorted(set(errors)))
    return "\n\n".join(report)+"\n", errors


if __name__ == "__main__":
    file = Path("watch.json")
    journal = json.loads(file.read_text()) if file.exists() else {}
    dashboard = {}
    report,errors = scan(datetime.now(KYIV),journal,dashboard=dashboard)
    Path("dashboard.json").write_text(json.dumps(dashboard, ensure_ascii=False)+"\n")
    file.write_text(json.dumps(journal,ensure_ascii=False,indent=2)+"\n")
    Path("REPORT.md").write_text(report)
    print(report)
    raise SystemExit(int(bool(errors)))
