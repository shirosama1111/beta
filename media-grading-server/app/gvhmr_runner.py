from __future__ import annotations
import argparse
import os
import shutil
import sys
from pathlib import Path
def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--gvhmr-repo", required=True)
    parser.add_argument("--video", required=True)
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--output-root", required=True)
    parser.add_argument("--output-pose", required=True)
    parser.add_argument("--static-camera", choices=("true", "false"), default="true")
    return parser.parse_args()
def main() -> None:
    args = parse_args()
    repo = Path(args.gvhmr_repo).resolve()
    source_video = Path(args.video).resolve()
    checkpoint = Path(args.checkpoint).resolve()
    output_root = Path(args.output_root).resolve()
    output_path = Path(args.output_pose).resolve()
    if not source_video.is_file() or not checkpoint.is_file():
        raise FileNotFoundError("The input video or GVHMR checkpoint does not exist")
    os.chdir(repo)
    sys.path.insert(0, str(repo))
    import hydra
    import numpy as np
    import torch
    from hydra import compose, initialize_config_module
    from hmr4d.configs import register_store_gvhmr
    from tools.demo.demo import load_data_dict, run_preprocess
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA is unavailable in the configured GVHMR Python environment")
    register_store_gvhmr()
    with initialize_config_module(version_base="1.3", config_module="hmr4d.configs"):
        cfg = compose(
            config_name="demo",
            overrides=[
                f"video_name={source_video.stem}",
                f"static_cam={args.static_camera}",
                "verbose=false",
                "use_dpvo=false",
                f"output_root={output_root}",
                f"ckpt_path={checkpoint}",
            ],
        )
    video_path = Path(cfg.video_path).resolve()
    video_path.parent.mkdir(parents=True, exist_ok=True)
    if not video_path.exists():
        shutil.copyfile(source_video, video_path)
    cfg.video_path = video_path
    run_preprocess(cfg)
    data = load_data_dict(cfg)
    model = hydra.utils.instantiate(cfg.model, _recursive_=False)
    model.load_pretrained_model(cfg.ckpt_path)
    model = model.eval().cuda()
    prediction = model.predict(data, static_cam=cfg.static_cam)
    parameters = {
        key: value.unsqueeze(0) if torch.is_tensor(value) and value.ndim > 0 else value
        for key, value in prediction["smpl_params_global"].items()
    }
    joints = model.pipeline.endecoder.fk_v2(**parameters)
    joints = joints.squeeze(0).detach().float().cpu().numpy()
    if joints.ndim != 3 or joints.shape[-1] != 3 or len(joints) < 2:
        raise RuntimeError(f"Unexpected GVHMR joint output shape: {joints.shape}")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(output_path, joints=joints)
if __name__ == "__main__":
    main()