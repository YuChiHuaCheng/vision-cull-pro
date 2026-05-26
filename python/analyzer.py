import base64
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
    max_dim = 300
    if h_roi > max_dim or w_roi > max_dim:
        scale = max_dim / max(h_roi, w_roi)
        color_roi = cv2.resize(color_roi, (int(w_roi * scale), int(h_roi * scale)))

    _, buffer = cv2.imencode('.jpg', color_roi, [int(cv2.IMWRITE_JPEG_QUALITY), 65])
    return base64.b64encode(buffer).decode('utf-8')


def build_model_status(onnx_pipeline):
    return {
        'onnx_ready': onnx_pipeline.ready,
        'reason': onnx_pipeline.reason,
        'face_detector': 'yunet' if onnx_pipeline.ready else 'haar',
        'eye_model': 'ocec_l' if onnx_pipeline.ready else 'unavailable',
        'landmark_model': 'mediapipe_face_mesh',
    }


def face_blur_score(gray, bounds):
    x1, y1, x2, y2 = bounds
    face_roi = gray[y1:y2, x1:x2]
    if face_roi.size == 0:
        return 0.0
    return float(cv2.Laplacian(face_roi, cv2.CV_64F).var())


def assess_exposure(gray):
    mean_luma = float(gray.mean())
    shadow_clip = float(np.mean(gray < 35))
    highlight_clip = float(np.mean(gray > 235))
    status = 'normal'
    reason = '曝光正常'

    if shadow_clip >= SHADOW_CLIP_THRESHOLD or mean_luma <= LOW_MEAN_THRESHOLD:
        status = 'underexposed'
        reason = f"欠曝/低光：暗部占比 {shadow_clip:.0%}，平均亮度 {mean_luma:.0f}"
    elif highlight_clip >= HIGHLIGHT_CLIP_THRESHOLD or mean_luma >= HIGH_MEAN_THRESHOLD:
        status = 'overexposed'
        reason = f"过曝高光：高光占比 {highlight_clip:.0%}，平均亮度 {mean_luma:.0f}"

    return {
        'status': status,
        'needs_review': status != 'normal',
        'reason': reason,
        'mean_luma': mean_luma,
        'shadow_clip': shadow_clip,
        'highlight_clip': highlight_clip,
    }


class OnnxVisionPipeline:
    def __init__(self):
        self.ready = False
        self.reason = ''
        self.face_detector = None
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
            self.ready = True
        except Exception as error:
            self.reason = f'ONNX 模型初始化失败: {error}'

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
            detections.append({
                'bounds': bounds,
                'confidence': confidence,
                'detector': 'yunet',
            })

        detections.sort(key=lambda item: (item['confidence'], bounds_area(item['bounds'])), reverse=True)
        return detections[:MAX_FACES]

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
            return {'state': 'open', 'confidence': prob_open}
        if prob_open <= OCEC_CLOSED_THRESHOLD:
            return {'state': 'closed', 'confidence': 1 - prob_open}
        return {'state': 'uncertain', 'confidence': max(prob_open, 1 - prob_open)}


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


def analyze_eye_state(img, face_bounds, face_mesh, onnx_pipeline):
    x1, y1, x2, y2 = face_bounds
    crop = img[y1:y2, x1:x2]
    if crop.size == 0:
        return {
            'ear': None,
            'eye_state': 'uncertain',
            'eye_confidence': 0.0,
            'landmark_confidence': 0.0,
            'eye_results': [],
        }

    crop_rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
    crop_results = face_mesh.process(crop_rgb)
    if not crop_results.multi_face_landmarks:
        return {
            'ear': None,
            'eye_state': 'uncertain',
            'eye_confidence': 0.0,
            'landmark_confidence': 0.0,
            'eye_results': [],
        }

    crop_h, crop_w = crop.shape[:2]
    landmarks = crop_results.multi_face_landmarks[0]
    left_pts = [(landmarks.landmark[idx].x * crop_w, landmarks.landmark[idx].y * crop_h) for idx in LEFT_EYE]
    right_pts = [(landmarks.landmark[idx].x * crop_w, landmarks.landmark[idx].y * crop_h) for idx in RIGHT_EYE]
    ear = float((calculate_ear(left_pts) + calculate_ear(right_pts)) / 2.0)

    eye_results = []
    for label, points in [('left', left_pts), ('right', right_pts)]:
        eye_bounds = eye_bounds_from_points(points, crop_w, crop_h)
        eye_crop = crop_bounds(crop, eye_bounds)
        eye_result = onnx_pipeline.classify_eye(eye_crop)
        eye_result['eye'] = label
        eye_results.append(eye_result)

    closed = [item for item in eye_results if item['state'] == 'closed']
    open_eyes = [item for item in eye_results if item['state'] == 'open']
    uncertain = [item for item in eye_results if item['state'] == 'uncertain']

    if closed:
        state = 'closed'
        confidence = max(item['confidence'] for item in closed)
    elif len(open_eyes) == 2:
        state = 'open'
        confidence = min(item['confidence'] for item in open_eyes)
    elif uncertain:
        state = 'uncertain'
        confidence = max(item['confidence'] for item in uncertain)
    else:
        state = 'uncertain'
        confidence = 0.0

    return {
        'ear': ear,
        'eye_state': state,
        'eye_confidence': float(confidence),
        'landmark_confidence': 1.0,
        'eye_results': eye_results,
    }


def build_face_result(img, gray, detection, face_mesh, blur_threshold, onnx_pipeline, include_faces=True):
    bounds = detection['bounds']
    eye = analyze_eye_state(img, bounds, face_mesh, onnx_pipeline)
    fm = face_blur_score(gray, bounds)
    needs_review = eye['eye_state'] in ('closed', 'uncertain')

    return {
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

    return [{'bounds': bounds, 'confidence': 0.45, 'detector': 'haar'} for bounds in unique[:MAX_FACES]]


def apply_exposure_review(result, exposure):
    result['exposure'] = exposure
    if not exposure.get('needs_review'):
        return result

    result['keep'] = True
    result['needs_review'] = True
    current_reason = result.get('reason') or ''
    result['reason'] = f"{exposure['reason']}，建议人工复核" if not current_reason else f"{exposure['reason']}；{current_reason}"
    return result


def summarize_faces(response_faces, blur_threshold):
    face_fms = [face['laplacian'] for face in response_faces if isinstance(face.get('laplacian'), (int, float))]
    faces_clear = any(fm >= blur_threshold for fm in face_fms)
    closed_eyes = [face for face in response_faces if face.get('eye_state') == 'closed']
    uncertain_eyes = [face for face in response_faces if face.get('eye_state') == 'uncertain']
    max_fm = max(face_fms) if face_fms else 0

    if not faces_clear and face_fms:
        return {
            'keep': True,
            'needs_review': True,
            'reason': f"人物面部清晰度不足，建议复核 (人脸方差: {max_fm:.0f} < {blur_threshold})",
            'faces': response_faces,
        }

    if closed_eyes:
        return {
            'keep': True,
            'needs_review': True,
            'reason': f"检测到 {len(closed_eyes)} 张人脸疑似闭眼，建议人工复核",
            'faces': response_faces,
        }

    if uncertain_eyes:
        return {
            'keep': True,
            'needs_review': True,
            'reason': f"检测到 {len(uncertain_eyes)} 张人脸眼部状态不确定，建议人工复核",
            'faces': response_faces,
        }

    return {
        'keep': True,
        'needs_review': False,
        'reason': f"人物对焦清晰且未闭眼 (人脸方差: {max_fm:.0f})",
        'faces': response_faces,
    }


def process_image(img_path, blur_threshold, face_mesh, onnx_pipeline, include_faces=True):
    model_status = build_model_status(onnx_pipeline)
    img = cv2.imread(img_path)
    if img is None:
        return {'keep': False, 'reason': '无法读取图片文件', 'faces': [], 'model_status': model_status}

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    exposure = assess_exposure(gray)

    detections = onnx_pipeline.detect_faces(img) if onnx_pipeline.ready else []
    if not detections and not onnx_pipeline.ready:
        detections = detect_haar_faces(gray)

    if detections:
        faces = [
            build_face_result(img, gray, detection, face_mesh, blur_threshold, onnx_pipeline, include_faces)
            for detection in detections
        ]
        result = summarize_faces(faces, blur_threshold)
        result['model_status'] = model_status
        result = apply_exposure_review(result, exposure)
        return result

    fm = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    keep = bool(fm >= blur_threshold)
    if not keep:
        return {
            'keep': True,
            'needs_review': True,
            'reason': f"无人物且全局清晰度不足，建议复核 (全局方差: {fm:.0f} < {blur_threshold})",
            'faces': [],
            'model_status': model_status,
            'exposure': exposure,
        }

    return {
        'keep': True,
        'needs_review': exposure['needs_review'],
        'reason': f"{exposure['reason']}，建议人工复核" if exposure['needs_review'] else f"未检测到人脸，全局清晰 (方差: {fm:.0f})",
        'faces': [],
        'model_status': model_status,
        'exposure': exposure,
    }


def main():
    print('READY', flush=True)

    onnx_pipeline = OnnxVisionPipeline()
    if not onnx_pipeline.ready:
        print(f"MODEL_WARNING {onnx_pipeline.reason}", file=sys.stderr, flush=True)

    mp_face_mesh = mp.solutions.face_mesh
    with mp_face_mesh.FaceMesh(
        static_image_mode=True,
        max_num_faces=1,
        refine_landmarks=True,
        min_detection_confidence=0.35,
    ) as face_mesh:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            if line == 'exit':
                break

            try:
                data = json.loads(line)
                img_path = data.get('file')
                blur_threshold = float(data.get('threshold', 200.0))
                include_faces = data.get('include_faces', True) is not False

                if not img_path:
                    result = {
                        'keep': False,
                        'reason': '未提供图片路径',
                        'faces': [],
                        'model_status': build_model_status(onnx_pipeline),
                    }
                else:
                    result = process_image(img_path, blur_threshold, face_mesh, onnx_pipeline, include_faces)
            except json.JSONDecodeError:
                result = {
                    'keep': False,
                    'reason': 'JSON格式无法解析',
                    'faces': [],
                    'model_status': build_model_status(onnx_pipeline),
                }
            except Exception as error:
                result = {
                    'keep': False,
                    'reason': f'处理出错: {error}',
                    'faces': [],
                    'model_status': build_model_status(onnx_pipeline),
                }

            print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
