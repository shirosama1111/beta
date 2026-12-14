import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class GetGradingTasksDto {
    @IsString()
    @IsNotEmpty()
    token: string;

    @IsOptional()
    @IsString()
    index?: string;

    @IsOptional()
    @IsString()
    count?: string;
}

export class GetTeacherPoseDto {
    @IsString()
    @IsNotEmpty()
    token: string;

    /** ID bài viết chuẩn của GV (exercise_id mà HV nộp bài). */
    @IsString()
    @IsNotEmpty()
    id: string;
}

export class SetTeacherPoseDto {
    @IsString()
    @IsNotEmpty()
    token: string;

    @IsString()
    @IsNotEmpty()
    id: string;

    /** JSON string. Có thể thay bằng file `pose_file` (multipart) nếu dữ liệu lớn. */
    @IsOptional()
    @IsString()
    time_series_poses?: string;
}

export class SubmitGradingResultDto {
    @IsString()
    @IsNotEmpty()
    token: string;

    /** ID bài nộp của HV. */
    @IsString()
    @IsNotEmpty()
    id: string;

    @IsOptional()
    @IsIn(['success', 'failed'])
    status?: string;

    @IsOptional()
    @IsString()
    score?: string;

    @IsOptional()
    @IsString()
    detail_mistakes?: string;

    @IsOptional()
    @IsString()
    error?: string;
}

export class GetGradingResultDto {
    @IsString()
    @IsNotEmpty()
    token: string;

    @IsString()
    @IsNotEmpty()
    id: string;
}
