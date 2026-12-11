import {
  limitToLast,
  onValue,
  push,
  query,
  ref,
  serverTimestamp,
  update,
  type DataSnapshot,
} from 'firebase/database';
import type { ChatMessage } from '../types/nyrplay';
import { getFirebaseRtdb } from './firebase';
import { censorChatMessage } from './badwords';
import { isAdminEmail, sanitizeListeningTier } from '../utils/listeningTiers';
import {
  CHAT_COOLDOWN_MS,
  getCooldownStatus,
  sanitizeHttpsUrl,
  sanitizeSafeText,
} from '../utils/profileCooldowns';

export type ChatConnectionStatus = 'connected' | 'connecting' | 'unconfigured' | 'error';

export function subscribeGlobalChat(
  channel: ChatMessage['channel'],
  onMessages: (messages: ChatMessage[]) => void,
  onStatus?: (status: ChatConnectionStatus) => void
): () => void {
  const db = getFirebaseRtdb();
  if (!db) {
    onStatus?.('unconfigured');
    onMessages([]);
    return () => {};
  }

  onStatus?.('connecting');
  const chatQuery = query(ref(db, `global_chats/${channel}`), limitToLast(140));

  const unsubscribe = onValue(
    chatQuery,
    (snapshot: DataSnapshot) => {
      const list: ChatMessage[] = [];
      snapshot.forEach((child) => {
        const val = child.val() as Record<string, unknown> | null;
        if (!val || typeof val.text !== 'string') return;
        const cleanText = sanitizeSafeText(val.text, 800);
        if (!cleanText) return;
        const admin = Boolean(val.isAdmin);
        const createdAt =
          typeof val.createdAt === 'number' && Number.isFinite(val.createdAt)
            ? val.createdAt
            : Date.now();
        list.push({
          id: child.key || `msg-${createdAt}-${list.length}`,
          channel,
          uid: typeof val.uid === 'string' ? val.uid : undefined,
          author:
            typeof val.author === 'string' && sanitizeSafeText(val.author, 80)
              ? sanitizeSafeText(val.author, 80)
              : 'Listener',
          tier: admin
            ? 'ADMIN'
            : sanitizeListeningTier(typeof val.tier === 'string' ? val.tier : undefined, false),
          isAdmin: admin,
          avatar: sanitizeHttpsUrl(typeof val.avatar === 'string' ? val.avatar : ''),
          text: censorChatMessage(cleanText).text,
          createdAt,
        });
      });
      list.sort((a, b) => a.createdAt - b.createdAt);
      onMessages(list);
      onStatus?.('connected');
    },
    (error) => {
      console.warn('Global chat listener error:', error);
      onStatus?.('error');
    }
  );

  return () => unsubscribe();
}

export function subscribeChatCooldown(
  uid: string | null | undefined,
  onCooldownUntil: (unlockAtMs: number) => void
): () => void {
  const db = getFirebaseRtdb();
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!db || !cleanUid) {
    onCooldownUntil(0);
    return () => {};
  }

  const cooldownRef = ref(db, `chat_cooldowns/${cleanUid}`);
  const unsubscribe = onValue(
    cooldownRef,
    (snapshot: DataSnapshot) => {
      const val = snapshot.val();
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        const status = getCooldownStatus(val, CHAT_COOLDOWN_MS);
        onCooldownUntil(status.allowed ? 0 : status.unlockAtMs);
      } else {
        onCooldownUntil(0);
      }
    },
    () => {
      // Ignore permission/offline read errors safely
    }
  );

  return () => unsubscribe();
}

export async function publishGlobalChatMessage(
  channel: ChatMessage['channel'],
  payload: {
    uid: string;
    email?: string;
    author: string;
    tier: string;
    isAdmin?: boolean;
    avatar: string;
    text: string;
  }
): Promise<boolean> {
  const db = getFirebaseRtdb();
  if (!db) return false;
  const cleanUid = typeof payload.uid === 'string' ? payload.uid.trim() : '';
  if (!cleanUid) return false;

  const cleanText = sanitizeSafeText(payload.text, 800);
  if (!cleanText) return false;
  const censoredText = censorChatMessage(cleanText).text;
  if (!censoredText) return false;

  const cleanAuthor = sanitizeSafeText(payload.author || 'Listener', 80) || 'Listener';
  const admin = Boolean(payload.isAdmin || isAdminEmail(payload.email));
  const safeTier = admin ? 'ADMIN' : sanitizeListeningTier(payload.tier, false);
  const safeAvatar = sanitizeHttpsUrl(payload.avatar);

  const messagesRef = ref(db, `global_chats/${channel}`);
  const newMsgRef = push(messagesRef);
  const msgKey = newMsgRef.key;
  if (!msgKey) return false;

  await update(ref(db), {
    [`global_chats/${channel}/${msgKey}`]: {
      uid: cleanUid,
      author: cleanAuthor,
      tier: safeTier,
      isAdmin: admin,
      avatar: safeAvatar,
      text: censoredText,
      createdAt: serverTimestamp(),
    },
    [`chat_cooldowns/${cleanUid}`]: serverTimestamp(),
  });
  return true;
}
