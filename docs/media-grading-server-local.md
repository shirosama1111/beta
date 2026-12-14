Hệ thống này gồm 2 service chạy song song:
1. Media/Grading Server (Python + FastAPI): Nhận video, chạy mô hình GVHMR trên GPU NVIDIA để trích xuất pose 3D và tính điểm bằng DTW.
2. NestJS Backend: Nhận request từ frontend, gửi video sang Media Server, tạo grading job, polling kết quả và trả điểm về frontend.
Bạn cần khởi động Media Server trước, sau đó mới khởi động NestJS.
1. Cấu trúc hệ thống
Frontend

Upload video / Xem kết quả


NestJS Backend

Port tùy cấu hình · Gọi API và polling


FastAPI Media/Grading Server

127.0.0.1:8000 · Lưu video · Xử lý job


NVIDIA GPU + GVHMR + SMPL/SMPL-X

Pose estimation 3D → Joint comparison → DTW → Score


2. Chuẩn bị môi trường
Trước tiên, kiểm tra máy có GPU NVIDIA và CUDA hay không.

Mở PowerShell:
nvidia-smi


Nếu thành công, bạn sẽ thấy:
- Tên GPU.
- Driver Version.
- CUDA Version.
- GPU Memory.
Tiếp theo kiểm tra Python:
python --version


Lưu ý: GVHMR có yêu cầu riêng về phiên bản Python, PyTorch, CUDA và các thư viện. Không nên tự cài phiên bản mới nhất nếu README yêu cầu phiên bản cụ thể.
3. Chạy Media/Grading Server
Mở terminal thứ nhất.

Di chuyển vào thư mục:
cd "đường_dẫn_project\media-grading-server"


Tạo virtual environment:
python -m venv .venv


Kích hoạt:
.\.venv\Scripts\Activate.ps1


Cài thư viện theo README của service.

Nếu README hướng dẫn cài bằng requirements:
python -m pip install -r requirements.txt


Cài thêm dependencies phục vụ test:
python -m pip install -r requirements-dev.txt


Quan trọng: Trước khi chạy, bạn cần hoàn thành các bước cài đặt GVHMR, CUDA, checkpoint và SMPL/SMPL-X theo README. Đây là phần quan trọng nhất, vì thiếu model assets thì server có thể chạy nhưng không inference được.
Cấu hình file .env
Trong thư mục Media Server, cấu hình các biến tương ứng:
MEDIA_API_KEY=your_private_secret_key
MEDIA_API_SUBJECT=local-development


Hai giá trị này phải khớp với cấu hình NestJS.
Khởi động server
Sử dụng đúng lệnh khởi động được hướng dẫn trong README. Ví dụ nếu entrypoint là app.py:
python app.py


Hoặc nếu README sử dụng Uvicorn:
uvicorn app:app --host 127.0.0.1 --port 8000


Kiểm tra:
http://127.0.0.1:8000/health


Server cần hiển thị trạng thái cấu hình và khả năng nhận diện GPU.
4. Chạy NestJS Backend
Mở terminal thứ hai tại thư mục gốc của repository NestJS.

Cài dependencies:
npm install


Mở file .env, thêm:
MEDIA_BASE_URL=http://localhost:8000
MEDIA_API_KEY=your_private_secret_key
MEDIA_API_SUBJECT=local-development

POSE_GRADING_MAX_WAIT_MS=3600000
POSE_GRADING_POLL_INTERVAL_MS=3000


Hai biến MEDIA_API_KEY và MEDIA_API_SUBJECT phải giống hệt Media Server.

Khởi động NestJS:
npm run start:dev


Nếu thành công, NestJS sẽ khởi động và kết nối đến Media Server.
5. Kiểm tra hệ thống
Trước tiên, chạy test Media Server:
python -m pip install -r requirements-dev.txt

python -m unittest discover -s tests -v


Sau đó chạy test NestJS:
npm test -- --runInBand test/posts/posts.service.spec.ts


Build backend:
npm run build


6. Luồng xử lý khi upload video
Ví dụ người dùng upload hai video để so sánh:
1. Upload video A và B
   
   NestJS gửi video đến POST /v1/videos/upload.
2. Nhận video ID
   
   Media Server lưu video trên ổ cứng và trả về video_id.
3. Tạo grading job
   
   NestJS gọi POST /v1/pose-grade/jobs với hai video ID.
4. GPU xử lý
   
   GVHMR trích xuất pose 3D, hệ thống so sánh joints và tính DTW.
5. Polling kết quả
   
   NestJS gọi GET /v1/jobs/{job_id} mỗi khoảng 3 giây ban đầu, tăng dần tối đa 15 giây.
6. Trả điểm
   
   Khi job thành công, nhận score và raw_distance, sau đó backend tổng hợp điểm.