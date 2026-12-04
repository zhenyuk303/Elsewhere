package com.elsewhere;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

@Component
class ChinaGeography {
    record City(String adcode, String name, String province, String englishProvince) {
        boolean contains(String areaCode) {
            if (!areaCode.matches("[0-9]{6}")) return false;
            if (adcode.endsWith("0000")) return areaCode.startsWith(adcode.substring(0, 2));
            if (adcode.endsWith("00")) return areaCode.startsWith(adcode.substring(0, 4));
            return adcode.equals(areaCode);
        }
    }

    record Fact(City city, String locality) {}
    record PointOfInterest(String name, String category, String source,
                           @JsonInclude(JsonInclude.Include.NON_NULL) String visitHint) {}
    private record Division(int level, String code, String parent, String name, String shortName, String pinyin) {}

    private static final Map<String, String> PROVINCE_NAMES = Map.of(
            "15", "Inner Mongolia", "45", "Guangxi", "54", "Tibet", "61", "Shaanxi", "64", "Ningxia", "65", "Xinjiang");
    private static final Map<String, String> CITY_ALIASES = Map.ofEntries(
            Map.entry("peking", "110000"), Map.entry("canton", "440100"), Map.entry("amoy", "350200"),
            Map.entry("hohhot", "150100"), Map.entry("ordos", "150600"), Map.entry("urumqi", "650100"),
            Map.entry("冰城", "230100"), Map.entry("蓉城", "510100"),
            Map.entry("鹭岛", "350200"), Map.entry("春城", "530100"));
    private static final Pattern ENGLISH_WORDS = Pattern.compile("[a-z]+");
    private static final Pattern HAN = Pattern.compile("\\p{IsHan}");

    private final Map<String, Division> divisions = new LinkedHashMap<>();
    private final Map<String, List<Fact>> exactNames = new HashMap<>();
    private final Map<String, List<Fact>> hanMentions = new HashMap<>();
    private final Map<String, List<Fact>> englishMentions = new HashMap<>();
    private final Map<String, City> citiesByCode = new HashMap<>();
    private final Map<City, List<PointOfInterest>> poisByCity = new HashMap<>();
    private final Map<String, List<City>> poiOwners = new HashMap<>();
    private final List<Division> provinces;
    private final Pattern hanPlaces;

    ChinaGeography() {
        var resource = new ClassPathResource("geography/china-divisions.tsv");
        try (var input = new BufferedReader(new InputStreamReader(resource.getInputStream(), StandardCharsets.UTF_8))) {
            input.lines().forEach(line -> {
                var fields = line.split("\t", -1);
                var division = new Division(Integer.parseInt(fields[0]), fields[1], fields[2], fields[3], fields[4], fields[5]);
                divisions.put(division.code, division);
            });
        } catch (IOException ex) {
            throw new IllegalStateException("Could not load the China administrative divisions dataset.", ex);
        }
        provinces = divisions.values().stream().filter(division -> division.level == 0 && !division.name.endsWith("市"))
                .toList();
        for (var division : divisions.values()) {
            if (division.level == 0) continue;
            var city = cityOf(division);
            var fact = new Fact(city, division.level == 2 && !division.name.equals(city.name) ? division.name : "");
            index(exactNames, division.name, fact);
            index(hanMentions, division.name, fact);
            if (division.level == 1 || division.name.endsWith("市")) {
                index(exactNames, division.shortName, fact);
                index(exactNames, division.pinyin, fact);
                if (hasHan(division.shortName)) index(hanMentions, division.shortName, fact);
                index(englishMentions, division.pinyin, fact);
                index(englishMentions, division.pinyin.replace(" ", ""), fact);
            }
        }
        for (var division : divisions.values()) {
            if (division.level != 0 || !division.name.endsWith("市")) continue;
            var fact = new Fact(citiesByCode.get(division.code + "0000"), "");
            index(exactNames, division.name, fact);
            index(exactNames, division.shortName, fact);
            index(exactNames, division.pinyin, fact);
            index(hanMentions, division.name, fact);
            index(hanMentions, division.shortName, fact);
            index(englishMentions, division.pinyin, fact);
        }
        CITY_ALIASES.forEach((alias, code) -> {
            var fact = new Fact(citiesByCode.get(code), "");
            index(exactNames, alias, fact);
            index(hasHan(alias) ? hanMentions : englishMentions, alias, fact);
        });
        hanPlaces = Pattern.compile(hanMentions.keySet().stream().filter(name -> name.length() >= 2)
                .sorted(Comparator.comparingInt(String::length).reversed().thenComparing(Comparator.naturalOrder()))
                .map(Pattern::quote).collect(Collectors.joining("|")));
        var pois = new ClassPathResource("geography/verified-pois.tsv");
        try (var input = new BufferedReader(new InputStreamReader(pois.getInputStream(), StandardCharsets.UTF_8))) {
            input.lines().forEach(line -> {
                var fields = line.split("\t", -1);
                var city = citiesByCode.get(fields[0]);
                if (city == null) throw new IllegalStateException("Unknown city for verified POI: " + fields[0]);
                String visitHint = fields.length > 5 && !fields[5].isBlank() ? fields[5].strip() : null;
                poisByCity.computeIfAbsent(city, ignored -> new ArrayList<>())
                        .add(new PointOfInterest(fields[1], fields[2], fields[3], visitHint));
                boolean hasAliases = fields.length > 4 && !fields[4].isBlank();
                if (hasAliases || qualifiers(normalized(fields[1]), city)) {
                    poiOwners.computeIfAbsent(normalized(fields[1]), ignored -> new ArrayList<>()).add(city);
                }
                if (hasAliases) {
                    for (String alias : fields[4].split("\\|")) {
                        String key = normalized(alias);
                        if (!key.isEmpty()) poiOwners.computeIfAbsent(key, ignored -> new ArrayList<>()).add(city);
                    }
                }
            });
        } catch (IOException ex) {
            throw new IllegalStateException("Could not load verified China points of interest.", ex);
        }
    }

    private City cityOf(Division division) {
        var city = division.level == 1 ? division : divisions.get(division.parent);
        var province = divisions.get(city.parent);
        boolean municipality = province.name.endsWith("市");
        String code = municipality ? province.code + "0000" : city.code.length() == 4 ? city.code + "00" : city.code;
        return citiesByCode.computeIfAbsent(code, ignored ->
                new City(code, municipality ? province.name : city.name, province.name,
                        PROVINCE_NAMES.getOrDefault(province.code, capitalize(province.pinyin))));
    }

    List<City> exactCities(String value, String province) {
        String key = normalized(value).replaceFirst(" city$", "").replace(" ", "");
        var byCode = citiesByCode.get(key);
        if (byCode != null) return List.of(byCode);
        var division = divisions.get(key);
        if (division != null && division.level != 0) return List.of(cityOf(division));
        return cities(exactNames.getOrDefault(key, List.of()), province);
    }

    List<Fact> facts(String text) {
        var matches = new LinkedHashSet<Fact>();
        var han = hanPlaces.matcher(text);
        while (han.find()) {
            String name = han.group();
            if (han.end() < text.length() && text.charAt(han.end()) == '省'
                    && provinces.stream().anyMatch(province -> province.name.equals(name + "省"))) continue;
            addQualified(matches, hanMentions.get(name), text);
        }
        var words = ENGLISH_WORDS.matcher(normalized(text)).results().map(result -> result.group()).toList();
        for (int start = 0; start < words.size(); start++) {
            var name = new StringBuilder();
            for (int end = start; end < Math.min(start + 4, words.size()); end++) {
                name.append(words.get(end));
                addQualified(matches, englishMentions.getOrDefault(name.toString(), List.of()), text);
            }
        }
        return matches.stream().limit(16).toList();
    }

    List<String> mentionedProvinces(String request) {
        String text = normalized(request);
        return provinces.stream().filter(division -> {
                    String english = PROVINCE_NAMES.getOrDefault(division.code, division.pinyin).toLowerCase(Locale.ROOT);
                    return text.contains(division.name) || (!division.shortName.isBlank() && text.contains(division.shortName))
                            || Pattern.compile("(?<![a-z])" + Pattern.quote(english) + "(?![a-z])").matcher(text).find();
                }).map(Division::name).toList();
    }

    List<PointOfInterest> pointsOfInterest(City city) {
        return List.copyOf(poisByCity.getOrDefault(city, List.of()));
    }

    List<City> otherOwners(City city, String place) {
        String text = normalized(place);
        return poiOwners.entrySet().stream().filter(entry -> text.contains(entry.getKey()) && !entry.getValue().contains(city))
                .flatMap(entry -> entry.getValue().stream()).distinct().toList();
    }

    private static void addQualified(LinkedHashSet<Fact> matches, List<Fact> facts, String qualifier) {
        if (facts.size() <= 1) {
            matches.addAll(facts);
            return;
        }
        var qualified = cities(facts, qualifier);
        facts.stream().filter(fact -> qualified.contains(fact.city)).forEach(matches::add);
    }

    private static List<City> cities(List<Fact> facts, String qualifier) {
        var candidates = facts.stream().map(Fact::city).distinct().toList();
        if (candidates.size() <= 1) return candidates;
        String text = normalized(qualifier);
        var qualified = candidates.stream().filter(city -> qualifiers(text, city)).toList();
        return qualified.isEmpty() ? candidates : qualified;
    }

    private static boolean qualifiers(String text, City city) {
        var chinese = city.province.replaceFirst("(?:壮族自治区|回族自治区|维吾尔自治区|自治区|省|市)$", "");
        return text.contains(chinese) || Pattern.compile("(?<![a-z])" + Pattern.quote(normalized(city.englishProvince))
                + "(?![a-z])").matcher(text).find();
    }

    private static void index(Map<String, List<Fact>> names, String value, Fact fact) {
        String key = normalized(value).replace(" ", "");
        if (!key.isEmpty()) names.computeIfAbsent(key, ignored -> new ArrayList<>()).add(fact);
    }

    private static String normalized(String value) {
        if (value == null) return "";
        return Normalizer.normalize(value, Normalizer.Form.NFKD).toLowerCase(Locale.ROOT)
                .replaceAll("\\p{M}|['’]", "").replaceAll("[^a-z0-9\\p{IsHan}]+", " ").strip();
    }

    static boolean hasHan(String value) { return HAN.matcher(value).find(); }

    private static String capitalize(String pinyin) {
        String name = pinyin.replace(" ", "");
        return Character.toUpperCase(name.charAt(0)) + name.substring(1);
    }
}
