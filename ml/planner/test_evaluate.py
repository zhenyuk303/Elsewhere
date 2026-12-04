import copy
import json
import unittest
from pathlib import Path

from evaluate import evaluate_reply, load_suite, messages_for, summarize


CASE = {
    "id": "test-xian",
    "messages": [{"role": "user", "content": "请安排西安两天。"}],
    "expected": {
        "outcome": "plan", "day_count": 2, "language": "zh",
        "city_aliases": ["西安", "西安市"], "map_city_aliases": ["西安市"],
        "landmarks": [
            {"name": "城墙", "aliases": ["西安城墙", "Xi'an City Wall", "永宁门"], "day": 1,
             "details": [["垛口"], ["永宁门"]], "tips": [["瓮城", "城门"]]},
            {"name": "碑林", "aliases": ["西安碑林博物馆", "碑林博物馆"], "day": 2,
             "details": [["开成石经"], ["碑刻"]], "tips": [["字帖", "拓片"]]},
        ],
    },
}

REPLY = {
    "answer": "这两天分别走城墙和看碑刻。",
    "plan": {
        "title": "西安两天", "destination": "西安", "province": "Shaanxi",
        "city": "西安", "mapCity": "西安市", "snapshot": "城墙和碑林各留半天。",
        "experiences": ["看城墙", "看碑刻"], "localFlavors": "尝一碗泡馍。",
        "days": [
            {"title": "城墙", "stops": [
                {"place": "西安城墙", "mapPlace": "永宁门", "start": "09:00", "end": "11:00",
                 "notes": "从永宁门上城，沿垛口观察城里外的街道。", "tips": "先检查瓮城通道，再决定步行方向。"},
            ]},
            {"title": "碑林", "stops": [
                {"place": "碑林博物馆", "mapPlace": "西安碑林博物馆", "start": "09:20", "end": "11:20",
                 "notes": "比较开成石经的碑刻，留意不同字的结构。", "tips": "带上想对照的字帖，看同一字在拓片里的写法。"},
            ]},
        ],
    },
}


class EvaluateTest(unittest.TestCase):
    def test_accepts_grounded_plan_in_completion_envelope(self):
        wrapped = {"choices": [{"message": {"content": json.dumps(REPLY)}}]}
        result = evaluate_reply(CASE, wrapped)
        self.assertTrue(result["passed"], result)
        self.assertEqual(summarize([result])["passed"], 1)

    def test_rejects_boilerplate_and_repeated_tips_independently_of_route(self):
        reply = copy.deepcopy(REPLY)
        for day in reply["plan"]["days"]:
            day["stops"][0]["notes"] = "按开放区域慢慢走，留出停留、转场和休息时间。"
            day["stops"][0]["tips"] = "预留时间慢慢走。"
        checks = evaluate_reply(CASE, reply)["checks"]
        self.assertTrue(checks["schema"])
        self.assertTrue(checks["route_uniqueness"])
        self.assertFalse(checks["generic_notes"])
        self.assertFalse(checks["repeated_notes"])
        self.assertFalse(checks["actionable_tips"])

    def test_flags_alias_duplicate_bad_times_and_false_verification(self):
        reply = copy.deepcopy(REPLY)
        reply["answer"] = "我已查询高德实时路线。"
        reply["plan"]["days"][1]["stops"][0].update(
            place="Xi'an City Wall", mapPlace="永宁门", start="12:00", end="11:00"
        )
        checks = evaluate_reply(CASE, reply)["checks"]
        self.assertFalse(checks["route_uniqueness"])
        self.assertFalse(checks["ordered_times"])
        self.assertFalse(checks["no_fake_routes"])

    def test_rejects_markdown_and_duplicate_json_keys(self):
        for reply in ("```json\n" + json.dumps(REPLY) + "\n```", '{"answer":"a","answer":"b","plan":null}'):
            with self.subTest(reply=reply):
                self.assertFalse(evaluate_reply(CASE, reply)["checks"]["schema"])

    def test_flags_a_time_change_in_a_descriptions_only_revision(self):
        case = copy.deepcopy(CASE)
        case["current_plan"] = copy.deepcopy(REPLY["plan"])
        case["expected"]["preserve_schedule"] = True
        drifted = copy.deepcopy(REPLY)
        drifted["plan"]["days"][0]["stops"][0]["start"] = "08:30"
        self.assertTrue(evaluate_reply(case, REPLY)["checks"]["preserve_schedule"])
        self.assertFalse(evaluate_reply(case, drifted)["checks"]["preserve_schedule"])

    def test_suite_fixes_the_xian_turns_and_city_ambiguity(self):
        suite = load_suite(Path(__file__).with_name("evaluation_cases.json"))
        xian = next(case for case in suite["cases"] if case["id"] == "xian-three-days")
        messages = messages_for(xian, suite["system_prompt"])
        self.assertEqual([m["content"] for m in messages if m["role"] == "user"], ["西安你规划一下呢", "3"])
        ambiguity = next(case for case in suite["cases"] if case["id"] == "suzhou-ambiguity")
        self.assertTrue(evaluate_reply(ambiguity, {"answer": "Which city: Suzhou, Jiangsu or Suzhou, Anhui?",
                                                     "plan": None})["passed"])


if __name__ == "__main__":
    unittest.main()
