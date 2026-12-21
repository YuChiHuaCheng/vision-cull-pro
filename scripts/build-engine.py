"""Build an offline directory bundle on the target OS, separate from Vite output."""
from pathlib import Path
import os
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
subprocess.run([
    sys.executable, '-m', 'PyInstaller', '--noconfirm', '--onedir',
    '--name', 'analyzer', '--distpath', 'build/engine', '--workpath', 'build/work',
    '--specpath', 'build', '--collect-data', 'mediapipe', '--collect-binaries', 'onnxruntime',
    '--add-data', f"{root / 'python' / 'models'}{os.pathsep}models",
    '--exclude-module', 'jax', '--exclude-module', 'jaxlib',
    '--exclude-module', 'tensorflow', '--exclude-module', 'torch',
    '--exclude-module', 'IPython', '--exclude-module', 'pytest',
    str(root / 'python' / 'analyzer.py'),
], cwd=root, check=True)
