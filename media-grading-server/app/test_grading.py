import unittest
import numpy as np
from app.grading import compare_pose_sequences, dtw_distance, normalize_joints
def sample_skeleton(frames: int) -> np.ndarray:
    base = np.zeros((22, 3), dtype=np.float32)
    base[1] = (-0.2, 0.0, 0.0)
    base[2] = (0.2, 0.0, 0.0)
    base[16] = (-0.25, 0.5, 0.0)
    base[17] = (0.25, 0.5, 0.0)
    base[3] = (0.0, 0.2, 0.0)
    base[4] = (-0.2, -0.5, 0.0)
    base[5] = (0.2, -0.5, 0.0)
    base[18] = (-0.4, 0.4, 0.0)
    base[19] = (0.4, 0.4, 0.0)
    sequence = np.repeat(base[None, :, :], frames, axis=0)
    sequence[:, :, 2] = np.linspace(0.0, 0.2, frames)[:, None]
    sequence[:, :, 1] += np.sin(np.linspace(0.0, 2.0, frames))[:, None] * 0.05
    return sequence
class PoseGradingTests(unittest.TestCase):
    def test_normalization_removes_translation_and_scale(self) -> None:
        reference = sample_skeleton(20)
        transformed = reference * 2.5 + np.array([3.0, -4.0, 7.0], dtype=np.float32)
        np.testing.assert_allclose(
            normalize_joints(reference),
            normalize_joints(transformed),
            atol=1e-5,
        )
    def test_dtw_aligns_different_video_paces(self) -> None:
        sequence = sample_skeleton(30)
        slower = sequence[np.linspace(0, len(sequence) - 1, num=45, dtype=np.int64)]
        self.assertLess(dtw_distance(sequence, slower), 1e-5)
    def test_identical_pose_sequences_receive_full_score(self) -> None:
        sequence = sample_skeleton(20)
        result = compare_pose_sequences(sequence, sequence.copy(), score_scale=0.35)
        self.assertEqual(result["score"], 100.0)
        self.assertEqual(result["raw_distance"], 0.0)
        self.assertEqual(result["model"], "GVHMR")
    def test_invalid_skeleton_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            normalize_joints(np.zeros((1, 5, 2), dtype=np.float32))
if __name__ == "__main__":
    unittest.main()