"""Keep complete ShareGPT sequences that fit the selected training length."""

import argparse
import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory


ROLES = {'system': 'system', 'human': 'user', 'gpt': 'assistant'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tokenizer', type=Path, required=True)
    parser.add_argument('--dataset', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--max-tokens', type=int, required=True)
    args = parser.parse_args()
    if args.max_tokens < 1:
        parser.error('Maximum tokens must be positive.')
    if args.output.exists():
        parser.error('Choose a new output directory.')

    from transformers import AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(args.tokenizer.resolve(), local_files_only=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temporary:
        target = Path(temporary) / 'dataset'
        target.mkdir()
        report = {}
        for split in ('train', 'validation'):
            filename = split + '.jsonl'
            seen = kept = 0
            with (args.dataset / filename).open(encoding='utf-8') as source, \
                    (target / filename).open('w', encoding='utf-8', newline='\n') as output:
                for line in source:
                    if not line.strip():
                        continue
                    turns = json.loads(line)['conversations']
                    messages = [{'role': ROLES[turn['from']], 'content': turn['value']} for turn in turns]
                    tokens = tokenizer.apply_chat_template(messages, tokenize=True, enable_thinking=False)
                    ids = tokens.get('input_ids') if hasattr(tokens, 'get') else tokens
                    seen += 1
                    if len(ids) <= args.max_tokens:
                        output.write(line.rstrip('\r\n') + '\n')
                        kept += 1
            if not kept:
                raise ValueError(f'No complete {split} rows fit the token limit.')
            report[split] = {'input': seen, 'kept': kept, 'excluded': seen - kept}
        shutil.copyfile(args.dataset / 'dataset_info.json', target / 'dataset_info.json')
        (target / 'token_budget.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
        target.rename(args.output)
    print(json.dumps(report))


if __name__ == '__main__':
    main()
