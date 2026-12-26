"""Pre-match research only. No bookmaker account or payment interface."""
import csv, io, json, math, time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.request import urlopen
from zoneinfo import ZoneInfo

KYIV = ZoneInfo("Europe/Kyiv")
UK = ZoneInfo("Europe/London")
BASE = "https://www.football-data.co.uk/"
FIX = BASE + "fixtures.csv"
DIV = "E0 E1 E2 E3 EC SC0 SC1 SC2 SC3 D1 D2 I1 I2 SP1 SP2 F1 F2 N1 P1 B1 T1 G1".split()
GROUPS = (("H","D","A"),(">2.5","<2.5"),("AHH","AHA"))
MARKETS = dict(zip([k for g in GROUPS for k in g], ["П1","Х","П2","ТБ 2,5","ТМ 2,5","Ф1","Ф2"]))

SCHEMA = 2                # формат dashboard.json, його перевіряє web/index.html
POLICY = "market-v3"      # версія правила відбору, старі версії йдуть в архів
MIN_ODDS = 1.60
MIN_MARKET = .50
RESERVE = 1.01            # ціна має бути на 1% вищою за справедливу ринкову
PER_DAY = 3
MOVED_DAYS = 2            # пізніше перенесення не розраховуємо


class Rows(list):
    """CSV rows plus the time the source file was last changed (or None)."""
    modified = None


def fetch(url):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=15) as f:
                data = f.read(5000000)
                modified = f.headers.get("Last-Modified")
            try:
                raw = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                raw = data.decode("cp1252")
            reader = csv.DictReader(io.StringIO(raw))
            required = {"Date","HomeTeam","AwayTeam","Div"}
            required |= {"Time","AvgH"} if url == FIX else {"FTHG","FTAG"}
            if not required.issubset(reader.fieldnames or []):
                raise ValueError("CSV schema")
            rows = Rows(r for r in reader if r["Div"])
            try:
                rows.modified = parsedate_to_datetime(modified).astimezone(KYIV)
            except (TypeError, ValueError):
                pass
            return rows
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


def price(row, column):
    try:
        value = float(row.get(column) or 0)
    except (TypeError, ValueError):
        return None
    return value if 1 < value < 1000 else None


def market_probability(row, key, prefix="Avg"):
    """Average price of one side with the margin removed proportionally."""
    group = next(g for g in GROUPS if key in g)
    prices = {side: price(row, prefix+side) for side in group}
    if not all(prices.values()):
        return None
    return (1/prices[key])/sum(1/p for p in prices.values())


def floor_price(market):
    """Lowest price worth taking: fair market price plus the reserve, rounded up."""
    return max(MIN_ODDS, math.ceil(100*RESERVE/market-1e-9)/100)


def probabilities(x,y):
    def poisson(rate):
        return [math.exp(-rate)*rate**i/math.factorial(i) for i in range(24)]
    p = [0.0]*5
    for i,u in enumerate(poisson(x)):
        for j,v in enumerate(poisson(y)):
            for k,hit in enumerate(outcomes(i,j)):
                p[k] += u*v*hit
    return p


def model(r, games):
    """Two Poisson estimates, shown for reference only. They never select a line."""
    home = [g[3:5] for g in games if g[1]==r["HomeTeam"]]
    away = [g[3:5] for g in games if g[2]==r["AwayTeam"]]
    if min(len(home),len(away)) < 6 or len(games)<50:
        return None
    means = [sum(g[i+3] for g in games)/len(games) for i in range(2)]
    models = []
    for prior in (5,15):
        rates = []
        for i,m in enumerate(means):
            def rate(sample):
                return (sum(s[i] for s in sample)+prior*m)/(len(sample)+prior)
            rates.append(rate(home)*rate(away)/max(m,0.1))
        models.append(probabilities(*rates))
    return models


def handicap(r, key, column="AHh"):
    """Asian handicap of one side in quarter goals, or None. Other markets have no line."""
    try:
        line = float(r.get(column) or "")
    except ValueError:
        return None
    return (line if key == "AHH" else -line)+0 if abs(line) < 10 and (line*4).is_integer() else None


def gain(key, line, h, a):
    """Part of the stake won: 1, .5, 0, -.5 or -1."""
    if key not in ("AHH","AHA"):
        return 1 if outcomes(h,a)[list(MARKETS).index(key)] else -1
    margin = (h-a if key == "AHH" else a-h)+line
    return sum((m>0)-(m<0) for m in ((margin,) if (line*2).is_integer() else (margin-.25,margin+.25)))/(1 if (line*2).is_integer() else 2)


def quote(r, key, line=None):
    """Current numbers for one line, or None when its market is incomplete or the handicap has moved."""
    if key in ("AHH","AHA"):
        now = handicap(r, key)
        if now is None or line not in (None, now):
            return None
        extra = dict(line=now)
    else:
        extra = {}
    odds, market = price(r, "Avg"+key), market_probability(r, key)
    if not odds or not market:
        return None
    return dict(odds=odds, market=market, floor=floor_price(market), best=price(r, "Max"+key), **extra)


def rank(x):
    # спершу лінії, де хоч одна контора вже платить не менше за мінімум, далі за ймовірністю
    return (not (x["best"] and x["best"] >= x["floor"]), -x["market"], x.get("id",""), x["key"])


def evaluate(r):
    """Best line of a match, or the reason there is none."""
    lines = [dict(q, key=key) for key in MARKETS if (q := quote(r, key))]
    if not lines:
        return None, "noprice"
    lines = [x for x in lines if x["odds"] >= MIN_ODDS and x["market"] >= MIN_MARKET]
    return (min(lines, key=rank), None) if lines else (None, "noline")


def same_pair(x, div, s, home, away):
    return (x["div"],x["season"],x["home"],x["away"]) == (div,s,home,away)


def settle(x, games, stamp):
    """Result on the planned date or up to MOVED_DAYS later. Anything later is void."""
    planned = date.fromisoformat(x["date"])
    for g in sorted((g for g in games if g[1:3]==(x["home"],x["away"]) and g[0]>=planned), key=lambda g:g[0]):
        if (g[0]-planned).days > MOVED_DAYS:
            break
        result = gain(x["key"], x.get("line"), g[3], g[4])
        x.update(score=f"{g[3]}:{g[4]}", hit=result>0, checked=stamp)
        if "line" in x:
            x["gain"] = result
        same = "line" not in x or handicap(g[5], x["key"], "AHCh") == x["line"]
        close = price(g[5], "AvgC"+x["key"]) if same else None
        if close:
            x["close"] = close
        return
    # ліга вже зіграла матчі через тиждень після дати, а результату немає
    if any((g[0]-planned).days > MOVED_DAYS+7 for g in games):
        x.update(void=True, checked=stamp)


def is_open(x):
    return "score" not in x and not x.get("void")


def scan(now, journal, load=fetch, dashboard=None):
    dashboard = {} if dashboard is None else dashboard
    errors, pending, history = [], {}, {}
    stamp = now.isoformat(timespec="minutes")
    def read(url):
        try:
            return load(url)
        except (OSError,ValueError,csv.Error):
            errors.append(url)
            return []
    fixtures = read(FIX)
    source_ok = bool(fixtures)
    if not fixtures and FIX not in errors:
        errors.append("Порожній календар")
    modified = getattr(fixtures, "modified", None)
    # якщо календар недоступний, лишається час цін з попереднього звіту
    prices = (modified.isoformat(timespec="minutes") if modified else None) if source_ok else dashboard.get("prices")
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
    needed |= {(x["div"],x["season"]) for x in journal.values() if is_open(x)}
    with ThreadPoolExecutor(max_workers=3) as pool:
        sources = {(d,s):pool.submit(read, BASE+f"mmz4281/{s}/{d}.csv") for d,s in needed}
    for d,s in sorted(needed):
        games = []
        for r in sources[d,s].result():
            if r["Div"]!=d or not r["FTHG"] or not r["FTAG"]:
                continue
            try:
                games.append((day(r["Date"]),r["HomeTeam"],r["AwayTeam"],int(r["FTHG"]),int(r["FTAG"]),r))
            except (ValueError,TypeError):
                errors.append(f"{d} - помилка результату")
        history[d,s] = games
    for x in journal.values():
        if is_open(x) and datetime.fromisoformat(x["start"]) < now:
            settle(x, history[x["div"],x["season"]], stamp)

    today = [(now.date()+timedelta(days=i)).isoformat() for i in (0,1)]
    days = {d:dict(matches=0,noprice=0,noline=0,limit=0) for d in today}
    candidates = {d:[] for d in today}
    current = {}
    for (d,t,h,a),r in pending.items():
        s, planned = season(t.date()), day(r["Date"])
        key = t.date().isoformat()
        days[key]["matches"] += 1
        old = next((x for x in journal.values() if x.get("policy")==POLICY and same_pair(x,d,s,h,a)
                    and abs((planned-date.fromisoformat(x["date"])).days)<=MOVED_DAYS), None)
        if old:
            old["start"] = t.isoformat()
            current[old["id"]] = quote(r, old["key"], old.get("line"))
            continue
        line, reason = evaluate(r)
        if reason:
            days[key][reason] += 1
            continue
        games = [g for g in history[d,s] if g[0]<now.astimezone(UK).date()]
        estimate = model(r, games)
        k = list(MARKETS).index(line["key"])
        candidates[key].append(dict(line, policy=POLICY, p=[p[k] for p in estimate] if estimate and k<5 else None,
                                    id=f"{POLICY}|{d}|{planned}|{h}|{a}", div=d, season=s, home=h, away=a,
                                    start=t.isoformat(), date=planned.isoformat(), seen=stamp, prices=prices))

    report = ["# СТАВКИ | Спостереження",stamp,
              f"Матчів у вікні - {len(pending)}. Ліги - {', '.join(sorted(set(k[0] for k in pending))) or 'немає'}.",
              f"[Football-Data](https://www.football-data.co.uk/matches.php) - середні ціни. Файл цін від {prices or 'невідомого часу'}. VBET і склади не перевірено. Рекомендацій немає.",
              "Це орієнтири за ринковою ціною. Лінія має сенс лише за коефіцієнтом, не нижчим за мінімальний."]
    selected = []
    for d in today:
        taken = [x for x in journal.values() if x.get("policy")==POLICY and x["start"][:10]==d]
        free = max(0, PER_DAY-len(taken))
        fresh = sorted(candidates[d], key=rank)
        days[d]["limit"] = len(fresh[free:])
        for x in fresh[:free]:
            journal[x["id"]] = x
        # у списку дня свіжа ціна, а в журналі лишається перша
        shown = [dict(x, **(current.get(x["id"]) or {})) for x in taken+fresh[:free]
                 if datetime.fromisoformat(x["start"]) > now and is_open(x)]
        report.append(f"## {d}")
        if not shown:
            report.append("Немає ліній за доступними даними.")
        for x in sorted(shown, key=rank):
            selected.append(x)
            report.append(f"- {x['start'][11:16]} {x['div']} {x['home']} - {x['away']} | {MARKETS[x['key']]}{format(x['line'],'+g').replace('.',',') if 'line' in x else ''} | мін. {x['floor']:.2f} | середня {x['odds']:.2f} | ринок {x['market']:.1%}")
    active = [x for x in journal.values() if x.get("policy")==POLICY]
    done = [x for x in active if "score" in x]
    profit = sum(g*(x["odds"]-1) if (g := x.get("gain", 1 if x["hit"] else -1)) > 0 else g for x in done)
    report.append(f"Чинне правило - {len(active)}. Закрито - {len(done)}, влучань - {sum(x['hit'] for x in done)}, результат за середньою ціною {profit:+.2f} од.")
    if errors:
        report.append("**Неповні дані** - "+", ".join(sorted(set(errors))))
    dashboard.clear()
    dashboard.update(schema=SCHEMA, policy=POLICY, updated=stamp, prices=prices, source_ok=source_ok,
                     matches=len(pending), leagues=sorted({k[0] for k in pending}), days=days,
                     picks=selected, history=list(journal.values()), errors=sorted(set(errors)))
    return "\n\n".join(report)+"\n", errors


if __name__ == "__main__":
    file, board = Path("watch.json"), Path("dashboard.json")
    journal = json.loads(file.read_text()) if file.exists() else {}
    dashboard = json.loads(board.read_text()) if board.exists() else {}
    report,errors = scan(datetime.now(KYIV),journal,dashboard=dashboard)
    board.write_text(json.dumps(dashboard, ensure_ascii=False)+"\n")
    file.write_text(json.dumps(journal,ensure_ascii=False,indent=2)+"\n")
    Path("REPORT.md").write_text(report)
    print(report)
    raise SystemExit(int(bool(errors)))
