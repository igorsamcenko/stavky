import unittest
from scan import *


class Tests(unittest.TestCase):
    def setUp(self):
        self.now=datetime(2026,12,26,11,tzinfo=KYIV)
        self.r=dict(Div="E0",Date="26/12/2026",Time="15:00",HomeTeam="A",AwayTeam="B",AvgH="2.1")
        self.games=[dict(self.r,Date="20/11/2026",FTHG="2",FTAG="0")]*52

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
        self.r["AvgH"]="2.4"
        scan(self.now,j,self.load)
        self.assertEqual(len(j),1)
        x=next(iter(j.values()))
        self.assertEqual(x["odds"],2.1)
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
        self.r["Avg<2.5"] = "3.1"
        j = {}
        scan(self.now, j, self.load)
        self.assertEqual(len(j), 1)
        self.assertEqual(next(iter(j.values()))["key"], "<2.5")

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
        self.r["AvgH"]="2.5"
        scan(self.now, j, self.load, data)
        self.assertEqual(data["history"][0]["odds"],2.1)
        self.assertEqual(data["picks"][0]["odds"],2.5)
        scan(kickoff(self.r), j, self.load, data)
        self.assertFalse(data["picks"])
        self.assertEqual(len(data["history"]),1)
