# Planner model evaluation and training

The source corpora and generated JSONL stay outside Git and the desktop installer. Model training, evaluation and release are separate steps. Keep the installed app on the current endpoint until the candidate produces a complete itinerary and its descriptions pass the live checks.

## Prepare the corpus

Generate city and POI maps from the app's geographic data and the source-backed bilingual references. Additional sources can be added with another `--reference` argument. A reference supplies a `pois` mapping by `mapCity` and records its evidence separately in `sources`.

```sh
python ml/planner/build_reference_maps.py \
  --verified-pois backend/src/main/resources/geography/verified-pois.tsv \
  --reference ml/planner/xian_reference.json \
  --reference ml/planner/east_reference.json \
  --output-dir /path/to/new-maps

python ml/planner/prepare_dataset.py \
  --legacy /path/to/legacy-train.jsonl \
  --recent /path/to/current-train.jsonl \
  --city-map /path/to/new-maps/cities.json \
  --poi-map /path/to/new-maps/pois.json \
  --evaluation-inputs /path/to/held-out-user-prompts.jsonl \
  --output-dir /path/to/new-dataset
```

Inspect `summary.json` and confirm there are valid rows in each split. The converter holds out entire cities for validation, removes duplicate routes, and keeps the requested test prompts out of both splits. Add curated training rows as another `--recent` input. Add verified POI aliases for those rows if the existing map lacks them.

## Train a separate adapter

Use the LLaMA-Factory environment compatible with the chosen base and starting adapter. The example below initializes from the current planner and creates a new output directory. Set the memory cap and reserve for the actual GPU and other processes. Run a one-step experiment first. The NF4 default requires a CUDA-compatible bitsandbytes installation. The BF16 option uses the existing Torch stack.

```sh
python ml/planner/limit_sequences.py \
  --tokenizer /path/to/Qwen3-14B --dataset /path/to/new-dataset \
  --output /path/to/complete-sequences --max-tokens 1120

python ml/planner/train_candidate.py \
  --model /path/to/Qwen3-14B \
  --adapter /path/to/current-adapter \
  --dataset /path/to/complete-sequences \
  --output /path/to/new-candidate \
  --precision bf16 --optimizer adafactor --cutoff-len 1120 \
  --budget-gib 31 --reserve-gib 7 --steps 56
```

Keep `--max-tokens` at or below `--cutoff-len` so a long training example cannot lose its last itinerary days through truncation.

## Compare the two endpoints

Run the fixed suite against each endpoint with the same request settings. Set `ELSEWHERE_PLANNER_EVAL_API_KEY` in the process environment if the endpoint requires it.

```sh
python ml/planner/evaluate.py \
  --endpoint http://127.0.0.1:PORT/v1/chat/completions \
  --model MODEL_ID --timeout 45 \
  --output /path/to/report.json --responses-out /path/to/responses.json
```

Replay saved responses without a GPU using `--fixtures /path/to/responses.json`. Compare the per-case request hashes first and inspect failed checks alongside the generated text. The evaluator checks structure, day count, known landmarks, duplicated descriptions and tips, and edits to the existing itinerary. It uses explicit case labels and also benefits from human review for route and writing quality.

Run the desktop Guides flow on the candidate after endpoint evaluation. The two-turn Xi’an example starts with `西安你规划一下呢` and replies `3` to the duration question. Verify three actual days, distinct POIs and advice, and the map's separate routing results. Cover a description-only edit and a save to Guides before promoting the adapter.

## Local checks

```sh
python -m unittest discover -s ml/planner -v
```
