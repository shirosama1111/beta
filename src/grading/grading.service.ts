import { Injectable, StreamableFile } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import 'multer';
import { PrismaService } from '../prisma/prisma.service.ts';
import { MediaService } from '../posts/media.service';
import { EventsGateway } from '../events/events.gateway.ts';
import { ApiException } from '../common/exceptions/api.exception.ts';
import { ResponseCode } from '../enums/response-code.enum.ts';
import { GRADING_STATUS } from './grading-mode.ts';
import { parsePoseSequence } from './pose-sequence.ts';

// Tài khoản hệ thống (seed bằng migration) là tác giả của các comment điểm tự động.
export const SYSTEM_BOT_USER_ID = '00000000-0000-0000-0000-000000000001';

const MAX_ERROR_LENGTH = 300;
const MAX_DETAIL_LENGTH = 4000;
const ZIP_MAGIC = [0x50, 0x4b]; // "PK"

@Injectable()
export class GradingService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly mediaService: MediaService,
        private readonly eventsGateway: EventsGateway,
    ) {}

    private resultDir(): string {
        return path.resolve(
            process.env.GRADING_RESULT_DIR || path.join(process.cwd(), 'data', 'grading-results'),
        );
    }

    private resultPath(postId: string): string {
        // postId đã được kiểm tra tồn tại trong DB (UUID) nên không thể chứa ký tự đường dẫn.
        return path.join(this.resultDir(), `${postId}.zip`);
    }

    private async authenticate(token: string): Promise<User> {
        const user = token ? await this.prisma.user.findFirst({ where: { token } }) : null;
        if (!user) {
            throw new ApiException(ResponseCode.TOKEN_INVALID, 'Token is invalid');
        }
        if (user.status !== 'ACTIVE') {
            throw new ApiException(ResponseCode.ACCOUNT_LOCKED, 'Account is locked');
        }
        return user;
    }

    private async isBlockedBetween(a: string, b: string): Promise<boolean> {
        const block = await this.prisma.block.findFirst({
            where: {
                OR: [
                    { blockerId: a, blockedId: b },
                    { blockerId: b, blockedId: a },
                ],
            },
        });
        return !!block;
    }

    private async isEnrolled(studentId: string, teacherId: string): Promise<boolean> {
        const enrollment = await this.prisma.enrollment.findUnique({
            where: { studentId_teacherId: { studentId, teacherId } },
        });
        return !!enrollment;
    }

    private toVideoUrl(url?: string | null): string {
        return url ? this.mediaService.getProxiedUrl(url) : '';
    }

    /** HV lấy danh sách bài của mình đang chờ chấm (hoặc chấm lỗi cần chấm lại). */
    async getGradingTasks(token: string, indexStr?: string, countStr?: string) {
        const user = await this.authenticate(token);
        if (user.role !== 'HV') {
            throw new ApiException(ResponseCode.NOT_ACCESS, 'Only students can grade submissions');
        }

        const index = indexStr === undefined ? 0 : Number.parseInt(indexStr, 10);
        const count = countStr === undefined ? 20 : Number.parseInt(countStr, 10);
        if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count) || count < 1) {
            throw new ApiException(ResponseCode.INVALID_PARAMETER_VALUE, 'Invalid index or count');
        }
        const take = Math.min(count, 50);

        const where: Prisma.PostWhereInput = {
            ownerId: user.id,
            exerciseId: { not: null },
            gradingStatus: { in: [GRADING_STATUS.PENDING, GRADING_STATUS.FAILED] },
        };

        const [posts, total] = await Promise.all([
            this.prisma.post.findMany({
                where,
                orderBy: { createdAt: 'asc' },
                skip: index,
                take,
            }),
            this.prisma.post.count({ where }),
        ]);

        if (posts.length === 0) {
            throw new ApiException(ResponseCode.NO_DATA, 'No data or end of list data');
        }

        return {
            total: total.toString(),
            tasks: posts.map((post) => ({
                post_id: post.id,
                exercise_id: post.exerciseId ?? '',
                course_id: post.courseId ?? '',
                left_video: this.toVideoUrl(post.leftVideo),
                right_video: this.toVideoUrl(post.rightVideo),
                grading_status: post.gradingStatus,
                error: post.gradingError ?? '',
                created: post.createdAt.toISOString(),
            })),
        };
    }

    /** GV (chủ bài) hoặc HV đã đăng ký khóa học tải pose3D của video chuẩn. */
    async getTeacherPose(token: string, exerciseId: string) {
        const user = await this.authenticate(token);

        const exercise = await this.prisma.post.findUnique({
            where: { id: exerciseId },
            include: { owner: true },
        });
        if (!exercise || exercise.isLocked) {
            throw new ApiException(ResponseCode.POST_NOT_FOUND, 'Post not found');
        }
        if (exercise.owner.role !== 'GV') {
            throw new ApiException(
                ResponseCode.INVALID_PARAMETER_VALUE,
                'Post is not a teacher post',
            );
        }

        const isOwner = exercise.ownerId === user.id;
        if (!isOwner) {
            if (await this.isBlockedBetween(user.id, exercise.ownerId)) {
                throw new ApiException(ResponseCode.NOT_ACCESS, 'Not access');
            }
            if (user.role !== 'HV' || !(await this.isEnrolled(user.id, exercise.ownerId))) {
                throw new ApiException(ResponseCode.NOT_ACCESS, 'Not access');
            }
        }

        if (!exercise.timeSeriesPoses) {
            throw new ApiException(ResponseCode.NO_DATA, 'Teacher pose has not been uploaded');
        }

        return {
            exercise_id: exercise.id,
            time_series_poses: exercise.timeSeriesPoses,
            left_video: this.toVideoUrl(exercise.leftVideo),
            right_video: this.toVideoUrl(exercise.rightVideo),
            updated: exercise.updatedAt.toISOString(),
        };
    }

    /** GV lưu pose3D của video chuẩn (do phần mềm PC của GV tạo ra). */
    async setTeacherPose(
        token: string,
        postId: string,
        rawPose?: string,
        file?: Express.Multer.File,
    ) {
        const user = await this.authenticate(token);
        if (user.role !== 'GV') {
            throw new ApiException(
                ResponseCode.NOT_ACCESS,
                'Only teachers can upload teacher pose',
            );
        }

        const post = await this.prisma.post.findUnique({ where: { id: postId } });
        if (!post) {
            throw new ApiException(ResponseCode.POST_NOT_FOUND, 'Post not found');
        }
        if (post.ownerId !== user.id) {
            throw new ApiException(ResponseCode.NOT_ACCESS, 'You do not own this post');
        }

        let source: string | undefined = rawPose;
        if (file) {
            source = file.buffer.toString('utf-8');
        }
        if (!source || source.trim() === '') {
            throw new ApiException(
                ResponseCode.MISSING_PARAMETER,
                'Provide time_series_poses or pose_file',
            );
        }

        const sequence = parsePoseSequence(source);

        await this.prisma.post.update({
            where: { id: postId },
            data: { timeSeriesPoses: sequence as unknown as Prisma.InputJsonValue },
        });

        return {
            id: postId,
            frames: sequence.frames.length.toString(),
            joints: sequence.frames[0].length.toString(),
        };
    }

    /** Client PC gửi điểm, nhận xét và file zip kết quả của bài nộp. */
    async submitGradingResult(
        token: string,
        postId: string,
        input: { status?: string; score?: string; detail_mistakes?: string; error?: string },
        file?: Express.Multer.File,
    ) {
        const user = await this.authenticate(token);

        const post = await this.prisma.post.findUnique({ where: { id: postId } });
        if (!post) {
            throw new ApiException(ResponseCode.POST_NOT_FOUND, 'Post not found');
        }
        if (post.ownerId !== user.id) {
            throw new ApiException(ResponseCode.NOT_ACCESS, 'You do not own this post');
        }
        if (!post.exerciseId) {
            throw new ApiException(
                ResponseCode.INVALID_PARAMETER_VALUE,
                'Post is not an assignment submission',
            );
        }
        if (post.gradingStatus === GRADING_STATUS.DONE) {
            throw new ApiException(ResponseCode.ACTION_DONE_PREVIOUSLY, 'Post has been graded');
        }

        if (input.status === 'failed') {
            const message = (input.error ?? '').trim().slice(0, MAX_ERROR_LENGTH);
            await this.prisma.post.update({
                where: { id: postId },
                data: {
                    gradingStatus: GRADING_STATUS.FAILED,
                    gradingError: message || 'Chấm điểm thất bại trên máy tính',
                },
            });
            return { id: postId, grading_status: GRADING_STATUS.FAILED };
        }

        const scoreText = (input.score ?? '').trim();
        if (scoreText === '') {
            throw new ApiException(ResponseCode.MISSING_PARAMETER, 'score is required');
        }
        const score = Number(scoreText);
        if (!Number.isFinite(score) || score < 0 || score > 100) {
            throw new ApiException(
                ResponseCode.INVALID_PARAMETER_VALUE,
                'score must be a number from 0 to 100',
            );
        }

        const detail = (input.detail_mistakes ?? '').slice(0, MAX_DETAIL_LENGTH);

        let resultFile: string | null = null;
        if (file) {
            const looksLikeZip =
                file.buffer.length > 4 &&
                file.buffer[0] === ZIP_MAGIC[0] &&
                file.buffer[1] === ZIP_MAGIC[1];
            if (!looksLikeZip) {
                throw new ApiException(
                    ResponseCode.INVALID_PARAMETER_VALUE,
                    'result_zip must be a zip file',
                );
            }
            try {
                await fs.promises.mkdir(this.resultDir(), { recursive: true });
                await fs.promises.writeFile(this.resultPath(postId), file.buffer);
            } catch (error) {
                console.error('[Grading] Cannot save result zip:', error);
                throw new ApiException(ResponseCode.UPLOAD_FILE_FAILED, 'Upload file failed');
            }
            resultFile = `${postId}.zip`;
        }

        // Ghi trạng thái trước để hai request song song không tạo hai comment điểm.
        const claimed = await this.prisma.post.updateMany({
            where: { id: postId, gradingStatus: { not: GRADING_STATUS.DONE } },
            data: {
                gradingStatus: GRADING_STATUS.DONE,
                gradingError: null,
                gradingResultFile: resultFile,
                gradedAt: new Date(),
            },
        });
        if (claimed.count === 0) {
            throw new ApiException(ResponseCode.ACTION_DONE_PREVIOUSLY, 'Post has been graded');
        }

        await this.prisma.comment.deleteMany({
            where: { postId, authorId: SYSTEM_BOT_USER_ID, score: { not: null } },
        });
        await this.prisma.comment.create({
            data: {
                postId,
                authorId: SYSTEM_BOT_USER_ID,
                score: (Math.round(score * 100) / 100).toString(),
                detailMistakes: detail || null,
            },
        });

        this.eventsGateway.sendToUser(user.id, 'grading_done', {
            post_id: postId,
            score: score.toString(),
        });

        return {
            id: postId,
            grading_status: GRADING_STATUS.DONE,
            has_result_file: resultFile ? '1' : '0',
        };
    }

    /** Chủ bài hoặc GV của khóa học tải lại file zip kết quả (HTML + dữ liệu). */
    async getGradingResult(token: string, postId: string): Promise<StreamableFile> {
        const user = await this.authenticate(token);

        const post = await this.prisma.post.findUnique({ where: { id: postId } });
        if (!post) {
            throw new ApiException(ResponseCode.POST_NOT_FOUND, 'Post not found');
        }

        const isOwner = post.ownerId === user.id;
        const isCourseTeacher =
            user.role === 'GV' && !!post.exerciseId && post.courseId === user.id;
        if (!isOwner && !isCourseTeacher) {
            throw new ApiException(ResponseCode.NOT_ACCESS, 'Not access');
        }
        if (!isOwner && (await this.isBlockedBetween(user.id, post.ownerId))) {
            throw new ApiException(ResponseCode.NOT_ACCESS, 'Not access');
        }
        if (!post.gradingResultFile) {
            throw new ApiException(ResponseCode.NO_DATA, 'No result file');
        }

        const filePath = this.resultPath(post.id);
        if (!fs.existsSync(filePath)) {
            throw new ApiException(ResponseCode.NO_DATA, 'No result file');
        }

        return new StreamableFile(fs.createReadStream(filePath), {
            type: 'application/zip',
            disposition: `attachment; filename="grading-${post.id}.zip"`,
        });
    }
}
