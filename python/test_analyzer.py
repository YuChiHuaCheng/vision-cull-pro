import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import cv2
import numpy as np

from analyzer import (OnnxVisionPipeline, assess_exposure, apply_exposure_review, assess_photo,
                      combine_eye_evidence, compute_face_descriptor, compute_histogram,
                      compute_scene_signature, process_image, usable_face)


def face(focus, state='open', area=0.1):
    return {'laplacian': focus, 'eye_state': state, 'area_ratio': area}


class CullingTests(unittest.TestCase):
    def setUp(self):
        # Strong edges at a known scale and a defocused version of the same target.
        x = np.arange(512)
        self.target = np.tile(np.where(x % 64 < 32, 65, 190).astype(np.uint8), (512, 1))
        self.blurred = cv2.GaussianBlur(self.target, (0, 0), 5)

    def analyze_boxes(self, detections, mesh=None, width=1200, **options):
        pipeline = Mock(ready=True, reason='', landmark_model='mediapipe_face_mesh')
        pipeline.detect_faces.return_value = detections
        with tempfile.TemporaryDirectory() as tmp:
            image = Path(tmp) / 'group.png'
            image.write_bytes(cv2.imencode('.png', np.resize(self.target, (512, width)))[1].tobytes())
            return process_image(str(image), 200, mesh, pipeline, include_faces=False, **options)

    def test_face_budget_counts_and_numbering(self):
        boxes = [dict(bounds=(i * 60, 10, i * 60 + 54, 64), confidence=0.87) for i in range(18)]
        for count in (6, 10, 18):
            inspected = min(count, 10)
            eyes = [dict(eye_state=state, eye_center_norm={}, ear=None, eye_confidence=0,
                         landmark_confidence=0, eye_results=[])
                    for state in ['uncertain', 'uncertain', 'closed'] + ['open'] * (inspected - 3)]
            with self.subTest(count=count), patch('analyzer.analyze_eye_state', side_effect=eyes) as analyze:
                result = self.analyze_boxes(boxes[:count], mesh=object())
                self.assertEqual(analyze.call_count, inspected)
                faces = result['faces']
                pending = result['uninspected_faces']
                self.assertEqual([item['index'] for item in faces], list(range(1, inspected + 1)))
                self.assertEqual(len(pending), count - inspected)
                self.assertEqual([item['index'] for item in pending], list(range(11, count + 1)))
                for i, item in enumerate(pending, 10):
                    self.assertEqual(item, dict(index=i + 1, status='uninspected', confidence=0.87,
                                                bounds=dict(x=i * 60, y=10, width=54, height=54)))
                self.assertEqual(result['face_coverage'], {
                    'detected_total': count, 'inspected_count': inspected, 'uninspected_count': count - inspected,
                    'uncertain_eye_count': 2, 'closed_eye_count': 1,
                    'soft_face_count': sum(f['is_blur'] for f in faces), 'small_region_count': 0,
                    'truncated': count > 10, 'max_faces_budget': 10,
                    'limitations': ['max_faces_budget_exceeded'] if count > 10 else [],
                })
                for key in ('verdict', 'reason', 'focus', 'histogram'):
                    self.assertIn(key, result)

    def test_inspect_all_faces_checks_every_eligible_box_in_order(self):
        boxes = [dict(bounds=(i * 60, 10, i * 60 + 54, 64), confidence=0.87) for i in range(18)]
        small = dict(bounds=(5, 5, 15, 15), confidence=0.64)
        mesh = Mock()
        mesh.process.return_value.multi_face_landmarks = []
        result = self.analyze_boxes(boxes[:10] + [small] + boxes[10:], mesh=mesh, inspect_all_faces=True)

        self.assertEqual(mesh.process.call_count, 18)
        self.assertEqual([f['index'] for f in result['faces']], list(range(1, 19)))
        self.assertEqual([f['bbox'] for f in result['faces']], [list(box['bounds']) for box in boxes])
        self.assertEqual(result['uninspected_faces'], [])
        coverage = result['face_coverage']
        self.assertEqual(coverage['detected_total'], 18)
        self.assertEqual(coverage['inspected_count'], 18)
        self.assertEqual(coverage['uninspected_count'], 0)
        self.assertIs(coverage['truncated'], False)
        self.assertNotIn('max_faces_budget_exceeded', coverage['limitations'])
        self.assertIn('small_faces', coverage['limitations'])

    def test_small_regions_and_preview_limitations_require_evidence(self):
        small = dict(bounds=(5, 5, 15, 15), confidence=0.64)
        large = dict(bounds=(20, 20, 84, 84), confidence=0.9)
        empty = self.analyze_boxes([], width=512)
        self.assertEqual(empty['face_coverage']['limitations'], [])
        tiny = self.analyze_boxes([small], width=512)['face_coverage']
        self.assertEqual(tiny['detected_total'], 0)
        self.assertEqual(tiny['limitations'], ['small_faces', 'low_resolution_preview'])
        result = self.analyze_boxes([small] + [large] * 10 + [small] * 11, width=512)
        coverage = result['face_coverage']
        self.assertEqual(coverage['small_region_count'], 12)
        self.assertEqual(coverage['detected_total'], 10)
        self.assertEqual(coverage['uncertain_eye_count'], 10)
        self.assertEqual(coverage['limitations'], ['small_faces', 'face_mesh_unavailable', 'low_resolution_preview'])

    def test_histogram_maps_bgr_and_normalizes_each_channel(self):
        img = np.array([[[0, 64, 255], [0, 64, 255], [0, 128, 255]]], dtype=np.uint8)
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        hist = compute_histogram(img, gray)
        self.assertEqual(set(hist), {'luma', 'r', 'g', 'b'})
        for channel in hist.values():
            self.assertEqual(len(channel), 64)
            self.assertTrue(all(type(x) is int and 0 <= x <= 100 for x in channel))
            self.assertEqual(max(channel), 100)
        self.assertEqual(hist['b'], [100] + [0] * 63)
        self.assertEqual(hist['r'], [0] * 63 + [100])
        self.assertEqual(hist['g'][16], 100)
        self.assertEqual(hist['g'][32], 50)
        self.assertEqual(hist['luma'][gray[0, 0] // 4], 100)
        self.assertEqual(hist['luma'][gray[0, 2] // 4], 50)
        for channel in compute_histogram(img[:0], gray[:0]).values():
            self.assertEqual(channel, [0] * 64)

    def test_focus_reports_the_decision_method_and_measurement(self):
        result = assess_photo(self.target, [face(412.526), face(500)], 200)
        focus = result['focus']
        self.assertEqual(focus['method'], 'face_min')
        self.assertEqual(focus['score'], 412.53)
        self.assertEqual(focus['score'], result['sharpness_score'])
        self.assertEqual(focus['threshold'], 200.0)
        self.assertIsInstance(focus['threshold'], float)
        self.assertEqual(focus['verdict'], 'pass')
        self.assertTrue(focus['reason'])
        self.assertEqual(assess_photo(self.target, [], 200)['focus']['method'], 'scene_global')
        patch = self.blurred.copy()
        patch[64:128, 64:128] = self.target[64:128, 64:128]
        self.assertEqual(assess_photo(patch, [], 200)['focus']['method'], 'scene_local')

    def test_small_weak_box_requires_context(self):
        box = (10, 20, 30, 45)
        self.assertFalse(usable_face(box, 0.64, 1600 * 900))
        self.assertTrue(usable_face(box, 0.95, 1600 * 900))
        self.assertTrue(usable_face(box, 0.64, 320 * 240))

    def test_eye_disagreement(self):
        closed = {'state': 'closed', 'confidence': 0.99}
        opened = {'state': 'open', 'confidence': 0.99}
        for eyes, ratios in [
            ([closed, opened], (0.12, 0.31)),
            ([closed, closed], (0.28, 0.30)),
            ([opened, opened], (0.10, 0.31)),
            ([], ()),
        ]:
            self.assertEqual(combine_eye_evidence(eyes, ratios)[0], 'uncertain')
        self.assertEqual(combine_eye_evidence([closed, closed], (0.12, 0.11))[0], 'closed')

    def test_eye_state_alone_cannot_reject(self):
        # Closed subject eye -> review; uncertain eye -> keep with advisory (never reject)
        closed_res = assess_photo(self.target, [face(500, 'closed')], 200)
        self.assertEqual(closed_res['verdict'], 'review')
        self.assertTrue(closed_res['needs_review'])
        self.assertFalse(closed_res['keep'])
        self.assertEqual(closed_res['focus']['verdict'], 'pass')

        uncertain_res = assess_photo(self.target, [face(500, 'uncertain')], 200)
        self.assertEqual(uncertain_res['verdict'], 'keep')
        self.assertTrue(uncertain_res['keep'])
        self.assertIn('眼态提示', uncertain_res['reason'])
        self.assertEqual(uncertain_res['focus']['verdict'], 'pass')

        # Background small face (< 30% of subject) blinking stays keep with advisory
        bg_blink = assess_photo(self.target, [face(500, 'open', area=0.10), face(400, 'closed', area=0.02)], 200)
        self.assertEqual(bg_blink['verdict'], 'keep')
        self.assertIn('背景小脸', bg_blink['reason'])

    def test_background_detail_cannot_mask_a_soft_subject(self):
        # Severely defocused primary subjects (< 45% threshold) reject directly
        for faces in ([face(30)], [face(30), face(600, area=0.01)]):
            result = assess_photo(self.target, faces, 200)
            self.assertEqual(result['verdict'], 'reject')
            self.assertEqual(result['sharpness_score'], 30)
            self.assertEqual(result['focus']['verdict'], 'fail')
        # Mixed primary sharpness or borderline softness stays review
        for faces in ([face(600), face(30)], [face(120)]):
            result = assess_photo(self.target, faces, 200)
            self.assertEqual(result['verdict'], 'review')
            self.assertEqual(result['focus']['verdict'], 'review')
        # 3+ group shot with >= 60% sharp primary faces passes even if one guest is slightly soft
        group_res = assess_photo(self.target, [face(400), face(320), face(280), face(80)], 200)
        self.assertEqual(group_res['verdict'], 'keep')
        self.assertEqual(group_res['focus']['verdict'], 'pass')

    def test_local_detail_vetoes_rejection(self):
        focal_patch = self.blurred.copy()
        focal_patch[64:128, 64:128] = self.target[64:128, 64:128]
        for threshold in (160, 200, 230):
            self.assertEqual(assess_photo(focal_patch, [], threshold)['verdict'], 'review')
            self.assertEqual(assess_photo(self.blurred, [], threshold)['verdict'], 'reject')
            self.assertEqual(assess_photo(self.blurred, [face(5)], threshold)['verdict'], 'reject')

    def test_tiny_region_can_protect_detail_without_eye_inference(self):
        patch = self.blurred.copy()
        patch[50:66, 18:46] = self.target[50:66, 18:46]
        result = assess_photo(patch, [], 200, [(18, 50, 46, 66)])
        self.assertEqual(result['verdict'], 'review')
        self.assertFalse(result['faces'])

    def test_large_previews_distinguish_resolved_edges_from_broad_blur(self):
        y, x = np.indices((800, 1280))
        target = np.where((x // 32 + y // 32) % 2, 65, 190).astype(np.uint8)
        resolved = cv2.GaussianBlur(target, (0, 0), 1)
        uncertain = cv2.GaussianBlur(target, (0, 0), 1.6)
        diffuse = cv2.GaussianBlur(target, (0, 0), 5)
        self.assertLess(cv2.Laplacian(uncertain, cv2.CV_64F).var(), 70)
        for image, expected in [(resolved, 'keep'), (uncertain, 'review'), (diffuse, 'reject')]:
            for view in (image, image.T):
                result = assess_photo(view, [], 200)
                self.assertEqual(result['verdict'], expected)
                self.assertEqual(result['needs_review'], expected == 'review')
        self.assertIn('缩小', assess_photo(resolved, [], 200)['reason'])
        self.assertEqual(assess_photo(resolved, [], 200)['focus']['method'], 'half_scale')
        self.assertEqual(assess_photo(resolved, [face(10)], 200)['verdict'], 'reject')
        self.assertEqual(assess_photo(resolved, [face(120)], 200)['verdict'], 'review')
        self.assertEqual(assess_photo(uncertain, [face(120)], 200)['verdict'], 'review')
        self.assertEqual(assess_photo(diffuse, [face(10)], 200)['verdict'], 'reject')
        result = assess_photo(resolved, [], 200)
        apply_exposure_review(result, assess_exposure(np.zeros_like(resolved)))
        self.assertEqual(result['verdict'], 'review')

    def test_single_detailed_corner_cannot_promote_a_soft_scene(self):
        y, x = np.indices((800, 1280))
        target = np.where((x // 16 + y // 16) % 2, 65, 190).astype(np.uint8)
        scene = cv2.GaussianBlur(target, (0, 0), 6)
        scene[8:92, 8:152] = target[8:92, 8:152]
        self.assertEqual(assess_photo(scene, [], 200)['verdict'], 'review')

    def test_flat_and_small_previews_are_inconclusive(self):
        for image in (np.full_like(self.target, 100), self.blurred[:32, :32], self.blurred[:1, :1]):
            self.assertEqual(assess_photo(image, [], 200)['verdict'], 'review')

    def test_low_contrast_sharp_edges_are_protected(self):
        dark = self.target // 6
        self.assertLess(cv2.Laplacian(dark, cv2.CV_64F).var(), 70)
        self.assertEqual(assess_photo(dark, [], 200)['verdict'], 'review')

    def test_exposure_still_overrides_a_focus_pass(self):
        for gray in (self.target // 2, self.target // 2 + 140):
            result = assess_photo(gray, [], 200)
            self.assertEqual(result['verdict'], 'keep')
            apply_exposure_review(result, assess_exposure(gray))
            self.assertEqual(result['verdict'], 'review')
            self.assertEqual(result['focus']['verdict'], 'pass')

    def test_exposure_notice_requires_real_tonal_structure(self):
        gradient = np.tile(np.linspace(0, 80, 512, dtype=np.uint8), (512, 1))
        for gray, status in [(gradient + 20, 'underexposed'), (gradient + 160, 'overexposed')]:
            exposure = assess_exposure(gray)
            self.assertEqual(exposure['status'], status)
            self.assertEqual(exposure['severity'], 'notice')
            self.assertFalse(exposure['needs_review'])
            for state, expected in [('open', 'keep'), ('uncertain', 'keep'), ('closed', 'review')]:
                result = apply_exposure_review(assess_photo(gray, [face(300, state)], 200), exposure)
                self.assertEqual(result['verdict'], expected)
                if expected == 'keep':
                    self.assertIn('曝光提示', result['reason'])
            self.assertEqual(apply_exposure_review(assess_photo(gray, [face(120)], 200), exposure)['verdict'], 'review')

    def test_noise_and_severe_exposure_are_not_advisories(self):
        noise = np.random.default_rng(0).integers(10, 91, self.target.shape, dtype=np.uint8)
        for gray in (noise, self.target // 5, self.target // 10 + 236,
                     np.zeros_like(self.target), np.full_like(self.target, 255)):
            exposure = assess_exposure(gray)
            self.assertTrue(exposure['needs_review'])
            self.assertEqual(exposure['severity'], 'review')
            if gray is noise:
                result = apply_exposure_review(assess_photo(gray, [], 200), exposure)
                self.assertEqual(result['verdict'], 'review')

    def test_clipped_subject_overrides_a_normal_scene(self):
        for value, status in [(0, 'underexposed'), (255, 'overexposed')]:
            gray = self.target.copy()
            gray[32:96, 32:96] = value
            self.assertEqual(assess_exposure(gray)['severity'], 'normal')
            faces = [dict(face(300), bbox=(160, 160, 288, 288)),
                     dict(face(400), bbox=(0, 0, 128, 128))]
            exposure = assess_exposure(gray, faces)
            self.assertEqual(exposure['status'], status)
            self.assertEqual(exposure['severity'], 'review')
            result = apply_exposure_review(assess_photo(gray, faces, 200), exposure)
            self.assertEqual(result['verdict'], 'review')
            gray[128:384, 128:384] = value
            self.assertTrue(assess_exposure(gray)['needs_review'])

    def test_backlight_and_widespread_clipping_differ(self):
        gray = np.tile(np.linspace(50, 190, 512, dtype=np.uint8), (512, 1))
        gray[:140] = 255
        self.assertEqual(assess_exposure(gray)['severity'], 'notice')
        gray[:280] = 255
        self.assertEqual(assess_exposure(gray)['severity'], 'review')

    def test_low_light_second_pass_needs_edges_across_multiple_regions(self):
        stripes = np.where(np.arange(512) % 16 < 8, 35, 55).astype(np.uint8)
        gray = np.tile(stripes, (512, 1))
        self.assertEqual(assess_photo(gray, [], 200)['verdict'], 'review')
        self.assertEqual(assess_photo(gray, [], 200, low_light=True)['verdict'], 'keep')
        blurred = cv2.GaussianBlur(gray, (0, 0), 2)
        self.assertNotEqual(assess_photo(blurred, [], 200, low_light=True)['verdict'], 'keep')

    def test_low_light_check_cannot_add_rejections_or_bypass_portrait_focus(self):
        for gray in (self.target, self.blurred, self.target // 5, self.blurred // 2):
            before = assess_photo(gray, [], 200)
            after = assess_photo(gray, [], 200, low_light=True)
            self.assertEqual(before['verdict'] == 'reject', after['verdict'] == 'reject')
            self.assertEqual(assess_photo(gray, [face(120)], 200, low_light=True)['verdict'], 'review')

    def test_face_descriptor_and_scene_signature_distinguish_subjects_and_scenes(self):
        # Construct two visually distinct synthetic faces and a brightness-shifted variant of face A
        face_a = np.full((96, 96, 3), (120, 150, 210), dtype=np.uint8)
        face_a[0:24, :] = (25, 30, 35)       # dark hair top
        face_a[32:44, 18:36] = (40, 40, 40)  # left eye
        face_a[32:44, 60:78] = (40, 40, 40)  # right eye
        face_a[68:78, 32:64] = (70, 80, 190) # mouth

        face_a_bright = np.clip(face_a.astype(np.int32) + 28, 0, 255).astype(np.uint8)

        face_b = np.full((96, 96, 3), (170, 185, 195), dtype=np.uint8)
        face_b[0:20, :] = (160, 200, 220)    # bright blonde/white hair
        face_b[48:88, 12:84] = (50, 55, 60)  # dark beard lower half

        desc_a = compute_face_descriptor(face_a, (0, 0, 96, 96))
        desc_a2 = compute_face_descriptor(face_a_bright, (0, 0, 96, 96))
        desc_b = compute_face_descriptor(face_b, (0, 0, 96, 96))
        self.assertEqual(len(desc_a), 48)
        self.assertAlmostEqual(float(np.linalg.norm(desc_a)), 1.0, places=2)
        sim_same = float(np.dot(desc_a, desc_a2))
        sim_diff = float(np.dot(desc_a, desc_b))
        self.assertGreater(sim_same, 0.90)
        self.assertGreater(sim_same - sim_diff, 0.25)

        # Scene signatures: outdoor lawn vs warm indoor hall
        outdoor = np.zeros((120, 160, 3), dtype=np.uint8)
        outdoor[:40, :] = (230, 180, 120)    # blue sky (BGR)
        outdoor[40:, :] = (50, 175, 65)      # green grass
        outdoor_2 = np.clip(outdoor.astype(np.int32) + 12, 0, 255).astype(np.uint8)

        indoor = np.zeros((120, 160, 3), dtype=np.uint8)
        indoor[:60, :] = (30, 45, 80)        # dim warm ceiling
        indoor[60:, :] = (50, 120, 210)      # warm amber banquet floor

        sig_o1 = compute_scene_signature(outdoor)
        sig_o2 = compute_scene_signature(outdoor_2)
        sig_in = compute_scene_signature(indoor)
        self.assertEqual(len(sig_o1), 24)
        self.assertAlmostEqual(float(np.linalg.norm(sig_o1)), 1.0, places=2)
        self.assertGreater(float(np.dot(sig_o1, sig_o2)), 0.95)
        self.assertLess(float(np.dot(sig_o1, sig_in)), 0.55)

        # process_image includes both scene_signature and face descriptor
        res = self.analyze_boxes([dict(bounds=(20, 20, 84, 84), confidence=0.9)], width=512)
        self.assertEqual(len(res['scene_signature']), 24)
        self.assertEqual(len(res['faces'][0]['descriptor']), 48)
        self.assertEqual(res['faces'][0]['descriptor_model'], 'lab48')

    def test_sface_onnx_model_extracts_128d_unit_embeddings(self):
        pipeline = OnnxVisionPipeline()
        self.assertTrue(pipeline.ready, pipeline.reason)
        self.assertIsNotNone(pipeline.face_recognizer)
        img = np.full((160, 160, 3), (125, 155, 205), dtype=np.uint8)
        img[20:140, 30:130] = (140, 165, 215)
        vec, model_name = pipeline.extract_face_descriptor(img, {'bounds': (30, 20, 130, 140)})
        self.assertEqual(model_name, 'sface')
        self.assertEqual(len(vec), 128)
        self.assertAlmostEqual(float(np.linalg.norm(vec)), 1.0, places=2)
