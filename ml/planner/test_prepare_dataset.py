import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from ml.planner.prepare_dataset import main


def example(prompt, answer):
    return {
        "conversations": [
            {"from": "system", "value": "Respond with the format in the task."},
            {"from": "human", "value": prompt},
            {"from": "gpt", "value": json.dumps(answer, ensure_ascii=False)},
        ]
    }


def legacy_guide():
    return {
        "title": "沿西安古城中轴走一日",
        "city": "西安",
        "province": "陕西",
        "place": "西安",
        "body": "上午在西安钟楼观察重檐攒尖顶和四条大街的交会。午餐在西安回民街体验牛羊肉泡馍与甑糕。",
        "itinerary": [{"day": "Day 1", "stops": [
            {"place": "钟楼", "start": "09:00", "end": "10:30",
             "notes": "从西安钟楼看四条大街交会，留意重檐攒尖顶与明代建筑构件。", "tips": ""},
            {"place": "回民街", "start": "11:00", "end": "13:00",
             "notes": "沿西安回民街北院门看回坊巷道，午餐可尝牛羊肉泡馍与甑糕。",
             "tips": "留时间步行观察北院门老街。"},
        ]}],
    }


class PrepareDatasetTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.cities = self.json_file("cities.json", {
            "西安": {"city": "Xi'an", "province": "Shaanxi", "mapCity": "西安市",
                  "aliases": ["西安市"], "provinceAliases": ["陕西", "陕西省"]},
        })
        self.pois = self.json_file("pois.json", {
            "西安市": {"钟楼": "西安钟楼", "回民街": "西安回民街"},
        })

    def json_file(self, name, value):
        path = self.root / name
        path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
        return path

    def jsonl_file(self, name, rows):
        path = self.root / name
        path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
        return path

    def run_converter(self, *args, output="out", mapped=True):
        dest = self.root / output
        arguments = ["--output-dir", str(dest), *map(str, args)]
        if mapped:
            arguments += ["--city-map", str(self.cities), "--poi-map", str(self.pois)]
        self.assertEqual(main(arguments), 0)
        return dest

    @staticmethod
    def load_split(path, name):
        return [json.loads(line) for line in (path / name).read_text(encoding="utf-8").splitlines()]

    def training_rows(self, output):
        return self.load_split(output, "train.jsonl") + self.load_split(output, "validation.jsonl")

    def test_converts_legacy_evidence_without_inventing_place_names_or_tips(self):
        guide = legacy_guide()
        path = self.jsonl_file("legacy.jsonl", [example("请安排西安古城一日游。", guide)])
        output = self.run_converter("--legacy", path)

        row, = self.training_rows(output)
        reply = json.loads(row["conversations"][-1]["value"])
        plan = reply["plan"]
        self.assertEqual(plan["mapCity"], "西安市")
        self.assertEqual(plan["province"], "Shaanxi")
        self.assertEqual(plan["city"], "Xi'an")
        self.assertEqual(plan["snapshot"], guide["body"])
        self.assertIn("牛羊肉泡馍", plan["localFlavors"])
        self.assertEqual([stop["mapPlace"] for stop in plan["days"][0]["stops"]], ["西安钟楼", "西安回民街"])
        self.assertEqual(plan["days"][0]["stops"][1]["notes"], guide["itinerary"][0]["stops"][1]["notes"])
        self.assertNotIn("tips", plan["days"][0]["stops"][0])

    def test_skips_unmapped_and_overlapping_legacy_plans(self):
        unmapped = legacy_guide()
        unmapped["itinerary"][0]["stops"][0]["place"] = "Unverified Tower"
        overlap = legacy_guide()
        overlap["itinerary"][0]["stops"][1]["start"] = "10:00"
        path = self.jsonl_file("bad.jsonl", [example("Unverified", unmapped), example("Overlap", overlap)])
        output = self.run_converter("--legacy", path)

        self.assertEqual(self.training_rows(output), [])
        summary = json.loads((output / "summary.json").read_text(encoding="utf-8"))
        self.assertEqual(summary["skipped"]["unverified_poi"], 1)
        self.assertEqual(summary["skipped"]["invalid_time"], 1)

    def test_uses_curator_food_context_and_lifts_only_explicit_tips(self):
        self.cities = self.json_file("cities.json", {
            "西安": {"city": "Xi'an", "province": "Shaanxi", "mapCity": "西安市",
                  "provinceAliases": ["陕西"], "localFlavors": {"zh": "回坊的牛羊肉泡馍可作为当地饮食例子。"}},
        })
        self.pois = self.json_file("pois.json", {"西安市": ["西安钟楼", "西安回民街"]})
        guide = legacy_guide()
        guide["body"] = "上午在西安钟楼观察重檐攒尖顶和四条大街的交会。"
        first, second = guide["itinerary"][0]["stops"]
        first["place"] = "西安钟楼"
        second.update(place="西安回民街", notes="沿北院门旧巷观察门楼砖雕和街面布局。提示：留意北院门街巷岔口。", tips="")
        path = self.jsonl_file("legacy.jsonl", [example("请安排西安古城一日游。", guide)])
        output = self.run_converter("--legacy", path)

        row, = self.training_rows(output)
        plan = json.loads(row["conversations"][-1]["value"])["plan"]
        self.assertEqual(plan["localFlavors"], "回坊的牛羊肉泡馍可作为当地饮食例子。")
        self.assertEqual(plan["days"][0]["stops"][1]["tips"], "留意北院门街巷岔口。")

        datasets = json.loads((output / "dataset_info.json").read_text(encoding="utf-8"))
        self.assertEqual(set(datasets), {"route_train", "route_validation"})
        self.assertEqual(datasets["route_train"]["columns"], {"messages": "conversations"})
        self.assertEqual(datasets["route_train"]["tags"]["assistant_tag"], "gpt")

    def test_preserves_specific_recent_clarification_without_mappings(self):
        recent = self.jsonl_file("recent.jsonl", [
            example("我想在陕西玩两天。", {"answer": "你想在陕西省的哪座城市游玩？", "plan": None}),
            example("请帮我做规划", {"answer": "请提供更多信息。", "plan": None}),
            example("我想在陕西玩两天。", {"answer": "你想在陕西省的哪座城市游玩？", "plan": None}),
        ])
        output = self.run_converter("--recent", recent, mapped=False)

        row, = self.training_rows(output)
        self.assertEqual(json.loads(row["conversations"][-1]["value"]), {
            "answer": "你想在陕西省的哪座城市游玩？", "plan": None,
        })

    def test_accepts_specific_recent_plan_and_drops_generic_notes(self):
        guide = legacy_guide()
        stops = guide["itinerary"][0]["stops"]
        plan = {
            "title": guide["title"], "destination": "西安", "city": "Xi'an", "mapCity": "西安市",
            "province": "Shaanxi", "snapshot": guide["body"], "experiences": [stops[0]["notes"]],
            "localFlavors": "西安回坊的牛羊肉泡馍和甑糕。", "days": [{"title": "西安古城", "stops": stops}],
        }
        weak = {**plan, "days": [{"title": "西安古城", "stops": [
            {**stop, "notes": "游览该景点，体验当地文化和景点特色，欣赏美丽的风景。"} for stop in stops
        ]}]}
        answer = "沿西安古城步行，在回坊停下来吃午餐。"
        path = self.jsonl_file("recent.jsonl", [
            example("我想看西安钟楼。", {"answer": answer, "plan": weak}),
            example("我想安排西安古城一日。", {"answer": {"answer": answer, "plan": plan}}),
        ])
        output = self.run_converter("--recent", path)

        row, = self.training_rows(output)
        reply = json.loads(row["conversations"][-1]["value"])
        self.assertEqual(reply["answer"], answer)
        self.assertEqual(reply["plan"]["snapshot"], guide["body"])
        summary = json.loads((output / "summary.json").read_text(encoding="utf-8"))
        self.assertEqual(summary["skipped"]["generic_notes"], 1)

    def test_keeps_duration_followup_and_filters_actual_geo_boilerplate(self):
        guide = legacy_guide()
        plan = {"title": guide["title"], "destination": "西安", "city": "Xi'an", "mapCity": "西安市",
                "province": "Shaanxi", "snapshot": guide["body"], "experiences": ["看钟楼重檐攒尖顶"],
                "localFlavors": "回坊的牛羊肉泡馍。", "days": [{"title": "西安古城", "stops": guide["itinerary"][0]["stops"]}]}
        actual_template = {**plan, "days": [{"title": "西安古城", "stops": [
            {**plan["days"][0]["stops"][0], "notes": "按开放区域慢慢走，留出停留、转场和休息时间。"},
        ]}]}
        followup = example("1", {"answer": "一天的古城路线。", "plan": plan})
        followup["conversations"][1:1] = example("去西安看看", {
            "answer": "你准备在西安游玩几天？", "plan": None,
        })["conversations"][1:]
        path = self.jsonl_file("followups.jsonl", [followup, example("看看西安钟楼", {
            "answer": "给你安排了一天。", "plan": actual_template,
        })])
        output = self.run_converter("--recent", path)

        row, = self.training_rows(output)
        self.assertEqual([turn["from"] for turn in row["conversations"]], ["system", "human", "gpt", "human", "gpt"])
        self.assertEqual(row["conversations"][3]["value"], "1")
        self.assertIsNone(json.loads(row["conversations"][2]["value"])["plan"])
        summary = json.loads((output / "summary.json").read_text(encoding="utf-8"))
        self.assertEqual(summary["skipped"]["generic_notes"], 1)

    def test_evaluation_prompts_are_unlabeled_and_excluded_from_both_splits(self):
        prompt = "请安排西安古城一日游。"
        path = self.jsonl_file("legacy.jsonl", [example(prompt, legacy_guide())])
        evaluation = self.jsonl_file("held-out.jsonl", [example("请安排西安古城一日游！", {"answer": "do not expose"})])
        output = self.run_converter("--legacy", path, "--evaluation-inputs", evaluation)

        self.assertEqual(self.training_rows(output), [])
        self.assertEqual(self.load_split(output, "evaluation_inputs.jsonl"), [
            {"conversations": [{"from": "human", "value": "请安排西安古城一日游！"}]},
        ])

    def test_cross_poi_cleanup_keeps_specific_notes_and_same_place_reuse(self):
        self.pois = self.json_file("pois.json", {"西安市": {
            "钟楼": "西安钟楼", "鼓楼": "西安鼓楼", "回民街": "西安回民街",
        }})
        shared = "预留一点时间拍照和休息。"
        specific = "对照斗拱和梁枋彩绘，辨别传统木构的构造和装饰。"
        tip = "拍照时注意不要挡住入口。"
        bell, drum, repeat = (legacy_guide() for _ in range(3))
        first_note = "观察钟楼明代重檐攒尖顶和古城四条大街的交会。"
        bell["itinerary"][0]["stops"][0].update(notes=first_note + specific + shared, tips=tip)
        drum["itinerary"][0]["stops"][0].update(
            place="鼓楼", notes="从鼓楼北侧看砖台基与木构塔身衔接。" + specific + shared, tips=tip,
        )
        repeat["itinerary"][0]["stops"] = [
            {**bell["itinerary"][0]["stops"][0], "tips": "从钟楼外侧观察四条大街的朝向。"},
        ]
        path = self.jsonl_file("legacy.jsonl", [
            example("钟楼加回坊的一天", bell), example("鼓楼加回坊的一天", drum), example("只看钟楼", repeat),
        ])
        output = self.run_converter("--legacy", path)

        plans = [json.loads(row["conversations"][-1]["value"])["plan"] for row in self.training_rows(output)]
        self.assertEqual(len(plans), 3)
        first_stops = [plan["days"][0]["stops"][0] for plan in plans]
        self.assertEqual(sum(stop["notes"] == first_note + specific for stop in first_stops), 2)
        self.assertTrue(all(specific in stop["notes"] and shared not in stop["notes"] for stop in first_stops))
        self.assertTrue(all(shared not in plan["experiences"] for plan in plans))
        self.assertEqual([stop.get("tips") for stop in first_stops], [None, None, "从钟楼外侧观察四条大街的朝向。"])
        summary = json.loads((output / "summary.json").read_text(encoding="utf-8"))["cross_poi_quality"]
        self.assertEqual(summary["notes_trimmed"], 3)
        self.assertEqual(summary["note_clauses_removed"], 3)
        self.assertEqual(summary["tips_removed"], 2)

    def test_cross_poi_cleanup_rejects_wholly_generic_repeated_notes(self):
        self.pois = self.json_file("pois.json", {"西安市": {
            "钟楼": "西安钟楼", "鼓楼": "西安鼓楼", "回民街": "西安回民街",
        }})
        bell, drum = (legacy_guide() for _ in range(2))
        bell["itinerary"][0]["stops"][0]["notes"] = "预留一点时间拍照和休息。"
        drum["itinerary"][0]["stops"][0].update(place="鼓楼", notes="预留一点时间拍照和休息！")
        path = self.jsonl_file("legacy.jsonl", [example("钟楼加回坊", bell), example("鼓楼加回坊", drum)])
        output = self.run_converter("--legacy", path)

        self.assertEqual(self.training_rows(output), [])
        summary = json.loads((output / "summary.json").read_text(encoding="utf-8"))
        self.assertEqual(summary["accepted"]["legacy"], 0)
        self.assertEqual(summary["skipped"]["cross_poi_boilerplate"], 2)
        self.assertEqual(summary["cross_poi_quality"]["records_rejected"], 2)

    def test_same_route_never_crosses_splits_and_outputs_are_reproducible(self):
        first = legacy_guide()
        second = legacy_guide()
        second["title"] = "在古城四条大街慢走"
        second["itinerary"][0]["stops"][0]["notes"] = "观察四条古城大街如何以钟楼为中心延伸，再留心绿釉瓦与斗拱。"
        legacy = self.jsonl_file("legacy.jsonl", [
            example("请安排西安古城一日游。", first),
            example("想去西安看看明代建筑和回坊饮食，有什么路线？", second),
        ])
        recent = self.jsonl_file("recent.jsonl", [
            example("我想在陕西玩两天。", {"answer": "你想在陕西省的哪座城市游玩？", "plan": None}),
        ])
        args = ("--legacy", legacy, "--recent", recent, "--validation-fraction", "0.5", "--seed", "19")
        output = self.run_converter(*args)
        rerun = self.run_converter(*args, output="rerun")

        train = self.load_split(output, "train.jsonl")
        validation = self.load_split(output, "validation.jsonl")
        self.assertTrue(train)
        self.assertTrue(validation)
        cities = lambda rows: {reply["plan"]["mapCity"] for row in rows
                             if (reply := json.loads(row["conversations"][-1]["value"]))["plan"]}
        self.assertFalse(cities(train) & cities(validation))
        self.assertIn("西安市", cities(train) | cities(validation))
        for name in ("train.jsonl", "validation.jsonl", "evaluation_inputs.jsonl", "summary.json", "dataset_info.json"):
            self.assertEqual((output / name).read_bytes(), (rerun / name).read_bytes())


if __name__ == "__main__":
    unittest.main()
