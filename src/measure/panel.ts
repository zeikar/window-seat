import { uiCssVariables } from '../palette';

// The measuring run's panel: what is happening and how much is left, then the table and Copy.
// Drawn like the controls (src/ui/controls.ts), in the palette's colours, but opaque enough to
// need no backdrop blur, which would be work for the GPU being timed.

const PANEL_CSS = `
#measure {
  position: fixed;
  top: 16px;
  left: 16px;
  z-index: 5;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(400px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  padding: 16px;
  border: 1px solid var(--ws-ui-edge);
  border-radius: 16px;
  background: var(--ws-ui-menu-surface);
  color: var(--ws-ui-ink);
  font: 500 14px/1.45 system-ui, -apple-system, "Segoe UI", "Hiragino Sans", Roboto, sans-serif;
}
#measure.ws-done {
  width: min(860px, calc(100vw - 32px));
}
#measure h1 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
#measure p {
  margin: 0;
}
#measure progress {
  width: 100%;
  accent-color: var(--ws-ui-focus);
}
#measure pre {
  margin: 0;
  padding: 12px;
  overflow: auto;
  border: 1px solid var(--ws-ui-edge);
  border-radius: 10px;
  font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
  user-select: text;
}
#measure button {
  appearance: none;
  flex: none;
  align-self: flex-start;
  height: 40px;
  padding: 0 20px;
  border: 1px solid var(--ws-ui-edge);
  border-radius: 20px;
  background: var(--ws-ui-highlight);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
#measure button:focus-visible {
  outline: 2px solid var(--ws-ui-focus);
  outline-offset: 2px;
}
#measure [hidden] {
  display: none;
}
`;

export class MeasurePanel {
  private readonly root = document.createElement('section');
  private readonly heading = document.createElement('h1');
  private readonly intro = document.createElement('p');
  private readonly bar = document.createElement('progress');
  private readonly now = document.createElement('p');
  private readonly left = document.createElement('p');

  constructor(length: string) {
    for (const [name, value] of Object.entries(uiCssVariables())) document.documentElement.style.setProperty(name, value);
    const style = document.createElement('style');
    style.textContent = PANEL_CSS;
    document.head.append(style);

    this.root.id = 'measure';
    this.root.setAttribute('aria-label', 'Measuring');
    this.heading.textContent = 'Measuring how fast each quality preset draws';
    this.intro.textContent =
      `This runs by itself and takes ${length}. Until it is done, keep this tab in front, ` +
      "leave the window's size alone, and keep a laptop plugged in. The picture will jump between views.";
    this.bar.setAttribute('aria-label', 'Progress');
    this.root.append(this.heading, this.intro, this.bar, this.now, this.left);
    document.body.append(this.root);
  }

  /** What is being measured, how many steps are behind out of how many, and the time left in words. */
  progress(what: string, done: number, steps: number, left: string): void {
    this.bar.max = steps;
    this.bar.value = done;
    this.now.textContent = `Step ${done + 1} of ${steps}: ${what}`;
    this.left.textContent = `Time left: ${left}`;
  }

  /** The run is over: its text, and the button that copies it. */
  finish(text: string, failed: boolean): void {
    this.root.classList.add('ws-done');
    this.heading.textContent = failed ? 'Measuring stopped early' : 'Done';
    this.intro.textContent = `${failed ? 'Something went wrong; the text says what. ' : ''}Press Copy and paste the text into the GitHub issue. Nothing has been sent anywhere.`;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy';
    const table = document.createElement('pre');
    table.tabIndex = 0;
    table.textContent = text;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.hidden = true;
    copy.addEventListener('click', () => {
      const say = (message: string): void => {
        status.textContent = message;
        status.hidden = false;
      };
      // Without the clipboard (blocked, or no secure context), leave the text selected.
      const byHand = (): void => {
        getSelection()?.selectAllChildren(table);
        say('The browser blocked copying. The text is selected: press Cmd+C or Ctrl+C.');
      };
      if (!navigator.clipboard) byHand();
      else navigator.clipboard.writeText(text).then(() => say('Copied.'), byHand);
    });
    this.root.replaceChildren(this.heading, this.intro, copy, status, table);
    copy.focus();
  }
}
