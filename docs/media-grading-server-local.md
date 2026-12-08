# Tạo Media/Grading Server chạy local

Tài liệu này mô tả cách dựng một service local tương thích với backend trong repository `shirosama1111/beta`. Backend NestJS không tự lưu video hoặc chạy mô hình AI: nó gọi các API Media/Grading bên ngoài. Tài liệu này là hợp đồng và kế hoạch triển khai; để chấm AI thật cần có model, weights và code xử lý pose phù hợp. Server giả bên dưới chỉ dùng để kiểm tra tích hợp, không tạo điểm AI có ý nghĩa.

## 1. Kiến trúc cần tạo

Tạo một service riêng, ví dụ bằng Python + FastAPI, chạy tại `http://localhost:8000`, gồm hai phần:

1. **Media API**: nhận video upload, lưu file local, trả ID; cho phép tải video theo ID.
2. **Grading API**: nhận hai video ID (video mẫu của GV và video nộp của HV), chạy inference, lưu job/result và cho backend kiểm tra trạng thái.

Luồng tích hợp hiện tại:

```text
Frontend -> NestJS add_post
             -> Media API upload video trái/phải
             -> lưu URL có video ID vào PostgreSQL
             -> gọi Grading API cho cặp video GV/HV (trái), rồi cặp (phải)
             -> polling trạng thái từng job
             -> ghi điểm trung bình vào comment
```

Backend trích ID từ URL dạng `/videos/{id}/...`. Hãy trả ID đơn giản, không chứa dấu `/`.

## 2. API contract bắt buộc

Các route và field dưới đây lấy từ `src/posts/media.service.ts` và `src/posts/posts.service.ts`.

### Upload video

`POST /v1/videos/upload`, `multipart/form-data`, field tên `file`.

Headers:

```http
X-WHAM-Subject: <subject>
X-WHAM-Api-Key: <api-key>
```

Response thành công cần có một trong hai field:

```json
{"video_id":"<id>"}
```

hoặc:

```json
{"id":"<id>"}
```

Backend lưu URL proxy dạng `http://localhost:3000/it4788/videos/<id>/stream`.

### Download video

`GET /v1/videos/{video_id}/download`, cùng hai header xác thực trên. Response phải trả bytes của video. Backend có thể gửi header `Range`; hỗ trợ `206 Partial Content` và `Content-Range` là nên làm để stream video hiệu quả. Bản local đơn giản có thể trả toàn bộ file với HTTP 200 nếu kích thước test nhỏ.

### Tạo grading job

`POST /v1/pose-grade/jobs`, JSON body:

```json
{
  "source_video_id_a": "<video-mau-cua-giao-vien>",
  "source_video_id_b": "<video-nop-cua-hoc-vien>"
}
```

Kèm `X-WHAM-Subject`, `X-WHAM-Api-Key`. Response:

```json
{"job_id":"<job-id>","status":"queued"}
```

Backend tiếp tục gọi API trạng thái job, nên cần trả `job_id`.

### Lấy trạng thái job

`GET /v1/jobs/{job_id}`, cùng hai header xác thực.

Đang xử lý:

```json
{"status":"running"}
```

Hoàn tất:

```json
{
  "status":"success",
  "job_output":{"score":85,"raw_distance":0.12}
}
```

Thất bại:

```json
{
  "status":"failed",
  "error_summary":"Mô tả lỗi để debug"
}
```

`score` và `raw_distance` phải là số. Backend tính điểm trung bình của hai job (trái/phải). Backend hiện đợi 3 giây trước mỗi lần kiểm tra và chỉ thử tối đa 3 lần, tức chỉ polling khoảng 9 giây. Vì vậy hãy hoàn thành job nhanh hơn khoảng thời gian này, hoặc tăng thời gian/số lần polling trong `src/posts/posts.service.ts` cho model chạy lâu.

## 3. Tạo server local theo từng bước

### Bước 1: tạo project Python

Ví dụ dùng Python 3.11+ và virtual environment:

```bash
mkdir local-media-grading
cd local-media-grading
python -m venv .venv
```

Kích hoạt môi trường:

```bash
# macOS/Linux
source .venv/bin/activate

# Windows PowerShell
.venv\\Scripts\\Activate.ps1
```

Cài framework và thư viện xử lý multipart:

```bash
pip install fastapi uvicorn python-multipart
```

### Bước 2: xây Media API

- Tạo thư mục lưu video, ví dụ `./data/videos`.
- Dùng UUID làm video ID; không dùng tên file do client gửi làm đường dẫn lưu trực tiếp.
- Khi upload, ghi bytes vào ổ đĩa và trả `{ "video_id": "..." }`.
- Khi download, chỉ đọc ID đã lưu, trả đúng content type.
- Kiểm tra API key/subject ở middleware hoặc dependency. Không để key thật trong source code.
- Giới hạn kích thước file và loại file; chỉ bind service local vào `127.0.0.1` nếu không cần truy cập từ máy khác.

### Bước 3: tạo Grading API

- `POST /v1/pose-grade/jobs`: xác thực hai ID tồn tại, tạo job ID, đưa công việc vào background queue, trả ngay `job_id`.
- Worker đọc hai video từ kho media, giải mã frame, chạy model pose và tính điểm/khoảng cách.
- Lưu trạng thái job `queued` → `running` → `success` hoặc `failed`.
- `GET /v1/jobs/{job_id}` trả đúng các JSON ví dụ ở phần API contract.
- Xử lý lỗi model/codec/memory rõ ràng trong log và `error_summary`; không trả điểm giả như điểm AI thật.

Để kiểm tra riêng kết nối trước khi có model, có thể tạm thời cho worker trả `{score: 0, raw_distance: 0}` và ghi rõ đây là **stub/mock**. Không dùng kết quả đó để đánh giá người dùng. Stub chỉ xác nhận request, upload, download và polling hoạt động.

### Bước 4: tích hợp model AI thật

Model phải có hàm/adapter tương đương:

```python
def grade(reference_video_path: str, student_video_path: str) -> dict:
    # TODO: giải mã video, chạy pose estimation, đồng bộ/so khớp động tác,
    # chuẩn hóa khoảng cách, chuyển khoảng cách thành score theo rubric.
    return {"score": score, "raw_distance": distance}
```

Cần xác định rõ: loại động tác hỗ trợ, FPS/kích thước đầu vào, model weights, cách đồng bộ hai video, công thức điểm, ngưỡng lỗi và quyền sử dụng model. Repository backend không chứa các thành phần này, do đó không thể suy ra thuật toán hoặc tạo AI grading thật chỉ từ cấu hình API.

## 4. Cấu hình NestJS để gọi server local

Trong `.env` tại thư mục backend:

```dotenv
MEDIA_BASE_URL=http://localhost:8000
MEDIA_API_KEY=local-dev-key
MEDIA_API_SUBJECT=local-dev
SERVER_URL=http://localhost:3000
```

Khởi động Media/Grading Server trước, ví dụ:

```bash
uvicorn app:app --host 127.0.0.1 --port 8000 --reload
```

Sau đó khởi động backend:

```bash
npm run start:dev
```

Nếu backend chạy trong Docker còn Media Server chạy trực tiếp trên host, `localhost:8000` bên trong container sẽ trỏ về container backend, không phải host. Trên Docker Desktop có thể thử `http://host.docker.internal:8000`; trên Linux cần cấu hình host gateway/network phù hợp. Kiểm tra kết nối từ đúng môi trường backend đang chạy.

## 5. Kiểm tra tuần tự

1. Kiểm tra service khởi động: `curl http://localhost:8000/docs` (FastAPI mặc định có OpenAPI UI).
2. Upload một video nhỏ bằng đúng field `file`, xác nhận response có `video_id` hoặc `id`.
3. Gọi `GET /v1/videos/{id}/download`, xác nhận file trả về hợp lệ.
4. Gọi `POST /v1/pose-grade/jobs` với hai ID đã upload.
5. Poll `GET /v1/jobs/{job_id}` tới `success` hoặc `failed`.
6. Thử luồng `add_post` từ backend với cả hai video. Với HV, cần `exercise_id` và `course_id` hợp lệ; hai video GV dùng làm bài mẫu cũng phải được upload và có thể tải bởi grading worker.
7. Gọi `get_comment` để đọc kết quả; backend chạy grading nền.

Ví dụ test upload (thay key/subject theo `.env`):

```bash
curl -X POST http://localhost:8000/v1/videos/upload \\
  -H 'X-WHAM-Subject: local-dev' \\
  -H 'X-WHAM-Api-Key: local-dev-key' \\
  -F 'file=@sample.mp4'
```

## 6. An toàn và giới hạn local

- Chỉ dùng video có quyền sử dụng; đây là dữ liệu cá nhân/sinh trắc học nhạy cảm.
- Không expose server không xác thực ra mạng công cộng. Dùng key riêng cho local, không tái sử dụng credential production.
- Không lưu file vô hạn: thêm giới hạn dung lượng, dọn file/job cũ và tránh ghi dữ liệu nhạy cảm vào log.
- Thực hiện kiểm tra định dạng và giới hạn upload; không tin tên file hoặc MIME type do client cung cấp.
- Thêm hàng đợi/giới hạn concurrency nếu inference dùng GPU hoặc RAM lớn.
- Backend hiện chỉ chờ tối đa khoảng 9 giây cho mỗi job; model lâu hơn có thể bị backend đánh dấu thất bại dù job vẫn chạy. Cần tăng polling hoặc chuyển sang callback/queue có thời gian chờ phù hợp.

## Tóm tắt

Không có Media/Grading Server thì không thể upload video theo luồng hiện tại hoặc lấy điểm AI thật. Cần tự triển khai service theo API contract ở trên và tích hợp một model grading thực sự. Có thể làm server mock trước để kiểm thử tích hợp, nhưng mock chỉ xác nhận luồng API, không phải AI.
