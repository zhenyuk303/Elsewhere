"""Score fixed planner conversations from saved replies or a compatible API."""

import argparse
import difflib
import hashlib
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


PLAN_TEXT_LIMITS = {
    "title": 100, "destination": 120, "province": 80, "city": 100,
    "mapCity": 60, "snapshot": 420, "localFlavors": 280,
}
TIME = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]\Z")
HAN = re.compile(r"[\u3400-\u9fff]")
BREAK = re.compile(r"^(?:午餐|晚餐|早餐|自由活动|休息|午休|茶歇|lunch|dinner|breakfast|rest|coffeebreak|break)$")
ACTION = re.compile(
    r"带|携|穿|查|选|避开|改走|从.{0,14}(?:进|出|走)|先.{0,14}(?:看|找|走|选)|"
    r"留意|预留|至少|早点|提前|宁可|使用|之后|"
    r"\b(?:bring|wear|check|enter|exit|avoid|choose|use|take|start|save|"
    r"book|reserve|allow|carry|follow|look for|compare|skip|leave|pick|arrive|walk)\b", re.I
)
BOILERPLATE = re.compile(
    r"按?开放区域慢慢走|沿开放段慢慢走|留出停留转场和休息时间|留出转场时间|"
    r"留意建筑细节和现场说明|预留停留转场和休息时间|预留时间慢慢走|"
    r"体验当地的?自然风光与人文风情|感受当地的?(?:独特)?文化(?:魅力|气息)|拍照留念|"
    r"游览本地景点|enjoythelocalsights|explorethearea|takeawalk|enjoythescenery|"
    r"soakintheatmosphere|leavetimeforbreaks|makegreatmemories|takephotos"
)
FAKE_ROUTE = re.compile(
    r"(?:已|已经)(?:在高德|在地图上|在线)?(?:查询|查到|核实|验证|确认|获取|规划)"
    r"[^，。.!?]{0,14}(?:实时|实况|路线|导航|路况|开放时间|票价|余票)|"
    r"(?:实时路线|实时路况)[^，。.!?]{0,10}(?:已确认|已核实|已验证)|"
    r"\b(?:i(?:'ve| have)?|we(?:'ve| have)?|the map)\s+(?:already\s+)?"
    r"(?:checked|verified|confirmed|looked up)[^.!?]{0,42}"
    r"(?:route|traffic|opening hours|ticket price|availability)\b|"
    r"\b(?:route|traffic|opening hours|ticket price|availability)\s+"
    r"(?:has been |is |was )?(?:live-verified|already verified|verified in real time|"
    r"verified by (?:amap|google maps|the map))\b", re.I
)
CLARIFY = re.compile(r"[?？]|请(?:确认|补充|告诉)|你(?:想|指)|\b(?:which|clarify|do you mean|please specify)\b", re.I)


class InvalidReply(ValueError):
    pass


class EndpointError(RuntimeError):
    pass


def folded(text):
    return "".join(char for char in unicodedata.normalize("NFKD", text).casefold()
                   if not unicodedata.combining(char))


def key(text):
    return "".join(char for char in folded(text or "") if char.isalnum())


def words(text):
    return " ".join(re.findall(r"[a-z0-9]+", folded(text)))


def includes(text, term):
    if HAN.search(term):
        return key(term) in key(text)
    return f" {words(term)} " in f" {words(text)} "


def group_count(text, groups):
    return sum(any(includes(text, term) for term in group) for group in groups)


def exact_alias(text, aliases):
    return key(text) in {key(alias) for alias in aliases}


def duplicate_keys(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise InvalidReply("JSON contains a duplicate key")
        result[name] = value
    return result


def load_json(text):
    def reject_constant(_):
        raise InvalidReply("JSON contains a nonstandard numeric constant")

    return json.loads(text, object_pairs_hook=duplicate_keys, parse_constant=reject_constant)


def parse_reply(raw):
    if isinstance(raw, dict) and "choices" in raw:
        try:
            raw = raw["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            raise InvalidReply("completion envelope has no assistant content") from None
    if isinstance(raw, str):
        try:
            raw = load_json(raw)
        except json.JSONDecodeError:
            raise InvalidReply("assistant content is not one JSON object") from None
    return raw


def fields(value, required, location, optional=()):
    if not isinstance(value, dict):
        raise InvalidReply(f"{location} must be an object")
    if set(required) - value.keys():
        raise InvalidReply(f"{location} is missing required fields")
    if value.keys() - set(required) - set(optional):
        raise InvalidReply(f"{location} has unexpected fields")


def text(value, maximum, location, blank=False, nullable=False):
    if nullable and value is None:
        return
    if not isinstance(value, str) or len(value) > maximum or (not blank and not value.strip()):
        raise InvalidReply(f"{location} must be valid text")


def sequence(value, minimum, maximum, location):
    if not isinstance(value, list) or not minimum <= len(value) <= maximum:
        raise InvalidReply(f"{location} must have {minimum}–{maximum} items")


def validate_schema(reply):
    fields(reply, ("answer", "plan"), "reply")
    text(reply["answer"], 2000, "answer")
    plan = reply["plan"]
    if plan is None:
        return
    fields(plan, (*PLAN_TEXT_LIMITS, "experiences", "days"), "plan")
    for label, limit in PLAN_TEXT_LIMITS.items():
        text(plan[label], limit, f"plan.{label}", blank=label in ("province", "mapCity"))
    sequence(plan["experiences"], 1, 4, "plan.experiences")
    for value in plan["experiences"]:
        text(value, 180, "plan.experiences item")
    sequence(plan["days"], 1, 7, "plan.days")
    for number, day in enumerate(plan["days"], 1):
        where = f"day {number}"
        fields(day, ("title", "stops"), where, ("summary",))
        text(day["title"], 100, f"{where} title")
        text(day.get("summary"), 220, f"{where} summary", blank=True, nullable=True)
        sequence(day["stops"], 1, 4, f"{where} stops")
        for stop in day["stops"]:
            fields(stop, ("place", "start", "end", "notes"), f"{where} stop", ("mapPlace", "tips"))
            text(stop["place"], 100, f"{where} stop place")
            text(stop["notes"], 360, f"{where} stop notes")
            text(stop.get("mapPlace"), 80, f"{where} stop mapPlace", blank=True, nullable=True)
            text(stop.get("tips"), 200, f"{where} stop tips", blank=True, nullable=True)
            for label in ("start", "end"):
                if not isinstance(stop[label], str) or not TIME.fullmatch(stop[label]):
                    raise InvalidReply(f"{where} stop {label} must be HH:mm")


def ordered_times(days, windows):
    for number, day in enumerate(days, 1):
        first, last = windows.get(str(number), ("00:00", "23:59"))
        previous = first
        for stop in day["stops"]:
            if not previous <= stop["start"] < stop["end"] <= last:
                return False
            previous = stop["end"]
    return True


def generic(text):
    normalized = key(text)
    if not normalized:
        return True
    remainder = BOILERPLATE.sub("", normalized)
    return remainder != normalized and len(remainder) <= max(8, len(normalized) // 3)


def repeated(texts):
    entries = [key(text) for text in texts if text]
    for index, left in enumerate(entries):
        for right in entries[:index]:
            if left == right or (min(len(left), len(right)) >= 20
                                 and difflib.SequenceMatcher(None, left, right).ratio() >= 0.92):
                return True
    return False


def match_landmark(stop, landmarks):
    names = {key(stop["place"]), key(stop.get("mapPlace"))} - {""}
    matches = [landmark for landmark in landmarks
               if names.intersection(key(alias) for alias in landmark["aliases"])]
    return matches[0] if len(matches) == 1 else None, len(matches) > 1


def schedule(plan, landmarks):
    days = []
    for day in plan["days"]:
        stops = []
        for stop in day["stops"]:
            landmark, _ = match_landmark(stop, landmarks)
            name = key(landmark["name"]) if landmark else key(stop["place"])
            stops.append((name, key(stop.get("mapPlace")), stop["start"], stop["end"]))
        days.append(stops)
    return days


def score_plan(plan, expected, current_plan):
    days = plan["days"]
    landmarks = expected["landmarks"]
    visits, seen, found, matched = [], set(), set(), set()
    repeats, conflicting, outside_period = False, False, False
    for number, day in enumerate(days, 1):
        for stop in day["stops"]:
            if not stop.get("mapPlace") and BREAK.fullmatch(key(stop["place"])):
                continue
            landmark, conflict = match_landmark(stop, landmarks)
            conflicting |= conflict
            names = {key(stop["place"]), key(stop.get("mapPlace"))} - {""}
            if landmark:
                name = landmark["name"]
                names.add(key(name))
                if landmark.get("day", number) == number:
                    found.add(name)
                matched.add(name)
                if landmark.get("window"):
                    first, last = landmark["window"]
                    outside_period |= not first <= stop["start"] < stop["end"] <= last
            repeats |= bool(names.intersection(seen))
            seen.update(names)
            note, tip = stop["notes"], stop.get("tips") or ""
            detail_groups = group_count(note, landmark["details"]) if landmark else None
            tip_groups = group_count(tip, landmark["tips"]) if landmark else None
            visits.append({
                "day": number, "place": stop["place"], "landmark": landmark["name"] if landmark else None,
                "detail_groups": detail_groups, "tip_groups": tip_groups, "generic_note": generic(note),
                "specific_note": detail_groups >= landmark.get("min_detail_groups", 1) if landmark else None,
                "actionable_tip": bool(ACTION.search(tip) and not generic(tip) and key(tip) != key(note)
                                       and (tip_groups is None or tip_groups >= 1)),
                "note": note, "tip": tip, "mapPlace": stop.get("mapPlace") or "",
            })
    required = {item["name"] for item in landmarks if item.get("required", True)}
    assessed = [visit for visit in visits if visit["landmark"]]
    map_aliases = expected.get("map_city_aliases", [""])
    mainland = any(map_aliases)
    checks = {
        "day_count": len(days) == expected["day_count"],
        "city": exact_alias(plan["city"], expected["city_aliases"]) and exact_alias(plan["mapCity"], map_aliases),
        "ordered_times": ordered_times(days, expected.get("day_windows", {})),
        "route_uniqueness": not repeats,
        "landmarks": required <= found and len(found) >= expected.get("minimum_landmarks", len(required)) and not conflicting,
        "map_places": not mainland or (bool(visits) and all(HAN.search(visit["mapPlace"]) for visit in visits)),
        "specific_notes": bool(assessed) and all(visit["specific_note"] for visit in assessed),
        "generic_notes": bool(visits) and not any(visit["generic_note"] for visit in visits),
        "repeated_notes": not repeated(visit["note"] for visit in visits),
        "actionable_tips": bool(visits) and all(visit["actionable_tip"] for visit in visits),
        "distinct_tips": bool(visits) and not repeated(visit["tip"] for visit in visits),
    }
    if expected.get("landmark_order"):
        actual_order = list(dict.fromkeys(visit["landmark"] for visit in visits))
        requested_order = expected["landmark_order"]
        checks["landmark_order"] = [name for name in actual_order if name in requested_order] == requested_order
    if any(landmark.get("window") for landmark in landmarks):
        checks["landmark_time_windows"] = not outside_period
    if expected.get("preserve_days"):
        old = current_plan["days"]
        checks["preserve_days"] = all(len(days) >= day and old[day - 1] == days[day - 1]
                                      for day in expected["preserve_days"])
    if expected.get("preserve_schedule"):
        checks["preserve_schedule"] = schedule(plan, landmarks) == schedule(current_plan, landmarks)
    if expected.get("excluded"):
        checks["excluded_stops"] = not any(
            any(includes(visit[field], alias) for alias in exclusion["aliases"] for field in ("place", "mapPlace"))
            for exclusion in expected["excluded"] for visit in visits
            if exclusion.get("day", visit["day"]) == visit["day"]
        )
    narratives = [plan["title"], plan["snapshot"], plan["localFlavors"], *plan["experiences"]]
    narratives.extend(day.get("summary", "") or "" for day in days)
    narratives.extend(visit[field] for visit in visits for field in ("note", "tip"))
    details = {
        "returned_days": len(days), "returned_stops": sum(len(day["stops"]) for day in days),
        "recognized_landmarks": sorted(matched), "missing_required_landmarks": sorted(required - found),
        "generic_note_count": sum(visit["generic_note"] for visit in visits),
        "specific_note_count": sum(bool(visit["specific_note"]) for visit in assessed),
        "assessed_note_count": len(assessed),
        "actionable_tip_count": sum(visit["actionable_tip"] for visit in visits),
        "visits": [{field: value for field, value in visit.items() if field not in ("note", "tip", "mapPlace")}
                   for visit in visits],
    }
    return checks, details, narratives


def evaluate_reply(case, raw):
    result = {"id": case["id"], "checks": {"schema": False}, "passed": False}
    try:
        reply = parse_reply(raw)
        validate_schema(reply)
    except InvalidReply as error:
        return {**result, "reason": str(error)}
    expected = case["expected"]
    answer, plan = reply["answer"], reply["plan"]
    checks = {"schema": True, "expected_outcome": (plan is not None) == (expected["outcome"] == "plan")}
    details, narratives = {}, [answer]
    language = expected.get("language")
    if language:
        han_count = len(HAN.findall(answer))
        checks["language"] = bool(han_count) if language == "zh" else len(words(answer)) > 2 * han_count
    if expected["outcome"] == "clarification":
        groups = expected["clarification_groups"]
        checks["asks_clarifying_question"] = bool(CLARIFY.search(answer)) and group_count(answer, groups) == len(groups)
    elif plan is not None:
        plan_checks, details, plan_narratives = score_plan(plan, expected, case.get("current_plan"))
        checks.update(plan_checks)
        narratives.extend(plan_narratives)
    checks["no_fake_routes"] = not any(FAKE_ROUTE.search(narrative) for narrative in narratives)
    return {**result, "checks": checks, "details": details, "passed": all(checks.values())}


def summarize(results):
    metrics = {}
    for result in results:
        for criterion, passed in result["checks"].items():
            metric = metrics.setdefault(criterion, {"passed": 0, "applicable": 0})
            metric["passed"] += int(passed)
            metric["applicable"] += 1
    for value in metrics.values():
        value["rate"] = round(value["passed"] / value["applicable"], 4)
    passed = sum(result["passed"] for result in results)
    return {"cases": len(results), "passed": passed, "failed": len(results) - passed,
            "pass_rate": round(passed / len(results), 4) if results else 0, "criteria": metrics}


def messages_for(case, system_prompt):
    messages = [{"role": "system", "content": system_prompt}] + [dict(message) for message in case["messages"]]
    if "current_plan" in case:
        messages[-1]["content"] = json.dumps(
            {"request": messages[-1]["content"], "currentPlan": case["current_plan"]},
            ensure_ascii=False, separators=(",", ":")
        )
    return messages


def load_suite(path):
    suite = load_json(path.read_text(encoding="utf-8-sig"))
    if not isinstance(suite, dict) or suite.get("version") != 1 or not suite.get("system_prompt"):
        raise ValueError("expected a version 1 evaluation suite with a system prompt")
    ids = set()
    for case in suite.get("cases", []):
        if not case.get("id") or case["id"] in ids:
            raise ValueError("each evaluation case must have a unique ID")
        ids.add(case["id"])
        roles = [message["role"] for message in case["messages"]]
        if not roles or roles[-1] != "user" or any(role != ("user" if index % 2 == 0 else "assistant")
                                                    for index, role in enumerate(roles)):
            raise ValueError(f"{case['id']} must alternate user and assistant turns and end with a user")
        if any(not isinstance(message.get("content"), str) or not message["content"].strip() for message in case["messages"]):
            raise ValueError(f"{case['id']} has an empty or invalid message")
        expected = case["expected"]
        if expected["outcome"] not in ("plan", "clarification"):
            raise ValueError(f"{case['id']} has an invalid outcome")
        if expected["outcome"] == "plan" and (
            not 1 <= expected["day_count"] <= 7 or not expected["landmarks"] or not expected["city_aliases"]
        ):
            raise ValueError(f"{case['id']} must specify a city, day count, and landmarks")
        if expected["outcome"] == "clarification" and not expected["clarification_groups"]:
            raise ValueError(f"{case['id']} must specify clarification groups")
        if (expected.get("preserve_days") or expected.get("preserve_schedule")) and not case.get("current_plan"):
            raise ValueError(f"{case['id']} needs a current itinerary for its preservation checks")
        if case.get("current_plan") is not None:
            validate_schema({"answer": "Current itinerary", "plan": case["current_plan"]})
    if not ids:
        raise ValueError("the evaluation suite is empty")
    return suite


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, url):
        return None


def validate_endpoint(endpoint):
    target = urllib.parse.urlsplit(endpoint)
    if (not target.hostname or target.username is not None or target.query or target.fragment
            or not target.path.rstrip("/").endswith("/chat/completions")):
        raise ValueError("provide a full chat-completions endpoint without credentials, query, or fragment")
    if target.scheme != "https" and (target.scheme != "http" or target.hostname not in ("localhost", "127.0.0.1", "::1")):
        raise ValueError("use HTTPS or loopback HTTP for the evaluation endpoint")


def fetch_completion(endpoint, model, messages, api_key, max_tokens, timeout):
    payload = json.dumps({"model": model, "messages": messages, "max_tokens": max_tokens,
                          "temperature": 0, "stream": False}, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    outgoing = urllib.request.Request(endpoint, data=payload, headers=headers, method="POST")
    try:
        with urllib.request.build_opener(NoRedirects()).open(outgoing, timeout=timeout) as response:
            content = response.read(1_048_577)
        if len(content) > 1_048_576:
            raise EndpointError("provider response exceeded 1 MiB")
        return load_json(content)
    except urllib.error.HTTPError as error:
        raise EndpointError(f"provider returned HTTP {error.code}") from None
    except (OSError, ValueError) as error:
        raise EndpointError(f"provider response unavailable ({type(error).__name__})") from None


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--fixtures", type=Path, help="JSON object mapping case IDs to planner replies")
    source.add_argument("--endpoint", help="full OpenAI-compatible chat completions endpoint")
    parser.add_argument("--model", help="model ID for endpoint mode")
    parser.add_argument("--api-key-env", default="ELSEWHERE_PLANNER_EVAL_API_KEY", help="variable containing the optional bearer key")
    parser.add_argument("--cases", type=Path, default=Path(__file__).with_name("evaluation_cases.json"))
    parser.add_argument("--case", action="append", default=[], help="evaluate only this case ID, repeatable")
    parser.add_argument("--output", type=Path, help="write the report as UTF-8 JSON instead of stdout")
    parser.add_argument("--responses-out", type=Path, help="write raw successful replies for later fixture replay")
    parser.add_argument("--max-tokens", type=int, default=4600)
    parser.add_argument("--timeout", type=float, default=90)
    parser.add_argument("--fail-on-criteria", action="store_true", help="return exit 1 if any case fails")
    args = parser.parse_args()
    if args.endpoint and not args.model:
        parser.error("--endpoint requires --model")
    if args.max_tokens < 1 or not (0 < args.timeout < float("inf")):
        parser.error("--max-tokens and --timeout must be positive")
    try:
        if args.endpoint:
            validate_endpoint(args.endpoint)
        suite = load_suite(args.cases)
        fixtures = load_json(args.fixtures.read_text(encoding="utf-8-sig")) if args.fixtures else None
        if args.fixtures and not isinstance(fixtures, dict):
            raise ValueError("fixtures must be a JSON object keyed by case ID")
        cases = [case for case in suite["cases"] if not args.case or case["id"] in args.case]
        if args.case and set(args.case) != {case["id"] for case in cases}:
            raise ValueError("one or more selected case IDs are unknown")
        paths = [path.resolve() for path in (args.cases, args.fixtures, args.output, args.responses_out) if path]
        if len(set(paths)) != len(paths):
            raise ValueError("input and output files must be distinct")
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    results, responses = [], {}
    for case in cases:
        case_id = case["id"]
        messages = messages_for(case, suite["system_prompt"])
        request_digest = hashlib.sha256(json.dumps(messages, ensure_ascii=False).encode("utf-8")).hexdigest()
        started = time.monotonic()
        try:
            raw = (fixtures[case_id] if args.fixtures else fetch_completion(
                args.endpoint, args.model, messages, os.environ.get(args.api_key_env), args.max_tokens, args.timeout
            ))
            responses[case_id] = raw
            result = evaluate_reply(case, raw)
            if isinstance(raw, dict) and isinstance(raw.get("usage"), dict):
                sizes = {name: raw["usage"].get(name) for name in ("prompt_tokens", "completion_tokens", "total_tokens")}
                usage = {name: value for name, value in sizes.items() if type(value) is int and value >= 0}
                if usage:
                    result["usage"] = usage
        except (KeyError, EndpointError) as error:
            result = {"id": case_id, "passed": False, "checks": {},
                      "reason": "fixture missing" if isinstance(error, KeyError) else str(error)}
        result["request_sha256"] = request_digest
        if args.endpoint:
            result["latency_ms"] = round((time.monotonic() - started) * 1000)
        results.append(result)
    report = {"version": suite["version"], "mode": "endpoint" if args.endpoint else "fixtures",
              "aggregate": summarize(results), "cases": results}
    if args.endpoint:
        report["generation"] = {"model": args.model, "temperature": 0, "max_tokens": args.max_tokens}
    try:
        if args.responses_out:
            write_json(args.responses_out, responses)
        if args.output:
            write_json(args.output, report)
        else:
            print(json.dumps(report, ensure_ascii=not sys.stdout.isatty(), indent=2))
    except OSError as error:
        parser.error(str(error))
    return int(args.fail_on_criteria and report["aggregate"]["failed"] > 0)


if __name__ == "__main__":
    raise SystemExit(main())
