import copy, json, unittest
from scan import *


class Tests(unittest.TestCase):
    def setUp(self):
        self.now=datetime(2026,12,26,11,tzinfo=KYIV)
        self.r=dict(Div="E0",Date="26/12/2026",Time="15:00",HomeTeam="A",AwayTeam="B",
                    AvgH="1.8",AvgD="3.8",AvgA="4.8",MaxH="1.85")
        self.games=[dict(self.r,Date="20/11/2026",FTHG=str(1+(i%10<7)),FTAG=str(int(i%10<8))) for i in range(60)]

    def load(self,url):
        return [self.r] if url==FIX else self.games

    def result(self, date, h, a, **extra):
        self.games.append(dict(self.r,Date=date,FTHG=str(h),FTAG=str(a),**extra))

    def test_distribution(self):
        p=probabilities(.95,1.15)
        self.assertAlmostEqual(sum(p[:3]),1)
        self.assertAlmostEqual(p[-1]*1.85-1,.2018,places=4)

    def test_time(self):
        self.assertEqual(kickoff(self.r).hour,17)
        self.assertEqual(season(day("01/01/27")),"2627")

    def test_margin(self):
        self.assertAlmostEqual(market_probability({"Avg<2.5":1.9,"Avg>2.5":1.9},"<2.5"),.5)
        self.assertIsNone(market_probability(self.r,"<2.5"))

    def test_floor_follows_market(self):
        # Гент - Антверпен 27.12.2026: справедлива ціна 1,88, мінімум 1,90
        self.assertEqual(floor_price(.5320855614973262),1.90)
        self.assertEqual(floor_price(.65),1.60)
        for m in (.5,.51,.533,.57):
            self.assertGreaterEqual(floor_price(m)*m,RESERVE-1e-9)

    def test_no_live(self):
        j={}
        scan(kickoff(self.r),j,self.load)
        self.assertFalse(j)

    def test_min_odds(self):
        self.r["AvgH"]="1.59"
        j,d={},{}
        scan(self.now,j,self.load,d)
        self.assertFalse(j)
        self.assertEqual(d["days"]["2026-12-26"],dict(matches=1,noprice=0,noline=1,limit=0))

    def test_new_policy_starts_new_records(self):
        # записи попереднього правила лишаються в журналі й не займають місць нового
        old=dict(policy="market-v2",key="H",div="E0",season="2627",home="A",away="B",odds=1.9,market=.51,floor=1.99,best=2,
                 start="2026-12-26T17:00:00+02:00",date="2026-12-26",seen="2026-12-26T09:00+02:00",id="old")
        j,d={"old":dict(old)},{}
        self.r["AvgH"]="1.60"
        scan(self.now,j,self.load,d)
        self.assertEqual(j["old"],old)
        self.assertEqual([x["policy"] for x in d["picks"]],[POLICY])

    def test_handicap_gain(self):
        for key,line,h,a,want in (("AHH",-1.5,2,0,1),("AHH",-1.5,2,1,-1),("AHH",-1,1,0,0),("AHA",0,1,1,0),("AHH",-.75,1,0,.5),
                                  ("AHA",.75,1,0,-.5),("AHA",.25,1,1,.5),("AHH",-.25,0,0,-.5),("AHA",1.5,1,0,1),("H",None,1,0,1),(">2.5",None,1,1,-1)):
            self.assertEqual(gain(key,line,h,a),want,(key,line,h,a))

    def test_handicap_line_settle_and_move(self):
        self.r.update(AvgH="1.2",AvgD="6",AvgA="12",AHh="-1.25",AvgAHH="2.05",AvgAHA="1.8",MaxAHA="1.86")
        j,d={},{}
        scan(self.now,j,self.load,d)
        x=next(iter(j.values()))
        self.assertEqual((x["key"],x["line"],x["odds"],x["p"]),("AHA",1.25,1.8,None))
        self.assertIn("Ф2+1,25",scan(self.now,j,self.load,d)[0])
        self.r.update(AHh="-1.5",AvgAHA="1.6")
        scan(self.now,j,self.load,d)
        self.assertEqual((d["picks"][0]["line"],d["picks"][0]["odds"]),(1.25,1.8))
        self.result("26/12/2026",1,0,AHCh="-1.5",AvgCAHA="1.6")
        scan(self.now+timedelta(days=1),j,self.load)
        self.assertEqual((x["hit"],x["gain"],"close" in x),(True,.5,False))
        json.dumps(j)

    def test_bad_handicap_ignored(self):
        self.assertEqual([handicap({"AHh":v},"AHH") for v in ("","x","0.3","nan","-0.75")],[None,None,None,None,-.75])

    def test_no_prices_reason(self):
        for k in ("AvgH","AvgD","AvgA"): self.r[k]=""
        d={}
        scan(self.now,{},self.load,d)
        self.assertEqual(d["days"]["2026-12-26"]["noprice"],1)

    def test_model_never_selects(self):
        a,b={},{}
        scan(self.now,a,self.load)
        self.games=[dict(g,FTHG="0",FTAG="3") for g in self.games]
        scan(self.now,b,self.load)
        self.assertEqual([(x["id"],x["key"],x["floor"]) for x in a.values()],[(x["id"],x["key"],x["floor"]) for x in b.values()])
        self.games=[]
        c={}
        scan(self.now,c,self.load)
        self.assertIsNone(next(iter(c.values()))["p"])

    def test_no_future_results(self):
        self.games=[dict(r,Date="27/12/2026") for r in self.games]
        j={}
        scan(self.now,j,self.load)
        self.assertIsNone(next(iter(j.values()))["p"])

    def test_first_price_kept_current_shown(self):
        j,d={},{}
        scan(self.now,j,self.load,d)
        self.r["AvgH"]="1.70"
        scan(self.now+timedelta(hours=2),j,self.load,d)
        self.assertEqual(d["history"][0]["odds"],1.8)
        self.assertEqual(d["picks"][0]["odds"],1.7)
        scan(kickoff(self.r),j,self.load,d)
        self.assertFalse(d["picks"])

    def test_one_record_per_match(self):
        j={}
        scan(self.now,j,self.load)
        self.r.update({"AvgH":"1.70","Avg>2.5":"1.80","Avg<2.5":"2.05"})
        scan(self.now+timedelta(hours=2),j,self.load)
        self.assertEqual(len(j),1)
        self.assertEqual(next(iter(j.values()))["key"],"H")

    def test_daily_limit_across_runs(self):
        divs=DIV[:3]
        def load(url):
            if url==FIX: return [dict(self.r,Div=d) for d in divs]
            return [dict(r,Div=url.split("/")[-1].split(".")[0]) for r in self.games]
        j,d={},{}
        scan(self.now,j,load)
        divs=DIV[3:8]
        scan(self.now+timedelta(hours=1),j,load,d)
        self.assertEqual(len(j),3)
        self.assertEqual(d["days"]["2026-12-26"]["limit"],5)
        self.assertEqual(len(d["picks"]),3)

    def test_settle_and_close(self):
        j={}
        scan(self.now,j,self.load)
        self.result("26/12/2026",0,1,AvgCH="1.75")
        scan(self.now+timedelta(days=1),j,self.load)
        x=next(iter(j.values()))
        self.assertEqual((x["score"],x["hit"],x["close"]),("0:1",False,1.75))

    def test_late_match_uk_and_kyiv_dates(self):
        # 22:30 у Лондоні 26.12 це 00:30 за Києвом 27.12: ліміт за Києвом, результат за датою джерела
        self.r["Time"]="22:30"
        j,d={},{}
        scan(self.now,j,self.load,d)
        x=next(iter(j.values()))
        self.assertEqual((x["start"][:10],x["date"]),("2026-12-27","2026-12-26"))
        self.assertEqual((d["days"]["2026-12-26"]["matches"],d["days"]["2026-12-27"]["matches"]),(0,1))
        scan(self.now+timedelta(hours=5),j,self.load,d)
        self.assertEqual(len(j),1)
        self.result("26/12/2026",2,1)
        scan(self.now+timedelta(days=1),j,self.load)
        self.assertEqual((x["score"],x["hit"]),("2:1",True))

    def test_moved_one_day_counts(self):
        j={}
        scan(self.now,j,self.load)
        self.result("27/12/2026",2,0)
        scan(self.now+timedelta(days=2),j,self.load)
        self.assertTrue(next(iter(j.values()))["hit"])

    def test_postponed_is_void(self):
        j,d={},{}
        scan(self.now,j,self.load)
        self.result("20/01/2027",2,0)
        scan(datetime(2027,1,21,11,tzinfo=KYIV),j,self.load,d)
        x=next(iter(j.values()))
        self.assertTrue(x["void"])
        self.assertNotIn("score",x)

    def test_no_result_yet_stays_open(self):
        j={}
        scan(self.now,j,self.load)
        scan(self.now+timedelta(days=30),j,self.load)
        self.assertTrue(is_open(next(iter(j.values()))))

    def test_second_home_match_is_new_record(self):
        j={}
        scan(self.now,j,self.load)
        self.r["Date"]="20/03/2027"
        scan(datetime(2027,3,20,11,tzinfo=KYIV),j,self.load)
        self.assertEqual(len(j),2)

    def test_outage_keeps_list_and_price_time(self):
        j,d={},{}
        rows=Rows([self.r]); rows.modified=datetime(2026,12,24,16,44,tzinfo=KYIV)
        scan(self.now,j,lambda u: rows if u==FIX else self.games,d)
        self.assertEqual(d["prices"][:16],"2026-12-24T16:44")
        def offline(url): raise OSError()
        errors=scan(self.now+timedelta(hours=1),j,offline,d)[1]
        self.assertTrue(errors)
        self.assertFalse(d["source_ok"])
        self.assertEqual(len(d["picks"]),1)
        self.assertEqual(d["prices"][:16],"2026-12-24T16:44")

    def test_best_price_first(self):
        a=dict(key="H",market=.52,floor=1.95,best=2.0); b=dict(key="H",market=.55,floor=1.84,best=1.8)
        self.assertEqual(min([b,a],key=rank),a)

    def test_old_records_untouched(self):
        old={"E0|2627|C|D":dict(key="H",odds=8.11,score="1:0",hit=True,div="E0",season="2627",home="C",away="D",start="2026-12-20T17:00:00+02:00",date="2026-12-20")}
        j=copy.deepcopy(old)
        scan(self.now,j,self.load)
        self.assertEqual(j["E0|2627|C|D"],old["E0|2627|C|D"])

    def test_dashboard_is_json(self):
        d={}
        scan(self.now,{},self.load,d)
        json.dumps(d,allow_nan=False)
        self.assertEqual(d["schema"],SCHEMA)


if __name__=="__main__":
    unittest.main()
