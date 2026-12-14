from __future__ import annotations
import math
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Any
import numpy as np
class GradingConfigurationError(RuntimeError):
    pass
def normalize_joints(joints: np.ndarray) -> np.ndarray:
    """Root-center, yaw-align, and scale a GVHMR 3D skeleton sequence."""
    sequence = np.asarray(joints, dtype=np.float32)
    if sequence.ndim != 3 or sequence.shape[1] < 18 or sequence.shape[2] != 3:
        raise ValueError("GVHMR output must have shape (frames, at least 18 joints, 3)")
    if sequence.shape[0] < 2 or not np.isfinite(sequence).all():
        raise ValueError("GVHMR returned too few frames or non-finite joints")
    hips_lr = sequence[:, 2] - sequence[:, 1]
    shoulders_lr = sequence[:, 17] - sequence[:, 16]
    lateral = np.median((hips_lr + shoulders_lr) * 0.5, axis=0)
    lateral[1] = 0
    lateral_norm = float(np.linalg.norm(lateral))
    if lateral_norm < 1e-6:
        raise ValueError("Could not determine body orientation from hip/shoulder joints")
    x_axis = lateral / lateral_norm
    y_axis = np.array([0.0, 1.0, 0.0], dtype=np.float32)
    z_axis = np.cross(x_axis, y_axis)
    z_norm = float(np.linalg.norm(z_axis))
    if z_norm < 1e-6:
        raise ValueError("Could not construct a stable body coordinate frame")
    z_axis /= z_norm
    basis = np.stack((x_axis, y_axis, z_axis), axis=1)
    pelvis_centered = sequence - sequence[:, :1]
    aligned = pelvis_centered @ basis
    hip_center = (sequence[:, 1] + sequence[:, 2]) * 0.5
    shoulder_center = (sequence[:, 16] + sequence[:, 17]) * 0.5
    torso_scale = float(np.median(np.linalg.norm(shoulder_center - hip_center, axis=1)))
    if not math.isfinite(torso_scale) or torso_scale < 1e-6:
        raise ValueError("Could not determine a valid torso scale")
    return aligned / torso_scale
def resample_sequence(sequence: np.ndarray, max_frames: int = 480) -> np.ndarray:
    if len(sequence) <= max_frames:
        return sequence
    indices = np.linspace(0, len(sequence) - 1, num=max_frames, dtype=np.int64)
    return sequence[indices]
def dtw_distance(reference: np.ndarray, submission: np.ndarray) -> float:
    """Compute band-constrained DTW with per-joint 3D Euclidean frame costs."""
    a = np.asarray(reference, dtype=np.float32)
    b = np.asarray(submission, dtype=np.float32)
    if a.ndim != 3 or b.ndim != 3 or a.shape[1:] != b.shape[1:]:
        raise ValueError("Pose sequences must share shape (frames, joints, 3)")
    if not len(a) or not len(b):
        raise ValueError("Pose sequences cannot be empty")
    n, m = len(a), len(b)
    band = max(abs(n - m), int(math.ceil(max(n, m) * 0.15)), 1)
    previous_cost = np.full(m + 1, np.inf, dtype=np.float64)
    previous_length = np.zeros(m + 1, dtype=np.int64)
    previous_cost[0] = 0.0
    a_norm = np.sum(a * a, axis=2)
    b_norm = np.sum(b * b, axis=2)
    local_costs = np.zeros((n, m), dtype=np.float32)
    for joint in range(a.shape[1]):
        dot = a[:, joint] @ b[:, joint].T
        squared = np.maximum(
            a_norm[:, joint, None] + b_norm[None, :, joint] - 2.0 * dot,
            0.0,
        )
        local_costs += np.sqrt(squared)
    local_costs /= a.shape[1]
    for i in range(n):
        current_cost = np.full(m + 1, np.inf, dtype=np.float64)
        current_length = np.zeros(m + 1, dtype=np.int64)
        start = max(0, i - band)
        stop = min(m, i + band + 1)
        for j in range(start, stop):
            candidates = (previous_cost[j], previous_cost[j + 1], current_cost[j])
            best = int(np.argmin(candidates))
            if best == 0:
                prior_cost, prior_length = previous_cost[j], previous_length[j]
            elif best == 1:
                prior_cost, prior_length = previous_cost[j + 1], previous_length[j + 1]
            else:
                prior_cost, prior_length = current_cost[j], current_length[j]
            current_cost[j + 1] = prior_cost + float(local_costs[i, j])
            current_length[j + 1] = prior_length + 1
        previous_cost, previous_length = current_cost, current_length
    path_length = int(previous_length[m])
    if path_length == 0 or not math.isfinite(float(previous_cost[m])):
        raise ValueError("Could not align the pose sequences")
    return float(previous_cost[m] / path_length)
def compare_pose_sequences(
    reference_joints: np.ndarray,
    submission_joints: np.ndarray,
    score_scale: float,
) -> dict[str, Any]:
    if not math.isfinite(score_scale) or score_scale <= 0:
        raise ValueError("POSE_SCORE_SCALE must be a positive finite number")
    reference = resample_sequence(normalize_joints(reference_joints))
    submission = resample_sequence(normalize_joints(submission_joints))
    distance = dtw_distance(reference, submission)
    score = 100.0 * math.exp(-distance / score_scale)
    return {
        "score": round(max(0.0, min(100.0, score)), 2),
        "raw_distance": round(distance, 6),
        "reference_frames": int(len(reference)),
        "submission_frames": int(len(submission)),
        "model": "GVHMR",
    }
def _gvhmr_config() -> tuple[Path, Path, Path, bool, int]:
    repo = Path(os.getenv("GVHMR_REPO", "")).expanduser().resolve()
    python = Path(os.getenv("GVHMR_PYTHON", "")).expanduser().resolve()
    checkpoint = Path(os.getenv("GVHMR_CHECKPOINT", "")).expanduser().resolve()
    if not repo.is_dir():
        raise GradingConfigurationError("Set GVHMR_REPO to the installed GVHMR checkout")
    if not python.is_file():
        raise GradingConfigurationError("Set GVHMR_PYTHON to the Python executable in the GVHMR CUDA environment")
    if not checkpoint.is_file():
        raise GradingConfigurationError("GVHMR_CHECKPOINT does not exist; download the licensed pretrained checkpoint")
    static_camera = os.getenv("GVHMR_STATIC_CAMERA", "true").strip().lower() in {"1", "true", "yes", "on"}
    timeout = int(os.getenv("GVHMR_TIMEOUT_SECONDS", "1800"))
    if timeout <= 0:
        raise GradingConfigurationError("GVHMR_TIMEOUT_SECONDS must be greater than zero")
    return repo, python, checkpoint, static_camera, timeout
def infer_3d_joints(video_path: str | Path, workspace: Path) -> np.ndarray:
    repo, python, checkpoint, static_camera, timeout = _gvhmr_config()
    runner = Path(__file__).with_name("gvhmr_runner.py")
    workspace.mkdir(parents=True, exist_ok=True)
    output_path = workspace / "joints.npz"
    command = [
        str(python),
        str(runner),
        "--gvhmr-repo",
        str(repo),
        "--video",
        str(Path(video_path).resolve()),
        "--checkpoint",
        str(checkpoint),
        "--output-root",
        str(workspace / "gvhmr-output"),
        "--output-pose",
        str(output_path),
        "--static-camera",
        "true" if static_camera else "false",
    ]
    try:
        result = subprocess.run(
            command,
            cwd=repo,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(f"GVHMR inference exceeded {timeout} seconds") from error
    if result.returncode != 0:
        detail = (result.stderr or result.stdout)[-2000:].strip()
        raise RuntimeError(f"GVHMR inference failed: {detail or 'unknown error'}")
    if not output_path.is_file():
        raise RuntimeError("GVHMR completed without writing its 3D pose output")
    with np.load(output_path, allow_pickle=False) as data:
        return np.asarray(data["joints"], dtype=np.float32)
def grade_pair(reference_video_path: str, student_video_path: str) -> dict[str, Any]:
    for video_path in (reference_video_path, student_video_path):
        if not Path(video_path).is_file():
            raise FileNotFoundError(f"Video not found: {video_path}")
    data_dir = Path(os.getenv("MEDIA_DATA_DIR", "./data")).resolve()
    work_root = Path(os.getenv("MEDIA_WORK_DIR", str(data_dir / "work"))).resolve()    work_root.mkdir(parents=True, exist_ok=True)
    scale = float(os.getenv("POSE_SCORE_SCALE", "0.35"))
    with tempfile.TemporaryDirectory(prefix="pose-grade-", dir=work_root) as directory:
        workspace = Path(directory)
        reference_joints = infer_3d_joints(reference_video_path, workspace / "reference")
        submission_joints = infer_3d_joints(student_video_path, workspace / "submission")
        return compare_pose_sequences(reference_joints, submission_joints, scale)