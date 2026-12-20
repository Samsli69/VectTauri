/**
 * ============================================================================
 * LOREBASE BENCH — WHAT IT READS AND CALLS
 * ============================================================================
 * The open chat, its books, LoreBase's dry pick and the judge, as the bench runner reaches them. The runner loads this
 * module on demand, so its own logic is tested with fakes in place of these.
 * ============================================================================
 */
import { chatMessages } from '../../shared/chat-messages.js';
import { judgeScene } from './lorebase-bench-judge.js';
import { lockTarget } from './lorebase-chat-books.js';
import { resolveLoreBaseLlmConfig } from './lorebase-connection.js';
import { pickForScene, readBenchBooks } from './lorebase-reply.js';
import { sceneMessagesAt } from './lorebase-scene.js';
import { replyModel } from './lorebase-setup.js';

/**
 * The bench's reads and calls on the open chat.
 * @returns {import('./lorebase-bench-runner.js').BenchSeams}
 */
export function benchSeams() {
    return {
        chat: chatMessages,
        chatId: () => lockTarget().chatId,
        sceneAt: sceneMessagesAt,
        readBooks: readBenchBooks,
        pick: pickForScene,
        judge: judgeScene,
        judgeConnection: resolveLoreBaseLlmConfig,
        modelProblem: settings => replyModel(settings).problem,
    };
}
