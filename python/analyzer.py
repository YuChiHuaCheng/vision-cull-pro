import base64
from contextlib import nullcontext
import json
import math
import os
import sys

# Suppress verbose TF/MediaPipe logging before importing it.
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '3'

import cv2
import mediapipe as mp
import numpy as np

try:
    import onnxruntime as ort
except Exception:
    ort = None


MODEL_DIR = os.path.join(os.path.dirname(__file__), 'models')
YUNET_MODEL = os.path.join(MODEL_DIR, 'face_detection_yunet_2023mar.onnx')
OCEC_MODEL = os.path.join(MODEL_DIR, 'ocec_l.onnx')
SFACE_MODEL = os.path.join(MODEL_DIR, 'face_recognition_sface_2021dec.onnx')

LEFT_EYE = [362, 385, 387, 263, 373, 380]
RIGHT_EYE = [33, 160, 158, 133, 153, 144]

MAX_FACES = 10
FACE_CONFIDENCE = 0.55
OCEC_OPEN_THRESHOLD = 0.58
OCEC_CLOSED_THRESHOLD = 0.42
MIN_EYE_CROP_WIDTH = 12
MIN_EYE_CROP_HEIGHT = 6
SHADOW_CLIP_THRESHOLD = 0.35
HIGHLIGHT_CLIP_THRESHOLD = 0.25
LOW_MEAN_THRESHOLD = 70
HIGH_MEAN_THRESHOLD = 188


def calculate_ear(eye_points):
    a = math.dist(eye_points[1], eye_points[5])
    b = math.dist(eye_points[2], eye_points[4])
    c = math.dist(eye_points[0], eye_points[3])
    return 0 if c == 0 else (a + b) / (2.0 * c)


def clamp_bounds(x1, y1, x2, y2, width, height):
    return (
        max(0, min(width, int(x1))),
        max(0, min(height, int(y1))),
        max(0, min(width, int(x2))),
        max(0, min(height, int(y2))),
    )


def padded_bounds(x_min, y_min, x_max, y_max, width, height, ratio=0.28):
    pad_x = int((x_max - x_min) * ratio)
    pad_y = int((y_max - y_min) * ratio)
    return clamp_bounds(x_min - pad_x, y_min - pad_y, x_max + pad_x, y_max + pad_y, width, height)


def bounds_area(bounds):
    x1, y1, x2, y2 = bounds
    return max(0, x2 - x1) * max(0, y2 - y1)


def encode_face_crop(img, bounds):
    x1, y1, x2, y2 = bounds
    color_roi = img[y1:y2, x1:x2]
    if color_roi.size == 0:
        return ''

    h_roi, w_roi = color_roi.shape[:2]
    max_dim = 240
    if h_roi > max_dim or w_roi > max_dim:
        scale = max_dim / max(h_roi, w_roi)
        size = (max(1, round(w_roi * scale)), max(1, round(h_roi * scale)))
        color_roi = cv2.resize(color_roi, size, interpolation=cv2.INTER_AREA)

    _, buffer = cv2.imencode('.jpg', color_roi, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
    return base64.b64encode(buffer).decode('utf-8')


def build_model_status(onnx_pipeline):
    has_sface = isinstance(onnx_pipeline, OnnxVisionPipeline) and onnx_pipeline.face_recognizer is not None
    return {
        'onnx_ready': onnx_pipeline.ready,
        'reason': onnx_pipeline.reason,
        'face_detector': 'yunet' if onnx_pipeline.ready else 'haar',
        'eye_model': 'ocec_l' if onnx_pipeline.ready else 'unavailable',
        'landmark_model': getattr(onnx_pipeline, 'landmark_model', 'mediapipe_face_mesh'),
        'face_recognizer': 'sface' if has_sface else 'lab48',
    }


def usable_face(bounds, confidence, image_area):
    # Below this scale an eye crop contains too few pixels to classify.
    # Keep strong detections and subjects occupying a significant part of a small preview.
    x1, y1, x2, y2 = bounds
    return (min(x2 - x1, y2 - y1) >= 32 or confidence >= 0.85
            or bounds_area(bounds) >= 0.001 * image_area)


def face_blur_score(gray, bounds):
    x1, y1, x2, y2 = bounds
    face_roi = gray[y1:y2, x1:x2]
    if face_roi.size == 0:
        return 0.0
    return float(cv2.Laplacian(face_roi, cv2.CV_64F).var())


def compute_scene_signature(img):
    """Compact 24-dim L2-normalized spatial color/lighting signature for scene segmentation."""
    if not isinstance(img, np.ndarray) or img.ndim != 3 or img.size == 0:
        return None
    small = cv2.resize(img, (64, 48), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(small, cv2.COLOR_BGR2LAB).astype(np.float32)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)

    features = []
    # 3 horizontal bands (top / mid / bottom) x 5 centered LAB+S stats = 15 dims
    for band_idx in range(3):
        y1 = band_idx * 16
        y2 = (band_idx + 1) * 16
        lab_band = lab[y1:y2, :, :]
        hsv_band = hsv[y1:y2, :, :]
        l_ch = (lab_band[:, :, 0] / 255.0) - 0.5
        a_ch = (lab_band[:, :, 1] - 128.0) / 128.0
        b_ch = (lab_band[:, :, 2] - 128.0) / 128.0
        s_ch = (hsv_band[:, :, 1].astype(np.float32) / 255.0) - 0.35
        features.extend([
            float(l_ch.mean()) * 1.4,
            float(l_ch.std()),
            float(a_ch.mean()) * 2.2,
            float(b_ch.mean()) * 2.2,
            float(s_ch.mean()) * 1.2,
        ])

    # 6-bin coarse hue histogram (weighted by saturation, centered) + 3 global tone stats = 9 dims
    hue = hsv[:, :, 0]
    sat = hsv[:, :, 1].astype(np.float32) / 255.0
    hist = np.zeros(6, dtype=np.float32)
    bin_idx = np.minimum(5, (hue.astype(np.int32) * 6) // 180)
    np.add.at(hist, bin_idx.ravel(), sat.ravel())
    hist_sum = float(hist.sum())
    if hist_sum > 1e-5:
        hist = (hist / hist_sum - (1.0 / 6.0)) * 1.5
    features.extend(hist.tolist())

    l_all = (lab[:, :, 0] / 255.0) - 0.5
    features.extend([
        float(np.percentile(l_all, 15)),
        float(np.percentile(l_all, 50)),
        float(np.percentile(l_all, 85)),
    ])

    vec = np.asarray(features, dtype=np.float32)
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-6:
        return None
    vec /= norm
    return [round(float(x), 4) for x in vec.tolist()]


def compute_face_descriptor(img, bounds, landmarks_5=None):
    """Compact 48-dim illumination-normalized face appearance descriptor for offline clustering."""
    if not isinstance(img, np.ndarray) or img.ndim != 3 or img.size == 0:
        return None
    x1, y1, x2, y2 = map(int, bounds)
    roi = img[y1:y2, x1:x2]
    if roi.size == 0 or roi.shape[0] < 8 or roi.shape[1] < 8:
        return None

    # Deskew roll using eye landmarks when YuNet provides valid 5-point landmarks.
    if landmarks_5 and len(landmarks_5) >= 2:
        rx, ry = landmarks_5[0]
        lx, ly = landmarks_5[1]
        dx = lx - rx
        dy = ly - ry
        if abs(dx) > 2.0:
            angle = math.degrees(math.atan2(dy, dx))
            if abs(angle) > 2.0 and abs(angle) < 42.0:
                rh, rw = roi.shape[:2]
                mat = cv2.getRotationMatrix2D((rw / 2.0, rh / 2.0), angle, 1.0)
                roi = cv2.warpAffine(roi, mat, (rw, rh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

    # Trim outer padding to focus on the face interior instead of background pixels.
    rh, rw = roi.shape[:2]
    mx = int(rw * 0.12)
    my = int(rh * 0.12)
    inner = roi[my:max(my + 4, rh - my), mx:max(mx + 4, rw - mx)]
    if inner.size == 0:
        inner = roi

    aligned = cv2.resize(inner, (32, 32), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(aligned, cv2.COLOR_BGR2LAB).astype(np.float32)
    l_raw = lab[:, :, 0]
    l_norm = (l_raw - float(l_raw.mean())) / (float(l_raw.std()) + 12.0)

    gx = cv2.Sobel(l_norm, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(l_norm, cv2.CV_32F, 0, 1, ksize=3)
    gmag = np.sqrt(gx * gx + gy * gy)

    features = []
    # 4x4 grid of normalized L mean & gradient magnitude mean = 32 dims
    for r in range(4):
        for c in range(4):
            cell_l = l_norm[r * 8:(r + 1) * 8, c * 8:(c + 1) * 8]
            cell_g = gmag[r * 8:(r + 1) * 8, c * 8:(c + 1) * 8]
            features.append(float(cell_l.mean()))
            features.append(float(cell_g.mean()) * 0.65)

    # 2x2 grid of skin/hair LAB chroma means (a, b) = 8 dims
    a_ch = (lab[:, :, 1] - 128.0) / 64.0
    b_ch = (lab[:, :, 2] - 128.0) / 64.0
    for r in range(2):
        for c in range(2):
            features.append(float(a_ch[r * 16:(r + 1) * 16, c * 16:(c + 1) * 16].mean()))
            features.append(float(b_ch[r * 16:(r + 1) * 16, c * 16:(c + 1) * 16].mean()))

    # Horizontal & vertical structure profiles (eyes/nose/mouth bands & symmetry) = 8 dims
    upper_l = l_norm[:10, :]
    eye_l = l_norm[10:18, :]
    mid_l = l_norm[18:24, :]
    lower_l = l_norm[24:, :]
    left_half = l_norm[:, :16]
    right_half = np.fliplr(l_norm[:, 16:])
    symmetry = float(np.mean(np.abs(left_half - right_half)))
    features.extend([
        float(upper_l.mean() - eye_l.mean()),
        float(eye_l.std()),
        float(mid_l.mean() - lower_l.mean()),
        float(lower_l.std()),
        symmetry,
        float(a_ch[8:24, 8:24].mean()),
        float(b_ch[8:24, 8:24].mean()),
        float(np.clip((rw / max(1.0, float(rh))) - 0.85, -0.5, 0.5)),
    ])

    vec = np.asarray(features, dtype=np.float32)
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-6:
        return None
    vec /= norm
    return [round(float(x), 4) for x in vec.tolist()]


def compute_histogram(img, gray, bins=64):
    def normalized(image, channel):
        if not image.size:
            return [0] * bins
        counts = cv2.calcHist([image], [channel], None, [bins], [0, 256]).ravel()
        peak = counts.max()
        if not peak:
            return [0] * bins
        return np.rint(counts / peak * 100).astype(int).tolist()

    # OpenCV decodes color images in BGR order.
    return {
        'luma': normalized(gray, 0),
        'r': normalized(img, 2),
        'g': normalized(img, 1),
        'b': normalized(img, 0),
    }


def tone_profile(gray):
    # Separate broad bright/dark ranges from pixels near the limits of an 8-bit preview.
    hist = cv2.calcHist([gray], [0], None, [256], [0, 256]).ravel().astype(np.float64)
    hist /= hist.sum()
    cumulative = hist.cumsum()
    return {
        'mean': float(hist @ np.arange(256)),
        'shadows': float(cumulative[34]),
        'highlights': float(hist[236:].sum()),
        'black': float(cumulative[5]),
        'white': float(hist[250:].sum()),
        'saturated': float(hist[253:].sum()),
        'p98': int(np.searchsorted(cumulative, 0.98)),
        'levels': int(np.count_nonzero(hist[6:250] >= 0.001)),
    }


def middle(gray):
    h, w = gray.shape
    return gray[h // 4:max(1, 3 * h // 4), w // 4:max(1, 3 * w // 4)]


def face_exposure_risk(gray, faces):
    # Inspect the interior of the padded boxes, without letting the background
    # or a well-exposed neighbour hide a badly exposed face.
    largest = max((face['area_ratio'] for face in faces), default=0)
    for face in faces:
        if face['area_ratio'] < largest * 0.5:
            continue
        roi = crop_bounds(gray, face['bbox'])
        if not roi.size:
            continue
        core = tone_profile(middle(roi))
        if core['black'] >= 0.15 or core['mean'] <= 32:
            return 'underexposed', '主体人脸暗部细节可能丢失'
        if core['white'] >= 0.15 or core['mean'] >= 230:
            return 'overexposed', '主体人脸高光细节可能丢失'
    return None


def has_tonal_detail(center, profile):
    # Downsample before measuring structure so sensor noise alone cannot
    # make a near-flat frame look recoverable.
    if min(center.shape) < 64 or profile['levels'] < 32:
        return False
    small = cv2.resize(center, (64, 64), interpolation=cv2.INTER_AREA)
    midtones = small[(small > 5) & (small < 250)]
    return midtones.size >= small.size // 2 and float(np.ptp(np.percentile(midtones, [10, 90]))) >= 24


def assess_exposure(gray, faces=()):
    scene = tone_profile(gray)
    dark = scene['shadows'] >= SHADOW_CLIP_THRESHOLD or scene['mean'] <= LOW_MEAN_THRESHOLD
    bright = scene['highlights'] >= HIGHLIGHT_CLIP_THRESHOLD or scene['mean'] >= HIGH_MEAN_THRESHOLD
    # A clipped centre can occupy as little as one eighth of the whole frame.
    center = middle(gray)
    core = tone_profile(center)
    dark = dark or core['black'] >= 0.50
    bright = bright or core['white'] >= 0.50
    face_risk = face_exposure_risk(gray, faces)
    status, reason, severity = 'normal', '曝光正常', 'normal'
    if face_risk:
        status, reason = face_risk
        severity = 'review'
    elif dark or bright:
        status = 'underexposed' if dark else 'overexposed'
        # Only tolerate extensive highlights if the central region is less affected.
        # Mixed extremes and insufficient tonal separation remain inconclusive.
        clipped = (scene['black'] >= 0.15 or core['black'] >= 0.20
                   or max(scene['white'], core['white']) >= 0.50
                   or (scene['mean'] >= 200 and scene['white'] >= 0.25)
                   or scene['saturated'] >= 0.40
                   or min(scene['saturated'], core['saturated']) >= 0.25)
        severe = ((dark and bright) or clipped or scene['p98'] < 64
                  or not has_tonal_detail(center, core))
        severity = 'review' if severe else 'notice'
        if dark:
            reason = f"偏暗，接近纯黑 {scene['black']:.0%}"
        else:
            reason = f"偏亮，接近纯白 {scene['white']:.0%}"
        reason += '，请检查明暗细节' if severe else '，中心仍有明暗层次'

    return {
        'status': status,
        'severity': severity,
        'needs_review': severity == 'review',
        'reason': reason,
        'mean_luma': scene['mean'],
        'shadow_clip': scene['shadows'],
        'highlight_clip': scene['highlights'],
        'near_black': scene['black'],
        'near_white': scene['white'],
    }


class OnnxVisionPipeline:
    def __init__(self):
        self.ready = False
        self.reason = ''
        self.face_detector = None
        self.face_recognizer = None
        self.eye_session = None
        self.eye_input_name = None
        self.eye_input_shape = (24, 40)

        if ort is None:
            self.reason = 'onnxruntime 未安装'
            return
        if not os.path.exists(YUNET_MODEL):
            self.reason = f'缺少人脸检测模型: {YUNET_MODEL}'
            return
        if not os.path.exists(OCEC_MODEL):
            self.reason = f'缺少眼睛状态模型: {OCEC_MODEL}'
            return

        try:
            self.face_detector = cv2.FaceDetectorYN.create(
                YUNET_MODEL,
                '',
                (320, 320),
                score_threshold=FACE_CONFIDENCE,
                nms_threshold=0.3,
                top_k=5000,
            )
            self.eye_session = ort.InferenceSession(OCEC_MODEL, providers=['CPUExecutionProvider'])
            eye_input = self.eye_session.get_inputs()[0]
            self.eye_input_name = eye_input.name
            shape = eye_input.shape
            if len(shape) == 4:
                self.eye_input_shape = (int(shape[2]), int(shape[3]))
            if os.path.exists(SFACE_MODEL) and hasattr(cv2, 'FaceRecognizerSF'):
                try:
                    self.face_recognizer = cv2.FaceRecognizerSF.create(SFACE_MODEL, '')
                except Exception as sface_error:
                    print(f"MODEL_WARNING SFace 初始化失败，回退至基础面部特征: {sface_error}", file=sys.stderr, flush=True)
                    self.face_recognizer = None
            self.ready = True
        except Exception as error:
            self.reason = f'ONNX 模型初始化失败: {error}'

    def extract_face_descriptor(self, img, detection):
        bounds = detection['bounds']
        if self.face_recognizer is not None and isinstance(img, np.ndarray) and img.ndim == 3 and img.size:
            try:
                raw_face = detection.get('raw_face')
                if raw_face is not None:
                    aligned = self.face_recognizer.alignCrop(img, raw_face)
                else:
                    x1, y1, x2, y2 = map(int, bounds)
                    roi = img[y1:y2, x1:x2]
                    aligned = cv2.resize(roi, (112, 112), interpolation=cv2.INTER_AREA) if roi.size else None
                if aligned is not None and aligned.size:
                    feat = np.asarray(self.face_recognizer.feature(aligned), dtype=np.float32).ravel()
                    norm = float(np.linalg.norm(feat))
                    if feat.size == 128 and norm > 1e-6:
                        feat /= norm
                        return [round(float(x), 4) for x in feat.tolist()], 'sface'
            except Exception:
                pass
        return compute_face_descriptor(img, bounds, detection.get('landmarks_5')), 'lab48'

    def detect_faces(self, img):
        if not self.ready:
            return []

        h, w = img.shape[:2]
        self.face_detector.setInputSize((w, h))
        _, faces = self.face_detector.detect(img)
        if faces is None:
            return []

        detections = []
        for face in faces:
            x, y, fw, fh = face[:4]
            confidence = float(face[-1])
            if confidence < FACE_CONFIDENCE:
                continue
            bounds = padded_bounds(x, y, x + fw, y + fh, w, h, ratio=0.22)
            landmarks_5 = None
            if len(face) >= 14:
                landmarks_5 = [(float(face[4 + i * 2]), float(face[5 + i * 2])) for i in range(5)]
            detections.append({
                'bounds': bounds,
                'confidence': confidence,
                'detector': 'yunet',
                'landmarks_5': landmarks_5,
                'raw_face': np.asarray(face, dtype=np.float32),
            })

        detections.sort(key=lambda item: (item['confidence'], bounds_area(item['bounds'])), reverse=True)
        return detections

    def classify_eye(self, eye_crop):
        if not self.ready or eye_crop is None or eye_crop.size == 0:
            return {'state': 'uncertain', 'confidence': 0.0}

        h, w = eye_crop.shape[:2]
        if w < MIN_EYE_CROP_WIDTH or h < MIN_EYE_CROP_HEIGHT:
            return {'state': 'uncertain', 'confidence': 0.0}

        input_h, input_w = self.eye_input_shape
        resized = cv2.resize(eye_crop, (input_w, input_h))
        rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        tensor = np.transpose(rgb, (2, 0, 1))[None, :, :, :]

        output = self.eye_session.run(None, {self.eye_input_name: tensor})[0]
        prob_open = float(np.clip(np.ravel(output)[0], 0.0, 1.0))

        if prob_open >= OCEC_OPEN_THRESHOLD:
            return {'state': 'open', 'confidence': prob_open, 'open_prob': prob_open}
        if prob_open <= OCEC_CLOSED_THRESHOLD:
            return {'state': 'closed', 'confidence': 1 - prob_open, 'open_prob': prob_open}
        return {'state': 'uncertain', 'confidence': max(prob_open, 1 - prob_open), 'open_prob': prob_open}


def eye_bounds_from_points(points, img_width, img_height):
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    x1, x2 = min(xs), max(xs)
    y1, y2 = min(ys), max(ys)
    eye_w = x2 - x1
    eye_h = y2 - y1
    pad_x = max(4, int(eye_w * 0.45))
    pad_y = max(4, int(eye_h * 1.25))
    return clamp_bounds(x1 - pad_x, y1 - pad_y, x2 + pad_x, y2 + pad_y, img_width, img_height)


def crop_bounds(img, bounds):
    x1, y1, x2, y2 = bounds
    return img[y1:y2, x1:x2]


def combine_eye_evidence(eyes, ratios):
    # Geometry can veto a contradictory prediction, never establish a blink on its own.
    states = {eye['state'] for eye in eyes}
    if len(eyes) == 2 and len(ratios) == 2:
        if states == {'closed'} and max(ratios) < 0.21:
            return 'closed', min(eye['confidence'] for eye in eyes)
        if states == {'open'} and min(ratios) > 0.13:
            return 'open', min(eye['confidence'] for eye in eyes)
    return 'uncertain', 0.0


def analyze_eye_state(img, face_bounds, face_mesh, onnx_pipeline):
    x1, y1, x2, y2 = face_bounds
    img_h, img_w = img.shape[:2]

    def normalized_center(cx, cy):
        return {
            'x': round(max(0.0, min(1.0, cx / img_w)), 4),
            'y': round(max(0.0, min(1.0, cy / img_h)), 4),
        }

    crop = img[y1:y2, x1:x2]
    landmarks = None
    if face_mesh is not None and crop.size:
        crop_results = face_mesh.process(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB))
        if crop_results.multi_face_landmarks:
            landmarks = crop_results.multi_face_landmarks[0].landmark
    if not landmarks:
        return {
            'eye_center_norm': normalized_center((x1 + x2) / 2, y1 + (y2 - y1) * 0.38),
            'ear': None,
            'eye_state': 'uncertain',
            'eye_confidence': 0.0,
            'landmark_confidence': 0.0,
            'eye_results': [],
        }

    crop_h, crop_w = crop.shape[:2]
    left_pts = [(landmarks[idx].x * crop_w, landmarks[idx].y * crop_h) for idx in LEFT_EYE]
    right_pts = [(landmarks[idx].x * crop_w, landmarks[idx].y * crop_h) for idx in RIGHT_EYE]
    eye_pts = left_pts + right_pts
    eye_cx = x1 + sum(x for x, _ in eye_pts) / len(eye_pts)
    eye_cy = y1 + sum(y for _, y in eye_pts) / len(eye_pts)
    ratios = (calculate_ear(left_pts), calculate_ear(right_pts))
    ear = float(sum(ratios) / 2.0)

    eye_results = []
    for label, points in [('left', left_pts), ('right', right_pts)]:
        eye_bounds = eye_bounds_from_points(points, crop_w, crop_h)
        eye_crop = crop_bounds(crop, eye_bounds)
        eye_result = onnx_pipeline.classify_eye(eye_crop)
        eye_result['eye'] = label
        eye_results.append(eye_result)

    state, confidence = combine_eye_evidence(eye_results, ratios)

    return {
        'eye_center_norm': normalized_center(eye_cx, eye_cy),
        'ear': ear,
        'eye_state': state,
        'eye_confidence': float(confidence),
        'landmark_confidence': 1.0,
        'eye_results': eye_results,
    }


def build_face_result(img, gray, detection, face_mesh, blur_threshold, onnx_pipeline, include_faces=True):
    img_h, img_w = img.shape[:2]
    bounds = detection['bounds']
    x1, y1, x2, y2 = map(int, bounds)
    eye = analyze_eye_state(img, bounds, face_mesh, onnx_pipeline)
    fm = face_blur_score(gray, bounds)
    needs_review = eye['eye_state'] in ('closed', 'uncertain')
    if isinstance(onnx_pipeline, OnnxVisionPipeline) and onnx_pipeline.face_recognizer is not None:
        descriptor, descriptor_model = onnx_pipeline.extract_face_descriptor(img, detection)
    else:
        descriptor = compute_face_descriptor(img, bounds, detection.get('landmarks_5'))
        descriptor_model = 'lab48'

    return {
        'bbox': [x1, y1, x2, y2],
        'bbox_norm': {
            'x': round(x1 / img_w, 4),
            'y': round(y1 / img_h, 4),
            'w': round((x2 - x1) / img_w, 4),
            'h': round((y2 - y1) / img_h, 4),
        },
        'eye_center_norm': eye['eye_center_norm'],
        'area_ratio': round(bounds_area(bounds) / max(1, img_w * img_h), 5),
        'image_b64': f"data:image/jpeg;base64,{encode_face_crop(img, bounds)}" if include_faces else '',
        'ear': eye['ear'],
        'laplacian': fm,
        'is_blink': eye['eye_state'] == 'closed',
        'is_blur': bool(fm < blur_threshold),
        'detector': detection.get('detector', 'unknown'),
        'face_confidence': detection.get('confidence', 0.0),
        'eye_state': eye['eye_state'],
        'eye_confidence': eye['eye_confidence'],
        'landmark_confidence': eye['landmark_confidence'],
        'needs_review': needs_review,
        'eye_results': eye['eye_results'],
        'descriptor': descriptor,
        'descriptor_model': descriptor_model,
        **{f"{item['eye']}_open_prob": item.get('open_prob') for item in eye['eye_results']},
    }


def detect_haar_faces(gray):
    cascade_names = [
        'haarcascade_frontalface_default.xml',
        'haarcascade_frontalface_alt2.xml',
        'haarcascade_profileface.xml',
    ]
    detections = []

    for cascade_name in cascade_names:
        cascade = cv2.CascadeClassifier(cv2.data.haarcascades + cascade_name)
        if cascade.empty():
            continue
        faces = cascade.detectMultiScale(gray, scaleFactor=1.05, minNeighbors=3, minSize=(24, 24))
        for (x, y, fw, fh) in faces:
            detections.append((int(x), int(y), int(x + fw), int(y + fh)))

    unique = []
    for bounds in sorted(detections, key=bounds_area, reverse=True):
        x1, y1, x2, y2 = bounds
        area = max(1, bounds_area(bounds))
        duplicate = False
        for ux1, uy1, ux2, uy2 in unique:
            ix1, iy1 = max(x1, ux1), max(y1, uy1)
            ix2, iy2 = min(x2, ux2), min(y2, uy2)
            intersection = max(0, ix2 - ix1) * max(0, iy2 - iy1)
            if intersection / area > 0.45:
                duplicate = True
                break
        if not duplicate:
            unique.append(bounds)

    return [{'bounds': bounds, 'confidence': 0.45, 'detector': 'haar'} for bounds in unique]


def decision(verdict, reason, faces=None, **details):
    return {
        'verdict': verdict,
        'keep': verdict == 'keep',
        'needs_review': verdict == 'review',
        'reason': reason,
        'faces': faces or [],
        **details,
    }


def apply_exposure_review(result, exposure):
    result['exposure'] = exposure
    if exposure.get('needs_review') and result['verdict'] == 'keep':
        result.update(decision('review', f"{exposure['reason']}，建议人工复核；{result['reason']}", result['faces']))
    elif exposure.get('severity') == 'notice' and result['verdict'] == 'keep':
        result['reason'] = f"曝光提示：{exposure['reason']}。{result['reason']}"
    return result


def variance(channel):
    return float(cv2.meanStdDev(channel)[1][0, 0] ** 2)


def tile_detail(edges):
    return sorted((variance(tile) for row in np.array_split(edges, 8)
                   for tile in np.array_split(row, 8, axis=1) if tile.size), reverse=True)


def fine_edge_ratio(gray, laplacian_variance):
    gradient = sum(variance(cv2.Sobel(gray, cv2.CV_16S, i, 1 - i)) for i in (0, 1))
    return laplacian_variance / gradient if gradient > 0 else 0


def half_scale_focus(gray, threshold, contrast):
    # Only large previews have enough resolution for a second observation.
    # Broad transitions can look strong when reduced. Require fine edges too,
    # and two separate tiles so a single sharp corner cannot pass a frame.
    h, w = gray.shape
    if min(h, w) < 512 or max(h, w) < 1200:
        return None
    small = cv2.resize(gray, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
    edges = cv2.Laplacian(small, cv2.CV_16S)
    score = variance(edges)
    if score < threshold * 0.2 * contrast:
        return None
    ratio = fine_edge_ratio(small, score)
    if ratio < 0.01:
        return None
    second = tile_detail(edges)[1]
    if second < threshold * 0.6 * contrast:
        return None
    # Contrast compensation can veto rejection, never lower the pass bar.
    if score >= threshold * 0.7 and second >= threshold * 2 and ratio >= 0.025:
        return 'pass'
    return 'review'


def scene_focus(gray, threshold, low_light=False):
    return _scene_focus(gray, threshold, low_light)[:3]


def _scene_focus(gray, threshold, low_light):
    # Signed 16-bit covers the full 8-bit Laplacian range without a float64 frame.
    edges = cv2.Laplacian(gray, cv2.CV_16S)
    score = variance(edges)
    if score >= threshold:
        return 'pass', score, f"全局清晰 (全局方差: {score:.1f})", 'scene_global'

    # Check local detail only for weak frames. Use the same edge map so tile
    # boundaries cannot introduce artificial detail.
    tiles = tile_detail(edges)
    detail = tiles[0]
    stats = f"全局方差: {score:.1f}，局部最高: {detail:.1f}"
    luma_variance = variance(gray)
    if min(gray.shape) < 128 or luma_variance < 5 ** 2:
        return 'review', score, f"可用细节过少，无法确认失焦 ({stats})", 'scene_global'
    if score >= threshold * 0.7 and tiles[1] >= threshold * 2:
        return 'pass', score, f"多处细节清晰 ({stats})", 'scene_local'
    # Low contrast suppresses Laplacian variance quadratically.
    contrast = min(1.0, luma_variance / 32 ** 2)
    secondary = half_scale_focus(gray, threshold, contrast)
    if secondary == 'pass':
        return 'pass', score, f"缩小至一半后多处细节清楚，大幅输出前请检查原图 ({stats})", 'half_scale'
    if score < threshold * 0.35 * contrast and detail < threshold * 0.6 * contrast:
        if secondary == 'review':
            return 'review', score, f"原图偏软，缩小后仍有细节，建议确认主体焦点 ({stats})", 'half_scale'
        return 'fail', score, f"全局和局部均严重模糊 ({stats})", 'scene_local'
    # Only recheck borderline, non-portrait low-light images with surviving
    # tonal structure. Require multiple sharp regions and fine-scale edges.
    if (low_light and score >= threshold * 0.25 and score >= threshold * 0.7 * contrast
            and tiles[1] >= threshold * 2 * contrast):
        if fine_edge_ratio(gray, score) >= 0.05:
            return 'pass', score, f"低光下多处边缘清晰 ({stats})", 'scene_local'
    return 'review', score, f"清晰度待确认 ({stats})", 'scene_local'


def assess_focus(gray, faces, threshold, low_light):
    if not faces:
        return scene_focus(gray, threshold, low_light)

    # A sharp bystander must not mask a soft subject. For 1-2 subject portraits,
    # all primary faces must be sharp; for 3+ person groups, require the majority
    # (>= 60%) of primary faces to be sharp so one slightly off-plane guest does
    # not demote the whole group shot. Clearly defocused primary faces (< 45% of
    # threshold) reject directly instead of piling into pending review.
    largest = max(face['area_ratio'] for face in faces)
    primary = [face for face in faces if face['area_ratio'] >= largest * 0.5]
    laps = sorted(face['laplacian'] for face in primary)
    if len(primary) >= 3:
        passing = sum(1 for val in laps if val >= threshold * 0.75)
        median_score = laps[len(laps) // 2]
        if laps[-1] >= threshold and passing >= len(primary) * 0.6:
            return 'pass', median_score, f"主体人群清晰 (人脸中位方差: {median_score:.1f})"
        if all(val < threshold * 0.45 for val in laps):
            return 'fail', laps[0], f"主体人脸严重失焦 (人脸方差: {laps[0]:.1f})"
        return 'review', laps[0], f"部分主体人脸清晰度待确认 (最低人脸方差: {laps[0]:.1f})"

    score = laps[0]
    if score >= threshold:
        return 'pass', score, f"主体人脸清晰 (人脸方差: {score:.1f})"
    if all(val < threshold * 0.45 for val in laps):
        return 'fail', score, f"主体人脸严重失焦 (人脸方差: {score:.1f})"
    return 'review', score, f"主体人脸清晰度待确认 (人脸方差: {score:.1f})"


def assess_photo(gray, faces, threshold, small_regions=(), *, low_light=False):
    if faces:
        focus, score, reason = assess_focus(gray, faces, threshold, low_light)
        method = 'face_min'
    else:
        focus, score, reason, method = _scene_focus(gray, threshold, low_light)
    # Small, weak detections cannot tell us about eye state. A sharp patch
    # this small can still be lost in an 8x8 grid, so give it a veto on rejection.
    if focus == 'fail' and any(face_blur_score(gray, box) >= threshold * 0.45 for box in small_regions):
        focus, reason = 'review', '画面偏软，局部仍有细节，建议确认主体焦点'
    details = {
        'focus': {
            'verdict': focus, 'reason': reason, 'method': method,
            'score': round(score, 2), 'threshold': float(threshold),
        },
        'sharpness_score': round(score, 2),
    }
    if focus == 'fail':
        return decision('reject', reason, faces, **details)
    if focus == 'review':
        return decision('review', reason, faces, **details)

    # Focus passed: only demote to review when a prominent subject face clearly
    # has both eyes closed. Uncertain eye states (profiles, smiles, small faces)
    # and tiny background bystanders stay keep with an advisory note.
    largest = max((face.get('area_ratio', 0) for face in faces), default=0)
    subject_faces = (
        [face for face in faces if face.get('area_ratio', 0) >= largest * 0.30]
        if largest > 0 else list(faces)
    )
    subject_closed = [face for face in subject_faces if face['eye_state'] == 'closed']
    total_closed = sum(face['eye_state'] == 'closed' for face in faces)
    bg_closed = max(0, total_closed - len(subject_closed))
    uncertain = sum(face['eye_state'] == 'uncertain' for face in faces)

    is_minor_crowd_blink = (
        len(faces) >= 5
        and len(subject_closed) == 1
        and subject_closed[0].get('area_ratio', 0) < 0.005
    )

    if subject_closed and not is_minor_crowd_blink:
        return decision('review', f"检测到 {len(subject_closed)} 张主体人脸疑似闭眼，建议确认", faces, **details)

    advisories = []
    if is_minor_crowd_blink:
        advisories.append('人群中 1 张小脸疑似闭眼')
    if bg_closed:
        advisories.append(f"{bg_closed} 张背景小脸疑似闭眼")
    if uncertain:
        advisories.append(f"{uncertain} 张人脸眼态未确认")
    if advisories:
        return decision('keep', f"眼态提示：{'、'.join(advisories)}。{reason}", faces, **details)
    return decision('keep', reason, faces, **details)


def compute_dhash(gray):
    if not isinstance(gray, np.ndarray) or gray.ndim != 2 or gray.size == 0:
        return None
    try:
        resized = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    except (cv2.error, TypeError, ValueError):
        return None
    bits = resized[:, 1:] > resized[:, :-1]
    return np.packbits(bits, bitorder='big').tobytes().hex()


def process_image(img_path, blur_threshold, face_mesh, onnx_pipeline, include_faces=True, inspect_all_faces=False):
    model_status = build_model_status(onnx_pipeline)
    # OpenCV's Windows path handling can fail on non-ASCII file names.
    if os.name == 'nt':
        data = np.fromfile(img_path, dtype=np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_COLOR) if data.size else None
    else:
        img = cv2.imread(img_path)
    if img is None:
        return decision('failed', '无法读取图片文件', model_status=model_status)

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    dhash = compute_dhash(gray)

    detections = onnx_pipeline.detect_faces(img) if onnx_pipeline.ready else []
    if not detections and not onnx_pipeline.ready:
        detections = detect_haar_faces(gray)

    subjects, small_regions, uninspected = [], [], []
    small_count = 0
    for detection in detections:
        bounds = detection['bounds']
        if not usable_face(bounds, detection['confidence'], gray.size):
            small_count += 1
            # Preserve the original focus decision's sample and work budget.
            if len(subjects) < MAX_FACES and len(small_regions) < MAX_FACES:
                small_regions.append(bounds)
        elif inspect_all_faces is True or len(subjects) < MAX_FACES:
            subjects.append(detection)
        else:
            x1, y1, x2, y2 = map(int, bounds)
            uninspected.append({
                'index': len(subjects) + len(uninspected) + 1,
                'bounds': {'x': x1, 'y': y1, 'width': x2 - x1, 'height': y2 - y1},
                'confidence': float(detection['confidence']),
                'status': 'uninspected',
            })
    faces = [
        build_face_result(img, gray, detection, face_mesh, blur_threshold, onnx_pipeline, include_faces)
        for detection in subjects
    ]
    for index, face in enumerate(faces, 1):
        face['index'] = index
    exposure = assess_exposure(gray, faces)
    low_light = exposure['severity'] == 'notice' and exposure['status'] == 'underexposed'
    result = assess_photo(gray, faces, blur_threshold, small_regions, low_light=low_light)
    img_h, img_w = img.shape[:2]
    limitations = []
    if uninspected:
        limitations.append('max_faces_budget_exceeded')
    if small_count:
        limitations.append('small_faces')
    if faces and (face_mesh is None or model_status['landmark_model'] == 'unavailable'):
        limitations.append('face_mesh_unavailable')
    if max(img_w, img_h) < 1200 and (faces or small_count):
        limitations.append('low_resolution_preview')
    result['uninspected_faces'] = uninspected
    result['face_coverage'] = {
        'detected_total': len(faces) + len(uninspected),
        'inspected_count': len(faces),
        'uninspected_count': len(uninspected),
        'uncertain_eye_count': sum(face['eye_state'] == 'uncertain' for face in faces),
        'closed_eye_count': sum(face['eye_state'] == 'closed' for face in faces),
        'soft_face_count': sum(face['is_blur'] for face in faces),
        'small_region_count': small_count,
        'truncated': bool(uninspected),
        'max_faces_budget': MAX_FACES,
        'limitations': limitations,
    }
    result['image_size'] = {'width': int(img_w), 'height': int(img_h)}
    result['dhash'] = dhash
    result['histogram'] = compute_histogram(img, gray, 64)
    result['scene_signature'] = compute_scene_signature(img)
    result['model_status'] = model_status
    return apply_exposure_review(result, exposure)


def main():
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if stream is not None:
            stream.reconfigure(encoding='utf-8')
    onnx_pipeline = OnnxVisionPipeline()
    if not onnx_pipeline.ready:
        print(f"MODEL_WARNING {onnx_pipeline.reason}", file=sys.stderr, flush=True)

    try:
        mesh_context = mp.solutions.face_mesh.FaceMesh(
            static_image_mode=True,
            max_num_faces=1,
            refine_landmarks=True,
            min_detection_confidence=0.35,
        )
    except RuntimeError as error:
        if 'kGpuService' not in str(error):
            raise
        print(f"MODEL_WARNING FaceMesh 不可用，眼态将标记为不确定: {error}", file=sys.stderr, flush=True)
        onnx_pipeline.landmark_model = 'unavailable'
        mesh_context = nullcontext(None)

    with mesh_context as face_mesh:
        print('READY', flush=True)
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            if line == 'exit':
                break

            req_id = None
            try:
                data = json.loads(line)
                req_id = data.get('req_id')
                img_path = data.get('file')
                blur_threshold = float(data.get('threshold', 200.0))
                include_faces = data.get('include_faces', True) is not False
                inspect_all_faces = data.get('inspect_all_faces', False) is True

                if not img_path:
                    result = decision('failed', '未提供图片路径', model_status=build_model_status(onnx_pipeline))
                else:
                    result = process_image(img_path, blur_threshold, face_mesh, onnx_pipeline,
                                           include_faces=include_faces, inspect_all_faces=inspect_all_faces)
            except json.JSONDecodeError:
                result = decision('failed', 'JSON格式无法解析', model_status=build_model_status(onnx_pipeline))
            except Exception as error:
                result = decision('failed', f'处理出错: {error}', model_status=build_model_status(onnx_pipeline))

            if req_id is not None:
                result['req_id'] = req_id
            print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
