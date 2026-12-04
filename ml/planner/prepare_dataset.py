"""Prepare verified Planner training data from legacy and current ShareGPT JSONL.

City mapping keys are source city names. A value supplies city, province, mapCity,
optional aliases and provinceAliases arrays, and an optional localFlavors string or
an object with zh, en and/or default text. POI evidence is nested under the canonical
mapCity and accepts an alias-to-canonical object or a list of verified canonical names.
Mappings and food context should be backed by geographic evidence. Unmapped plans
are skipped. Clarifications do not require either mapping.

Training outputs use ShareGPT conversations and hold each canonical destination
together. Optional evaluation inputs are read as ShareGPT rows or {"prompt": ...};
only their prompts are exported, and overlaps are excluded from both splits.
"""

import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unicodedata


SYSTEM = (
    'Reply as JSON with "answer" and "plan". Ask a specific clarification with a null plan when '
    'the destination or duration is missing. A plan contains title, destination, province, city, mapCity, '
    'snapshot, experiences, localFlavors and days. Each day has a title and ordered stops with place, '
    'mapPlace, start, end and notes. Day summary and stop tips are optional. Use concrete details grounded '
    'in the named places and preserve the requested destination, time and constraints.'
)
TIME = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")
HAN = re.compile(r"[\u3400-\u9fff]")
SENTENCE = re.compile(r"(?<=[。！？!?])|(?<=\.)\s+|\n+")
NOTE_CLAUSE = re.compile(r"(?<=[。！？!?;；])|(?<=\.)\s+|\n+")
GENERIC = re.compile(
    r"感受当地(?:风情|文化)|体验当地文化|自由游览|欣赏美丽的风景|游览该景点|"
    r"(?:按|沿)开放区域慢慢走|先看最感兴趣的展区，预留时间自行参观|留意建筑细节和现场说明|"
    r"explore (?:the area|at your own pace)|immerse yourself|enjoy the (?:views|scenery|atmosphere)|"
    r"experience (?:the )?local culture|visit this (?:place|attraction)|try local (?:food|cuisine)", re.I,
)
SHARED_BOILERPLATE = re.compile(
    r"(?:预留|留出)(?:一点|一些|足够的?)?时间(?:拍照|休息|散步|参观|慢慢走)"
    r"(?:(?:和|并|或)(?:拍照|休息|散步|参观|慢慢走))*(?:留念)?|"
    r"(?:take|leave|allow|make)(?: some| enough| extra)? time (?:to|for) "
    r"(?:take photos?|photos?|photographs?|rest|relax|a break|a leisurely walk)"
    r"(?:(?: and | or )(?:take photos?|rest|relax|a break|a leisurely walk))*",
    re.I,
)
FOOD = re.compile(
    r"泡馍|甑糕|糕点|烧饼|面食|面条|小吃|茶饮|菜肴|风味餐|品尝|肉夹馍|"
    r"\b(?:noodles?|dumplings?|pastr(?:y|ies)|stew|rice|soup|bread|tea|skewers?|"
    r"tasting|roast|pancakes?|seafood|desserts?)\b", re.I,
)
CITY_QUESTION = re.compile(
    r"哪(?:一|座|个)?城市|哪个地方|什么地方|目的地(?:是|在哪)|\b(?:which|what) city\b|\bwhere would you like to\b", re.I,
)
DURATION_QUESTION = re.compile(r"几(?:天|日)|多久|多少天|\bhow (?:many days|long)\b", re.I)
TIP_LABEL = re.compile(r"^(?:小贴士|提示|建议|practical tip|tips?)[：:]\s*(.+)$", re.I)
PRACTICAL_SENTENCE = re.compile(r"^(?:if\b|allow\b|leave (?:enough |some |extra )?time\b|save time\b|"
                                r"时间紧|如果|若|预留|避开|建议先|注意)", re.I)


class SkipExample(ValueError):
    pass


@dataclass(frozen=True)
class City:
    name: str
    province: str
    map_city: str
    province_aliases: frozenset
    local_flavors: tuple


@dataclass(frozen=True)
class Example:
    prompt: str
    response: dict
    source: str
    group: tuple
    signature: tuple
    history: tuple = ()

    def input_text(self):
        return "\n".join([value for role, value in self.history if role == "human"] + [self.prompt])

    def sharegpt(self):
        return {"conversations": [
            {"from": "system", "value": SYSTEM},
            *({"from": role, "value": value} for role, value in self.history),
            {"from": "human", "value": self.prompt},
            {"from": "gpt", "value": encode(self.response)},
        ]}


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def key(text):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", text).casefold())


def clean(value):
    return value.strip() if isinstance(value, str) else ""


def text(value, max_length, reason="invalid_plan"):
    value = clean(value)
    if not value or len(value.encode("utf-16-le", errors="surrogatepass")) // 2 > max_length:
        raise SkipExample(reason)
    return value


def mapping_file(path):
    value = json.loads(path.read_text(encoding="utf-8-sig")) if path else {}
    if not isinstance(value, dict):
        raise ValueError(f"{path} must contain a JSON object")
    return value


def add_alias(mapping, alias, target):
    normalized = key(alias)
    if not normalized:
        raise ValueError("Mapping aliases must be non-empty")
    if normalized in mapping and mapping[normalized] != target:
        raise ValueError(f"Conflicting mapping for {alias!r}")
    mapping[normalized] = target


def aliases_for(item, field):
    aliases = item.get(field, [])
    if not isinstance(aliases, list) or any(not isinstance(alias, str) or not key(alias) for alias in aliases):
        raise ValueError(f"{field} must be an array of non-empty strings")
    return aliases


def food_context(value):
    if value is None:
        return ()
    if isinstance(value, str):
        return (("default", text(value, 280)),)
    if not isinstance(value, dict) or value.keys() - {"zh", "en", "default"}:
        raise ValueError("localFlavors must be a string or an object with zh, en and/or default keys")
    return tuple(sorted((language, text(flavor, 280)) for language, flavor in value.items()))


def load_evidence(city_path, poi_path):
    cities = {}
    for alias, item in mapping_file(city_path).items():
        if not isinstance(item, dict):
            raise ValueError(f"City {alias!r} must map to an object")
        province = text(item.get("province"), 80)
        provinces = frozenset(key(name) for name in [province, *aliases_for(item, "provinceAliases")])
        city = City(text(item.get("city"), 100), province, text(item.get("mapCity"), 60), provinces,
                    food_context(item.get("localFlavors")))
        for name in [alias, city.name, city.map_city, *aliases_for(item, "aliases")]:
            add_alias(cities, name, city)

    points = {}
    for map_city, aliases in mapping_file(poi_path).items():
        if isinstance(aliases, list):
            pairs = ((text(name, 80), name) for name in aliases)
        elif isinstance(aliases, dict):
            pairs = aliases.items()
        else:
            raise ValueError(f"POIs for {map_city!r} must be an alias mapping or a list of canonical names")
        local = points.setdefault(key(map_city), {})
        for alias, canonical in pairs:
            canonical = text(canonical, 80)
            add_alias(local, alias, canonical)
            add_alias(local, canonical, canonical)
    return cities, points


def jsonl(paths):
    for path in paths:
        with path.open(encoding="utf-8-sig") as source:
            for line in source:
                if line.strip():
                    try:
                        yield json.loads(line)
                    except json.JSONDecodeError:
                        yield None


def read_turns(row):
    raw = row.get("conversations", row.get("messages")) if isinstance(row, dict) else None
    if not isinstance(raw, list) or any(not isinstance(turn, dict) for turn in raw):
        raise SkipExample("invalid_conversation")
    aliases = {"human": "user", "user": "user", "gpt": "assistant", "assistant": "assistant", "system": "system"}
    turns = []
    for turn in raw:
        role = aliases.get(turn.get("from", turn.get("role")))
        if not role:
            raise SkipExample("invalid_conversation")
        if role != "system":
            turns.append((role, turn.get("value", turn.get("content"))))
    return turns


def reply_object(value):
    if isinstance(value, str):
        value = value.strip()
        fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", value, re.I | re.S)
        try:
            value = json.loads(fenced.group(1) if fenced else value)
        except json.JSONDecodeError:
            raise SkipExample("invalid_reply") from None
    if not isinstance(value, dict):
        raise SkipExample("invalid_reply")
    return value


def resolve_city(plan, cities):
    names = [clean(plan.get("city")), clean(plan.get("mapCity"))]
    resolved = {cities.get(key(name)) for name in names if name}
    if len(resolved) != 1 or None in resolved:
        raise SkipExample("unverified_city")
    city = resolved.pop()
    province = clean(plan.get("province"))
    if province and key(province) not in city.province_aliases:
        raise SkipExample("unverified_city")
    return city


def without_stop_name(note, place, canonical):
    detail = note.casefold()
    for label in sorted({place.casefold(), canonical.casefold()}, key=len, reverse=True):
        detail = detail.replace(label, " ")
    return detail


def detail_signature(note, place, canonical):
    detail = without_stop_name(note, place, canonical)
    if GENERIC.search(detail) or (len(HAN.findall(detail)) < 10 and len(re.findall(r"[a-z]{2,}", detail)) < 7):
        raise SkipExample("generic_notes")
    return key(detail)


def normalize_days(items, local_pois, legacy):
    if not isinstance(items, list) or not 1 <= len(items) <= 7:
        raise SkipExample("invalid_days")
    days, details, visited = [], set(), set()
    for index, day in enumerate(items, 1):
        if not isinstance(day, dict):
            raise SkipExample("invalid_days")
        inputs = day.get("stops")
        if not isinstance(inputs, list) or not 1 <= len(inputs) <= 4:
            raise SkipExample("invalid_stops")
        title = day.get("title") or (day.get("day") if legacy else None)
        result = {"title": text(clean(title) or (f"Day {index}" if legacy else ""), 100), "stops": []}
        if clean(day.get("summary")):
            result["summary"] = text(day["summary"], 220)
        previous_end = ""
        for stop in inputs:
            if not isinstance(stop, dict):
                raise SkipExample("invalid_stops")
            place = text(stop.get("place"), 100)
            canonical = local_pois.get(key(place))
            map_place = clean(stop.get("mapPlace"))
            if not canonical or (map_place and local_pois.get(key(map_place)) != canonical):
                raise SkipExample("unverified_poi")
            if key(canonical) in visited:
                raise SkipExample("repeated_stop")
            visited.add(key(canonical))
            start, end = clean(stop.get("start")), clean(stop.get("end"))
            if not TIME.fullmatch(start) or not TIME.fullmatch(end) or not previous_end <= start < end:
                raise SkipExample("invalid_time")
            previous_end = end
            notes = text(stop.get("notes"), 360, "generic_notes")
            detail = detail_signature(notes, place, canonical)
            if detail in details:
                raise SkipExample("repeated_template")
            details.add(detail)
            entry = {"place": place, "mapPlace": canonical, "start": start, "end": end, "notes": notes}
            tip = clean(stop.get("tips")) or source_tip(notes)
            if tip:
                entry["tips"] = text(tip, 200)
            result["stops"].append(entry)
        days.append(result)
    return days


def excerpts(values, limit):
    for value in values:
        for sentence in SENTENCE.split(value):
            sentence = sentence.strip()
            if sentence and len(sentence.encode("utf-16-le", errors="surrogatepass")) // 2 <= limit:
                yield sentence


def source_tip(notes):
    sentences = list(excerpts([notes], 200))
    for sentence in sentences:
        match = TIP_LABEL.match(sentence)
        if match:
            return match[1]
    return next((sentence for sentence in reversed(sentences) if len(sentences) > 1
                 and PRACTICAL_SENTENCE.search(sentence) and not GENERIC.search(sentence)), "")


def notes_snapshot(days):
    return " ".join(next(excerpts([day["stops"][0]["notes"]], 125), day["stops"][0]["place"])
                    for day in days[:3])


def make_plan(raw, city, points, legacy):
    title = text(raw.get("title"), 100)
    days = normalize_days(raw.get("itinerary" if legacy else "days"), points.get(key(city.map_city), {}), legacy)
    if legacy:
        body = clean(raw.get("body"))
        notes = [stop["notes"] for day in days for stop in day["stops"]]
        snapshot = body if body and len(body.encode("utf-16-le", errors="surrogatepass")) // 2 <= 420 else next(excerpts([body], 420), "")
        if not snapshot:
            snapshot = notes_snapshot(days)
        experiences = list(dict.fromkeys(excerpts(notes, 180)))[:4]
        flavors = next((line for line in excerpts([*notes, body], 280)
                        if FOOD.search(line) and not GENERIC.search(line)), "")
        destination = city.name
    else:
        snapshot, experiences, flavors = raw.get("snapshot"), raw.get("experiences"), raw.get("localFlavors")
        destination = raw.get("destination")
        if not FOOD.search(clean(flavors)) or GENERIC.search(clean(flavors)):
            flavors = ""
    if not flavors:
        language = "zh" if HAN.search(clean(snapshot)) else "en"
        context = dict(city.local_flavors)
        flavors = context.get(language, context.get("default", ""))
        if not flavors:
            raise SkipExample("missing_food_evidence")
    if not isinstance(experiences, list) or not 1 <= len(experiences) <= 4:
        raise SkipExample("invalid_experiences")
    return {
        "title": title, "destination": text(destination, 120), "province": city.province,
        "city": city.name, "mapCity": city.map_city, "snapshot": text(snapshot, 420),
        "experiences": [text(item, 180, "invalid_experiences") for item in experiences],
        "localFlavors": text(flavors, 280), "days": days,
    }


def convert(row, source, cities, points):
    turns = read_turns(row)
    legacy = source == "legacy"
    if (not turns or (legacy and len(turns) != 2)
            or [role for role, _ in turns] != ["user", "assistant"] * (len(turns) // 2)):
        raise SkipExample("unsupported_turns")
    history = []
    for (_, before), (_, reply_before) in zip(turns[:-2:2], turns[1:-1:2]):
        previous = reply_object(reply_before)
        question = clarification(previous)
        history.extend([("human", text(before, 16000, "invalid_prompt")),
                        ("gpt", encode({"answer": question, "plan": None}))])
    prompt = text(turns[-2][1], 16000, "invalid_prompt")
    reply = reply_object(turns[-1][1])
    nested = reply.get("answer")
    if not legacy and "plan" not in reply and isinstance(nested, dict):
        reply = nested
    raw = reply if legacy else reply.get("plan")
    if not legacy and raw is None:
        question = clarification(reply)
        topics = tuple(label for label, pattern in (("city", CITY_QUESTION), ("duration", DURATION_QUESTION)) if pattern.search(question))
        return Example(prompt, {"answer": question, "plan": None}, source,
                       ("clarification", *topics), ("clarification", key(question)), tuple(history))
    if not isinstance(raw, dict):
        raise SkipExample("invalid_reply")
    city = resolve_city(raw, cities)
    plan = make_plan(raw, city, points, legacy)
    answer = plan["title"] if legacy else text(reply.get("answer"), 2000)
    route = tuple(tuple(key(stop["mapPlace"]) for stop in day["stops"]) for day in plan["days"])
    return Example(prompt, {"answer": answer, "plan": plan}, source,
                   ("city", key(city.map_city)), ("route", key(city.map_city), route), tuple(history))


def clarification(reply):
    question = text(reply.get("answer"), 2000, "generic_clarification")
    if reply.get("plan") is not None or not re.search(r"[?？]", question) or not (
            CITY_QUESTION.search(question) or DURATION_QUESTION.search(question)):
        raise SkipExample("generic_clarification")
    return question


def note_clauses(stop):
    for clause in NOTE_CLAUSE.split(stop["notes"]):
        literal = clause.strip()
        if literal:
            yield literal, without_stop_name(literal, stop["place"], stop["mapPlace"])


def is_shared_boilerplate(detail, shared):
    if key(detail) not in shared:
        return False
    phrase = detail.strip(" \t.,，。！？!?;；")
    return bool(GENERIC.fullmatch(phrase) or SHARED_BOILERPLATE.fullmatch(phrase))


def clean_cross_poi(examples, skipped):
    note_owners, tip_owners = defaultdict(set), defaultdict(set)
    for example in examples:
        plan = example.response["plan"]
        if plan is None:
            continue
        for day in plan["days"]:
            for stop in day["stops"]:
                owner = (key(plan["mapCity"]), key(stop["mapPlace"]))
                for _, detail in note_clauses(stop):
                    if normalized := key(detail):
                        note_owners[normalized].add(owner)
                if tip := key(stop.get("tips", "")):
                    tip_owners[tip].add(owner)

    shared_notes = {note for note, owners in note_owners.items() if len(owners) > 1}
    shared_tips = {tip for tip, owners in tip_owners.items() if len(owners) > 1}
    quality = Counter(shared_note_clauses=len(shared_notes), shared_tip_texts=len(shared_tips),
                      notes_trimmed=0, note_clauses_removed=0, tips_removed=0, records_rejected=0)
    if not shared_notes and not shared_tips:
        return examples, dict(quality)

    retained = []
    for example in examples:
        plan = example.response["plan"]
        if plan is None:
            retained.append(example)
            continue
        legacy = example.source == "legacy"
        snapshot_from_notes = legacy and plan["snapshot"] == notes_snapshot(plan["days"])
        stops = [stop for day in plan["days"] for stop in day["stops"]]
        changes = Counter()
        try:
            details = set()
            for stop in stops:
                clauses = list(note_clauses(stop))
                kept = [literal for literal, detail in clauses if not is_shared_boilerplate(detail, shared_notes)]
                if len(kept) != len(clauses):
                    separator = "" if HAN.search(stop["notes"]) else " "
                    stop["notes"] = separator.join(kept)
                    changes["notes_trimmed"] += 1
                    changes["note_clauses_removed"] += len(clauses) - len(kept)
                detail = detail_signature(stop["notes"], stop["place"], stop["mapPlace"])
                if detail in details:
                    raise SkipExample("repeated_template")
                details.add(detail)
                if key(stop.get("tips", "")) in shared_tips:
                    del stop["tips"]
                    changes["tips_removed"] += 1
            if changes["notes_trimmed"] and legacy:
                rewritten = list(dict.fromkeys(excerpts([stop["notes"] for stop in stops], 180)))[:4]
                if not rewritten:
                    raise SkipExample("invalid_experiences")
                plan["experiences"] = rewritten
                if snapshot_from_notes:
                    plan["snapshot"] = notes_snapshot(plan["days"])
        except SkipExample:
            skipped["cross_poi_boilerplate"] += 1
            quality["records_rejected"] += 1
            continue
        quality.update(changes)
        retained.append(example)
    return retained, dict(quality)


def grams(value):
    return {value[index:index + 3] for index in range(len(value) - 2)}


def similar_prompt(left, right):
    return left == right or bool(left and right and len(left & right) / len(left | right) >= 0.8)


def evaluations(rows, skipped):
    prompts = {}
    for row in rows:
        try:
            value = row.get("prompt") if isinstance(row, dict) else None
            if not isinstance(value, str):
                humans = [content for role, content in read_turns(row) if role == "user"]
                if not humans or not all(isinstance(content, str) for content in humans):
                    raise SkipExample("invalid_evaluation_prompt")
                value = "\n".join(humans)
            prompt = text(value, 16000, "invalid_evaluation_prompt")
            if not key(prompt):
                raise SkipExample("invalid_evaluation_prompt")
            prompts.setdefault(key(prompt), prompt)
        except SkipExample:
            skipped["invalid_evaluation_prompt"] += 1
    return prompts


def make_splits(examples, fraction, seed):
    groups = defaultdict(list)
    for example in examples:
        groups[example.group].append(example)
    if len(groups) < 2 or not fraction:
        return examples, []
    target = len(examples) * fraction
    priority = sorted(groups, key=lambda item: hashlib.sha256(encode([seed, item]).encode()).digest())
    selected, count = set(), 0
    while len(selected) + 1 < len(groups):
        closest = min((group for group in priority if group not in selected),
                      key=lambda group: abs(target - count - len(groups[group])))
        size = len(groups[closest])
        if selected and abs(target - count - size) >= abs(target - count):
            break
        selected.add(closest)
        count += size
    return ([example for example in examples if example.group not in selected],
            [example for example in examples if example.group in selected])


def write_bundle(output, train, validation, prompts, summary):
    output = output.resolve()
    if output.exists():
        raise ValueError(f"Output directory already exists: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as temporary:
        stage = Path(temporary) / "bundle"
        stage.mkdir()
        datasets = {
            "train.jsonl": (example.sharegpt() for example in train),
            "validation.jsonl": (example.sharegpt() for example in validation),
            "evaluation_inputs.jsonl": ({"conversations": [{"from": "human", "value": prompt}]} for prompt in prompts),
        }
        for filename, rows in datasets.items():
            with (stage / filename).open("w", encoding="utf-8", newline="\n") as stream:
                for row in rows:
                    stream.write(encode(row) + "\n")
        tags = {"role_tag": "from", "content_tag": "value", "user_tag": "human",
                "assistant_tag": "gpt", "system_tag": "system"}
        dataset_info = {
            f"route_{split}": {"file_name": f"{split}.jsonl", "formatting": "sharegpt",
                               "columns": {"messages": "conversations"}, "tags": tags}
            for split in ("train", "validation")
        }
        for filename, value in (("summary.json", summary), ("dataset_info.json", dataset_info)):
            (stage / filename).write_text(json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                                          encoding="utf-8", newline="\n")
        stage.rename(output)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy", type=Path, action="append", default=[])
    parser.add_argument("--recent", type=Path, action="append", default=[])
    parser.add_argument("--city-map", type=Path)
    parser.add_argument("--poi-map", type=Path)
    parser.add_argument("--evaluation-inputs", type=Path, action="append", default=[])
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--validation-fraction", type=float, default=0.15)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)
    if not args.recent and not args.legacy:
        parser.error("supply at least one --legacy or --recent input")
    if not 0 <= args.validation_fraction < 1:
        parser.error("--validation-fraction must be at least 0 and less than 1")

    try:
        cities, points = load_evidence(args.city_map, args.poi_map)
        skipped, counted = Counter(), Counter()
        held_out = list(jsonl(args.evaluation_inputs))
        prompts = evaluations(held_out, skipped)
        evaluation_grams = [grams(prompt) for prompt in prompts if len(prompt) >= 12]
        examples, used_prompts, used_signatures = [], set(), set()
        for source, paths in (("recent", args.recent), ("legacy", args.legacy)):
            for row in jsonl(paths):
                counted[source] += 1
                try:
                    example = convert(row, source, cities, points)
                    normalized = key(example.input_text())
                    if not normalized:
                        raise SkipExample("invalid_prompt")
                    shingles = grams(normalized) if len(normalized) >= 12 else set()
                    if normalized in prompts or any(similar_prompt(shingles, reserved) for reserved in evaluation_grams):
                        raise SkipExample("evaluation_overlap")
                    if normalized in used_prompts or example.signature in used_signatures:
                        raise SkipExample("duplicate_example")
                    used_prompts.add(normalized)
                    used_signatures.add(example.signature)
                    examples.append(example)
                except SkipExample as reason:
                    skipped[str(reason)] += 1
        examples, cross_poi_quality = clean_cross_poi(examples, skipped)
        accepted = Counter(example.source for example in examples)
        train, validation = make_splits(examples, args.validation_fraction, args.seed)
        summary = {
            "input": {"legacy": counted["legacy"], "recent": counted["recent"], "evaluation": len(held_out)},
            "accepted": {"legacy": accepted["legacy"], "recent": accepted["recent"]},
            "kinds": dict(Counter(example.group[0] for example in examples)),
            "skipped": dict(skipped), "cross_poi_quality": cross_poi_quality,
            "train": len(train), "validation": len(validation), "evaluation": len(prompts),
            "seed": args.seed, "validation_fraction": args.validation_fraction,
        }
        write_bundle(args.output_dir, train, validation, prompts.values(), summary)
    except (OSError, ValueError, TypeError) as exc:
        parser.error(str(exc))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
