import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module.ts';
import { UsersModule } from './users/users.module.ts';
import { NotificationsModule } from './notifications/notifications.module.ts';
import { DevicesModule } from './devices/devices.module.ts';
import { ConversationsModule } from './conversations/conversations.module.ts';
import { EventsModule } from './events/events.module.ts';
import { PostsModule } from './posts/posts.module.ts';
import { AuthModule } from './auth/auth.module.ts';
import { SettingsModule } from './settings/settings.module.ts';
import { CoursesModule } from './courses/courses.module.ts';
import { SearchModule } from './search/search.module.ts';
import { GradingModule } from './grading/grading.module.ts';

@Module({
    imports: [
        SearchModule,
        ConfigModule.forRoot({
            isGlobal: true,
            envFilePath: '.env',
        }),
        PrismaModule,
        EventsModule,
        AuthModule,
        UsersModule,
        NotificationsModule,
        DevicesModule,
        ConversationsModule,
        PostsModule,
        SettingsModule,
        CoursesModule,
        GradingModule,
    ],
})
export class AppModule {}
