import json
import logging
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from unittest.mock import patch

import train
import server
from synth_generator import SynthSample


class SetupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        self.model = torch.nn.Sequential(torch.nn.BatchNorm2d(3), torch.nn.Conv2d(3, 44, 1))
        self.config = dict(lambda_room=1, lambda_icon=1, freeze_bn=True, epochs=1)
        self.rgb = np.full((16, 16, 3), [0, 128, 255], dtype=np.uint8)
        for i in range(5):
            Image.fromarray(self.rgb).save(self.path / f"{i:04}_image.png")
            for label in ["room", "icon"]:
                Image.new("L", (16, 16)).save(self.path / f"{i:04}_{label}_seg.png")

    def test_preprocessing(self):
        tensor, _ = server.preprocess(Image.fromarray(self.rgb))
        actual = train.SynthDataset(self.path, [0])[0]["image"][:, 0, 0]
        np.testing.assert_allclose(actual, [-1, 1/255, 1], atol=1e-7)
        np.testing.assert_array_equal(actual, tensor[0, :, 0, 0])

    def test_bn_cycles(self):
        train._apply_freezing(self.model, False, True)
        before = [v.clone() for v in self.model[0].buffers()]
        for _ in range(2):
            self.model(torch.randn(2, 3, 16, 16)).mean().backward()
            train.run_validation(self.model, [0], self.path, 1, "cpu", self.config)
            self.assertFalse(self.model[0].training)
            self.assertTrue(self.model[1].training)
        for a, b in zip(before, self.model[0].buffers()):
            self.assertTrue(torch.equal(a, b))

    def test_resume_next_step(self):
        opt = torch.optim.AdamW(self.model.parameters())
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, 4)
        def step():
            opt.zero_grad()
            x = torch.randn(2, 3, 16, 16) * (random.random() + np.random.rand())
            self.model(x).mean().backward()
            opt.step()
            sched.step()
        step()
        path = self.path / "last.pt"
        train.save_checkpoint(path, self.model, opt, None, 0, 1, 1., {}, dict(train=[0], val=[1]), sched)
        step()
        target = [p.clone() for p in self.model.parameters()]
        lr = sched.get_last_lr()
        train.load_checkpoint_for_resume(path, self.model, opt, None, sched)
        step()
        self.assertEqual(lr, sched.get_last_lr())
        self.assertTrue(all(torch.equal(p, q) for p, q in zip(target, self.model.parameters())))

    def test_training_loop_restart(self):
        from argparse import Namespace
        from copy import deepcopy
        cfg = dict(self.config, epochs=2, batch_size=2, seed=7, augment=True,
                   val_fraction=.2, lr=.001, weight_decay=0)
        args = Namespace(data_dir=self.path, run_dir=self.path / "full", eval_only=False,
                         overfit_test=False, resume=None, freeze_bn=True)
        original = train.save_checkpoint
        def stop_after_epoch(path, *values, **kwargs):
            original(path, *values, **kwargs)
            if path.name == "best.pt":
                raise InterruptedError
        with patch.object(train, "_load_model_from_checkpoint",
                          side_effect=lambda *a: (deepcopy(self.model), None)), patch.object(torch.cuda, "is_available", return_value=False):
            train.train(args, cfg, logging.getLogger())
            expected = torch.load(args.run_dir/"checkpoints/last.pt", weights_only=False)
            args.run_dir = self.path / "interrupted"
            with patch.object(train, "save_checkpoint", side_effect=stop_after_epoch), self.assertRaises(InterruptedError):
                train.train(args, cfg, logging.getLogger())
            args.resume = args.run_dir / "checkpoints/last.pt"
            train.train(args, cfg, logging.getLogger())
        actual = torch.load(args.resume, weights_only=False)
        self.assertEqual(actual["step"], expected["step"])
        self.assertEqual(actual["scheduler_state"], expected["scheduler_state"])
        for name, weights in expected["model_state_dict"].items():
            self.assertTrue(torch.equal(weights, actual["model_state_dict"][name]), name)

    def test_overfit_coverage(self):
        seen = []
        original = train.SynthDataset.__getitem__
        def record(ds, index):
            seen.append(ds.indices[index])
            return original(ds, index)
        with patch.object(train.SynthDataset, "__getitem__", record):
            train.overfit_test(self.model, list(range(5)), self.path, "cpu", self.config, logging.getLogger())
        self.assertEqual(seen, list(range(5)))

    def test_missing_resume(self):
        result = subprocess.run([sys.executable, "-B", train.__file__, "--eval_only",
                                 "--run_dir", str(self.path / "run"), "--resume", str(self.path / "missing")],
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("does not exist", result.stderr)
        self.assertFalse((self.path / "run").exists())

    def test_eval_records(self):
        from argparse import Namespace
        cfg = dict(self.config, data_dir=str(self.path), batch_size=2, seed=0, augment=False,
                   val_fraction=.2, lr=.001, weight_decay=0)
        args = Namespace(data_dir=self.path, run_dir=self.path, eval_only=True, overfit_test=False,
                         evaluation_dir=self.path / "evaluation", resume=None)
        config_path = self.path / "config.json"
        config_path.write_text("training")
        with patch.object(train, "_load_model_from_checkpoint", return_value=(self.model,None)), patch.object(torch.cuda,"is_available",return_value=False):
            train.train(args, cfg, logging.getLogger())
        self.assertEqual(config_path.read_text(), "training")
        self.assertEqual(json.loads((args.evaluation_dir / "results.json").read_text())["n_val"], 1)

    def test_opening_geometry(self):
        sides = set()
        for seed in range(20):
            sample = SynthSample(random.Random(seed))
            image, rooms, icons = sample.generate()
            self.assertEqual(set(np.unique(rooms)), {0, 2, 255})
            for o in sample.openings:
                vertical = o["axis"] == "V"
                room, icon, rgb = (rooms.T, icons.T, image.swapaxes(0, 1)) if vertical else (rooms, icons, image)
                c, l, r, h = (o[k] for k in ("center","left","right","half"))
                band = slice(c-h,c+h+1)
                self.assertTrue((room[band, l:r+1] == 255).all())
                self.assertTrue((room[band, l-1] == 2).all())
                self.assertTrue((room[band, r+1] == 2).all())
                window = o["kind"] == "window"
                self.assertTrue((icon[band, l:r+1] == (1 if window else 2)).all())
                if window:
                    self.assertTrue((rgb[c,l:r+1] == 255).all())
                    sides.add((vertical, c == sample.ext_x1))
                else:
                    self.assertTrue((rgb[c,r] == 0).all())
                    self.assertTrue(any((rgb[c+d*(r-l),l] == 0).all() for d in [-1,1]))
        self.assertEqual(len(sides), 4)


if __name__ == "__main__":
    torch.set_num_threads(1)
    unittest.main()
