// Reaches each person who has to pay, on their own phone.
//   - Telegram (real): set TELEGRAM_BOT_TOKEN. A relative scans a QR code, which opens the bot with a
//     join code; from then on their jobs arrive as Telegram messages with a Pay button and an
//     "I can't pay" button. Long polling, so no public webhook is needed.
//   - Web page (always): /r/<code> shows the same jobs live, for anyone without Telegram.
import * as crypto from 'node:crypto';
import { Store } from './store';
import { publicUrl } from '../systems/common';

const TG = 'https://api.telegram.org/bot';

export class Relay {
  private offset = 0;
  private botName = '';
  private stopped = false;
  onCant: (itemKey: string, who: string) => void = () => {};

  constructor(private store: Store, private token = process.env.TELEGRAM_BOT_TOKEN ?? '') {}

  get telegram(): boolean { return !!this.token; }
  get bot(): string { return this.botName; }

  /** Everyone who has to act gets a join code (stable across restarts). */
  person(name: string) {
    const R = this.store.state.live.relatives;
    if (!R[name]) { R[name] = { code: crypto.randomBytes(9).toString('base64url'), inbox: [] }; this.store.save(); }
    return R[name];
  }
  byCode(code: string): [string, ReturnType<Relay['person']>] | null {
    for (const [n, r] of Object.entries(this.store.state.live.relatives)) if (r.code === code) return [n, r];
    return null;
  }
  joinLinks(name: string) {
    const r = this.person(name);
    return { web: `${publicUrl()}/r/${r.code}`, telegram: this.botName ? `https://t.me/${this.botName}?start=${r.code}` : null };
  }

  notify(name: string, text: string, payUrl?: string, itemKey?: string): void {
    const r = this.person(name);
    r.inbox.push({ at: new Date().toISOString(), text, ...(payUrl ? { payUrl } : {}), ...(itemKey ? { itemKey } : {}) });
    r.inbox = r.inbox.slice(-30);
    this.store.save();
    if (r.chatId && this.token) {
      const buttons: any[] = [];
      // Telegram only opens https links; without a tunnel the link is in the text instead.
      if (payUrl && payUrl.startsWith('https://')) buttons.push({ text: '💳 Pay now', url: payUrl });
      if (itemKey) buttons.push({ text: "I can't pay", callback_data: `cant:${itemKey}`.slice(0, 64) });
      void this.call('sendMessage', { chat_id: r.chatId, text: payUrl && !payUrl.startsWith('https://') ? `${text}\n${payUrl}` : text, ...(buttons.length ? { reply_markup: { inline_keyboard: [buttons] } } : {}) });
    }
  }

  private async call(method: string, body: unknown): Promise<any> {
    try {
      const r = await fetch(`${TG}${this.token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(35000) });
      return await r.json();
    } catch { return null; }
  }

  async start(): Promise<void> {
    if (!this.token) return;
    const me = await this.call('getMe', {});
    if (!me?.ok) { console.log('[relay] Telegram token rejected or Telegram unreachable; relatives use the web page.'); return; }
    this.botName = me.result.username;
    console.log(`[relay] Telegram bot @${this.botName} is listening.`);
    void this.loop();
  }
  stop(): void { this.stopped = true; }

  private async loop(): Promise<void> {
    while (!this.stopped) {
      const u = await this.call('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      if (!u?.ok) { await new Promise(r => setTimeout(r, 3000)); continue; }
      for (const x of u.result) {
        this.offset = x.update_id + 1;
        try { await this.handle(x); } catch { /* one bad update never stops the bot */ }
      }
    }
  }

  private async handle(x: any): Promise<void> {
    const msg = x.message;
    if (msg?.text?.startsWith('/start')) {
      const code = msg.text.split(' ')[1] ?? '';
      const hit = this.byCode(code);
      if (!hit) { await this.call('sendMessage', { chat_id: msg.chat.id, text: 'Scan the QR code on the Curefund screen to join your family.' }); return; }
      const [name, r] = hit;
      r.chatId = msg.chat.id; this.store.save();
      await this.call('sendMessage', { chat_id: msg.chat.id, text: `Hi ${name}. You're linked to Curefund for this hospital admission. Your jobs will arrive here. (Test mode: no real money moves.)` });
      for (const m of r.inbox.slice(-3)) await this.call('sendMessage', { chat_id: msg.chat.id, text: m.payUrl ? `${m.text}\n${m.payUrl}` : m.text });
      return;
    }
    const cb = x.callback_query;
    if (cb?.data?.startsWith('cant:')) {
      const name = Object.entries(this.store.state.live.relatives).find(([, r]) => r.chatId === cb.message?.chat?.id)?.[0] ?? 'A relative';
      this.onCant(cb.data.slice(5), name);
      await this.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'Noted. Curefund is re-planning.' });
    }
  }
}
