# API chấm điểm trên client (PC)

Luồng theo user story 4: phần mềm/web trên PC của nhóm tải video, tạo pose, chấm DTW rồi gửi kết quả lên server.
Chế độ chấm được chọn bằng biến môi trường `GRADING_MODE`:

| Giá trị | Ý nghĩa |
|---|---|
| `client` (mặc định) | `add_post` của HV đặt `grading_status = PENDING` và gửi sự kiện socket `grading_task`. PC của nhóm chấm rồi gọi `submit_grading_result`. |
| `server` | Như phiên bản cũ: `media-grading-server` (GVHMR) chấm nền, dùng làm phương án dự phòng khi demo. |

Tất cả API đều là `POST /it4788/<tên>`, xác thực bằng `token` trong body, trả về `{code, message, data}` như các API khác.

## Luồng

1. **GV** đăng video chuẩn bằng `add_post`. Phần mềm PC của GV tạo pose3D rồi gọi `set_teacher_pose`.
2. **HV** nộp bài bằng `add_post` (1 hoặc 2 video, có `exercise_id` và `course_id`). Server đặt `PENDING` và gửi socket `grading_task {post_id, exercise_id}` cho HV.
3. PC của HV gọi `get_grading_tasks` (hoặc nhận socket) để lấy bài chờ chấm và link video.
4. PC gọi `get_teacher_pose` lấy pose3D của GV, tải video HV, chạy pose → DTW → HTML.
5. PC gọi `submit_grading_result` gửi điểm, nhận xét, file zip. Server tạo comment điểm của "Hệ thống", đặt `DONE` và gửi socket `grading_done`.
6. HV và GV xem điểm qua `get_comment`; tải lại file zip qua `get_grading_result`.

Nếu PC chấm lỗi, gọi `submit_grading_result` với `status=failed` để bài về trạng thái `FAILED` (vẫn xuất hiện trong `get_grading_tasks` để chấm lại). `regrade_post` đưa bài về `PENDING`.

## `get_grading_tasks` (HV)

Body JSON: `token`, `index` (offset, mặc định `0`), `count` (mặc định `20`, tối đa `50`).

```json
{ "code": "1000", "message": "OK", "data": {
  "total": "1",
  "tasks": [{
    "post_id": "…", "exercise_id": "…", "course_id": "…",
    "left_video": "http://…/stream", "right_video": "",
    "grading_status": "PENDING", "error": "", "created": "2026-06-01T00:00:00.000Z"
  }]
}}
```
Hết dữ liệu: mã `9994`.

## `get_teacher_pose` (GV chủ bài hoặc HV đã đăng ký khóa học, không bị chặn)

Body JSON: `token`, `id` (ID bài chuẩn của GV). Trả về `time_series_poses` (xem định dạng bên dưới), `left_video`, `right_video`, `updated`. Chưa có pose: mã `9994`. Không có quyền: mã `1009`.

## `set_teacher_pose` (GV chủ bài)

`multipart/form-data` hoặc JSON: `token`, `id`, và một trong hai:
- `time_series_poses`: chuỗi JSON.
- `pose_file`: file JSON (tối đa 50 MB), nên dùng khi dữ liệu lớn.

Định dạng pose3D (mảng `frames[frame][joint][x, y, z]`, 18 đến 128 khớp, 2 đến 20000 frame, cùng số khớp ở mọi frame):

```json
{ "fps": 30, "model": "GVHMR", "source": "fusion", "frames": [[[0.0, 0.1, 0.2], "…"]] }
```
Có thể gửi thẳng mảng `frames`. Dữ liệu sai định dạng: mã `1004`.

## `submit_grading_result` (HV chủ bài)

`multipart/form-data`: `token`, `id` (ID bài nộp), và

| Trường | Bắt buộc | Mô tả |
|---|---|---|
| `status` | không | `success` (mặc định) hoặc `failed` |
| `score` | khi `success` | Số từ 0 đến 100 |
| `detail_mistakes` | không | Nhận xét lỗi (tối đa 4000 ký tự) |
| `result_zip` | không | File zip kết quả (HTML + dữ liệu), tối đa 100 MB |
| `error` | khi `failed` | Lý do lỗi (cắt còn 300 ký tự) |

Bài đã `DONE`: mã `1010`. Không phải chủ bài: mã `1009`.

## `get_grading_result` (chủ bài hoặc GV của khóa học)

Body JSON: `token`, `id`. Trả về file `application/zip`. Chưa có file: mã `9994`.

## Cấu hình

- `GRADING_MODE=client|server`
- `GRADING_RESULT_DIR`: thư mục lưu file zip (mặc định `./data/grading-results`). Khi chạy bằng Docker cần mount volume cho thư mục này.
- Body JSON tối đa 20 MB (`main.ts`).

## Triển khai

Chạy `npx prisma migrate deploy` để áp dụng migration `20260614000000_add_client_grading_fields`
(thêm `time_series_poses`, `grading_status`, `grading_result_file`, `grading_error`, `graded_at` vào bảng `posts`).
