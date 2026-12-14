# Local GPU Media/Grading Server
FastAPI service implementing the media and grading contract used by NestJS:
- `POST /v1/videos/upload`
- `GET /v1/videos/{video_id}/download` (supports byte ranges)
- `POST /v1/pose-grade/jobs`
- `GET /v1/jobs/{job_id}`
Grading runs GVHMR on the local NVIDIA GPU for each reference/submission clip, extracts 3D joints, normalizes root position, body yaw and torso scale, then compares the pose sequences with band-constrained Dynamic Time Warping. Jobs are serialized so a single local GPU is not overloaded. This is a technical similarity score; calibrate `POSE_SCORE_SCALE` against instructor-reviewed examples before using it as a course grade.
The service does **not** create placeholder scores. If CUDA, the GVHMR checkout, or required model files are missing, the job is marked `failed` with a diagnostic.
## 1. Prepare GVHMR and CUDA
GVHMR requires its own Python 3.10 environment and the CUDA/PyTorch versions supported by the upstream project. Follow the upstream [installation guide](https://github.com/zju3dv/GVHMR/blob/main/docs/INSTALL.md) and obtain the checkpoint and SMPL/SMPL-X assets through their official sources. The service does not download or redistribute those weights.
```bash
git clone https://github.com/zju3dv/GVHMR /opt/GVHMR
cd /opt/GVHMR
conda create -y -n gvhmr python=3.10
conda activate gvhmr
pip install -r requirements.txt
pip install -e .
nvidia-smi
```
Download and place the GVHMR checkpoint at:
```text
/opt/GVHMR/inputs/checkpoints/gvhmr/gvhmr_siga24_release.ckpt
```
Install the SMPL/SMPL-X body assets as required by the upstream installation guide. GVHMR and its third-party assets have separate licensing terms; review them before use or redistribution. Educational use of GVHMR is permitted under its current license, but SMPL-family assets have their own terms.
## 2. Install and configure this service
Use Python 3.10+ for the API service:
```bash
cd beta/media-grading-server
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```
Edit `.env` to set the actual GVHMR checkout, its CUDA environment's Python executable, checkpoint path, and a private API key:
```dotenv
MEDIA_API_KEY=change-this-to-a-long-random-value
MEDIA_API_SUBJECT=local-development
MEDIA_DATA_DIR=./data
MAX_UPLOAD_SIZE_MB=500
GVHMR_REPO=/opt/GVHMR
GVHMR_PYTHON=/opt/conda/envs/gvhmr/bin/python
GVHMR_CHECKPOINT=/opt/GVHMR/inputs/checkpoints/gvhmr/gvhmr_siga24_release.ckpt
GVHMR_STATIC_CAMERA=true
GVHMR_TIMEOUT_SECONDS=1800
POSE_SCORE_SCALE=0.35
```
Run the API on loopback by default:
```bash
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Check `http://127.0.0.1:8000/health`; `model_configured` is true when the configured interpreter, checkout and checkpoint exist. The first grading job additionally verifies CUDA and the model assets from inside GVHMR.
If NestJS runs in Docker and the GPU server runs on the host, configure `MEDIA_BASE_URL` in the NestJS `.env` to an address reachable from the container (for example `http://host.docker.internal:8000` where supported). If the API must bind to a LAN interface, firewall it to trusted machines and keep the API key private. Do not expose this service directly to the public internet.
## 3. Test the service contract
Every `/v1` request requires:
```text
X-WHAM-Subject: <MEDIA_API_SUBJECT>
X-WHAM-Api-Key: <MEDIA_API_KEY>
```
Upload each video and save the returned IDs:
```bash
curl -X POST http://127.0.0.1:8000/v1/videos/upload \
  -H 'X-WHAM-Subject: local-development' \
  -H 'X-WHAM-Api-Key: change-this-to-a-long-random-value' \
  -F 'file=@reference.mp4'
```
Create a job with the two IDs:
```bash
curl -X POST http://127.0.0.1:8000/v1/pose-grade/jobs \
  -H 'Content-Type: application/json' \
  -H 'X-WHAM-Subject: local-development' \
  -H 'X-WHAM-Api-Key: change-this-to-a-long-random-value' \
  -d '{"source_video_id_a":"<reference-id>","source_video_id_b":"<submission-id>"}'
```
Poll `GET /v1/jobs/<job-id>` until `success` or `failed`. A successful result contains numeric `score` and `raw_distance`, as expected by NestJS. The backend currently submits left and right camera clips as separate jobs, so this service compares matching views independently; it does not fuse camera views or require camera calibration.
Run CPU-only unit tests for normalization, DTW alignment, and score output:
```bash
python -m unittest discover -s tests -v
```
These tests do not validate inference quality. Run end-to-end jobs with licensed model assets and representative reference/submission clips on the target GPU before using scores with students.