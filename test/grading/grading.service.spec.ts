import { Test, TestingModule } from '@nestjs/testing';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GradingService, SYSTEM_BOT_USER_ID } from '../../src/grading/grading.service.ts';
import { PrismaService } from '../../src/prisma/prisma.service.ts';
import { MediaService } from '../../src/posts/media.service';
import { EventsGateway } from '../../src/events/events.gateway.ts';
import { ApiException } from '../../src/common/exceptions/api.exception.ts';
import { ResponseCode } from '../../src/enums/response-code.enum.ts';

const poseFrames = Array.from({ length: 4 }, () =>
    Array.from({ length: 22 }, (_, i) => [i, i + 1, i + 2]),
);

describe('GradingService', () => {
    let service: GradingService;
    let tmpDir: string;

    const student = { id: 'student-id', role: 'HV', status: 'ACTIVE', token: 'st' };
    const teacher = { id: 'teacher-id', role: 'GV', status: 'ACTIVE', token: 'tt' };

    const prisma = {
        user: { findFirst: jest.fn() },
        post: {
            findUnique: jest.fn(),
            findMany: jest.fn(),
            count: jest.fn(),
            update: jest.fn(),
            updateMany: jest.fn(),
        },
        block: { findFirst: jest.fn() },
        enrollment: { findUnique: jest.fn() },
        comment: { create: jest.fn(), deleteMany: jest.fn() },
    };
    const events = { sendToUser: jest.fn() };
    const media = { getProxiedUrl: jest.fn((url: string) => `proxied:${url}`) };

    const code = async (promise: Promise<unknown>): Promise<ResponseCode> => {
        try {
            await promise;
        } catch (e) {
            return (e as ApiException).code;
        }
        throw new Error('expected rejection');
    };

    beforeEach(async () => {
        jest.resetAllMocks();
        media.getProxiedUrl.mockImplementation((url: string) => `proxied:${url}`);
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grading-'));
        process.env.GRADING_RESULT_DIR = tmpDir;

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                GradingService,
                { provide: PrismaService, useValue: prisma },
                { provide: MediaService, useValue: media },
                { provide: EventsGateway, useValue: events },
            ],
        }).compile();
        service = module.get(GradingService);
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        delete process.env.GRADING_RESULT_DIR;
    });

    describe('getGradingTasks', () => {
        it('chỉ HV được lấy danh sách chờ chấm', async () => {
            prisma.user.findFirst.mockResolvedValue(teacher);
            expect(await code(service.getGradingTasks('tt'))).toBe(ResponseCode.NOT_ACCESS);
        });

        it('token sai trả về TOKEN_INVALID', async () => {
            prisma.user.findFirst.mockResolvedValue(null);
            expect(await code(service.getGradingTasks('x'))).toBe(ResponseCode.TOKEN_INVALID);
        });

        it('trả về các bài PENDING/FAILED của chính HV', async () => {
            prisma.user.findFirst.mockResolvedValue(student);
            prisma.post.findMany.mockResolvedValue([
                {
                    id: 'p1',
                    exerciseId: 'e1',
                    courseId: 'teacher-id',
                    leftVideo: 'L',
                    rightVideo: null,
                    gradingStatus: 'PENDING',
                    gradingError: null,
                    createdAt: new Date('2026-06-01T00:00:00Z'),
                },
            ]);
            prisma.post.count.mockResolvedValue(1);

            const result = await service.getGradingTasks('st', '0', '10');

            expect(prisma.post.findMany.mock.calls[0][0].where).toMatchObject({
                ownerId: 'student-id',
                gradingStatus: { in: ['PENDING', 'FAILED'] },
            });
            expect(result.tasks[0]).toMatchObject({
                post_id: 'p1',
                left_video: 'proxied:L',
                right_video: '',
            });
        });

        it('hết dữ liệu trả về NO_DATA', async () => {
            prisma.user.findFirst.mockResolvedValue(student);
            prisma.post.findMany.mockResolvedValue([]);
            prisma.post.count.mockResolvedValue(0);
            expect(await code(service.getGradingTasks('st'))).toBe(ResponseCode.NO_DATA);
        });
    });

    describe('setTeacherPose / getTeacherPose', () => {
        it('HV không được tải pose lên', async () => {
            prisma.user.findFirst.mockResolvedValue(student);
            expect(await code(service.setTeacherPose('st', 'e1', JSON.stringify(poseFrames)))).toBe(
                ResponseCode.NOT_ACCESS,
            );
        });

        it('GV không phải chủ bài bị từ chối', async () => {
            prisma.user.findFirst.mockResolvedValue(teacher);
            prisma.post.findUnique.mockResolvedValue({ id: 'e1', ownerId: 'other' });
            expect(await code(service.setTeacherPose('tt', 'e1', JSON.stringify(poseFrames)))).toBe(
                ResponseCode.NOT_ACCESS,
            );
        });

        it('GV lưu pose hợp lệ (qua JSON string)', async () => {
            prisma.user.findFirst.mockResolvedValue(teacher);
            prisma.post.findUnique.mockResolvedValue({ id: 'e1', ownerId: 'teacher-id' });

            const result = await service.setTeacherPose('tt', 'e1', JSON.stringify(poseFrames));

            expect(result).toEqual({ id: 'e1', frames: '4', joints: '22' });
            expect(prisma.post.update.mock.calls[0][0].data.timeSeriesPoses.frames).toHaveLength(4);
        });

        it('GV lưu pose hợp lệ (qua file)', async () => {
            prisma.user.findFirst.mockResolvedValue(teacher);
            prisma.post.findUnique.mockResolvedValue({ id: 'e1', ownerId: 'teacher-id' });
            const file = { buffer: Buffer.from(JSON.stringify(poseFrames)) } as Express.Multer.File;

            await service.setTeacherPose('tt', 'e1', undefined, file);

            expect(prisma.post.update).toHaveBeenCalled();
        });

        it('thiếu dữ liệu pose trả về MISSING_PARAMETER', async () => {
            prisma.user.findFirst.mockResolvedValue(teacher);
            prisma.post.findUnique.mockResolvedValue({ id: 'e1', ownerId: 'teacher-id' });
            expect(await code(service.setTeacherPose('tt', 'e1'))).toBe(
                ResponseCode.MISSING_PARAMETER,
            );
        });

        const exercise = (overrides: object = {}) => ({
            id: 'e1',
            ownerId: 'teacher-id',
            isLocked: false,
            owner: { role: 'GV' },
            timeSeriesPoses: { frames: poseFrames },
            leftVideo: 'L',
            rightVideo: 'R',
            updatedAt: new Date('2026-06-01T00:00:00Z'),
            ...overrides,
        });

        it('HV đã đăng ký khóa học tải được pose của GV', async () => {
            prisma.user.findFirst.mockResolvedValue(student);
            prisma.post.findUnique.mockResolvedValue(exercise());
            prisma.block.findFirst.mockResolvedValue(null);
            prisma.enrollment.findUnique.mockResolvedValue({ id: 'en1' });

            const result = await service.getTeacherPose('st', 'e1');

            expect(result.time_series_poses).toEqual({ frames: poseFrames });
            expect(result.left_video).toBe('proxied:L');
        });

        it('HV chưa đăng ký khóa học bị từ chối', async () => {
            prisma.user.findFirst.mockResolvedValue(student);
            prisma.post.findUnique.mockResolvedValue(exercise());
            prisma.block.findFirst.mockResolvedValue(null);
            prisma.enrollment.findUnique.mockResolvedValue(null);
            expect(await code(service.getTeacherPose('st', 'e1'))).toBe(ResponseCode.NOT_ACCESS);
        });

        it('HV bị chặn bị từ chối', async () => {
            prisma.user.findFirst.mockResolvedValue(student);
            prisma.post.findUnique.mockResolvedValue(exercise());
            prisma.block.findFirst.mockResolvedValue({ blockerId: 'teacher-id' });
            expect(await code(service.getTeacherPose('st', 'e1'))).toBe(ResponseCode.NOT_ACCESS);
        });

        it('chưa có pose trả về NO_DATA', async () => {
            prisma.user.findFirst.mockResolvedValue(teacher);
            prisma.post.findUnique.mockResolvedValue(exercise({ timeSeriesPoses: null }));
            expect(await code(service.getTeacherPose('tt', 'e1'))).toBe(ResponseCode.NO_DATA);
        });
    });

    describe('submitGradingResult', () => {
        const submission = (overrides: object = {}) => ({
            id: 'p1',
            ownerId: 'student-id',
            exerciseId: 'e1',
            courseId: 'teacher-id',
            gradingStatus: 'PENDING',
            ...overrides,
        });
        const zip = { buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0]) } as Express.Multer.File;

        beforeEach(() => {
            prisma.user.findFirst.mockResolvedValue(student);
            prisma.post.findUnique.mockResolvedValue(submission());
            prisma.post.updateMany.mockResolvedValue({ count: 1 });
        });

        it('chỉ chủ bài được gửi kết quả', async () => {
            prisma.post.findUnique.mockResolvedValue(submission({ ownerId: 'other' }));
            expect(await code(service.submitGradingResult('st', 'p1', { score: '80' }))).toBe(
                ResponseCode.NOT_ACCESS,
            );
        });

        it('bài đã chấm xong trả về ACTION_DONE_PREVIOUSLY', async () => {
            prisma.post.findUnique.mockResolvedValue(submission({ gradingStatus: 'DONE' }));
            expect(await code(service.submitGradingResult('st', 'p1', { score: '80' }))).toBe(
                ResponseCode.ACTION_DONE_PREVIOUSLY,
            );
        });

        it.each(['', 'abc', '-1', '101'])('điểm không hợp lệ "%s" bị từ chối', async (score) => {
            const result = await code(service.submitGradingResult('st', 'p1', { score }));
            expect([
                ResponseCode.MISSING_PARAMETER,
                ResponseCode.INVALID_PARAMETER_VALUE,
            ]).toContain(result);
            expect(prisma.comment.create).not.toHaveBeenCalled();
        });

        it('lưu điểm, tạo comment hệ thống và báo qua socket', async () => {
            const result = await service.submitGradingResult(
                'st',
                'p1',
                { score: '86.456', detail_mistakes: 'Tay trái lệch ở giây 3' },
                zip,
            );

            expect(result).toEqual({ id: 'p1', grading_status: 'DONE', has_result_file: '1' });
            expect(prisma.comment.create).toHaveBeenCalledWith({
                data: {
                    postId: 'p1',
                    authorId: SYSTEM_BOT_USER_ID,
                    score: '86.46',
                    detailMistakes: 'Tay trái lệch ở giây 3',
                },
            });
            expect(events.sendToUser).toHaveBeenCalledWith('student-id', 'grading_done', {
                post_id: 'p1',
                score: '86.456',
            });
            expect(fs.existsSync(path.join(tmpDir, 'p1.zip'))).toBe(true);
        });

        it('file không phải zip bị từ chối và không ghi gì', async () => {
            const notZip = { buffer: Buffer.from('hello world') } as Express.Multer.File;
            expect(
                await code(service.submitGradingResult('st', 'p1', { score: '80' }, notZip)),
            ).toBe(ResponseCode.INVALID_PARAMETER_VALUE);
            expect(prisma.post.updateMany).not.toHaveBeenCalled();
        });

        it('hai request song song: request thua không tạo comment thứ hai', async () => {
            prisma.post.updateMany.mockResolvedValue({ count: 0 });
            expect(await code(service.submitGradingResult('st', 'p1', { score: '80' }))).toBe(
                ResponseCode.ACTION_DONE_PREVIOUSLY,
            );
            expect(prisma.comment.create).not.toHaveBeenCalled();
        });

        it('status=failed đặt FAILED để chấm lại, không tạo comment điểm', async () => {
            const result = await service.submitGradingResult('st', 'p1', {
                status: 'failed',
                error: 'GVHMR hết bộ nhớ GPU',
            });

            expect(result.grading_status).toBe('FAILED');
            expect(prisma.post.update).toHaveBeenCalledWith({
                where: { id: 'p1' },
                data: { gradingStatus: 'FAILED', gradingError: 'GVHMR hết bộ nhớ GPU' },
            });
            expect(prisma.comment.create).not.toHaveBeenCalled();
        });
    });

    describe('getGradingResult', () => {
        it('người lạ không tải được file kết quả', async () => {
            prisma.user.findFirst.mockResolvedValue({ ...student, id: 'stranger' });
            prisma.post.findUnique.mockResolvedValue({
                id: 'p1',
                ownerId: 'student-id',
                exerciseId: 'e1',
                courseId: 'teacher-id',
                gradingResultFile: 'p1.zip',
            });
            expect(await code(service.getGradingResult('st', 'p1'))).toBe(ResponseCode.NOT_ACCESS);
        });

        it('GV của khóa học tải được file kết quả', async () => {
            fs.writeFileSync(path.join(tmpDir, 'p1.zip'), Buffer.from([0x50, 0x4b, 3, 4]));
            prisma.user.findFirst.mockResolvedValue(teacher);
            prisma.block.findFirst.mockResolvedValue(null);
            prisma.post.findUnique.mockResolvedValue({
                id: 'p1',
                ownerId: 'student-id',
                exerciseId: 'e1',
                courseId: 'teacher-id',
                gradingResultFile: 'p1.zip',
            });

            const file = await service.getGradingResult('tt', 'p1');
            expect(file.getHeaders().type).toBe('application/zip');
            const chunks: Buffer[] = [];
            for await (const chunk of file.getStream()) {
                chunks.push(Buffer.from(chunk as Buffer));
            }
            expect(Buffer.concat(chunks).subarray(0, 2).toString()).toBe('PK');
        });

        it('chưa có file trả về NO_DATA', async () => {
            prisma.user.findFirst.mockResolvedValue(student);
            prisma.post.findUnique.mockResolvedValue({
                id: 'p1',
                ownerId: 'student-id',
                gradingResultFile: null,
            });
            expect(await code(service.getGradingResult('st', 'p1'))).toBe(ResponseCode.NO_DATA);
        });
    });
});
