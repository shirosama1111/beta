# Hướng dẫn chạy backend local

Tài liệu này hướng dẫn chạy backend NestJS trên máy cá nhân với PostgreSQL và Elasticsearch chạy bằng Docker. Media/Grading Server không nằm trong repository, vì vậy upload video và chấm AI chỉ hoạt động khi bạn có một Media/Grading Server tương thích đang chạy và có thông tin truy cập hợp lệ.

## Yêu cầu

- Node.js 24 và npm
- Docker Engine/Desktop với Docker Compose hoặc lệnh `docker run`
- Git

## 1. Lấy source và cài dependencies

```bash
git clone https://github.com/shirosama1111/beta.git
cd beta
npm ci
```

## 2. Khởi động PostgreSQL

```bash
docker run -d \
  --name beta-postgres \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=danentang \
  -p 5432:5432 \
  postgres:17-alpine
```

Nếu container đã tồn tại, dùng `docker start beta-postgres` thay vì tạo lại.

## 3. Khởi động Elasticsearch

```bash
docker run -d \
  --name beta-elasticsearch \
  -e discovery.type=single-node \
  -e xpack.security.enabled=false \
  -e ES_JAVA_OPTS='-Xms512m -Xmx512m' \
  -p 9200:9200 \
  docker.elastic.co/elasticsearch/elasticsearch:9.4.2
```

Đợi Elasticsearch sẵn sàng rồi kiểm tra:

```bash
curl http://localhost:9200
```

Nếu container đã tồn tại, dùng `docker start beta-elasticsearch`.

## 4. Tạo file `.env`

Tạo file `.env` ở thư mục gốc của repository:

```dotenv
PORT=3000
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/danentang?schema=public"

ELASTICSEARCH_NODE=http://localhost:9200
ELASTICSEARCH_USERNAME=elastic
ELASTICSEARCH_PASSWORD=changeme

# Chỉ điền thông tin thật nếu có Media/Grading Server tương thích.
MEDIA_BASE_URL=http://localhost:8000
MEDIA_API_KEY=<API_KEY_DO_QUAN_TRI_CAP>
MEDIA_API_SUBJECT=<SUBJECT_DO_QUAN_TRI_CAP>
SERVER_URL=http://localhost:3000
```

Không commit `.env` hoặc thông tin xác thực lên Git. Khi chưa có Media/Grading Server, các giá trị Media ở trên không tự tạo ra server; không dùng key/subject giả để thử upload.

## 5. Tạo schema database và Prisma Client

```bash
npx prisma generate
npx prisma migrate deploy
```

Lệnh migrate áp dụng các migration có sẵn trong `prisma/migrations` vào database local.

## 6. Chạy backend

```bash
npm run start:dev
```

Backend mặc định lắng nghe tại `http://localhost:3000`, với global prefix `/it4788`. Các API có thể gọi theo dạng `http://localhost:3000/it4788/...`.

## 7. Kiểm tra Media/Grading Server

Backend gọi Media/Grading Server tại các endpoint sau:

- Upload video: `POST {MEDIA_BASE_URL}/v1/videos/upload`
- Tạo job chấm dáng: `POST {MEDIA_BASE_URL}/v1/pose-grade/jobs`
- Kiểm tra job: `GET {MEDIA_BASE_URL}/v1/jobs/{job_id}`
- Tải video để stream: `GET {MEDIA_BASE_URL}/v1/videos/{video_id}/download`

Các request gửi hai header `X-WHAM-Api-Key` và `X-WHAM-Subject`. Kiểm tra từ cùng máy mà backend chạy:

```bash
curl -i -X POST "$MEDIA_BASE_URL/v1/videos/upload" \
  -H "X-WHAM-Subject: $MEDIA_API_SUBJECT" \
  -H "X-WHAM-Api-Key: $MEDIA_API_KEY" \
  -F "file=@sample.mp4"
```

Server cần trả JSON có `video_id` hoặc `id`. Nếu nhận `ECONNREFUSED`, hãy xác nhận server đang chạy, đúng port và `MEDIA_BASE_URL` trỏ tới địa chỉ có thể truy cập từ backend. Nếu backend chạy trong Docker, `localhost` là chính container backend, không phải máy host.

## Lưu ý về Docker Compose trong repository

`compose.yml` hiện có cấu hình triển khai backend, PostgreSQL và Elasticsearch cho môi trường server; nó yêu cầu file `.env.prod` và Docker network `proxy-net` có sẵn. Nó không bao gồm Media/Grading Server. Vì vậy các lệnh `docker run` ở trên là cách khởi động dependencies cho môi trường local mà không cần cấu hình reverse proxy production.

## Luồng thử upload và chấm điểm

1. Đảm bảo Media/Grading Server reachable và upload video thành công.
2. Tạo tài khoản/đăng nhập để lấy token; cần bài tập của giáo viên và tài khoản học viên nếu thử luồng chấm tự động.
3. Gọi `POST /it4788/add_post` dưới dạng `multipart/form-data` với `token`, `device_master`, `left_video` và `right_video`. Đối với học viên, backend còn yêu cầu `exercise_id` và `course_id` (ID giáo viên sở hữu bài tập).
4. Khi upload tạo bài thành công, backend chạy chấm điểm nền. Gọi `POST /it4788/get_comment` với `token`, `id` (ID bài nộp), `index="0"`, `count` sau khoảng 10–15 giây.

Xem thêm hợp đồng API trong [grading-api.md](grading-api.md). Nếu không cấu hình được Media/Grading Server, backend và các API không phụ thuộc media vẫn có thể chạy local, nhưng upload video sẽ thất bại và không thể chấm điểm AI thật.

## Dừng các dịch vụ local

```bash
docker stop beta-postgres beta-elasticsearch
```

Khởi động lại lần sau:

```bash
docker start beta-postgres beta-elasticsearch
```
