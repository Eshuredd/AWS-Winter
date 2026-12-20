// "Get bus 027’s warning on Telegram": opens our bot with /start <tag>. The tag is hashed from this page’s session
// (the session is the lock credential, so it stays here); the webhook links the chat, the warn Lambda sends to it.
export async function telegramLink(bot, session) {
  if (!bot) return null;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(session)));
  const tag = [...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `https://t.me/${bot}?start=${tag}`;
}
