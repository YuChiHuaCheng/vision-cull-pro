import unittest

import cv2
import numpy as np

from analyzer import assess_exposure, apply_exposure_review, assess_photo, combine_eye_evidence, usable_face


def face(focus, state='open', area=0.1):
    return {'laplacian': focus, 'eye_state': state, 'area_ratio': area}


class CullingTests(unittest.TestCase):
    def setUp(self):
        # Strong edges at a known scale and a defocused version of the same target.
        x = np.arange(512)
        self.target = np.tile(np.where(x % 64 < 32, 65, 190).astype(np.uint8), (512, 1))
        self.blurred = cv2.GaussianBlur(self.target, (0, 0), 5)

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
        for state in ('closed', 'uncertain'):
            result = assess_photo(self.target, [face(500, state)], 200)
            self.assertEqual(result['verdict'], 'review')
            self.assertTrue(result['needs_review'])
            self.assertFalse(result['keep'])
            self.assertEqual(result['focus']['verdict'], 'pass')

    def test_background_detail_cannot_mask_a_soft_subject(self):
        for faces in ([face(30)], [face(30), face(600, area=0.01)], [face(600), face(30)]):
            result = assess_photo(self.target, faces, 200)
            self.assertEqual(result['verdict'], 'review')
            self.assertEqual(result['sharpness_score'], 30)
            self.assertEqual(result['focus']['verdict'], 'review')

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
        self.assertEqual(assess_photo(resolved, [face(10)], 200)['verdict'], 'review')
        self.assertEqual(assess_photo(uncertain, [face(10)], 200)['verdict'], 'review')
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
            for state, expected in [('open', 'keep'), ('uncertain', 'review'), ('closed', 'review')]:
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
