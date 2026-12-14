import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserContext, Locator, Page, TestInfo } from '@playwright/test';
import { OUTPUT_DIR } from '../playwright.demo.config';

/** Overlay drawn inside the recorded page: cursor, caption, title card. Never touches the app's DOM. */
const OVERLAY = String.raw`
(() => {
  const css = ${'`'}
  #demo-cursor{position:fixed;z-index:2147483647;pointer-events:none;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;background:color-mix(in srgb,var(--demo-cursor) 35%,transparent);border:2px solid var(--demo-cursor);box-shadow:0 0 0 1px rgba(0,0,0,.45);transition:transform .12s;left:-60px;top:-60px}
  #demo-caption{position:fixed;z-index:2147483646;pointer-events:none;left:32px;bottom:32px;max-width:760px;padding:18px 26px;border-radius:18px;background:rgba(20,17,43,.86);backdrop-filter:blur(10px);color:#f4f1ff;font:500 24px/1.35 'Be Vietnam Pro',system-ui,sans-serif;box-shadow:0 18px 50px rgba(10,8,30,.35);opacity:0;transform:translateY(10px);transition:opacity .35s,transform .35s}
  #demo-caption.on{opacity:1;transform:none}
  #demo-caption.top{bottom:auto;top:96px}
  #demo-caption b{display:block;margin-bottom:6px;color:#f2a477;font:700 15px/1 'Be Vietnam Pro',system-ui,sans-serif;letter-spacing:.14em}
  #demo-card{position:fixed;z-index:2147483645;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;background:radial-gradient(1200px 700px at 50% 40%,#2a2457,#120f26);color:#f4f1ff;font-family:'Be Vietnam Pro',system-ui,sans-serif;opacity:0;pointer-events:none;transition:opacity .6s}
  #demo-card.on{opacity:1}
  #demo-card h1{margin:0;font-size:84px;font-weight:700;letter-spacing:.06em}
  #demo-card p{margin:0;max-width:1100px;text-align:center;font-size:30px;line-height:1.4;color:#cfc8f0}
  #demo-card small{font-size:18px;letter-spacing:.2em;color:#f2a477;font-weight:700}
  ${'`'};
  // about:blank and setContent pages have no sessionStorage: the caption just does not persist there.
  const safe = (fn) => { try { return fn(); } catch { return null; } };
  const mount = () => {
    if (document.getElementById('demo-cursor')) return;
    const style = document.createElement('style');
    style.textContent = css;
    document.documentElement.style.setProperty('--demo-cursor', window.__demoCursor);
    document.head.appendChild(style);
    for (const id of ['demo-cursor', 'demo-caption', 'demo-card']) {
      const el = document.createElement('div');
      el.id = id;
      document.body.appendChild(el);
    }
    const cursor = document.getElementById('demo-cursor');
    addEventListener('mousemove', (e) => { cursor.style.left = e.clientX + 'px'; cursor.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', () => (cursor.style.transform = 'scale(.7)'), true);
    addEventListener('mouseup', () => (cursor.style.transform = 'scale(1)'), true);
    const saved = safe(() => sessionStorage.getItem('demo:caption'));
    if (saved) window.__demo.caption(...JSON.parse(saved));
  };
  window.__demo = {
    caption(kicker, text, place) {
      mount();
      safe(() => sessionStorage.setItem('demo:caption', JSON.stringify([kicker, text, place])));
      const el = document.getElementById('demo-caption');
      if (!el) return;
      if (!text) { el.className = ''; safe(() => sessionStorage.removeItem('demo:caption')); return; }
      el.innerHTML = '';
      const b = document.createElement('b');
      b.textContent = kicker;
      el.append(b, text);
      el.className = 'on' + (place === 'top' ? ' top' : '');
    },
    card(kicker, title, text, image) {
      mount();
      const el = document.getElementById('demo-card');
      el.innerHTML = '';
      if (image) {
        const img = document.createElement('img');
        img.src = image;
        img.style.cssText = 'width:320px;height:320px;border-radius:20px;background:#fff;padding:18px;image-rendering:pixelated';
        el.appendChild(img);
      }
      const parts = [['small', kicker], ['h1', title], ['p', text]];
      for (const [tag, value] of parts) {
        if (!value) continue;
        const node = document.createElement(tag);
        node.textContent = value;
        el.appendChild(node);
      }
      el.className = 'on';
    },
    hideCard() { document.getElementById('demo-card').className = ''; },
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', mount);
  else mount();
})();
`;

/** Tokens, signatures and passwords never reach a log file. */
export const redact = (text: string): string =>
  text
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt]')
    .replace(/(Bearer\s+)\S+/gi, '$1[redacted]')
    .replace(/("?(password|token|secret|signature)"?\s*[:=]\s*)"[^"]*"/gi, '$1"[redacted]"');

export interface StageOptions {
  /** File-safe name of the clip, e.g. `03-concurrency-a`. */
  name: string;
  viewport?: { width: number; height: number };
  /** Cursor colour, to tell two sessions apart. */
  cursor?: string;
  storageState?: Awaited<ReturnType<BrowserContext['storageState']>>;
  /** Where captions sit; 'top' keeps sticky bottom bars (and their notices) visible. */
  captionAt?: 'top' | 'bottom';
  /** Override the project's choice, e.g. for an off-camera sign-in. */
  record?: boolean;
}

/**
 * One browser session of a scenario. In the `record` project it records a video, draws a cursor
 * and captions and moves like a person; in `run` it does the same steps at full speed.
 */
export class Stage {
  readonly problems: string[] = [];
  private readonly log: string[] = [];

  private constructor(
    readonly context: BrowserContext,
    readonly page: Page,
    readonly recording: boolean,
    private readonly captions: boolean,
    private readonly options: StageOptions,
    private readonly testInfo: TestInfo,
  ) {}

  static async open(browser: Browser, testInfo: TestInfo, options: StageOptions): Promise<Stage> {
    const recording = options.record ?? Boolean(testInfo.project.metadata.record);
    const viewport = options.viewport ?? { width: 1920, height: 1080 };
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      locale: testInfo.project.use.locale,
      timezoneId: testInfo.project.use.timezoneId,
      viewport,
      storageState: options.storageState,
      ...(recording
        ? { recordVideo: { dir: join(OUTPUT_DIR, 'raw', options.name), size: viewport } }
        : {}),
    });
    await context.addInitScript(
      `window.__demoCursor = '${options.cursor ?? '#ffffff'}';${OVERLAY}`,
    );
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const stage = new Stage(
      context,
      page,
      recording,
      recording && process.env.DEMO_CAPTIONS !== '0',
      options,
      testInfo,
    );
    stage.watch();
    return stage;
  }

  /** Browser errors and failed requests: logged (redacted), and failing the scenario at the end. */
  private watch(): void {
    const stamp = () => new Date().toISOString().slice(11, 23);
    this.page.on('console', (msg) => {
      this.log.push(`${stamp()} console.${msg.type()} ${redact(msg.text())}`);
      // Chromium also logs every 4xx as 'Failed to load resource' (a guest's session probe is a
      // 401 by design); real server failures are caught from the responses below.
      if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource'))
        this.problems.push(`console: ${redact(msg.text())}`);
    });
    this.page.on('pageerror', (error) => {
      this.log.push(`${stamp()} pageerror ${redact(error.message)}`);
      this.problems.push(`page error: ${redact(error.message)}`);
    });
    this.page.on('requestfailed', (request) => {
      const url = new URL(request.url());
      // Leaving a page cancels its pending requests (posters, sockets): that is not a failure.
      if (request.failure()?.errorText === 'net::ERR_ABORTED') return;
      this.log.push(`${stamp()} requestfailed ${request.method()} ${url.origin}${url.pathname}`);
      this.problems.push(`request failed: ${request.method()} ${url.pathname}`);
    });
    this.page.on('response', (response) => {
      if (response.status() < 500) return;
      const url = new URL(response.url());
      this.log.push(`${stamp()} HTTP ${response.status()} ${url.origin}${url.pathname}`);
      this.problems.push(`HTTP ${response.status()} ${url.pathname}`);
    });
  }

  /** An intentional presentation pause; nothing waits for it in the `run` project. */
  async hold(ms: number): Promise<void> {
    if (this.recording) await this.page.waitForTimeout(ms);
  }

  async caption(
    kicker: string,
    text: string,
    place: 'top' | 'bottom' = this.options.captionAt ?? 'bottom',
  ): Promise<void> {
    if (!this.captions) return;
    await this.page.evaluate(
      ([k, t, p]) => (window as unknown as DemoWindow).__demo.caption(k, t, p),
      [kicker, text, place] as const,
    );
  }

  async clearCaption(): Promise<void> {
    if (this.captions) await this.caption('', '');
  }

  /** A full-screen title card over the page, shown for `ms`, then faded out. */
  async card(
    kicker: string,
    title: string,
    text: string,
    ms = 3200,
    image?: string,
  ): Promise<void> {
    if (!this.captions) return;
    await this.page.evaluate(
      ([k, t, x, i]) => (window as unknown as DemoWindow).__demo.card(k, t, x, i),
      [kicker, title, text, image] as const,
    );
    await this.page.waitForTimeout(ms);
    await this.page.evaluate(() => (window as unknown as DemoWindow).__demo.hideCard());
    await this.page.waitForTimeout(700);
  }

  async moveTo(target: Locator): Promise<void> {
    if (!this.recording) return;
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) return;
    await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 22 });
    await this.page.waitForTimeout(200);
  }

  async click(target: Locator): Promise<void> {
    await this.moveTo(target);
    await target.click();
    await this.hold(500);
  }

  async type(target: Locator, text: string): Promise<void> {
    if (!this.recording) return target.fill(text);
    await this.click(target);
    await target.pressSequentially(text, { delay: 35 });
  }

  /** Back to the top of the page (a new page can open where the last one was scrolled). */
  async top(): Promise<void> {
    await this.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  }

  /** Smooth scroll by `dy` pixels (recording), or a plain jump. */
  async scroll(dy: number): Promise<void> {
    if (!this.recording) return;
    for (let i = 0; i < 14; i++) {
      await this.page.mouse.wheel(0, dy / 14);
      await this.page.waitForTimeout(35);
    }
    await this.page.waitForTimeout(400);
  }

  async screenshot(name: string): Promise<string> {
    const dir = join(OUTPUT_DIR, 'screenshots', this.testInfo.project.name);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${name}.png`);
    await this.page.screenshot({ path });
    return path;
  }

  /** Closes the session (which finalises its video) and files the clip and the log. */
  async close(): Promise<void> {
    const video = this.page.video();
    await this.context.close();
    const logs = join(OUTPUT_DIR, 'logs', this.testInfo.project.name);
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, `${this.options.name}.log`), this.log.join('\n') + '\n');
    if (video) {
      const clips = join(OUTPUT_DIR, 'clips');
      mkdirSync(clips, { recursive: true });
      const path = join(clips, `${this.options.name}.webm`);
      await video.saveAs(path);
      await video.delete();
      await this.testInfo.attach(`clip:${this.options.name}`, {
        body: path,
        contentType: 'text/plain',
      });
    }
  }
}

interface DemoWindow {
  __demo: {
    caption(kicker: string, text: string, place?: string): void;
    card(kicker: string, title: string, text: string, image?: string): void;
    hideCard(): void;
  };
}

/**
 * Records a checked fact for the manifest: the scenario's report lists every `verified` step, so
 * "passed" always says what was checked.
 */
export function verified(testInfo: TestInfo, what: string): void {
  testInfo.annotations.push({ type: 'verified', description: what });
}
