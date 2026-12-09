"""
GPU and PyTorch verification script.
Runs a small tensor op on the selected device to confirm kernel execution.
Usage: python ml/verify_gpu.py [--device cuda|cpu]
"""
import sys
import argparse

print(f"Python: {sys.version}")
print(f"Executable: {sys.executable}")

import torch
print(f"PyTorch: {torch.__version__}")
print(f"torch.version.cuda: {torch.version.cuda}")
print(f"CUDA available: {torch.cuda.is_available()}")

parser = argparse.ArgumentParser()
parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
args = parser.parse_args()
device = args.device

if device == "cuda":
    if not torch.cuda.is_available():
        print("ERROR: CUDA requested but not available. Use --device cpu.")
        sys.exit(1)
    n = torch.cuda.device_count()
    print(f"CUDA device count: {n}")
    for i in range(n):
        name = torch.cuda.get_device_name(i)
        cap = torch.cuda.get_device_capability(i)
        props = torch.cuda.get_device_properties(i)
        total_mem_gb = props.total_memory / (1024**3)
        print(f"  Device {i}: {name}")
        print(f"    Compute capability: sm_{cap[0]}{cap[1]}")
        print(f"    Total VRAM: {total_mem_gb:.2f} GB")
    try:
        arch_list = torch.cuda.get_arch_list()
        print(f"  Compiled arch list: {arch_list}")
    except AttributeError:
        print("  get_arch_list() not available on this torch version")

print(f"\nRunning tensor op on device: {device}")
try:
    a = torch.randn(512, 512, device=device)
    b = torch.randn(512, 512, device=device)
    c = torch.mm(a, b)
    if device == "cuda":
        torch.cuda.synchronize()
    result_sum = c.sum().item()
    print(f"  Matrix multiply (512x512) succeeded. Sum: {result_sum:.4f}")
    if device == "cuda":
        mem_alloc = torch.cuda.memory_allocated() / (1024**2)
        mem_reserved = torch.cuda.memory_reserved() / (1024**2)
        print(f"  GPU memory allocated: {mem_alloc:.1f} MB")
        print(f"  GPU memory reserved:  {mem_reserved:.1f} MB")
    print("VERIFICATION: PASSED")
except Exception as e:
    print(f"VERIFICATION: FAILED — {e}")
    sys.exit(1)

