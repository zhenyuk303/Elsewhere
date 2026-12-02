package com.elsewhere;

import java.text.Normalizer;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

record CommunitySearchTerms(List<String> topics, List<String> candidates) {
    private static final Pattern FILLER = Pattern.compile(
            "有没有(?:关于)?|是否有(?:关于)?|有什么|有哪些|我想去|计划去|想去|关于|其他用户|社区用户|用户|发过|发布过?|分享过?|"
            + "旅行经历|旅行经验|旅行|旅游|攻略|经验|帖子|贴文|社区|站内|值得参考|推荐|相关|现在|这些|里面|其中|请问|帮我|"
            + "结合|参考|网上|互联网|网络搜索|联网|官方|官网|最新|近期|开放时间|开放信息|门票|票价|信息|建议|"
            + "一个|一些|几[篇个条]|周末|行程|给我|一下|想知道|我想|请|的|呢|吗"
            + "|\\b(?:elsewhere|community|posts?|are|is|do|have|any|what|which|about|has|shared?|people|users?|"
            + "there|recommend|please|information|search|find|some|visit|travel|trip|travelling|traveling|experiences?|"
            + "in|around|for|the|on|of|and|a|an|now|latest|online|web|official|opening|hours|tickets?|can|i|to|go|"
            + "want|would|like|with|you|me|show|hi|hello|hey|help|today|thanks)\\b");
    private static final Pattern TOKEN = Pattern.compile("[\\p{IsHan}]{2,24}|[a-z][a-z0-9'-]+");

    static CommunitySearchTerms from(String question) {
        var tokens = TOKEN.matcher(FILLER.matcher(normalize(question)).replaceAll(" "));
        var topics = new LinkedHashSet<String>();
        while (tokens.find() && topics.size() < 6) topics.add(tokens.group());
        var candidates = new LinkedHashSet<>(topics);
        for (String topic : topics) {
            if (isHan(topic) && topic.length() > 2) candidates.addAll(bigrams(topic));
        }
        return new CommunitySearchTerms(List.copyOf(topics), candidates.stream().limit(16).toList());
    }

    int score(String heading, String body) {
        String title = normalize(heading);
        String text = title + " " + normalize(body);
        int score = 0;
        int matched = 0;
        for (String topic : topics) {
            if (title.contains(topic)) {
                score += 12;
                matched++;
            } else if (text.contains(topic)) {
                score += 7;
                matched++;
            } else if (isHan(topic) && topic.length() > 3 && bigrams(topic).stream().filter(text::contains).count() >= 2) {
                score += 4;
                matched++;
            }
        }
        return matched >= Math.max(1, (topics.size() + 1) / 2) ? score : 0;
    }

    static String normalize(String input) {
        return Normalizer.normalize(input, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
    }

    private static boolean isHan(String word) { return Character.UnicodeScript.of(word.codePointAt(0)) == Character.UnicodeScript.HAN; }

    private static List<String> bigrams(String word) {
        return java.util.stream.IntStream.range(0, word.length() - 1)
                .mapToObj(index -> word.substring(index, index + 2)).distinct().toList();
    }
}
