import { ApiException } from '../common/exceptions/api.exception.ts';
import { ResponseCode } from '../enums/response-code.enum.ts';

export const MIN_FRAMES = 2;
export const MAX_FRAMES = 20000;
export const MIN_JOINTS = 18;
export const MAX_JOINTS = 128;

export interface PoseSequence {
    fps: number | null;
    model: string | null;
    source: string | null;
    frames: number[][][];
}

function invalid(message: string): never {
    throw new ApiException(ResponseCode.INVALID_PARAMETER_VALUE, message);
}

/**
 * Chuẩn hóa dữ liệu pose3D do client gửi lên.
 * Chấp nhận mảng frames[frame][joint][x,y,z] hoặc object {fps, model, source, frames}.
 */
export function parsePoseSequence(raw: unknown): PoseSequence {
    let data: unknown = raw;
    if (typeof raw === 'string') {
        try {
            data = JSON.parse(raw);
        } catch {
            invalid('time_series_poses không phải JSON hợp lệ');
        }
    }

    let framesRaw: unknown;
    let fps: number | null = null;
    let model: string | null = null;
    let source: string | null = null;

    if (Array.isArray(data)) {
        framesRaw = data;
    } else if (data && typeof data === 'object') {
        const obj = data as Record<string, unknown>;
        framesRaw = obj.frames;
        if (obj.fps !== undefined) {
            const value = Number(obj.fps);
            if (!Number.isFinite(value) || value <= 0 || value > 240) {
                invalid('fps không hợp lệ');
            }
            fps = value;
        }
        model = typeof obj.model === 'string' ? obj.model.slice(0, 64) : null;
        source = typeof obj.source === 'string' ? obj.source.slice(0, 32) : null;
    } else {
        invalid('time_series_poses phải là mảng hoặc object có trường frames');
    }

    if (!Array.isArray(framesRaw)) {
        invalid('Thiếu mảng frames');
    }
    const frames = framesRaw as unknown[];
    if (frames.length < MIN_FRAMES || frames.length > MAX_FRAMES) {
        invalid(`Số frame phải từ ${MIN_FRAMES} đến ${MAX_FRAMES}`);
    }

    let jointCount = -1;
    for (const frame of frames) {
        if (!Array.isArray(frame) || frame.length < MIN_JOINTS || frame.length > MAX_JOINTS) {
            invalid(`Mỗi frame phải có từ ${MIN_JOINTS} đến ${MAX_JOINTS} khớp`);
        }
        if (jointCount === -1) {
            jointCount = frame.length;
        } else if (frame.length !== jointCount) {
            invalid('Các frame phải có cùng số khớp');
        }
        for (const joint of frame) {
            if (
                !Array.isArray(joint) ||
                joint.length !== 3 ||
                !joint.every((v) => typeof v === 'number' && Number.isFinite(v))
            ) {
                invalid('Mỗi khớp phải là [x, y, z] gồm số hữu hạn');
            }
        }
    }

    return { fps, model, source, frames: frames as number[][][] };
}
