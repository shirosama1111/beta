import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PostsModule } from '../posts/posts.module';
import { GradingController } from './grading.controller.ts';
import { GradingService } from './grading.service.ts';

@Module({
    imports: [PrismaModule, PostsModule],
    controllers: [GradingController],
    providers: [GradingService],
})
export class GradingModule {}
