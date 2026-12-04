"""Run a memory-capped QLoRA experiment alongside the existing planner."""

import argparse
import json
import os
import subprocess
from pathlib import Path


def verify_capacity(free_mib, budget_gib, reserve_gib):
    if free_mib < (budget_gib + reserve_gib) * 1024:
        raise RuntimeError(f'{free_mib} MiB free. This run needs {budget_gib + reserve_gib} GiB free.')


def training_config(model, adapter, data, output, steps, precision='nf4', cutoff_len=2048, optimizer='adamw_torch'):
    if output.exists():
        raise ValueError(f'Candidate output already exists: {output}')
    for marker in (model / 'config.json', adapter / 'adapter_model.safetensors', data / 'dataset_info.json'):
        if not marker.is_file():
            raise FileNotFoundError(marker)
    interval = max(1, (steps + 1) // 2)
    return {
        'model_name_or_path': str(model),
        'adapter_name_or_path': str(adapter),
        'stage': 'sft',
        'do_train': True,
        'finetuning_type': 'lora',
        'lora_target': 'all',
        'trust_remote_code': False,
        'template': 'qwen3',
        'enable_thinking': False,
        'dataset_dir': str(data),
        'dataset': 'route_train',
        'eval_dataset': 'route_validation',
        'cutoff_len': cutoff_len,
        'preprocessing_num_workers': 2,
        'dataloader_num_workers': 0,
        'per_device_train_batch_size': 1,
        'per_device_eval_batch_size': 1,
        'gradient_accumulation_steps': 4,
        'disable_gradient_checkpointing': False,
        'bf16': True,
        'learning_rate': 0.00005,
        'optim': optimizer,
        'lr_scheduler_type': 'cosine',
        'warmup_steps': min(4, steps // 4),
        'max_steps': steps,
        'logging_steps': 1 if steps <= 4 else 4,
        'eval_strategy': 'no' if steps <= 4 else 'steps',
        'eval_steps': interval,
        'save_strategy': 'steps',
        'save_steps': steps if steps <= 4 else interval,
        'save_total_limit': 2,
        'report_to': 'none',
        'output_dir': str(output),
        **({'quantization_bit': 4, 'quantization_type': 'nf4', 'double_quantization': True}
           if precision == 'nf4' else {}),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('model', 'adapter', 'dataset', 'output'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    parser.add_argument('--steps', type=int, default=56)
    parser.add_argument('--budget-gib', type=int, default=22)
    parser.add_argument('--reserve-gib', type=int, default=12)
    parser.add_argument('--precision', choices=('nf4', 'bf16'), default='nf4')
    parser.add_argument('--cutoff-len', type=int, default=2048)
    parser.add_argument('--optimizer', choices=('adamw_torch', 'adafactor'), default='adamw_torch')
    options = parser.parse_args()
    if min(options.steps, options.budget_gib, options.reserve_gib, options.cutoff_len) < 1:
        parser.error('Steps, cutoff length and GPU memory amounts must be positive.')
    config = training_config(options.model.resolve(), options.adapter.resolve(), options.dataset.resolve(),
                             options.output.resolve(), options.steps, options.precision, options.cutoff_len,
                             options.optimizer)
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['TRANSFORMERS_OFFLINE'] = '1'
    os.environ.setdefault('OMP_NUM_THREADS', '2')
    free_mib = subprocess.check_output([
        'nvidia-smi', '--query-gpu=memory.free', '--format=csv,noheader,nounits', '-i', '0',
    ], text=True).strip()
    verify_capacity(int(free_mib), options.budget_gib, options.reserve_gib)

    import torch

    if torch.cuda.device_count() != 1:
        raise RuntimeError('Expose a single GPU to the isolated training process.')
    total_bytes = torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(options.budget_gib * 1024**3 / total_bytes, 0)

    from llamafactory.train.tuner import run_exp

    with options.output.with_suffix('.config.json').open('x', encoding='utf-8') as file:
        json.dump(config, file, indent=2)
    run_exp(config)


if __name__ == '__main__':
    main()
