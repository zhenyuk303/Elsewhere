# Guides 地理数据

| 文件 | 字段顺序（制表符分隔） | 覆盖 |
| --- | --- | --- |
| `china-divisions.tsv` | 层级、编码、父级编码、全称、简称、拼音 | 中国大陆 31 条省级、370 条市级索引和 2,850 条区县级索引 |
| `verified-pois.tsv` | 城市六位行政区划代码、景点名称、类别、来源 URL、可选别名 | 昆明、厦门、福州、泉州、青岛、潮州 |

行政区划取自 [cn-divisions 固定版本](https://github.com/roy-tian/cn-divisions/tree/33208cba7228a64c6dc4480da27b3fd3f1bc145a)。由上游 `data/divisions.jsonl` 保留层级 0–2 和中国大陆代码，去掉乡镇代码和拼音首字母，并转换为 UTF-8 TSV。上游快照的断代依据详见其 [NOTICE](https://github.com/roy-tian/cn-divisions/blob/33208cba7228a64c6dc4480da27b3fd3f1bc145a/NOTICE.md)。上游记录可追溯至至少 2023 年 4 月。复用许可见 [MIT License](LICENSE.cn-divisions.txt)。

景点只摘录来源可查的名称和类别。线上使用高德 [地点搜索](https://lbs.amap.com/api/webservice/guide/api/newpoisearch)核验归属，以[行政区查询](https://lbs.amap.com/api/webservice/guide/api/district)确认城市中心，以高德路线接口获取道路坐标。景点索引未收录坐标、开放时间或票价。

本次也核对了 Hugging Face 上的 [World Cities Gazetteer](https://huggingface.co/datasets/EduDevCommons/world-cities-gazetteer) 和 [POI Benchmark](https://huggingface.co/datasets/sukiewang/poi-benchmark)。前者以全球人口逾 15,000 的居民点为范围，后者面向多模态评测，城市清单缺少昆明和厦门。
