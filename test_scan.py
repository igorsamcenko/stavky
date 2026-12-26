import unittest
from scan import *


class Tests(unittest.TestCase):
    def setUp(self):
        self.now=datetime(2026,12,26,11,tzinfo=KYIV)
        self.r=dict(Div="E0",Date="26/12/2026",Time="15:00",HomeTeam="A",AwayTeam="B",AvgH="1.8",AvgD="3.6",AvgA="4.5")
        self.games=[dict(self.r,Date="20/11/2026",FTHG=str(1+(i%10<7)),FTAG=str(int(i%10<8))) for i in range(60)]

    def load(self,url):
        return [self.r] if url==FIX else self.games

    def test_distribution(self):
        p=probabilities(.95,1.15)
        self.assertAlmostEqual(sum(p[:3]),1)
        self.assertAlmostEqual(p[-1]*1.85-1,.2018,places=4)

    def test_time(self):
        self.assertEqual(kickoff(self.r).hour,17)
        self.assertEqual(season(day("01/01/27")),"2627")

    def test_no_live(self):
        j={}
        scan(kickoff(self.r),j,self.load)
        self.assertFalse(j)

    def test_floor(self):
        self.r["AvgH"]="1.74"
        j={}
        scan(self.now,j,self.load)
        self.assertFalse(j)

    def test_history(self):
        j={}
        scan(self.now,j,self.load)
        self.r["AvgH"]="1.82"
        scan(self.now,j,self.load)
        self.assertEqual(len(j),1)
        x=next(iter(j.values()))
        self.assertEqual(x["odds"],1.8)
        self.games.append(dict(self.r,FTHG="0",FTAG="1"))
        scan(self.now+timedelta(days=1),j,self.load)
        self.assertFalse(x["hit"])
        self.assertEqual(x["score"],"0:1")

    def test_outage(self):
        def offline(url):
            raise OSError()
        self.assertTrue(scan(self.now,{},offline)[1])

    def test_no_future_results(self):
        self.games = [dict(r, Date="27/12/2026") for r in self.games]
        j = {}
        scan(self.now, j, self.load)
        self.assertFalse(j)

    def test_same_fixture_one_choice(self):
        self.r.update({"Avg<2.5":"1.85","Avg>2.5":"2.05"})
        j = {}
        scan(self.now, j, self.load)
        self.assertEqual(len(j), 1)
        self.assertEqual(next(iter(j.values()))["key"], "H")

    def test_daily_shortlist(self):
        def load(url):
            if url == FIX:
                return [dict(self.r, Div=d) for d in DIV[:5]]
            return [dict(r, Div=url.split("/")[-1].split(".")[0]) for r in self.games]
        j = {}
        scan(self.now, j, load)
        self.assertEqual(len(j), 3)

    def test_dashboard(self):
        j, data = {}, {}
        scan(self.now, j, self.load, data)
        self.r["AvgH"]="1.82"
        scan(self.now, j, self.load, data)
        self.assertEqual(data["history"][0]["odds"],1.8)
        self.assertEqual(data["picks"][0]["odds"],1.82)
        scan(kickoff(self.r), j, self.load, data)
        self.assertFalse(data["picks"])
        self.assertEqual(len(data["history"]),1)

    def test_longshot(self):
        self.assertFalse(eligible([.171,.25], .12))
        self.assertFalse(eligible([.559,.626], .35))
        self.assertFalse(eligible([.56,.54], .51))
        self.assertFalse(eligible([.56,.62], .51))
        self.assertTrue(eligible([.55,.60], .50))

    def test_margin(self):
        self.assertAlmostEqual(market_probability(self.r,"H"),10/19)
        self.assertIsNone(market_probability(self.r,"<2.5"))
        self.assertAlmostEqual(market_probability({"Avg<2.5":1.9,"Avg>2.5":1.9},"<2.5"),.5)

    def test_legacy_preserved(self):
        original = {"score":"1:0","odds":8.11}
        j = {"E0|2627|A|B":original.copy()}
        scan(self.now,j,self.load)
        self.assertEqual(len(j),2)
        self.assertEqual(j["E0|2627|A|B"],original)
