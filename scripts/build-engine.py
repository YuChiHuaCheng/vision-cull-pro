"""Build an offline directory bundle on the target OS, separate from Vite output."""
from pathlib import Path
import hashlib
import os
import subprocess
import sys
import urllib.request

SFACE_FILENAME = 'face_recognition_sface_2021dec.onnx'
SFACE_URL = f'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/{SFACE_FILENAME}'
SFACE_SHA256 = '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79'


def ensure_sface_model(models_dir: Path) -> Path:
    target = models_dir / SFACE_FILENAME
    if target.exists():
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        if digest == SFACE_SHA256:
            return target
        print(f'[Engine] SFace checksum mismatch ({digest}), re-downloading...', flush=True)
    models_dir.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix('.onnx.tmp')
    print(f'[Engine] Downloading {SFACE_FILENAME} from OpenCV Zoo...', flush=True)
    urllib.request.urlretrieve(SFACE_URL, tmp)
    digest = hashlib.sha256(tmp.read_bytes()).hexdigest()
    if digest != SFACE_SHA256:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f'SFace SHA-256 verification failed: {digest}')
    tmp.replace(target)
    print(f'[Engine] Verified {SFACE_FILENAME} ({target.stat().st_size} bytes)', flush=True)
    return target


def main():
    root = Path(__file__).resolve().parents[1]
    ensure_sface_model(root / 'python' / 'models')
    if '--ensure-models-only' in sys.argv:
        return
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


if __name__ == '__main__':
    main()
