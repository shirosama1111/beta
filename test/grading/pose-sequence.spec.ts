import { parsePoseSequence } from '../../src/grading/pose-sequence.ts';
import { ApiException } from '../../src/common/exceptions/api.exception.ts';
import { ResponseCode } from '../../src/enums/response-code.enum.ts';

const joint = (v = 0): number[] => [v, v + 1, v + 2];
const frame = (joints = 22): number[][] => Array.from({ length: joints }, (_, i) => joint(i));
const frames = (count = 5, joints = 22): number[][][] =>
    Array.from({ length: count }, () => frame(joints));

describe('parsePoseSequence', () => {
    it('chấp nhận mảng frames thuần', () => {
        const result = parsePoseSequence(frames());
        expect(result.frames).toHaveLength(5);
        expect(result.fps).toBeNull();
    });

    it('chấp nhận object {fps, model, source, frames} dạng JSON string', () => {
        const raw = JSON.stringify({ fps: 30, model: 'GVHMR', source: 'fusion', frames: frames() });
        const result = parsePoseSequence(raw);
        expect(result).toMatchObject({ fps: 30, model: 'GVHMR', source: 'fusion' });
    });

    const expectInvalid = (input: unknown) => {
        try {
            parsePoseSequence(input);
            throw new Error('should have thrown');
        } catch (e) {
            expect(e).toBeInstanceOf(ApiException);
            expect((e as ApiException).code).toBe(ResponseCode.INVALID_PARAMETER_VALUE);
        }
    };

    it('từ chối JSON hỏng', () => expectInvalid('{not json'));
    it('từ chối khi thiếu frames', () => expectInvalid({ fps: 30 }));
    it('từ chối quá ít frame', () => expectInvalid(frames(1)));
    it('từ chối quá ít khớp', () => expectInvalid(frames(5, 10)));
    it('từ chối frame có số khớp khác nhau', () => expectInvalid([...frames(3, 22), frame(23)]));
    it('từ chối khớp không phải [x,y,z]', () => {
        const bad = frames();
        bad[2][4] = [1, 2];
        expectInvalid(bad);
    });
    it('từ chối giá trị không hữu hạn', () => {
        const bad = frames();
        bad[0][0] = [1, Number.NaN, 3];
        expectInvalid(bad);
    });
    it('từ chối fps không hợp lệ', () => expectInvalid({ fps: -1, frames: frames() }));
});
