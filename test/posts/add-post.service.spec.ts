import { EventsGateway } from '../../src/events/events.gateway.ts';
import { SearchService } from '../../src/search/search.service.ts';
import { Test, TestingModule } from '@nestjs/testing';
import { PostsService } from '../../src/posts/posts.service.ts';
import { PrismaService } from '../../src/prisma/prisma.service.ts';
import { ResponseCode } from '../../src/enums/response-code.enum.ts';
import { UserRole, UserStatus } from '@prisma/client';
import { ApiException } from '../../src/common/exceptions/api.exception.ts';
import { MediaService } from '../../src/posts/media.service';

const SYSTEM_BOT_USER_ID = '00000000-0000-0000-0000-000000000001';

describe('PostsService - addPost', () => {
    let service: PostsService;

    const mockTeacher = {
        id: 'teacher-id',
        role: UserRole.GV,
        status: UserStatus.ACTIVE,
        token: 'teacher-token',
    };

    const mockStudent = {
        id: 'student-id',
        role: UserRole.HV,
        status: UserStatus.ACTIVE,
        token: 'student-token',
    };

    const mockExercisePost = {
        id: 'exercise-id',
        ownerId: 'teacher-id',
        owner: {
            id: 'teacher-id',
            role: UserRole.GV,
        },
    };

    const mockCreatedPost = {
        id: 'new-post-id',
    };

    const mockPrisma = {
        user: {
            findFirst: jest.fn(),
            findUnique: jest.fn(),
        },
        post: {
            findUnique: jest.fn(),
            create: jest.fn(),
            count: jest.fn(),
            update: jest.fn().mockResolvedValue({}),
        },
        comment: {
            create: jest.fn().mockResolvedValue({ id: 'comment-id' }),
        },
    };

    const mockEventsGateway = {
        emitNotification: jest.fn(),
        sendToUser: jest.fn(),
    };

    const mockMediaService = {
        uploadFile: jest.fn().mockResolvedValue('http://download-url.com/video'),
        generateAndUploadThumbnail: jest
            .fn()
            .mockResolvedValue('http://download-url.com/thumbnail'),
    };

    const mockFile = {
        buffer: Buffer.from('test'),
        originalname: 'test.mp4',
        mimetype: 'video/mp4',
    } as Express.Multer.File;

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                PostsService,
                { provide: EventsGateway, useValue: mockEventsGateway },
                {
                    provide: SearchService,
                    useValue: {
                        indexPost: jest.fn(),
                        removePost: jest.fn(),
                        searchPosts: jest.fn(),
                    },
                },
                {
                    provide: PrismaService,
                    useValue: mockPrisma,
                },
                {
                    provide: MediaService,
                    useValue: mockMediaService,
                },
            ],
        }).compile();

        service = module.get<PostsService>(PostsService);
        jest.clearAllMocks();
    });

    it('[TC1] Giáo viên đăng bài thành công', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockTeacher);
        mockPrisma.post.create.mockResolvedValue(mockCreatedPost);

        const result = await service.addPost(
            'teacher-token',
            mockFile,
            mockFile,
            'test content',
            'slave-1',
        );

        expect(result.id).toBe('new-post-id');
        expect(mockPrisma.post.create).toHaveBeenCalled();
    });

    it('[HV-TC1] Học viên nộp bài tập thành công', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockStudent);
        mockPrisma.post.findUnique.mockResolvedValue(mockExercisePost);
        mockPrisma.post.create.mockResolvedValue(mockCreatedPost);

        const result = await service.addPost(
            'student-token',
            mockFile,
            mockFile,
            'student submission',
            'slave-1',
            'teacher-id', // course_id
            'exercise-id', // exercise_id
        );

        expect(result.id).toBe('new-post-id');
    });

    it('[HV-TC2] Học viên thiếu exercise_id/course_id trả về MISSING_PARAMETER', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockStudent);

        const call = () =>
            service.addPost(
                'student-token',
                mockFile,
                mockFile,
                'content',
                'slave-1',
                undefined,
                undefined,
            );

        await expect(call()).rejects.toThrow(ApiException);
        try {
            await call();
        } catch (e) {
            expect((e as ApiException).code).toBe(ResponseCode.MISSING_PARAMETER);
        }
    });

    it('[TC2] Token không hợp lệ trả về TOKEN_INVALID', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(null);

        const call = () =>
            service.addPost('invalid-token', mockFile, mockFile, 'content', 'slave-1');

        await expect(call()).rejects.toThrow(ApiException);
        try {
            await call();
        } catch (e) {
            expect((e as ApiException).code).toBe(ResponseCode.TOKEN_INVALID);
        }
    });

    it('[TC4] Tài khoản bị khóa trả về ACCOUNT_LOCKED', async () => {
        mockPrisma.user.findFirst.mockResolvedValue({ ...mockTeacher, status: UserStatus.LOCKED });

        const call = () =>
            service.addPost('teacher-token', mockFile, mockFile, 'content', 'slave-1');

        await expect(call()).rejects.toThrow(ApiException);
        try {
            await call();
        } catch (e) {
            expect((e as ApiException).code).toBe(ResponseCode.ACCOUNT_LOCKED);
        }
    });

    it('[HV-TC3] Nộp bài vào bài tập không tồn tại trả về POST_NOT_FOUND', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockStudent);
        mockPrisma.post.findUnique.mockResolvedValue(null);

        const call = () =>
            service.addPost(
                'student-token',
                mockFile,
                mockFile,
                'content',
                'slave-1',
                'teacher-id',
                'non-existent-id',
            );

        await expect(call()).rejects.toThrow(ApiException);
        try {
            await call();
        } catch (e) {
            expect((e as ApiException).code).toBe(ResponseCode.POST_NOT_FOUND);
        }
    });

    it('[HV-TC4] Nộp bài vào bài của học viên khác trả về INVALID_PARAMETER_VALUE', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockStudent);
        mockPrisma.post.findUnique.mockResolvedValue({
            ...mockExercisePost,
            owner: { role: UserRole.HV },
        });

        const call = () =>
            service.addPost(
                'student-token',
                mockFile,
                mockFile,
                'content',
                'slave-1',
                'other-student-id',
                'exercise-id',
            );

        await expect(call()).rejects.toThrow(ApiException);
        try {
            await call();
        } catch (e) {
            expect((e as ApiException).code).toBe(ResponseCode.INVALID_PARAMETER_VALUE);
        }
    });

    it('[HV-TC5] course_id không khớp với chủ bài tập trả về INVALID_PARAMETER_VALUE', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockStudent);
        mockPrisma.post.findUnique.mockResolvedValue(mockExercisePost);

        const call = () =>
            service.addPost(
                'student-token',
                mockFile,
                mockFile,
                'content',
                'slave-1',
                'wrong-teacher-id',
                'exercise-id',
            );

        await expect(call()).rejects.toThrow(ApiException);
        try {
            await call();
        } catch (e) {
            expect((e as ApiException).code).toBe(ResponseCode.INVALID_PARAMETER_VALUE);
        }
    });

    it('[TC5/6] Lỗi CSDL hoặc ngoại lệ trả về Error', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockTeacher);
        mockPrisma.post.create.mockRejectedValue(new Error('DB failure'));

        await expect(
            service.addPost('teacher-token', mockFile, mockFile, 'content', 'slave-1'),
        ).rejects.toThrow('DB failure');
    });

    it('Cho phép đăng bài chỉ có video trái', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockTeacher);
        mockPrisma.post.create.mockResolvedValue(mockCreatedPost);

        const result = await service.addPost(
            'teacher-token',
            mockFile,
            undefined,
            'content',
            'slave-1',
        );

        expect(result).toEqual({ id: 'new-post-id' });
        const data = mockPrisma.post.create.mock.calls[0][0].data;
        expect(data.leftVideo).toBe('http://download-url.com/video');
        expect(data.rightVideo).toBeNull();
        expect(data.media).toHaveLength(1);
        expect(mockMediaService.uploadFile).toHaveBeenCalledTimes(1);
    });

    it('Cho phép đăng bài chỉ có video phải', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockTeacher);
        mockPrisma.post.create.mockResolvedValue(mockCreatedPost);

        await service.addPost('teacher-token', undefined, mockFile, 'content', 'slave-1');

        const data = mockPrisma.post.create.mock.calls[0][0].data;
        expect(data.leftVideo).toBeNull();
        expect(data.rightVideo).toBe('http://download-url.com/video');
        expect(data.media).toHaveLength(1);
    });

    it('Không có video nào trả về MISSING_PARAMETER', async () => {
        mockPrisma.user.findFirst.mockResolvedValue(mockTeacher);

        const call = () =>
            service.addPost('teacher-token', undefined, undefined, 'content', 'slave-1');

        await expect(call()).rejects.toThrow(ApiException);
        try {
            await call();
        } catch (e) {
            expect((e as ApiException).code).toBe(ResponseCode.MISSING_PARAMETER);
        }
        expect(mockPrisma.post.create).not.toHaveBeenCalled();
    });

    describe('bài nộp của học viên (GRADING_MODE)', () => {
        const mockStudent = { ...mockTeacher, id: 'student-id', role: 'HV' };
        const exercisePost = { id: 'exercise-id', ownerId: 'teacher-id', owner: { role: 'GV' } };

        beforeEach(() => {
            mockPrisma.user.findFirst.mockResolvedValue(mockStudent);
            mockPrisma.post.findUnique.mockResolvedValue(exercisePost);
            mockPrisma.post.create.mockResolvedValue({
                ...mockCreatedPost,
                exerciseId: 'exercise-id',
            });
        });

        afterEach(() => {
            delete process.env.GRADING_MODE;
        });

        it('chế độ client: đặt PENDING và báo cho client qua socket, không gọi server chấm', async () => {
            const spy = jest.spyOn(service, 'triggerPoseGrading');

            await service.addPost(
                'student-token',
                mockFile,
                undefined,
                'content',
                'slave-1',
                'teacher-id',
                'exercise-id',
                'master-1',
            );

            expect(mockPrisma.post.create.mock.calls[0][0].data.gradingStatus).toBe('PENDING');
            expect(mockEventsGateway.sendToUser).toHaveBeenCalledWith(
                'student-id',
                'grading_task',
                { post_id: 'new-post-id', exercise_id: 'exercise-id' },
            );
            expect(spy).not.toHaveBeenCalled();
        });

        it('chế độ server: đặt GRADING và chấm trên media-grading-server', async () => {
            process.env.GRADING_MODE = 'server';
            const spy = jest.spyOn(service, 'triggerPoseGrading').mockResolvedValue();

            await service.addPost(
                'student-token',
                mockFile,
                mockFile,
                'content',
                'slave-1',
                'teacher-id',
                'exercise-id',
                'master-1',
            );

            expect(mockPrisma.post.create.mock.calls[0][0].data.gradingStatus).toBe('GRADING');
            expect(spy).toHaveBeenCalledWith('new-post-id');
            expect(mockEventsGateway.sendToUser).not.toHaveBeenCalled();
        });
    });

    describe('triggerPoseGrading', () => {
        let originalFetch: typeof global.fetch;

        beforeAll(() => {
            originalFetch = global.fetch;
        });

        afterAll(() => {
            global.fetch = originalFetch;
        });

        it('should trigger pose grading for left/right videos, calculate average, and create comment authored by student', async () => {
            const studentPostMock = {
                id: 'student-post-id',
                exerciseId: 'teacher-exercise-id',
                leftVideo: 'http://localhost:3000/it4788/videos/vid_student_left/stream',
                rightVideo: 'http://localhost:3000/it4788/videos/vid_student_right/stream',
                ownerId: 'student-id',
            };
            const teacherPostMock = {
                id: 'teacher-exercise-id',
                leftVideo: 'http://localhost:3000/it4788/videos/vid_teacher_left/stream',
                rightVideo: 'http://localhost:3000/it4788/videos/vid_teacher_right/stream',
                ownerId: 'teacher-id',
            };

            mockPrisma.post.findUnique
                .mockResolvedValueOnce(studentPostMock)
                .mockResolvedValueOnce(teacherPostMock);

            const mockFetch = jest.fn();
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve({ job_id: 'job-left', status: 'queued' }),
            } as Response);
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: () =>
                    Promise.resolve({
                        status: 'success',
                        job_output: { score: 8.0, raw_distance: 0.2 },
                    }),
            } as Response);
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve({ job_id: 'job-right', status: 'queued' }),
            } as Response);
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: () =>
                    Promise.resolve({
                        status: 'success',
                        job_output: { score: 9.0, raw_distance: 0.1 },
                    }),
            } as Response);

            global.fetch = mockFetch;

            await service.triggerPoseGrading('student-post-id');

            expect(mockFetch).toHaveBeenCalledTimes(4);

            expect(mockFetch).toHaveBeenNthCalledWith(
                1,
                expect.stringContaining('/v1/pose-grade/jobs'),
                expect.objectContaining({
                    method: 'POST',
                    body: JSON.stringify({
                        source_video_id_a: 'vid_teacher_left',
                        source_video_id_b: 'vid_student_left',
                    }),
                }),
            );

            expect(mockFetch).toHaveBeenNthCalledWith(
                3,
                expect.stringContaining('/v1/pose-grade/jobs'),
                expect.objectContaining({
                    method: 'POST',
                    body: JSON.stringify({
                        source_video_id_a: 'vid_teacher_right',
                        source_video_id_b: 'vid_student_right',
                    }),
                }),
            );

            expect(mockPrisma.comment.create).toHaveBeenCalledWith({
                data: {
                    postId: 'student-post-id',
                    authorId: SYSTEM_BOT_USER_ID,
                    score: '8.5',
                    detailMistakes: 'Video trái: khoảng cách 0.2. Video phải: khoảng cách 0.1.',
                },
            });
            expect(mockPrisma.post.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { id: 'student-post-id' },
                    data: expect.objectContaining({ gradingStatus: 'DONE' }),
                }),
            );
        }, 15000);

        it('chỉ chấm phía có đủ video ở cả HV và GV (HV nộp 1 video)', async () => {
            mockPrisma.post.findUnique
                .mockResolvedValueOnce({
                    id: 'student-post-id',
                    exerciseId: 'teacher-exercise-id',
                    leftVideo: 'http://localhost:3000/it4788/videos/vid_student_left/stream',
                    rightVideo: null,
                    ownerId: 'student-id',
                })
                .mockResolvedValueOnce({
                    id: 'teacher-exercise-id',
                    leftVideo: 'http://localhost:3000/it4788/videos/vid_teacher_left/stream',
                    rightVideo: 'http://localhost:3000/it4788/videos/vid_teacher_right/stream',
                    ownerId: 'teacher-id',
                });

            const mockFetch = jest.fn();
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve({ job_id: 'job-left', status: 'queued' }),
            } as Response);
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: () =>
                    Promise.resolve({
                        status: 'success',
                        job_output: { score: 70, raw_distance: 0.3 },
                    }),
            } as Response);
            global.fetch = mockFetch;

            await service.triggerPoseGrading('student-post-id');

            expect(mockFetch).toHaveBeenCalledTimes(2);
            expect(mockPrisma.comment.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    score: '70',
                    detailMistakes: 'Video trái: khoảng cách 0.3.',
                }),
            });
        }, 15000);

        it('báo lỗi tiếng Việt và đặt FAILED khi không có cặp video khớp', async () => {
            mockPrisma.post.findUnique
                .mockResolvedValueOnce({
                    id: 'student-post-id',
                    exerciseId: 'teacher-exercise-id',
                    leftVideo: null,
                    rightVideo: 'http://localhost:3000/it4788/videos/vid_student_right/stream',
                    ownerId: 'student-id',
                })
                .mockResolvedValueOnce({
                    id: 'teacher-exercise-id',
                    leftVideo: 'http://localhost:3000/it4788/videos/vid_teacher_left/stream',
                    rightVideo: null,
                    ownerId: 'teacher-id',
                });
            const mockFetch = jest.fn();
            global.fetch = mockFetch;

            await service.triggerPoseGrading('student-post-id');

            expect(mockFetch).not.toHaveBeenCalled();
            expect(mockPrisma.post.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ gradingStatus: 'FAILED' }),
                }),
            );
            expect(mockPrisma.comment.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    authorId: SYSTEM_BOT_USER_ID,
                    content: expect.stringContaining('video mẫu'),
                }),
            });
        }, 15000);
    });
});
