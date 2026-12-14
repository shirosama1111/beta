import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from app import main
class MediaGradingApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        data_dir = Path(self.temporary.name)
        patchers = (
            patch.object(main, "DATA_DIR", data_dir),
            patch.object(main, "VIDEO_DIR", data_dir / "videos"),
            patch.object(main, "DATABASE_PATH", data_dir / "jobs.sqlite3"),
            patch.object(main, "WORK_DIR", data_dir / "work"),
            patch.object(main, "API_KEY", "test-api-key"),
            patch.object(main, "API_SUBJECT", "test-subject"),
        )
        self.patchers = list(patchers)
        for patcher in self.patchers:
            patcher.start()
        main.initialize_storage()
        self.client = TestClient(main.app)
        self.headers = {
            "X-WHAM-Api-Key": "test-api-key",
            "X-WHAM-Subject": "test-subject",
        }
    def tearDown(self) -> None:
        self.client.close()
        for patcher in reversed(self.patchers):
            patcher.stop()
        self.temporary.cleanup()
    def test_upload_and_range_download(self) -> None:
        uploaded = self.client.post(
            "/v1/videos/upload",
            headers=self.headers,
            files={"file": ("sample.mp4", b"0123456789", "video/mp4")},
        )
        self.assertEqual(uploaded.status_code, 200)
        video_id = uploaded.json()["video_id"]
        downloaded = self.client.get(
            f"/v1/videos/{video_id}/download",
            headers={**self.headers, "Range": "bytes=2-5"},
        )
        self.assertEqual(downloaded.status_code, 206)
        self.assertEqual(downloaded.content, b"2345")
        self.assertEqual(downloaded.headers["content-range"], "bytes 2-5/10")
    def test_job_returns_grading_contract(self) -> None:
        first = self.client.post(
            "/v1/videos/upload",
            headers=self.headers,
            files={"file": ("reference.mp4", b"reference", "video/mp4")},
        ).json()["video_id"]
        second = self.client.post(
            "/v1/videos/upload",
            headers=self.headers,
            files={"file": ("submission.mp4", b"submission", "video/mp4")},
        ).json()["video_id"]
        with patch.object(
            main,
            "grade_pair",
            return_value={"score": 87.5, "raw_distance": 0.047},
        ):
            created = self.client.post(
                "/v1/pose-grade/jobs",
                headers=self.headers,
                json={
                    "source_video_id_a": first,
                    "source_video_id_b": second,
                },
            )
        self.assertEqual(created.status_code, 200)
        job_id = created.json()["job_id"]
        status = self.client.get(f"/v1/jobs/{job_id}", headers=self.headers)
        self.assertEqual(status.status_code, 200)
        self.assertEqual(status.json()["status"], "success")
        self.assertEqual(status.json()["job_output"]["score"], 87.5)
    def test_upload_requires_private_credentials(self) -> None:
        response = self.client.post(
            "/v1/videos/upload",
            files={"file": ("sample.mp4", b"video", "video/mp4")},
        )
        self.assertEqual(response.status_code, 401)
if __name__ == "__main__":
    unittest.main()