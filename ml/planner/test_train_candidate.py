import tempfile
import unittest
from pathlib import Path

from train_candidate import training_config, verify_capacity


class CandidateTrainingTest(unittest.TestCase):
    def test_caps_gpu_memory_and_keeps_outputs_separate(self):
        verify_capacity(39_545, 22, 12)
        with self.assertRaisesRegex(RuntimeError, 'free'):
            verify_capacity(30_000, 22, 12)
        with tempfile.TemporaryDirectory() as workspace:
            root = Path(workspace)
            model = root / 'qwen'
            adapter = root / 'active-checkpoint'
            data = root / 'data'
            output = root / 'candidate'
            for directory in (model, adapter, data):
                directory.mkdir()
            (model / 'config.json').touch()
            (adapter / 'adapter_model.safetensors').touch()
            (data / 'dataset_info.json').touch()
            config = training_config(model, adapter, data, output, 12)
            self.assertEqual(config['quantization_bit'], 4)
            self.assertEqual(config['adapter_name_or_path'], str(adapter))
            self.assertEqual(config['output_dir'], str(output))
            self.assertEqual(config['max_steps'], 12)
            self.assertFalse(output.exists())
            for reused in (model, adapter, data):
                with self.assertRaisesRegex(ValueError, 'already exists'):
                    training_config(model, adapter, data, reused, 12)


if __name__ == '__main__':
    unittest.main()
