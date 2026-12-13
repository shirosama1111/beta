import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.ts';
import { User, Conversation } from '@prisma/client';
import { EventsGateway } from '../events/events.gateway.ts';
import { UserStatus } from '../enums/users.enum.ts';
import { IConversationQuery, IConversationCommand } from './conversations.interfaces.ts';
import { ApiException } from '../common/exceptions/api.exception.ts';
import { ResponseCode } from '../enums/response-code.enum.ts';

@Injectable()
export class ConversationsService implements IConversationQuery, IConversationCommand {
    constructor(
        private readonly prisma: PrismaService,
        @Inject(forwardRef(() => EventsGateway))
        private readonly eventsGateway: EventsGateway,
    ) {}

    async getListConversation(user: User, index: number, count: number) {
        const conversations = await this.prisma.conversation.findMany({
            where: {
                OR: [{ partnerAId: user.id }, { partnerBId: user.id }],
                isDeleted: false,
            },
            include: {
                partnerA: true,
                partnerB: true,
            },
            orderBy: {
                createdAt: 'desc',
            },
            skip: index,
            take: count,
        });

        const numNewMessageCount = await this.prisma.message.groupBy({
            by: ['conversationId'],
            where: {
                receiverId: user.id,
                isRead: false,
                isDeleted: false,
            },
        });

        const data = await Promise.all(
            conversations.map(async (conv) => {
                const partner = conv.partnerAId === user.id ? conv.partnerB : conv.partnerA;

                const lastMessage = await this.prisma.message.findFirst({
                    where: { conversationId: conv.id, isDeleted: false },
                    orderBy: { createdAt: 'desc' },
                });

                // const unreadCount = await this.prisma.message.count({
                //     where: {
                //         conversationId: conv.id,
                //         receiverId: user.id,
                //         isRead: false,
                //         isDeleted: false,
                //     },
                // });

                return {
                    id: conv.id,
                    partner: {
                        id: partner?.id ?? '',
                        username: partner?.username ?? '',
                        avatar: partner?.avatar ?? '',
                    },
                    lastmessage: lastMessage
                        ? {
                              message: lastMessage.content ?? '',
                              created: lastMessage.createdAt.toISOString(),
                              unread: lastMessage.isRead ? '0' : '1',
                          }
                        : null,
                    created: conv.createdAt.toISOString(),
                };
            }),
        );

        return {
            data,
            numNewMessage: numNewMessageCount.length.toString(),
        };
    }

    async getConversation(
        user: User,
        index: number,
        count: number,
        partnerId?: string,
        conversationId?: string,
    ) {
        let conversation: (Conversation & { partnerA: User; partnerB: User }) | null = null;

        if (conversationId) {
            conversation = await this.prisma.conversation.findUnique({
                where: { id: conversationId },
                include: { partnerA: true, partnerB: true },
            });
            if (conversation?.isDeleted) {
                conversation = null;
            }
        } else if (partnerId) {
            conversation = await this.prisma.conversation.findFirst({
                where: {
                    OR: [
                        { partnerAId: user.id, partnerBId: partnerId },
                        { partnerAId: partnerId, partnerBId: user.id },
                    ],
                    isDeleted: false,
                },
                include: { partnerA: true, partnerB: true },
            });
        }

        if (!conversation) {
            throw new ApiException(ResponseCode.NO_DATA, 'Conversation not found');
        }

        if (conversation.partnerAId !== user.id && conversation.partnerBId !== user.id) {
            throw new ApiException(ResponseCode.NO_DATA, 'Conversation not found');
        }

        const partner =
            conversation.partnerAId === user.id ? conversation.partnerB : conversation.partnerA;

        let isBlocked = false;
        if (partner) {
            const block = await this.prisma.block.findFirst({
                where: {
                    OR: [
                        { blockerId: user.id, blockedId: partner.id },
                        { blockerId: partner.id, blockedId: user.id },
                    ],
                },
            });
            isBlocked = !!block;
        }

        const messages = await this.prisma.message.findMany({
            where: { conversationId: conversation.id, isDeleted: false },
            orderBy: { createdAt: 'asc' },
            skip: index,
            take: count,
            include: { sender: true, receiver: true },
        });

        return {
            conversation: {
                id: conversation.id,
                partner: {
                    id: partner?.id ?? '',
                    username: partner?.username ?? '',
                    avatar: partner?.avatar ?? '',
                },
                isBlocked: isBlocked ? '1' : '0',
            },
            data: messages.map((m) => ({
                messageId: m.id,
                message: m.content ?? '',
                unread: m.isRead ? '0' : '1',
                created: m.createdAt.toISOString(),
                sender: {
                    id: m.sender?.id ?? '',
                    username: m.sender?.username ?? '',
                    avatar: m.sender?.avatar ?? '',
                },
            })),
        };
    }

    async setReadMessage(user: User, partnerId?: string, conversationId?: string) {
        const conversation = await this.findConversation(user, partnerId, conversationId);

        if (!conversation) {
            throw new ApiException(ResponseCode.NO_DATA, 'Conversation not found');
        }

        await this.prisma.message.updateMany({
            where: {
                conversationId: conversation.id,
                receiverId: user.id,
                isRead: false,
            },
            data: { isRead: true },
        });

        return {};
    }

    async deleteMessage(user: User, messageId: string) {
        const message = await this.prisma.message.findUnique({
            where: { id: messageId },
        });

        if (!message) {
            throw new ApiException(ResponseCode.NO_DATA, 'Message not found');
        }

        if (message.senderId !== user.id) {
            throw new ApiException(
                ResponseCode.NOT_ACCESS,
                'You can only delete your own messages',
            );
        }

        await this.prisma.message.update({
            where: { id: messageId },
            data: { isDeleted: true, content: '' },
        });

        const receiverId = message.senderId === user.id ? message.receiverId : message.senderId;
        const receiver = await this.prisma.user.findUnique({ where: { id: receiverId } });

        this.eventsGateway.emitDeleteMessage(receiverId, {
            sender: {
                id: user.id,
                name: user.username ?? '',
                avatar: user.avatar ?? '',
            },
            receiver: {
                id: receiver?.id ?? receiverId,
                name: receiver?.username ?? '',
                avatar: receiver?.avatar ?? '',
            },
            message_id: messageId,
            content: '',
            created: message.createdAt.toISOString(),
        });

        return {};
    }

    async deleteConversation(user: User, partnerId?: string, conversationId?: string) {
        const conversation = await this.findConversation(user, partnerId, conversationId);

        if (!conversation) {
            throw new ApiException(ResponseCode.NO_DATA, 'Conversation not found');
        }

        await this.prisma.conversation.update({
            where: { id: conversation.id },
            data: { isDeleted: true },
        });

        await this.prisma.message.updateMany({
            where: { conversationId: conversation.id },
            data: { isDeleted: true },
        });

        return {};
    }

    async setSendMessage(
        user: User,
        messageContent: string,
        partnerId?: string,
        conversationId?: string,
    ) {
        let conversation = await this.findConversation(user, partnerId, conversationId);

        if (!conversation && partnerId) {
            const partner = await this.prisma.user.findUnique({ where: { id: partnerId } });
            if (!partner || partner.status === UserStatus.LOCKED) {
                throw new ApiException(ResponseCode.NO_DATA, 'Partner not found');
            }

            const isBlocked = await this.prisma.block.findFirst({
                where: {
                    OR: [
                        { blockerId: user.id, blockedId: partner.id },
                        { blockerId: partner.id, blockedId: user.id },
                    ],
                },
            });
            if (isBlocked) {
                throw new ApiException(ResponseCode.NOT_ACCESS, 'Cannot send message to this user');
            }

            const existingConversation = await this.prisma.conversation.findFirst({
                where: {
                    OR: [
                        { partnerAId: user.id, partnerBId: partner.id },
                        { partnerAId: partner.id, partnerBId: user.id },
                    ],
                },
            });

            if (existingConversation) {
                conversation = await this.prisma.conversation.update({
                    where: { id: existingConversation.id },
                    data: { isDeleted: false },
                });
            } else {
                conversation = await this.prisma.conversation.create({
                    data: {
                        partnerAId: user.id,
                        partnerBId: partner.id,
                    },
                });
            }
        } else if (!conversation) {
            throw new ApiException(ResponseCode.NO_DATA, 'Conversation not found');
        }

        const receiverId =
            conversation.partnerAId === user.id ? conversation.partnerBId : conversation.partnerAId;

        const savedMessage = await this.prisma.message.create({
            data: {
                conversationId: conversation.id,
                senderId: user.id,
                receiverId: receiverId,
                content: messageContent,
                isRead: false,
            },
        });

        const receiver = await this.prisma.user.findUnique({ where: { id: receiverId } });

        this.eventsGateway.sendNewMessage(receiverId, {
            sender: {
                id: user.id,
                name: user.username ?? '',
                avatar: user.avatar ?? '',
            },
            receiver: {
                id: receiver?.id ?? receiverId,
                name: receiver?.username ?? '',
                avatar: receiver?.avatar ?? '',
            },
            message_id: savedMessage.id,
            content: savedMessage.content ?? '',
            created: savedMessage.createdAt.toISOString(),
        });

        try {
            let pushSetting = await this.prisma.pushSetting.findUnique({
                where: { userId: receiverId },
            });
            if (!pushSetting) {
                pushSetting = await this.prisma.pushSetting.upsert({
                    where: { userId: receiverId },
                    update: {},
                    create: { userId: receiverId },
                });
            }
            const canSend = pushSetting && pushSetting.notificationOn === 1;

            if (canSend) {
                const notification = await this.prisma.notification.create({
                    data: {
                        userId: receiverId,
                        actorId: user.id,
                        type: 'message',
                        objectId: savedMessage.conversationId,
                        title: `${user.username || 'Người dùng'} đã gửi tin nhắn cho bạn`,
                        avatar: user.avatar,
                        groupType: 1,
                        isRead: false,
                    },
                });

                this.eventsGateway.sendPushNotification(receiverId, {
                    type: notification.type,
                    object_id: notification.objectId,
                    title: notification.title,
                    notificationId: notification.id,
                    created: notification.createdAt.toISOString(),
                    avatar: notification.avatar,
                    group: notification.groupType.toString(),
                    read: '0',
                });
            }
        } catch (error) {
            console.error('Lỗi khi gửi thông báo tin nhắn', error);
        }

        return {
            messageId: savedMessage.id,
            conversationId: conversation.id,
            createdAt: savedMessage.createdAt.toISOString(),
        };
    }

    private async findConversation(user: User, partnerId?: string, conversationId?: string) {
        if (conversationId) {
            return this.prisma.conversation.findFirst({
                where: {
                    id: conversationId,
                    isDeleted: false,
                    OR: [{ partnerAId: user.id }, { partnerBId: user.id }],
                },
            });
        }

        if (partnerId) {
            return this.prisma.conversation.findFirst({
                where: {
                    OR: [
                        { partnerAId: user.id, partnerBId: partnerId },
                        { partnerAId: partnerId, partnerBId: user.id },
                    ],
                    isDeleted: false,
                },
            });
        }

        return null;
    }
}
