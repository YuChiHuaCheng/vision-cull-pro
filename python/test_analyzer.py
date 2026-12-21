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
