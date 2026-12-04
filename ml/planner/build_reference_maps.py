"""Combine the app's geographic sources with explicit bilingual POI references."""

import argparse
import json
from pathlib import Path


CITY_ROWS = (
    ('110000', 'Beijing', 'Beijing', '北京市', '北京', '北京烤鸭和炸酱面', 'Peking duck and zhajiangmian noodles'),
    ('310000', 'Shanghai', 'Shanghai', '上海市', '上海', '小笼包和生煎', 'xiaolongbao and pan-fried buns'),
    ('330100', 'Hangzhou', 'Zhejiang', '杭州市', '浙江', '龙井茶和片儿川', 'Longjing tea and pian’erchuan noodles'),
    ('320500', 'Suzhou', 'Jiangsu', '苏州市', '江苏', '苏式汤面', 'Suzhou-style noodle soup'),
    ('320100', 'Nanjing', 'Jiangsu', '南京市', '江苏', '鸭血粉丝汤', 'duck blood and vermicelli soup'),
    ('610100', "Xi'an", 'Shaanxi', '西安市', '陕西', '牛羊肉泡馍和肉夹馍', 'yangrou paomo and roujiamo'),
    ('350100', 'Fuzhou', 'Fujian', '福州市', '福建', '福州鱼丸和肉燕', 'Fuzhou fish balls and rouyan dumplings'),
    ('350200', 'Xiamen', 'Fujian', '厦门市', '福建', '沙茶面', 'shacha noodles'),
    ('350500', 'Quanzhou', 'Fujian', '泉州市', '福建', '面线糊和花生汤', 'mianxianhu noodle soup and peanut soup'),
    ('530100', 'Kunming', 'Yunnan', '昆明市', '云南', '过桥米线', 'crossing-the-bridge rice noodles'),
    ('532900', 'Dali', 'Yunnan', '大理白族自治州', '云南', '喜洲粑粑', 'Xizhou flatbread'),
    ('530700', 'Lijiang', 'Yunnan', '丽江市', '云南', '丽江粑粑', 'Lijiang flatbread'),
    ('450300', 'Guilin', 'Guangxi', '桂林市', '广西', '桂林米粉', 'Guilin rice noodles'),
    ('500000', 'Chongqing', 'Chongqing', '重庆市', '重庆', '重庆小面和火锅', 'Chongqing noodles and hot pot'),
    ('510100', 'Chengdu', 'Sichuan', '成都市', '四川', '担担面和钟水饺', 'dandan noodles and Zhong dumplings'),
    ('420100', 'Wuhan', 'Hubei', '武汉市', '湖北', '热干面和豆皮', 'hot dry noodles and doupi'),
    ('440100', 'Guangzhou', 'Guangdong', '广州市', '广东', '肠粉和点心', 'rice noodle rolls and dim sum'),
    ('440300', 'Shenzhen', 'Guangdong', '深圳市', '广东', '广式点心', 'Cantonese dim sum'),
    ('445100', 'Chaozhou', 'Guangdong', '潮州市', '广东', '粿条和功夫茶', 'kway teow noodles and gongfu tea'),
    ('370200', 'Qingdao', 'Shandong', '青岛市', '山东', '当地海鲜', 'local seafood'),
)


def build_tables(verified_path, references):
    names = {code: map_city for code, _, _, map_city, *_ in CITY_ROWS}
    cities, pois = {}, {}
    for _, city, province, map_city, province_zh, food_zh, food in CITY_ROWS:
        short = map_city.removesuffix('市') if map_city.endswith('市') else city
        aliases = [short]
        if city == 'Dali':
            aliases.extend(['大理', '大理市'])
        if city == "Xi'an":
            aliases.extend(['Xian', 'Xi’an'])
        cities[city] = {
            'city': city, 'province': province, 'mapCity': map_city, 'aliases': aliases,
            'provinceAliases': [province_zh, province_zh + '省', province_zh + '市', province + ', China'],
            'localFlavors': {'zh': food_zh + '可以安排在当天的用餐时段。', 'en': f'Look for {food} during a meal break.'},
        }

    def add(city, alias, canonical):
        local = pois.setdefault(city, {})
        previous = local.setdefault(alias, canonical)
        if previous != canonical:
            raise ValueError(f'Conflicting POI aliases for {city}: {alias}')

    for line in verified_path.read_text(encoding='utf-8-sig').splitlines():
        code, canonical, _, _, *extra = line.split('\t')
        city = names.get(code)
        if not city:
            continue
        add(city, canonical, canonical)
        for alias in extra[0].split('|') if extra else ():
            if alias:
                add(city, alias, canonical)
    for path in references:
        source = json.loads(path.read_text(encoding='utf-8-sig'))
        for city, aliases in source['pois'].items():
            for alias, canonical in aliases.items():
                add(city, alias, canonical)
    return cities, pois


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verified-pois', type=Path, required=True)
    parser.add_argument('--reference', type=Path, action='append', default=[])
    parser.add_argument('--output-dir', type=Path, required=True)
    args = parser.parse_args()
    cities, pois = build_tables(args.verified_pois, args.reference)
    args.output_dir.mkdir(exist_ok=True, parents=True)
    for name, value in [('cities.json', cities), ('pois.json', pois)]:
        with (args.output_dir / name).open('x', encoding='utf-8') as file:
            json.dump(value, file, ensure_ascii=False, indent=2)


if __name__ == '__main__':
    main()
