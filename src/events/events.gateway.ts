import {
    WebSocketGateway,
    WebSocketServer,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnGatewayInit,
    SubscribeMessage,
    MessageBody,
    ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service.ts';
import { ConversationsService } from '../conversations/conversations.service.ts';
import { UserStatus } from '../enums/users.enum.ts';
import fetch from 'node-fetch';

@WebSocketGateway({
    cors: {
        origin: '*',
    },
})
export class EventsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer()
    server: Server;

    private logger: Logger = new Logger('EventsGateway');

    private connectedUsers = new Map<string, Set<string>>();
    private socketToUserId = new Map<string, string>();
    private socketTimeouts = new Map<string, NodeJS.Timeout>();
    private socketLastActive = new Map<string, number>();

    constructor(
        private prisma: PrismaService,
        private moduleRef: ModuleRef,
    ) {}

    private get conversationsService(): ConversationsService {
        return this.moduleRef.get(ConversationsService, { strict: false });
    }

    afterInit(_server: Server) {
        this.logger.log('EventsGateway initialized');
    }

    async handleConnection(client: Socket, ..._args: any[]) {
        this.logger.log(`Client connected: ${client.id}`);
        const token =
            (client.handshake.auth?.token as string | undefined) ||
            (client.handshake.query.token as string | undefined);

        if (!token) {
            client.emit('connection_error', { message: 'Not authenticated' });
            client.disconnect(true);
            return;
        }

        const user = await this.prisma.user.findFirst({ where: { token } });
        if (!user || user.status === UserStatus.LOCKED) {
            client.emit('connection_error', { message: 'Not authenticated' });
            client.disconnect(true);
            return;
        }

        const userSockets = this.connectedUsers.get(user.id) ?? new Set<string>();
        userSockets.add(client.id);
        this.connectedUsers.set(user.id, userSockets);
        this.socketToUserId.set(client.id, user.id);
        this.socketLastActive.set(client.id, Date.now());

        try {
            await this.prisma.user.update({
                where: { id: user.id },
                data: { online: true },
            });
        } catch (error) {
            this.logger.warn(`Could not update online status for ${user.id}: ${String(error)}`);
        }

        const timeout = setTimeout(() => {
            this.logger.warn(`Connection timeout for ${client.id}`);
            client.emit('connection_timeout', { message: 'Timeout waiting for joinchat' });
            client.disconnect();
        }, 200000); // 200s timeout

        this.socketTimeouts.set(client.id, timeout);
    }

    async handleDisconnect(client: Socket) {
        this.logger.log(`Client disconnected: ${client.id}`);
        const userId = this.socketToUserId.get(client.id);

        if (userId) {
            const userSockets = this.connectedUsers.get(userId);
            userSockets?.delete(client.id);
            if (!userSockets || userSockets.size === 0) {
                this.connectedUsers.delete(userId);
                try {
                    await this.prisma.user.update({
                        where: { id: userId },
                        data: { online: false },
                    });
                } catch (error) {
                    this.logger.warn(
                        `Could not update offline status for ${userId}: ${String(error)}`,
                    );
                }
            }
            this.socketToUserId.delete(client.id);
        }

        const timeout = this.socketTimeouts.get(client.id);
        if (timeout) {
            clearTimeout(timeout);
            this.socketTimeouts.delete(client.id);
        }
        this.socketLastActive.delete(client.id);
    }

    @SubscribeMessage('available')
    handleAvailable(@MessageBody() data: any, @ConnectedSocket() client: Socket) {
        this.socketLastActive.set(client.id, Date.now());
    }

    @SubscribeMessage('disconnect')
    handleDisconnectEvent(@MessageBody() data: any, @ConnectedSocket() client: Socket) {
        client.disconnect();
    }

    @SubscribeMessage('joinchat')
    async handleJoinChat(@MessageBody() data: any, @ConnectedSocket() client: Socket) {
        const timeout = this.socketTimeouts.get(client.id);
        if (timeout) {
            clearTimeout(timeout);
            this.socketTimeouts.delete(client.id);
        }
        const conversationId = data?.conversationId || data?.data?.conversationId;
        if (conversationId) {
            const userId = this.socketToUserId.get(client.id);
            if (!userId) {
                client.emit('connection_error', { message: 'Not authenticated' });
                return;
            }

            const conversation = await this.prisma.conversation.findFirst({
                where: {
                    id: conversationId,
                    isDeleted: false,
                    OR: [{ partnerAId: userId }, { partnerBId: userId }],
                },
            });
            if (!conversation) {
                client.emit('connection_error', {
                    message: 'Conversation not found or not accessible',
                });
                return;
            }
            void client.join(`room_${conversationId}`);
        }
    }

    @SubscribeMessage('send')
    async handleSend(@MessageBody() data: any, @ConnectedSocket() client: Socket) {
        console.log('--- handleSend called!', data);
        const userId = this.socketToUserId.get(client.id);
        console.log('--- handleSend userId:', userId);
        if (!userId) {
            client.emit('connection_error', { message: 'Not authenticated' });
            return;
        }

        try {
            const user = await this.prisma.user.findUnique({ where: { id: userId } });
            console.log('--- handleSend user found:', user?.id);
            if (!user) {
                return;
            }

            const res = await this.conversationsService.setSendMessage(
                user,
                data?.message || data?.data?.message,
                data?.partnerId || data?.data?.partnerId,
                data?.conversationId || data?.data?.conversationId,
            );
            console.log('--- setSendMessage success:', res);
        } catch (error: any) {
            console.error('--- error in handleSend:', error);
            client.emit('connection_error', { message: error.message || 'Cannot send message' });
        }
    }

    @SubscribeMessage('deletemessage')
    async handleDeleteMessage(@MessageBody() data: any, @ConnectedSocket() client: Socket) {
        const userId = this.socketToUserId.get(client.id);
        if (!userId) {
            return;
        }

        const messageId = data?.messageId || data?.data?.messageId;
        if (!messageId) {
            return;
        }

        try {
            const user = await this.prisma.user.findUnique({ where: { id: userId } });
            if (!user) {
                return;
            }
            await this.conversationsService.deleteMessage(user, messageId);
        } catch (error: any) {
            client.emit('connection_error', { message: error.message || 'Cannot delete message' });
        }
    }

    @SubscribeMessage('reconnecting')
    async handleReconnecting(@MessageBody() data: any, @ConnectedSocket() client: Socket) {
        const token =
            data?.token ||
            (client.handshake.auth?.token as string | undefined) ||
            (client.handshake.query.token as string | undefined);
        if (!token) {
            client.emit('reconnect_attempt');
            return;
        }

        try {
            const user = await this.prisma.user.findFirst({ where: { token } });
            if (!user || user.status === UserStatus.LOCKED) {
                client.emit('reconnect_attempt');
                return;
            }

            this.socketToUserId.set(client.id, user.id);
            const userSockets = this.connectedUsers.get(user.id) ?? new Set<string>();
            userSockets.add(client.id);
            this.connectedUsers.set(user.id, userSockets);
            this.socketLastActive.set(client.id, Date.now());
        } catch {
            client.emit('reconnect_attempt');
        }
    }

    public sendToUser(userId: string, event: string, data: any) {
        const socketIds = this.connectedUsers.get(userId);
        if (socketIds && socketIds.size > 0) {
            for (const socketId of socketIds) {
                this.server.to(socketId).emit(event, data);
            }
        } else {
            this.logger.warn(`User ${userId} is not connected, cannot send event ${event}`);
        }
    }

    public sendNewMessage(receiverId: string, messagePayload: any) {
        this.sendToUser(receiverId, 'onmessage', messagePayload);
    }

    public emitDeleteMessage(receiverId: string, payload: any) {
        this.sendToUser(receiverId, 'deletemessage', payload);
    }

    public sendPushNotification(receiverId: string, notificationPayload: any) {
        this.sendToUser(receiverId, 'push_notification', notificationPayload);
        void this.sendFcmPush(receiverId, notificationPayload);
    }

    private async sendFcmPush(receiverId: string, notificationPayload: any) {
        const serverKey =
            process.env.FCM_SERVER_KEY ||
            process.env.FIREBASE_SERVER_KEY ||
            process.env.FCM_LEGACY_SERVER_KEY;
        if (!serverKey) {
            return;
        }

        try {
            const devices = await this.prisma.device.findMany({
                where: { userId: receiverId },
                select: { devToken: true },
            });
            const tokens = devices
                .map((device: { devToken: string }) => device.devToken)
                .filter((token: string) => token && token.trim().length > 0);
            if (tokens.length === 0) {
                return;
            }

            const response = await fetch('https://fcm.googleapis.com/fcm/send', {
                method: 'POST',
                headers: {
                    Authorization: `key=${serverKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    registration_ids: Array.from(new Set(tokens)),
                    notification: {
                        title: notificationPayload.title || 'Thông báo',
                        body: notificationPayload.title || '',
                    },
                    data: Object.fromEntries(
                        Object.entries(notificationPayload).map(([key, value]) => [
                            key,
                            value === null || value === undefined
                                ? ''
                                : typeof value === 'string' ||
                                    typeof value === 'number' ||
                                    typeof value === 'boolean'
                                  ? String(value)
                                  : '',
                        ]),
                    ),
                }),
            });

            if (!response.ok) {
                this.logger.warn(`FCM request failed with HTTP ${response.status}`);
            }
        } catch (error) {
            this.logger.warn(`Could not send FCM push notification: ${String(error)}`);
        }
    }
}
