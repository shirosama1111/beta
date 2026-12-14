export type GradingMode = 'client' | 'server';

export const GRADING_STATUS = {
    NONE: 'NONE',
    PENDING: 'PENDING',
    GRADING: 'GRADING',
    DONE: 'DONE',
    FAILED: 'FAILED',
} as const;

/**
 * client: PC của nhóm tải video, tạo pose, chấm DTW rồi gửi kết quả lên (mặc định).
 * server: media-grading-server (GVHMR) chấm như phiên bản cũ, dùng làm phương án dự phòng.
 */
export function resolveGradingMode(value?: string | null): GradingMode {
    return (value ?? '').trim().toLowerCase() === 'server' ? 'server' : 'client';
}
