# Danh sách API dành cho Frontend

Tài liệu tổng hợp các endpoint được khai báo trong repository `shirosama1111/beta`, kèm ví dụ gọi cho từng API.

> **Lưu ý:** Thay `http://localhost:3000` bằng URL backend thực tế. Nếu ứng dụng cấu hình global prefix (ví dụ `/api`), hãy thêm prefix vào `API_BASE_URL`. Backend dùng cả `camelCase` và `snake_case`; giữ nguyên tên field như trong ví dụ. Các request JSON dùng `Content-Type: application/json`. Request upload file dùng `FormData` và **không** tự đặt `Content-Type` để trình duyệt tự thêm multipart boundary.

## Mẫu helper dùng chung

```ts
const API_BASE_URL = 'http://localhost:3000';

async function postApi<T = unknown>(path: string, body: object): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result?.message ?? `HTTP ${response.status}`);
  }
  return result as T;
}
```

Các API thành công thường trả về object dạng `{ code, message, data }`. Một số endpoint bảo vệ bằng `TokenGuard`; gửi `token` trong body như DTO hiện tại yêu cầu.

---

## 1. Xác thực

### `POST /signup` — Đăng ký

```ts
await postApi('/signup', {
  phonenumber: '0912345678',
  password: 'abc123',
  role: 'HV', // HV hoặc GV
  uuid: 'device-uuid',
});
```

### `POST /login` — Đăng nhập

```ts
const result = await postApi<{ data: { token: string } }>('/login', {
  phonenumber: '0912345678',
  password: 'abc123',
  devtoken: 'push-device-token',
});
const token = result.data.token;
```

### `POST /logout` — Đăng xuất

```ts
await postApi('/logout', { token });
```

### `POST /get_verify_code` — Yêu cầu mã xác minh

```ts
await postApi('/get_verify_code', { phonenumber: '0912345678' });
```

### `POST /check_verify_code` — Xác minh mã

```ts
await postApi('/check_verify_code', {
  phonenumber: '0912345678',
  codeVerify: '123456',
});
```

### `POST /change_info_after_signup` — Hoàn thiện hồ sơ, có thể tải avatar

```ts
const form = new FormData();
form.append('token', token);
form.append('username', 'Nguyen Van A');
form.append('height', '170');
form.append('avatar', avatarFile); // File, tùy chọn

const response = await fetch(`${API_BASE_URL}/change_info_after_signup`, {
  method: 'POST',
  body: form,
});
const result = await response.json();
```

---

## 2. Bài đăng, tìm kiếm và bình luận

### `POST /add_post` — Tạo bài (multipart)

```ts
const form = new FormData();
form.append('token', token);
form.append('device_master', 'web');
form.append('described', 'Bài tập hôm nay');
form.append('course_id', 'course-id');
form.append('exercise_id', 'exercise-post-id');
form.append('device_slave', 'web-client');
form.append('left_video', leftVideoFile);   // File, tùy chọn
form.append('right_video', rightVideoFile); // File, tùy chọn

const response = await fetch(`${API_BASE_URL}/add_post`, {
  method: 'POST',
  body: form,
});
const result = await response.json();
```

### `POST /get_post` — Lấy bài theo ID

```ts
await postApi('/get_post', { token, id: 'post-id', user_id: 'user-id' });
```

### `GET /get_post/:id` — Lấy bài theo route legacy

```ts
const response = await fetch(`${API_BASE_URL}/get_post/post-id`);
const result = await response.json();
```

### `POST /edit_post` — Sửa bài (multipart)

```ts
const form = new FormData();
form.append('token', token);
form.append('id', 'post-id');
form.append('described', 'Nội dung đã chỉnh sửa');
form.append('video_indices', '0,1');
form.append('left_video', leftVideoFile);   // File, tùy chọn
form.append('right_video', rightVideoFile); // File, tùy chọn

const response = await fetch(`${API_BASE_URL}/edit_post`, {
  method: 'POST',
  body: form,
});
const result = await response.json();
```

### `DELETE /delete_post/:id` — Xóa bài

```ts
const response = await fetch(`${API_BASE_URL}/delete_post/post-id`, {
  method: 'DELETE',
});
const result = await response.json();
```

### `POST /get_list_posts` — Lấy danh sách bài

```ts
await postApi('/get_list_posts', {
  token,
  category_id: 'category-id',
  index: '0',
  count: '20',
  last_id: 'last-post-id',
  user_id: 'user-id',
});
```

`token`, `category_id`, `last_id`, `user_id` là tùy chọn theo DTO; `index`, `count` cần có.

### `POST /check_new_item` — Kiểm tra bài mới

```ts
await postApi('/check_new_item', {
  last_id: 'latest-post-id',
  category_id: 'category-id',
});
```

### `POST /search` — Tìm kiếm bài

```ts
await postApi('/search', {
  token,
  keyword: 'bài tập squat',
  category_id: 'category-id',
  duration_min: '10',
  duration_max: '60',
  user_id: 'user-id',
  index: '0',
  count: '20',
});
```

### `POST /get_saved_search` — Lấy lịch sử tìm kiếm

```ts
await postApi('/get_saved_search', {
  token,
  index: '0',
  count: '20',
  user_id: 'user-id',
});
```

### `POST /del_saved_search` — Xóa lịch sử tìm kiếm

```ts
await postApi('/del_saved_search', {
  token,
  search_id: 'saved-search-id',
  all: '0', // '1' để xóa tất cả; '0' để xóa một mục
});
```

### `POST /get_comment` — Lấy bình luận của bài

```ts
await postApi('/get_comment', {
  token,
  id: 'post-id',
  index: '0',
  count: '20',
  user_id: 'user-id',
});
```

### `POST /set_comment` — Gửi bình luận hoặc thông tin chấm điểm

```ts
await postApi('/set_comment', {
  token,
  id: 'post-id',
  comment: 'Bài làm tốt!',
  index: '0',
  count: '20',
  score: '8.5',
  detail_mistakes: 'Cần chú ý tư thế lưng',
});
```

### `POST /like_post` — Thích/bỏ thích bài

```ts
await postApi('/like_post', { token, id: 'post-id' });
```

### `POST /report_post` — Báo cáo bài

```ts
await postApi('/report_post', {
  token,
  id: 'post-id',
  subject: 'Nội dung không phù hợp',
  details: 'Mô tả chi tiết lý do báo cáo',
});
```

### `POST /regrade_post` — Yêu cầu chấm lại bài

```ts
await postApi('/regrade_post', { token, id: 'post-id' });
```

### `POST /get_list_reports` — Danh sách báo cáo (quyền quản trị)

```ts
await postApi('/get_list_reports', { token, index: '0', count: '20' });
```

---

## 3. Hồ sơ và tài khoản người dùng

### REST API quản lý người dùng

#### `POST /users` — Tạo người dùng

```ts
await postApi('/users', {
  phonenumber: '0912345678',
  password: 'abc123',
  role: 'HV',
  username: 'Nguyen Van A',
  avatar: 'https://example.com/avatar.jpg',
  coverImage: 'https://example.com/cover.jpg',
  description: 'Giới thiệu bản thân',
});
```

#### `GET /users` — Lấy danh sách người dùng

```ts
const response = await fetch(`${API_BASE_URL}/users`);
const result = await response.json();
```

#### `GET /users/:id` — Lấy người dùng theo UUID

```ts
const response = await fetch(`${API_BASE_URL}/users/user-uuid`);
const result = await response.json();
```

#### `PATCH /users/:id` — Cập nhật người dùng

```ts
const response = await fetch(`${API_BASE_URL}/users/user-uuid`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'Tên mới', description: 'Mô tả mới' }),
});
const result = await response.json();
```

#### `DELETE /users/:id` — Xóa người dùng

```ts
const response = await fetch(`${API_BASE_URL}/users/user-uuid`, {
  method: 'DELETE',
});
const result = await response.json();
```

### API hồ sơ/tài khoản

#### `POST /get_user_info` — Lấy thông tin hồ sơ

```ts
await postApi('/get_user_info', { token, userId: 'user-id' });
```

#### `POST /set_user_info` — Cập nhật hồ sơ (multipart nếu upload ảnh)

```ts
const form = new FormData();
form.append('token', token);
form.append('username', 'Tên hiển thị mới');
form.append('description', 'Giới thiệu');
form.append('link', 'https://example.com');
form.append('address', 'Hà Nội');
form.append('city', 'Hà Nội');
form.append('country', 'Việt Nam');
form.append('avatar', avatarFile);         // File, tùy chọn
form.append('coverImage', coverImageFile); // File, tùy chọn

const response = await fetch(`${API_BASE_URL}/set_user_info`, {
  method: 'POST',
  body: form,
});
const result = await response.json();
```

#### `POST /change_password` — Đổi mật khẩu

```ts
await postApi('/change_password', {
  token,
  password: 'old123',
  newPassword: 'new456',
});
```

#### `POST /set_block` — Chặn/bỏ chặn người dùng

```ts
await postApi('/set_block', {
  token,
  userId: 'target-user-id',
  type: '1', // Giá trị nghiệp vụ cần đối chiếu backend
});
```

#### `POST /get_list_blocks` — Danh sách người bị chặn

```ts
await postApi('/get_list_blocks', {
  token,
  index: '0',
  count: '20',
  user_id: 'user-id', // tùy chọn; xem quyền quản trị trong backend
});
```

#### `POST /check_new_version` — Kiểm tra phiên bản ứng dụng

```ts
await postApi('/check_new_version', {
  token,
  lastUpdate: '1.0.0',
  userId: 'user-id',
});
```

---

## 4. Khóa học và ghi danh

### `POST /get_list_courses` — Danh sách khóa học

```ts
await postApi('/get_list_courses', { token, index: '0', count: '20' });
```

### `POST /get_list_students` — Danh sách học viên

```ts
await postApi('/get_list_students', {
  token,
  index: '0',
  count: '20',
  user_id: 'lecturer-id',
});
```

### `POST /get_requested_enrollment` — Danh sách yêu cầu ghi danh

```ts
await postApi('/get_requested_enrollment', {
  token,
  index: '0',
  count: '20',
  user_id: 'lecturer-id',
});
```

### `POST /get_list_courses_of_student` — Khóa học của học viên

```ts
await postApi('/get_list_courses_of_student', {
  token,
  index: '0',
  count: '20',
  user_id: 'student-id',
});
```

### `POST /set_approve_enrollment` — Duyệt/từ chối yêu cầu ghi danh

```ts
await postApi('/set_approve_enrollment', {
  token,
  user_id: 'student-id',
  is_accept: '1', // ví dụ: '1' chấp nhận; xác nhận quy ước với backend
});
```

### `POST /set_request_course` — Yêu cầu tham gia khóa học

```ts
await postApi('/set_request_course', {
  token,
  course_id: 'course-id',
  user_id: 'student-id',
});
```

---

## 5. Tin nhắn

Các endpoint trong nhóm này dùng `TokenGuard`.

### `POST /get_list_conversation` — Danh sách hội thoại

```ts
await postApi('/get_list_conversation', { token, index: '0', count: '20' });
```

### `POST /get_conversation` — Tin nhắn trong hội thoại

```ts
await postApi('/get_conversation', {
  token,
  partnerId: 'partner-id', // hoặc dùng conversationId
  index: '0',
  count: '50',
});
```

### `POST /set_send_message` — Gửi tin nhắn

```ts
await postApi('/set_send_message', {
  token,
  partnerId: 'partner-id', // hoặc conversationId
  message: 'Xin chào!',
});
```

### `POST /set_read_message` — Đánh dấu tin nhắn đã đọc

```ts
await postApi('/set_read_message', {
  token,
  partnerId: 'partner-id', // hoặc conversationId
});
```

### `POST /delete_message` — Xóa tin nhắn

```ts
await postApi('/delete_message', { token, messageId: 'message-id' });
```

### `POST /delete_conversation` — Xóa hội thoại

```ts
await postApi('/delete_conversation', {
  token,
  partnerId: 'partner-id', // hoặc conversationId
});
```

---

## 6. Thông báo và cài đặt

### `POST /get_notification` — Lấy danh sách thông báo

```ts
await postApi('/get_notification', {
  token,
  index: '0',
  count: '20',
  userId: 'user-id',
  group: '1', // '0' hoặc '1', tùy nhóm thông báo
});
```

### `POST /set_read_notification` — Đánh dấu thông báo đã đọc

```ts
await postApi('/set_read_notification', {
  token,
  notificationId: 'notification-id',
});
```

### `POST /get_push_settings` — Lấy cài đặt push

```ts
await postApi('/get_push_settings', { token });
```

### `POST /set_push_settings` — Cập nhật cài đặt push

Các giá trị DTO là string; ví dụ dùng `'1'` để bật và `'0'` để tắt.

```ts
await postApi('/set_push_settings', {
  token,
  likeComment: '1',
  fromFriends: '1',
  requestedFriend: '1',
  suggestedFriend: '1',
  birthday: '1',
  video: '1',
  report: '1',
  soundOn: '1',
  notificationOn: '1',
  vibrantOn: '1',
  ledOn: '1',
});
```

---

## 7. Thiết bị và video

### `POST /set_devtoken` — Đăng ký push token của thiết bị

`devtype` là number, không phải chuỗi.

```ts
await postApi('/set_devtoken', {
  token,
  devtype: 1,
  devtoken: 'firebase-device-token',
});
```

### `GET /videos/:id/stream` — Stream video

```ts
const videoUrl = `${API_BASE_URL}/videos/video-id/stream`;
```

```tsx
<video src={videoUrl} controls />
```

Có thể gửi header `Range` để tải theo đoạn. Thumbnail dùng query `is_thumb=true`:

```ts
const thumbnailUrl = `${API_BASE_URL}/videos/video-id/stream?is_thumb=true`;
```

### `GET /videos/:id/download` — Tải video

```ts
window.open(`${API_BASE_URL}/videos/video-id/download`, '_blank');
```

Tải thumbnail:

```ts
window.open(
  `${API_BASE_URL}/videos/video-id/download?is_thumb=true`,
  '_blank',
);
```

---

## 8. Endpoint quản trị/tác vụ nội bộ

### `POST /search/sync-all` — Đồng bộ toàn bộ dữ liệu tìm kiếm

Endpoint được khai báo trong controller tìm kiếm. Đây có vẻ là thao tác quản trị/nội bộ, không nên tự gọi từ giao diện người dùng thông thường.

```ts
const response = await fetch(`${API_BASE_URL}/search/sync-all`, {
  method: 'POST',
});
const result = await response.json();
```

---

## Nguồn tham khảo trong repository

- [Auth controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/auth/auth.controller.ts) và [auth DTO](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/auth/auth.dto.ts)
- [Posts controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/posts/posts.controller.ts) và [posts DTO](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/posts/posts.dto.ts)
- [Users controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/users/users.controller.ts) và [users DTO](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/users/users.dto.ts)
- [Courses controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/courses/courses.controller.ts)
- [Conversations controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/conversations/conversations.controller.ts)
- [Notifications controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/notifications/notifications.controller.ts)
- [Settings controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/settings/settings.controller.ts)
- [Devices controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/devices/devices.controller.ts)
- [Media controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/posts/media.controller.ts)
- [Search controller](https://github.com/shirosama1111/beta/blob/0ce63824cb06efb2f80fdaa8ebf663c7de3ac164/src/search/search.controller.ts)
