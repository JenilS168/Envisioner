# Envisioner — New Laptop Setup
*Last updated: 2026-11-06*

## Machine

| Item | Value |
|---|---|
| OS | Windows 11 Home 64-bit (Build 10.0.26200) |
| CPU | Intel Core i7-14700HX, 20 cores / 28 threads |
| RAM | 16 GB |
| GPU | NVIDIA GeForce RTX 5050 Laptop GPU, 7.96 GB VRAM, sm_120 (Blackwell) |
| NVIDIA Driver | 581.95 (CUDA 13.0 header) |
| Disk C: | ~50 GB free |
| Disk D: | ~222 GB free — project lives here |

## Installed Tools

| Tool | Version | Location | Scope | Installer |
|---|---|---|---|---|
| Node.js | 24.22.1 | `C:\Program Files\nodejs\node.exe` | System | winget `OpenJS.NodeJS.LTS --version 24.22.1` |
| npm | 11.19.1 | `C:\Program Files\nodejs\npm.cmd` | System (with Node) | — |
| Python | 3.11.9 | `%LOCALAPPDATA%\Programs\Python\Python311\python.exe` | Per-user | `python-3.11.9-amd64.exe /quiet InstallAllUsers=0 PrependPath=1 Include_launcher=0` |
| Git | NOT installed | — | — | Requires admin UAC — blocked in automated session |

> **Git install**: Run as Administrator in a terminal:
> `winget install Git.Git --source winget --accept-source-agreements --accept-package-agreements`

## Terminal / PowerShell Fix

The default Windows PowerShell execution policy is `Undefined` at all scopes,
which causes PowerShell to default to `Restricted` — blocking `.ps1` scripts
including `npm.ps1`.

**Fix applied (2026-11-06):**
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force
```
Scope: `CurrentUser` only. No admin required. Does not affect `MachinePolicy` or `UserPolicy`.
`RemoteSigned` allows local scripts; still blocks unsigned internet-downloaded scripts.

**If your terminal was open before Node.js was installed:** close and reopen it.
Node.js is on the **machine-level PATH** — visible to all new sessions automatically.

## Working Command Reference

| Purpose | Command | Directory | Exits? |
|---|---|---|---|
| Check Node | `node --version` | anywhere | yes |
| Check npm | `npm --version` | anywhere | yes |
| Check Python | `python --version` | anywhere | yes |
| Install frontend deps | `npm ci` | `D:\Envisioner` | yes |
| Dev server | `npm run dev` | `D:\Envisioner` | **no** — keep running |
| Build | `npm run build` | `D:\Envisioner` | yes |
| Tests | `npm test` | `D:\Envisioner` | yes |
| Lint | `npm run lint` | `D:\Envisioner` | yes |
| GPU verify | `D:\Envisioner\ml_env2\Scripts\python.exe ml\verify_gpu.py --device cuda` | `D:\Envisioner` | yes |
| Smoke test | see MODULE2_STATUS.md | `D:\Envisioner` | yes |
| Decode analysis | `D:\Envisioner\ml_env2\Scripts\python.exe ml\decode_analysis.py` | anywhere | yes |

**Dev server URL:** `http://localhost:5173/`  
Module 1 UI verified as building/serving. Browser verification not done (no browser tools in this session).


## Frontend Setup

```powershell
cd D:\Envisioner
"C:\Program Files\nodejs\npm.cmd" ci
```

- Installs from `package-lock.json` exactly (lockfileVersion 3)
- 173 packages
- **Do not** run `npm audit fix` or `npm audit fix --force`

### Build
```powershell
"C:\Program Files\nodejs\npm.cmd" run build
```
Result: 2381 modules, 2.25s. Pre-existing chunk-size warning (1.3 MB JS bundle) — do not fix.

### Tests
```powershell
"C:\Program Files\nodejs\npm.cmd" test
```
Result: 27/27 pass (`src/__tests__/exportGlb.test.js` via Vitest 3.2.7)

> `test_project.mjs`, `test_glb_export.mjs`, `test_tjunction.mjs` are standalone Node
> scripts, not part of the Vitest suite. Run with `node <filename>` individually if needed.

### Dev Server
```powershell
"C:\Program Files\nodejs\npm.cmd" run dev
```

## Python / ML Environment

### Environment location
`D:\Envisioner\ml_env2\` — fresh, no system-site-packages

> **Do not use `ml_env\`** — it was created on the old laptop (Python 3.11.0 at
> `C:\Users\DELL\...`) and its executables are broken on this machine.

### Create from scratch
```powershell
$py = "$env:LOCALAPPDATA\Programs\Python\Python311\python.exe"
& $py -m venv D:\Envisioner\ml_env2
D:\Envisioner\ml_env2\Scripts\python.exe -m pip install --upgrade pip
D:\Envisioner\ml_env2\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cu128
D:\Envisioner\ml_env2\Scripts\python.exe -m pip install pillow numpy opencv-python matplotlib
```

> PyTorch cu128 is ~2.5 GB download. Required for RTX 5050 (Blackwell sm_120).
> Older CUDA builds (cu121, cu124) will fail with "no kernel image" on this GPU.

### Verified package versions
```
torch==2.11.0+cu128
numpy==2.4.6
pillow==13.0.0
opencv-python==5.0.0.93
matplotlib==3.11.2
```

See `ml/requirements.txt` for pinned versions.

### GPU verification
```powershell
D:\Envisioner\ml_env2\Scripts\python.exe ml\verify_gpu.py --device cuda
```
Expected: VERIFICATION: PASSED, sm_120 in arch list, 7.96 GB VRAM.

## Known Machine-Specific Issues

- npm `.ps1` scripts blocked by PowerShell execution policy — use `.cmd` wrappers
- Python per-user installer exits with code 0x32 when run via winget (py launcher
  needs admin); use direct installer with `Include_launcher=0` flag
- Git requires admin elevation — install manually in an elevated terminal
- `ml_env\` (old venv) is present but broken — do not use it


## ML Service (Module 2)

The local Python ML inference server must be started manually before using the
"Local ML" provider in the browser.

### Start the ML service

```powershell
# From D:\Envisioner:
D:\Envisioner\ml_env2\Scripts\python.exe ml\server.py --checkpoint ml\model_best_val_loss_var.pkl --device cuda --port 7437
```

Startup takes ~20–30 seconds (model load + CUDA init).  
Expected banner:
```
[ML Server] Listening on http://127.0.0.1:7437
```

### Verify health

```powershell
Invoke-WebRequest -Uri http://127.0.0.1:7437/health -UseBasicParsing | Select-Object -ExpandProperty Content
```

Expected: `{"status": "ready", "model": "hg_furukawa_original", "device": "cuda (...)"}`

### Port

`127.0.0.1:7437` — loopback only, not exposed to the network.  
CORS is restricted to `http://localhost:5173` and `http://127.0.0.1:5173`.

### Fallback

If the ML service is not running, select **Basic / Experimental** in the
AI Convert modal to use the browser-side Hough pipeline (no server required).
